#!/usr/bin/env bash
# Build supabase/setup/first-time-setup.sql: every migration + seed + reviewer content in one transaction,
# for pasting into the SQL Editor of a NEW, EMPTY Supabase project.
set -euo pipefail
cd "$(dirname "$0")/.."
content=$(mktemp)
npx tsx scripts/import-seed.ts --sql > "$content" 2>/dev/null
{
echo "-- LET Reviewer 2027: first-time database setup for a NEW, EMPTY Supabase project."
echo "-- Supabase dashboard → SQL Editor → New query → paste this whole file → Run (\"Run without RLS\":"
echo "-- every table's Row Level Security is turned on inside this file). Run it once only."
echo "-- Contents: every migration in supabase/migrations (in order), supabase/seed.sql, and the reviewer content."
echo "-- Built by scripts/build-setup-sql.sh. Do not edit by hand."
echo "begin;"
for f in supabase/migrations/*.sql; do echo; echo "-- ═══ $(basename "$f") ═══"; cat "$f"; done
echo; echo "-- ═══ seed.sql ═══"; cat supabase/seed.sql
echo; echo "-- ═══ content ═══"; grep -v -E '^(begin|commit);$' "$content"
echo; echo "commit;"
echo "select 'Setup complete: ' || (select count(*) from public.items) || ' items, ' || (select count(*) from public.lessons) || ' lessons, ' || (select count(*) from public.flashcards) || ' flashcards.' as result;"
} > supabase/setup/first-time-setup.sql
rm -f "$content"
echo "wrote supabase/setup/first-time-setup.sql"
