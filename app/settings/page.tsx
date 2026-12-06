"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { DEFAULT_SETTINGS, DEFAULT_WATCHLIST } from "@/config/defaults";
import { parseConnectionsCsv } from "@/agents/referrals";
import type { SearchSettings, SourceName } from "@/lib/types";

type Profile = { user_id: string; settings: Partial<SearchSettings>; resumes: Record<string, string>; preferences: string; inbound_secret: string };
type WL = { id: number; name: string; ats: string; slug: string; enabled: boolean; tracks: string[] };
const lines = (s: string) => s.split("\n").map((x) => x.trim()).filter(Boolean);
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
        const seed = await supabase().from("watchlist").insert(DEFAULT_WATCHLIST.map((c) => ({ ...c, user_id: u.user!.id })));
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
  };
  const up = (patch: Partial<SearchSettings>) => setS({ ...s, ...patch });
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
          <label>Job titles to search, one per line</label>
          <textarea rows={6} value={t.titles.join("\n")} onChange={(e) => { const tracks = [...s.tracks]; tracks[i] = { ...t, titles: lines(e.target.value) }; up({ tracks }); }} />
        </div>
      ))}
      <div className="card">
        <label>Keywords that make a title relevant, one per line</label>
        <textarea rows={4} value={s.includeKeywords.join("\n")} onChange={(e) => up({ includeKeywords: lines(e.target.value) })} />
        <label>Skip titles containing, one per line</label>
        <textarea rows={3} value={s.excludeTitleKeywords.join("\n")} onChange={(e) => up({ excludeTitleKeywords: lines(e.target.value) })} />
        <label>Never show these companies, one per line</label>
        <textarea rows={2} value={s.blockedCompanies.join("\n")} onChange={(e) => up({ blockedCompanies: lines(e.target.value) })} />
      </div>

      <h2>Where</h2>
      <div className="card">
        <label><input type="checkbox" style={{ width: "auto" }} checked={s.allowRemote} onChange={(e) => up({ allowRemote: e.target.checked })} /> Include remote roles in {s.remoteCountry}</label>
        <label>On-site or hybrid locations, one per line</label>
        <textarea rows={4} value={s.locations.join("\n")} onChange={(e) => up({ locations: lines(e.target.value) })} />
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
          <div key={k}><label>{k === "fde" ? "FDE resume" : "AI Manager resume"}, pasted as text</label>
            <textarea rows={6} value={prof.resumes[k] ?? ""} onChange={(e) => setProf({ ...prof, resumes: { ...prof.resumes, [k]: e.target.value } })} /></div>
        ))}
        <label>Notes for scoring and writing: what you want, what to avoid, work authorization, notice period</label>
        <textarea rows={4} value={prof.preferences} onChange={(e) => setProf({ ...prof, preferences: e.target.value })} />
      </div>
      <button className="primary" onClick={save}>Save settings</button>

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
            <td>{c.name}</td><td className="small">{c.ats === "other" ? `${c.slug} career site` : `${c.ats}: ${c.slug}`}</td>
            <td className="small muted">{c.tracks.join(", ")}</td>
            <td><button onClick={async () => { await supabase().from("watchlist").delete().eq("id", c.id); wl.reload(); }}>Remove</button></td>
          </tr>))}</tbody></table>
    </>
  );
}
