-- Owner decisions (Dec 2026): wrong mock answers go to weak items; access ends 2027-04-30.

alter table public.app_settings alter column default_access_end set default '2027-04-30';
update public.app_settings set default_access_end = '2027-04-30';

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

  -- Wrong answers (not blanks) go to the user's weak items. Practice accuracy is not changed:
  -- an item never practiced is added with attempts = 0, and an item already practiced only
  -- gets flagged weak. Right answers in a mock leave weak items as they are.
  insert into public.progress as p (user_id, item_id, last_answer, correct, attempts, is_weak, updated_at)
  select auth.uid(), i.id, k.ans, false, 0, true, now()
  from unnest(p_item_ids, p_answers) as k(item_id, ans)
  join public.items i on i.id = k.item_id
  where k.ans >= 0 and k.ans <> i.answer_index
  on conflict (user_id, item_id) do update
    set is_weak = true, updated_at = now();
  return v_id;
end $$;

-- Practice progress and accuracy count only items answered in Practice (attempts > 0);
-- the weak count includes items missed in a mock.
create or replace function public.my_area_progress()
returns table (area_id text, answered int, correct int, weak int, last_activity timestamptz)
language sql stable security invoker set search_path = public as $$
  select i.area_id,
         count(*) filter (where p.attempts > 0)::int,
         count(*) filter (where p.attempts > 0 and p.correct)::int,
         count(*) filter (where p.is_weak)::int,
         max(p.updated_at)
  from public.progress p
  join public.items i on i.id = p.item_id and i.status = 'published'
  where p.user_id = auth.uid()
  group by i.area_id
$$;

create or replace function public.my_topic_progress()
returns table (area_id text, topic_id uuid, answered int, correct int)
language sql stable security invoker set search_path = public as $$
  select i.area_id, i.topic_id, count(*)::int, count(*) filter (where p.correct)::int
  from public.progress p
  join public.items i on i.id = p.item_id and i.status = 'published'
  where p.user_id = auth.uid() and p.attempts > 0
  group by i.area_id, i.topic_id
$$;
