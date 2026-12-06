"use client";
import { useEffect, useState } from "react";
import { apiGet, apiUpload, supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { ListEditor } from "@/ui/ListEditor";
import { DEFAULT_SETTINGS, DEFAULT_WATCHLIST } from "@/config/defaults";
import { parseConnectionsCsv } from "@/agents/referrals";
import type { SearchSettings, SourceName } from "@/lib/types";

type Profile = { user_id: string; settings: Partial<SearchSettings>; resumes: Record<string, string>; preferences: string; inbound_secret: string };
type WL = { id: number; name: string; ats: string; slug: string; enabled: boolean; tracks: string[]; last_error?: string | null };
const SOURCE_LABELS: Record<SourceName, string> = {
  greenhouse: "Greenhouse career pages (free feed)", lever: "Lever career pages (free feed)", ashby: "Ashby career pages (free feed)",
  career_pages: "Workday and other career sites (Apify)", linkedin_jobs: "LinkedIn job search, no login (Apify)",
  linkedin_posts: "Public LinkedIn hiring posts, no login (Apify)", indeed: "Indeed",
};

export default function Settings() {
  const [s, setS] = useState<SearchSettings | null>(null);
  const [prof, setProf] = useState<Profile | null>(null);
  const [msg, setMsg] = useState("");
  const [loadError, setLoadError] = useState("");
  const [dirty, setDirty] = useState(false);
  const [uploading, setUploading] = useState<string | null>(null);
  const wl = useData(() => supabase().from("watchlist").select("*").order("name"));
  const [newCo, setNewCo] = useState({ name: "", ats: "other", slug: "" });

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
      setS({ ...DEFAULT_SETTINGS, ...(data?.settings ?? {}) });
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
  const updateCompany = async (id: number, patch: Partial<WL>) => {
    const { error } = await supabase().from("watchlist").update(patch).eq("id", id);
    if (error) setMsg(`Not saved: ${error.message}`);
    wl.reload();
  };
  const uploadConnections = async (file: File) => {
    const conns = parseConnectionsCsv(await file.text());
    await supabase().from("connections").delete().eq("user_id", prof.user_id);
    for (let i = 0; i < conns.length; i += 500)
      await supabase().from("connections").insert(conns.slice(i, i + 500).map((c) => ({ user_id: prof.user_id, first_name: c.firstName, last_name: c.lastName, url: c.url, company: c.company, position: c.position })));
    setMsg(`Loaded ${conns.length} connections for referral matching.`);
  };
  const list = (wl.data as WL[] | null) ?? [];

  return (
    <>
      <h1>Settings</h1>
      <p className="muted">Everything the search uses. Changes apply from the next scan.</p>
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
        <label>Ignore postings older than (days)</label>
        <input type="number" value={s.maxPostingAgeDays} onChange={(e) => up({ maxPostingAgeDays: Number(e.target.value) })} />
      </div>

      <h2>Sources and cadence</h2>
      <div className="card">
        {(Object.keys(SOURCE_LABELS) as SourceName[]).map((k) => (
          <label key={k}><input type="checkbox" style={{ width: "auto" }} checked={s.sources[k]} onChange={(e) => up({ sources: { ...s.sources, [k]: e.target.checked } })} /> {SOURCE_LABELS[k]}</label>
        ))}
        <label>Scan every (hours)</label>
        <select value={s.cadenceHours} onChange={(e) => up({ cadenceHours: Number(e.target.value) })}>{[3, 6, 12, 24].map((h) => <option key={h} value={h}>{h}</option>)}</select>
      </div>

      <h2>Scoring, approval and limits</h2>
      <div className="card">
        <label>Hide jobs scoring below (0 to 100)</label>
        <input type="number" value={s.scoreThreshold} onChange={(e) => up({ scoreThreshold: Number(e.target.value) })} />
        <label>Auto-approve jobs scoring at or above (blank = always ask me)</label>
        <input type="number" value={s.autoApproveThreshold ?? ""} onChange={(e) => up({ autoApproveThreshold: e.target.value ? Number(e.target.value) : null })} />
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
        <p className="small muted">On LinkedIn: Settings, Data privacy, Get a copy of your data, Connections. Upload the Connections.csv file here. No LinkedIn login is shared.</p>
        <input type="file" accept=".csv" onChange={(e) => e.target.files?.[0] && uploadConnections(e.target.files[0])} />
      </div>

      <h2>Gmail connector</h2>
      <div className="card small">
        <p>Install the connector script in your job Gmail account, following the steps at the top of <code>scripts/gmail-connector.gs</code>. Paste these two values into it:</p>
        <label>APP_URL</label><input readOnly value={`${typeof location !== "undefined" ? location.origin : ""}/api/inbound-email`} />
        <label>SECRET (keep private)</label><input readOnly value={prof.inbound_secret} />
      </div>

      <h2>Company watchlist ({list.length})</h2>
      <p className="muted small">Changes here save right away. Edit a name or address in place, untick to pause a company, or remove it.</p>
      {list.length === 0 && <div className="card row"><span>Your watchlist is empty.</span><button className="primary" onClick={seedWatchlist}>Load the starter list of {DEFAULT_WATCHLIST.length} companies</button></div>}
      <div className="card row">
        <input placeholder="Company name" value={newCo.name} onChange={(e) => setNewCo({ ...newCo, name: e.target.value })} style={{ flex: 2 }} />
        <select value={newCo.ats} onChange={(e) => setNewCo({ ...newCo, ats: e.target.value })} style={{ flex: 1 }}>
          <option value="other">Website domain</option><option value="greenhouse">Greenhouse board</option><option value="lever">Lever board</option><option value="ashby">Ashby board</option>
        </select>
        <input placeholder="domain.com or board slug" value={newCo.slug} onChange={(e) => setNewCo({ ...newCo, slug: e.target.value })} style={{ flex: 2 }} />
        <button className="primary" onClick={async () => { await supabase().from("watchlist").insert({ ...newCo, user_id: prof.user_id, tracks: ["fde", "ai_manager", "genai_architect"] }); setNewCo({ name: "", ats: "other", slug: "" }); wl.reload(); }}>Add</button>
      </div>
      <table><thead><tr><th>On</th><th>Company</th><th>Where we read jobs</th><th>Tracks</th><th></th></tr></thead>
        <tbody>{list.map((c) => (
          <tr key={c.id}>
            <td><input type="checkbox" style={{ width: "auto" }} checked={c.enabled} onChange={async (e) => { await supabase().from("watchlist").update({ enabled: e.target.checked }).eq("id", c.id); wl.reload(); }} /></td>
            <td><input defaultValue={c.name} onBlur={(e) => e.target.value.trim() && e.target.value !== c.name && updateCompany(c.id, { name: e.target.value.trim() })} /></td>
            <td className="small"><div className="row list-item">
              <select defaultValue={c.ats} onChange={(e) => updateCompany(c.id, { ats: e.target.value })} style={{ width: 130 }}>
                <option value="other">Website</option><option value="greenhouse">Greenhouse</option><option value="lever">Lever</option><option value="ashby">Ashby</option>
              </select>
              <input defaultValue={c.slug} onBlur={(e) => e.target.value.trim() && e.target.value !== c.slug && updateCompany(c.id, { slug: e.target.value.trim() })} />
            </div>{c.last_error && <div className="small" style={{ color: "var(--bad, #c0392b)" }} title={c.last_error}>Last scan failed: {String(c.last_error).slice(0, 80)}</div>}</td>
            <td className="small muted">{c.tracks.join(", ")}</td>
            <td><button onClick={async () => { await supabase().from("watchlist").delete().eq("id", c.id); wl.reload(); }}>Remove</button></td>
          </tr>))}</tbody></table>
      <div className="savebar">
        <button className="primary" onClick={save} disabled={!dirty}>Save settings</button>
        <span className="muted small">{dirty ? "You have unsaved changes to roles, locations, scoring or resumes." : "All changes saved."}</span>
      </div>
    </>
  );
}
