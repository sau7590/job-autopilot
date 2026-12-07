"use client";
import Link from "next/link";
import { Fragment, useEffect, useMemo, useState } from "react";
import { api, apiDownload, apiGet, selectAll, supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { ago } from "@/ui/Shell";
import { ListEditor } from "@/ui/ListEditor";
import { DEFAULT_SETTINGS } from "@/config/defaults";
import { EASY_APPLY_RULE, STATUS_LABEL, easyApplyStatus, evidenceText, type EasyApplyStatus } from "@/lib/easyApply";
import { easyApplySearchLabel, easyApplySearchUrl, linkedinSearches, linkedinTitles, placeMatches, searchesFromTitles, titleMatches } from "@/lib/linkedinSearch";
import { DEFAULT_PACE } from "@/lib/pace";
import { DEFAULT_AUTO } from "@/lib/autoApply";
import type { ApplyPace, AutoApply, EasyApplySearch, SearchSettings } from "@/lib/types";
import type { Tailored } from "@/agents/tailor";
import { scoreClass } from "@/lib/labels";

type J = {
  id: string; title: string; company: string; location: string | null; remote: boolean | null; url: string; source: string;
  easy_apply: boolean | null; easy_apply_source?: string | null; posted_at: string | null; first_seen_at: string; score: number | null;
  track: string | null; summary: string | null; matched_skills: string[] | null; missing_skills: string[] | null; work_auth_flag: boolean | null;
  status: string; status_at: string | null; tailored: Tailored | null;
};
const COLS = "id,title,company,location,remote,url,source,easy_apply,posted_at,first_seen_at,score,track,summary,matched_skills,missing_skills,work_auth_flag,status,status_at,tailored";
const STEPS = [
  ["review", "1. Review", ["new", "pending"]],
  ["ready", "2. Ready to apply", ["approved"]],
  ["applied", "3. Applied", ["applied"]],
  ["passed", "Passed on", ["skipped", "snoozed", "archived"]],
] as const;
const HOURS = [[6, "6 hours"], [12, "12 hours"], [24, "24 hours"], [48, "2 days"], [72, "3 days"], [168, "week"]] as const;
const BADGE: Record<EasyApplyStatus, string> = { confirmed: "grade-A", likely: "grade-B", unknown: "grade-C", external: "grade-F", not_linkedin: "" };
type AutoStatus = { enabled: boolean; paused: string | null; target: number; doneToday: number; queued: number; reason: string; inHours: boolean;
  helperSeenAt: string | null; current: { job_id: string; title: string | null; company: string | null; at: string } | null };
type Recent = { id: number; job_id: string; title: string; company: string; applied_at: string; method: string; confirmed_at: string | null };
const METHOD: Record<string, string> = { auto_submit: "Auto-apply", helper_fill: "You, with the helper", manual: "Marked by you or seen on LinkedIn", assisted: "You", email_detected: "Found from a confirmation email" };

/** What is happening right now: is the helper running, is it applying, and what went in today. */
function LiveView({ st, recent, log }: { st: AutoStatus | null; recent: Recent[]; log: Log[] }) {
  const seenMin = st?.helperSeenAt ? (Date.now() - new Date(st.helperSeenAt).getTime()) / 6e4 : null;
  const helper = seenMin === null ? "The helper hasn't checked in yet. Update it to version 1.5.2 and keep Chrome open."
    : seenMin < 5 ? `The helper is running in your Chrome (checked in ${Math.max(0, Math.round(seenMin))} min ago).`
    : `The helper last checked in ${ago(st!.helperSeenAt)}. Chrome may be closed, or the helper needs reloading.`;
  const auto = !st ? "Loading…" : st.current ? null : st.reason ? `Not applying: ${st.reason}` : "On, waiting for the next random gap before the next application.";
  const skipped = log.filter((l) => l.outcome === "needs_you" && Date.now() - new Date(l.at).getTime() < 864e5);
  return (
    <div className="card hint">
      <h3 style={{ marginTop: 0 }}>Right now <span className="small muted">(refreshes every 30 seconds)</span></h3>
      <div className="small">{helper}</div>
      {st?.current
        ? <p><b>Applying now:</b> {st.current.title} at {st.current.company} (started {ago(st.current.at)}). <a href={`https://www.linkedin.com/jobs/view/${st.current.job_id.split(":")[1]}/`} target="_blank" rel="noreferrer">Open ↗</a></p>
        : <p className="small"><b>Auto-apply:</b> {auto}</p>}
      {st?.enabled && <p className="small">Today: <b>{st.doneToday} of {st.target}</b> sent automatically · {st.queued} approved jobs waiting</p>}
      <details open={recent.length > 0}>
        <summary className="small">Applied in the last 24 hours: {recent.length}{skipped.length ? ` · ${skipped.length} left for you` : ""}</summary>
        <table className="jobs small"><tbody>
          {recent.map((a) => (
            <tr key={a.id}><td className="muted">{ago(a.applied_at)}</td><td><b>{a.title}</b> <span className="muted">{a.company}</span></td>
              <td>{METHOD[a.method] ?? a.method}</td><td>{a.confirmed_at ? <span className="ok">Confirmed by email</span> : <span className="muted">No confirmation email yet</span>}</td></tr>))}
          {skipped.map((l) => (
            <tr key={l.id}><td className="muted">{ago(l.at)}</td><td><b>{l.title}</b> <span className="muted">{l.company}</span></td><td><span className="pill grade-C">Needs you</span></td><td className="muted">{l.detail}</td></tr>))}
          {!recent.length && !skipped.length && <tr><td className="muted">Nothing yet.</td></tr>}
        </tbody></table>
      </details>
    </div>
  );
}

type Log = { id: number; job_id: string; title: string | null; company: string | null; at: string; outcome: string; detail: string | null; answers: { question: string; answer: string }[] | null };
const OUTCOME: Record<string, string> = { in_progress: "Applying now", submitted: "Submitted", needs_you: "Needs you", external: "Company site", applied_before: "Already applied", paused: "Paused", error: "Error" };
const hourLabel = (h: number) => (h === 0 ? "12 AM" : h < 12 ? `${h} AM` : h === 12 ? "12 PM" : `${h - 12} PM`);
const linkedinUrl = (j: J) => `https://www.linkedin.com/jobs/view/${j.id.split(":")[1]}/`;

/**
 * LinkedIn Easy Apply, end to end: set the search, find the jobs, review and tailor, then apply with the helper.
 * Only LinkedIn jobs appear here, each labeled by the Easy Apply rule in src/lib/easyApply.ts.
 */
export default function EasyApply() {
  const prof = useData(() => supabase().from("profiles").select("user_id, settings").maybeSingle());
  const [s, setS] = useState<SearchSettings | null>(null);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    const p = prof.data as { settings?: Partial<SearchSettings> } | null;
    if (p && !s) setS({ ...DEFAULT_SETTINGS, ...(p.settings ?? {}) } as SearchSettings);
  }, [prof.data, s]);
  const up = (patch: Partial<SearchSettings>) => { setS((x) => (x ? { ...x, ...patch } : x)); setDirty(true); };

  const jobs = useData(async () => {
    const run = (cols: string) => selectAll<J>((a, b) => supabase().from("jobs").select(cols).like("id", "linkedin_jobs:%").neq("status", "filtered")
      .order("score", { ascending: false, nullsFirst: false }).order("id").range(a, b), 5000);
    const r = await run(COLS + ",easy_apply_source");
    return r.error ? run(COLS) : r; // before migration 006 there is no easy_apply_source column
  });

  const [step, setStep] = useState<(typeof STEPS)[number][0]>("review");
  const [kinds, setKinds] = useState<Set<EasyApplyStatus>>(new Set(["confirmed", "likely", "unknown"]));
  const [matchSearch, setMatchSearch] = useState(true);
  const [minScore, setMinScore] = useState(55);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState("");

  const all = (jobs.data as J[] | null) ?? [];
  const titles = s ? linkedinTitles(s) : [];
  const inSearch = (j: J) => !s || (titleMatches(j.title, titles) && placeMatches(j, s));
  const kindOf = (j: J) => easyApplyStatus(j);
  const visible = useMemo(() => all.filter((j) =>
    kinds.has(kindOf(j)) && (!matchSearch || inSearch(j)) && (j.status === "pending" || !minScore || (j.score ?? 0) >= minScore)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [all, kinds, matchSearch, minScore, s]);
  const statuses = STEPS.find((x) => x[0] === step)![2] as readonly string[];
  const rows = visible.filter((j) => statuses.includes(j.status));
  const counts = Object.fromEntries(STEPS.map(([k, , st]) => [k, visible.filter((j) => (st as readonly string[]).includes(j.status)).length]));
  const kindCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const j of all) if (!matchSearch || inSearch(j)) c[kindOf(j)] = (c[kindOf(j)] ?? 0) + 1;
    return c;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, matchSearch, s]);

  /** Saves only these settings; re-reads first so a save here never undoes changes made in Settings meanwhile. */
  const savePatch = async (patch: Partial<SearchSettings>, done: string) => {
    const p = prof.data as { user_id: string } | null;
    if (!p) return false;
    const { data } = await supabase().from("profiles").select("settings").eq("user_id", p.user_id).single();
    const { error } = await supabase().from("profiles").update({ settings: { ...(data?.settings ?? {}), ...patch } }).eq("user_id", p.user_id);
    setMsg(error ? `Could not save: ${error.message}` : done);
    return !error;
  };
  const saveSearch = async () => {
    if (!s) return;
    if (await savePatch({ linkedinTitles: s.linkedinTitles ?? [], linkedinLocations: s.linkedinLocations ?? [], linkedinPostedWithinHours: s.linkedinPostedWithinHours, linkedinEasyApplyOnly: s.linkedinEasyApplyOnly },
      "Saved. The next daily LinkedIn search uses these.")) setDirty(false);
  };
  const [searchesDirty, setSearchesDirty] = useState(false);
  const saved = s?.easyApplySearches ?? [];
  const setSearches = (list: EasyApplySearch[]) => { setS((x) => (x ? { ...x, easyApplySearches: list } : x)); setSearchesDirty(true); };
  const editSearch = (id: string, patch: Partial<EasyApplySearch>) => setSearches(saved.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  const pace: ApplyPace = { ...DEFAULT_PACE, ...(s?.applyPace ?? {}) };
  const [paceDirty, setPaceDirty] = useState(false);
  const auto: AutoApply = { ...DEFAULT_AUTO, ...(s?.autoApply ?? {}) };
  const [autoDirty, setAutoDirty] = useState(false);
  const [runNowN, setRunNowN] = useState(3);
  const editAuto = (patch: Partial<AutoApply>) => { setS((x) => (x ? { ...x, autoApply: { ...auto, ...patch } } : x)); setAutoDirty(true); };
  const autoStatus = useData(() => apiGet<AutoStatus>("/api/helper/auto").then((data) => ({ data, error: null }), (e) => ({ data: null, error: (e as Error).message })));
  const log = useData(() => supabase().from("auto_apply_log").select("id, job_id, title, company, at, outcome, detail, answers").order("at", { ascending: false }).limit(40));
  const recent = useData(() => supabase().from("applications").select("id, job_id, title, company, applied_at, method, confirmed_at")
    .gte("applied_at", new Date(Date.now() - 864e5).toISOString()).order("applied_at", { ascending: false }).limit(50));
  // The live view refreshes itself every 30 seconds.
  useEffect(() => {
    const t = setInterval(() => { autoStatus.reload(); log.reload(); recent.reload(); }, 30000);
    return () => clearInterval(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const saveAuto = async (next: AutoApply, done: string) => {
    if (await savePatch({ autoApply: next }, done)) { setS((x) => (x ? { ...x, autoApply: next } : x)); setAutoDirty(false); autoStatus.reload(); }
  };
  const editPace = (patch: Partial<ApplyPace>) => { setS((x) => (x ? { ...x, applyPace: { ...pace, ...patch } } : x)); setPaceDirty(true); };

  const act = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    try { await fn(); await jobs.reload(); } catch (e) { setMsg((e as Error).message.slice(0, 300)); }
    setBusy(null);
  };
  const setStatus = (j: J, status: string) => act("Saving…", async () => { await supabase().from("jobs").update({ status, status_at: new Date().toISOString() }).eq("id", j.id); });
  const score = (j: J) => act(`Scoring ${j.title}…`, () => api("/api/add-job", { jobId: j.id, url: linkedinUrl(j) }));
  const tailor = (j: J) => act(`Tailoring your resume for ${j.title} at ${j.company}…`, () => api("/api/tailor", { jobId: j.id }));
  const applied = (j: J) => act("Saving…", () => api("/api/applied", { jobId: j.id }));
  const download = (j: J) => act("Building your tailored resume…", () => apiDownload(`/api/resume/tailored?jobIds=${encodeURIComponent(j.id)}`, "resume.docx"));
  const startHelper = async () => {
    try {
      const r = await apiGet<{ remaining: number; hold: string; next: { url: string; title: string; company: string } | null }>("/api/helper/next");
      if (r.hold) return setMsg(r.hold);
      if (!r.next) return setMsg("Nothing is ready to apply yet. Approve jobs in step 1 first.");
      setMsg(`${r.remaining} ready. Opening ${r.next.title} at ${r.next.company} on LinkedIn…`);
      window.open(r.next.url, "_blank");
    } catch (e) { setMsg((e as Error).message); }
  };

  const searches = s ? linkedinSearches(s, { easyApplyOnly: true, hours: s.linkedinPostedWithinHours || 24 }) : [];
  const toggleKind = (k: EasyApplyStatus) => setKinds((x) => { const n = new Set(x); if (n.has(k)) n.delete(k); else n.add(k); return n; });

  return (
    <>
      <h1>LinkedIn Easy Apply</h1>
      <p className="muted">
        One flow: set your search, collect the matching LinkedIn jobs, review and tailor each one, then apply. The apply helper fills
        LinkedIn&apos;s form; you check it and click Submit yourself.
      </p>
      {prof.error && <div className="card err">Could not load your settings: {prof.error}</div>}
      {msg && <div className="card hint small">{msg} <button className="link-inline" onClick={() => setMsg("")}>Close</button></div>}

      <LiveView st={autoStatus.data} recent={(recent.data as Recent[] | null) ?? []} log={(log.data as Log[] | null) ?? []} />

      <div className="grid2">
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Your Easy Apply search</h3>
          {!s ? <p className="muted">Loading…</p> : <>
            <label>Job titles</label>
            <ListEditor items={s.linkedinTitles?.length ? s.linkedinTitles : linkedinTitles(s)} onChange={(v) => up({ linkedinTitles: v })} placeholder="Add a title, e.g. Forward Deployed Engineer" />
            {!s.linkedinTitles?.length && <p className="small muted">Using the titles from your resume tracks. Edit the list to make it this search&apos;s own.</p>}
            <label>Places</label>
            <ListEditor items={s.linkedinLocations?.length ? s.linkedinLocations : s.locations} onChange={(v) => up({ linkedinLocations: v })} placeholder="Add a city or state" />
            <p className="small muted">Dallas-area cities become one Dallas-Fort Worth search (50 miles).{s.allowRemote ? ` Remote jobs in the ${s.remoteCountry} are included (change that in Settings).` : ""}</p>
            <label>Posted within the last</label>
            <select value={s.linkedinPostedWithinHours || 24} onChange={(e) => up({ linkedinPostedWithinHours: Number(e.target.value) })}>
              {HOURS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
            <label className="row"><input type="checkbox" checked={!!s.linkedinEasyApplyOnly} onChange={(e) => up({ linkedinEasyApplyOnly: e.target.checked })} /> The daily paid LinkedIn search returns Easy Apply jobs only</label>
            <div className="row" style={{ marginTop: 8 }}>
              <button className="primary" disabled={!dirty} onClick={saveSearch}>Save search</button>
              <span className="small muted">{titles.length} titles</span>
            </div>
          </>}
        </div>

        <div className="card">
          <h3 style={{ marginTop: 0 }}>Where the jobs come from</h3>
          <ol className="small">
            <li><b>Your own LinkedIn search (free, best).</b> Open a search below in your browser; it is already limited to Easy Apply and your time window.
              Scroll the results, then click the <Link href="/capture">Save jobs to Autopilot</Link> bookmark. Every card with the Easy Apply label is saved as Easy Apply.</li>
            <li><b>Daily LinkedIn search (paid, about $0.30 a day).</b> Runs every {s?.linkedinJobsEveryHours ?? 24} hours with the titles and places on the left
              {s?.linkedinEasyApplyOnly ? ", limited to Easy Apply." : ". Turn on Easy Apply only to get just these jobs; otherwise its jobs show as Not checked."}</li>
            <li><b>LinkedIn job alert emails (free, automatic).</b> Jobs from your alerts show as Not checked unless the email labels them Easy Apply.</li>
          </ol>
          <details>
            <summary className="small">Open a search on LinkedIn ({searches.length})</summary>
            <ul className="small" style={{ maxHeight: 220, overflow: "auto" }}>
              {searches.map((x) => <li key={x.url}><a href={x.url} target="_blank" rel="noreferrer">{x.title} · {x.place}</a></li>)}
            </ul>
          </details>
          <details>
            <summary className="small">How a job counts as Easy Apply</summary>
            <ul className="small">{EASY_APPLY_RULE.map((r) => <li key={r}>{r}</li>)}</ul>
          </details>
        </div>
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h3 style={{ margin: 0 }}>Saved searches ({saved.filter((x) => x.enabled).length} on)</h3>
          <div className="row">
            <button onClick={() => setSearches([...saved, { id: Math.random().toString(36).slice(2, 10), keywords: "", location: "Plano, TX", distance: 50, workplace: "", jobTypes: ["F"], experience: [], postedWithinHours: 168, enabled: true }])}>+ Add a search</button>
            {s && <button onClick={() => {
              const have = new Set(saved.map((x) => `${x.keywords.toLowerCase()}|${x.location.toLowerCase()}|${x.workplace}`));
              setSearches([...saved, ...searchesFromTitles(s).filter((x) => !have.has(`${x.keywords.toLowerCase()}|${x.location.toLowerCase()}|${x.workplace}`))]);
            }}>Add one per title and place</button>}
            <button className="primary" disabled={!searchesDirty} onClick={async () => { if (await savePatch({ easyApplySearches: saved }, "Saved searches saved.")) setSearchesDirty(false); }}>Save searches</button>
            <a className="btn" href="https://www.linkedin.com/jobs/?jah=run-all" target="_blank" rel="noreferrer" title="Opens LinkedIn; the helper runs every saved search that is on, saving all pages of each">Run all on LinkedIn ↗</a>
          </div>
        </div>
        <p className="small muted">Each search is one filter combination, always limited to Easy Apply. <b>Run all on LinkedIn</b> makes the helper open each search in turn and save every page of results
          (a few seconds per page). A job found by several searches is saved once, and jobs LinkedIn marks as Applied go straight to Applied. Save your changes before running.</p>
        {saved.length === 0 && <p className="muted small">No saved searches yet. Add one, or press <b>Add one per title and place</b>.</p>}
        {saved.length > 0 && (
          <div className="table-wrap"><table className="jobs">
            <thead><tr><th>On</th><th>Keywords</th><th>Place</th><th>Miles</th><th>Workplace</th><th>Posted</th><th>Type</th><th>Level</th><th></th></tr></thead>
            <tbody>{saved.map((x) => (
              <tr key={x.id} title={easyApplySearchLabel(x)}>
                <td><input type="checkbox" checked={x.enabled} onChange={(e) => editSearch(x.id, { enabled: e.target.checked })} /></td>
                <td><input value={x.keywords} placeholder="e.g. Forward Deployed Engineer" onChange={(e) => editSearch(x.id, { keywords: e.target.value })} /></td>
                <td><input value={x.location} placeholder="anywhere" onChange={(e) => editSearch(x.id, { location: e.target.value })} /></td>
                <td><select value={x.distance} onChange={(e) => editSearch(x.id, { distance: Number(e.target.value) })}>{[0, 5, 10, 25, 50, 100].map((d) => <option key={d} value={d}>{d || "–"}</option>)}</select></td>
                <td><select value={x.workplace} onChange={(e) => editSearch(x.id, { workplace: e.target.value as EasyApplySearch["workplace"] })}>
                  <option value="">Any</option><option value="1">On-site</option><option value="2">Remote</option><option value="3">Hybrid</option></select></td>
                <td><select value={x.postedWithinHours} onChange={(e) => editSearch(x.id, { postedWithinHours: Number(e.target.value) })}>
                  {[[24, "24 hours"], [72, "3 days"], [168, "Week"], [720, "Month"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></td>
                <td className="small">{[["F", "Full"], ["C", "Contract"]].map(([k, l]) => (
                  <label key={k} className="check"><input type="checkbox" checked={x.jobTypes.includes(k)} onChange={(e) => editSearch(x.id, { jobTypes: e.target.checked ? [...x.jobTypes, k] : x.jobTypes.filter((t) => t !== k) })} /> {l}</label>))}</td>
                <td className="small">{[["4", "Senior"], ["5", "Director"], ["6", "Exec"]].map(([k, l]) => (
                  <label key={k} className="check"><input type="checkbox" checked={x.experience.includes(k)} onChange={(e) => editSearch(x.id, { experience: e.target.checked ? [...x.experience, k] : x.experience.filter((t) => t !== k) })} /> {l}</label>))}</td>
                <td><div className="row" style={{ flexWrap: "nowrap" }}>
                  <a href={easyApplySearchUrl(x)} target="_blank" rel="noreferrer">Open ↗</a>
                  <button className="link-inline" onClick={() => setSearches(saved.filter((y) => y.id !== x.id))}>Remove</button></div></td>
              </tr>))}</tbody>
          </table></div>
        )}
      </div>

      <div className="card">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h3 style={{ margin: 0 }}>Auto-apply {auto.enabled ? (auto.pausedReason ? "(paused)" : "(on)") : "(off)"}</h3>
          <div className="row">
            {auto.enabled && !auto.pausedReason && <button className="danger" onClick={() => saveAuto({ ...auto, pausedReason: "Stopped by you", pausedAt: new Date().toISOString() }, "Auto-apply stopped. Nothing more will be sent.")}>Stop now</button>}
            {auto.enabled && auto.pausedReason && <button className="primary" onClick={() => saveAuto({ ...auto, pausedReason: undefined, pausedAt: undefined }, "Auto-apply resumed.")}>Resume</button>}
            {!auto.enabled && <button className="primary" onClick={() => saveAuto({ ...auto, enabled: true, pausedReason: undefined, pausedAt: undefined }, "Auto-apply is on. It runs while Chrome is open on your computer.")}>Turn on</button>}
            {auto.enabled && <button onClick={() => saveAuto({ ...auto, enabled: false, runNowLeft: 0 }, "Auto-apply is off.")}>Turn off</button>}
            {!auto.pausedReason && <span className="row">
              <select value={runNowN} onChange={(e) => setRunNowN(Number(e.target.value))}>{[1, 3, 5, 10].map((n) => <option key={n} value={n}>{n}</option>)}</select>
              <button title="Applies to this many approved jobs right away, a few minutes apart, even outside your hours. The daily range, job rules and pauses still apply."
                onClick={() => saveAuto({ ...auto, runNowLeft: runNowN, runNowUntil: new Date(Date.now() + 2 * 36e5).toISOString() }, `Applying to ${runNowN} now, a few minutes apart. Keep Chrome open; watch Right now above.`)}>Apply now</button>
              {(auto.runNowLeft ?? 0) > 0 && <button className="link-inline" onClick={() => saveAuto({ ...auto, runNowLeft: 0 }, "Apply now cancelled.")}>Cancel</button>}
            </span>}
          </div>
        </div>
        {auto.pausedReason && <p className="err small">Paused: {auto.pausedReason}{auto.pausedAt ? ` (${ago(auto.pausedAt)})` : ""}. If LinkedIn showed a warning, check your account before resuming.</p>}
        {autoStatus.data && auto.enabled && <p className="small">Today: <b>{autoStatus.data.doneToday} of {autoStatus.data.target}</b> sent · {autoStatus.data.queued} jobs waiting{autoStatus.data.reason ? ` · ${autoStatus.data.reason}` : ""}</p>}
        <div className="row small">
          <span>Between</span><input type="number" style={{ width: 60 }} value={auto.dailyMin} onChange={(e) => editAuto({ dailyMin: Number(e.target.value) })} />
          <span>and</span><input type="number" style={{ width: 60 }} value={auto.dailyMax} onChange={(e) => editAuto({ dailyMax: Number(e.target.value) })} />
          <span>a day, from</span><select value={auto.startHour} onChange={(e) => editAuto({ startHour: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</select>
          <span>to</span><select value={auto.endHour} onChange={(e) => editAuto({ endHour: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</select>
          <span>· Jobs: approved ones, plus unapproved ones scoring at least</span>
          <input type="number" style={{ width: 60 }} value={auto.minScore} onChange={(e) => editAuto({ minScore: Number(e.target.value) })} /><span>(0 = approved only)</span><span className="muted">The daily cap under Hourly pace doesn&apos;t limit auto-apply; this range does.</span>
          <button className="primary" disabled={!autoDirty || auto.startHour === auto.endHour} onClick={() => saveAuto(auto, "Auto-apply settings saved.")}>Save</button>
        </div>
        {auto.startHour === auto.endHour && <p className="err small">Start and end are the same hour, so there are no hours to apply in. Pick an end hour after the start (for example 8 AM to 10 PM).</p>}
        {auto.minScore === 0 && autoStatus.data && autoStatus.data.queued === 0 && <p className="small err">No jobs are waiting: auto-apply only takes jobs you approved, and none are approved yet. Approve jobs below, or set a minimum score (for example 70) so well-scored jobs qualify on their own.</p>}
        <ul className="small muted">
          <li>Runs in your own Chrome through the apply helper (version 1.5), only while Chrome is open. It never uses your password and nothing runs on a server.</li>
          <li>Each day gets its own number between your limits. The gaps between applications are random, spread over the hours left in the day.</li>
          <li>It fills each form from your saved answers and resume. If a required question can&apos;t be answered from those, it stops and leaves the job for you (listed below as Needs you).</li>
          <li>It never tries the same job twice, skips jobs that apply on the company&apos;s site, and pauses itself if LinkedIn shows a security check, a warning or a limit.</li>
          <li>LinkedIn&apos;s rules don&apos;t allow automated applying, so this can still get your account limited. Spacing lowers the volume; it doesn&apos;t make it undetectable.</li>
        </ul>
        {(log.data as Log[] | null)?.length ? (
          <details>
            <summary className="small">Log: last {(log.data as Log[]).length} attempts</summary>
            <table className="jobs small"><tbody>{(log.data as Log[]).map((l) => (
              <tr key={l.id}>
                <td className="muted">{ago(l.at)}</td>
                <td><span className={`pill ${l.outcome === "submitted" ? "grade-A" : l.outcome === "needs_you" ? "grade-C" : l.outcome === "paused" || l.outcome === "error" ? "grade-F" : ""}`}>{OUTCOME[l.outcome] ?? l.outcome}</span></td>
                <td><a href={`https://www.linkedin.com/jobs/view/${l.job_id.split(":")[1]}/`} target="_blank" rel="noreferrer">{l.title ?? l.job_id}</a> <span className="muted">{l.company}</span>
                  {l.detail && <div className="muted">{l.detail}</div>}
                  {l.answers?.length ? <details><summary>What was sent ({l.answers.length} answers)</summary>{l.answers.map((a) => <div key={a.question}><b>{a.question}</b>: {a.answer}</div>)}</details> : null}
                </td>
              </tr>))}</tbody></table>
          </details>
        ) : null}
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Hourly pace</h3>
        <label className="row"><input type="checkbox" checked={pace.enabled} onChange={(e) => editPace({ enabled: e.target.checked })} /> Pace my applications</label>
        <div className="row small">
          <span>Between</span><input type="number" style={{ width: 60 }} value={pace.minPerHour} onChange={(e) => editPace({ minPerHour: Number(e.target.value) })} />
          <span>and</span><input type="number" style={{ width: 60 }} value={pace.maxPerHour} onChange={(e) => editPace({ maxPerHour: Number(e.target.value) })} />
          <span>an hour, from</span><select value={pace.startHour} onChange={(e) => editPace({ startHour: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</select>
          <span>to</span><select value={pace.endHour} onChange={(e) => editPace({ endHour: Number(e.target.value) })}>{Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</select>
          <span>(your time zone in Settings). Daily cap:</span>
          <input type="number" style={{ width: 70 }} value={s?.dailyApplyCap ?? 25} onChange={(e) => { setS((x) => (x ? { ...x, dailyApplyCap: Number(e.target.value) } : x)); setPaceDirty(true); }} />
          <button className="primary" disabled={!paceDirty} onClick={async () => { if (await savePatch({ applyPace: pace, dailyApplyCap: s?.dailyApplyCap ?? 25 }, "Pace saved.")) setPaceDirty(false); }}>Save pace</button>
        </div>
        <p className="small muted">Each hour gets its own number between your two limits. When a batch opens, the helper shows a Chrome notification; click it and the best ready job opens on LinkedIn.
          The helper fills each form and you click Submit. Once the hour&apos;s number is reached, <b>Next approved job</b> waits for the next hour.</p>
      </div>

      <div className="tabs">
        {STEPS.map(([k, label]) => (
          <button key={k} className={step === k ? "tab active" : "tab"} onClick={() => setStep(k)}>{label} <span className="count">{counts[k] ?? 0}</span></button>
        ))}
      </div>
      <div className="toolbar">
        {(["confirmed", "likely", "unknown", "external"] as EasyApplyStatus[]).map((k) => (
          <label key={k} className="check"><input type="checkbox" checked={kinds.has(k)} onChange={() => toggleKind(k)} /> {STATUS_LABEL[k]} ({kindCounts[k] ?? 0})</label>
        ))}
        <select value={minScore} onChange={(e) => setMinScore(Number(e.target.value))}>
          <option value={0}>Any score</option><option value={85}>85 and up</option><option value={70}>70 and up</option><option value={55}>55 and up</option>
        </select>
        <label className="check"><input type="checkbox" checked={matchSearch} onChange={(e) => setMatchSearch(e.target.checked)} /> Only my titles and places</label>
      </div>

      {step === "review" && <p className="small muted">Score any job still waiting, then either tailor your resume for it or approve it with your resume as is. Approved jobs move to Ready to apply.</p>}
      {step === "ready" && (
        <div className="card hint">
          <p style={{ marginTop: 0 }}>Press Start: your best ready job opens on LinkedIn. Click <b>Easy Apply</b>; the <Link href="/helper">apply helper</Link> fills each page
            (with your tailored resume when there is one). Check the yellow fields, click Next, and click <b>Submit application</b> yourself. The helper marks it applied and its
            <b> Next approved job</b> button opens the next one. If a job turns out to apply on the company&apos;s site, the helper tells you and relabels it here.</p>
          <button className="primary" onClick={startHelper}>Start applying</button>
        </div>
      )}
      {busy && <div className="card">{busy}</div>}
      {jobs.error && <div className="card err">Could not load jobs: {jobs.error}</div>}

      <div className="table-wrap">
        <table className="jobs">
          <thead><tr><th>Match</th><th>Role</th><th>Where</th><th>Posted</th><th>Easy Apply</th><th></th></tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={6} className="muted">{jobs.data ? "No jobs here with these filters." : "Loading…"}</td></tr>}
            {rows.map((j) => {
              const k = kindOf(j);
              return (
                <Fragment key={j.id}>
                  <tr className={`job-row${open === j.id ? " open" : ""}`} onClick={() => setOpen(open === j.id ? null : j.id)}>
                    <td>{j.status === "pending" ? <span className="small badge-wait">Not scored</span> : <span className={`pill ${scoreClass(j.score)}`}>{j.score ?? ""}</span>}</td>
                    <td><strong>{j.title}</strong><div className="small muted">{j.company}{j.tailored?.resume_edits?.length ? " · resume tailored" : ""}</div></td>
                    <td className="small">{[j.remote ? "Remote" : "", j.location ?? ""].filter(Boolean).join(" · ")}</td>
                    <td className="small muted">{ago(j.posted_at ?? j.first_seen_at)}</td>
                    <td><span className={`pill ${BADGE[k]}`} title={evidenceText(j)}>{STATUS_LABEL[k]}</span></td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div className="row" style={{ flexWrap: "nowrap" }}>
                        {j.status === "pending" && <button disabled={!!busy} onClick={() => score(j)}>Score</button>}
                        {j.status === "new" && <><button className="primary" disabled={!!busy} onClick={() => tailor(j)}>Tailor and approve</button><button disabled={!!busy} onClick={() => setStatus(j, "approved")}>Approve as is</button></>}
                        {j.status === "approved" && <a className="btn primary" href={linkedinUrl(j)} target="_blank" rel="noreferrer">Apply on LinkedIn ↗</a>}
                        {(step === "review" || step === "ready") && <button className="link-inline" onClick={() => setStatus(j, "skipped")}>Skip</button>}
                        {step === "passed" && <button onClick={() => setStatus(j, "new")}>Back to review</button>}
                      </div>
                    </td>
                  </tr>
                  {open === j.id && (
                    <tr className="detail"><td colSpan={6}>
                      <div className="detail-grid">
                        <div className="small">
                          {j.summary && <p style={{ marginTop: 0 }}>{j.summary}</p>}
                          <div><span className="ok">Matches:</span> {j.matched_skills?.join(", ") || "none listed"}</div>
                          <div><span className="muted">Gaps:</span> {j.missing_skills?.join(", ") || "none"}</div>
                          {j.work_auth_flag && <div className="err">Check work authorization or sponsorship terms before applying.</div>}
                          <p><b>Easy Apply:</b> {STATUS_LABEL[k]}. {evidenceText(j)}</p>
                          <div className="row">
                            <a className="button" href={linkedinUrl(j)} target="_blank" rel="noreferrer">Open on LinkedIn ↗</a>
                            {j.status === "approved" && <button disabled={!!busy} onClick={() => tailor(j)}>{j.tailored ? "Re-tailor" : "Tailor resume"}</button>}
                            {j.status !== "applied" && <button onClick={() => applied(j)}>I applied</button>}
                            {!titleMatches(j.title, titles) && <span className="muted">Title isn&apos;t one of your search titles.</span>}
                          </div>
                        </div>
                        <div>
                          {j.tailored?.resume_edits?.length ? (
                            <div className="card">
                              <div className="row" style={{ justifyContent: "space-between" }}>
                                <strong>{j.tailored.resume_edits.length} lines changed in your resume</strong>
                                <button disabled={!!busy} onClick={() => download(j)}>Download (.docx)</button>
                              </div>
                              {j.tailored.resume_edits.map((e) => <div key={e.original} className="edit small"><div className="was">{e.original}</div><div className="now">{e.revised}</div></div>)}
                              <p className="small muted">The helper attaches this version when the form asks for a resume.</p>
                            </div>
                          ) : <div className="card muted small">No tailored resume. The form will use the resume saved on your LinkedIn profile. Press Tailor to make one for this job.</div>}
                        </div>
                      </div>
                    </td></tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
