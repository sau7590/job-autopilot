-- Phase 1 discovery: which rule found each job, its job type, an honest scan log, and a "Run scan now" button.

-- Jobs: employment type (Full-time, Contract...) and the discovery rule or source that found it
-- (rule:r1, watchlist, career_sites, posts:connections, posts:public, alert:linkedin, alert:indeed, capture, manual).
alter table jobs add column if not exists employment_type text;
alter table jobs add column if not exists rule_id text;
create index if not exists jobs_rule on jobs (user_id, rule_id);
create index if not exists jobs_first_seen on jobs (user_id, first_seen_at desc);

-- Scan log: how it started, which sources it used, how many unique jobs fit your filters, Claude tokens used.
alter table scan_runs add column if not exists trigger text default 'scheduled';
alter table scan_runs add column if not exists sources_run text[];
alter table scan_runs add column if not exists passed_all int;
alter table scan_runs add column if not exists llm_tokens jsonb;

-- Manual scans asked for from the portal (one at a time per user, at most one every 5 minutes).
create table if not exists scan_requests (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  requested_at timestamptz not null default now(),
  sources text[] not null default '{}',
  status text not null default 'sent',
  detail text
);
alter table scan_requests enable row level security;
drop policy if exists "own scan requests" on scan_requests;
create policy "own scan requests" on scan_requests for select using (auth.uid() = user_id);
grant select on scan_requests to authenticated;

-- "Run scan now": starts the scan workflow on GitHub for the signed-in user only, with the sources they ticked.
-- Uses the GitHub token stored in the Vault for 005_scan_schedule.sql (name github_dispatch_token).
create extension if not exists pg_net;
create or replace function public.request_scan(sources text[] default '{}')
returns text language plpgsql security definer set search_path = public, extensions, vault as $$
declare tok text; uid uuid := auth.uid(); last timestamptz;
begin
  if uid is null then raise exception 'sign in first'; end if;
  select max(requested_at) into last from scan_requests where user_id = uid;
  if last is not null and last > now() - interval '5 minutes' then
    return 'A scan was started less than 5 minutes ago. It usually takes 5 to 15 minutes.';
  end if;
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'github_dispatch_token' limit 1;
  if tok is null then
    insert into scan_requests (user_id, sources, status, detail) values (uid, sources, 'no_token', 'github_dispatch_token is not in the Vault');
    return 'no_token';
  end if;
  perform net.http_post(
    url := 'https://api.github.com/repos/sau7590/job-autopilot/actions/workflows/scan.yml/dispatches',
    headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Accept', 'application/vnd.github+json',
                                  'User-Agent', 'job-autopilot-portal', 'X-GitHub-Api-Version', '2022-11-28'),
    body := jsonb_build_object('ref', 'main', 'inputs', jsonb_build_object(
      'trigger', 'manual', 'user_id', uid::text, 'sources', array_to_string(sources, ',')))
  );
  insert into scan_requests (user_id, sources) values (uid, sources);
  return 'sent';
end $$;
revoke all on function public.request_scan(text[]) from public, anon;
grant execute on function public.request_scan(text[]) to authenticated;

-- New defaults for everyone: postings older than 14 days are dropped, and up to 400 jobs are scored per scan
-- (only jobs that pass the US, full-time and 14-day filters reach Claude).
update profiles set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{maxPostingAgeDays}', '14')
  where coalesce((settings->>'maxPostingAgeDays')::int, 21) > 14;
update profiles set settings = jsonb_set(settings, '{maxScoresPerScan}', '400')
  where coalesce((settings->>'maxScoresPerScan')::int, 150) < 400;
