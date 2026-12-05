# LET Reviewer 2027

Installable web app (PWA) for BEEd/BSEd examinees reviewing for the March 2027 LET.
Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · Supabase (Postgres, Auth, RLS).

The app name lives in one place: `src/config/app.ts`.

## Status

- **Milestone 1 — Foundation: done.** Schema + RLS, auth (email/password + Google), onboarding
  (consent → exam → major), seed importer, item validator.
- **Milestone 2 — Core study app: done.** Home (progress per area, weak items, continue), Learn,
  Practice (why-wrong / correct / tip, filters, report a problem), Flashcards, My weak items.
  Visitors can try the free sample without an account.
- **Milestone 3 — Mock exam + stats: done.** Timed mock exams (20/50/100/150/full, ~1 min per item,
  question navigator, flag for review, resume after refresh, auto-submit at 0), scored on the server;
  results with score by topic and an answer review (wrong / blank / flagged). Stats page: streak,
  study time, accuracy by subject and topic, mock score trend. Wrong mock answers go to My weak items
  (Practice accuracy counts Practice answers only). Default access ends April 30, 2027.
- **Milestone 4 — Audio: done.** Listen tab (lessons + Q&A playlist grouped by topic: question → A–D →
  thinking pause → answer → explanation → tip; play/pause/prev/next, speed, thinking time, auto-play,
  sleep timer, weak items only, on-screen text with the current part highlighted), Listen on lessons,
  Read aloud in Practice and Flashcards, and a Settings page (voice speed, thinking time, voices,
  theme, text size, sign out). Web Speech API with en-PH / Filipino voice choice; lessons with
  `audio_urls` play the MP3 instead (audio v2). Code: `src/lib/audio/` (pure, unit-tested) and
  `src/components/audio/`.

- **Milestone 5 — Payments: done.** Plans page (prices from the `plans` table; "Price coming soon"
  while a price is empty), promo codes (percent/fixed, expiry, max uses, per-plan), PayMongo hosted
  checkout (GCash, Maya, card, QR Ph) with a signed webhook that grants access, success page that
  waits for the webhook, receipts (numbered `LR-YYYY-NNNNNN`, in-app printable page + email via
  Resend), 100%-off promo unlocks without PayMongo, refund handling, and a 2-device limit (Settings →
  Signed-in devices; a 3rd device is asked to sign one out). Prices are checked in the database, never
  trusted from the browser. Notes on the PayMongo API: `docs/paymongo-notes.md`.

Milestones 6–8 follow the spec. No exam date is set (the home countdown is left out).

**Free sample:** `content/free-sample.json` lists the seed items/lessons that are free
(first 20 Prof Ed questions + first 2 Prof Ed lessons). `npm run import:seed` applies it.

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
| `npm test` | Unit tests (validator, seed mapping, score formatting, audio scripts / voices / player) |
| `npm run test:rls` | RLS + validation tests against the local Supabase DB (or `$DATABASE_URL`) |
| `npm run test:db` | Same tests on a throwaway plain-Postgres DB (no Docker; see `scripts/local-db-reset.sh`) |
| `npm run validate:items` | Validate seed JSON files; `-- --db` validates every item in Supabase |
| `npm run import:seed` | Import seed files. `-- --dry-run` checks only; `-- --sql > out.sql` emits SQL for the Supabase SQL editor |
| `npm run e2e:smoke` | Browser smoke test of sign-up → onboarding → sign-in (app must be running) |
| `npm run e2e:study` | Browser test of the study app as visitor, free member and paid member (app + local Supabase running) |
| `npm run e2e:audio` | Browser test of Listen mode, read-aloud and Settings (uses a fake speech engine) |
| `npm run e2e:payments` | Browser test of buying: promo codes, checkout + webhook (via `e2e/mock-paymongo.cjs`, never the real PayMongo), receipts, 100% promo, device limit |
| `npm run e2e:qr` | Browser test of GCash / PalawanPay QR payments: QR upload, receipt screenshot read, submit reference, duplicate refused, admin approve / reject |
| `npm run e2e:mock` | Browser test of the mock exam (resume, submit, review, time-up) and the stats page |

## Deploying the database to a hosted Supabase project

