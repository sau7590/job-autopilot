"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { selectAll, supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { ago } from "@/ui/Shell";
import type { SourceRunLog } from "@/agents/orchestrator";

type Run = {
  id: number; started_at: string; finished_at: string; fetched: number; after_dedupe: number; new_jobs: number; passed_rules: number; passed_all: number | null; scored: number;
  dropped: Record<string, number>; source_logs: SourceRunLog[]; trigger: string | null; sources_run: string[] | null; apify_cost_usd: number | null;
  llm_tokens: { input: number; output: number; cacheRead: number; cacheWrite: number; calls: number } | null;
};
type WL = { name: string; ats: string; slug: string };
type JobLite = { company: string; status: string };

const SOURCE_LABEL: Record<string, string> = {
  greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby", workday: "Workday", smartrecruiters: "SmartRecruiters", career_pages: "Career sites (Apify)", linkedin_jobs: "LinkedIn jobs", linkedin_posts: "LinkedIn posts", indeed: "Indeed",
};
const IN_LIST = new Set(["new", "approved", "applied", "snoozed", "skipped", "archived"]);

export default function Sources() {
  const { data } = useData(() => supabase().from("scan_runs").select("*").order("started_at", { ascending: false }).limit(20));
  const wl = useData(() => supabase().from("watchlist").select("name, ats, slug"));
  const jobs = useData(() => selectAll<JobLite>((a, b) => supabase().from("jobs").select("company, status").order("id").range(a, b), 40000));
  const [showAll, setShowAll] = useState(false);
  const runs = (data as Run[] | null) ?? [];
  const last = runs[0];

  const names = useMemo(() => new Map(((wl.data as WL[] | null) ?? []).map((w) => [`${w.ats}:${w.slug}`, w.name])), [wl.data]);
  const perCompany = useMemo(() => {
    const m = new Map<string, { list: number; pending: number; filtered: number }>();
    for (const j of (jobs.data as JobLite[] | null) ?? []) {
      const k = j.company.toLowerCase();
      const e = m.get(k) ?? { list: 0, pending: 0, filtered: 0 };
      if (IN_LIST.has(j.status)) e.list++; else if (j.status === "pending") e.pending++; else if (j.status === "filtered") e.filtered++;
      m.set(k, e);
    }
    return m;
  }, [jobs.data]);

  const bySource = new Map<string, { ok: number; fail: number; count: number }>();
  for (const l of last?.source_logs ?? []) {
    const e = bySource.get(l.source) ?? { ok: 0, fail: 0, count: 0 };
    if (l.ok) e.ok++; else e.fail++;
    e.count += l.count; bySource.set(l.source, e);
  }
  const failures = (last?.source_logs ?? []).filter((l) => !l.ok);
  const targets = [...(last?.source_logs ?? [])].sort((a, b) => b.count - a.count);
  const shownTargets = showAll ? targets : targets.slice(0, 40);
  const totalDropped = Object.values(last?.dropped ?? {}).reduce((a, b) => a + b, 0);

  return (
    <>
      <h1>Where and how we search</h1>
      <p className="muted">Every source and company the latest scan ({ago(last?.started_at)}) checked, what it returned, and what happened to those jobs.</p>

      <div className="card hint">
        <strong>How to read the numbers.</strong> “Openings found” is every job a company has posted, in every department, so Databricks can show hundreds.
        Most of them are filtered out because the title, place or seniority doesn't fit your settings. The ones that fit are scored by Claude and appear in
        <Link href="/jobs"> Jobs</Link>. “Titles fit your roles” counts the ones whose title matches what you search for, before place and seniority checks.
        Click a company to see all of its openings, including the filtered ones and why. To test every company's job board, use “Check every company now” in Settings.
      </div>

      <h2>What happened to the jobs in the last scan</h2>
      <div className="grid">
        <div className="stat"><div className="stat-value">{last?.fetched?.toLocaleString() ?? 0}</div><div className="stat-label">openings found</div></div>
        <div className="stat"><div className="stat-value">{last?.new_jobs?.toLocaleString() ?? 0}</div><div className="stat-label">new since earlier scans</div></div>
        <div className="stat"><div className="stat-value">{totalDropped.toLocaleString()}</div><div className="stat-label"><Link href="/jobs?tab=filtered">filtered out</Link></div></div>
        <div className="stat"><div className="stat-value">{last?.passed_rules ?? 0}</div><div className="stat-label">fit your filters</div></div>
        <div className="stat"><div className="stat-value">{last?.scored ?? 0}</div><div className="stat-label"><Link href="/jobs?tab=all">scored and in Jobs</Link></div></div>
        <div className="stat"><div className="stat-value">{Math.max(0, (last?.passed_rules ?? 0) - (last?.scored ?? 0))}</div><div className="stat-label"><Link href="/jobs?tab=pending">awaiting score</Link></div></div>
      </div>
      <div className="card" style={{ marginTop: 12 }}>
        <strong>Why jobs were filtered out</strong>
        {Object.entries(last?.dropped ?? {}).sort((a, b) => b[1] - a[1]).map(([r, n]) => <div key={r}>{r}: <strong>{n.toLocaleString()}</strong></div>)}
      </div>

      <h2>Sources in the last scan</h2>
      <table>
        <thead><tr><th>Source</th><th>Targets OK</th><th>Failed</th><th>Openings found</th></tr></thead>
        <tbody>{[...bySource].map(([s, e]) => <tr key={s}><td>{SOURCE_LABEL[s] ?? s}</td><td className="ok">{e.ok}</td><td className={e.fail ? "err" : ""}>{e.fail}</td><td>{e.count.toLocaleString()}</td></tr>)}</tbody>
      </table>

      {failures.length > 0 && (<>
        <h2>Targets that failed</h2>
        <p className="small muted">Fix the board name or switch the company to its website in Settings, or remove it.</p>
        <table><thead><tr><th>Source</th><th>Target</th><th>Error</th></tr></thead>
          <tbody>{failures.map((f) => <tr key={f.source + f.target}><td>{SOURCE_LABEL[f.source] ?? f.source}</td><td>{names.get(`${f.source}:${f.target}`) ?? f.target}</td><td className="err small">{f.error}</td></tr>)}</tbody></table>
      </>)}

      <h2>Every company and search in the last scan</h2>
      <table>
        <thead><tr><th>Company or search</th><th>Source</th><th>Openings found</th><th>Titles fit your roles</th><th>In your Jobs list</th><th>Awaiting score</th><th>Filtered out</th><th>Time</th></tr></thead>
        <tbody>{shownTargets.map((l) => {
          const name = names.get(`${l.source}:${l.target}`);
          const c = name ? perCompany.get(name.toLowerCase()) : undefined;
          const link = (tab: string, n?: number) => name && n ? <Link href={`/jobs?company=${encodeURIComponent(name)}&tab=${tab}`}>{n}</Link> : <span className="muted">{n ?? "–"}</span>;
          return (
            <tr key={l.source + l.target}>
              <td>{name ? <Link href={`/jobs?company=${encodeURIComponent(name)}&tab=all`}>{name}</Link> : l.target}{!l.ok && <div className="err small">failed</div>}</td>
              <td className="small">{SOURCE_LABEL[l.source] ?? l.source}</td>
              <td>{l.count.toLocaleString()}</td>
              <td>{l.relevant ?? <span className="muted">–</span>}</td>
              <td>{name ? link("all", c?.list) : <span className="muted small">mixed companies</span>}</td>
              <td>{name ? link("pending", c?.pending) : ""}</td>
              <td>{name ? link("filtered", c?.filtered) : ""}</td>
              <td className="muted">{(l.ms / 1000).toFixed(1)}s</td>
            </tr>
          );
        })}</tbody>
      </table>
      {targets.length > 40 && !showAll && <button style={{ marginTop: 8 }} onClick={() => setShowAll(true)}>Show all {targets.length}</button>}

      <h2>Scan history</h2>
      <p className="small muted">Each row is one scan. Raw openings are re-read on every scan, so don't add rows up: the same jobs appear in each.</p>
      <table><thead><tr><th>Started</th><th>Finished</th><th>How</th><th>Sources with results</th><th>Raw openings</th><th>Unique</th><th>Fit filters</th><th>New</th><th>Scored</th><th>Apify cost</th><th>Claude tokens</th></tr></thead>
        <tbody>{runs.map((r) => {
          const found = new Map<string, number>();
          for (const l of r.source_logs ?? []) if (l.count) found.set(l.source, (found.get(l.source) ?? 0) + l.count);
          const t = r.llm_tokens;
          return (
            <tr key={r.id}>
              <td className="small">{when(r.started_at)}</td>
              <td className="small">{r.finished_at ? `${Math.round((new Date(r.finished_at).getTime() - new Date(r.started_at).getTime()) / 60000)} min later` : "–"}</td>
              <td className="small">{r.trigger === "manual" ? "Manual" : "Scheduled"}</td>
              <td className="small">{[...found].map(([k, n]) => `${SOURCE_LABEL[k] ?? k} ${n.toLocaleString()}`).join(", ") || "–"}</td>
              <td>{r.fetched?.toLocaleString()}</td>
              <td>{r.after_dedupe?.toLocaleString() ?? "–"}</td>
              <td>{r.passed_all?.toLocaleString() ?? <span className="muted">–</span>}</td>
              <td>{r.passed_rules?.toLocaleString()}</td>
              <td>{r.scored}</td>
              <td className="small">${Number(r.apify_cost_usd ?? 0).toFixed(2)}</td>
              <td className="small">{t ? `${t.calls} calls, ${Math.round((t.input + t.cacheRead + t.cacheWrite) / 1000)}k in, ${Math.round(t.output / 1000)}k out` : <span className="muted">–</span>}</td>
            </tr>
          );
        })}</tbody></table>
    </>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
