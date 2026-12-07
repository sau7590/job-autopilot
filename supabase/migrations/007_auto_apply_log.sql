-- Every automatic Easy Apply attempt by the apply helper: what happened and what was sent.
--   outcome: submitted | needs_you (a required question it couldn't answer) | external | applied_before | paused | error
create table if not exists auto_apply_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  job_id text not null,
  title text,
  company text,
  at timestamptz not null default now(),
  outcome text not null,
  detail text,
  answers jsonb            -- [{question, answer}] as filled in the form
);
create index if not exists auto_apply_log_user on auto_apply_log (user_id, at desc);
alter table auto_apply_log enable row level security;
drop policy if exists own_rows on auto_apply_log;
create policy own_rows on auto_apply_log for all using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on auto_apply_log to authenticated;
grant all on auto_apply_log to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
