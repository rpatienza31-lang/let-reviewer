-- LET Reviewer 2027: first-time database setup for a NEW, EMPTY Supabase project.
-- Supabase dashboard → SQL Editor → New query → paste this whole file → Run ("Run without RLS":
-- every table's Row Level Security is turned on inside this file). Run it once only.
-- Contents: every migration in supabase/migrations (in order), supabase/seed.sql, and the reviewer content.
-- Built by scripts/build-setup-sql.sh. Do not edit by hand.
begin;

-- ═══ 20261203000001_schema.sql ═══
-- LET Reviewer — core schema (Milestone 1)
-- Tables for content, users, plans/entitlements, progress. RLS lives in the next migration.

create extension if not exists pgcrypto;

-- ───────────────────────── Enums ─────────────────────────
create type public.user_role as enum ('member', 'editor', 'admin');
create type public.content_status as enum ('draft', 'in_review', 'published', 'retired');
create type public.difficulty as enum ('easy', 'average', 'hard');
create type public.content_lang as enum ('en', 'fil');
create type public.area_kind as enum ('gened', 'profed', 'major');
create type public.entitlement_source as enum ('payment', 'manual', 'promo');
create type public.payment_status as enum ('pending', 'paid', 'failed', 'refunded');
create type public.discount_type as enum ('percent', 'fixed');
create type public.report_status as enum ('open', 'closed');

-- ───────────────────────── Shared helpers ─────────────────────────
create or replace function public.touch_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ───────────────────────── Catalog ─────────────────────────
create table public.exams (
  id          text primary key,              -- 'beed' | 'bsed'
  name        text not null,
  has_major   boolean not null default false,
  sort_order  int not null default 0
);

create table public.majors (
  id          text primary key,              -- 'english', 'math', …
  name        text not null,
  sort_order  int not null default 0,
  is_active   boolean not null default true
);

create table public.areas (
  id          text primary key,              -- 'gened' | 'profed' | 'major-english' …
  kind        public.area_kind not null,
  major_id    text references public.majors(id) on update cascade,
  name        text not null,
  sort_order  int not null default 0,
  constraint areas_major_consistent check ((kind = 'major') = (major_id is not null))
);
create unique index areas_one_per_major on public.areas(major_id) where major_id is not null;

create table public.topics (
  id            uuid primary key default gen_random_uuid(),
  area_id       text not null references public.areas(id) on update cascade,
  name          text not null,
  sort_order    int not null default 0,
  target_items  int not null default 0,      -- for the coverage report
  unique (area_id, name)
);

-- ───────────────────────── Users ─────────────────────────
create table public.profiles (
  id                  uuid primary key references auth.users(id) on delete cascade,
  email               text,
  display_name        text,
  role                public.user_role not null default 'member',
  exam_id             text references public.exams(id),
  major_id            text references public.majors(id),
  privacy_consent_at  timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint profiles_major_only_for_bsed check (exam_id = 'bsed' or major_id is null)
);
create trigger profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- ───────────────────────── Content ─────────────────────────
create table public.items (
  id              uuid primary key default gen_random_uuid(),
  legacy_id       text unique,                         -- e.g. 'pe001' from the prototype seed
  area_id         text not null references public.areas(id) on update cascade,
  topic_id        uuid references public.topics(id) on delete set null,
  difficulty      public.difficulty not null default 'average',
  lang            public.content_lang not null default 'en',
  question        text not null,
  choices         text[] not null,
  answer_index    smallint not null,
  why_correct     text not null,
  why_wrong       text[] not null,                     -- 4 entries, NULL at answer_index
  tip             text not null,
  status          public.content_status not null default 'draft',
  is_free_sample  boolean not null default false,
  author_id       uuid references auth.users(id) on delete set null,
  reviewer_id     uuid references auth.users(id) on delete set null,
  review_comment  text,
  version         int not null default 1,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint items_four_choices   check (cardinality(choices) = 4),
  constraint items_answer_range   check (answer_index between 0 and 3),
  constraint items_four_why_wrong check (cardinality(why_wrong) = 4),
  constraint items_why_correct    check (length(btrim(why_correct)) > 0),
  constraint items_tip            check (length(btrim(tip)) > 0),
  constraint items_question       check (length(btrim(question)) > 0)
);
-- "No duplicate question text within an area" (whitespace/case-insensitive). Retired items don't count.
create unique index items_unique_question_per_area
  on public.items (area_id, lower(regexp_replace(btrim(question), '\s+', ' ', 'g')))
  where status <> 'retired';
create index items_area_status on public.items(area_id, status);
create index items_topic on public.items(topic_id);

-- Per-element rules that CHECK constraints can't express.
create or replace function public.validate_item() returns trigger
language plpgsql as $$
declare i int;
begin
  for i in 1..4 loop
    if new.choices[i] is null or length(btrim(new.choices[i])) = 0 then
      raise exception 'Choice % is empty', chr(64 + i) using errcode = 'check_violation';
    end if;
    if i - 1 = new.answer_index then
      if new.why_wrong[i] is not null then
        raise exception 'why_wrong must be null at the answer (choice %)', chr(64 + i)
          using errcode = 'check_violation';
      end if;
    elsif new.why_wrong[i] is null or length(btrim(new.why_wrong[i])) = 0 then
      raise exception 'Missing "why wrong" explanation for choice %', chr(64 + i)
        using errcode = 'check_violation';
    end if;
  end loop;
  if new.topic_id is not null and not exists (
    select 1 from public.topics t where t.id = new.topic_id and t.area_id = new.area_id
  ) then
    raise exception 'Topic does not belong to area %', new.area_id using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger items_validate before insert or update on public.items
  for each row execute function public.validate_item();
create trigger items_touch before update on public.items
  for each row execute function public.touch_updated_at();

-- Version history: snapshot the previous row whenever an item's content changes.
create table public.item_versions (
  id          bigserial primary key,
  item_id     uuid not null references public.items(id) on delete cascade,
  version     int not null,
  snapshot    jsonb not null,
  changed_by  uuid,
  created_at  timestamptz not null default now(),
  unique (item_id, version)
);
create or replace function public.snapshot_item_version() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (old.question, old.choices, old.answer_index, old.why_correct, old.why_wrong, old.tip,
      old.topic_id, old.difficulty, old.lang)
     is distinct from
     (new.question, new.choices, new.answer_index, new.why_correct, new.why_wrong, new.tip,
      new.topic_id, new.difficulty, new.lang) then
    insert into public.item_versions(item_id, version, snapshot, changed_by)
    values (old.id, old.version, to_jsonb(old), auth.uid());
    new.version := old.version + 1;
  end if;
  return new;
end $$;
create trigger items_version before update on public.items
  for each row execute function public.snapshot_item_version();

create table public.lessons (
  id              uuid primary key default gen_random_uuid(),
  legacy_id       text unique,
  area_id         text not null references public.areas(id) on update cascade,
  topic_id        uuid references public.topics(id) on delete set null,
  title           text not null,
  points          text[] not null,             -- each point = one paragraph = one audio segment
  exam_tip        text,                        -- shown at the end of the lesson
  audio_urls      text[],                      -- optional MP3 per point (audio v2), same length as points
  lang            public.content_lang not null default 'en',
  sort_order      int not null default 0,
  status          public.content_status not null default 'draft',
  is_free_sample  boolean not null default false,
  author_id       uuid references auth.users(id) on delete set null,
  reviewer_id     uuid references auth.users(id) on delete set null,
  review_comment  text,
  version         int not null default 1,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint lessons_has_points check (cardinality(points) > 0),
  constraint lessons_audio_len  check (audio_urls is null or cardinality(audio_urls) = cardinality(points))
);
create trigger lessons_touch before update on public.lessons
  for each row execute function public.touch_updated_at();

create table public.flashcards (
  id              uuid primary key default gen_random_uuid(),
  legacy_id       text unique,
  area_id         text not null references public.areas(id) on update cascade,
  topic_id        uuid references public.topics(id) on delete set null,
  front           text not null,
  back            text not null,
  lang            public.content_lang not null default 'en',
  sort_order      int not null default 0,
  status          public.content_status not null default 'draft',
  is_free_sample  boolean not null default false,
  author_id       uuid references auth.users(id) on delete set null,
  reviewer_id     uuid references auth.users(id) on delete set null,
  review_comment  text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create trigger flashcards_touch before update on public.flashcards
  for each row execute function public.touch_updated_at();

-- ───────────────────────── Settings (single row) ─────────────────────────
create table public.app_settings (
  id                      boolean primary key default true check (id),
  exam_date               date not null default '2027-03-21',
  default_access_end      date not null default '2027-04-20',
  mock_seconds_per_item   int not null default 60,
  updated_at              timestamptz not null default now()
);

-- ───────────────────────── Plans & payments ─────────────────────────
create table public.plans (
  id               text primary key,            -- 'beed-full' | 'bsed-full' | 'extra-major'
  name             text not null,
  description      text,
  exam_id          text references public.exams(id),
  majors_included  int not null default 0,
  is_addon         boolean not null default false,
  price_centavos   int,                         -- NULL = price not set yet (cannot be bought)
  access_ends_at   timestamptz,                 -- NULL = use app_settings.default_access_end
  is_active        boolean not null default true,
  sort_order       int not null default 0
);

create table public.promo_codes (
  id              uuid primary key default gen_random_uuid(),
  code            text not null unique,
  discount_type   public.discount_type not null,
  discount_value  int not null check (discount_value > 0),  -- percent (1-100) or centavos
  plan_ids        text[],                                   -- NULL = any plan
  expires_at      timestamptz,
  max_uses        int,
  used_count      int not null default 0,
  is_active       boolean not null default true,
  created_by      uuid references auth.users(id),
  created_at      timestamptz not null default now(),
  constraint promo_percent_range check (discount_type <> 'percent' or discount_value <= 100)
);

create table public.payments (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references auth.users(id) on delete cascade,
  plan_id               text not null references public.plans(id),
  majors                text[] not null default '{}',
  promo_code_id         uuid references public.promo_codes(id),
  amount_centavos       int not null,
  currency              text not null default 'PHP',
  status                public.payment_status not null default 'pending',
  provider              text not null default 'paymongo',
  provider_checkout_id  text unique,
  provider_payment_id   text unique,
  paid_at               timestamptz,
  refunded_at           timestamptz,
  raw                   jsonb,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);
create trigger payments_touch before update on public.payments
  for each row execute function public.touch_updated_at();

-- Idempotency log for payment webhooks.
create table public.webhook_events (
  id            text primary key,              -- provider event id
  provider      text not null,
  type          text not null,
  payload       jsonb not null,
  processed_at  timestamptz not null default now()
);

create table public.entitlements (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  plan_id      text not null references public.plans(id),
  exam_id      text references public.exams(id),
  majors       text[] not null default '{}',
  starts_at    timestamptz not null default now(),
  ends_at      timestamptz not null,
  source       public.entitlement_source not null,
  payment_id   uuid references public.payments(id) on delete set null,
  granted_by   uuid references auth.users(id),
  reason       text,                           -- required for manual grants (see check)
  revoked_at   timestamptz,
  revoked_by   uuid references auth.users(id),
  revoke_reason text,
  created_at   timestamptz not null default now(),
  constraint entitlements_manual_reason check (source <> 'manual' or length(btrim(coalesce(reason, ''))) > 0),
  constraint entitlements_window check (ends_at > starts_at)
);
create index entitlements_user on public.entitlements(user_id);

-- ───────────────────────── Progress ─────────────────────────
create table public.progress (
  user_id      uuid not null references auth.users(id) on delete cascade,
  item_id      uuid not null references public.items(id) on delete cascade,
  last_answer  smallint check (last_answer between 0 and 3),
  correct      boolean not null,
  attempts     int not null default 1,
  is_weak      boolean not null default false,   -- missed and not yet answered right since
  updated_at   timestamptz not null default now(),
  primary key (user_id, item_id)
);

create table public.mock_attempts (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  area_id       text not null references public.areas(id),
  item_ids      uuid[] not null,
  answers       smallint[] not null,              -- -1 = unanswered
  flagged       boolean[],
  score         int not null,
  total         int not null,
  duration_sec  int,
  started_at    timestamptz not null,
  submitted_at  timestamptz not null default now()
);
create index mock_attempts_user on public.mock_attempts(user_id, submitted_at desc);

create table public.bookmarks (
  user_id     uuid not null references auth.users(id) on delete cascade,
  item_id     uuid references public.items(id) on delete cascade,
  lesson_id   uuid references public.lessons(id) on delete cascade,
  created_at  timestamptz not null default now(),
  id          uuid primary key default gen_random_uuid(),
  constraint bookmarks_one_target check ((item_id is null) <> (lesson_id is null))
);
create unique index bookmarks_item   on public.bookmarks(user_id, item_id)   where item_id is not null;
create unique index bookmarks_lesson on public.bookmarks(user_id, lesson_id) where lesson_id is not null;

create table public.devices (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  device_key    text not null,                 -- random id generated and stored on the device
  label         text,                          -- e.g. "Chrome on Android"
  last_seen_at  timestamptz not null default now(),
  revoked_at    timestamptz,
  created_at    timestamptz not null default now(),
  unique (user_id, device_key)
);

create table public.item_reports (
  id           uuid primary key default gen_random_uuid(),
  item_id      uuid not null references public.items(id) on delete cascade,
  user_id      uuid references auth.users(id) on delete set null,
  message      text not null check (length(btrim(message)) between 1 and 2000),
  status       public.report_status not null default 'open',
  resolution   text,
  resolved_by  uuid references auth.users(id),
  created_at   timestamptz not null default now(),
  resolved_at  timestamptz
);

-- Data-privacy requests (RA 10173): users can ask for deletion of their data.
create table public.data_requests (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  kind        text not null check (kind in ('delete', 'export')),
  note        text,
  status      text not null default 'open' check (status in ('open', 'done', 'rejected')),
  created_at  timestamptz not null default now(),
  handled_at  timestamptz
);

-- ───────────────────────── New-user hook ─────────────────────────
-- Creates the profile row. Consent is passed from the sign-up form as user metadata.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, display_name, privacy_consent_at)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name'),
    case when (new.raw_user_meta_data->>'privacy_consent') = 'true' then now() end
  )
  on conflict (id) do nothing;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ═══ 20261203000002_rls.sql ═══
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

