-- LET Reviewer — Row Level Security (Milestone 1)
-- Roles are enforced here, not just by hiding UI. The service role (server-side importer,
-- payment webhook) bypasses RLS by design.

-- ───────────────────────── Role helpers ─────────────────────────
create or replace function public.current_user_role() returns public.user_role
language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role = 'admin' from public.profiles where id = auth.uid()), false)
$$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('editor', 'admin') from public.profiles where id = auth.uid()), false)
$$;

-- Does the signed-in user have a live entitlement covering this area?
--   gened / profed → any active non-add-on plan
--   major-*        → an active entitlement (base plan or add-on) listing that major
create or replace function public.has_area_access(p_area_id text, p_user uuid default auth.uid())
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.entitlements e
    join public.plans p on p.id = e.plan_id
    join public.areas a on a.id = p_area_id
    where e.user_id = p_user
      and e.revoked_at is null
      and now() >= e.starts_at and now() < e.ends_at
      and (
        (a.kind in ('gened', 'profed') and not p.is_addon)
        or (a.kind = 'major' and a.major_id = any (e.majors))
      )
  )
$$;

-- Can the signed-in user read this piece of content?
create or replace function public.can_read_content(p_status public.content_status, p_free boolean, p_area_id text)
returns boolean
language sql stable security definer set search_path = public as $$
  select public.is_staff()
      or (p_status = 'published' and (p_free or public.has_area_access(p_area_id)))
$$;

-- ───────────────────────── Write guards (triggers) ─────────────────────────
-- Only admins may change a user's role. (auth.uid() is null for the service role / SQL console.)
create or replace function public.guard_profile_role() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.role is distinct from old.role and auth.uid() is not null and not public.is_admin() then
    raise exception 'Only admins can change roles' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
create trigger profiles_guard_role before update on public.profiles
  for each row execute function public.guard_profile_role();

-- Editors may draft and submit; only admins publish, retire, set the free sample flag,
-- or record a reviewer. Works for items, lessons and flashcards.
create or replace function public.guard_content_workflow() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if new.status not in ('draft', 'in_review') then
    raise exception 'Only admins can set status to %', new.status using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'INSERT' then
    if new.is_free_sample or new.reviewer_id is not null then
      raise exception 'Only admins can set the free-sample flag or reviewer' using errcode = 'insufficient_privilege';
    end if;
    new.author_id := auth.uid();
  else
    if new.is_free_sample is distinct from old.is_free_sample
       or new.reviewer_id is distinct from old.reviewer_id
       or new.author_id is distinct from old.author_id
       or new.review_comment is distinct from old.review_comment
       or new.legacy_id is distinct from old.legacy_id then
      raise exception 'Only admins can change review fields' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end $$;
create trigger items_guard      before insert or update on public.items      for each row execute function public.guard_content_workflow();
create trigger lessons_guard    before insert or update on public.lessons    for each row execute function public.guard_content_workflow();
create trigger flashcards_guard before insert or update on public.flashcards for each row execute function public.guard_content_workflow();

-- ───────────────────────── Enable RLS everywhere ─────────────────────────
alter table public.exams          enable row level security;
alter table public.majors         enable row level security;
alter table public.areas          enable row level security;
alter table public.topics         enable row level security;
alter table public.profiles       enable row level security;
alter table public.items          enable row level security;
alter table public.item_versions  enable row level security;
alter table public.lessons        enable row level security;
alter table public.flashcards     enable row level security;
alter table public.app_settings   enable row level security;
alter table public.plans          enable row level security;
alter table public.promo_codes    enable row level security;
alter table public.payments       enable row level security;
alter table public.webhook_events enable row level security;
alter table public.entitlements   enable row level security;
alter table public.progress       enable row level security;
alter table public.mock_attempts  enable row level security;
alter table public.bookmarks      enable row level security;
alter table public.devices        enable row level security;
alter table public.item_reports   enable row level security;
alter table public.data_requests  enable row level security;

-- ───────────────────────── Public catalog (readable by everyone) ─────────────────────────
create policy "catalog read" on public.exams        for select using (true);
create policy "catalog read" on public.majors       for select using (true);
create policy "catalog read" on public.areas        for select using (true);
create policy "catalog read" on public.topics       for select using (true);
create policy "catalog read" on public.app_settings for select using (true);
create policy "catalog read" on public.plans        for select using (is_active or public.is_admin());

create policy "admin write" on public.exams        for all using (public.is_admin()) with check (public.is_admin());
create policy "admin write" on public.majors       for all using (public.is_admin()) with check (public.is_admin());
create policy "admin write" on public.areas        for all using (public.is_admin()) with check (public.is_admin());
create policy "admin write" on public.app_settings for all using (public.is_admin()) with check (public.is_admin());
create policy "admin write" on public.plans        for all using (public.is_admin()) with check (public.is_admin());
-- Editors may add topics while writing content; admins manage them fully.
create policy "staff insert" on public.topics for insert with check (public.is_staff());
create policy "admin write"  on public.topics for update using (public.is_admin()) with check (public.is_admin());
create policy "admin delete" on public.topics for delete using (public.is_admin());

