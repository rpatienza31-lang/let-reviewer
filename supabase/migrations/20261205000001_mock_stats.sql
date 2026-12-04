-- Milestone 3: mock exams (scored on the server) and study stats (streak, study time, accuracy).

-- Days are counted in Philippine time.
create or replace function public.ph_today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Manila')::date $$;

-- ── Daily activity per user: powers the streak and study time.
create table public.study_activity (
  user_id  uuid not null references auth.users(id) on delete cascade,
  day      date not null,
  answers  int not null default 0,
  seconds  int not null default 0,
  primary key (user_id, day)
);
alter table public.study_activity enable row level security;
create policy "own read" on public.study_activity for select using (user_id = auth.uid() or public.is_admin());
-- Writes only through the functions below (security definer), so totals can't be edited directly.

create or replace function public.bump_activity(p_answers int, p_seconds int)
returns void
language sql security definer set search_path = public as $$
  insert into public.study_activity (user_id, day, answers, seconds)
  values (auth.uid(), public.ph_today(), greatest(p_answers, 0), greatest(p_seconds, 0))
  on conflict (user_id, day) do update
    set answers = study_activity.answers + excluded.answers,
        seconds = least(study_activity.seconds + excluded.seconds, 86400)
$$;
revoke execute on function public.bump_activity(int, int) from public, anon, authenticated;

-- Study time is reported by the app in small chunks while a study screen is in use.
create or replace function public.add_study_seconds(p_seconds int)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return; end if;
  perform public.bump_activity(0, least(greatest(p_seconds, 0), 300)); -- at most 5 minutes per report
end $$;

