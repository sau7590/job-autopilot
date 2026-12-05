"use client";
import Link from "next/link";
import { supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { Stat, ago } from "@/ui/Shell";

type Run = { started_at: string; fetched: number; after_dedupe: number; new_jobs: number; passed_rules: number; scored: number; auto_approved: number };
type JobLite = { id: string; title: string; company: string; score: number; grade: string; status: string; first_seen_at: string; url: string };
type App = { stage: string; applied_at: string };

export default function Home() {
  const runs = useData(() => supabase().from("scan_runs").select("*").order("started_at", { ascending: false }).limit(8));
  const jobs = useData(() => supabase().from("jobs").select("id,title,company,score,grade,status,first_seen_at,url").gte("first_seen_at", new Date(Date.now() - 864e5).toISOString()).order("score", { ascending: false }).limit(200));
  const apps = useData(() => supabase().from("applications").select("stage, applied_at"));

  const today = (runs.data as Run[] | null)?.filter((r) => Date.now() - new Date(r.started_at).getTime() < 864e5) ?? [];
  const sum = (k: keyof Run) => today.reduce((a, r) => a + (Number(r[k]) || 0), 0);
  const j = (jobs.data as JobLite[] | null) ?? [];
  const a = (apps.data as App[] | null) ?? [];
  const responded = a.filter((x) => !["applied", "ghosted"].includes(x.stage)).length;
  const funnel: [string, number][] = [
    ["Found", sum("fetched")], ["New after dedupe", sum("new_jobs")], ["Passed filters", sum("passed_rules")], ["Scored by Claude", sum("scored")],
    ["A or B grade", j.filter((x) => x.grade === "A" || x.grade === "B").length], ["Approved", j.filter((x) => x.status === "approved").length],
    ["Applied", j.filter((x) => x.status === "applied").length],
  ];
  const max = Math.max(1, ...funnel.map((f) => f[1]));
  const last = (runs.data as Run[] | null)?.[0];

  return (
    <>
      <h1>Today</h1>
      <p className="muted">Last scan {ago(last?.started_at)}. Scans run on your cadence in Settings.</p>
      <div className="grid">
        <Stat label="Waiting in queue" value={j.filter((x) => x.status === "new").length} />
        <Stat label="Applications, all time" value={a.length} />
        <Stat label="Responses" value={responded} hint={a.length ? `${Math.round((100 * responded) / a.length)}% response rate` : undefined} />
        <Stat label="Interviews" value={a.filter((x) => x.stage === "interview").length} />
        <Stat label="Offers" value={a.filter((x) => x.stage === "offer").length} />
      </div>
      <h2>Last 24 hours, from found to applied</h2>
      <div className="card">
        {funnel.map(([label, n]) => (
          <div key={label} className="row" style={{ margin: "6px 0" }}>
            <div style={{ width: 150 }}>{label}</div>
            <div className="funnel-bar" style={{ width: `${Math.max(2, (60 * n) / max)}%` }} />
            <strong>{n}</strong>
          </div>
        ))}
      </div>
      <h2>Newest top matches</h2>
      <table>
        <thead><tr><th>Grade</th><th>Role</th><th>Company</th><th>Found</th></tr></thead>
        <tbody>
          {j.filter((x) => x.status === "new").slice(0, 10).map((x) => (
            <tr key={x.id}>
              <td><span className={`pill grade-${x.grade}`}>{x.grade} {x.score}</span></td>
              <td><Link href={`/queue#${encodeURIComponent(x.id)}`}>{x.title}</Link></td>
              <td>{x.company}</td>
              <td className="muted">{ago(x.first_seen_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
