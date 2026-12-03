# LET Reviewer 2027

Installable web app (PWA) for BEEd/BSEd examinees reviewing for the March 2027 LET.
Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · Supabase (Postgres, Auth, RLS).

The app name lives in one place: `src/config/app.ts`.

## Status

**Milestone 1 — Foundation: done.** Schema + RLS, auth (email/password + Google), onboarding
(consent → exam → major), seed importer, item validator. Milestones 2–8 follow the spec.

## Run it locally

Needs Node 20+, Docker (for the local Supabase stack).

```bash
npm install
npm run db:start            # local Supabase: applies supabase/migrations + supabase/seed.sql
npx supabase status -o env  # copy API_URL, ANON_KEY, SERVICE_ROLE_KEY into .env.local (see .env.example)
npm run import:seed         # load content/seed/*.json as published content
npm run dev                 # http://localhost:3000
```

Make yourself an admin (Supabase SQL editor, or `psql` on the local DB):

```sql
update public.profiles set role = 'admin' where email = 'you@example.com';
```

## Scripts

| Command | What it does |
|---|---|
| `npm test` | Unit tests (validator, seed mapping) |
| `npm run test:rls` | RLS + validation tests against the local Supabase DB (or `$DATABASE_URL`) |
| `npm run test:db` | Same tests on a throwaway plain-Postgres DB (no Docker; see `scripts/local-db-reset.sh`) |
| `npm run validate:items` | Validate seed JSON files; `-- --db` validates every item in Supabase |
| `npm run import:seed` | Import seed files. `-- --dry-run` checks only; `-- --sql > out.sql` emits SQL for the Supabase SQL editor |
| `npm run e2e:smoke` | Browser smoke test of sign-up → onboarding → sign-in (app must be running) |

## Deploying the database to a hosted Supabase project

```bash
npx supabase link --project-ref YOUR-REF
npx supabase db push          # applies supabase/migrations
# then run supabase/seed.sql once in the SQL editor, and `npm run import:seed` with that project's keys in .env.local
```

In the Supabase dashboard: Auth → URL configuration: add `https://YOUR-DOMAIN/auth/callback`;
Auth → Providers → Google: add the Google OAuth client.

## Where things are

- `supabase/migrations/` — schema (`…_schema.sql`) and Row Level Security (`…_rls.sql`)
- `supabase/tests/rls_test.sql` — 32 checks of who can see/do what
- `src/lib/content/validate.ts` — item rules (§7.3); the DB enforces the same rules with a trigger
- `src/lib/content/seed-format.ts` — maps the prototype JSON to tables
- `src/proxy.ts` — session refresh + sign-in redirects (Next 16 renamed `middleware` to `proxy`)
- `content/seed/` — prototype content (91 items, 11 lessons, 47 flashcards)
