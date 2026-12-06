# Job Autopilot

Finds, ranks and tracks jobs that fit your resume. Scans job boards, ~270 company career pages and public LinkedIn
hiring posts every 3 hours, scores each job against the right resume with Claude, and puts the best in an approval
queue. Approved jobs get a tailored summary, bullets, cover note and answers. A Gmail connector tracks replies.
Multi-user: each person signs in with Google and only sees their own data.

## How it fits together

| Part | Where it runs | What it does |
| --- | --- | --- |
| Web portal (`app/`) | Vercel | Home, Queue, Applications, Inbox, Search sources, Insights, Settings. Installable on a phone. |
| Scan worker (`src/cli/scan.ts`) | GitHub Actions, every 3 hours | Runs the agents below for every user and saves results. |
| Role strategist (`src/cli/strategist.ts`) | GitHub Actions, Mondays | Suggests new titles, companies and keywords. |
| Database and sign-in | Supabase | Postgres with row-level security, Google sign-in. |
| Gmail connector (`scripts/gmail-connector.gs`) | Google Apps Script, in the job inbox | Sends new mail to `/api/inbound-email` every 10 minutes. |

Agents (`src/agents/`), each with tests in `tests/`:

- `sources/*`: Greenhouse, Lever, Ashby public feeds; Apify actors for LinkedIn jobs (no login), Workday and other career sites, public LinkedIn hiring posts.
- `filter.ts`: dedupe across sites and rule-based filters (title, seniority, location, age, salary, blocked companies).
- `scorer.ts`: Claude grades each job A to F against the matching resume, learning from your thumbs up and down.
- `referrals.ts`: matches companies to your LinkedIn Connections.csv export.
- `tailor.ts`: tailored summary, bullets, cover note and answers; drops any bullet not grounded in your resume.
- `inbox.ts`: labels replies and moves applications to recruiter reply, assessment, interview, rejection or offer.
- `strategist.ts`: weekly recommendations from what scores well and what gets replies.
- `orchestrator.ts`: runs a scan with a per-scan scoring budget and logs every source for the transparency page.

## Setup (about 30 minutes, once)

1. **Supabase.** Create a project. In SQL Editor, run `supabase/migrations/001_init.sql`, then `002_grants.sql` `003_confirmations.sql`, `004_all_jobs.sql` and (after storing a GitHub token in Vault, see the file) `005_scan_schedule.sql`.
   Under Authentication > Providers, enable Google (step 2). Under Authentication > URL Configuration, set the Site URL to your Vercel URL.
2. **Google sign-in.** In Google Cloud Console, create an OAuth client (Web application). Authorized redirect URI:
   `https://<your-supabase-project>.supabase.co/auth/v1/callback`. Paste the client ID and secret into Supabase's Google provider.
3. **Anthropic API key.** console.anthropic.com > API keys. Create a key for this app and set a monthly spend limit.
4. **Apify token.** console.apify.com > Settings > API & Integrations. Set a monthly usage limit under Billing.
5. **Vercel.** Import this GitHub repo. Add environment variables from `.env.example` (web app section). Deploy.
6. **GitHub Actions secrets.** Repo Settings > Secrets and variables > Actions: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ANTHROPIC_API_KEY`, `APIFY_TOKEN`.
7. **First sign-in.** Open the Vercel URL, sign in with Google, open Settings: upload both resumes (.docx or .pdf), check roles, locations and sources, Save. The watchlist is seeded automatically.
8. **LinkedIn export.** LinkedIn > Settings > Data privacy > Get a copy of your data > Connections. Upload Connections.csv in Settings.
9. **Gmail.** Signed in as the job inbox at script.google.com, create a project, paste `scripts/gmail-connector.gs`, set `APP_URL` and `SECRET` from Settings, run `install`.
10. **First scan.** GitHub > Actions > Scan jobs > Run workflow (tick "force").

Keys only ever go into Vercel, Supabase or GitHub settings pages. Never commit them.

## Develop

```
npm install
npm test          # all agent tests, no network or API calls
npm run typecheck
npm run dev       # needs .env.local with the web app variables
```

## Limits by design

- No LinkedIn login automation or scraping with your session (it breaks LinkedIn's User Agreement and risks your account).
- Applying is assisted: the portal prepares everything and opens the application; you submit. Auto-submit is a later, opt-in phase.
