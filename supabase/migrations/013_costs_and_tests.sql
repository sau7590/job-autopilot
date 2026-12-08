-- Costs tab and test runs.

-- Apify's own monthly usage and limit, read by the scan worker at the end of each scan or test run.
alter table scan_runs add column if not exists apify_usage jsonb;

-- Test runs: a small sample of every source and check, nothing saved to your jobs.
create table if not exists test_runs (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  requested_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  status text not null default 'requested',
  sources text[] not null default '{}',
  checks jsonb,
  apify_cost_usd numeric,
  llm_tokens jsonb,
  apify_usage jsonb,
  error text
);
alter table test_runs enable row level security;
drop policy if exists "own test runs" on test_runs;
create policy "own test runs" on test_runs for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update, delete on test_runs to authenticated, service_role;
grant usage, select on sequence test_runs_id_seq to authenticated, service_role;

-- Starts a test run on GitHub Actions (same token as "Run scan now"). The page watches test_runs for the result.
create or replace function public.request_test(sources text[] default '{}')
returns text language plpgsql security definer set search_path = public, extensions, vault as $$
declare tok text; uid uuid := auth.uid(); last timestamptz; rid bigint;
begin
  if uid is null then raise exception 'sign in first'; end if;
  select max(requested_at) into last from test_runs where user_id = uid;
  if last is not null and last > now() - interval '3 minutes' then
    return 'A test was started less than 3 minutes ago. It usually takes 2 to 5 minutes.';
  end if;
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'github_dispatch_token' limit 1;
  if tok is null then return 'no_token'; end if;
  insert into test_runs (user_id, sources) values (uid, sources) returning id into rid;
  perform net.http_post(
    url := 'https://api.github.com/repos/sau7590/job-autopilot/actions/workflows/scan.yml/dispatches',
    headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Accept', 'application/vnd.github+json',
                                  'User-Agent', 'job-autopilot-portal', 'X-GitHub-Api-Version', '2022-11-28'),
    body := jsonb_build_object('ref', 'main', 'inputs', jsonb_build_object(
      'trigger', 'test', 'user_id', uid::text, 'sources', array_to_string(sources, ',')))
  );
  return 'sent';
end $$;
revoke all on function public.request_test(text[]) from public, anon;
grant execute on function public.request_test(text[]) to authenticated;

-- Database size for the Costs tab (Supabase's free plan includes 500 MB).
create or replace function public.db_size() returns bigint language sql security definer set search_path = public as $$
  select pg_database_size(current_database())
$$;
revoke all on function public.db_size() from public, anon;
grant execute on function public.db_size() to authenticated;

-- When your LinkedIn files were uploaded, for the status card in Settings.
alter table connections add column if not exists uploaded_at timestamptz not null default now();
alter table company_candidates add column if not exists follows_uploaded_at timestamptz;
update company_candidates set follows_uploaded_at = now() where follows and follows_uploaded_at is null;
