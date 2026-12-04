-- Mirrors a Supabase project created after May 30, 2026 (local tests only): the API roles can use the
-- public schema and call functions, but get NO automatic table access. The migrations grant it.
grant usage on schema public to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
