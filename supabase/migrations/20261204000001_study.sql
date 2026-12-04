-- Milestone 2: study features (answers, progress, weak items) + small fixes.

-- ── No exam date for now (owner's decision). The home countdown stays hidden while it is null.
alter table public.app_settings alter column exam_date drop not null;
alter table public.app_settings alter column exam_date drop default;
update public.app_settings set exam_date = null;

-- ── has_area_access took an optional user id, which let anyone ask about another user's access.
-- Recreate it for the signed-in user only. (can_read_content calls it by name, so it keeps working.)
drop function public.has_area_access(text, uuid);
create function public.has_area_access(p_area_id text)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.entitlements e
    join public.plans p on p.id = e.plan_id
    join public.areas a on a.id = p_area_id
    where e.user_id = auth.uid()
      and e.revoked_at is null
      and now() >= e.starts_at and now() < e.ends_at
      and (
        (a.kind in ('gened', 'profed') and not p.is_addon)
        or (a.kind = 'major' and a.major_id = any (e.majors))
      )
  )
$$;

create index if not exists progress_user_weak on public.progress (user_id) where is_weak;

-- ── Record one Practice answer for the signed-in user. Correctness is decided here, not by the
-- browser. Wrong → goes to weak items; right → leaves them. Runs with the caller's rights, so RLS
-- still decides whether the item may be read at all.
create or replace function public.record_answer(p_item_id uuid, p_choice smallint)
returns boolean
language plpgsql security invoker set search_path = public as $$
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
  select answer_index into v_answer from public.items where id = p_item_id and status = 'published';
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
  return v_correct;
end $$;

-- ── Published content per area: totals and free-sample counts. Only numbers, so safe to show
-- everyone (used for "N more items with full access" and progress totals).
create or replace function public.area_content_counts()
returns table (area_id text, items int, free_items int, lessons int, free_lessons int, flashcards int, free_flashcards int)
language sql stable security definer set search_path = public as $$
  select a.id,
    (select count(*) from items i where i.area_id = a.id and i.status = 'published')::int,
    (select count(*) from items i where i.area_id = a.id and i.status = 'published' and i.is_free_sample)::int,
    (select count(*) from lessons l where l.area_id = a.id and l.status = 'published')::int,
    (select count(*) from lessons l where l.area_id = a.id and l.status = 'published' and l.is_free_sample)::int,
    (select count(*) from flashcards f where f.area_id = a.id and f.status = 'published')::int,
    (select count(*) from flashcards f where f.area_id = a.id and f.status = 'published' and f.is_free_sample)::int
  from areas a
$$;

-- ── The signed-in user's progress per area (items answered, last answer correct, weak).
create or replace function public.my_area_progress()
returns table (area_id text, answered int, correct int, weak int, last_activity timestamptz)
language sql stable security invoker set search_path = public as $$
  select i.area_id,
         count(*)::int,
         count(*) filter (where p.correct)::int,
         count(*) filter (where p.is_weak)::int,
         max(p.updated_at)
  from public.progress p
  join public.items i on i.id = p.item_id and i.status = 'published'
  where p.user_id = auth.uid()
  group by i.area_id
$$;

grant execute on function public.has_area_access(text) to anon, authenticated;
grant execute on function public.record_answer(uuid, smallint) to authenticated;
grant execute on function public.area_content_counts() to anon, authenticated;
grant execute on function public.my_area_progress() to authenticated;
revoke execute on function public.record_answer(uuid, smallint) from public, anon;
