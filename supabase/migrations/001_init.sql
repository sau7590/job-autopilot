-- Job Autopilot schema. Every user-owned row carries user_id and is protected by row-level security,
-- so siblings only ever see their own data.

create table profiles (
  user_id uuid primary key references auth.users on delete cascade,
  display_name text,
  settings jsonb not null default '{}'::jsonb,       -- SearchSettings
  resumes jsonb not null default '{}'::jsonb,        -- resumeKey -> plain text
  preferences text not null default '',
  inbound_secret text not null default encode(gen_random_bytes(24), 'hex'), -- Gmail script webhook secret
  created_at timestamptz not null default now()
);

create table watchlist (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  name text not null,
  ats text not null check (ats in ('greenhouse','lever','ashby','other')),
  slug text not null,
  tracks text[] not null default '{}',
  enabled boolean not null default true,
  last_error text,
  unique (user_id, ats, slug)
);

create table connections (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  first_name text, last_name text, url text, company text, position text
);

create table jobs (
  user_id uuid not null references auth.users on delete cascade,
  id text not null,
  source text not null,
  title text not null,
  company text not null,
  location text,
  remote boolean,
  url text not null,
  apply_url text,
  description text,
  posted_at timestamptz,
  salary_min int, salary_max int,
  ats text, easy_apply boolean,
  first_seen_at timestamptz not null default now(),
  -- scoring
  score int, grade text, track text, reasons text[], matched_skills text[], missing_skills text[],
  seniority_fit text, work_auth_flag boolean, summary text, referral_names text[],
  -- queue state
  status text not null default 'new' check (status in ('new','approved','skipped','snoozed','applied','archived')),
  status_at timestamptz,
  feedback text check (feedback in ('good','bad')),
  feedback_note text,
  tailored jsonb,                 -- written by the Tailoring agent when approved
  primary key (user_id, id)
);
create index jobs_queue on jobs (user_id, status, score desc);

create table applications (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  job_id text not null,
  company text not null,
  title text not null,
  applied_at timestamptz not null default now(),
  method text not null check (method in ('assisted','helper_fill','auto_submit','manual')),
  resume_version text,
  tailored jsonb,                 -- tailored summary, bullets, answers, cover note
  stage text not null default 'applied'
    check (stage in ('applied','recruiter_reply','assessment','interview','offer','rejected','withdrawn','ghosted')),
  stage_at timestamptz not null default now(),
  next_step text,
  follow_up_on date
);

create table emails (
  id text not null,
  user_id uuid not null references auth.users on delete cascade,
  thread_id text,
  received_at timestamptz,
  from_addr text, subject text, snippet text,
  label text,                     -- recruiter_reply | assessment | interview | rejection | offer | confirmation | other
  company_guess text,
  application_id bigint references applications on delete set null,
  suggested_next_step text,
  primary key (user_id, id)
);

create table scan_runs (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  started_at timestamptz not null,
  finished_at timestamptz,
  fetched int, after_dedupe int, new_jobs int, passed_rules int, scored int, auto_approved int,
  dropped jsonb,
  source_logs jsonb,              -- SourceRunLog[] for the transparency page
  llm_cost_usd numeric(10,4) default 0,
  apify_cost_usd numeric(10,4) default 0
);

create table strategy_suggestions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('title','company','track','keyword')),
  value text not null,
  rationale text not null,
  status text not null default 'pending' check (status in ('pending','accepted','rejected'))
);

do $$
declare t text;
begin
  foreach t in array array['profiles','watchlist','connections','jobs','applications','emails','scan_runs','strategy_suggestions'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy own_rows on %I for all using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;
