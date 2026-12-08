"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/browser";
import { overallShare, type ProgressStep, type ScanProgress as Progress } from "@/lib/progress";
import { refreshAll } from "@/ui/hooks";

const STARTED_EVENT = "jobs-autopilot:scan-started";
/** Fired with { running } whenever a scan starts or stops, so the Run buttons can wait. */
export const SCAN_STATE_EVENT = "jobs-autopilot:scan-state";
const STEP_GROUP: Partial<Record<ProgressStep["key"], string>> = { boards: "boards", career_pages: "sites", linkedin_jobs: "linkedin", indeed: "indeed", linkedin_posts: "posts" };
/** Why a step was skipped, worked out again from the sources the scan was asked for (older scans saved a vaguer note). */
function skipNote(s: ProgressStep, picked?: string[]): string | undefined {
  const g = STEP_GROUP[s.key];
  if (s.status !== "skipped" || !g || !picked?.length) return s.note;
  const was = picked.includes(g) || ((g === "boards" || g === "sites") && picked.includes("ats"));
  if (!was) return "not ticked for this scan (it ran other sources only)";
  return s.note === "not picked for this scan, or turned off in Settings" ? "switched off in Settings > Sources and cadence" : s.note;
}
/** Tells the progress card that a scan was just asked for, so it shows "starting" and checks often. */
export function scanStarted() { if (typeof window !== "undefined") window.dispatchEvent(new Event(STARTED_EVENT)); }

const ago = (iso?: string) => {
  if (!iso) return "";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};
const took = (a?: string, b?: string) => {
  if (!a || !b) return "";
  const s = Math.round((new Date(b).getTime() - new Date(a).getTime()) / 1000);
  return s < 90 ? `${s}s` : `${Math.round(s / 60)} min`;
};
const GROUP_LABEL: Record<string, string> = { linkedin: "LinkedIn job searches", indeed: "Indeed", ats: "Company job boards and career sites", boards: "Company job boards", sites: "Company career sites", posts: "LinkedIn hiring posts" };
const ICON: Record<ProgressStep["status"], string> = { waiting: "○", running: "◐", done: "✓", skipped: "–", failed: "✕" };

/** A running scan is one updated in the last 10 minutes that hasn't finished (a worker that died stops updating). */
const isRunning = (p: Progress | null) => !!p && !p.finishedAt && Date.now() - new Date(p.updatedAt).getTime() < 10 * 60_000;

/**
 * Live view of the current or last scan: one bar for the whole scan and one row per way of finding jobs,
 * with how many searches or companies are done and how many jobs each found. Checks every 4 seconds while a scan runs.
 */
