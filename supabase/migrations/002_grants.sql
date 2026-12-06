-- Newer Supabase projects no longer grant table access to API roles by default.
-- Signed-in users get access to these tables (row-level security still limits them to their own rows);
-- the background worker uses service_role. The anonymous role gets nothing.
grant usage on schema public to authenticated, service_role;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
