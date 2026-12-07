"use client";
import { windowLabel } from "@/lib/schedule";
import { useEffect, useState } from "react";
import { api, apiGet, apiUpload, supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { ListEditor } from "@/ui/ListEditor";
import { DEFAULT_SETTINGS, DEFAULT_WATCHLIST } from "@/config/defaults";
import { normCompany, parseCompanyFollows, parseConnectionsCsv } from "@/agents/referrals";
import { ANSWER_FIELDS } from "@/lib/answerFields";
import type { SearchSettings, SourceName } from "@/lib/types";

type Profile = { user_id: string; settings: Partial<SearchSettings>; resumes: Record<string, string>; preferences: string; inbound_secret: string };
const HOURS = Array.from({ length: 24 }, (_, h) => h);
const hourLabel = (h: number) => (h === 0 ? "12 AM" : h < 12 ? `${h} AM` : h === 12 ? "12 PM" : `${h - 12} PM`);
type Check = { ok: boolean; ats: string; slug: string; openings?: number; relevant?: number; examples?: string[]; error?: string; switchedFrom?: { ats: string; slug: string }; note?: string };
/** "No free job board found (checked …)" is a note from board discovery, not a failure. */
const isErr = (e?: string | null) => !!e && !e.startsWith("No free job board found");
type WL = { id: number; name: string; ats: string; slug: string; enabled: boolean; tracks: string[]; last_error?: string | null };
const SOURCE_LABELS: Record<SourceName, string> = {
  greenhouse: "Greenhouse career pages (free feed)", lever: "Lever career pages (free feed)", ashby: "Ashby career pages (free feed)",
  career_pages: "Company careers pages with no job board feed (free; Claude reads at most 15 changed pages a scan)", linkedin_jobs: "LinkedIn job search, no login (Apify)",
  linkedin_posts: "Public LinkedIn hiring posts, no login (Apify)", indeed: "Indeed job search, runs your discovery rules (Apify, about $0.10 per 1,000 jobs)",
  workday: "Workday career sites (free feed)", smartrecruiters: "SmartRecruiters career sites (free feed)",
};

export default function Settings() {
  const [s, setS] = useState<SearchSettings | null>(null);
  const [prof, setProf] = useState<Profile | null>(null);
  const [msg, setMsg] = useState("");
  const [loadError, setLoadError] = useState("");
  const [helperKey, setHelperKey] = useState("");
  const [dirty, setDirty] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const wl = useData(() => supabase().from("watchlist").select("*").order("name"));
  const [newCo, setNewCo] = useState({ name: "", ats: "other", slug: "" });
  const [checks, setChecks] = useState<Record<number, Check | "checking">>({});
  const [checking, setChecking] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const { data: u } = await supabase().auth.getUser();
      let { data, error } = await supabase().from("profiles").select("*").maybeSingle();
      if (error) return setLoadError(error.message);
      if (!data) {
        // First sign-in: create the profile and seed the watchlist.
        const ins = await supabase().from("profiles").insert({ user_id: u.user!.id, settings: DEFAULT_SETTINGS, display_name: u.user!.email });
        if (ins.error) return setLoadError(ins.error.message);
        const seed = await supabase().from("watchlist").upsert(DEFAULT_WATCHLIST.map((c) => ({ ...c, user_id: u.user!.id })), { onConflict: "user_id,ats,slug", ignoreDuplicates: true });
        if (seed.error) setMsg(`Watchlist not seeded: ${seed.error.message}`);
        ({ data, error } = await supabase().from("profiles").select("*").maybeSingle());
        if (error || !data) return setLoadError(error?.message ?? "Profile was not created");
        wl.reload();
      }
      setProf(data as Profile);
      setS({ ...DEFAULT_SETTINGS, ...(data?.settings ?? {}), sources: { ...DEFAULT_SETTINGS.sources, ...(data?.settings?.sources ?? {}) } });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (loadError)
    return (
      <div className="card">
        <strong className="err">Settings could not load.</strong>
        <p>{loadError}</p>
        <p className="muted small">If this says permission denied, run supabase/migrations/002_grants.sql in the Supabase SQL Editor, then reload.</p>
      </div>
    );
  if (!s || !prof) return <p>Loading settings…</p>;

  const save = async () => {
    const { error } = await supabase().from("profiles").update({ settings: s, resumes: prof.resumes, preferences: prof.preferences }).eq("user_id", prof.user_id);
    setMsg(error ? `Not saved: ${error.message}` : "Saved. The next scan uses these settings.");
    if (!error) setDirty(false);
  };
  const up = (patch: Partial<SearchSettings>) => { setS({ ...s, ...patch }); setDirty(true); };
  const uploadResume = async (key: string, file: File) => {
    setUploading(key);
    try {
      const r = await apiUpload<{ text: string; file: { path: string; name: string; uploadedAt: string } }>("/api/resume", { key, file });
      setProf({ ...prof, resumes: { ...prof.resumes, [key]: r.text } });
      setS({ ...s, resumeFiles: { ...(s.resumeFiles ?? {}), [key]: r.file } });
      setMsg(`Uploaded ${file.name}. Its text is below; edit it if anything looks off, then Save.`);
    } catch (e) {
      setMsg(`Upload failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setUploading(null);
    }
  };
  const downloadResume = async (key: string) => {
    try { window.open((await apiGet<{ url: string }>(`/api/resume?key=${key}`)).url, "_blank"); }
    catch (e) { setMsg(`Download failed: ${e instanceof Error ? e.message : String(e)}`); }
  };
  const seedWatchlist = async () => {
    const { error } = await supabase().from("watchlist").upsert(DEFAULT_WATCHLIST.map((c) => ({ ...c, user_id: prof.user_id })), { onConflict: "user_id,ats,slug", ignoreDuplicates: true });
    setMsg(error ? `Watchlist not loaded: ${error.message}` : "Starter watchlist loaded.");
    wl.reload();
  };
  const checkOne = async (id: number) => {
    setChecks((c) => ({ ...c, [id]: "checking" }));
    try { const r = await api<Check>("/api/check-company", { id }); setChecks((c) => ({ ...c, [id]: r })); return r; }
    catch (e) { const r: Check = { ok: false, ats: "", slug: "", error: (e as Error).message.slice(0, 120) }; setChecks((c) => ({ ...c, [id]: r })); return r; }
  };
  /** Checks every company's job board, 4 at a time, and finds direct boards for website-only companies. */
  const checkAll = async (rows: WL[]) => {
    let done = 0, failed = 0, switched = 0;
    const queue = [...rows];
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let c = queue.shift(); c; c = queue.shift()) {
        const r = await checkOne(c.id);
        done++; if (!r.ok) failed++; if (r.switchedFrom) switched++;
        setChecking(`Checked ${done} of ${rows.length}…`);
      }
    }));
    setChecking(`Checked ${rows.length} companies: ${rows.length - failed} working, ${failed} failing${switched ? `, ${switched} switched from website to a direct job board` : ""}.`);
    wl.reload();
  };
  const updateCompany = async (id: number, patch: Partial<WL>) => {
    const { error } = await supabase().from("watchlist").update(patch).eq("id", id);
    if (error) setMsg(`Not saved: ${error.message}`);
    wl.reload();
  };
  const uploadLinkedin = async (files: File[]) => {
    for (const f of files) {
      const text = await f.text();
      if (/^Organization,/m.test(text)) await uploadFollows(text);
      else await uploadConnections(text);
    }
  };
  const uploadFollows = async (text: string) => {
    const names = parseCompanyFollows(text);
    const rows = [...new Map(names.map((n) => [normCompany(n), n])).entries()].filter(([k]) => k).map(([norm, name]) => ({ user_id: prof.user_id, norm, name, follows: true }));
    for (let i = 0; i < rows.length; i += 500) await supabase().from("company_candidates").upsert(rows.slice(i, i + 500), { onConflict: "user_id,norm" });
    setMsg(`Loaded ${rows.length} companies you follow. The next scans add the relevant ones to the companies we watch.`);
  };
  const uploadConnections = async (text: string) => {
    const conns = parseConnectionsCsv(text);
    await supabase().from("connections").delete().eq("user_id", prof.user_id);
    for (let i = 0; i < conns.length; i += 500)
      await supabase().from("connections").insert(conns.slice(i, i + 500).map((c) => ({ user_id: prof.user_id, first_name: c.firstName, last_name: c.lastName, url: c.url, company: c.company, position: c.position, connected_on: c.connectedOn ?? null })));
    setMsg(`Loaded ${conns.length} connections. Jobs at their companies show "Referral available", and the next scans add their relevant employers to the companies we watch.`);
  };
  const list = (wl.data as WL[] | null) ?? [];

  return (
    <>
      <h1>Settings</h1>
      <p className="muted">The rules for how we search: roles, places, sources, scan hours, your resumes and the companies we watch. Changes apply from the next scan. Looking for the jobs themselves? They're on the <a href="/jobs">Jobs</a> page.</p>
      {msg && <div className="card">{msg}</div>}

      <h2>Roles</h2>
      {s.tracks.map((t, i) => (
        <div className="card" key={t.id}>
          <strong>{t.name}</strong> <span className="muted small">uses the {t.resumeKey === "ai_manager" ? "AI Manager" : "FDE"} resume</span>
          <label>Job titles to search ({t.titles.length})</label>
          <ListEditor items={t.titles} placeholder="Add a job title, e.g. Principal AI Engineer"
            onChange={(titles) => { const tracks = [...s.tracks]; tracks[i] = { ...t, titles }; up({ tracks }); }} />
        </div>
      ))}
      <div className="card">
        <label>Keywords that make a title relevant</label>
        <ListEditor items={s.includeKeywords} placeholder="Add a keyword, e.g. agentic" onChange={(includeKeywords) => up({ includeKeywords })} />
        <label>Skip titles containing</label>
        <ListEditor items={s.excludeTitleKeywords} placeholder="Add a word to skip, e.g. sales" onChange={(excludeTitleKeywords) => up({ excludeTitleKeywords })} />
        <label>Never show these companies</label>
        <ListEditor items={s.blockedCompanies} placeholder="Add a company to hide" onChange={(blockedCompanies) => up({ blockedCompanies })} />
      </div>

      <h2>Where</h2>
      <div className="card">
        <label><input type="checkbox" style={{ width: "auto" }} checked={s.allowRemote} onChange={(e) => up({ allowRemote: e.target.checked })} /> Include remote roles in {s.remoteCountry}</label>
        <label>On-site or hybrid locations</label>
        <ListEditor items={s.locations} placeholder="Add a city or state, e.g. Austin" onChange={(locations) => up({ locations })} />
        <label>Salary floor, US dollars per year (blank for none)</label>
        <input type="number" value={s.salaryFloor ?? ""} onChange={(e) => up({ salaryFloor: e.target.value ? Number(e.target.value) : undefined })} />
        <label>Drop postings older than (days, every source including company job boards)</label>
        <input type="number" value={s.maxPostingAgeDays} onChange={(e) => up({ maxPostingAgeDays: Number(e.target.value) })} />
      </div>

      <h2>Sources and cadence</h2>
      <div className="card">
        {(Object.keys(SOURCE_LABELS) as SourceName[]).map((k) => (
          <label key={k}><input type="checkbox" style={{ width: "auto" }} checked={s.sources[k]} onChange={(e) => up({ sources: { ...s.sources, [k]: e.target.checked } })} /> {SOURCE_LABELS[k]}</label>
        ))}
        <label><input type="checkbox" style={{ width: "auto" }} checked={s.autoScan !== false} onChange={(e) => up({ autoScan: e.target.checked })} /> Scan automatically on a schedule (off = only when you press Run scan now)</label>
        <label>Scan every (hours)</label>
        <select value={s.cadenceHours} onChange={(e) => up({ cadenceHours: Number(e.target.value) })}>{[1, 2, 3, 6, 12, 24].map((h) => <option key={h} value={h}>{h}</option>)}</select>
        <label>Only scan between (your local hours)</label>
        <div className="row list-item">
          <select value={s.scanStartHour} onChange={(e) => up({ scanStartHour: Number(e.target.value) })}>{HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</select>
          <span>and</span>
          <select value={s.scanEndHour} onChange={(e) => up({ scanEndHour: Number(e.target.value) })}>{HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</select>
          <select value={s.scanTimeZone} onChange={(e) => up({ scanTimeZone: e.target.value })}>
            {[["America/Chicago", "Central"], ["America/New_York", "Eastern"], ["America/Denver", "Mountain"], ["America/Los_Angeles", "Pacific"], ["Asia/Kolkata", "India"]].map(([z, l]) => <option key={z} value={z}>{l}</option>)}
          </select>
        </div>
        <p className="muted small">Scans run {windowLabel(s)}. The last scan of the day starts in the 9 PM hour.</p>
        <label>Run the LinkedIn and Indeed searches (your discovery rules) every (hours)</label>
        <select value={s.linkedinJobsEveryHours} onChange={(e) => up({ linkedinJobsEveryHours: Number(e.target.value) })}>{[6, 12, 24, 48].map((h) => <option key={h} value={h}>{h}</option>)}</select>
        <p className="muted small">
          Searches every job title in Dallas-Fort Worth (50 miles), your other places, and remote US. Apify charges per job returned (about $0.001 to $0.002 each),
          so it runs less often than the free company job boards. Each run looks back a few hours more than this gap, so nothing is missed between runs.
        </p>
        <p className="small">Titles, places and the time window for LinkedIn Easy Apply are on the <a href="/easy-apply">Easy Apply</a> page.</p>
        <label className="row"><input type="checkbox" checked={!!s.linkedinEasyApplyOnly} onChange={(e) => up({ linkedinEasyApplyOnly: e.target.checked })} /> LinkedIn search: Easy Apply jobs only</label>
        <label>LinkedIn search: jobs posted within the last</label>
        <select value={s.linkedinPostedWithinHours ?? 0} onChange={(e) => up({ linkedinPostedWithinHours: Number(e.target.value) })}>
          {[[0, "time since the last run (+4 hours)"], [6, "6 hours"], [12, "12 hours"], [24, "24 hours"], [48, "2 days"], [72, "3 days"], [168, "week"]].map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <label>Most LinkedIn job results per run</label>
        <input type="number" value={s.linkedinJobsMaxResults ?? 150} onChange={(e) => up({ linkedinJobsMaxResults: Number(e.target.value) })} />
        <label>Apify budget per month, US dollars (0 turns Apify off)</label>
        <input type="number" value={s.apifyMonthlyBudgetUsd ?? 10} onChange={(e) => up({ apifyMonthlyBudgetUsd: Number(e.target.value) })} />
        <p className="muted small">
          The LinkedIn job search runs first and gets the budget first. 150 results a day is about $0.30, or about $9 a month.
          Company websites and LinkedIn posts cost more, so they are off by default; they run only while budget is left.
          Once the month&apos;s budget is spent, Apify runs stop until the 1st, and the free job boards and job-alert emails keep working.
        </p>
        <label>LinkedIn post searches (public posts from anyone, plus your connections when Connections.csv is uploaded)</label>
        <ListEditor items={s.linkedinPostQueries} placeholder='Add a search, e.g. hiring "AI platform"' onChange={(linkedinPostQueries) => up({ linkedinPostQueries })} />
      </div>

      <h2>Scoring, approval and limits</h2>
      <div className="card">
        <label>Hide jobs scoring below (0 to 100)</label>
        <input type="number" value={s.scoreThreshold} onChange={(e) => up({ scoreThreshold: Number(e.target.value) })} />
        <label>Auto-approve jobs scoring at or above (blank = always ask me)</label>
        <input type="number" value={s.autoApproveThreshold ?? ""} onChange={(e) => up({ autoApproveThreshold: e.target.value ? Number(e.target.value) : null })} />
        <label>Most jobs Claude scores per scan (the rest wait for the next scan, so a higher number costs more per scan)</label>
        <input type="number" value={s.maxScoresPerScan} onChange={(e) => up({ maxScoresPerScan: Number(e.target.value) })} />
        <label>Most applications per day</label>
        <input type="number" value={s.dailyApplyCap} onChange={(e) => up({ dailyApplyCap: Number(e.target.value) })} />
        <label>Monthly budget for scraping and Claude, US dollars</label>
        <input type="number" value={s.monthlyBudgetUsd} onChange={(e) => up({ monthlyBudgetUsd: Number(e.target.value) })} />
      </div>

      <h2>Resumes and profile</h2>
      <div className="card">
        {["fde", "ai_manager"].map((k) => (
          <div key={k} style={{ marginBottom: 16 }}>
            <strong>{k === "fde" ? "FDE resume" : "AI Manager resume"}</strong>
            <div className="row" style={{ margin: "6px 0" }}>
              <label className="upload-btn">
                <input type="file" accept=".docx,.pdf,.txt" style={{ display: "none" }} disabled={uploading === k}
                  onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadResume(k, f); e.target.value = ""; }} />
                <span className="button primary">{uploading === k ? "Reading file…" : s.resumeFiles?.[k] ? "Replace file" : "Upload .docx or .pdf"}</span>
              </label>
              {s.resumeFiles?.[k] && (
                <span className="small">
                  {s.resumeFiles[k].name} · uploaded {new Date(s.resumeFiles[k].uploadedAt).toLocaleDateString()} ·{" "}
                  <button className="link-inline" onClick={() => downloadResume(k)}>Download</button>
                </span>
              )}
            </div>
            <label>Text used for scoring and tailoring (filled from the file; you can edit or paste instead)</label>
            <textarea rows={6} value={prof.resumes[k] ?? ""} onChange={(e) => { setProf({ ...prof, resumes: { ...prof.resumes, [k]: e.target.value } }); setDirty(true); }} /></div>
        ))}
        <label>Notes for scoring and writing: what you want, what to avoid, work authorization, notice period</label>
        <textarea rows={4} value={prof.preferences} onChange={(e) => { setProf({ ...prof, preferences: e.target.value }); setDirty(true); }} />
      </div>

      <h2>LinkedIn connections (for referrals)</h2>
      <div className="card">
        <p className="small muted">From your LinkedIn data export (Settings, Data privacy, Get a copy of your data), choose <b>Connections.csv</b> and <b>Company Follows.csv</b> together. No LinkedIn login is shared.</p>
        <input type="file" accept=".csv" multiple onChange={(e) => e.target.files?.length && uploadLinkedin([...e.target.files])} />
      </div>

      <h2>Applying on LinkedIn (apply helper)</h2>
      <div className="card small">
        <p>The apply helper is a small Chrome extension. On an Easy Apply form it fills every field from these saved answers and your resume, highlights what it could not answer, and stops before Submit.
          <a href="/helper"> Install it and see how it works.</a></p>
        <div className="grid2">
          {ANSWER_FIELDS.map((f) => (
            <div key={f.key}>
              <label>{f.label}</label>
              <input value={s.applicationAnswers?.[f.key] ?? ""} placeholder={f.hint ?? ""}
                onChange={(e) => up({ applicationAnswers: { ...(s.applicationAnswers ?? {}), [f.key]: e.target.value } })} />
            </div>
          ))}
        </div>
        <p className="muted">Leave a voluntary question blank and the helper leaves it for you. Press Save settings at the bottom after editing.</p>
        <label>Helper key</label>
        <div className="row">
          <button onClick={async () => {
            if (s.helperKeyHash && !confirm("Make a new key? The helper stops working until you paste the new key into it.")) return;
            try {
              const r = await api<{ key: string; hash: string }>("/api/helper/key", {});
              setS({ ...s, helperKeyHash: r.hash });
              setHelperKey(r.key);
            } catch (e) { setMsg(`Key not made: ${(e as Error).message}`); }
          }}>{s.helperKeyHash ? "Make a new helper key" : "Make a helper key"}</button>
          {helperKey && <input readOnly value={helperKey} onFocus={(e) => e.target.select()} style={{ flex: 1 }} />}
        </div>
        {helperKey && <p className="muted">Copy this into the helper&apos;s options now. It is shown only once.</p>}
      </div>

      <h2>Gmail connector</h2>
      <div className="card small">
        <p>Install the connector in the Gmail account where your job mail arrives. It only sends job mail to the app (job alerts, applicant tracking systems,
          and emails about an application or interview); the rest of your inbox stays in Gmail.</p>
        <ol>
          <li>Signed in to that Gmail account, open <a href="https://script.google.com/home/projects/create" target="_blank" rel="noreferrer">script.google.com, New project</a>.</li>
          <li>Delete what&apos;s there, press <b>Copy connector script</b> below, and paste. Your app address and secret are already filled in.</li>
          <li>Save, choose <b>install</b> in the function menu, press <b>Run</b>, and approve Google&apos;s prompt. (Optional: run <b>preview</b> first to list which emails it would send.)</li>
        </ol>
        <button onClick={async () => {
          const src = await (await fetch("/gmail-connector.gs")).text();
          await navigator.clipboard.writeText(src.replace("https://YOUR-APP.vercel.app/api/inbound-email", `${location.origin}/api/inbound-email`).replace("PASTE-FROM-PORTAL", prof.inbound_secret));
          setMsg("Connector script copied. Paste it into the new Apps Script project.");
        }}>Copy connector script</button>
        <p className="muted">Moving to a different Gmail account? Remove the old project from script.google.com (or its trigger) so mail isn&apos;t read twice. The values it uses:</p>
        <label>APP_URL</label><input readOnly value={`${typeof location !== "undefined" ? location.origin : ""}/api/inbound-email`} />
        <label>SECRET (keep private)</label><input readOnly value={prof.inbound_secret} />
      </div>

      <h2>Companies we watch ({list.length})</h2>
      <p className="muted small">
        These are the companies whose career pages each scan checks for openings, on top of LinkedIn and job boards. The jobs found are on the <a href="/jobs">Jobs</a> page.
        Changes here save right away: edit a name or address in place, untick to pause a company, or remove it.
        {list.some((c) => isErr(c.last_error)) && <> <span className="err">{list.filter((c) => isErr(c.last_error)).length} had an error on the last scan</span>, shown in red below.</>}
      </p>
      <div className="card row">
        <button className="primary" disabled={!!checking && checking.startsWith("Checked ") && checking.endsWith("…")} onClick={() => checkAll(list.filter((c) => c.enabled))}>Check every company now</button>
        <span className="small muted">{checking ?? "Tests each job board, counts openings and how many fit your roles, and finds free direct job boards for companies we read from their website."}</span>
      </div>
      <details className="card" open={list.length < 30 || Object.keys(checks).length > 0}>
      <summary><strong>Show the list</strong> <span className="muted small">({list.filter((c) => c.enabled).length} on, {list.filter((c) => !c.enabled).length} paused)</span></summary>
      {list.length === 0 && <div className="card row"><span>Your watchlist is empty.</span><button className="primary" onClick={seedWatchlist}>Load the starter list of {DEFAULT_WATCHLIST.length} companies</button></div>}
      <div className="card row">
        <input placeholder="Company name" value={newCo.name} onChange={(e) => setNewCo({ ...newCo, name: e.target.value })} style={{ flex: 2 }} />
        <select value={newCo.ats} onChange={(e) => setNewCo({ ...newCo, ats: e.target.value })} style={{ flex: 1 }}>
          <option value="other">Website domain</option><option value="greenhouse">Greenhouse board</option><option value="lever">Lever board</option><option value="ashby">Ashby board</option><option value="workday">Workday site</option><option value="smartrecruiters">SmartRecruiters id</option>
        </select>
        <input placeholder="domain.com, board name, or tenant.wd5.myworkdayjobs.com/site" value={newCo.slug} onChange={(e) => setNewCo({ ...newCo, slug: e.target.value })} style={{ flex: 2 }} />
        <button className="primary" onClick={async () => {
          const { data, error } = await supabase().from("watchlist").insert({ ...newCo, user_id: prof.user_id, tracks: ["fde", "ai_manager", "genai_architect"] }).select("id").single();
          if (error) { setMsg(`Not added: ${error.message}`); return; }
          setNewCo({ name: "", ats: "other", slug: "" }); await wl.reload(); if (data) await checkOne(data.id); wl.reload();
        }}>Add and check</button>
      </div>
      <table><thead><tr><th>On</th><th>Company</th><th>Where we read jobs</th><th>Check</th><th></th></tr></thead>
        <tbody>{list.map((c) => (
          <tr key={`${c.id}-${c.ats}-${c.slug}`}>
            <td><input type="checkbox" style={{ width: "auto" }} checked={c.enabled} onChange={async (e) => { await supabase().from("watchlist").update({ enabled: e.target.checked }).eq("id", c.id); wl.reload(); }} /></td>
            <td><input defaultValue={c.name} onBlur={(e) => e.target.value.trim() && e.target.value !== c.name && updateCompany(c.id, { name: e.target.value.trim() })} /></td>
            <td className="small"><div className="row list-item">
              <select defaultValue={c.ats} onChange={(e) => updateCompany(c.id, { ats: e.target.value })} style={{ width: 130 }}>
                <option value="other">Website</option><option value="greenhouse">Greenhouse</option><option value="lever">Lever</option><option value="ashby">Ashby</option><option value="workday">Workday</option><option value="smartrecruiters">SmartRecruiters</option>
              </select>
              <input defaultValue={c.slug} onBlur={(e) => e.target.value.trim() && e.target.value !== c.slug && updateCompany(c.id, { slug: e.target.value.trim() })} />
            </div>{isErr(c.last_error) ? <div className="small" style={{ color: "var(--bad, #c0392b)" }} title={c.last_error!}>Last scan failed: {String(c.last_error).slice(0, 80)}</div>
              : c.last_error ? <div className="small muted">{c.last_error}. Read only when Apify budget is left.</div> : null}</td>
            <td className="small" style={{ minWidth: 190 }}><CheckCell check={checks[c.id]} company={c.name} onCheck={() => checkOne(c.id).then(() => wl.reload())} /></td>
            <td><button onClick={async () => { await supabase().from("watchlist").delete().eq("id", c.id); wl.reload(); }}>Remove</button></td>
          </tr>))}</tbody></table>
      </details>
      <div className="savebar">
        <button className="primary" onClick={save} disabled={!dirty}>Save settings</button>
        <span className="muted small">{dirty ? "You have unsaved changes to roles, locations, scoring or resumes." : "All changes saved."}</span>
      </div>
    </>
  );
}

function CheckCell({ check, company, onCheck }: { check: Check | "checking" | undefined; company: string; onCheck: () => void }) {
  if (check === "checking") return <span className="muted">Checking…</span>;
  if (!check) return <button className="link-inline" onClick={onCheck}>Check</button>;
  if (!check.ok) return <><span className="err">✗ {check.error ?? "Not working"}</span><br /><button className="link-inline" onClick={onCheck}>Check again</button></>;
  if (check.ats === "other") return <span className="muted" title={check.note}>Website: read through Apify (no direct board found)</span>;
  return (
    <span title={check.examples?.join("\n")}>
      <span className="ok">✓ {check.openings} openings</span>, <a href={`/jobs?company=${encodeURIComponent(company)}&tab=all`}>{check.relevant} fit your roles</a>
      {check.switchedFrom && <div className="muted">Switched from website to its {check.ats} board</div>}
    </span>
  );
}
