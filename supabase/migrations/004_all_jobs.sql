-- Keep every job a scan looks at, not only scored ones:
--   pending  = passed your filters, waiting for Claude to score it (over the per-scan cap)
--   filtered = found but filtered out; filter_reason says why (title, location, too old, ...)
alter table jobs add column if not exists filter_reason text;
alter table jobs drop constraint if exists jobs_status_check;
alter table jobs add constraint jobs_status_check
  check (status in ('new','approved','skipped','snoozed','applied','archived','pending','filtered'));
create index if not exists jobs_company on jobs (user_id, lower(company));

-- Free Workday and SmartRecruiters job boards in the watchlist.
alter table watchlist drop constraint if exists watchlist_ats_check;
alter table watchlist add constraint watchlist_ats_check
  check (ats in ('greenhouse','lever','ashby','workday','smartrecruiters','other'));
