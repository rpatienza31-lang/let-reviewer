-- Mirrors Supabase's default privileges on the public schema (local tests only).
-- Applied BEFORE the migrations, like Supabase, so a migration's REVOKE sticks.
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
