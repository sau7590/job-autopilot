"use client";
import { supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { ago } from "@/ui/Shell";
import type { SourceRunLog } from "@/agents/orchestrator";

type Run = { id: number; started_at: string; finished_at: string; fetched: number; new_jobs: number; passed_rules: number; scored: number; dropped: Record<string, number>; source_logs: SourceRunLog[] };

export default function Sources() {
  const { data } = useData(() => supabase().from("scan_runs").select("*").order("started_at", { ascending: false }).limit(20));
  const runs = (data as Run[] | null) ?? [];
  const last = runs[0];
  const bySource = new Map<string, { ok: number; fail: number; count: number }>();
  for (const l of last?.source_logs ?? []) {
    const e = bySource.get(l.source) ?? { ok: 0, fail: 0, count: 0 };
    l.ok ? e.ok++ : e.fail++; e.count += l.count; bySource.set(l.source, e);
  }
  const failures = (last?.source_logs ?? []).filter((l) => !l.ok);
  return (
    <>
      <h1>Where and how we search</h1>
      <p className="muted">Every source and query from the latest scan ({ago(last?.started_at)}), what it returned, and why jobs were filtered out. Turn sources on or off and edit the watchlist in Settings.</p>
      <h2>Sources in the last scan</h2>
      <table>
        <thead><tr><th>Source</th><th>Targets OK</th><th>Failed</th><th>Jobs returned</th></tr></thead>
        <tbody>{[...bySource].map(([s, e]) => <tr key={s}><td>{s}</td><td className="ok">{e.ok}</td><td className={e.fail ? "err" : ""}>{e.fail}</td><td>{e.count}</td></tr>)}</tbody>
      </table>
      <h2>Why jobs were filtered out</h2>
      <div className="card">{Object.entries(last?.dropped ?? {}).map(([r, n]) => <div key={r}>{r}: <strong>{n}</strong></div>)}</div>
      {failures.length > 0 && (<>
        <h2>Targets that failed (fix the slug or remove in Settings)</h2>
        <table><thead><tr><th>Source</th><th>Target</th><th>Error</th></tr></thead>
          <tbody>{failures.map((f) => <tr key={f.source + f.target}><td>{f.source}</td><td>{f.target}</td><td className="err small">{f.error}</td></tr>)}</tbody></table>
      </>)}
      <h2>All targets in the last scan</h2>
      <table><thead><tr><th>Source</th><th>Target or query</th><th>Jobs</th><th>Time</th></tr></thead>
        <tbody>{(last?.source_logs ?? []).sort((a, b) => b.count - a.count).map((l) => <tr key={l.source + l.target}><td>{l.source}</td><td>{l.target}</td><td>{l.count}</td><td className="muted">{(l.ms / 1000).toFixed(1)}s</td></tr>)}</tbody></table>
      <h2>Scan history</h2>
      <table><thead><tr><th>Started</th><th>Found</th><th>New</th><th>Passed filters</th><th>Scored</th></tr></thead>
        <tbody>{runs.map((r) => <tr key={r.id}><td>{ago(r.started_at)}</td><td>{r.fetched}</td><td>{r.new_jobs}</td><td>{r.passed_rules}</td><td>{r.scored}</td></tr>)}</tbody></table>
    </>
  );
}
