"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { Stat, ago } from "@/ui/Shell";
import { DEFAULT_SETTINGS } from "@/config/defaults";
import { windowLabel } from "@/lib/schedule";
import { RunScan } from "@/ui/RunScan";
import { ruleLabel, scoreClass, sourceLabel, TRACK_LABEL } from "@/lib/labels";
import type { SearchSettings } from "@/lib/types";

type Run = { started_at: string; fetched: number; after_dedupe: number; new_jobs: number; passed_rules: number; passed_all: number | null; scored: number; auto_approved: number };
type JobLite = { id: string; title: string; company: string; score: number; track: string | null; status: string; first_seen_at: string; posted_at: string | null; remote: boolean; location: string; source: string; rule_id: string | null; referral_names: string[] | null };
type App = { stage: string; applied_at: string; confirmed_at: string | null; follow_up_on: string | null };

export default function Home() {
  const runs = useData(() => supabase().from("scan_runs").select("*").order("started_at", { ascending: false }).limit(8));
  const jobs = useData(() => supabase().from("jobs").select("id,title,company,score,track,status,first_seen_at,posted_at,remote,location,source,rule_id,referral_names").in("status", ["new", "approved", "applied", "snoozed", "skipped"]).order("score", { ascending: false, nullsFirst: false }).limit(1000));
  const apps = useData(() => supabase().from("applications").select("stage, applied_at, confirmed_at, follow_up_on"));
  const [settings, setSettings] = useState<SearchSettings>(DEFAULT_SETTINGS);
  useEffect(() => { supabase().from("profiles").select("settings").single().then(({ data }) => data && setSettings({ ...DEFAULT_SETTINGS, ...(data.settings ?? {}) })); }, []);

  const r = (runs.data as Run[] | null) ?? [];
  const j = (jobs.data as JobLite[] | null) ?? [];
  const a = (apps.data as App[] | null) ?? [];
  const toReview = j.filter((x) => x.status === "new");
  const strong = toReview.filter((x) => x.score >= 70);
  const approved = j.filter((x) => x.status === "approved");
  const todayStr = new Date().toISOString().slice(0, 10);
  const due = a.filter((x) => x.stage === "applied" && x.follow_up_on && x.follow_up_on <= todayStr);
  const responded = a.filter((x) => !["applied", "ghosted"].includes(x.stage)).length;
  const newToday = j.filter((x) => Date.now() - new Date(x.first_seen_at).getTime() < 864e5);
  const last = r[0];
  // One scan, not a sum of scans: every scan re-reads every company's whole job board, so adding scans up counts the same jobs again and again.
  const funnel: [string, number, string][] = [
    ["Raw openings read", last?.fetched ?? 0, "every opening at every company and search, all departments"],
    ["Unique jobs", last?.after_dedupe ?? 0, "the same job on several sites counted once"],
    ["Fit your filters", last?.passed_all ?? last?.passed_rules ?? 0, "title and seniority, US only, full-time, posted in the last 14 days"],
    ["New since earlier scans", last?.passed_rules ?? 0, "fit your filters and not seen before"],
    ["Scored by Claude", last?.scored ?? 0, "only new jobs are scored"],
  ];
  const max = Math.max(1, ...funnel.map((f) => f[1]));

  return (
    <>
      <h1>Today</h1>
      <p className="muted">
        Last scan {ago(last?.started_at)}. Scans run every {settings.cadenceHours} hours, {windowLabel(settings)}. <Link href="/sources">See what each scan checked</Link>.
      </p>

      <RunScan />
      <div className="grid" style={{ marginTop: 12 }}>
        <Link href="/jobs?tab=new" className="stat-link"><Stat label="Jobs to review" value={toReview.length} hint={`${strong.length} scored 70 or more`} /></Link>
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
        <thead><tr><th>Match</th><th>Role</th><th>Company</th><th>Where</th><th>Source and rule</th><th>Posted</th><th>Found by us</th></tr></thead>
        <tbody>
          {toReview.length === 0 && <tr><td colSpan={7} className="muted">Nothing waiting. New jobs appear after each scan.</td></tr>}
          {toReview.slice(0, 10).map((x) => (
            <tr key={x.id}>
              <td><span className={`pill ${scoreClass(x.score)}`}>{x.score}</span> <span className="small muted">{TRACK_LABEL[x.track ?? ""] ?? ""}</span></td>
              <td><Link href={`/jobs#${encodeURIComponent(x.id)}`}>{x.title}</Link></td>
              <td>{x.company}{x.referral_names?.length ? <div className="small ok">Referral available ({x.referral_names.length})</div> : null}</td>
              <td className="small">{x.remote ? "Remote" : x.location || "Not stated"}</td>
              <td className="small">{sourceLabel(x.source)}<div className="muted">{ruleLabel(x.rule_id)}</div></td>
              <td className="small" title={x.posted_at ?? ""}>{x.posted_at ? <>{ago(x.posted_at)}<div className="muted">{new Date(x.posted_at).toLocaleDateString()}</div></> : <span className="muted">not stated</span>}</td>
              <td className="small" title={x.first_seen_at}>{ago(x.first_seen_at)}<div className="muted">{new Date(x.first_seen_at).toLocaleDateString()}</div></td>
            </tr>
          ))}
        </tbody>
      </table>
      {toReview.length > 10 && <p><Link href="/jobs">See all {toReview.length} jobs to review →</Link></p>}

      <h2>Latest scan, from raw openings to scored ({ago(last?.started_at)})</h2>
      <p className="small muted">{newToday.length} new jobs reached your list in the last 24 hours.</p>
      <div className="card">
        {funnel.map(([label, n, hint]) => (
          <div key={label} className="row" style={{ margin: "6px 0" }}>
            <div style={{ width: 190 }}>{label}</div>
            <div className="funnel-bar" style={{ width: `${Math.max(2, (45 * n) / max)}%` }} />
            <strong>{n.toLocaleString()}</strong>
            <span className="small muted">{hint}</span>
          </div>
        ))}
        <p className="small muted">Raw openings are free to read (company job boards) or capped (LinkedIn, Indeed). Claude only scores new jobs that fit your filters.</p>
      </div>
    </>
  );
}