**Easiest (new, empty project):** Supabase dashboard → SQL Editor → New query → paste all of
`supabase/setup/first-time-setup.sql` → Run. It holds every migration, the seed (₱299 plans) and the
reviewer content, in one transaction (choose "Run without RLS": every table's RLS is turned on inside the
file). Rebuild it with `./scripts/build-setup-sql.sh`. Later migrations are run the same way, one file at a time.

Or with the Supabase CLI:

```bash
npx supabase link --project-ref YOUR-REF
npx supabase db push          # applies supabase/migrations
# then run supabase/seed.sql once in the SQL editor, and `npm run import:seed` with that project's keys in .env.local
```

In the Supabase dashboard: Auth → URL configuration: add `https://YOUR-DOMAIN/auth/callback`;
Auth → Providers → Google: add the Google OAuth client.

### Payments setup

1. Prices: BEEd Full and BSEd Full are ₱299 (set in `supabase/seed.sql`). To change one later: `update plans set price_centavos = 34900 where id = 'beed-full';` (centavos). Extra major has no price yet.
2. PayMongo dashboard → Developers: copy the secret key into `PAYMONGO_SECRET_KEY` (start with `sk_test_…`).
3. Developers → Webhooks: add `https://YOUR-DOMAIN/api/webhooks/paymongo` for the events
   `checkout_session.payment.paid` and `payment.refund.updated`; put its secret in `PAYMONGO_WEBHOOK_SECRET`.
4. Optional receipt emails: `RESEND_API_KEY` and `RECEIPT_FROM_EMAIL` (a verified domain in Resend).
5. Test with PayMongo's test cards / test GCash, then switch to `sk_live_…` and a live-mode webhook.

### GCash / PalawanPay QR payments (manual check)

Decision (Dec 2026, replaces the spec's "access is granted only by the verified webhook"): buyers can
also pay by scanning the shop's own GCash or PalawanPay QR code and sending the wallet's reference number.
Nothing unlocks until an admin finds that reference number (and amount) in the wallet's transaction
history and taps **Approve** on `/admin/payments` (Settings → "Admin: GCash / PalawanPay payments to
check"). Reject asks for a reason, which the buyer sees. PayMongo keeps working alongside it once its
keys are set; with no PayMongo key only the QR option is shown.

- Upload the QR codes on `/admin/payments` (PNG/JPG/WebP, under 500 KB, checked by their bytes). Only
  switched-on codes are shown, and only to signed-in members.
- A reference number can be used once (unless that submission was rejected). Rules live in the
  database: `submit_manual_payment()`, `approve_manual_payment()`, `reject_manual_payment()`.
- Optional email alert for each new submission: `PAYMENT_ALERT_EMAIL` (plus the Resend settings above).
- The review-time promise shown to buyers is `APP.manualReviewTime` in `src/config/app.ts`.
- Receipt screenshot (optional): the buyer's browser shrinks it to a JPEG under 400 KB and reads the
  reference number from it with Tesseract (`src/lib/payments/read-reference.ts`, unit-tested), then the
  buyer checks it. Tesseract's files are served from our own site (`public/ocr`, copied from
  node_modules by `scripts/copy-ocr-assets.cjs` on install/build; not committed). Screenshots are kept in
  `payment_proofs` (buyer + admins only, via `/api/proof/<payment>`) and deleted 60 days after the
  payment was checked. The admin page shows each one and whether its reference matches what was typed.
- Tests: `supabase/tests/rls_test.sql` (manual payment section) and `npm run e2e:qr`.

Promo codes and manual grants/refunds are SQL for now (`promo_codes` table; `grant_access()`,
`refund_payment()`); the admin screens come in Milestone 7.

## Where things are

- `supabase/migrations/` — schema (`…_schema.sql`) and Row Level Security (`…_rls.sql`)
- `supabase/tests/rls_test.sql` — 118 checks of who can see/do what (incl. payments and devices)
- `src/components/study/` — Practice, Flashcards and study-page pieces; `src/lib/study.ts` — data reads
- `src/lib/content/validate.ts` — item rules (§7.3); the DB enforces the same rules with a trigger
- `src/lib/content/seed-format.ts` — maps the prototype JSON to tables
- `src/lib/payments/` — webhook signature/parsing, PayMongo client, receipts; `src/app/api/webhooks/paymongo/`
- `src/proxy.ts` — session refresh, sign-in redirects, device limit (Next 16 renamed `middleware` to `proxy`)
- `content/seed/` — prototype content (91 items, 11 lessons, 47 flashcards)
