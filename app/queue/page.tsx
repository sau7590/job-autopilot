"use client";
import { useState } from "react";
import { api, supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { ago } from "@/ui/Shell";
import type { Tailored } from "@/agents/tailor";

type QJob = {
  id: string; title: string; company: string; location: string; remote: boolean; url: string; apply_url: string; source: string; ats: string;
  easy_apply: boolean; posted_at: string; first_seen_at: string; salary_min: number | null; salary_max: number | null; score: number; grade: string;
  track: string; reasons: string[]; matched_skills: string[]; missing_skills: string[]; work_auth_flag: boolean; summary: string;
  referral_names: string[]; status: string; tailored: Tailored | null;
};

const money = (n: number | null) => (n ? `$${Math.round(n / 1000)}k` : "");

export default function Queue() {
  const [tab, setTab] = useState<"new" | "approved" | "snoozed" | "skipped">("new");
  const [busy, setBusy] = useState<string | null>(null);
  const [minGrade, setMinGrade] = useState("C");
  const { data, reload } = useData(
    () => supabase().from("jobs").select("*").eq("status", tab).order("score", { ascending: false }).limit(150),
    [tab],
  );
  const jobs = ((data as QJob[] | null) ?? []).filter((j) => j.grade <= minGrade);

  const setStatus = async (j: QJob, status: string, feedback?: "good" | "bad") => {
    await supabase().from("jobs").update({ status, status_at: new Date().toISOString(), ...(feedback ? { feedback } : {}) }).eq("id", j.id);
    reload();
  };
  const approve = async (j: QJob) => {
    setBusy(j.id);
    try { await api("/api/tailor", { jobId: j.id }); await reload(); } finally { setBusy(null); }
  };
  const applied = async (j: QJob) => { await api("/api/applied", { jobId: j.id }); reload(); };

  return (
    <>
      <h1>Approval queue</h1>
      <p className="muted">Approve to get a tailored summary, bullets, cover note and answers. Thumbs up or down teaches the scorer your taste.</p>
      <div className="row" style={{ margin: "12px 0" }}>
        {(["new", "approved", "snoozed", "skipped"] as const).map((t) => (
          <button key={t} className={tab === t ? "primary" : ""} onClick={() => setTab(t)}>{t[0].toUpperCase() + t.slice(1)}</button>
        ))}
        <span className="muted" style={{ marginLeft: "auto" }}>Show grade</span>
        <select value={minGrade} onChange={(e) => setMinGrade(e.target.value)} style={{ width: 110 }}>
          <option value="A">A only</option><option value="B">B and up</option><option value="C">C and up</option><option value="F">All</option>
        </select>
      </div>
      {jobs.length === 0 && <div className="card muted">Nothing here yet.</div>}
      {jobs.map((j) => (
        <div className="card" key={j.id} id={j.id}>
          <div className="row">
            <span className={`pill grade-${j.grade}`}>{j.grade} · {j.score}</span>
            <strong>{j.title}</strong><span>at {j.company}</span>
            <span className="muted small">{j.remote ? "Remote" : j.location} · {money(j.salary_min)}{j.salary_max ? `–${money(j.salary_max)}` : ""} · posted {ago(j.posted_at)} · via {j.source}{j.easy_apply ? " · LinkedIn Easy Apply" : ""}</span>
          </div>
          <p>{j.summary}</p>
          <ul className="small">{j.reasons?.map((r) => <li key={r}>{r}</li>)}</ul>
          <div className="small">
            <span className="ok">Matches: {j.matched_skills?.join(", ") || "none listed"}</span><br />
            <span className="muted">Gaps: {j.missing_skills?.join(", ") || "none"}</span>
            {j.work_auth_flag && <><br /><span className="err">Check work authorization or sponsorship terms.</span></>}
            {j.referral_names?.length > 0 && <><br /><strong>Ask for a referral:</strong> {j.referral_names.join("; ")}</>}
            <br /><span className="muted">Resume: {j.track === "ai_manager" ? "AI Manager" : "FDE"}</span>
          </div>
          {j.tailored && (
            <details className="card" open>
              <summary><strong>Tailored for this job</strong></summary>
              <p><strong>{j.tailored.headline}</strong></p>
              <p>{j.tailored.summary}</p>
              <ul>{j.tailored.bullets.map((b) => <li key={b.text}>{b.text}</li>)}</ul>
              <label>Cover note</label><textarea readOnly rows={6} value={j.tailored.cover_note} />
              {j.tailored.answers.map((a) => (<div key={a.question}><label>{a.question}</label><textarea readOnly rows={3} value={a.answer} /></div>))}
            </details>
          )}
          <div className="row" style={{ marginTop: 10 }}>
            {tab !== "approved" && <button className="primary" disabled={busy === j.id} onClick={() => approve(j)}>{busy === j.id ? "Tailoring…" : "Approve"}</button>}
            <a href={j.apply_url || j.url} target="_blank" rel="noreferrer"><button>Open application</button></a>
            {tab === "approved" && <button className="primary" onClick={() => applied(j)}>I submitted it</button>}
            {tab !== "skipped" && <button onClick={() => setStatus(j, "skipped", "bad")}>Skip 👎</button>}
            {tab === "new" && <button onClick={() => setStatus(j, "snoozed")}>Snooze</button>}
            {tab === "new" && <button onClick={() => supabase().from("jobs").update({ feedback: "good" }).eq("id", j.id).then(reload)}>👍</button>}
          </div>
        </div>
      ))}
    </>
  );
}