-- ═══ 20261204000001_study.sql ═══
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

-- ═══ 20261205000001_mock_stats.sql ═══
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

-- ═══ 20261206000001_mock_weak_access_end.sql ═══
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

-- ═══ 20261207000001_payments.sql ═══
-- Milestone 5: purchases (PayMongo), promo codes, receipts, refunds, manual grants, device limit.
--
-- Prices are always computed here from the plans / promo_codes tables, never taken from the browser.
-- Access is granted only by apply_paid_checkout(), which the verified PayMongo webhook calls with the
-- service role; members cannot call it.

-- ── Settings ──
alter table public.app_settings add column device_limit int not null default 2 check (device_limit between 1 and 10);

-- ── Payments: price breakdown, checkout link, receipt ──
alter table public.payments
  add column list_price_centavos int,
  add column discount_centavos   int not null default 0,
  add column checkout_url        text,
  add column receipt_no          text unique,
  add column receipt_sent_at     timestamptz,
  add column method              text,          -- e.g. gcash / paymaya / card / qrph (from PayMongo)
  add column promo_code          text,          -- copy of the code used, for receipts (members can't read promo_codes)
  add column refund_reason       text,
  add column refunded_by         uuid references auth.users(id);
create index payments_user on public.payments(user_id, created_at desc);
create sequence public.receipt_seq;

-- Promo codes are matched case-insensitively and stored upper-case.
create or replace function public.normalize_promo_code() returns trigger
language plpgsql as $$
begin
  new.code := upper(btrim(new.code));
  return new;
end $$;
create trigger promo_codes_normalize before insert or update of code on public.promo_codes
  for each row execute function public.normalize_promo_code();
update public.promo_codes set code = upper(btrim(code));

-- When a plan's access ends: the plan's own date, else the end of the default day (Philippine time).
create or replace function public.plan_access_end(p_plan_id text) returns timestamptz
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select access_ends_at from public.plans where id = p_plan_id),
    ((select default_access_end from public.app_settings) + 1)::timestamp at time zone 'Asia/Manila'
  )
$$;

-- ── Price quote (also used to start a purchase) ──
-- Raises a friendly message for an unknown / expired / used-up promo code.
create or replace function public.quote_plan(p_plan_id text, p_promo_code text default null)
returns table (plan_id text, plan_name text, list_price int, discount int, total int, promo_id uuid, promo_code text)
language plpgsql stable security definer set search_path = public as $$
declare
  v_plan public.plans;
  v_promo public.promo_codes;
  v_discount int := 0;
  v_code text := nullif(upper(btrim(coalesce(p_promo_code, ''))), '');
begin
  select * into v_plan from public.plans p where p.id = p_plan_id and p.is_active;
  if not found then
    raise exception 'This plan is not available.' using errcode = 'check_violation';
  end if;
  if v_plan.price_centavos is null then
    raise exception 'The price for this plan is not set yet.' using errcode = 'check_violation';
  end if;
  if v_code is not null then
    select * into v_promo from public.promo_codes c where c.code = v_code;
    if not found or not v_promo.is_active then
      raise exception 'That promo code is not valid.' using errcode = 'check_violation';
    end if;
    if v_promo.expires_at is not null and v_promo.expires_at <= now() then
      raise exception 'That promo code has expired.' using errcode = 'check_violation';
    end if;
    if v_promo.max_uses is not null and v_promo.used_count >= v_promo.max_uses then
      raise exception 'That promo code has been used up.' using errcode = 'check_violation';
    end if;
    if v_promo.plan_ids is not null and not (v_plan.id = any (v_promo.plan_ids)) then
      raise exception 'That promo code does not apply to this plan.' using errcode = 'check_violation';
    end if;
    v_discount := case v_promo.discount_type
      when 'percent' then (v_plan.price_centavos * v_promo.discount_value) / 100
      else v_promo.discount_value end;
    v_discount := least(v_discount, v_plan.price_centavos);
  end if;
  return query select v_plan.id, v_plan.name, v_plan.price_centavos, v_discount,
    v_plan.price_centavos - v_discount, v_promo.id, v_promo.code;
end $$;

-- ── Start a purchase ──
-- Checks the plan fits the member (exam, major, add-on rules), prices it, and records a pending
-- payment. A 100% promo grants access at once (status 'granted', no PayMongo).
-- PayMongo's minimum is PHP 1.00, so a non-zero total is at least 100 centavos.
create or replace function public.start_purchase(p_plan_id text, p_major text default null, p_promo_code text default null)
returns table (payment_id uuid, total int, status text)
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles;
  v_plan public.plans;
  v_q record;
  v_majors text[] := '{}';
  v_total int;
  v_payment uuid;
begin
  if v_uid is null then
    raise exception 'Sign in to buy a plan.' using errcode = 'insufficient_privilege';
  end if;
  select * into v_profile from public.profiles where id = v_uid;
  if v_profile.exam_id is null then
    raise exception 'Choose your exam first.' using errcode = 'check_violation';
  end if;
  select * into v_plan from public.plans where id = p_plan_id and is_active;
  if not found then
    raise exception 'This plan is not available.' using errcode = 'check_violation';
  end if;
  if v_plan.exam_id is not null and v_plan.exam_id <> v_profile.exam_id then
    raise exception 'This plan is for a different exam. Change your exam in Settings first.' using errcode = 'check_violation';
  end if;

  if v_plan.is_addon then
    -- Extra major: needs a live base plan, and a major not already unlocked.
    if not exists (
      select 1 from public.entitlements e join public.plans bp on bp.id = e.plan_id
      where e.user_id = v_uid and not bp.is_addon and bp.exam_id = v_plan.exam_id
        and e.revoked_at is null and now() >= e.starts_at and now() < e.ends_at
    ) then
      raise exception 'Buy the BSEd Full plan first; an extra major is added to it.' using errcode = 'check_violation';
    end if;
    if p_major is null or not exists (select 1 from public.majors m where m.id = p_major) then
      raise exception 'Choose the extra major.' using errcode = 'check_violation';
    end if;
    v_majors := array[p_major];
  elsif v_plan.majors_included > 0 then
    -- BSEd Full includes the member's chosen major.
    if v_profile.major_id is null then
      raise exception 'Choose your major first.' using errcode = 'check_violation';
    end if;
    v_majors := array[v_profile.major_id];
  end if;

  -- Don't sell what the member already has.
  if exists (
    select 1 from public.entitlements e join public.plans ep on ep.id = e.plan_id
    where e.user_id = v_uid and e.revoked_at is null and now() >= e.starts_at and now() < e.ends_at
      and ((not v_plan.is_addon and not ep.is_addon and ep.exam_id is not distinct from v_plan.exam_id)
        or (v_plan.is_addon and v_majors <@ e.majors))
  ) then
    raise exception 'You already have this. Check your access on the home page.' using errcode = 'unique_violation';
  end if;

  select * into v_q from public.quote_plan(p_plan_id, p_promo_code);
  v_total := v_q.total;
  if v_total > 0 then
    v_total := greatest(v_total, 100);
  end if;

  insert into public.payments (user_id, plan_id, majors, promo_code_id, promo_code, amount_centavos, list_price_centavos, discount_centavos, status, provider)
  values (v_uid, v_plan.id, v_majors, v_q.promo_id, v_q.promo_code, v_total, v_q.list_price, v_q.list_price - v_total,
          case when v_total = 0 then 'paid' else 'pending' end::public.payment_status,
          case when v_total = 0 then 'promo' else 'paymongo' end)
  returning id into v_payment;

  if v_total = 0 then
    update public.payments set paid_at = now(), receipt_no = public.next_receipt_no() where id = v_payment;
    insert into public.entitlements (user_id, plan_id, exam_id, majors, ends_at, source, payment_id, reason)
    values (v_uid, v_plan.id, v_plan.exam_id, v_majors, public.plan_access_end(v_plan.id), 'promo', v_payment, 'Promo ' || v_q.promo_code);
    update public.promo_codes set used_count = used_count + 1 where id = v_q.promo_id;
    return query select v_payment, 0, 'granted'::text;
  else
    return query select v_payment, v_total, 'pending'::text;
  end if;
end $$;

create or replace function public.next_receipt_no() returns text
language sql security definer set search_path = public as $$
  select 'LR-' || to_char(now() at time zone 'Asia/Manila', 'YYYY') || '-' || lpad(nextval('public.receipt_seq')::text, 6, '0')
$$;

