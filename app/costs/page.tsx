"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { Stat, ago } from "@/ui/Shell";
import { claudeCost, type TokenUsage } from "@/lib/pricing";
import type { ApifyUsage } from "@/agents/apifyAccount";

type Run = { started_at: string; finished_at: string | null; trigger: string | null; apify_cost_usd: number | null; llm_tokens: TokenUsage | null; apify_usage: ApifyUsage | null; scored: number };
type Test = { requested_at: string; finished_at: string | null; apify_cost_usd: number | null; llm_tokens: TokenUsage | null; apify_usage: ApifyUsage | null };

const SUPABASE_FREE_BYTES = 500 * 1024 * 1024;
const GITHUB_FREE_MINUTES = 2000;
const usd = (n: number) => (n < 0.01 && n > 0 ? "<$0.01" : `$${n.toFixed(2)}`);
const dayKey = (iso: string) => iso.slice(0, 10);

/** Stacked daily columns (Apify, Claude) for the last 30 days. Hover a column for the exact numbers. */
function DailyBars({ days }: { days: { day: string; apify: number; claude: number }[] }) {
  const max = Math.max(0.01, ...days.map((d) => d.apify + d.claude));
  return (
    <>
      <div className="row small" style={{ gap: 14, marginBottom: 6 }}>
        <span><span className="swatch s1" /> Apify</span><span><span className="swatch s2" /> Claude</span>
        <span className="muted">Tallest day: {usd(max)}</span>
      </div>
      <div className="cols" role="img" aria-label="Daily spend for the last 30 days">
        {days.map((d) => (
          <div key={d.day} className="col" title={`${d.day}: Apify ${usd(d.apify)}, Claude ${usd(d.claude)}`}>
            <div className="seg s2" style={{ height: `${(100 * d.claude) / max}%` }} />
            <div className="seg s1" style={{ height: `${(100 * d.apify) / max}%` }} />
          </div>
        ))}
      </div>
      <div className="row small muted" style={{ justifyContent: "space-between" }}><span>{days[0]?.day}</span><span>{days.at(-1)?.day}</span></div>
    </>
  );
}