export function ScanProgress() {
  const [p, setP] = useState<Progress | null>(null);
  const [requestedAt, setRequestedAt] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const wasRunning = useRef(false);

  const load = useCallback(async () => {
    const [live, req] = await Promise.all([
      supabase().from("scan_live").select("progress").maybeSingle(),
      supabase().from("scan_requests").select("requested_at, status").order("requested_at", { ascending: false }).limit(1),
    ]);
    const next = (live.data?.progress as Progress | undefined) ?? null;
    setP(next);
    const r = req.data?.[0];
    setRequestedAt(r && r.status === "sent" ? r.requested_at : null);
    const running = isRunning(next);
    if (wasRunning.current && !running) refreshAll(); // a scan just finished: reload every page's data
    wasRunning.current = running;
  }, []);

  // Asked for, but the scan worker hasn't checked in yet (GitHub usually starts it within a minute).
  const waitingToStart = !!requestedAt && Date.now() - new Date(requestedAt).getTime() < 10 * 60_000 && (!p || p.startedAt < requestedAt);
  const running = isRunning(p);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") load(); }, running || waitingToStart ? 4000 : 60_000);
    return () => clearInterval(t);
  }, [load, running, waitingToStart]);
  useEffect(() => {
    const onStart = () => { setRequestedAt(new Date().toISOString()); setOpen(true); setTimeout(load, 1500); };
    window.addEventListener(STARTED_EVENT, onStart);
    return () => window.removeEventListener(STARTED_EVENT, onStart);
  }, [load]);
  useEffect(() => { if (running) setOpen(true); }, [running]);
  const busy = running || waitingToStart;
  useEffect(() => { window.dispatchEvent(new CustomEvent(SCAN_STATE_EVENT, { detail: { running: busy } })); }, [busy]);

  if (!p && !waitingToStart) return null;
  const share = waitingToStart ? 0 : p ? overallShare(p) : 0;
  const found = p?.steps.filter((s) => !["scoring", "saving", "prepare"].includes(s.key)).reduce((a, s) => a + (s.jobs ?? 0), 0) ?? 0;
  const current = p?.steps.filter((s) => s.status === "running").map((s) => s.label.split(" (")[0]).join(", ");

  let headline: string;
  if (waitingToStart) headline = "Scan requested. Waiting for it to start (usually under a minute)…";
  else if (running) headline = `Scan running: ${Math.round(share * 100)}%${current ? ` · now: ${current}` : ""}`;
  else if (p?.finishedAt && !p.error) headline = `Last scan finished ${ago(p.finishedAt)} (took ${took(p.startedAt, p.finishedAt)})`;
  else if (p?.error) headline = `Last scan stopped with an error ${ago(p.finishedAt)}`;
  else headline = `Last scan stopped responding ${ago(p?.updatedAt)}`;

  return (
    <div className="card scan-progress">
      <div className="row" style={{ justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <strong className={p?.error ? "err" : undefined}>{headline}</strong>
        {p && <button className="link-inline small" onClick={() => setOpen(!open)}>{open ? "Hide steps" : "Show steps"}</button>}
      </div>
      {(running || waitingToStart) && (
        <div className="meter" role="progressbar" aria-valuenow={Math.round(share * 100)} aria-valuemin={0} aria-valuemax={100} style={{ marginTop: 8 }}>
          <div style={{ width: `${Math.max(2, share * 100)}%` }} />
        </div>
      )}
      {p?.error && <div className="small err" style={{ marginTop: 6 }}>{p.error}</div>}
      {p && !waitingToStart && (
        <div className="small" style={{ marginTop: 6 }}>
          {p.sources?.length ? <span className="muted">Sources picked: {p.sources.map((x) => GROUP_LABEL[x] ?? x).join(", ")}. </span> : null}
          {p.summary ? (
            <>
              <strong>{p.summary.newJobs.toLocaleString()} new jobs</strong> never seen before · {p.summary.passed.toLocaleString()} new ones fit your filters ·{" "}
              {p.summary.scored.toLocaleString()} scored ({p.summary.strong} at 70+){p.summary.waiting ? ` · ${p.summary.waiting} wait for the next scan` : ""}
              <span className="muted"> · {p.summary.fetched.toLocaleString()} openings read in total</span>
            </>
          ) : running ? <span className="muted">{found.toLocaleString()} openings read so far</span> : null}
        </div>
      )}
      {open && p && !waitingToStart && (
        <table className="small" style={{ marginTop: 10 }}>
          <thead><tr><th>Step</th><th style={{ width: "34%" }}>Progress</th><th>Jobs</th><th>Time</th></tr></thead>
          <tbody>
            {p.steps.map((s) => {
              const pct = s.status === "done" ? 100 : s.total ? Math.round(((s.done ?? 0) / s.total) * 100) : 0;
              return (
                <tr key={s.key} className={`step-${s.status}`}>
                  <td>
                    <span className={s.status === "done" ? "ok" : s.status === "failed" ? "err" : "muted"} aria-hidden>{ICON[s.status]}</span> {s.label}
                    {skipNote(s, p.sources) && <div className="muted">{skipNote(s, p.sources)}</div>}
                  </td>
                  <td>
                    {s.status === "running" || s.status === "done" ? (
                      <>
                        <div className="meter"><div style={{ width: `${s.total || s.status === "done" ? pct : 30}%` }} /></div>
                        {s.total ? <span className="muted">{s.done ?? 0} of {s.total}{s.key === "scoring" ? " jobs" : ""}</span> : null}
                      </>
                    ) : <span className="muted">{s.status === "waiting" ? "Waiting" : s.status === "skipped" ? "Skipped" : "Failed"}</span>}
                  </td>
                  <td>{s.jobs != null && s.status !== "skipped" ? `${s.jobs.toLocaleString()}${s.key === "scoring" ? " scored" : ""}` : ""}</td>
                  <td className="muted">{s.status === "running" ? `started ${ago(s.startedAt)}` : took(s.startedAt, s.finishedAt)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
