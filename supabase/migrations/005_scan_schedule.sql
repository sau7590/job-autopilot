-- Backup scheduler for scans. GitHub's own schedule can skip or delay runs for hours,
-- so Supabase asks GitHub to start the scan workflow every hour at :20.
-- The scan itself still checks each user's scan hours (6 AM to 9 PM Central by default) and cadence,
-- so runs outside those hours finish in seconds without scanning.
--
-- Before running this file, store a GitHub token that can start workflows (fine-grained token,
-- repository job-autopilot only, permission "Actions: Read and write") in the Supabase Vault,
-- by running this one line here in the SQL Editor with your token in place of the dots:
--   select vault.create_secret('github_pat_...', 'github_dispatch_token');
-- Paste the token only into Supabase, never into a chat.

create extension if not exists pg_cron;
create extension if not exists pg_net;

create or replace function public.dispatch_scan() returns void
language plpgsql security definer set search_path = public, extensions, vault as $$
declare tok text;
begin
  select decrypted_secret into tok from vault.decrypted_secrets where name = 'github_dispatch_token' limit 1;
  if tok is null then raise notice 'github_dispatch_token is not in the vault'; return; end if;
  perform net.http_post(
    url := 'https://api.github.com/repos/sau7590/job-autopilot/actions/workflows/scan.yml/dispatches',
    headers := jsonb_build_object('Authorization', 'Bearer ' || tok, 'Accept', 'application/vnd.github+json',
                                  'User-Agent', 'job-autopilot-scheduler', 'X-GitHub-Api-Version', '2022-11-28'),
    body := jsonb_build_object('ref', 'main')
  );
end $$;
revoke all on function public.dispatch_scan() from public, anon, authenticated;

select cron.unschedule('job-autopilot-scan') where exists (select 1 from cron.job where jobname = 'job-autopilot-scan');
select cron.schedule('job-autopilot-scan', '20 * * * *', 'select public.dispatch_scan()');

-- To check it later: select * from cron.job_run_details order by start_time desc limit 5;
-- and in GitHub, Actions > Scan jobs shows runs started by "workflow_dispatch" every hour.
