"use client";
import { useEffect, useMemo, useState } from "react";
import { selectAll, supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { Stat, ago } from "@/ui/Shell";
import { DEFAULT_SETTINGS } from "@/config/defaults";
import { RunScan } from "@/ui/RunScan";
import { ScanProgress } from "@/ui/ScanProgress";
import { JobFeed } from "@/ui/JobFeed";
import { ruleLabel, sourceLabel } from "@/lib/labels";
import type { SearchSettings } from "@/lib/types";

type Run = { started_at: string; finished_at: string | null; trigger: string | null; fetched: number; after_dedupe: number; new_jobs: number; passed_rules: number; passed_all: number | null; scored: number };
type Lite = { source: string; rule_id: string | null; track: string | null; status: string; first_seen_at: string; referral_names: string[] | null };

const OPEN = new Set(["new", "approved"]);
const IN_MARKET = new Set(["new", "approved", "applied", "done", "skipped", "snoozed", "archived", "pending"]);

/** Horizontal bars for one series: label, bar, value. Sorted biggest first; hover shows the exact count. */
function Bars({ rows, unit }: { rows: [string, number][]; unit: string }) {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  if (!rows.length) return <p className="small muted">Nothing yet. Bars fill in after the next scan.</p>;
  return (
    <div className="hbars" role="table" aria-label={unit}>
      {rows.map(([label, n]) => (
        <div key={label} style={{ display: "contents" }} role="row">
          <span role="cell">{label}</span>
          <div role="cell"><div className="bar" style={{ width: `${(100 * n) / max}%` }} title={`${label}: ${n.toLocaleString()} ${unit}`} /></div>
          <strong role="cell">{n.toLocaleString()}</strong>
        </div>
      ))}
    </div>
  );
}

export default function CommandCenter() {
  const runs = useData(() => supabase().from("scan_runs").select("started_at,finished_at,trigger,fetched,after_dedupe,new_jobs,passed_rules,passed_all,scored").order("started_at", { ascending: false }).limit(1));
  const recent = useData(() => selectAll<Lite>((a, b) => supabase().from("jobs").select("source,rule_id,track,status,first_seen_at,referral_names")
    .neq("status", "filtered").gte("first_seen_at", new Date(Date.now() - 30 * 864e5).toISOString()).order("id").range(a, b), 20000));
  const [settings, setSettings] = useState<SearchSettings>(DEFAULT_SETTINGS);
  const [windowDays, setWindowDays] = useState(7);
  useEffect(() => { supabase().from("profiles").select("settings").single().then(({ data }) => data && setSettings({ ...DEFAULT_SETTINGS, ...(data.settings ?? {}) })); }, []);
  const rules = settings.discoveryRules ?? [];
  const last = ((runs.data as Run[] | null) ?? [])[0];
  const jobs = (recent.data as Lite[] | null) ?? [];

  const k = useMemo(() => {
    const since = (d: number) => jobs.filter((j) => IN_MARKET.has(j.status) && Date.now() - new Date(j.first_seen_at).getTime() < d * 864e5 && j.status !== "pending");
    const d1 = since(1), d7 = since(7);
    const split = (l: Lite[]) => `${l.filter((j) => j.track === "fde").length} FDE · ${l.filter((j) => j.track === "ai_manager").length} AI Manager`;
    const open = jobs.filter((j) => OPEN.has(j.status));
    return { d1, d7, split, open, refs: open.filter((j) => j.referral_names?.length).length, review: jobs.filter((j) => j.status === "new").length };
  }, [jobs]);

  const windowJobs = jobs.filter((j) => Date.now() - new Date(j.first_seen_at).getTime() < windowDays * 864e5);
  const count = (key: (j: Lite) => string) => {
    const m = new Map<string, number>();
    for (const j of windowJobs) m.set(key(j), (m.get(key(j)) ?? 0) + 1);
    return [...m].sort((a, b) => b[1] - a[1]);
  };
  const ruleName = (id: string | null) => {
    const r = id?.startsWith("rule:") ? rules.find((x) => `rule:${x.id}` === id) : undefined;
    return r ? `Rule #${r.n}: ${r.keywords}` : ruleLabel(id);
  };

  return (
    <>
      <h1>Command Center</h1>
      <p className="muted">
        Last scan {ago(last?.started_at)}{last?.trigger === "manual" ? " (manual)" : ""}: {last?.fetched?.toLocaleString() ?? 0} raw openings read,{" "}
        {(last?.passed_all ?? last?.passed_rules ?? 0).toLocaleString()} fit your filters (US, full-time, posted in the last {settings.maxPostingAgeDays} days),{" "}
        {last?.scored ?? 0} new ones scored. <a href="/sources">Scan details</a>
      </p>
      <RunScan compact />
      <ScanProgress />

      <div className="grid" style={{ marginTop: 12 }}>
        <Stat label="New in the last 24 hours" value={k.d1.length} hint={k.split(k.d1)} />
        <Stat label="New in the last 7 days" value={k.d7.length} hint={k.split(k.d7)} />
        <Stat label="To review" value={k.review} />
        <Stat label="Referral available" value={k.refs} hint="open jobs where a connection works" />
      </div>

      <div className="row" style={{ marginTop: 14, gap: 8 }}>
        <strong>Where jobs came from</strong>
        {[[1, "24 hours"], [7, "7 days"], [30, "30 days"]].map(([d, l]) => (
          <button key={d} className={`fpill${windowDays === d ? " on" : ""}`} onClick={() => setWindowDays(d as number)}>{l}</button>
        ))}
        <span className="small muted">Jobs that fit your filters, by when we discovered them.</span>
      </div>
      <div className="cc-grid">
        <div className="card"><strong>By source</strong><div style={{ marginTop: 8 }}><Bars rows={count((j) => sourceLabel(j.source))} unit="jobs" /></div></div>
        <div className="card"><strong>By discovery rule or channel</strong><div style={{ marginTop: 8 }}><Bars rows={count((j) => ruleName(j.rule_id))} unit="jobs" /></div></div>
      </div>

      <JobFeed rules={rules} />
    </>
  );
}
