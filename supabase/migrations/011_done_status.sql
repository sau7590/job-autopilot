-- "Mark done" (scratch off) is its own status.
alter table jobs drop constraint if exists jobs_status_check;
alter table jobs add constraint jobs_status_check
  check (status in ('new','approved','skipped','snoozed','applied','archived','pending','filtered','done'));