export default function Costs() {
  const since = useMemo(() => new Date(Date.now() - 31 * 864e5).toISOString(), []);
  const runs = useData(() => supabase().from("scan_runs").select("started_at, finished_at, trigger, apify_cost_usd, llm_tokens, apify_usage, scored").gte("started_at", since).order("started_at", { ascending: false }));
  const tests = useData(() => supabase().from("test_runs").select("requested_at, finished_at, apify_cost_usd, llm_tokens, apify_usage").gte("requested_at", since).order("requested_at", { ascending: false }));
  const [dbBytes, setDbBytes] = useState<number | null>(null);
  const [budget, setBudget] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  useEffect(() => {
    supabase().rpc("db_size").then(({ data }) => setDbBytes(typeof data === "number" ? data : null));
    supabase().from("profiles").select("settings").single().then(({ data }) => setBudget(data?.settings?.apifyMonthlyBudgetUsd ?? 10));
  }, []);

  const r = (runs.data as Run[] | null) ?? [];
  const t = (tests.data as Test[] | null) ?? [];
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const all = [...r.map((x) => ({ at: x.started_at, end: x.finished_at, apify: Number(x.apify_cost_usd ?? 0), claude: claudeCost(x.llm_tokens), usage: x.apify_usage, kind: x.trigger === "manual" ? "Manual scan" : "Scheduled scan", scored: x.scored })),
    ...t.map((x) => ({ at: x.requested_at, end: x.finished_at, apify: Number(x.apify_cost_usd ?? 0), claude: claudeCost(x.llm_tokens), usage: x.apify_usage, kind: "Test run", scored: 0 }))]
    .sort((a, b) => b.at.localeCompare(a.at));
  const month = all.filter((x) => new Date(x.at) >= monthStart);
  const apifyMonth = month.reduce((a, x) => a + x.apify, 0);
  const claudeMonth = month.reduce((a, x) => a + x.claude, 0);
  const minutes = month.reduce((a, x) => a + (x.end ? (new Date(x.end).getTime() - new Date(x.at).getTime()) / 60000 + 1 : 0), 0);
  const live = all.find((x) => x.usage)?.usage ?? null;
  const scans = month.filter((x) => x.kind !== "Test run");
  const perScan = scans.length ? (apifyMonth + claudeMonth) / scans.length : 0;
  const scoredMonth = month.reduce((a, x) => a + x.scored, 0);

  const days = useMemo(() => {
    const m = new Map<string, { apify: number; claude: number }>();
    for (let i = 29; i >= 0; i--) m.set(dayKey(new Date(Date.now() - i * 864e5).toISOString()), { apify: 0, claude: 0 });
    for (const x of all) { const d = m.get(dayKey(x.at)); if (d) { d.apify += x.apify; d.claude += x.claude; } }
    return [...m].map(([day, v]) => ({ day, ...v }));
  }, [all]);

  const pct = (a: number, b: number) => Math.min(100, Math.round((100 * a) / b));
  return (
    <>
      <h1>Costs</h1>
      <p className="muted">What the job search costs to run: Apify (LinkedIn, Indeed, posts), Claude (scoring and careers pages), Supabase and GitHub. Updated after every scan and test run.</p>

      <div className="grid">
        <Stat label="Apify this billing month" value={live?.usedUsd != null ? `$${live.usedUsd.toFixed(2)}` : usd(apifyMonth)}
          hint={live?.limitUsd != null ? `of $${live.limitUsd.toFixed(2)} plan limit, from Apify (${ago(live.checkedAt)})` : "from our scan logs; Apify's own number appears after the next scan"} />
        <Stat label="Claude this month" value={usd(claudeMonth)} hint={`${scoredMonth.toLocaleString()} jobs scored${scoredMonth ? `, about ${usd(claudeMonth / scoredMonth)} each` : ""}`} />
        <Stat label="Average per scan" value={usd(perScan)} hint={`${scans.length} scans this month`} />
        <Stat label="Supabase database" value={dbBytes != null ? `${Math.round(dbBytes / 1048576)} MB` : "…"} hint="of 500 MB on the free plan ($0)" />
        <Stat label="GitHub Actions" value={`${Math.round(minutes)} min`} hint={`of ${GITHUB_FREE_MINUTES.toLocaleString()} free minutes a month (private repo)`} />
      </div>

      {live?.limitUsd != null && live.usedUsd != null && (
        <div className="card" style={{ marginTop: 12 }}>
          <strong>Apify plan</strong>
          <div className="meter" title={`$${live.usedUsd} of $${live.limitUsd}`}><div style={{ width: `${pct(live.usedUsd, live.limitUsd)}%` }} /></div>
          <p className="small muted">
            ${live.usedUsd.toFixed(2)} of ${live.limitUsd.toFixed(2)} used{live.cycleEnd ? `; resets ${new Date(live.cycleEnd).toLocaleDateString()}` : ""}.
            At {usd(perScan || 0.55)} a scan that is about {Math.floor((live.limitUsd - live.usedUsd) / Math.max(0.05, scans.length ? apifyMonth / scans.length : 0.45))} more full scans this cycle.
            {budget != null && budget < live.limitUsd ? ` Your own cap in Settings is $${budget}, so Apify stops there even though the plan allows $${live.limitUsd}.` : ""}
          </p>
        </div>
      )}
      {dbBytes != null && (
        <div className="card">
          <strong>Supabase storage</strong>
          <div className="meter"><div style={{ width: `${pct(dbBytes, SUPABASE_FREE_BYTES)}%` }} /></div>
          <p className="small muted">Most of it is filtered-out jobs kept so they are not counted as new again.</p>
        </div>
      )}

      <h2>Spend per day, last 30 days</h2>
      <div className="card">
        <DailyBars days={days} />
        <button className="small" style={{ marginTop: 8 }} onClick={() => setTable(!table)}>{table ? "Hide" : "Show"} as a table</button>
        {table && (
          <table style={{ marginTop: 8 }}><thead><tr><th>Day</th><th>Apify</th><th>Claude</th></tr></thead>
            <tbody>{days.filter((d) => d.apify + d.claude > 0).reverse().map((d) => <tr key={d.day}><td>{d.day}</td><td>{usd(d.apify)}</td><td>{usd(d.claude)}</td></tr>)}</tbody></table>
        )}
      </div>

      <h2>Each run</h2>
      <table><thead><tr><th>When</th><th>What</th><th>Apify</th><th>Claude</th><th>Jobs scored</th><th>Took</th></tr></thead>
        <tbody>{all.slice(0, 40).map((x) => (
          <tr key={x.kind + x.at}>
            <td className="small">{new Date(x.at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</td>
            <td className="small">{x.kind}</td><td>{usd(x.apify)}</td><td>{usd(x.claude)}</td><td>{x.scored || "–"}</td>
            <td className="small muted">{x.end ? `${Math.round((new Date(x.end).getTime() - new Date(x.at).getTime()) / 60000)} min` : "running"}</td>
          </tr>
        ))}</tbody></table>

      <p className="small muted" style={{ marginTop: 12 }}>
        Claude cost is worked out from the tokens each scan logs, at Anthropic&apos;s list prices (Haiku 5.5: $0.10 in, $0.50 out per million tokens).
        Resume tailoring and referral drafts run on the website and aren&apos;t counted here; the Anthropic Console&apos;s Usage page has the exact bill.
        Vercel is on the free Hobby plan.
      </p>
    </>
  );
}