-- ───────────────────────── Profiles ─────────────────────────
create policy "own or admin read" on public.profiles for select
  using (id = auth.uid() or public.is_admin());
create policy "own update" on public.profiles for update
  using (id = auth.uid() or public.is_admin())
  with check (id = auth.uid() or public.is_admin());
create policy "admin delete" on public.profiles for delete using (public.is_admin());

-- ───────────────────────── Content: items / lessons / flashcards ─────────────────────────
create policy "entitled read" on public.items for select
  using (public.can_read_content(status, is_free_sample, area_id));
create policy "staff insert" on public.items for insert
  with check (public.is_staff());
create policy "editor own drafts / admin all" on public.items for update
  using (public.is_admin() or (public.is_staff() and author_id = auth.uid() and status in ('draft', 'in_review')))
  with check (public.is_admin() or (public.is_staff() and author_id = auth.uid()));
create policy "admin delete" on public.items for delete using (public.is_admin());

create policy "entitled read" on public.lessons for select
  using (public.can_read_content(status, is_free_sample, area_id));
create policy "staff insert" on public.lessons for insert
  with check (public.is_staff());
create policy "editor own drafts / admin all" on public.lessons for update
  using (public.is_admin() or (public.is_staff() and author_id = auth.uid() and status in ('draft', 'in_review')))
  with check (public.is_admin() or (public.is_staff() and author_id = auth.uid()));
create policy "admin delete" on public.lessons for delete using (public.is_admin());

create policy "entitled read" on public.flashcards for select
  using (public.can_read_content(status, is_free_sample, area_id));
create policy "staff insert" on public.flashcards for insert
  with check (public.is_staff());
create policy "editor own drafts / admin all" on public.flashcards for update
  using (public.is_admin() or (public.is_staff() and author_id = auth.uid() and status in ('draft', 'in_review')))
  with check (public.is_admin() or (public.is_staff() and author_id = auth.uid()));
create policy "admin delete" on public.flashcards for delete using (public.is_admin());

create policy "staff read" on public.item_versions for select using (public.is_staff());

-- ───────────────────────── Commerce (writes come from the server / webhook) ─────────────────────────
create policy "admin all" on public.promo_codes for all using (public.is_admin()) with check (public.is_admin());

create policy "own or admin read" on public.payments for select
  using (user_id = auth.uid() or public.is_admin());
create policy "admin write" on public.payments for update
  using (public.is_admin()) with check (public.is_admin());

create policy "own or admin read" on public.entitlements for select
  using (user_id = auth.uid() or public.is_admin());
create policy "admin insert" on public.entitlements for insert with check (public.is_admin());
create policy "admin update" on public.entitlements for update using (public.is_admin()) with check (public.is_admin());
-- webhook_events: no policies → service role only.

-- ───────────────────────── Per-user study data ─────────────────────────
-- Inserts require the item to be visible to the user (the subquery is itself RLS-filtered).
create policy "own read"   on public.progress for select using (user_id = auth.uid() or public.is_admin());
create policy "own insert" on public.progress for insert
  with check (user_id = auth.uid() and exists (select 1 from public.items i where i.id = item_id));
create policy "own update" on public.progress for update
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "own delete" on public.progress for delete using (user_id = auth.uid());

create policy "own read"   on public.mock_attempts for select using (user_id = auth.uid() or public.is_admin());
create policy "own insert" on public.mock_attempts for insert with check (user_id = auth.uid());
create policy "own delete" on public.mock_attempts for delete using (user_id = auth.uid());

create policy "own read"   on public.bookmarks for select using (user_id = auth.uid());
create policy "own insert" on public.bookmarks for insert with check (
  user_id = auth.uid()
  and (item_id   is null or exists (select 1 from public.items   i where i.id = item_id))
  and (lesson_id is null or exists (select 1 from public.lessons l where l.id = lesson_id))
);
create policy "own delete" on public.bookmarks for delete using (user_id = auth.uid());

-- Device registration goes through a server function (Milestone 5) so the 2-device limit can't be skipped.
create policy "own read"   on public.devices for select using (user_id = auth.uid() or public.is_admin());
create policy "own revoke" on public.devices for update using (user_id = auth.uid() or public.is_admin())
  with check (user_id = auth.uid() or public.is_admin());
create policy "admin delete" on public.devices for delete using (public.is_admin());

create policy "own insert" on public.item_reports for insert with check (
  user_id = auth.uid() and status = 'open'
  and exists (select 1 from public.items i where i.id = item_id)
);
create policy "own or staff read" on public.item_reports for select
  using (user_id = auth.uid() or public.is_staff());
create policy "staff update" on public.item_reports for update
  using (public.is_staff()) with check (public.is_staff());

create policy "own insert" on public.data_requests for insert with check (user_id = auth.uid() and status = 'open');
create policy "own or admin read" on public.data_requests for select using (user_id = auth.uid() or public.is_admin());
create policy "admin update" on public.data_requests for update using (public.is_admin()) with check (public.is_admin());
