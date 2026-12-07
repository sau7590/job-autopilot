-- One 0-100 score per resume track (no more letter grades). jobs.score is the better of the two; jobs.track says which.
alter table jobs add column if not exists fde_score int;
alter table jobs add column if not exists manager_score int;

-- Jobs still waiting for you that were scored the old way go back to "awaiting score", so the next scan scores them
-- against both resumes with matches and gaps. Only jobs found in the last 14 days (older ones are dropped anyway).
update jobs set status = 'pending', status_at = now()
where status = 'new' and fde_score is null and first_seen_at > now() - interval '14 days';