-- record_answer (Milestone 2) now also counts toward today's activity. It runs with elevated rights
-- (to update the activity log, which members can't write directly), so it checks access itself
-- with the same rule as the items RLS policy.
create or replace function public.record_answer(p_item_id uuid, p_choice smallint)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_answer smallint;
  v_correct boolean;
begin
  if auth.uid() is null then
    raise exception 'Sign in to save progress' using errcode = 'insufficient_privilege';
  end if;
  if p_choice not between 0 and 3 then
    raise exception 'Choice must be 0–3' using errcode = 'check_violation';
  end if;
  select answer_index into v_answer from public.items i
  where i.id = p_item_id and i.status = 'published'
    and public.can_read_content(i.status, i.is_free_sample, i.area_id);
  if not found then
    raise exception 'Item not available' using errcode = 'no_data_found';
  end if;
  v_correct := (p_choice = v_answer);
  insert into public.progress as p (user_id, item_id, last_answer, correct, attempts, is_weak, updated_at)
  values (auth.uid(), p_item_id, p_choice, v_correct, 1, not v_correct, now())
  on conflict (user_id, item_id) do update
    set last_answer = excluded.last_answer,
        correct     = excluded.correct,
        attempts    = p.attempts + 1,
        is_weak     = excluded.is_weak,
        updated_at  = now();
  perform public.bump_activity(1, 0);
  return v_correct;
end $$;

-- ── Mock exams
alter table public.mock_attempts add column time_limit_sec int;

-- Score and save a mock exam. The browser sends only which items were shown and what was picked;
-- the answer key is read here. Elevated rights (for the activity log), so access is checked
-- explicitly: items outside the user's plan are rejected.
create or replace function public.submit_mock(
  p_area_id text,
  p_item_ids uuid[],
  p_answers smallint[],
  p_flagged boolean[],
  p_started_at timestamptz,
  p_time_limit_sec int
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  n int := coalesce(cardinality(p_item_ids), 0);
  v_found int;
  v_score int;
  v_answered int;
  v_duration int;
  v_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in to save mock exams' using errcode = 'insufficient_privilege';
  end if;
  if n = 0 or n > 200 then
    raise exception 'A mock exam has 1–200 items' using errcode = 'check_violation';
  end if;
  if cardinality(p_answers) <> n or (p_flagged is not null and cardinality(p_flagged) <> n) then
    raise exception 'Answers do not match the items' using errcode = 'check_violation';
  end if;
  if (select count(distinct x) from unnest(p_item_ids) x) <> n then
    raise exception 'Duplicate items' using errcode = 'check_violation';
  end if;
  if exists (select 1 from unnest(p_answers) a where a is null or a not between -1 and 3) then
    raise exception 'Answers must be -1 (blank) or 0–3' using errcode = 'check_violation';
  end if;

  select count(*), count(*) filter (where i.answer_index = k.ans)
    into v_found, v_score
  from unnest(p_item_ids, p_answers) as k(item_id, ans)
  join public.items i on i.id = k.item_id and i.area_id = p_area_id and i.status = 'published'
   and public.can_read_content(i.status, i.is_free_sample, i.area_id);
  if v_found <> n then
    raise exception 'Some items are not available in this area' using errcode = 'check_violation';
  end if;

  v_answered := (select count(*) from unnest(p_answers) a where a >= 0);
  -- Duration from the client's start time, kept within sane bounds.
  v_duration := greatest(0, least(extract(epoch from now() - p_started_at)::int, coalesce(p_time_limit_sec, 0) + 600, 6 * 3600));

  insert into public.mock_attempts (user_id, area_id, item_ids, answers, flagged, score, total, duration_sec, started_at, time_limit_sec)
  values (auth.uid(), p_area_id, p_item_ids, p_answers, p_flagged, v_score, n, v_duration, p_started_at, p_time_limit_sec)
  returning id into v_id;

  -- Count the answers toward today's activity. Study *time* is not added here: the app's screen
  -- timer already counts the minutes actually spent on the exam (and not time spent away).
  perform public.bump_activity(v_answered, 0);
  return v_id;
end $$;

-- ── Stats
-- Accuracy per topic, from each item's latest Practice answer.
create or replace function public.my_topic_progress()
returns table (area_id text, topic_id uuid, answered int, correct int)
language sql stable security invoker set search_path = public as $$
  select i.area_id, i.topic_id, count(*)::int, count(*) filter (where p.correct)::int
  from public.progress p
  join public.items i on i.id = p.item_id and i.status = 'published'
  where p.user_id = auth.uid()
  group by i.area_id, i.topic_id
$$;

-- Streak = consecutive days with activity, ending today (or yesterday, so it isn't lost before
-- today's first answer).
create or replace function public.my_study_summary()
returns table (streak int, active_days int, total_seconds int, today_seconds int, total_answers int)
language sql stable security invoker set search_path = public as $$
  with days as (
    select day, seconds, answers from public.study_activity
    where user_id = auth.uid() and (answers > 0 or seconds >= 60)
  ),
  anchored as (
    select day, row_number() over (order by day desc) as rn,
           (select max(day) from days) as last_day
    from days
  )
  select
    coalesce((
      select count(*) from anchored
      where last_day >= public.ph_today() - 1
        and day = last_day - (rn - 1)::int
    ), 0)::int,
    (select count(*) from days)::int,
    coalesce((select sum(seconds) from public.study_activity where user_id = auth.uid()), 0)::int,
    coalesce((select seconds from public.study_activity where user_id = auth.uid() and day = public.ph_today()), 0)::int,
    coalesce((select sum(answers) from public.study_activity where user_id = auth.uid()), 0)::int
$$;

grant execute on function public.add_study_seconds(int) to authenticated;
grant execute on function public.submit_mock(text, uuid[], smallint[], boolean[], timestamptz, int) to authenticated;
grant execute on function public.my_topic_progress() to authenticated;
grant execute on function public.my_study_summary() to authenticated;
revoke execute on function public.add_study_seconds(int) from public, anon;
revoke execute on function public.submit_mock(text, uuid[], smallint[], boolean[], timestamptz, int) from public, anon;
