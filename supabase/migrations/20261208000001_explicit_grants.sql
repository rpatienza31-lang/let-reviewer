-- Supabase projects created after May 30, 2026 no longer grant table access to the API roles
-- automatically ("tables not exposed to the Data API by default"). Grant it explicitly.
-- Row Level Security (on for every table) still decides which rows each person can see or change.
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to anon, authenticated, service_role;
grant usage, select on all sequences in schema public to anon, authenticated, service_role;
-- Tables and sequences added by later migrations get the same access.
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated, service_role;
alter default privileges in schema public grant usage, select on sequences to anon, authenticated, service_role;
