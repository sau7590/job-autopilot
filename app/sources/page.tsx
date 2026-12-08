"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { selectAll, supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { ago } from "@/ui/Shell";
import { DEFAULT_RULES } from "@/config/defaults";
import { ruleLabel, sourceLabel } from "@/lib/labels";
import type { DiscoveryRule } from "@/lib/types";
import type { SourceRunLog } from "@/agents/orchestrator";

type Run = {
  id: number; started_at: string; finished_at: string; fetched: number; after_dedupe: number; new_jobs: number; passed_rules: number; passed_all: number | null; scored: number;
  dropped: Record<string, number>; source_logs: SourceRunLog[]; trigger: string | null; sources_run: string[] | null; apify_cost_usd: number | null;
  llm_tokens: { input: number; output: number; cacheRead: number; cacheWrite: number; calls: number } | null;
};
type WL = { name: string; ats: string; slug: string; origin: string | null };
type JobLite = { company: string; status: string; rule_id: string | null; score: number | null };
type Cand = { relevant: boolean | null; judged_at: string | null };
type Sug = { id: number; kind: string; value: string; rationale: string; status: string; created_at: string };

const IN_LIST = new Set(["new", "approved", "applied", "done", "snoozed", "skipped", "archived"]);
const PLACES: [string, string][] = [["remote_us", "Remote, anywhere in the US"], ["dfw", "Dallas-Fort Worth (50 miles)"]];
const placeText = (p: string) => PLACES.find(([k]) => k === p)?.[1] ?? p;

/** The job list (Command Center) filtered to one company, with every status shown. */
const companyLink = (name: string) => `/?company=${encodeURIComponent(name)}&tab=all`;

