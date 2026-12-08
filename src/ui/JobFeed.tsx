"use client";
import { Fragment, useEffect, useMemo, useState } from "react";
import { api, apiDownload, saveBlob, selectAll, supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { ago } from "@/ui/Shell";
import type { Tailored } from "@/agents/tailor";
import { STATUS_LABEL as EASY_LABEL, easyApplyStatus } from "@/lib/easyApply";
import { ruleLabel, scoreClass, sourceLabel, TRACK_LABEL } from "@/lib/labels";
import type { DiscoveryRule } from "@/lib/types";
import { ReferralBox } from "@/ui/Referral";

type J = {
  id: string; title: string; company: string; location: string | null; remote: boolean | null; url: string; apply_url: string | null; source: string;
  easy_apply: boolean | null; posted_at: string | null; first_seen_at: string; salary_min: number | null; salary_max: number | null; score: number | null;
  fde_score: number | null; manager_score: number | null; track: string | null; reasons: string[] | null; matched_skills: string[] | null; missing_skills: string[] | null;
  work_auth_flag: boolean | null; summary: string | null; referral_names: string[] | null; status: string; status_at: string | null;
  feedback: string | null; tailored: Tailored | null; filter_reason?: string | null; easy_apply_source?: string | null; rule_id?: string | null;
};
/** "Easy Apply" only with evidence behind it (see src/lib/easyApply.ts). */
const easyLabel = (j: J) => { const k = easyApplyStatus(j); return k === "confirmed" || k === "likely" ? ` · ${EASY_LABEL[k]}` : ""; };
type SortKey = "score" | "title" | "company" | "location" | "posted" | "found" | "source" | "status";

const COLS = "rule_id,id,title,company,location,remote,url,apply_url,source,easy_apply,posted_at,first_seen_at,salary_min,salary_max,score,fde_score,manager_score,track,reasons,matched_skills,missing_skills,work_auth_flag,summary,referral_names,status,status_at,feedback,tailored";
/** Status pills replace the old tabs; several can be on at once. Snoozed and skipped jobs count as Done. */
const STATUS_PILLS = [
  ["review", "To review", ["new"]], ["shortlist", "Shortlisted", ["approved"]], ["applied", "Applied", ["applied"]],
  ["done", "Done", ["done", "skipped", "snoozed"]], ["waiting", "Not scored yet", ["pending"]], ["low", "Low score", ["archived"]], ["filtered", "Filtered out", ["filtered"]],
] as const;
const STATUS_LABEL: Record<string, string> = {
  new: "To review", approved: "Shortlisted", applied: "Applied", done: "Done", skipped: "Done", snoozed: "Done", pending: "Not scored yet", archived: "Low score", filtered: "Filtered out",
};
const SOURCE_LABEL: Record<string, string> = {
  greenhouse: "Greenhouse", lever: "Lever", ashby: "Ashby", workday: "Workday", smartrecruiters: "SmartRecruiters", career_pages: "Career site",
  linkedin_jobs: "LinkedIn", linkedin_posts: "LinkedIn post", indeed: "Indeed", manual: "Added by you",
};

const money = (n: number | null) => (n ? `$${Math.round(n / 1000)}k` : "");
const pay = (j: J) => (j.salary_min || j.salary_max ? `${money(j.salary_min)}${j.salary_max ? `–${money(j.salary_max)}` : ""}` : "");
const where = (j: J) => [j.remote ? "Remote" : "", j.location ?? ""].filter(Boolean).join(" · ") || "Not stated";

export function JobFeed({ rules = [] }: { rules?: DiscoveryRule[] }) {
  const { data, error, reload: reloadMain } = useData(async () => {
    const run = (cols: string) => selectAll<J>((a, b) =>
      supabase().from("jobs").select(cols).neq("status", "filtered").order("score", { ascending: false, nullsFirst: false }).order("id").range(a, b), 10000);
    const r = await run(COLS + ",filter_reason,easy_apply_source");
    if (!r.error) return r;
    const r2 = await run(COLS + ",filter_reason"); // before migration 006 there is no easy_apply_source column
    return r2.error ? run(COLS) : r2; // before migration 004 there is no filter_reason column
  });
  const filteredQ = useData(async () => {
    const r = await selectAll<J>((a, b) =>
      supabase().from("jobs").select(COLS + ",filter_reason").eq("status", "filtered").order("first_seen_at", { ascending: false }).order("id").range(a, b), 20000);
    return r.error ? { data: [] as J[], error: null } : r;
  });
  const reload = async () => { await Promise.all([reloadMain(), filteredQ.reload()]); };
  const [company, setCompany] = useState("");
  const all = useMemo(() => {
    const list = [...((data as J[] | null) ?? []), ...((filteredQ.data as J[] | null) ?? [])];
    const c = company.toLowerCase();
    return c ? list.filter((j) => j.company.toLowerCase() === c) : list;
  }, [data, filteredQ.data, company]);
  const [statuses, setStatuses] = useState<string[]>(["review", "shortlist"]);
  // No status picked means every status except Filtered out (an empty list would hide everything, which reads as broken).
  const statusSet = useMemo(() => new Set(STATUS_PILLS.filter(([k]) => (statuses.length ? statuses.includes(k) : k !== "filtered")).flatMap(([, , st]) => st as readonly string[])), [statuses]);
  const tab = statuses.length === 1 ? (STATUS_PILLS.find(([k]) => k === statuses[0])?.[2][0] ?? "new") : "mixed";
  const [refOnly, setRefOnly] = useState(false);
  const [rule, setRule] = useState("");
  const [q, setQ] = useState("");
  const [minScore, setMinScore] = useState(0);
  const [track, setTrack] = useState("");
  const [source, setSource] = useState("");
  const [remoteOnly, setRemoteOnly] = useState(false);
  const [easyOnly, setEasyOnly] = useState(false);
  const [days, setDays] = useState(0);
  const ruleName = (id: string | null | undefined) => {
    const r = id?.startsWith("rule:") ? rules.find((x) => `rule:${x.id}` === id) : undefined;
    return r ? `Rule #${r.n}: ${r.keywords}` : ruleLabel(id ?? null);
  };
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: "score", dir: -1 });
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; undo?: () => Promise<void> } | null>(null);
  const [limit, setLimit] = useState(150);
  const [adding, setAdding] = useState(false);

  // Links from Home use /jobs?tab=approved or /jobs#<job id>.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const t = params.get("tab");
    const pill = STATUS_PILLS.find(([k, , st]) => k === t || (st as readonly string[]).includes(t ?? ""));
    if (t === "all") setStatuses(STATUS_PILLS.map(([k]) => k));
    else if (pill) setStatuses([pill[0]]);
    if (params.get("company")) setCompany(params.get("company")!);
    if (params.get("rule")) setRule(params.get("rule")!);
  }, []);
  useEffect(() => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (!id || !all.length) return;
    const j = all.find((x) => x.id === id);
    if (j) { const pill = STATUS_PILLS.find(([, , st]) => (st as readonly string[]).includes(j.status)); if (pill) setStatuses((s) => (s.includes(pill[0]) ? s : [...s, pill[0]])); setOpen(id); setTimeout(() => document.getElementById(`job-${id}`)?.scrollIntoView({ block: "center" }), 50); }
  }, [all]);

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const j of all) for (const [k, , st] of STATUS_PILLS) if ((st as readonly string[]).includes(j.status)) c[k] = (c[k] ?? 0) + 1;
    return c;
  }, [all]);

  // Every filter in one place, so each chip can show how many jobs it would leave (and an empty list can say which chip to drop).
  const filters = { refOnly, rule, q, minScore, track, source, remoteOnly, easyOnly, days };
  type Filters = typeof filters;
  const matches = (j: J, f: Filters) => {
    const needle = f.q.trim().toLowerCase();
    return statusSet.has(j.status) && (!f.refOnly || !!j.referral_names?.length) && (!f.rule || (j.rule_id ?? "") === f.rule) &&
      (!needle || `${j.title} ${j.company} ${j.location ?? ""} ${j.summary ?? ""} ${(j.matched_skills ?? []).join(" ")}`.toLowerCase().includes(needle)) &&
      (!f.minScore || (j.score ?? 0) >= f.minScore) &&
      (!f.track || j.track === f.track || (f.track === "fde" && j.track === "genai_architect")) && (!f.source || j.source === f.source) &&
      (!f.remoteOnly || j.remote) && (!f.easyOnly || ["confirmed", "likely"].includes(easyApplyStatus(j))) &&
      (!f.days || new Date(j.posted_at ?? j.first_seen_at).getTime() >= Date.now() - f.days * 864e5);
  };
  const countWith = (patch: Partial<Filters>) => all.filter((j) => matches(j, { ...filters, ...patch })).length;
  const clearShow = () => { setRefOnly(false); setRule(""); setQ(""); setMinScore(0); setTrack(""); setSource(""); setRemoteOnly(false); setEasyOnly(false); setDays(0); };
  // Active "Show" filters, each with what dropping it alone would give.
  const active: [string, Partial<Filters>][] = [
    ...(track ? [[track === "fde" ? "FDE" : "AI Manager", { track: "" }]] as [string, Partial<Filters>][] : []),
    ...(refOnly ? [["Referral available", { refOnly: false }]] as [string, Partial<Filters>][] : []),
    ...(remoteOnly ? [["Remote", { remoteOnly: false }]] as [string, Partial<Filters>][] : []),
    ...(easyOnly ? [["Easy Apply", { easyOnly: false }]] as [string, Partial<Filters>][] : []),
    ...(days ? [[days === 1 ? "Posted 24h" : `${days} days`, { days: 0 }]] as [string, Partial<Filters>][] : []),
    ...(minScore ? [[`Score ${minScore}+`, { minScore: 0 }]] as [string, Partial<Filters>][] : []),
    ...(source ? [["source", { source: "" }]] as [string, Partial<Filters>][] : []),
    ...(rule ? [["rule", { rule: "" }]] as [string, Partial<Filters>][] : []),
    ...(q.trim() ? [["search", { q: "" }]] as [string, Partial<Filters>][] : []),
  ];

  const rows = useMemo(() => {
    const list = all.filter((j) => matches(j, filters));
    const val = (j: J): string | number => {
      switch (sort.key) {
        case "score": return j.score ?? -1;
        case "posted": return new Date(j.posted_at ?? j.first_seen_at).getTime();
        case "found": return new Date(j.first_seen_at).getTime();
        case "location": return where(j).toLowerCase();
        default: return String(j[sort.key] ?? "").toLowerCase();
      }
    };
    return [...list].sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * sort.dir);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, statusSet, refOnly, rule, q, minScore, track, source, remoteOnly, easyOnly, days, sort]);

  const shown = rows.slice(0, limit);
  const pickedJobs = all.filter((j) => picked.has(j.id));

  const flash = (text: string, undo?: () => Promise<void>) => { setToast({ text, undo }); setTimeout(() => setToast((t) => (t?.text === text ? null : t)), 9000); };

  /** Moves jobs to a status, and offers Undo that puts each one back where it was. */
  const move = async (jobs: J[], status: string, extra: Record<string, unknown> = {}) => {
    const before = jobs.map((j) => ({ id: j.id, status: j.status, status_at: j.status_at }));
    const now = new Date().toISOString();
    for (const j of jobs) {
      if (j.status === "applied" && status !== "applied") await removeApplication(j.id);
      await supabase().from("jobs").update({ status, status_at: now, ...extra }).eq("id", j.id);
    }
    await reload();
    setPicked(new Set());
    flash(`${jobs.length === 1 ? `“${jobs[0].title}”` : `${jobs.length} jobs`} moved to ${STATUS_LABEL[status] ?? status}.`, async () => {
      for (const b of before) {
        if (status === "applied") await removeApplication(b.id);
        await supabase().from("jobs").update({ status: b.status, status_at: b.status_at }).eq("id", b.id);
      }
      await reload();
      flash("Undone.");
    });
  };
  /** Takes back an "I applied" that has no confirmation email behind it. */
  const removeApplication = async (jobId: string) => {
    await supabase().from("applications").delete().eq("job_id", jobId).is("confirmed_at", null);
  };

  const approve = async (jobs: J[]) => {
    for (const [i, j] of jobs.entries()) {
      setBusy(`Tailoring ${i + 1} of ${jobs.length}: ${j.title} at ${j.company}…`);
      try { await api("/api/tailor", { jobId: j.id }); } catch (e) { flash(`Tailoring failed for ${j.company}: ${(e as Error).message.slice(0, 160)}`); }
    }
    setBusy(null);
    setPicked(new Set());
    await reload();
    if (jobs.length) flash(`${jobs.length} approved and tailored. Their resumes are ready to download.`, async () => { await move(jobs, "new"); });
  };
  const markApplied = async (j: J) => {
    await api("/api/applied", { jobId: j.id });
    await reload();
    flash(`Marked “${j.title}” as applied. It shows as confirmed once the confirmation email arrives.`, async () => {
      await removeApplication(j.id);
      await supabase().from("jobs").update({ status: j.status, status_at: j.status_at }).eq("id", j.id);
      await reload();
      flash("Undone.");
    });
  };
  const download = async (jobs: J[]) => {
    setBusy("Building tailored resumes…");
    try {
      await apiDownload(`/api/resume/tailored?jobIds=${jobs.map((j) => encodeURIComponent(j.id)).join(",")}`, jobs.length === 1 ? "resume.docx" : "tailored-resumes.zip");
    } catch (e) { flash((e as Error).message.slice(0, 300)); }
    setBusy(null);
  };

  const sortBy = (key: SortKey) => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : key === "score" || key === "posted" || key === "found" ? -1 : 1 }));
  const Th = ({ k, children }: { k: SortKey; children: string }) => (
    <th className="sortable" onClick={() => sortBy(k)}>{children}{sort.key === k ? (sort.dir === -1 ? " ↓" : " ↑") : ""}</th>
  );
  const togglePick = (id: string) => setPicked((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allPicked = shown.length > 0 && shown.every((j) => picked.has(j.id));

  return (
    <>
      <div className="row" style={{ justifyContent: "space-between", marginTop: 18 }}>
        <h2 style={{ margin: 0 }}>Jobs <span className="muted small">{rows.length} shown</span></h2>
        <div className="row">
          <button onClick={() => setAdding((a) => !a)}>+ Add a job by link</button>
          <button onClick={() => exportCsv(rows)}>Export {rows.length} to CSV</button>
        </div>
      </div>
      {adding && <AddJob onDone={async (msg) => { setAdding(false); setStatuses(["review"]); await reload(); flash(msg); }} />}
      {error && <div className="card err">Could not load jobs: {error}</div>}
      {company && <div className="row" style={{ marginTop: 8 }}><span className="pill">Company: {company}</span><button className="link-inline" onClick={() => { setCompany(""); history.replaceState(null, "", "/"); }}>Show all companies</button></div>}

      <div className="pills">
        <span className="label">Status</span>
        {STATUS_PILLS.map(([k, label]) => (
          <button key={k} className={`fpill${statuses.includes(k) ? " on" : ""}`} aria-pressed={statuses.includes(k)}
            onClick={() => { setStatuses((s) => (s.includes(k) ? s.filter((x) => x !== k) : [...s, k])); setPicked(new Set()); setLimit(150); }}>
            {label}<span className="count">{counts[k] ?? 0}</span>
          </button>
        ))}
        {!statuses.length && <span className="small muted">None picked: showing every status except Filtered out.</span>}
      </div>
      <div className="pills">
        <span className="label">Show</span>
        {([
          ["FDE", track === "fde", () => setTrack(track === "fde" ? "" : "fde"), { track: "fde" }],
          ["AI Manager", track === "ai_manager", () => setTrack(track === "ai_manager" ? "" : "ai_manager"), { track: "ai_manager" }],
          ["Referral available", refOnly, () => setRefOnly(!refOnly), { refOnly: true }],
          ["Remote", remoteOnly, () => setRemoteOnly(!remoteOnly), { remoteOnly: true }],
          ["Easy Apply", easyOnly, () => setEasyOnly(!easyOnly), { easyOnly: true }],
          ...([[1, "Posted 24h"], [3, "3 days"], [7, "7 days"]] as const).map(([d, l]) => [l, days === d, () => setDays(days === d ? 0 : d), { days: d }] as const),
          ...([[70, "Score 70+"], [85, "Score 85+"]] as const).map(([n, l]) => [l, minScore === n, () => setMinScore(minScore === n ? 0 : n), { minScore: n }] as const),
        ] as [string, boolean, () => void, Partial<Filters>][]).map(([label, on, toggle, patch]) => {
          const n = on ? rows.length : countWith(patch);
          return (
            <button key={label} className={`fpill${on ? " on" : ""}`} aria-pressed={on} onClick={toggle} title={`${n} jobs with this filter added to the others`}>
              {label}<span className="count">{n}</span>
            </button>
          );
        })}
        {active.length > 0 && <button className="link-inline small" onClick={clearShow}>Clear filters</button>}
      </div>
      <div className="toolbar">
        <input placeholder="Search title, company, skill or place" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 2, minWidth: 200 }} />
        <select value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">Any source</option>{Object.entries(SOURCE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <select value={rule} onChange={(e) => setRule(e.target.value)}>
          <option value="">Any rule or channel</option>
          {[...new Set(all.map((j) => j.rule_id ?? "").filter(Boolean))].sort().map((r) => <option key={r} value={r}>{ruleName(r)}</option>)}
        </select>
      </div>

      {picked.size > 0 && (
        <div className="bulkbar">
          <strong>{picked.size} selected</strong>
          <button className="primary" onClick={() => move(pickedJobs, "done")}>Mark done</button>
          {tab !== "approved" && <button onClick={() => approve(pickedJobs)}>Shortlist and tailor</button>}
          <button onClick={() => download(pickedJobs)}>Download tailored resumes</button>
          <button onClick={() => exportCsv(pickedJobs)}>Export to CSV</button>
          {tab !== "new" && <button onClick={() => move(pickedJobs, "new")}>Back to review</button>}
          <button onClick={() => move(pickedJobs, "done", { feedback: "bad" })}>Not a fit 👎</button>
          <button className="link-inline" onClick={() => setPicked(new Set())}>Clear</button>
        </div>
      )}
      {busy && <div className="card">{busy}</div>}

      <div className="table-wrap">
        <table className="jobs">
          <thead>
            <tr>
              <th style={{ width: 28 }}><input type="checkbox" checked={allPicked} onChange={() => setPicked(allPicked ? new Set() : new Set(shown.map((j) => j.id)))} /></th>
              <Th k="score">Score</Th><Th k="title">Role</Th><Th k="company">Company</Th><Th k="location">Where</Th>
              <Th k="source">Found by</Th><Th k="posted">Posted</Th><Th k="found">Discovered</Th>{statuses.length > 1 && <Th k="status">Status</Th>}<th></th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={10} className="muted">{!all.length ? "No jobs yet. They appear after the next scan." : (
              <>No jobs match all of these filters together (they combine: each one narrows the list).
                {active.length > 0 && <> {active.map(([label, patch]) => `Without ${label}: ${countWith(patch)}`).join(" · ")}. <button className="link-inline" onClick={clearShow}>Clear filters</button></>}
              </>)}</td></tr>}
            {shown.map((j) => (
              <Fragment key={j.id}>
                <tr id={`job-${j.id}`} className={`job-row${open === j.id ? " open" : ""}${["done", "skipped", "snoozed"].includes(j.status) ? " done-row" : ""}`} onClick={() => setOpen(open === j.id ? null : j.id)}>
                  <td onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={picked.has(j.id)} onChange={() => togglePick(j.id)} /></td>
                  <td><span className={`pill ${scoreClass(j.score)}`}>{j.score ?? "–"}</span><div className="small muted">{TRACK_LABEL[j.track ?? ""] ?? ""}</div></td>
                  <td>
                    <strong>{j.title}</strong>
                    <div className="small muted">
                      {[pay(j), j.tailored ? "tailored" : ""].filter(Boolean).join(" · ")}{easyLabel(j)}
                    </div>
                    {j.matched_skills?.length ? <div className="small"><span className="ok">✓</span> {j.matched_skills.slice(0, 3).join(", ")}</div> : null}
                    {j.missing_skills?.length ? <div className="small"><span className="muted">✗</span> {j.missing_skills.slice(0, 2).join(", ")}</div> : null}
                    {j.status === "filtered" && <div className="small err">Filtered out: {j.filter_reason}</div>}
                    {j.status === "pending" && <div className="small badge-wait">Not scored yet</div>}
                  </td>
                  <td>{j.company}{j.referral_names?.length ? <div className="small"><span className="pill grade-A">Referral · {j.referral_names.length}</span></div> : null}</td>
                  <td className="small">{where(j)}</td>
                  <td className="small">{SOURCE_LABEL[j.source] ?? j.source}<div className="muted">{ruleName(j.rule_id)}</div></td>
                  <td className="small" title={j.posted_at ?? ""}>{j.posted_at ? <>{ago(j.posted_at)}<div className="muted">{new Date(j.posted_at).toLocaleDateString()}</div></> : <span className="muted">not stated</span>}</td>
                  <td className="small" title={j.first_seen_at}>{ago(j.first_seen_at)}<div className="muted">{new Date(j.first_seen_at).toLocaleDateString()}</div></td>
                  {statuses.length > 1 && <td><span className="pill">{STATUS_LABEL[j.status] ?? j.status}</span></td>}
                  <td onClick={(e) => e.stopPropagation()} style={{ whiteSpace: "nowrap" }}>
                    {["done", "skipped", "snoozed"].includes(j.status)
                      ? <button className="link-inline" title="Back to review" onClick={() => move([j], "new")}>Undo</button>
                      : <button title="Mark done: you've dealt with this job and won't see it again" onClick={() => move([j], "done")}>✓ Done</button>}{" "}
                    <a href={j.apply_url || j.url} target="_blank" rel="noreferrer" title="Open the posting">Open ↗</a>
                  </td>
                </tr>
                {open === j.id && (
                  <tr className="detail"><td colSpan={10}>
                    <Detail j={j} busy={!!busy}
                      onScore={async () => {
                        setBusy(`Scoring ${j.title}…`);
                        try { const r = await api<{ score: number | null }>("/api/add-job", { jobId: j.id, url: j.apply_url || j.url }); await reload(); flash(`Scored ${r.score ?? "?"}. It's now in To review.`); }
                        catch (e) { flash((e as Error).message.slice(0, 300)); }
                        setBusy(null);
                      }}
                      onApprove={() => approve([j])} onApplied={() => markApplied(j)} onDownload={() => download([j])}
                      onMove={(s, extra) => move([j], s, extra)} onLike={async () => { await supabase().from("jobs").update({ feedback: "good" }).eq("id", j.id); reload(); flash("Thanks. Future scoring leans toward jobs like this."); }} />
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > limit && <button style={{ marginTop: 10 }} onClick={() => setLimit((l) => l + 300)}>Show more ({rows.length - limit} left)</button>}

      {toast && (
        <div className="toast">
          <span>{toast.text}</span>
          {toast.undo && <button onClick={async () => { const u = toast.undo!; setToast(null); await u(); }}>Undo</button>}
          <button className="link-inline" onClick={() => setToast(null)}>Close</button>
        </div>
      )}
    </>
  );
}

function Detail({ j, busy, onScore, onApprove, onApplied, onDownload, onMove, onLike }: {
  j: J; busy: boolean; onScore: () => void; onApprove: () => void; onApplied: () => void; onDownload: () => void;
  onMove: (status: string, extra?: Record<string, unknown>) => void; onLike: () => void;
}) {
  const [desc, setDesc] = useState<string | null>(null);
  const t = j.tailored;
  const copy = (text: string) => navigator.clipboard?.writeText(text);
  return (
    <div className="detail-grid">
      <div>
        {j.summary && <p style={{ marginTop: 0 }}>{j.summary}</p>}
        {j.fde_score != null && <div className="small">FDE resume <b>{j.fde_score}</b> · AI Manager resume <b>{j.manager_score}</b></div>}
        <div className="small">
          <div className="grid2">
            <div><strong className="ok">What matches</strong><ul>{(j.matched_skills ?? []).map((m) => <li key={m}>{m}</li>)}{!j.matched_skills?.length && <li className="muted">none listed</li>}</ul></div>
            <div><strong>What&apos;s missing</strong><ul>{(j.missing_skills ?? []).map((m) => <li key={m}>{m}</li>)}{!j.missing_skills?.length && <li className="muted">nothing major</li>}</ul></div>
          </div>
          {j.work_auth_flag && <div className="err">Check work authorization or sponsorship terms before applying.</div>}
          <div className="muted">Posted {j.posted_at ? new Date(j.posted_at).toLocaleDateString() : "date not stated"}. Discovered {new Date(j.first_seen_at).toLocaleString()} via {SOURCE_LABEL[j.source] ?? j.source}. Best fit: your {TRACK_LABEL[j.track ?? ""] ?? "FDE"} resume.</div>
        </div>
        <ReferralBox jobId={j.id} names={j.referral_names ?? []} />
        {(j.status === "filtered" || j.status === "pending") && (
          <div className="card hint small" style={{ marginTop: 10 }}>
            {j.status === "filtered" ? <>Filtered out because: <strong>{j.filter_reason}</strong>. If that's wrong, score it now.</> : <>Not scored yet. It will be scored in an upcoming scan, or now.</>}
            <div style={{ marginTop: 6 }}><button className="primary" disabled={busy} onClick={onScore}>Score now</button></div>
          </div>
        )}
        <div className="row" style={{ marginTop: 12 }}>
          {j.status !== "approved" && j.status !== "applied" && j.status !== "filtered" && j.status !== "pending" && <button className="primary" disabled={busy} onClick={onApprove}>Shortlist and tailor resume</button>}
          {j.status === "approved" && <button disabled={busy} onClick={onApprove}>Re-tailor</button>}
          <a className="button" href={j.apply_url || j.url} target="_blank" rel="noreferrer">Open application ↗</a>
          {j.status !== "applied" ? <button onClick={onApplied}>I applied</button> : <button onClick={() => onMove("approved")}>Undo “I applied”</button>}
          {j.status !== "new" && <button onClick={() => onMove("new")}>Back to review</button>}
          {!["done", "skipped", "snoozed"].includes(j.status) && <button onClick={() => onMove("done")}>✓ Mark done</button>}
          {!["done", "skipped", "snoozed", "applied"].includes(j.status) && <button onClick={() => onMove("done", { feedback: "bad" })}>Not a fit 👎</button>}
          {j.feedback !== "good" && <button onClick={onLike}>Good match 👍</button>}
        </div>
        <p className="small"><button className="link-inline" onClick={async () => {
          if (desc !== null) return setDesc(null);
          const { data } = await supabase().from("jobs").select("description").eq("id", j.id).single();
          setDesc((data?.description as string) || "No description saved.");
        }}>{desc === null ? "View the job description" : "Hide the job description"}</button></p>
        {desc !== null && <div className="card small pre">{desc}</div>}
      </div>

      <div>
        {!t && <div className="card muted small">Approve to get a tailored resume (your own .docx with the key lines rewritten for this job), a cover note and answers to common questions.</div>}
        {t && (
          <div className="card">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <strong>Tailored for this job</strong>
              <button className="primary" disabled={busy} onClick={onDownload}>Download resume (.docx)</button>
            </div>
            {t.resume_edits?.length ? (
              <details open>
                <summary className="small">{t.resume_edits.length} {t.resume_edits.length === 1 ? "line" : "lines"} changed in your resume</summary>
                {t.resume_edits.map((e) => (
                  <div key={e.original} className="edit small">
                    <div className="was">{e.original}</div>
                    <div className="now">{e.revised}</div>
                  </div>
                ))}
              </details>
            ) : <p className="small muted">This job was tailored before resume files existed. Press Re-tailor to make one.</p>}
            <label>Cover note <button className="link-inline" onClick={() => copy(t.cover_note)}>Copy</button></label>
            <textarea readOnly rows={6} value={t.cover_note} />
            {t.answers.map((a) => (
              <div key={a.question}>
                <label>{a.question} <button className="link-inline" onClick={() => copy(a.answer)}>Copy</button></label>
                <textarea readOnly rows={3} value={a.answer} />
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function AddJob({ onDone }: { onDone: (msg: string) => void }) {
  const [url, setUrl] = useState("");
  const [text, setText] = useState("");
  const [state, setState] = useState<string | null>(null);
  const submit = async () => {
    setState("Reading and scoring…");
    try {
      const r = await api<{ title: string; company: string; score: number | null }>("/api/add-job", { url, text });
      onDone(`Added “${r.title}” at ${r.company}${r.score != null ? `, scored ${r.score}` : ""}. It's in To review.`);
    } catch (e) { setState((e as Error).message.slice(0, 300)); }
  };
  return (
    <div className="card">
      <strong>Add a job you found yourself</strong>
      <p className="small muted">Paste a job posting or a LinkedIn hiring post. It's scored against your resume and added to To review. If the page needs a sign-in, paste its text too.</p>
      <input placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
      <textarea placeholder="Optional: the job description or post text" rows={3} value={text} onChange={(e) => setText(e.target.value)} style={{ marginTop: 6 }} />
      <div className="row" style={{ marginTop: 8 }}>
        <button className="primary" disabled={!url || state === "Reading and scoring…"} onClick={submit}>Add and score</button>
        {state && <span className="small">{state}</span>}
      </div>
    </div>
  );
}

/** Saves jobs as a CSV file that opens in Excel or Google Sheets. */
function exportCsv(jobs: J[]) {
  const head = ["Score", "Title", "Company", "Where", "Remote", "Posted", "Found", "Source", "Status", "Resume", "Salary", "Matches", "Gaps", "Referrals", "Summary", "Tailored", "Posting link", "Apply link"];
  const cell = (v: unknown) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const day = (s: string | null) => (s ? new Date(s).toISOString().slice(0, 10) : "");
  const lines = jobs.map((j) => [
    j.score, j.title, j.company, j.location, j.remote ? "yes" : "no", day(j.posted_at), day(j.first_seen_at), SOURCE_LABEL[j.source] ?? j.source,
    STATUS_LABEL[j.status] ?? j.status, TRACK_LABEL[j.track ?? ""] ?? "", pay(j), (j.matched_skills ?? []).join("; "), (j.missing_skills ?? []).join("; "),
    (j.referral_names ?? []).join("; "), j.summary, j.tailored ? "yes" : "no", j.url, j.apply_url ?? j.url,
  ].map(cell).join(","));
  saveBlob(new Blob(["﻿" + [head.join(","), ...lines].join("\r\n")], { type: "text/csv;charset=utf-8" }), `jobs-${new Date().toISOString().slice(0, 10)}.csv`);
}
