-- Referral engine and network-grown watchlist.

-- When you connected with each person (from Connections.csv).
alter table connections add column if not exists connected_on date;
create index if not exists connections_user on connections (user_id);

-- Employers from your network (connections' companies and companies you follow), judged once by Claude.
create table if not exists company_candidates (
  user_id uuid not null references auth.users on delete cascade,
  norm text not null,
  name text not null,
  connections int not null default 0,
  follows boolean not null default false,
  relevant boolean,
  domain text,
  judged_at timestamptz,
  primary key (user_id, norm)
);
alter table company_candidates enable row level security;
drop policy if exists "own candidates" on company_candidates;
create policy "own candidates" on company_candidates for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update, delete on company_candidates to authenticated;

-- Watchlist: where each company came from, and what the scan remembers about its careers page.
alter table watchlist add column if not exists origin text not null default 'seed';
alter table watchlist add column if not exists careers_url text;
alter table watchlist add column if not exists page_hash text;
alter table watchlist add column if not exists page_jobs jsonb;
alter table watchlist add column if not exists page_checked_at timestamptz;

-- Careers pages are now read for free (Claude only for changed pages without job data), so turn them on.
update profiles set settings = jsonb_set(settings, '{sources,career_pages}', 'true') where settings ? 'sources';
