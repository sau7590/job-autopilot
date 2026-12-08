-- Live scan progress: the scan worker keeps one row per user with each step's status, so the portal can show
-- which way of finding jobs is running and which are finished.
create table if not exists scan_live (
  user_id uuid primary key references auth.users on delete cascade,
  progress jsonb not null,
  updated_at timestamptz not null default now()
);
alter table scan_live enable row level security;
drop policy if exists "own scan progress" on scan_live;
create policy "own scan progress" on scan_live for select using (auth.uid() = user_id);
grant select on scan_live to authenticated;
grant all on scan_live to service_role;
