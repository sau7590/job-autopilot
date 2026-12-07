"use client";
import Link from "next/link";
import { Fragment, useEffect, useMemo, useState } from "react";
import { api, apiDownload, apiGet, selectAll, supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { ago } from "@/ui/Shell";
import { ListEditor } from "@/ui/ListEditor";
import { DEFAULT_SETTINGS } from "@/config/defaults";
import { EASY_APPLY_RULE, STATUS_LABEL, easyApplyStatus, evidenceText, type EasyApplyStatus } from "@/lib/easyApply";
import { linkedinSearches, linkedinTitles, placeMatches, titleMatches } from "@/lib/linkedinSearch";
import type { SearchSettings } from "@/lib/types";
import type { Tailored } from "@/agents/tailor";

type J = {
  id: string; title: string; company: string; location: string | null; remote: boolean | null; url: string; source: string;
  easy_apply: boolean | null; easy_apply_source?: string | null; posted_at: string | null; first_seen_at: string; score: number | null; grade: string | null;
  track: string | null; summary: string | null; matched_skills: string[] | null; missing_skills: string[] | null; work_auth_flag: boolean | null;
  status: string; status_at: string | null; tailored: Tailored | null;
};
const COLS = "id,title,company,location,remote,url,source,easy_apply,posted_at,first_seen_at,score,grade,track,summary,matched_skills,missing_skills,work_auth_flag,status,status_at,tailored";
const STEPS = [
  ["review", "1. Review", ["new", "pending"]],
  ["ready", "2. Ready to apply", ["approved"]],
  ["applied", "3. Applied", ["applied"]],
  ["passed", "Passed on", ["skipped", "snoozed", "archived"]],
] as const;
const HOURS = [[6, "6 hours"], [12, "12 hours"], [24, "24 hours"], [48, "2 days"], [72, "3 days"], [168, "week"]] as const;
const BADGE: Record<EasyApplyStatus, string> = { confirmed: "grade-A", likely: "grade-B", unknown: "grade-C", external: "grade-F", not_linkedin: "" };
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
  const [minGrade, setMinGrade] = useState("C");
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState("");

  const all = (jobs.data as J[] | null) ?? [];
  const titles = s ? linkedinTitles(s) : [];
  const inSearch = (j: J) => !s || (titleMatches(j.title, titles) && placeMatches(j, s));
  const kindOf = (j: J) => easyApplyStatus(j);
  const visible = useMemo(() => all.filter((j) =>
    kinds.has(kindOf(j)) && (!matchSearch || inSearch(j)) && (j.status === "pending" || minGrade === "F" || (j.grade ?? "F") <= minGrade)),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [all, kinds, matchSearch, minGrade, s]);
  const statuses = STEPS.find((x) => x[0] === step)![2] as readonly string[];
  const rows = visible.filter((j) => statuses.includes(j.status));
  const counts = Object.fromEntries(STEPS.map(([k, , st]) => [k, visible.filter((j) => (st as readonly string[]).includes(j.status)).length]));
  const kindCounts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const j of all) if (!matchSearch || inSearch(j)) c[kindOf(j)] = (c[kindOf(j)] ?? 0) + 1;
    return c;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, matchSearch, s]);

  const saveSearch = async () => {
    const p = prof.data as { user_id: string; settings?: Partial<SearchSettings> } | null;
    if (!p || !s) return;
    const patch = { linkedinTitles: s.linkedinTitles ?? [], linkedinLocations: s.linkedinLocations ?? [], linkedinPostedWithinHours: s.linkedinPostedWithinHours, linkedinEasyApplyOnly: s.linkedinEasyApplyOnly };
    // Re-read so a save here never undoes changes made in Settings meanwhile.
    const { data } = await supabase().from("profiles").select("settings").eq("user_id", p.user_id).single();
    const { error } = await supabase().from("profiles").update({ settings: { ...(data?.settings ?? {}), ...patch } }).eq("user_id", p.user_id);
    setMsg(error ? `Could not save: ${error.message}` : "Saved. The next daily LinkedIn search uses these.");
    if (!error) setDirty(false);
  };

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
      const r = await apiGet<{ remaining: number; next: { url: string; title: string; company: string } | null }>("/api/helper/next");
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

      <div className="tabs">
        {STEPS.map(([k, label]) => (
          <button key={k} className={step === k ? "tab active" : "tab"} onClick={() => setStep(k)}>{label} <span className="count">{counts[k] ?? 0}</span></button>
        ))}
      </div>
      <div className="toolbar">
        {(["confirmed", "likely", "unknown", "external"] as EasyApplyStatus[]).map((k) => (
          <label key={k} className="check"><input type="checkbox" checked={kinds.has(k)} onChange={() => toggleKind(k)} /> {STATUS_LABEL[k]} ({kindCounts[k] ?? 0})</label>
        ))}
        <select value={minGrade} onChange={(e) => setMinGrade(e.target.value)}>
          <option value="F">Any grade</option><option value="A">A only</option><option value="B">B and up</option><option value="C">C and up</option>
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
                    <td>{j.status === "pending" ? <span className="small badge-wait">Not scored</span> : <span className={`pill grade-${j.grade ?? "F"}`}>{j.grade ?? "?"} {j.score ?? ""}</span>}</td>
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
