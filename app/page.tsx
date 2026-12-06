"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { Stat, ago } from "@/ui/Shell";
import { DEFAULT_SETTINGS } from "@/config/defaults";
import { windowLabel } from "@/lib/schedule";
import type { SearchSettings } from "@/lib/types";

type Run = { started_at: string; fetched: number; after_dedupe: number; new_jobs: number; passed_rules: number; scored: number; auto_approved: number };
type JobLite = { id: string; title: string; company: string; score: number; grade: string; status: string; first_seen_at: string; remote: boolean; location: string };
type App = { stage: string; applied_at: string; confirmed_at: string | null; follow_up_on: string | null };

export default function Home() {
  const runs = useData(() => supabase().from("scan_runs").select("*").order("started_at", { ascending: false }).limit(8));
  const jobs = useData(() => supabase().from("jobs").select("id,title,company,score,grade,status,first_seen_at,remote,location").in("status", ["new", "approved", "applied", "snoozed", "skipped"]).order("score", { ascending: false, nullsFirst: false }).limit(1000));
  const apps = useData(() => supabase().from("applications").select("stage, applied_at, confirmed_at, follow_up_on"));
  const [settings, setSettings] = useState<SearchSettings>(DEFAULT_SETTINGS);
  useEffect(() => { supabase().from("profiles").select("settings").single().then(({ data }) => data && setSettings({ ...DEFAULT_SETTINGS, ...(data.settings ?? {}) })); }, []);

  const r = (runs.data as Run[] | null) ?? [];
  const today = r.filter((x) => Date.now() - new Date(x.started_at).getTime() < 864e5);
  const sum = (k: keyof Run) => today.reduce((a, x) => a + (Number(x[k]) || 0), 0);
  const j = (jobs.data as JobLite[] | null) ?? [];
  const a = (apps.data as App[] | null) ?? [];
  const toReview = j.filter((x) => x.status === "new");
  const strong = toReview.filter((x) => x.grade === "A" || x.grade === "B");
  const approved = j.filter((x) => x.status === "approved");
  const todayStr = new Date().toISOString().slice(0, 10);
  const due = a.filter((x) => x.stage === "applied" && x.follow_up_on && x.follow_up_on <= todayStr);
  const responded = a.filter((x) => !["applied", "ghosted"].includes(x.stage)).length;
  const newToday = j.filter((x) => Date.now() - new Date(x.first_seen_at).getTime() < 864e5);
  const funnel: [string, number][] = [
    ["Found", sum("fetched")], ["New after dedupe", sum("new_jobs")], ["Passed your filters", sum("passed_rules")], ["Scored by Claude", sum("scored")],
    ["Added to your Jobs list", newToday.length], ["A or B grade", newToday.filter((x) => x.grade === "A" || x.grade === "B").length],
  ];
  const max = Math.max(1, ...funnel.map((f) => f[1]));
  const last = r[0];

  return (
    <>
      <h1>Today</h1>
      <p className="muted">
        Last scan {ago(last?.started_at)}. Scans run every {settings.cadenceHours} hours, {windowLabel(settings)}. <Link href="/sources">See what each scan checked</Link>.
      </p>

      <div className="grid" style={{ marginTop: 12 }}>
        <Link href="/jobs?tab=new" className="stat-link"><Stat label="Jobs to review" value={toReview.length} hint={`${strong.length} graded A or B`} /></Link>
        <Link href="/jobs?tab=approved" className="stat-link"><Stat label="Approved, not applied yet" value={approved.length} hint="Tailored resumes ready" /></Link>
        <Link href="/applications" className="stat-link"><Stat label="Applied" value={a.length} hint={`${a.filter((x) => x.confirmed_at).length} confirmed by email`} /></Link>
        <Link href="/applications" className="stat-link"><Stat label="Responses" value={responded} hint={a.length ? `${Math.round((100 * responded) / a.length)}% response rate` : undefined} /></Link>
        <Link href="/applications" className="stat-link"><Stat label="Follow-ups due" value={due.length} /></Link>
      </div>

      <div className="card hint" style={{ marginTop: 14 }}>
        <strong>How it works.</strong> Scans find jobs and Claude scores each one against your resume. Review them in <Link href="/jobs">Jobs</Link>.
        Approving a job tailors your resume for it, and you can download that as a Word file. Apply, then press <em>I applied</em>.
        When the confirmation email reaches your job inbox, the application is marked <span className="badge-ok">confirmed</span>.
        Settings holds the search rules and the list of companies we watch. The jobs themselves are all in Jobs.
      </div>

      <h2>Best jobs waiting for you</h2>
      <table>
        <thead><tr><th>Match</th><th>Role</th><th>Company</th><th>Where</th><th>Found</th></tr></thead>
        <tbody>
          {toReview.length === 0 && <tr><td colSpan={5} className="muted">Nothing waiting. New jobs appear after each scan.</td></tr>}
          {toReview.slice(0, 10).map((x) => (
            <tr key={x.id}>
              <td><span className={`pill grade-${x.grade}`}>{x.grade} {x.score}</span></td>
              <td><Link href={`/jobs#${encodeURIComponent(x.id)}`}>{x.title}</Link></td>
              <td>{x.company}</td>
              <td className="small">{x.remote ? "Remote" : x.location || "Not stated"}</td>
              <td className="muted">{ago(x.first_seen_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {toReview.length > 10 && <p><Link href="/jobs">See all {toReview.length} jobs to review →</Link></p>}

      <h2>Last 24 hours, from found to your list</h2>
      <div className="card">
        {funnel.map(([label, n]) => (
          <div key={label} className="row" style={{ margin: "6px 0" }}>
            <div style={{ width: 190 }}>{label}</div>
            <div className="funnel-bar" style={{ width: `${Math.max(2, (55 * n) / max)}%` }} />
            <strong>{n.toLocaleString()}</strong>
          </div>
        ))}
        <p className="small muted">Most postings drop out at the filters (wrong title, place or seniority). You can loosen those in Settings.</p>
      </div>
    </>
  );
}