export default function Sources() {
  const { data } = useData(() => supabase().from("scan_runs").select("*").order("started_at", { ascending: false }).limit(20));
  const wl = useData(() => selectAll<WL>((a, b) => supabase().from("watchlist").select("name, ats, slug, origin").order("id").range(a, b), 5000));
  const jobs = useData(() => selectAll<JobLite>((a, b) => supabase().from("jobs").select("company, status, rule_id, score").order("id").range(a, b), 40000));
  const cands = useData(() => selectAll<Cand>((a, b) => supabase().from("company_candidates").select("relevant, judged_at").range(a, b), 20000));
  const [connCount, setConnCount] = useState(0);
  useEffect(() => { supabase().from("connections").select("user_id", { count: "exact", head: true }).then(({ count }) => setConnCount(count ?? 0)); }, []);
  const sugs = useData(() => supabase().from("strategy_suggestions").select("*").eq("status", "pending").order("created_at", { ascending: false }));

  const [rules, setRules] = useState<DiscoveryRule[] | null>(null);
  const [saved, setSaved] = useState("");
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    supabase().from("profiles").select("settings").single().then(({ data }) => {
      const r = (data?.settings?.discoveryRules as DiscoveryRule[] | undefined) ?? DEFAULT_RULES;
      setRules(r); setSaved(JSON.stringify(r));
    });
  }, []);
  useEffect(() => { if (location.hash === "#suggestions") setTimeout(() => document.getElementById("suggestions")?.scrollIntoView(), 300); }, []);

  const runs = (data as Run[] | null) ?? [];
  const last = runs[0];
  const all = (jobs.data as JobLite[] | null) ?? [];
  const watch = (wl.data as WL[] | null) ?? [];
  const names = useMemo(() => new Map(watch.map((w) => [`${w.ats}:${w.slug}`, w.name])), [watch]);

  // Per-rule numbers from every job ever tagged with the rule, and the last scan that ran it.
  const ruleStats = useMemo(() => {
    const m = new Map<string, { found: number; scored: number; sum: number; filtered: number }>();
    for (const j of all) {
      if (!j.rule_id) continue;
      const e = m.get(j.rule_id) ?? { found: 0, scored: 0, sum: 0, filtered: 0 };
      e.found++;
      if (j.status === "filtered") e.filtered++;
      else if (j.score != null) { e.scored++; e.sum += j.score; }
      m.set(j.rule_id, e);
    }
    return m;
  }, [all]);
  const lastRun = useMemo(() => {
    const m = new Map<string, { at: string; count: number; ok: boolean; error?: string }>();
    for (const r of [...runs].reverse()) for (const l of r.source_logs ?? []) {
      if (!l.ruleId) continue;
      const prev = m.get(l.ruleId);
      const same = prev?.at === r.started_at;
      m.set(l.ruleId, { at: r.started_at, count: (same ? prev!.count : 0) + l.count, ok: (same ? prev!.ok : true) && l.ok, error: l.error ?? (same ? prev?.error : undefined) });
    }
    return m;
  }, [runs]);

  const perCompany = useMemo(() => {
    const m = new Map<string, { list: number; pending: number; filtered: number }>();
    for (const j of all) {
      const k = j.company.toLowerCase();
      const e = m.get(k) ?? { list: 0, pending: 0, filtered: 0 };
      if (IN_LIST.has(j.status)) e.list++; else if (j.status === "pending") e.pending++; else if (j.status === "filtered") e.filtered++;
      m.set(k, e);
    }
    return m;
  }, [all]);

  const edit = (id: string, patch: Partial<DiscoveryRule>) => { setRules((rs) => rs!.map((r) => (r.id === id ? { ...r, ...patch } : r))); setDirty(true); setMsg(""); };
  const add = () => {
    const n = Math.max(0, ...rules!.map((r) => r.n), ...rules!.map((r) => Number(r.id.replace(/^r/, "")) || 0)) + 1;
    const r: DiscoveryRule = { id: `r${n}`, n, keywords: "", place: "remote_us", postedWithinDays: 14, easyApplyOnly: false, sources: { linkedin: true, indeed: true }, maxResults: 50, enabled: true };
    setRules([...rules!, r]); setOpen(r.id); setDirty(true);
  };
  const remove = (id: string) => { setRules(rules!.filter((r) => r.id !== id)); setDirty(true); };
  const save = async () => {
    const clean = rules!.filter((r) => r.keywords.trim()).map((r) => ({ ...r, keywords: r.keywords.trim(), postedWithinDays: Math.min(14, Math.max(1, r.postedWithinDays)), maxResults: Math.min(150, Math.max(1, r.maxResults)) }));
    const { data: cur } = await supabase().from("profiles").select("user_id, settings").single();
    if (!cur) return setMsg("Not saved: settings not found.");
    const { error } = await supabase().from("profiles").update({ settings: { ...(cur.settings ?? {}), discoveryRules: clean } }).eq("user_id", cur.user_id);
    if (error) return setMsg(`Not saved: ${error.message}`);
    setRules(clean); setSaved(JSON.stringify(clean)); setDirty(false); setMsg("Saved. The next scan runs these rules.");
  };

  const decide = async (s: Sug, status: "accepted" | "rejected") => {
    await supabase().from("strategy_suggestions").update({ status }).eq("id", s.id);
    if (status === "accepted" && s.kind === "company") {
      const { data: u } = await supabase().auth.getUser();
      await supabase().from("watchlist").insert({ user_id: u.user!.id, name: s.value, ats: "other", slug: s.value, origin: "strategist", tracks: ["fde", "ai_manager", "genai_architect"] });
    }
    if (status === "accepted" && (s.kind === "title" || s.kind === "keyword")) {
      // A suggested title becomes a new discovery rule; a keyword joins the include list.
      const { data: p } = await supabase().from("profiles").select("user_id, settings").single();
      const settings = p?.settings ?? {};
      if (s.kind === "keyword") settings.includeKeywords = [...(settings.includeKeywords ?? []), s.value];
      else {
        const rs: DiscoveryRule[] = settings.discoveryRules ?? DEFAULT_RULES;
        const n = Math.max(0, ...rs.map((r) => r.n)) + 1;
        settings.discoveryRules = [...rs, { id: `r${n}`, n, keywords: s.value, place: "remote_us", postedWithinDays: 14, easyApplyOnly: false, sources: { linkedin: true, indeed: true }, maxResults: 50, enabled: true }];
        setRules(settings.discoveryRules); setSaved(JSON.stringify(settings.discoveryRules));
      }
      await supabase().from("profiles").update({ settings }).eq("user_id", p!.user_id);
    }
    sugs.reload();
  };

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
  const channels = [...ruleStats].filter(([id]) => !id.startsWith("rule:")).sort((a, b) => b[1].found - a[1].found);

  const candList = (cands.data as Cand[] | null) ?? [];
  const origins = new Map<string, number>();
  for (const w of watch) origins.set(w.origin ?? "seed", (origins.get(w.origin ?? "seed") ?? 0) + 1);
  const ORIGIN: Record<string, string> = { seed: "starter list", connections: "your connections' employers", follows: "companies you follow", strategist: "strategist", manual: "added by you" };

  return (
    <>
      <h1>Discovery rules &amp; sources</h1>
      <p className="muted">The numbered searches we run on LinkedIn and Indeed, the companies we watch directly, and what every scan found.</p>

      <h2>Discovery rules</h2>
      <p className="small muted">
        Each rule is one search run on LinkedIn and Indeed (full-time only, US only). Jobs keep the rule that found them, so you can see which rules pay off.
        LinkedIn costs about $0.002 a result and Indeed about $0.0001, within your Apify budget in Settings.
      </p>
      {!rules ? <p className="muted">Loading rules…</p> : rules.map((r) => {
        const st = ruleStats.get(`rule:${r.id}`);
        const lr = lastRun.get(`rule:${r.id}`);
        return (
          <details key={r.id} className="rule" open={open === r.id} onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open ? setOpen(r.id) : open === r.id && setOpen(null)}>
            <summary>
              <strong>Rule #{r.n}</strong>
              <span style={{ flex: 1 }}>{r.keywords || <em className="muted">no keywords yet</em>} · {placeText(r.place)}{r.easyApplyOnly ? " · Easy Apply only" : ""}</span>
              {!r.enabled && <span className="pill">off</span>}
              <span className="small"><strong>{st?.found ?? 0}</strong> found</span>
              <span className="small">avg score <strong>{st?.scored ? Math.round(st.sum / st.scored) : "–"}</strong></span>
              <span className="small muted">{lr ? `last run ${ago(lr.at)}${lr.ok ? "" : " (failed)"}` : "not run yet"}</span>
            </summary>
            <div className="rule-body">
              <div className="grid">
                <label>Keywords<input value={r.keywords} onChange={(e) => edit(r.id, { keywords: e.target.value })} placeholder="Forward Deployed Engineer" /></label>
                <label>Where
                  <select value={PLACES.some(([k]) => k === r.place) ? r.place : "other"} onChange={(e) => edit(r.id, { place: e.target.value === "other" ? "" : e.target.value })}>
                    {PLACES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}<option value="other">Another place…</option>
                  </select>
                  {!PLACES.some(([k]) => k === r.place) && <input value={r.place} onChange={(e) => edit(r.id, { place: e.target.value })} placeholder="Austin, TX" />}
                </label>
                <label>Posted within (days, up to 14)<input type="number" min={1} max={14} value={r.postedWithinDays} onChange={(e) => edit(r.id, { postedWithinDays: Number(e.target.value) })} /></label>
                <label>Most LinkedIn results per run<input type="number" min={1} max={150} value={r.maxResults} onChange={(e) => edit(r.id, { maxResults: Number(e.target.value) })} /></label>
              </div>
              <div className="row" style={{ marginTop: 8, flexWrap: "wrap" }}>
                <label className="row"><input type="checkbox" checked={r.sources.linkedin} onChange={(e) => edit(r.id, { sources: { ...r.sources, linkedin: e.target.checked } })} /> LinkedIn</label>
                <label className="row"><input type="checkbox" checked={r.sources.indeed} onChange={(e) => edit(r.id, { sources: { ...r.sources, indeed: e.target.checked } })} /> Indeed</label>
                <label className="row"><input type="checkbox" checked={r.easyApplyOnly} onChange={(e) => edit(r.id, { easyApplyOnly: e.target.checked })} /> Easy Apply only (LinkedIn)</label>
                <label className="row"><input type="checkbox" checked={r.enabled} onChange={(e) => edit(r.id, { enabled: e.target.checked })} /> Rule on</label>
                <span style={{ flex: 1 }} />
                {st?.found ? <Link href={`/?rule=${encodeURIComponent(`rule:${r.id}`)}&tab=all`}>See its {st.found} jobs</Link> : null}
                <button onClick={() => remove(r.id)}>Delete rule</button>
              </div>
              {st && <p className="small muted">{st.scored} scored, {st.filtered} filtered out (outside the US, not full-time, too old or wrong title).</p>}
              {lr?.error && <p className="small err">Last run: {lr.error}</p>}
            </div>
          </details>
        );
      })}
      {rules && (
        <div className="row" style={{ marginTop: 8 }}>
          <button onClick={add}>Add rule</button>
          <button className="primary" onClick={save} disabled={!dirty || JSON.stringify(rules) === saved}>Save rules</button>
          {msg && <span className="small">{msg}</span>}
        </div>
      )}

      {channels.length > 0 && (<>
        <h2>Other ways jobs are found</h2>
        <table><thead><tr><th>Channel</th><th>Jobs found</th><th>Avg score</th><th>Last run</th></tr></thead>
          <tbody>{channels.map(([id, s]) => {
            const lr = lastRun.get(id);
            return <tr key={id}><td><Link href={`/?rule=${encodeURIComponent(id)}&tab=all`}>{ruleLabel(id)}</Link></td><td>{s.found.toLocaleString()}</td><td>{s.scored ? Math.round(s.sum / s.scored) : "–"}</td><td className="small muted">{lr ? ago(lr.at) : "–"}</td></tr>;
          })}</tbody></table>
      </>)}

      <h2>Companies we watch</h2>
      <div className="grid">
        <div className="stat"><div className="stat-value">{watch.length.toLocaleString()}</div><div className="stat-label">companies watched</div></div>
        <div className="stat"><div className="stat-value">{watch.filter((w) => w.ats !== "other").length.toLocaleString()}</div><div className="stat-label">with a job board feed (free, every job)</div></div>
        <div className="stat"><div className="stat-value">{watch.filter((w) => w.ats === "other").length.toLocaleString()}</div><div className="stat-label">read from their careers page</div></div>
        <div className="stat"><div className="stat-value">{connCount.toLocaleString()}</div><div className="stat-label">LinkedIn connections loaded</div></div>
        <div className="stat"><div className="stat-value">{candList.filter((c) => c.judged_at).length.toLocaleString()} / {candList.length.toLocaleString()}</div><div className="stat-label">network employers checked</div></div>
        <div className="stat"><div className="stat-value">{candList.filter((c) => c.relevant).length.toLocaleString()}</div><div className="stat-label">hire for your roles</div></div>
      </div>
      <p className="small muted">
        Where they came from: {[...origins].map(([o, n]) => `${n} ${ORIGIN[o] ?? o}`).join(", ") || "–"}. There is no cap: every scan adds employers from your network that hire
        for AI roles, finds each one's job board (Greenhouse, Lever, Ashby, Workday, SmartRecruiters) and otherwise reads its careers page. Claude reads a careers page only when it
        changed and has no structured job data. Edit the list in <Link href="/settings">Settings</Link>.
      </p>

      <h2 id="suggestions">Strategist suggestions</h2>
      <p className="small muted">Each week the strategist reviews what scores well and suggests titles (added as a new rule), companies or keywords.</p>
      {((sugs.data as Sug[] | null) ?? []).map((s) => (
        <div className="card row" key={s.id}>
          <span className="pill">{s.kind}</span><strong>{s.value}</strong><span className="muted small" style={{ flex: 1 }}>{s.rationale}</span>
          <button className="primary" onClick={() => decide(s, "accepted")}>Add</button><button onClick={() => decide(s, "rejected")}>Dismiss</button>
        </div>
      ))}
      {(sugs.data as Sug[] | null)?.length === 0 && <div className="card muted">No pending suggestions.</div>}

      <h2>What happened to the jobs in the last scan</h2>
      <p className="small muted">Scan {ago(last?.started_at)}. Raw openings are every job each company lists, re-read every scan, so they are not new jobs.</p>
      <div className="grid">
        <div className="stat"><div className="stat-value">{last?.fetched?.toLocaleString() ?? 0}</div><div className="stat-label">raw openings read</div></div>
        <div className="stat"><div className="stat-value">{totalDropped.toLocaleString()}</div><div className="stat-label"><Link href="/?tab=filtered">new ones filtered out</Link></div></div>
        <div className="stat"><div className="stat-value">{(last?.passed_all ?? 0).toLocaleString()}</div><div className="stat-label">fit your filters</div></div>
        <div className="stat"><div className="stat-value">{last?.passed_rules ?? 0}</div><div className="stat-label">new to you</div></div>
        <div className="stat"><div className="stat-value">{last?.scored ?? 0}</div><div className="stat-label"><Link href="/">scored</Link></div></div>
      </div>
      <div className="card" style={{ marginTop: 12 }}>
        <strong>Why new jobs were filtered out</strong>
        {Object.entries(last?.dropped ?? {}).sort((a, b) => b[1] - a[1]).map(([r, n]) => <div key={r}>{r}: <strong>{n.toLocaleString()}</strong></div>)}
      </div>

      <h2>Sources in the last scan</h2>
      <table>
        <thead><tr><th>Source</th><th>Targets OK</th><th>Failed</th><th>Openings found</th></tr></thead>
        <tbody>{[...bySource].map(([s, e]) => <tr key={s}><td>{sourceLabel(s)}</td><td className="ok">{e.ok}</td><td className={e.fail ? "err" : ""}>{e.fail}</td><td>{e.count.toLocaleString()}</td></tr>)}</tbody>
      </table>

      {failures.length > 0 && (<>
        <h2>Targets that failed</h2>
        <p className="small muted">Fix the board name or switch the company to its website in Settings, or remove it.</p>
        <table><thead><tr><th>Source</th><th>Target</th><th>Error</th></tr></thead>
          <tbody>{failures.map((f) => <tr key={f.source + f.target}><td>{sourceLabel(f.source)}</td><td>{names.get(`${f.source}:${f.target}`) ?? f.target}</td><td className="err small">{f.error}</td></tr>)}</tbody></table>
      </>)}

      <h2>Every company and search in the last scan</h2>
      <table>
        <thead><tr><th>Company or search</th><th>Source</th><th>Openings found</th><th>Titles fit your roles</th><th>In your list</th><th>Awaiting score</th><th>Filtered out</th><th>Time</th></tr></thead>
        <tbody>{shownTargets.map((l) => {
          const name = names.get(`${l.source}:${l.target}`) ?? (l.source === "career_pages" ? watch.find((w) => w.slug === l.target)?.name : undefined);
          const c = name ? perCompany.get(name.toLowerCase()) : undefined;
          const link = (tab: string, n?: number) => name && n ? <Link href={`/?company=${encodeURIComponent(name)}&tab=${tab}`}>{n}</Link> : <span className="muted">{n ?? "–"}</span>;
          return (
            <tr key={l.source + l.target}>
              <td>{name ? <Link href={companyLink(name)}>{name}</Link> : l.target}{!l.ok && <div className="err small">failed</div>}</td>
              <td className="small">{sourceLabel(l.source)}</td>
              <td>{l.count.toLocaleString()}</td>
              <td>{l.relevant ?? <span className="muted">–</span>}</td>
              <td>{name ? link("all", c?.list) : <span className="muted small">mixed companies</span>}</td>
              <td>{name ? link("waiting", c?.pending) : ""}</td>
              <td>{name ? link("filtered", c?.filtered) : ""}</td>
              <td className="muted">{(l.ms / 1000).toFixed(1)}s</td>
            </tr>
          );
        })}</tbody>
      </table>
      {targets.length > 40 && !showAll && <button style={{ marginTop: 8 }} onClick={() => setShowAll(true)}>Show all {targets.length}</button>}

      <h2>Scan history</h2>
      <p className="small muted">Each row is one scan. Raw openings are re-read on every scan, so don't add rows up: the same jobs appear in each.</p>
      <table><thead><tr><th>Started</th><th>Took</th><th>How</th><th>Sources with results</th><th>Raw openings</th><th>Unique</th><th>Fit filters</th><th>New</th><th>Scored</th><th>Apify cost</th><th>Claude tokens</th></tr></thead>
        <tbody>{runs.map((r) => {
          const found = new Map<string, number>();
          for (const l of r.source_logs ?? []) if (l.count) found.set(l.source, (found.get(l.source) ?? 0) + l.count);
          const t = r.llm_tokens;
          return (
            <tr key={r.id}>
              <td className="small">{when(r.started_at)}</td>
              <td className="small">{r.finished_at ? `${Math.round((new Date(r.finished_at).getTime() - new Date(r.started_at).getTime()) / 60000)} min` : "–"}</td>
              <td className="small">{r.trigger === "manual" ? "Manual" : "Scheduled"}</td>
              <td className="small">{[...found].map(([k, n]) => `${sourceLabel(k)} ${n.toLocaleString()}`).join(", ") || "–"}</td>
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
