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
