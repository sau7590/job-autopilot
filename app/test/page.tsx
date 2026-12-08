"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/browser";
import { ago } from "@/ui/Shell";
import { claudeCost, type TokenUsage } from "@/lib/pricing";
import type { Check } from "@/cli/testRun";

type TestRun = { id: number; requested_at: string; started_at: string | null; finished_at: string | null; status: string; sources: string[]; checks: Check[] | null; apify_cost_usd: number | null; llm_tokens: TokenUsage | null; error: string | null };

const GROUPS: [string, string][] = [["linkedin", "LinkedIn jobs"], ["indeed", "Indeed"], ["ats", "Company job boards and careers pages"], ["posts", "LinkedIn hiring posts"]];
const ICON: Record<string, [string, string]> = { pass: ["✓", "ok"], warn: ["!", "warn"], fail: ["✗", "err"], skip: ["–", "muted"] };

export default function TestRun() {
  const [runs, setRuns] = useState<TestRun[]>([]);
  const [picked, setPicked] = useState<string[]>(GROUPS.map(([k]) => k));
  const [msg, setMsg] = useState("");
  const load = () => supabase().from("test_runs").select("*").order("requested_at", { ascending: false }).limit(10).then(({ data }) => setRuns((data as TestRun[]) ?? []));
  useEffect(() => { load(); }, []);
  const last = runs[0];
  const busy = last && ["requested", "running"].includes(last.status) && Date.now() - new Date(last.requested_at).getTime() < 20 * 60000;
  useEffect(() => { if (!busy) return; const t = setInterval(load, 8000); return () => clearInterval(t); }, [busy]);

  const start = async () => {
    setMsg("Starting…");
    const { data, error } = await supabase().rpc("request_test", { sources: picked });
    setMsg(error ? `Could not start: ${error.message}` : data === "sent" ? "Test started. Results appear here in 2 to 5 minutes." : data === "no_token" ? "The GitHub token is missing from the Supabase vault." : String(data));
    load();
  };

  const groups = new Map<string, Check[]>();
  for (const c of last?.checks ?? []) groups.set(c.group, [...(groups.get(c.group) ?? []), c]);
  const counts = (last?.checks ?? []).reduce((m, c) => ({ ...m, [c.status]: (m[c.status] ?? 0) + 1 }), {} as Record<string, number>);

  return (
    <>
      <h1>Test run</h1>
      <p className="muted">
        Checks every source and step on a small sample before you run a full scan: one company of each job-board type, a few careers pages,
        one normal and one Easy Apply rule on LinkedIn and Indeed (5 results each), 10 hiring posts, the filters, scoring of 3 jobs and referral matching.
        Nothing is saved to your jobs. A test costs about $0.05.
      </p>
      <div className="card">
        <div className="row">
          {GROUPS.map(([k, l]) => (
            <label key={k} className="row" style={{ margin: 0 }}>
              <input type="checkbox" style={{ width: "auto" }} checked={picked.includes(k)} onChange={(e) => setPicked(e.target.checked ? [...picked, k] : picked.filter((x) => x !== k))} /> {l}
            </label>
          ))}
        </div>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="primary" onClick={start} disabled={!!busy || !picked.length}>{busy ? "Test running…" : "Run test now"}</button>
          {msg && <span className="small">{msg}</span>}
        </div>
      </div>

      {!last && <div className="card muted">No test has run yet.</div>}
      {last && (
        <>
          <h2>Latest test</h2>
          <p className="small muted">
            Started {ago(last.started_at ?? last.requested_at)}
            {last.finished_at ? `, took ${Math.max(1, Math.round((new Date(last.finished_at).getTime() - new Date(last.started_at ?? last.requested_at).getTime()) / 60000))} min` : ""}.
            {last.status === "done" && ` ${counts.pass ?? 0} passed, ${counts.warn ?? 0} to look at, ${counts.fail ?? 0} failed. Cost: Apify $${Number(last.apify_cost_usd ?? 0).toFixed(3)}, Claude $${claudeCost(last.llm_tokens).toFixed(3)}.`}
            {last.status === "requested" && " Waiting for GitHub to start it…"}
            {last.status === "running" && " Running…"}
          </p>
          {last.status === "failed" && <div className="card err">The test stopped with an error: {last.error}</div>}
          {[...groups].map(([g, list]) => (
            <div key={g}>
              <h2>{g}</h2>
              {list.map((c) => (
                <details key={c.key} className="rule" open={c.status === "fail" || c.status === "warn"}>
                  <summary>
                    <strong className={ICON[c.status][1]} style={{ width: 18 }}>{ICON[c.status][0]}</strong>
                    <strong>{c.label}</strong>
                    <span className="small muted" style={{ flex: 1 }}>{c.status === "pass" ? "works" : c.status === "warn" ? "look at this" : c.status === "fail" ? "broken" : "not checked"}</span>
                  </summary>
                  <div className="rule-body">
                    <p className="small">{c.detail}</p>
                    {!!c.samples?.length && (
                      <table><thead><tr><th>Example job</th><th>Company</th><th>Where</th><th>Posted</th><th>What happened</th></tr></thead>
                        <tbody>{c.samples.map((s, i) => <tr key={i}><td>{s.title}</td><td>{s.company}</td><td className="small">{s.location}</td><td className="small">{s.posted ?? "–"}</td><td className="small">{s.outcome}</td></tr>)}</tbody></table>
                    )}
                  </div>
                </details>
              ))}
            </div>
          ))}
        </>
      )}

      {runs.length > 1 && (
        <>
          <h2>Earlier tests</h2>
          <table><thead><tr><th>When</th><th>Result</th><th>Sources</th></tr></thead>
            <tbody>{runs.slice(1).map((r) => {
              const c = (r.checks ?? []).reduce((m, x) => ({ ...m, [x.status]: (m[x.status] ?? 0) + 1 }), {} as Record<string, number>);
              return <tr key={r.id}><td className="small">{ago(r.requested_at)}</td><td className="small">{r.status === "done" ? `${c.pass ?? 0} passed, ${c.warn ?? 0} warnings, ${c.fail ?? 0} failed` : r.status}</td><td className="small">{r.sources.join(", ") || "all"}</td></tr>;
            })}</tbody></table>
        </>
      )}
    </>
  );
}
