-- Run scan now per source: a scan may start as soon as the previous one has finished (it used to be once every 5 minutes),
-- but never while one is still running or was asked for in the last 2 minutes and hasn't started yet.
-- Sources accepted: boards, sites, ats (= boards + sites), linkedin, indeed, posts.
create or replace function public.request_scan(sources text[] default '{}')
returns text language plpgsql security definer set search_path = public, extensions, vault as $$
declare tok text; uid uuid := auth.uid(); last timestamptz; live jsonb; live_at timestamptz;
begin
  if uid is null then raise exception 'sign in first'; end if;
  if exists (select 1 from unnest(sources) s where s not in ('boards', 'sites', 'ats', 'linkedin', 'indeed', 'posts')) then
    raise exception 'unknown source';
  end if;
  select progress, updated_at into live, live_at from scan_live where user_id = uid;
  if live is not null and live->>'finishedAt' is null and live_at > now() - interval '10 minutes' then
    return 'A scan is running right now. Start the next one when it finishes.';
  end if;
  select max(requested_at) into last from scan_requests where user_id = uid and status = 'sent';
  if last is not null and last > now() - interval '2 minutes'
     and (live is null or (live->>'startedAt')::timestamptz < last) then
    return 'A scan was just asked for and is starting. Give it a minute.';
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