-- After the server creates the PayMongo session, it records the session on the member's own pending payment.
create or replace function public.attach_checkout(p_payment_id uuid, p_checkout_id text, p_checkout_url text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  update public.payments
     set provider_checkout_id = p_checkout_id, checkout_url = p_checkout_url
   where id = p_payment_id and user_id = auth.uid() and status = 'pending' and provider_checkout_id is null;
  if not found then
    raise exception 'Payment not found.' using errcode = 'no_data_found';
  end if;
end $$;

-- ── Webhook: a checkout session was paid (service role only) ──
-- Idempotent: a repeated event id returns 'duplicate'; an already-paid payment returns 'already_paid'.
-- Returns 'granted' when access was granted now.
create or replace function public.apply_paid_checkout(
  p_event_id text,
  p_event_type text,
  p_payload jsonb,
  p_payment_id uuid,
  p_checkout_id text,
  p_provider_payment_id text,
  p_amount int,
  p_method text
) returns text
language plpgsql security definer set search_path = public as $$
declare
  v_pay public.payments;
  v_plan public.plans;
begin
  insert into public.webhook_events (id, provider, type, payload)
  values (p_event_id, 'paymongo', p_event_type, p_payload)
  on conflict (id) do nothing;
  if not found then
    return 'duplicate';
  end if;

  select * into v_pay from public.payments where id = p_payment_id for update;
  if not found then
    return 'unknown_payment';
  end if;
  if v_pay.provider_checkout_id is distinct from p_checkout_id then
    return 'checkout_mismatch';
  end if;
  if v_pay.status = 'paid' then
    return 'already_paid';
  end if;
  if v_pay.status = 'refunded' then
    return 'already_refunded';
  end if;
  if p_amount is null or p_amount < v_pay.amount_centavos then
    return 'amount_mismatch';
  end if;

  update public.payments
     set status = 'paid', paid_at = now(), provider_payment_id = p_provider_payment_id,
         method = p_method, raw = p_payload, receipt_no = public.next_receipt_no()
   where id = v_pay.id;

  select * into v_plan from public.plans where id = v_pay.plan_id;
  insert into public.entitlements (user_id, plan_id, exam_id, majors, ends_at, source, payment_id)
  values (v_pay.user_id, v_plan.id, v_plan.exam_id, v_pay.majors, public.plan_access_end(v_plan.id), 'payment', v_pay.id);

  if v_pay.promo_code_id is not null then
    update public.promo_codes set used_count = used_count + 1 where id = v_pay.promo_code_id;
  end if;
  return 'granted';
end $$;

-- Mark the receipt email as sent (service role).
create or replace function public.mark_receipt_sent(p_payment_id uuid) returns void
language sql security definer set search_path = public as $$
  update public.payments set receipt_sent_at = now() where id = p_payment_id
$$;

-- ── Refunds ──
-- An admin marks a payment refunded (after refunding in PayMongo): access from it is revoked.
create or replace function public.refund_payment(p_payment_id uuid, p_reason text)
returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Only admins can refund payments.' using errcode = 'insufficient_privilege';
  end if;
  if length(btrim(coalesce(p_reason, ''))) = 0 then
    raise exception 'Give a reason for the refund.' using errcode = 'check_violation';
  end if;
  update public.payments
     set status = 'refunded', refunded_at = now(), refund_reason = p_reason, refunded_by = auth.uid()
   where id = p_payment_id and status = 'paid';
  if not found then
    raise exception 'Only a paid payment can be refunded.' using errcode = 'check_violation';
  end if;
  update public.entitlements
     set revoked_at = now(), revoked_by = auth.uid(), revoke_reason = 'Refunded: ' || p_reason
   where payment_id = p_payment_id and revoked_at is null;
end $$;

-- Webhook: PayMongo reports a refund. A full refund revokes access; partial refunds are only logged.
create or replace function public.apply_refund_event(p_event_id text, p_payload jsonb, p_provider_payment_id text, p_amount int, p_status text)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_pay public.payments;
begin
  insert into public.webhook_events (id, provider, type, payload)
  values (p_event_id, 'paymongo', 'payment.refund.updated', p_payload)
  on conflict (id) do nothing;
  if not found then return 'duplicate'; end if;
  if p_status is distinct from 'succeeded' then return 'ignored'; end if;
  select * into v_pay from public.payments where provider_payment_id = p_provider_payment_id for update;
  if not found then return 'unknown_payment'; end if;
  if v_pay.status <> 'paid' then return 'already_' || v_pay.status; end if;
  if p_amount < v_pay.amount_centavos then return 'partial'; end if;
  update public.payments set status = 'refunded', refunded_at = now(), refund_reason = 'Refunded in PayMongo' where id = v_pay.id;
  update public.entitlements set revoked_at = now(), revoke_reason = 'Refunded in PayMongo'
   where payment_id = v_pay.id and revoked_at is null;
  return 'refunded';
end $$;

-- ── Manual grant (admins: chat sales, goodwill) — always with a reason ──
create or replace function public.grant_access(p_user_id uuid, p_plan_id text, p_majors text[], p_reason text, p_ends_at timestamptz default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_plan public.plans;
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only admins can grant access.' using errcode = 'insufficient_privilege';
  end if;
  select * into v_plan from public.plans where id = p_plan_id;
  if not found then
    raise exception 'Unknown plan.' using errcode = 'check_violation';
  end if;
  insert into public.entitlements (user_id, plan_id, exam_id, majors, ends_at, source, granted_by, reason)
  values (p_user_id, v_plan.id, v_plan.exam_id, coalesce(p_majors, '{}'), coalesce(p_ends_at, public.plan_access_end(v_plan.id)), 'manual', auth.uid(), p_reason)
  returning id into v_id;
  return v_id;
end $$;

-- ── Devices: at most app_settings.device_limit active devices per member (staff exempt) ──
-- Returns 'ok', 'limit' (too many devices: sign one out first) or 'revoked' (signed out from another device).
create or replace function public.register_device(p_device_key text, p_label text)
returns text
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_dev public.devices;
  v_active int;
begin
  if v_uid is null or length(coalesce(p_device_key, '')) < 16 then
    return 'ok';
  end if;
  select * into v_dev from public.devices where user_id = v_uid and device_key = p_device_key;
  if found then
    if v_dev.revoked_at is not null then return 'revoked'; end if;
    update public.devices set last_seen_at = now(), label = left(p_label, 80) where id = v_dev.id;
    return 'ok';
  end if;
  -- Serialize registrations per user so two new devices can't both slip under the limit.
  perform pg_advisory_xact_lock(hashtext('devices:' || v_uid::text));
  select count(*) into v_active from public.devices where user_id = v_uid and revoked_at is null;
  if v_active >= (select device_limit from public.app_settings) and not public.is_staff() then
    return 'limit';
  end if;
  insert into public.devices (user_id, device_key, label) values (v_uid, p_device_key, left(p_label, 80));
  return 'ok';
end $$;

-- Sign out one of my other devices (it is signed out on its next visit).
create or replace function public.revoke_device(p_device_id uuid) returns void
language sql security definer set search_path = public as $$
  update public.devices set revoked_at = now() where id = p_device_id and user_id = auth.uid() and revoked_at is null
$$;

-- Forget this device (on sign-out), freeing its slot.
create or replace function public.forget_device(p_device_key text) returns void
language sql security definer set search_path = public as $$
  delete from public.devices where user_id = auth.uid() and device_key = p_device_key
$$;

-- ── Who may call what ──
revoke execute on function public.apply_paid_checkout(text, text, jsonb, uuid, text, text, int, text) from public, anon, authenticated;
revoke execute on function public.apply_refund_event(text, jsonb, text, int, text) from public, anon, authenticated;
revoke execute on function public.mark_receipt_sent(uuid) from public, anon, authenticated;
revoke execute on function public.next_receipt_no() from public, anon, authenticated;
revoke execute on function public.plan_access_end(text) from public, anon;
revoke execute on function public.quote_plan(text, text) from public, anon;
revoke execute on function public.start_purchase(text, text, text) from public, anon;
revoke execute on function public.attach_checkout(uuid, text, text) from public, anon;
revoke execute on function public.refund_payment(uuid, text) from public, anon;
revoke execute on function public.grant_access(uuid, text, text[], text, timestamptz) from public, anon;
revoke execute on function public.register_device(text, text) from public, anon;
revoke execute on function public.revoke_device(uuid) from public, anon;
revoke execute on function public.forget_device(text) from public, anon;
grant execute on function public.apply_paid_checkout(text, text, jsonb, uuid, text, text, int, text) to service_role;
grant execute on function public.apply_refund_event(text, jsonb, text, int, text) to service_role;
grant execute on function public.mark_receipt_sent(uuid) to service_role;
grant execute on function public.next_receipt_no() to service_role;
grant execute on function public.plan_access_end(text) to authenticated, service_role;
grant execute on function public.quote_plan(text, text) to authenticated;
grant execute on function public.start_purchase(text, text, text) to authenticated;
grant execute on function public.attach_checkout(uuid, text, text) to authenticated;
grant execute on function public.refund_payment(uuid, text) to authenticated;
grant execute on function public.grant_access(uuid, text, text[], text, timestamptz) to authenticated;
grant execute on function public.register_device(text, text) to authenticated;
grant execute on function public.revoke_device(uuid) to authenticated;
grant execute on function public.forget_device(text) to authenticated;

-- Devices are changed only through the functions above (the M1 "own revoke" policy let members
-- un-revoke a device by direct update).
drop policy if exists "own revoke" on public.devices;

-- ═══ 20261208000001_explicit_grants.sql ═══
-- Supabase projects created after May 30, 2026 no longer grant table access to the API roles
-- automatically ("tables not exposed to the Data API by default"). Grant it explicitly.
-- Row Level Security (on for every table) still decides which rows each person can see or change.
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to anon, authenticated, service_role;
grant usage, select on all sequences in schema public to anon, authenticated, service_role;
-- Tables and sequences added by later migrations get the same access.
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant usage, select on sequences to anon, authenticated, service_role;

-- ═══ seed.sql ═══
-- Catalog data. Safe to run more than once.
-- Content (items, lessons, flashcards) is loaded separately with `npm run import:seed`.

insert into public.exams (id, name, has_major, sort_order) values
  ('beed', 'BEEd — Elementary', false, 1),
  ('bsed', 'BSEd — Secondary',  true,  2)
on conflict (id) do update set name = excluded.name, has_major = excluded.has_major, sort_order = excluded.sort_order;

insert into public.majors (id, name, sort_order) values
  ('english',    'English',                     1),
  ('filipino',   'Filipino',                    2),
  ('math',       'Mathematics',                 3),
  ('biosci',     'Biological Science',          4),
  ('physci',     'Physical Science',            5),
  ('socstud',    'Social Studies',              6),
  ('values',     'Values Education',            7),
  ('mapeh',      'MAPEH',                       8),
  ('tle',        'TLE',                         9),
  ('agrifish',   'Agriculture and Fishery Arts',10)
on conflict (id) do update set name = excluded.name, sort_order = excluded.sort_order;

insert into public.areas (id, kind, major_id, name, sort_order) values
  ('gened',  'gened',  null, 'General Education',      1),
  ('profed', 'profed', null, 'Professional Education', 2)
on conflict (id) do update set name = excluded.name, sort_order = excluded.sort_order;

-- One area per major: 'major-<major id>'
insert into public.areas (id, kind, major_id, name, sort_order)
select 'major-' || m.id, 'major', m.id, 'Major: ' || m.name, 10 + m.sort_order
from public.majors m
on conflict (id) do update set name = excluded.name, sort_order = excluded.sort_order;

-- Prices are NULL until the owner sets them (a plan without a price can't be bought).
-- Prices in centavos (₱299 = 29900; owner, 2026-12-04). NULL = "Price coming soon", can't be bought.
-- To change a price later: update public.plans set price_centavos = 34900 where id = 'beed-full';
insert into public.plans (id, name, description, exam_id, majors_included, is_addon, sort_order, price_centavos) values
  ('beed-full',   'BEEd Full',   'General Education + Professional Education',             'beed', 0, false, 1, 29900),
  ('bsed-full',   'BSEd Full',   'General Education + Professional Education + 1 major',   'bsed', 1, false, 2, 29900),
  ('extra-major', 'Extra major', 'Adds one more major to a BSEd plan',                     'bsed', 1, true,  3, null)
on conflict (id) do nothing;

insert into public.app_settings (id) values (true) on conflict (id) do nothing;

-- ═══ content ═══
-- Generated by scripts/import-seed.ts

-- gened
insert into public.topics (area_id, name, sort_order) values ('gened', 'English grammar', 1) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('gened', 'Vocabulary', 2) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('gened', 'Idioms', 3) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('gened', 'Filipino', 4) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('gened', 'Panitikan', 5) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('gened', 'Mathematics', 6) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('gened', 'Probability', 7) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('gened', 'Biology', 8) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('gened', 'Physics', 9) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('gened', 'Earth science', 10) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('gened', 'Philippine history', 11) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('gened', 'Constitution', 12) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('gened', 'Economics', 13) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('gened', 'Literature', 14) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('gened', 'ICT', 15) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('gened', 'Philosophy', 16) on conflict (area_id, name) do nothing;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge001', 'gened', (select id from public.topics where area_id = 'gened' and name = 'English grammar'), 'average', 'en', 'Each of the students ___ a laptop for the online exam.', ARRAY['have', 'has', 'are having', 'were having']::text[], 1, '“Each” is singular, so it takes the singular verb “has.” The phrase “of the students” does not change the subject.', ARRAY['“Have” is plural; it wrongly agrees with “students.”', NULL, '“Are having” is plural and is not used for possession here.', '“Were having” is plural and in the past tense.']::text[], 'Cross out “of the students” to find the real subject.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge002', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Vocabulary'), 'average', 'en', 'The principal''s reply was TERSE. The word in capital letters means:', ARRAY['Long and confusing', 'Brief and to the point', 'Rude and insulting', 'Funny and light']::text[], 1, 'Terse means using few words; brief and direct.', ARRAY['This is the opposite of terse.', NULL, 'A terse reply can sound cold, but the word itself means brief, not rude.', 'Terse has nothing to do with humor.']::text[], 'Terse = short.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge003', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Idioms'), 'average', 'en', '“Break the ice” means to:', ARRAY['Start a conversation in an awkward situation', 'Destroy something fragile', 'Calm someone down', 'Give up on a plan']::text[], 0, 'To break the ice is to ease tension and get people talking, often at a first meeting.', ARRAY[NULL, 'The idiom is not literal.', 'Calming someone is “to cool down,” not to break the ice.', 'Giving up is “to throw in the towel.”']::text[], 'Icebreakers start conversations.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge004', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Filipino'), 'average', 'fil', 'Alin ang kasingkahulugan ng salitang “marilag”?', ARRAY['pangit', 'maganda', 'malungkot', 'matapang']::text[], 1, 'Ang marilag ay nangangahulugang maganda o kaakit-akit.', ARRAY['Ang pangit ay kasalungat ng marilag.', NULL, 'Ang malungkot ay tungkol sa damdamin, hindi sa anyo.', 'Ang matapang ay tungkol sa lakas ng loob.']::text[], 'Marilag = maganda, kaakit-akit.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge005', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Panitikan'), 'average', 'fil', 'Ang “Florante at Laura” ay isinulat ni:', ARRAY['Jose Rizal', 'Francisco Balagtas', 'Andres Bonifacio', 'Lope K. Santos']::text[], 1, 'Si Francisco Balagtas ang may-akda ng awit na Florante at Laura.', ARRAY['Isinulat ni Rizal ang Noli Me Tangere at El Filibusterismo.', NULL, 'Kilala si Bonifacio sa Pag-ibig sa Tinubuang Lupa.', 'Isinulat ni Lope K. Santos ang nobelang Banaag at Sikat.']::text[], 'Balagtas = Florante at Laura.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge006', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Mathematics'), 'average', 'en', 'What is 15% of 240?', ARRAY['24', '32', '36', '40']::text[], 2, '0.15 × 240 = 36. A quick way: 10% is 24 and 5% is 12, so 24 + 12 = 36.', ARRAY['24 is only 10% of 240.', '32 does not match any simple percent of 240.', NULL, '40 is about 16.7% of 240.']::text[], 'Break percents into 10% and 5% chunks.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge007', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Mathematics'), 'average', 'en', 'Solve for x: 3x − 7 = 11', ARRAY['4', '5', '6', '7']::text[], 2, 'Add 7 to both sides: 3x = 18. Divide by 3: x = 6.', ARRAY['3(4) − 7 = 5, not 11.', '3(5) − 7 = 8, not 11.', NULL, '3(7) − 7 = 14, not 11.']::text[], 'Check by plugging your answer back in.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge008', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Mathematics'), 'average', 'en', 'A shirt costs ₱400 after a 20% discount. What was the original price?', ARRAY['₱480', '₱500', '₱420', '₱520']::text[], 1, 'After a 20% discount you pay 80%. So 0.80 × price = 400, and price = 400 ÷ 0.80 = ₱500.', ARRAY['₱480 comes from adding 20% of ₱400, but the discount was taken from the original price.', NULL, '₱420 has no basis in the problem.', '₱520 is too high; 20% off ₱520 is ₱416.']::text[], 'Divide the sale price by the percent you actually pay.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge009', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Probability'), 'average', 'en', 'A bag has 3 red and 5 blue balls. What is the probability of drawing a red ball?', ARRAY['3/5', '3/8', '5/8', '1/3']::text[], 1, 'Probability = favorable ÷ total = 3 ÷ 8.', ARRAY['3/5 divides red by blue, not by the total.', NULL, '5/8 is the probability of blue.', '1/3 has no basis in the numbers given.']::text[], 'Always divide by the TOTAL number of outcomes.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge010', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Biology'), 'average', 'en', 'Which organelle is the site of photosynthesis?', ARRAY['Mitochondrion', 'Chloroplast', 'Ribosome', 'Nucleus']::text[], 1, 'Chloroplasts contain chlorophyll, which captures light energy to make food.', ARRAY['The mitochondrion releases energy through cellular respiration.', NULL, 'Ribosomes make proteins.', 'The nucleus holds the genetic material.']::text[], 'Chloroplast makes food; mitochondrion releases energy.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge011', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Physics'), 'average', 'en', 'What is the SI unit of force?', ARRAY['Joule', 'Watt', 'Newton', 'Pascal']::text[], 2, 'Force is measured in newtons (N). 1 N = 1 kg·m/s².', ARRAY['The joule is the unit of work and energy.', 'The watt is the unit of power.', NULL, 'The pascal is the unit of pressure.']::text[], 'Force N, energy J, power W, pressure Pa.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge012', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Earth science'), 'average', 'en', 'Water boils at a lower temperature on a high mountain because:', ARRAY['The air pressure is lower', 'The air is colder', 'The water is purer', 'Gravity is stronger']::text[], 0, 'Boiling happens when vapor pressure equals air pressure. Lower air pressure at high altitude means water boils sooner.', ARRAY[NULL, 'Cold air would slow heating, not lower the boiling point.', 'Purity has a small effect and is not the reason.', 'Gravity is slightly weaker, not stronger, at high altitude.']::text[], 'Higher altitude, lower pressure, lower boiling point.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge013', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Earth science'), 'average', 'en', 'Which gas makes up most of Earth''s atmosphere?', ARRAY['Oxygen', 'Carbon dioxide', 'Nitrogen', 'Argon']::text[], 2, 'Nitrogen makes up about 78% of the atmosphere.', ARRAY['Oxygen is about 21%.', 'Carbon dioxide is far below 1%.', NULL, 'Argon is just under 1%.']::text[], 'Air is mostly nitrogen.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge014', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Philippine history'), 'average', 'en', 'Philippine independence was proclaimed on June 12, 1898, in:', ARRAY['Malolos, Bulacan', 'Kawit, Cavite', 'Tondo, Manila', 'Biak-na-Bato']::text[], 1, 'Emilio Aguinaldo proclaimed independence from his house in Kawit, Cavite.', ARRAY['Malolos is where the First Philippine Republic and its constitution were established.', NULL, 'Tondo is where the Katipunan was founded.', 'Biak-na-Bato is where a pact with Spain was signed in 1897.']::text[], 'Kawit = independence. Malolos = republic.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge015', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Constitution'), 'average', 'en', 'Under the 1987 Constitution, the President serves:', ARRAY['Two terms of four years', 'One term of five years', 'One term of six years, with no re-election', 'Two terms of six years']::text[], 2, 'The President is elected for six years and is not eligible for any re-election.', ARRAY['This is the US system, not the Philippine one.', 'The term is six years, not five.', NULL, 'Re-election is not allowed.']::text[], 'President: 6 years, one term.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge016', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Philippine history'), 'average', 'en', 'Who wrote Noli Me Tangere?', ARRAY['Marcelo H. del Pilar', 'Jose Rizal', 'Graciano Lopez Jaena', 'Emilio Jacinto']::text[], 1, 'Jose Rizal published Noli Me Tangere in 1887 in Berlin.', ARRAY['Del Pilar edited La Solidaridad and wrote Dasalan at Tocsohan.', NULL, 'Lopez Jaena was the first editor of La Solidaridad.', 'Jacinto wrote the Kartilya ng Katipunan.']::text[], 'Rizal: Noli (1887) and Fili (1891).', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge017', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Economics'), 'average', 'en', 'If the price of a good rises and all other factors stay the same, its quantity demanded:', ARRAY['Rises', 'Falls', 'Stays the same', 'Doubles']::text[], 1, 'The law of demand: price and quantity demanded move in opposite directions.', ARRAY['Rising demand with rising price breaks the law of demand.', NULL, 'Quantity demanded responds to price changes.', 'There is no fixed doubling rule.']::text[], 'Demand: price up, quantity down.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge018', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Literature'), 'average', 'en', 'A poem of 14 lines with a fixed rhyme scheme is a:', ARRAY['Haiku', 'Sonnet', 'Limerick', 'Ode']::text[], 1, 'A sonnet has 14 lines, such as the Shakespearean and Petrarchan forms.', ARRAY['A haiku has 3 lines of 5-7-5 syllables.', NULL, 'A limerick has 5 lines and a humorous tone.', 'An ode is a formal poem of praise with no fixed 14 lines.']::text[], 'Sonnet = 14.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge019', 'gened', (select id from public.topics where area_id = 'gened' and name = 'ICT'), 'average', 'en', 'Which of these is an input device?', ARRAY['Monitor', 'Printer', 'Keyboard', 'Speaker']::text[], 2, 'A keyboard sends data into the computer.', ARRAY['A monitor displays output.', 'A printer produces output on paper.', NULL, 'A speaker produces sound output.']::text[], 'Input goes in; output comes out.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ge020', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Philosophy'), 'average', 'en', 'The branch of philosophy that studies right and wrong conduct is:', ARRAY['Logic', 'Ethics', 'Aesthetics', 'Metaphysics']::text[], 1, 'Ethics studies morality, or what is right and wrong.', ARRAY['Logic studies correct reasoning.', NULL, 'Aesthetics studies beauty and art.', 'Metaphysics studies the nature of reality.']::text[], 'Ethics = morals. Aesthetics = beauty.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.lessons (legacy_id, area_id, topic_id, title, points, exam_tip, lang, sort_order, status, is_free_sample) values ('L-ge1', 'gened', NULL, 'Subject–verb agreement essentials', ARRAY['A singular subject takes a singular verb, and a plural subject takes a plural verb.', 'Indefinite pronouns such as each, every, everyone, either and neither are singular. Each of the students has a laptop.', 'With either or and neither nor, the verb agrees with the subject nearer to it. Neither the teacher nor the students were present.', 'Phrases like together with, as well as and along with do not change the subject. The principal, together with the teachers, is coming.']::text[], 'Cross out the phrase between the subject and the verb, then match the verb to the real subject.', 'en', 1, 'published', false) on conflict (legacy_id) do update set topic_id = excluded.topic_id, title = excluded.title, points = excluded.points, exam_tip = excluded.exam_tip, lang = excluded.lang, sort_order = excluded.sort_order, is_free_sample = excluded.is_free_sample;
insert into public.lessons (legacy_id, area_id, topic_id, title, points, exam_tip, lang, sort_order, status, is_free_sample) values ('L-ge2', 'gened', (select id from public.topics where area_id = 'gened' and name = 'Constitution'), 'The 1987 Constitution: quick facts', ARRAY['The President and Vice President are elected for a term of six years. The President cannot be re-elected.', 'Senators serve six years, with at most two consecutive terms. Members of the House serve three years, with at most three consecutive terms.', 'Article Three is the Bill of Rights. Article Fourteen covers education, science and technology, arts, culture and sports.', 'Religion may be taught in public schools during class hours at the written option of parents or guardians, without additional cost to the government.']::text[], 'Six years for the President and senators. Three years for House members and local officials.', 'en', 2, 'published', false) on conflict (legacy_id) do update set topic_id = excluded.topic_id, title = excluded.title, points = excluded.points, exam_tip = excluded.exam_tip, lang = excluded.lang, sort_order = excluded.sort_order, is_free_sample = excluded.is_free_sample;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('gened:card:each-every-neither', 'gened', 'Each / every / neither', 'Singular; takes a singular verb.', 'en', 1, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('gened:card:terse', 'gened', 'Terse', 'Brief and to the point.', 'en', 2, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('gened:card:break-the-ice', 'gened', 'Break the ice', 'Start a conversation in an awkward situation.', 'en', 3, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('gened:card:francisco-balagtas', 'gened', 'Francisco Balagtas', 'Author of Florante at Laura.', 'en', 4, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('gened:card:chloroplast', 'gened', 'Chloroplast', 'Organelle where photosynthesis happens.', 'en', 5, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('gened:card:newton', 'gened', 'Newton', 'SI unit of force.', 'en', 6, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('gened:card:kawit-cavite', 'gened', 'Kawit, Cavite', 'Where independence was proclaimed, June 12, 1898.', 'en', 7, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('gened:card:president-s-term', 'gened', 'President''s term', 'One term of six years, no re-election.', 'en', 8, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('gened:card:sonnet', 'gened', 'Sonnet', '14-line poem with a fixed rhyme scheme.', 'en', 9, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('gened:card:ethics', 'gened', 'Ethics', 'Branch of philosophy on right and wrong conduct.', 'en', 10, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;

-- major-english
insert into public.topics (area_id, name, sort_order) values ('major-english', 'Linguistics', 1) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('major-english', 'Morphology', 2) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('major-english', 'Syntax', 3) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('major-english', 'Figures of speech', 4) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('major-english', 'Literature', 5) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('major-english', 'Language teaching', 6) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('major-english', 'Language acquisition', 7) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('major-english', 'Reading', 8) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('major-english', 'Grammar', 9) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('major-english', 'Philippine literature', 10) on conflict (area_id, name) do nothing;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('en001', 'major-english', (select id from public.topics where area_id = 'major-english' and name = 'Linguistics'), 'average', 'en', 'The smallest unit of sound that can change the meaning of a word is a:', ARRAY['Morpheme', 'Phoneme', 'Syllable', 'Grapheme']::text[], 1, 'A phoneme is the smallest sound unit that distinguishes meaning, as in /p/ and /b/ in pat and bat.', ARRAY['A morpheme is the smallest unit of meaning, not sound.', NULL, 'A syllable is a larger unit built around a vowel sound.', 'A grapheme is a written letter or letter group.']::text[], 'Phone = sound. Morph = meaning.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('en002', 'major-english', (select id from public.topics where area_id = 'major-english' and name = 'Morphology'), 'average', 'en', 'How many morphemes are in the word “unhappiness”?', ARRAY['1', '2', '3', '4']::text[], 2, 'un- (not) + happy (root) + -ness (state of) = 3 morphemes.', ARRAY['The word clearly has parts that carry meaning.', 'This misses one affix.', NULL, 'There are only three meaningful parts.']::text[], 'Count prefix, root and suffix.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('en003', 'major-english', (select id from public.topics where area_id = 'major-english' and name = 'Syntax'), 'average', 'en', '“Although it rained, the game continued.” This is a ___ sentence.', ARRAY['Simple', 'Compound', 'Complex', 'Compound-complex']::text[], 2, 'It has one independent clause and one dependent clause (beginning with although), so it is complex.', ARRAY['A simple sentence has only one clause.', 'A compound sentence joins two independent clauses.', NULL, 'A compound-complex sentence needs at least two independent clauses.']::text[], 'Subordinator such as although, because or when = complex.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('en004', 'major-english', (select id from public.topics where area_id = 'major-english' and name = 'Figures of speech'), 'average', 'en', '“The classroom was a zoo after recess.” This is an example of:', ARRAY['Simile', 'Metaphor', 'Hyperbole', 'Personification']::text[], 1, 'It directly compares the classroom to a zoo without like or as, so it is a metaphor.', ARRAY['A simile uses like or as.', NULL, 'Hyperbole is exaggeration; the main device here is the direct comparison.', 'Personification gives human traits to non-human things.']::text[], 'No like/as = metaphor.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('en005', 'major-english', (select id from public.topics where area_id = 'major-english' and name = 'Literature'), 'average', 'en', '“Things Fall Apart” was written by:', ARRAY['Wole Soyinka', 'Chinua Achebe', 'Ngũgĩ wa Thiong''o', 'Nadine Gordimer']::text[], 1, 'Chinua Achebe of Nigeria wrote Things Fall Apart (1958).', ARRAY['Soyinka is a Nigerian playwright and Nobel laureate.', NULL, 'Ngũgĩ is a Kenyan novelist.', 'Gordimer is a South African novelist.']::text[], 'Achebe = Okonkwo, Things Fall Apart.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('en006', 'major-english', (select id from public.topics where area_id = 'major-english' and name = 'Language teaching'), 'average', 'en', 'A method that avoids the mother tongue and teaches only through the target language and demonstration is the:', ARRAY['Grammar-Translation Method', 'Direct Method', 'Audio-Lingual Method', 'Silent Way']::text[], 1, 'The Direct Method uses only the target language, with no translation.', ARRAY['Grammar-Translation relies on the mother tongue.', NULL, 'Audio-Lingual focuses on drills and repetition.', 'In the Silent Way the teacher talks very little and uses rods and charts.']::text[], 'No translation at all = Direct Method.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('en007', 'major-english', (select id from public.topics where area_id = 'major-english' and name = 'Language acquisition'), 'average', 'en', 'Krashen''s “i + 1” refers to:', ARRAY['Comprehensible input slightly above the learner''s current level', 'Grammar drills', 'Translation exercises', 'Correcting every error']::text[], 0, 'Learners acquire language best from input they mostly understand plus a bit more.', ARRAY[NULL, 'Drills are linked with Audio-Lingual teaching.', 'Translation is linked with Grammar-Translation.', 'Krashen warned that too much correction raises anxiety (the affective filter).']::text[], 'i = current level, +1 = a little beyond.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('en008', 'major-english', (select id from public.topics where area_id = 'major-english' and name = 'Reading'), 'average', 'en', 'Skimming is used to:', ARRAY['Find one specific detail', 'Get the general idea quickly', 'Memorize a text', 'Analyze an author''s style']::text[], 1, 'Skimming is fast reading for the main idea.', ARRAY['Finding a specific detail is scanning.', NULL, 'Memorizing needs slow, repeated reading.', 'Analyzing style needs close reading.']::text[], 'Skim = gist. Scan = specific.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('en009', 'major-english', (select id from public.topics where area_id = 'major-english' and name = 'Grammar'), 'average', 'en', 'If I ___ you, I would apologize right away.', ARRAY['was', 'were', 'am', 'be']::text[], 1, 'For unreal or hypothetical conditions, use the subjunctive “were” for all subjects.', ARRAY['“Was” is common in speech but not correct for formal hypothetical statements.', NULL, '“Am” does not fit an unreal past condition.', '“Be” is not used in this structure.']::text[], 'If I were… I would…', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('en010', 'major-english', (select id from public.topics where area_id = 'major-english' and name = 'Philippine literature'), 'average', 'en', '“May Day Eve” was written by:', ARRAY['Nick Joaquin', 'Jose Garcia Villa', 'Carlos Bulosan', 'Paz Marquez-Benitez']::text[], 0, 'Nick Joaquin wrote May Day Eve, a story about a mirror ritual and memory.', ARRAY[NULL, 'Villa is known for comma poems.', 'Bulosan wrote America Is in the Heart.', 'Marquez-Benitez wrote Dead Stars.']::text[], 'Joaquin = May Day Eve.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.lessons (legacy_id, area_id, topic_id, title, points, exam_tip, lang, sort_order, status, is_free_sample) values ('L-en1', 'major-english', (select id from public.topics where area_id = 'major-english' and name = 'Language teaching'), 'Language teaching approaches', ARRAY['The Grammar-Translation Method teaches through grammar rules and translation, often using the mother tongue.', 'The Direct Method uses only the target language, with demonstration and pictures, and no translation.', 'The Audio-Lingual Method relies on drills, repetition and habit formation, based on behaviorism.', 'Communicative Language Teaching focuses on real communication and meaning over form.', 'Stephen Krashen''s input hypothesis says learners acquire language through comprehensible input slightly above their level, called i plus one.']::text[], 'No mother tongue at all means Direct Method. Drills and pattern practice mean Audio-Lingual.', 'en', 1, 'published', false) on conflict (legacy_id) do update set topic_id = excluded.topic_id, title = excluded.title, points = excluded.points, exam_tip = excluded.exam_tip, lang = excluded.lang, sort_order = excluded.sort_order, is_free_sample = excluded.is_free_sample;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('major-english:card:phoneme', 'major-english', 'Phoneme', 'Smallest sound unit that changes meaning.', 'en', 1, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('major-english:card:morpheme', 'major-english', 'Morpheme', 'Smallest unit of meaning.', 'en', 2, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('major-english:card:i-1', 'major-english', 'i + 1', 'Krashen: input just above current level.', 'en', 3, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('major-english:card:skimming', 'major-english', 'Skimming', 'Reading quickly for the general idea.', 'en', 4, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('major-english:card:scanning', 'major-english', 'Scanning', 'Reading quickly for a specific detail.', 'en', 5, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('major-english:card:metaphor', 'major-english', 'Metaphor', 'Direct comparison without like or as.', 'en', 6, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;

-- major-math
insert into public.topics (area_id, name, sort_order) values ('major-math', 'Calculus', 1) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('major-math', 'Geometry', 2) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('major-math', 'Algebra', 3) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('major-math', 'Logarithms', 4) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('major-math', 'Sequences', 5) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('major-math', 'Analytic geometry', 6) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('major-math', 'Counting', 7) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('major-math', 'Trigonometry', 8) on conflict (area_id, name) do nothing;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ma001', 'major-math', (select id from public.topics where area_id = 'major-math' and name = 'Calculus'), 'average', 'en', 'What is the derivative of x³?', ARRAY['x²', '3x²', '3x', 'x⁴/4']::text[], 1, 'Power rule: d/dx of xⁿ = n·xⁿ⁻¹, so x³ becomes 3x².', ARRAY['The coefficient 3 is missing.', NULL, 'The exponent should drop by one, to 2, not to 1.', 'x⁴/4 is the integral, not the derivative.']::text[], 'Bring the exponent down, then subtract one.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ma002', 'major-math', (select id from public.topics where area_id = 'major-math' and name = 'Geometry'), 'average', 'en', 'What is the sum of the interior angles of a hexagon?', ARRAY['540°', '720°', '900°', '1080°']::text[], 1, '(n − 2) × 180° = (6 − 2) × 180° = 720°.', ARRAY['540° is for a pentagon.', NULL, '900° is for a heptagon.', '1080° is for an octagon.']::text[], '(n − 2) × 180°', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ma003', 'major-math', (select id from public.topics where area_id = 'major-math' and name = 'Algebra'), 'average', 'en', 'Solve x² − 5x + 6 = 0.', ARRAY['x = 2 or x = 3', 'x = −2 or x = −3', 'x = 1 or x = 6', 'x = −1 or x = 6']::text[], 0, 'Factor: (x − 2)(x − 3) = 0, so x = 2 or 3.', ARRAY[NULL, 'These signs are wrong; (−2)² − 5(−2) + 6 = 20, not 0.', '1 and 6 multiply to 6 but add to 7, not 5.', 'These give x² − 5x − 6, not +6.']::text[], 'Find two numbers that multiply to c and add to −b.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ma004', 'major-math', (select id from public.topics where area_id = 'major-math' and name = 'Logarithms'), 'average', 'en', 'log₂ 32 = ?', ARRAY['4', '5', '6', '16']::text[], 1, '2⁵ = 32, so log₂ 32 = 5.', ARRAY['2⁴ = 16, not 32.', NULL, '2⁶ = 64.', '16 is 32 ÷ 2, not the logarithm.']::text[], 'A log asks: what power?', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ma005', 'major-math', (select id from public.topics where area_id = 'major-math' and name = 'Sequences'), 'average', 'en', 'What is the 20th term of the arithmetic sequence 4, 9, 14, …?', ARRAY['99', '100', '104', '95']::text[], 0, 'a₁ = 4, d = 5. a₂₀ = 4 + 19(5) = 99.', ARRAY[NULL, '100 is not in this sequence at all; every term ends in 4 or 9.', '104 comes from using n instead of (n − 1): 4 + 20(5). It is the 21st term.', '95 is not in this sequence either; every term ends in 4 or 9.']::text[], 'Use (n − 1), not n.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ma006', 'major-math', (select id from public.topics where area_id = 'major-math' and name = 'Analytic geometry'), 'average', 'en', 'What is the distance between (1, 2) and (4, 6)?', ARRAY['5', '7', '25', '√7']::text[], 0, '√[(4 − 1)² + (6 − 2)²] = √(9 + 16) = √25 = 5.', ARRAY[NULL, '7 is 3 + 4; the differences must be squared first.', '25 is the distance squared; take the square root.', '√7 comes from adding 3 + 4 under the root.']::text[], 'A 3-4-5 triangle hides in many distance problems.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ma007', 'major-math', (select id from public.topics where area_id = 'major-math' and name = 'Analytic geometry'), 'average', 'en', 'What is the slope of the line 2x + 3y = 6?', ARRAY['2/3', '−2/3', '3/2', '−3/2']::text[], 1, 'Solve for y: y = −(2/3)x + 2. The slope is −2/3.', ARRAY['The sign is wrong; moving 2x across makes it negative.', NULL, 'This is the reciprocal, with the wrong sign too.', 'This is the negative reciprocal, the slope of a perpendicular line.']::text[], 'For Ax + By = C, slope = −A/B.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ma008', 'major-math', (select id from public.topics where area_id = 'major-math' and name = 'Counting'), 'average', 'en', 'In how many ways can the letters of MATH be arranged?', ARRAY['12', '16', '24', '4']::text[], 2, 'Four different letters: 4! = 4 × 3 × 2 × 1 = 24.', ARRAY['12 is 4 × 3, which stops too early.', '16 is 4 × 4, which allows repeats.', NULL, '4 counts the letters, not the arrangements.']::text[], 'All different objects in a row = n!', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ma009', 'major-math', (select id from public.topics where area_id = 'major-math' and name = 'Trigonometry'), 'average', 'en', 'sin 30° = ?', ARRAY['1/2', '√3/2', '1', '√2/2']::text[], 0, 'In a 30-60-90 triangle, the side opposite 30° is half the hypotenuse, so sin 30° = 1/2.', ARRAY[NULL, '√3/2 is sin 60° or cos 30°.', '1 is sin 90°.', '√2/2 is sin 45°.']::text[], 'sin 30, 45, 60 = 1/2, √2/2, √3/2.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('ma010', 'major-math', (select id from public.topics where area_id = 'major-math' and name = 'Geometry'), 'average', 'en', 'What is the area of a circle with radius 7 cm? (Use π = 22/7.)', ARRAY['44 cm²', '154 cm²', '144 cm²', '49 cm²']::text[], 1, 'A = πr² = (22/7)(49) = 154 cm².', ARRAY['44 cm is the circumference, 2πr.', NULL, '144 has no basis in the formula.', '49 is r² without π.']::text[], 'Area uses r²; circumference uses 2r.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.lessons (legacy_id, area_id, topic_id, title, points, exam_tip, lang, sort_order, status, is_free_sample) values ('L-ma1', 'major-math', NULL, 'Formulas you must memorize', ARRAY['Sum of interior angles of a polygon with n sides: n minus 2, times 180 degrees.', 'Distance between two points: the square root of x2 minus x1 squared, plus y2 minus y1 squared.', 'Slope of a line in the form A x plus B y equals C: negative A over B.', 'The nth term of an arithmetic sequence: a1 plus n minus 1, times d.', 'Permutations of n different objects: n factorial.']::text[], 'Write the formula first, then plug in. Most mistakes come from rushing the substitution.', 'en', 1, 'published', false) on conflict (legacy_id) do update set topic_id = excluded.topic_id, title = excluded.title, points = excluded.points, exam_tip = excluded.exam_tip, lang = excluded.lang, sort_order = excluded.sort_order, is_free_sample = excluded.is_free_sample;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('major-math:card:interior-angle-sum', 'major-math', 'Interior angle sum', '(n − 2) × 180°', 'en', 1, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('major-math:card:d-dx-of-xn', 'major-math', 'd/dx of xⁿ', 'n·xⁿ⁻¹', 'en', 2, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('major-math:card:arithmetic-nth-term', 'major-math', 'Arithmetic nth term', 'a₁ + (n − 1)d', 'en', 3, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('major-math:card:sin-30', 'major-math', 'sin 30°', '1/2', 'en', 4, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('major-math:card:area-of-a-circle', 'major-math', 'Area of a circle', 'πr²', 'en', 5, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;

-- profed
insert into public.topics (area_id, name, sort_order) values ('profed', 'Piaget', 1) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Vygotsky', 2) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Erikson', 3) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Kohlberg', 4) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Freud', 5) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Bronfenbrenner', 6) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Behaviorism', 7) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Bandura', 8) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Thorndike', 9) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Gestalt', 10) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Bruner', 11) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Ausubel', 12) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Multiple intelligences', 13) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Metacognition', 14) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Maslow', 15) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Assessment', 16) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Validity', 17) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Reliability', 18) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Item analysis', 19) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Statistics', 20) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Rubrics', 21) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Authentic assessment', 22) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'DepEd policies', 23) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Bloom''s taxonomy', 24) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Questioning', 25) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Educational technology', 26) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Teaching strategies', 27) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Curriculum', 28) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Philosophy', 29) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Laws', 30) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'Code of Ethics', 31) on conflict (area_id, name) do nothing;
insert into public.topics (area_id, name, sort_order) values ('profed', 'PPST', 32) on conflict (area_id, name) do nothing;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe001', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Piaget'), 'average', 'en', 'A 4-year-old insists that the moon follows her because it wants to play with her. This shows:', ARRAY['Conservation', 'Animism', 'Object permanence', 'Hypothetical-deductive reasoning']::text[], 1, 'Animism is giving life and feelings to non-living things. It is a marker of Piaget''s preoperational stage (about 2 to 7 years).', ARRAY['Conservation is knowing that amount stays the same when shape changes. It appears later, in the concrete operational stage.', NULL, 'Object permanence is knowing a hidden object still exists. It develops in the sensorimotor stage, before age 2.', 'Hypothetical-deductive reasoning is testing ideas in the mind. It belongs to the formal operational stage of adolescents.']::text[], 'Preoperational markers: animism, egocentrism, centration, irreversibility.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe002', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Piaget'), 'average', 'en', 'Which task can a typical 8-year-old do that a typical 5-year-old usually cannot?', ARRAY['Tell that two rows of six coins still have the same number even when one row is spread out', 'Name the basic colors', 'Stack five blocks into a tower', 'Look for a toy hidden under a blanket']::text[], 0, 'Number conservation develops in the concrete operational stage (about 7 to 11). A 5-year-old usually thinks the longer row has more coins.', ARRAY[NULL, 'Most children can name colors well before age 5, so this does not separate the two ages.', 'Stacking blocks is a motor skill that toddlers already have.', 'Searching for a hidden toy shows object permanence, which is achieved by about age 2.']::text[], 'When a question compares a 5-year-old and an 8-year-old, look for conservation.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe003', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Vygotsky'), 'average', 'en', 'A pupil can solve two-step word problems only when the teacher gives hints. These problems are within the pupil''s:', ARRAY['Zone of actual development', 'Zone of proximal development', 'Schema', 'Frustration level']::text[], 1, 'The zone of proximal development is what a learner can do with guidance but not yet alone. Hints from the teacher make the task possible.', ARRAY['The zone of actual development is what the pupil can already do alone. Here the pupil still needs hints.', NULL, 'Schema is Piaget''s term for a mental framework, not a range of tasks that need help.', 'Frustration level means the task is too hard even with help. Here the pupil succeeds with hints.']::text[], 'Can do with help = ZPD. Can do alone = actual development.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe004', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Vygotsky'), 'average', 'en', 'Which teacher action is the best example of scaffolding?', ARRAY['Giving the answer key so pupils can check their work', 'Giving fewer and fewer prompts as the pupil gains mastery', 'Letting pupils work alone from the very start', 'Repeating the same lecture word for word']::text[], 1, 'Scaffolding is temporary support that is gradually removed as the learner becomes independent.', ARRAY['An answer key gives answers but does not build the learner''s ability step by step.', NULL, 'Working alone from the start gives no support at all, so there is nothing to scaffold.', 'Repeating a lecture does not adjust support to the learner''s growing skill.']::text[], 'Scaffolding always fades. If support never fades, it is not scaffolding.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe005', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Erikson'), 'average', 'en', 'High school students trying out different styles, friend groups and career dreams are in Erikson''s stage of:', ARRAY['Industry vs inferiority', 'Identity vs role confusion', 'Intimacy vs isolation', 'Initiative vs guilt']::text[], 1, 'Adolescents (about 12 to 18) work on identity vs role confusion. Experimenting with roles is how they build a sense of self.', ARRAY['Industry vs inferiority is the stage of elementary pupils, ages 6 to 12.', NULL, 'Intimacy vs isolation is the young adult stage, about building close relationships.', 'Initiative vs guilt is the preschool stage, ages 3 to 5.']::text[], 'Elementary = industry. High school = identity.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe006', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Erikson'), 'average', 'en', 'A Grade 3 pupil who keeps failing tasks and never receives praise is at risk of developing a sense of:', ARRAY['Mistrust', 'Shame and doubt', 'Inferiority', 'Stagnation']::text[], 2, 'School-age children (6 to 12) face industry vs inferiority. Repeated failure without encouragement leads to feelings of inferiority.', ARRAY['Mistrust comes from the infancy stage, trust vs mistrust.', 'Shame and doubt come from the toddler stage, autonomy vs shame and doubt.', NULL, 'Stagnation belongs to middle adulthood, generativity vs stagnation.']::text[], 'Match the age first, then the crisis.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe007', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Kohlberg'), 'average', 'en', 'A student says, “I won''t cheat because I might get caught and punished.” His moral reasoning is at the:', ARRAY['Preconventional level', 'Conventional level', 'Postconventional level', 'Universal ethical principle stage']::text[], 0, 'Avoiding punishment is Kohlberg''s first stage, under the preconventional level.', ARRAY[NULL, 'The conventional level is about approval of others and obeying laws, not fear of punishment.', 'The postconventional level is based on principles and social contracts.', 'Universal ethical principles is the highest stage, guided by conscience, not fear.']::text[], 'Punishment or reward = preconventional.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe008', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Kohlberg'), 'average', 'en', '“Rules are rules. The school handbook says so.” This reflects Kohlberg''s stage of:', ARRAY['Good boy–good girl orientation', 'Law and order orientation', 'Social contract orientation', 'Instrumental exchange']::text[], 1, 'Following rules because they are the rules is stage 4, law and order, under the conventional level.', ARRAY['Good boy–good girl is about pleasing others and winning approval.', NULL, 'Social contract sees rules as agreements that can be changed for the common good.', 'Instrumental exchange is “you scratch my back, I scratch yours,” a preconventional stage.']::text[], 'Obeying rules for their own sake = law and order.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe009', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Freud'), 'average', 'en', 'In Freud''s theory, the part of personality that acts as one''s conscience is the:', ARRAY['Id', 'Ego', 'Superego', 'Libido']::text[], 2, 'The superego holds moral standards and acts as the inner voice saying what is right and wrong.', ARRAY['The id seeks pleasure and acts on impulse.', 'The ego balances the id and the superego using reality.', NULL, 'Libido is psychic energy, not a part of personality.']::text[], 'Id wants, superego forbids, ego decides.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe010', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Bronfenbrenner'), 'average', 'en', 'A parent''s long work hours limit time with the child at home. In Bronfenbrenner''s theory, the parent''s workplace is part of the child''s:', ARRAY['Microsystem', 'Mesosystem', 'Exosystem', 'Chronosystem']::text[], 2, 'The exosystem includes settings the child is not directly in but which still affect the child, such as a parent''s workplace.', ARRAY['The microsystem is the child''s immediate settings, such as home and classroom.', 'The mesosystem is the link between microsystems, such as parent–teacher meetings.', NULL, 'The chronosystem refers to changes over time, such as a family move or divorce.']::text[], 'Child not inside it but affected by it = exosystem.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe011', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Behaviorism'), 'average', 'en', 'A teacher excuses students who finish all homework from the Friday quiz, and homework completion goes up. This is:', ARRAY['Positive reinforcement', 'Negative reinforcement', 'Punishment', 'Extinction']::text[], 1, 'Removing something unpleasant (the quiz) to increase a behavior (doing homework) is negative reinforcement.', ARRAY['Positive reinforcement adds something pleasant, like a sticker or praise.', NULL, 'Punishment decreases a behavior. Here the behavior increased.', 'Extinction is withholding reinforcement so a behavior fades.']::text[], 'Reinforcement always increases behavior. Positive adds, negative removes.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe012', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Behaviorism'), 'average', 'en', 'A pupil who was loudly scolded during Math now feels anxious at the mere sight of a Math book. This is best explained by:', ARRAY['Operant conditioning', 'Classical conditioning', 'Observational learning', 'Insight learning']::text[], 1, 'The Math book (neutral stimulus) became paired with scolding (which triggers fear). This involuntary emotional response is classical conditioning.', ARRAY['Operant conditioning is about voluntary behavior shaped by consequences, not automatic emotions.', NULL, 'Observational learning requires watching a model. The pupil experienced it directly.', 'Insight learning is a sudden understanding of a problem, not a learned fear.']::text[], 'Automatic emotions and fears = classical conditioning.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe013', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Bandura'), 'average', 'en', 'Pupils begin tidying their desks after seeing a classmate praised for doing so. This illustrates:', ARRAY['Vicarious reinforcement', 'Shaping', 'Classical conditioning', 'Chaining']::text[], 0, 'Seeing someone else rewarded and then copying the behavior is vicarious reinforcement, from Bandura''s social learning theory.', ARRAY[NULL, 'Shaping rewards small steps toward a target behavior of the learner himself.', 'Classical conditioning pairs stimuli; no observation of a model is involved.', 'Chaining links several behaviors into a sequence.']::text[], 'Learned by watching others get rewarded = vicarious.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe014', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Thorndike'), 'average', 'en', 'Thorndike''s law of exercise states that:', ARRAY['Connections become stronger with practice', 'Satisfying results strengthen a response', 'Learning happens best when the learner is ready', 'Learning comes from sudden insight']::text[], 0, 'The law of exercise says practice strengthens the stimulus–response connection; disuse weakens it.', ARRAY[NULL, 'This is the law of effect.', 'This is the law of readiness.', 'Insight is a Gestalt idea, not one of Thorndike''s laws.']::text[], 'Readiness, exercise, effect: ready, practice, satisfaction.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe015', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Gestalt'), 'average', 'en', 'Learning that happens through a sudden grasp of relationships, as in Köhler''s chimpanzee studies, is called:', ARRAY['Trial-and-error learning', 'Insight learning', 'Rote learning', 'Classical conditioning']::text[], 1, 'Köhler''s chimps suddenly stacked boxes to reach bananas. This “aha” moment is insight learning, a Gestalt idea.', ARRAY['Trial and error is gradual and is linked with Thorndike''s cats.', NULL, 'Rote learning is memorizing without understanding.', 'Classical conditioning pairs stimuli; it involves no problem solving.']::text[], 'Sudden “aha” = insight = Gestalt.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe016', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Bruner'), 'average', 'en', 'Bruner''s three modes of representation, in order of development, are:', ARRAY['Iconic, enactive, symbolic', 'Enactive, iconic, symbolic', 'Symbolic, iconic, enactive', 'Enactive, symbolic, iconic']::text[], 1, 'Learners move from doing (enactive) to images (iconic) to words and symbols (symbolic).', ARRAY['Iconic does not come first; children act on objects before using images.', NULL, 'This is the reverse order.', 'Symbolic is the most abstract, so it comes last.']::text[], 'E-I-S: do it, see it, say it.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe017', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Ausubel'), 'average', 'en', 'A teacher opens a lesson on the circulatory system by comparing it to a city''s road network. This is an example of:', ARRAY['An advance organizer', 'Discovery learning', 'Drill', 'Programmed instruction']::text[], 0, 'An advance organizer (Ausubel) is an introductory frame that links new content to what learners already know.', ARRAY[NULL, 'In discovery learning, students find the concept themselves. Here the teacher gives the frame.', 'Drill is repeated practice of a skill.', 'Programmed instruction presents material in small steps with immediate feedback.']::text[], 'Analogy or overview at the start of a lesson = advance organizer.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe018', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Multiple intelligences'), 'average', 'en', 'A pupil learns best by building models, acting out scenes and moving around. The pupil shows strong:', ARRAY['Logical-mathematical intelligence', 'Bodily-kinesthetic intelligence', 'Intrapersonal intelligence', 'Naturalist intelligence']::text[], 1, 'Bodily-kinesthetic intelligence is learning through movement and hands-on activity.', ARRAY['Logical-mathematical intelligence is about numbers, patterns and reasoning.', NULL, 'Intrapersonal intelligence is self-knowledge and reflection.', 'Naturalist intelligence is recognizing and classifying things in nature.']::text[], 'Hands and body = kinesthetic.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe019', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Metacognition'), 'average', 'en', 'Which question best promotes metacognition?', ARRAY['What is the capital of Japan?', 'How did you arrive at your answer, and what would you do differently next time?', 'Who wrote Noli Me Tangere?', 'What is 7 × 8?']::text[], 1, 'Metacognition is thinking about one''s own thinking. Asking students to explain and evaluate their process builds it.', ARRAY['This only recalls a fact.', NULL, 'This only recalls a fact.', 'This only checks a math fact.']::text[], 'Metacognition questions ask “how did you think?”', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe020', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Maslow'), 'average', 'en', 'A pupil who skipped breakfast cannot focus on the lesson. According to Maslow:', ARRAY['Self-actualization must be met first', 'Physiological needs must be met before higher needs', 'Esteem needs come before all others', 'Learning does not depend on needs']::text[], 1, 'Maslow''s hierarchy puts physiological needs like food at the base. Higher needs such as learning come after basic needs are met.', ARRAY['Self-actualization is at the top of the hierarchy, not the first need.', NULL, 'Esteem needs come after physiological, safety and belonging needs.', 'Maslow argued the opposite: unmet needs block higher functioning.']::text[], 'Hungry or unsafe learners cannot focus. Basic needs first.', 'published', true) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe021', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Assessment'), 'average', 'en', 'A test given before instruction to find out what pupils already know is a:', ARRAY['Summative test', 'Pre-test', 'Post-test', 'Achievement test']::text[], 1, 'A pre-test measures entry knowledge and skills before teaching begins.', ARRAY['A summative test is given at the end to grade learning.', NULL, 'A post-test is given after instruction.', 'An achievement test measures what was learned after instruction.']::text[], 'Before = pre-test. After = post-test.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe022', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Assessment'), 'average', 'en', 'Daily exit slips that the teacher uses to adjust the next lesson are an example of:', ARRAY['Formative assessment', 'Summative assessment', 'Norm-referenced testing', 'Placement testing']::text[], 0, 'Formative assessment happens during learning and is used to improve teaching, not to give final grades.', ARRAY[NULL, 'Summative assessment comes at the end of a unit or quarter to grade learning.', 'Norm-referenced tests compare a student with others in a group.', 'Placement tests decide which level or class a learner should join.']::text[], 'Used to adjust teaching = formative.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe023', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Validity'), 'average', 'en', 'A test is valid when it:', ARRAY['Gives consistent results every time', 'Measures what it is supposed to measure', 'Is quick and easy to score', 'Has many items']::text[], 1, 'Validity is the degree to which a test measures what it intends to measure.', ARRAY['Consistency is reliability, not validity.', NULL, 'Easy scoring is scorability, a practical quality.', 'Length can help reliability but does not make a test valid.']::text[], 'Valid = accurate target. Reliable = consistent.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe024', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Reliability'), 'average', 'en', 'Giving the same test twice to the same group two weeks apart and correlating the scores checks:', ARRAY['Test-retest reliability', 'Content validity', 'Split-half reliability', 'Inter-rater reliability']::text[], 0, 'Test-retest reliability checks whether scores stay stable over time.', ARRAY[NULL, 'Content validity checks whether items cover the intended lessons.', 'Split-half reliability compares two halves of one test given once.', 'Inter-rater reliability checks agreement between different scorers.']::text[], 'Same test, two times = test-retest.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe025', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Validity'), 'average', 'en', 'A Table of Specifications mainly helps a teacher ensure:', ARRAY['Content validity', 'Test-retest reliability', 'Fast checking', 'Norm-referencing']::text[], 0, 'A TOS is a blueprint that matches items to objectives and time spent, so the test covers the content fairly. That is content validity.', ARRAY[NULL, 'Test-retest reliability needs two administrations, not a blueprint.', 'A TOS does not speed up checking.', 'A TOS does not compare students with each other.']::text[], 'TOS = content validity.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe026', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Item analysis'), 'average', 'en', '45 of 50 students answered an item correctly, so its difficulty index is 0.90. The item is:', ARRAY['Very difficult', 'Average', 'Very easy', 'Invalid']::text[], 2, 'The difficulty index is the proportion who answered correctly. The higher the value, the easier the item. 0.90 is very easy.', ARRAY['A very difficult item has a low value, near 0.', 'Average items are around 0.40 to 0.60.', NULL, 'Difficulty alone does not show whether an item is valid.']::text[], 'Difficulty index is really an “easiness” index.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe027', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Item analysis'), 'average', 'en', 'An item has a discrimination index of –0.25. What should the teacher do?', ARRAY['Retain it as is', 'Revise or discard it', 'Use it as a bonus item', 'Make it the first item']::text[], 1, 'A negative index means more students from the lower group got it right than from the upper group. The item is faulty.', ARRAY['Keeping a faulty item lowers the quality of the test.', NULL, 'A faulty item should be fixed, not kept as a bonus.', 'Its position does not fix the problem.']::text[], 'Negative discrimination = revise or reject.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe028', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Statistics'), 'average', 'en', 'In the scores 70, 75, 75, 80 and 100, which measure is pulled most by the score of 100?', ARRAY['Mode', 'Median', 'Mean', 'None of them']::text[], 2, 'The mean uses every value, so one extreme score pulls it up. Here the mean is 80 while the median is 75.', ARRAY['The mode is the most frequent score, 75. It ignores the 100.', 'The median is the middle score, 75. It resists extremes.', NULL, 'The mean is clearly affected.']::text[], 'Extreme scores? Report the median.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe029', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Statistics'), 'average', 'en', 'Most students got high scores, with only a few low scores. The distribution is:', ARRAY['Positively skewed', 'Negatively skewed', 'Normal', 'Bimodal']::text[], 1, 'When most scores are high and the tail points to the low end, the distribution is negatively skewed. The test was likely easy.', ARRAY['Positively skewed means most scores are low, with a tail toward high scores.', NULL, 'A normal curve is symmetrical, with most scores in the middle.', 'Bimodal means two peaks.']::text[], 'The tail names the skew: tail on the left = negative.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe030', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Statistics'), 'average', 'en', 'A student has a percentile rank of 85. This means the student:', ARRAY['Answered 85% of the items correctly', 'Scored higher than 85% of the examinees', 'Got a score of 85', 'Belongs to the top 85 examinees']::text[], 1, 'A percentile rank tells the percentage of examinees whose scores are below the student''s score.', ARRAY['Percent correct is a different measure.', NULL, 'A percentile rank is not the raw score.', 'It is a percentage of the group, not a count of people.']::text[], 'Percentile = compared with people, not items.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe031', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Assessment'), 'average', 'en', 'A test that reports whether each pupil reached 80% mastery of the competencies is:', ARRAY['Norm-referenced', 'Criterion-referenced', 'A standardized aptitude test', 'A projective test']::text[], 1, 'Criterion-referenced tests compare performance with a fixed standard, such as a mastery level.', ARRAY['Norm-referenced tests compare a pupil with other pupils.', NULL, 'Aptitude tests predict future performance; they do not check mastery of lessons.', 'Projective tests explore personality using ambiguous stimuli.']::text[], 'Against a standard = criterion. Against other people = norm.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe032', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Statistics'), 'average', 'en', 'Ana''s z-score is +2.0 in Science and +0.5 in Math. This means:', ARRAY['She did better in Math', 'She did better in Science compared with her class', 'Both scores are below average', 'The tests were unfair']::text[], 1, 'A z-score shows how many standard deviations a score is above the mean. +2.0 is much further above average than +0.5.', ARRAY['+0.5 is lower than +2.0, so Math is her weaker subject.', NULL, 'Both z-scores are positive, so both are above average.', 'z-scores compare a student with the group; they say nothing about fairness.']::text[], 'Higher z = better relative standing.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe033', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Rubrics'), 'average', 'en', 'A rubric that gives one overall score for an essay, without separate criteria, is:', ARRAY['Analytic', 'Holistic', 'A checklist', 'An anecdotal record']::text[], 1, 'A holistic rubric judges the work as a whole and gives a single score.', ARRAY['An analytic rubric scores each criterion separately, such as content, organization and mechanics.', NULL, 'A checklist only marks whether something is present or absent.', 'An anecdotal record is a written note about an observed incident.']::text[], 'One score = holistic. Many criteria = analytic.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe034', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Authentic assessment'), 'average', 'en', 'Which is the most authentic way to assess skill in writing a request letter?', ARRAY['A multiple-choice test on the parts of a letter', 'Having students write an actual letter to a local office', 'A matching-type test on letter formats', 'Identifying errors in a sample letter']::text[], 1, 'Authentic assessment asks students to perform real-world tasks. Writing a real letter shows the actual skill.', ARRAY['This tests knowledge about letters, not the skill of writing one.', NULL, 'Matching tests recognition, not performance.', 'Finding errors is useful but is not the full task of writing.']::text[], 'Authentic = real task, real audience.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe035', 'profed', (select id from public.topics where area_id = 'profed' and name = 'DepEd policies'), 'average', 'en', 'Under DepEd Order No. 8, s. 2015, the components of summative assessment are:', ARRAY['Quizzes, recitation and projects', 'Written Work, Performance Tasks and Quarterly Assessment', 'Attendance, behavior and exams', 'Portfolio, journal and periodical test']::text[], 1, 'DO 8, s. 2015 groups summative assessment into Written Work, Performance Tasks and Quarterly Assessment.', ARRAY['These are activities, not the official components.', NULL, 'Attendance and behavior are not grade components under this order.', 'These are tools that may be used, but they are not the official components.']::text[], 'WW, PT, QA.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe036', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Bloom''s taxonomy'), 'average', 'en', 'Which is the highest level in the revised Bloom''s taxonomy?', ARRAY['Evaluating', 'Creating', 'Analyzing', 'Applying']::text[], 1, 'The 2001 revision (Anderson and Krathwohl) placed creating at the top: remember, understand, apply, analyze, evaluate, create.', ARRAY['Evaluating was highest in the original 1956 version, but it is second-highest in the revised one.', NULL, 'Analyzing is fourth.', 'Applying is third.']::text[], 'Revised Bloom ends with CREATE.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe037', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Bloom''s taxonomy'), 'average', 'en', '“Design an experiment to test which paper towel absorbs the most water” targets which level?', ARRAY['Remembering', 'Understanding', 'Applying', 'Creating']::text[], 3, 'Designing something new, such as an experiment, is creating.', ARRAY['Remembering is recalling facts.', 'Understanding is explaining ideas in one''s own words.', 'Applying is using a known procedure in a new situation.', NULL]::text[], 'Design, compose, construct, plan = creating.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe038', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Questioning'), 'average', 'en', 'Which is the best sequence when asking a question in class?', ARRAY['Call a name, ask, pause', 'Ask, pause, call a name', 'Ask, then call a name right away', 'Pause, call a name, ask']::text[], 1, 'Asking first and pausing (wait time) makes every student think before anyone is called.', ARRAY['Calling a name first lets the rest of the class stop thinking.', NULL, 'Without wait time, students have no chance to think.', 'Calling a name before asking has the same problem as the first choice.']::text[], 'Ask → pause → call.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe039', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Educational technology'), 'average', 'en', 'In Dale''s Cone of Experience, the most concrete experience is:', ARRAY['Verbal symbols', 'Direct purposeful experiences', 'Motion pictures', 'Exhibits']::text[], 1, 'Direct purposeful experiences are at the base of the cone, the most concrete.', ARRAY['Verbal symbols are at the tip, the most abstract.', NULL, 'Motion pictures are in the middle of the cone.', 'Exhibits are also in the middle.']::text[], 'Base = concrete (doing). Tip = abstract (words).', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe040', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Teaching strategies'), 'average', 'en', 'In the Jigsaw technique, each group member:', ARRAY['Studies the whole topic alone', 'Becomes the expert on one part and teaches it to the group', 'Competes with the other members', 'Only listens to the group leader']::text[], 1, 'In Jigsaw, each member masters one piece and teaches it to the others, so everyone depends on each other.', ARRAY['Jigsaw splits the topic; no one studies all of it alone.', NULL, 'Jigsaw is cooperative, not competitive.', 'Every member teaches, not only the leader.']::text[], 'Jigsaw = expert pieces that complete the puzzle.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe041', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Teaching strategies'), 'average', 'en', 'A lesson that starts with several examples and lets students form the rule themselves is:', ARRAY['Deductive', 'Inductive', 'Lecture', 'Drill']::text[], 1, 'The inductive approach moves from specific examples to a general rule.', ARRAY['Deductive starts with the rule, then gives examples.', NULL, 'A lecture is mainly teacher talk.', 'Drill is repeated practice of a skill already taught.']::text[], 'Examples first = inductive. Rule first = deductive.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe042', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Curriculum'), 'average', 'en', 'In Tyler''s rationale, the first question in curriculum development is:', ARRAY['What learning experiences should be provided?', 'What educational purposes should the school seek to attain?', 'How should the experiences be organized?', 'How will the results be evaluated?']::text[], 1, 'Tyler begins with objectives: what purposes should the school seek to attain? The other three questions follow from it.', ARRAY['This is Tyler''s second question.', NULL, 'This is the third question.', 'This is the fourth question.']::text[], 'Tyler: purposes, experiences, organization, evaluation.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe043', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Curriculum'), 'average', 'en', 'Values students learn from school routines and teacher behavior, though never written in any plan, are part of the:', ARRAY['Written curriculum', 'Hidden curriculum', 'Taught curriculum', 'Recommended curriculum']::text[], 1, 'The hidden curriculum is what students learn unintentionally from school culture and practices.', ARRAY['The written curriculum is the official, documented plan.', NULL, 'The taught curriculum is what teachers actually deliver in class.', 'The recommended curriculum comes from experts and agencies.']::text[], 'Not written, still learned = hidden.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe044', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Philosophy'), 'average', 'en', 'A teacher insists on mastery of core skills, such as reading, writing and arithmetic, before anything else. This follows:', ARRAY['Essentialism', 'Existentialism', 'Progressivism', 'Reconstructionism']::text[], 0, 'Essentialism focuses on a common core of basic knowledge and skills, the “back to basics” idea.', ARRAY[NULL, 'Existentialism stresses personal choice and freedom.', 'Progressivism stresses learning by doing and students'' interests.', 'Reconstructionism wants schools to drive social change.']::text[], 'Back to basics = essentialism.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe045', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Philosophy'), 'average', 'en', 'A teacher lets students choose their own projects and stresses personal responsibility for their choices. This reflects:', ARRAY['Idealism', 'Existentialism', 'Essentialism', 'Perennialism']::text[], 1, 'Existentialism values freedom of choice and responsibility for the choices one makes.', ARRAY['Idealism focuses on ideas, ideals and the teacher as a model.', NULL, 'Essentialism prescribes a common core, not free choice.', 'Perennialism teaches timeless truths, often through the great books.']::text[], 'Choice and responsibility = existentialism.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe046', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Philosophy'), 'average', 'en', '“Learning by doing” is most associated with:', ARRAY['John Dewey', 'Plato', 'Thomas Aquinas', 'William Bagley']::text[], 0, 'John Dewey, the leading progressivist, promoted experience and learning by doing.', ARRAY[NULL, 'Plato is the father of idealism.', 'Aquinas is linked with Thomism and perennialism.', 'Bagley is the founder of essentialism.']::text[], 'Dewey = experience, pragmatism, progressivism.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe047', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Laws'), 'average', 'en', 'Republic Act No. 7836 is also known as the:', ARRAY['Magna Carta for Public School Teachers', 'Philippine Teachers Professionalization Act of 1994', 'Governance of Basic Education Act of 2001', 'Enhanced Basic Education Act of 2013']::text[], 1, 'RA 7836 professionalized teaching and placed the LET under the Professional Regulation Commission.', ARRAY['The Magna Carta for Public School Teachers is RA 4670.', NULL, 'The Governance of Basic Education Act is RA 9155.', 'The Enhanced Basic Education Act (K to 12) is RA 10533.']::text[], '7836 = LET and PRC.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe048', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Laws'), 'average', 'en', 'Under RA 4670, a public school teacher''s actual classroom teaching should not exceed:', ARRAY['4 hours a day', '6 hours a day', '8 hours a day', '10 hours a day']::text[], 1, 'The Magna Carta for Public School Teachers sets a maximum of six hours of actual classroom teaching a day.', ARRAY['Four hours is below the limit in the law.', NULL, 'Eight hours is the usual total workday, not the teaching limit.', 'Ten hours is well over the legal limit.']::text[], 'RA 4670: 6 hours of actual teaching.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe049', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Laws'), 'average', 'en', 'Which law institutionalized the K to 12 Basic Education Program?', ARRAY['RA 9155', 'RA 10533', 'RA 10627', 'RA 7722']::text[], 1, 'RA 10533, the Enhanced Basic Education Act of 2013, created K to 12.', ARRAY['RA 9155 is the Governance of Basic Education Act.', NULL, 'RA 10627 is the Anti-Bullying Act.', 'RA 7722 created the Commission on Higher Education.']::text[], '10533 = K to 12.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe050', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Code of Ethics'), 'average', 'en', 'Under the Code of Ethics for Professional Teachers, a teacher should NOT:', ARRAY['Take part in community activities', 'Accept gifts from parents in exchange for higher grades', 'Keep a dignified personal conduct', 'Pursue professional growth']::text[], 1, 'The Code prohibits accepting favors or gifts in exchange for concessions, especially undeserved ones.', ARRAY['Community involvement is encouraged by the Code.', NULL, 'Dignified conduct is required by the Code.', 'Professional growth is expected of teachers.']::text[], 'In a NOT question, find the one choice that breaks the rule.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.items (legacy_id, area_id, topic_id, difficulty, lang, question, choices, answer_index, why_correct, why_wrong, tip, status, is_free_sample) values ('pe051', 'profed', (select id from public.topics where area_id = 'profed' and name = 'PPST'), 'average', 'en', 'How many domains does the Philippine Professional Standards for Teachers (DO 42, s. 2017) have?', ARRAY['5', '7', '4', '37']::text[], 1, 'The PPST has 7 domains, 37 strands and 4 career stages.', ARRAY['Five is not the number of PPST domains.', NULL, 'Four is the number of career stages.', 'Thirty-seven is the number of strands.']::text[], 'PPST: 7 domains, 37 strands, 4 career stages.', 'published', false) on conflict (legacy_id) do update set area_id = excluded.area_id, topic_id = excluded.topic_id, difficulty = excluded.difficulty, lang = excluded.lang, question = excluded.question, choices = excluded.choices, answer_index = excluded.answer_index, why_correct = excluded.why_correct, why_wrong = excluded.why_wrong, tip = excluded.tip, is_free_sample = excluded.is_free_sample;
insert into public.lessons (legacy_id, area_id, topic_id, title, points, exam_tip, lang, sort_order, status, is_free_sample) values ('L-pe1', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Piaget'), 'Piaget''s stages of cognitive development', ARRAY['Jean Piaget said children build knowledge in four stages, and every child passes through them in the same order.', 'Sensorimotor, birth to about 2 years. The child learns through the senses and movement. The big milestone is object permanence: knowing a toy still exists even when it is hidden.', 'Preoperational, about 2 to 7 years. Language and pretend play grow fast. Watch for four markers: egocentrism, or seeing only one''s own view; animism, giving life to objects; centration, focusing on one feature only; and irreversibility.', 'Concrete operational, about 7 to 11 years. Logical thinking appears, but only about concrete things. The key milestone is conservation: knowing that amount stays the same even when shape changes. Classification and seriation also develop.', 'Formal operational, about 11 years and up. The learner can think abstractly and test hypotheses, which is called hypothetical-deductive reasoning.']::text[], 'If the question mentions a tall glass versus a wide glass and the child picks the tall one, the child lacks conservation, so the child is preoperational.', 'en', 1, 'published', true) on conflict (legacy_id) do update set topic_id = excluded.topic_id, title = excluded.title, points = excluded.points, exam_tip = excluded.exam_tip, lang = excluded.lang, sort_order = excluded.sort_order, is_free_sample = excluded.is_free_sample;
insert into public.lessons (legacy_id, area_id, topic_id, title, points, exam_tip, lang, sort_order, status, is_free_sample) values ('L-pe2', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Vygotsky'), 'Vygotsky and Bruner', ARRAY['Lev Vygotsky stressed that learning is social. Children learn through interaction with more knowledgeable others, such as teachers, parents, or older classmates.', 'The zone of proximal development, or ZPD, is the gap between what a learner can do alone and what the learner can do with help. Teaching is most effective inside the ZPD.', 'Scaffolding is temporary support, like hints, models, or guiding questions, that the teacher slowly removes as the learner becomes independent.', 'Jerome Bruner proposed three modes of representation, in this order: enactive, learning by doing; iconic, learning through images; and symbolic, learning through words and symbols.', 'Bruner also championed discovery learning and the spiral curriculum, where topics are revisited at deeper levels each year.']::text[], 'Social interaction, ZPD, scaffolding: think Vygotsky. Enactive, iconic, symbolic and spiral curriculum: think Bruner.', 'en', 2, 'published', true) on conflict (legacy_id) do update set topic_id = excluded.topic_id, title = excluded.title, points = excluded.points, exam_tip = excluded.exam_tip, lang = excluded.lang, sort_order = excluded.sort_order, is_free_sample = excluded.is_free_sample;
insert into public.lessons (legacy_id, area_id, topic_id, title, points, exam_tip, lang, sort_order, status, is_free_sample) values ('L-pe3', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Kohlberg'), 'Erikson and Kohlberg', ARRAY['Erik Erikson described eight psychosocial stages, each with a crisis to resolve.', 'Infancy: trust versus mistrust. Toddler: autonomy versus shame and doubt. Preschool: initiative versus guilt. School age, 6 to 12: industry versus inferiority. Adolescence: identity versus role confusion.', 'Adulthood brings intimacy versus isolation, generativity versus stagnation, and finally integrity versus despair.', 'Lawrence Kohlberg described moral reasoning in three levels. Preconventional: right and wrong depend on punishment and reward. Conventional: being good to win approval, then obeying law and order. Postconventional: social contract, then universal ethical principles.']::text[], 'Elementary pupils fall under industry versus inferiority. High school students fall under identity versus role confusion. Avoiding punishment is preconventional; following rules because they are rules is law and order.', 'en', 3, 'published', false) on conflict (legacy_id) do update set topic_id = excluded.topic_id, title = excluded.title, points = excluded.points, exam_tip = excluded.exam_tip, lang = excluded.lang, sort_order = excluded.sort_order, is_free_sample = excluded.is_free_sample;
insert into public.lessons (legacy_id, area_id, topic_id, title, points, exam_tip, lang, sort_order, status, is_free_sample) values ('L-pe4', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Behaviorism'), 'Behaviorism and social learning', ARRAY['Classical conditioning, from Ivan Pavlov and John Watson, pairs a neutral stimulus with one that already triggers a response. Fears and phobias are often learned this way.', 'Operant conditioning, from B. F. Skinner, says behavior is shaped by its consequences.', 'Positive reinforcement adds something pleasant to increase a behavior. Negative reinforcement removes something unpleasant to increase a behavior. Punishment decreases a behavior. Extinction happens when reinforcement stops and the behavior fades.', 'Edward Thorndike gave three laws: readiness, exercise, meaning practice strengthens connections, and effect, meaning satisfying results strengthen a response.', 'Albert Bandura''s social learning theory says people learn by observing models. Seeing someone else rewarded is called vicarious reinforcement.']::text[], 'Negative reinforcement is not punishment. If a behavior increases because something unpleasant was taken away, it is negative reinforcement.', 'en', 4, 'published', false) on conflict (legacy_id) do update set topic_id = excluded.topic_id, title = excluded.title, points = excluded.points, exam_tip = excluded.exam_tip, lang = excluded.lang, sort_order = excluded.sort_order, is_free_sample = excluded.is_free_sample;
insert into public.lessons (legacy_id, area_id, topic_id, title, points, exam_tip, lang, sort_order, status, is_free_sample) values ('L-pe5', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Item analysis'), 'Item analysis and basic statistics', ARRAY['The difficulty index is the proportion of students who got an item right. A value near 1 means very easy. A value near 0 means very difficult. Around 0.40 to 0.60 is average.', 'The discrimination index compares the upper group with the lower group. Positive means the upper group did better, which is good. Zero means no discrimination. Negative means the lower group did better, so the item must be revised or discarded.', 'The mean is affected by extreme scores. The median is the middle score and resists extremes. The mode is the most frequent score.', 'In a negatively skewed distribution, most scores are high and the tail points to the low scores. This usually means the test was easy. Positively skewed means most scores are low.', 'A percentile rank tells the percent of examinees a student scored higher than. A z-score tells how many standard deviations a score is above or below the mean.']::text[], 'Percentile rank 80 does not mean 80 percent correct. It means the student did better than 80 percent of the group.', 'en', 5, 'published', false) on conflict (legacy_id) do update set topic_id = excluded.topic_id, title = excluded.title, points = excluded.points, exam_tip = excluded.exam_tip, lang = excluded.lang, sort_order = excluded.sort_order, is_free_sample = excluded.is_free_sample;
insert into public.lessons (legacy_id, area_id, topic_id, title, points, exam_tip, lang, sort_order, status, is_free_sample) values ('L-pe6', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Philosophy'), 'Philosophies of education', ARRAY['Idealism: reality is in ideas; the teacher is a model of virtue. Realism: reality exists outside the mind; teach through observation and facts.', 'Pragmatism and progressivism, linked with John Dewey: learning by doing, problem solving, and education as life itself.', 'Essentialism, linked with William Bagley: back to basics, mastery of core skills and knowledge.', 'Perennialism: teach universal, timeless truths through the great books.', 'Existentialism: freedom, choice, and personal responsibility; students choose their own path.', 'Reconstructionism: schools should lead social change and solve society''s problems.']::text[], 'Core skills means essentialism. Timeless truths means perennialism. Learning by doing means progressivism. Changing society means reconstructionism.', 'en', 6, 'published', false) on conflict (legacy_id) do update set topic_id = excluded.topic_id, title = excluded.title, points = excluded.points, exam_tip = excluded.exam_tip, lang = excluded.lang, sort_order = excluded.sort_order, is_free_sample = excluded.is_free_sample;
insert into public.lessons (legacy_id, area_id, topic_id, title, points, exam_tip, lang, sort_order, status, is_free_sample) values ('L-pe7', 'profed', (select id from public.topics where area_id = 'profed' and name = 'Laws'), 'Laws every teacher must know', ARRAY['Republic Act 4670, the Magna Carta for Public School Teachers of 1966, protects teachers'' rights. Actual classroom teaching should not exceed six hours a day.', 'Presidential Decree 1006 of 1976 first professionalized teaching. Republic Act 7836, the Philippine Teachers Professionalization Act of 1994, created the Licensure Examination for Teachers under the Professional Regulation Commission. It was amended by Republic Act 9293.', 'Republic Act 9155, the Governance of Basic Education Act of 2001, renamed DECS to the Department of Education and supported school-based management.', 'Republic Act 10533, the Enhanced Basic Education Act of 2013, created the K to 12 program. Republic Act 10627 is the Anti-Bullying Act of 2013.', 'The Code of Ethics for Professional Teachers was adopted in 1997. The Philippine Professional Standards for Teachers, DepEd Order 42 series 2017, has seven domains, thirty-seven strands, and four career stages.', 'DepEd Order 8 series 2015 sets classroom assessment: Written Work, Performance Tasks, and Quarterly Assessment.']::text[], NULL, 'en', 7, 'published', false) on conflict (legacy_id) do update set topic_id = excluded.topic_id, title = excluded.title, points = excluded.points, exam_tip = excluded.exam_tip, lang = excluded.lang, sort_order = excluded.sort_order, is_free_sample = excluded.is_free_sample;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:object-permanence', 'profed', 'Object permanence', 'Knowing objects exist even when unseen. Sensorimotor stage (Piaget).', 'en', 1, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:conservation', 'profed', 'Conservation', 'Quantity stays the same despite change in shape. Concrete operational stage.', 'en', 2, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:animism', 'profed', 'Animism', 'Giving life to non-living things. Preoperational stage.', 'en', 3, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:zone-of-proximal-development', 'profed', 'Zone of proximal development', 'What a learner can do with help but not yet alone (Vygotsky).', 'en', 4, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:scaffolding', 'profed', 'Scaffolding', 'Temporary support removed as the learner gains mastery.', 'en', 5, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:enactive-iconic-symbolic', 'profed', 'Enactive, iconic, symbolic', 'Bruner''s three modes of representation, in order.', 'en', 6, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:industry-vs-inferiority', 'profed', 'Industry vs inferiority', 'Erikson''s stage for ages 6 to 12.', 'en', 7, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:identity-vs-role-confusion', 'profed', 'Identity vs role confusion', 'Erikson''s stage for adolescence.', 'en', 8, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:preconventional-level', 'profed', 'Preconventional level', 'Kohlberg: morality based on punishment and reward.', 'en', 9, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:negative-reinforcement', 'profed', 'Negative reinforcement', 'Removing something unpleasant to increase a behavior.', 'en', 10, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:vicarious-reinforcement', 'profed', 'Vicarious reinforcement', 'Learning from seeing others rewarded (Bandura).', 'en', 11, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:law-of-effect', 'profed', 'Law of effect', 'Thorndike: satisfying results strengthen a response.', 'en', 12, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:advance-organizer', 'profed', 'Advance organizer', 'Ausubel: an introductory frame linking new ideas to prior knowledge.', 'en', 13, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:difficulty-index-0-90', 'profed', 'Difficulty index 0.90', 'Very easy item.', 'en', 14, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:negative-discrimination-index', 'profed', 'Negative discrimination index', 'Lower group did better; revise or discard the item.', 'en', 15, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:negatively-skewed', 'profed', 'Negatively skewed', 'Most scores are high; tail on the low side.', 'en', 16, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:percentile-rank-85', 'profed', 'Percentile rank 85', 'Scored higher than 85% of the examinees.', 'en', 17, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:criterion-referenced-test', 'profed', 'Criterion-referenced test', 'Compares performance with a set standard or mastery level.', 'en', 18, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:holistic-rubric', 'profed', 'Holistic rubric', 'One overall score for the whole work.', 'en', 19, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:table-of-specifications', 'profed', 'Table of Specifications', 'Blueprint that ensures content validity.', 'en', 20, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:hidden-curriculum', 'profed', 'Hidden curriculum', 'Values learned from school life but not written in plans.', 'en', 21, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:essentialism', 'profed', 'Essentialism', 'Back to basics; mastery of core skills.', 'en', 22, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:ra-7836', 'profed', 'RA 7836', 'Philippine Teachers Professionalization Act of 1994.', 'en', 23, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:ra-4670', 'profed', 'RA 4670', 'Magna Carta for Public School Teachers.', 'en', 24, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:ra-10533', 'profed', 'RA 10533', 'Enhanced Basic Education Act of 2013 (K to 12).', 'en', 25, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;
insert into public.flashcards (legacy_id, area_id, front, back, lang, sort_order, status) values ('profed:card:ppst', 'profed', 'PPST', 'DO 42 s. 2017: 7 domains, 37 strands, 4 career stages.', 'en', 26, 'published') on conflict (legacy_id) do update set front = excluded.front, back = excluded.back, lang = excluded.lang, sort_order = excluded.sort_order;

commit;
select 'Setup complete: ' || (select count(*) from public.items) || ' items, ' || (select count(*) from public.lessons) || ' lessons, ' || (select count(*) from public.flashcards) || ' flashcards.' as result;
