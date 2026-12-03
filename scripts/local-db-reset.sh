#!/usr/bin/env bash
# Rebuild a throwaway local database from the migrations (for tests; not Supabase).
set -euo pipefail
cd "$(dirname "$0")/.."
PSQL="psql -v ON_ERROR_STOP=1 -q -h ${PGHOST:-/tmp} -p ${PGPORT:-54329} -U ${PGUSER:-postgres}"
DB=${PGDATABASE:-let_test}
$PSQL -d postgres -c "drop database if exists $DB" -c "create database $DB"
# Roles are cluster-wide: create them once.
$PSQL -d $DB -c "do \$\$ begin if not exists (select 1 from pg_roles where rolname='anon') then
  create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls; end if; end \$\$"
grep -v '^create role' supabase/tests/auth_stub.sql | $PSQL -d $DB
for f in supabase/migrations/*.sql; do $PSQL -d $DB -f "$f"; done
$PSQL -d $DB -f supabase/tests/grants_stub.sql
$PSQL -d $DB -f supabase/seed.sql
echo "Local database '$DB' ready."
