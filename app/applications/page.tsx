"use client";
import Link from "next/link";
import { useState } from "react";
import { saveBlob, supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { ago } from "@/ui/Shell";
import { InboxView } from "@/ui/InboxView";
import { ApplyTools } from "@/ui/ApplyTools";
import { sourceLabel } from "@/lib/labels";

const STAGES = ["applied", "recruiter_reply", "assessment", "interview", "offer", "rejected", "withdrawn", "ghosted"];
const METHOD: Record<string, string> = { assisted: "You marked it applied", manual: "Added by hand", helper_fill: "Form helper", auto_submit: "Auto-submitted", email_detected: "Found in your inbox" };
type App = {
  id: number; job_id: string; company: string; title: string; applied_at: string; method: string; resume_version: string | null; stage: string; stage_at: string;
  next_step: string | null; follow_up_on: string | null; confirmed_at: string | null; confirmation_subject: string | null;
};
type Mail = { id: string; application_id: number; subject: string; label: string; received_at: string };

export default function Applications() {
  const apps = useData(() => supabase().from("applications").select("*").order("applied_at", { ascending: false }));
  const mails = useData(() => supabase().from("emails").select("id, application_id, subject, label, received_at").not("application_id", "is", null).order("received_at"));
  const [toast, setToast] = useState<{ text: string; undo?: () => Promise<void> } | null>(null);
  const [show, setShow] = useState<"all" | "confirmed" | "unconfirmed">("all");
  const list = (apps.data as App[] | null) ?? [];
  const byApp = new Map<number, Mail[]>();
  for (const m of (mails.data as Mail[] | null) ?? []) byApp.set(m.application_id, [...(byApp.get(m.application_id) ?? []), m]);
  const today = new Date().toISOString().slice(0, 10);
  const due = list.filter((a) => a.follow_up_on && a.follow_up_on <= today && a.stage === "applied");
  const shown = list.filter((a) => show === "all" || (show === "confirmed" ? !!a.confirmed_at : !a.confirmed_at));

  const setStage = async (a: App, stage: string) => {
    await supabase().from("applications").update({ stage, stage_at: new Date().toISOString() }).eq("id", a.id);
    apps.reload();
  };
  /** Removes an application added by mistake and puts its job back in Approved. Undo restores it. */
  const remove = async (a: App) => {
    const { id: _id, ...row } = a;
    await supabase().from("applications").delete().eq("id", a.id);
    await supabase().from("jobs").update({ status: "approved", status_at: new Date().toISOString() }).eq("id", a.job_id);
    apps.reload();
    setToast({ text: `Removed “${a.title}” at ${a.company}. The job is back in Approved.`, undo: async () => {
      await supabase().from("applications").insert(row);
      await supabase().from("jobs").update({ status: "applied", status_at: a.applied_at }).eq("id", a.job_id);
      apps.reload();
      setToast({ text: "Restored." });
    } });
  };
  const exportCsv = () => {
    const head = ["Company", "Role", "Applied on", "How", "Confirmed by email", "Confirmation subject", "Stage", "Stage since", "Next step", "Follow up by", "Resume"];
    const cell = (v: unknown) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const rows = shown.map((a) => [a.company, a.title, a.applied_at.slice(0, 10), METHOD[a.method] ?? a.method, a.confirmed_at?.slice(0, 10) ?? "no", a.confirmation_subject,
      a.stage.replace("_", " "), a.stage_at.slice(0, 10), a.next_step, a.follow_up_on, a.resume_version === "ai_manager" ? "AI Manager" : a.resume_version ? "FDE" : ""].map(cell).join(","));
    saveBlob(new Blob(["﻿" + [head.join(","), ...rows].join("\r\n")], { type: "text/csv;charset=utf-8" }), `applications-${today}.csv`);
  };

  return (
    <>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <div>
          <h1>Applications &amp; Inbox</h1>
          <p className="muted">
            <span className="badge-ok">Confirmed</span> means a confirmation email (for example “Thanks for applying” or LinkedIn’s “Your application was sent”) reached your job inbox.
            Stages move by themselves when replies arrive, and you can change them here too.
          </p>
        </div>
        <button onClick={exportCsv}>Export to CSV</button>
      </div>
      <div className="grid" style={{ margin: "12px 0" }}>
        <div className="stat"><div className="stat-value">{list.length}</div><div className="stat-label">applied</div></div>
        <div className="stat"><div className="stat-value">{list.filter((a) => a.confirmed_at).length}</div><div className="stat-label">confirmed by email</div></div>
        {["recruiter_reply", "assessment", "interview", "offer", "rejected"].map((s) => (
          <div className="stat" key={s}><div className="stat-value">{list.filter((a) => a.stage === s).length}</div><div className="stat-label">{s.replace("_", " ")}</div></div>
        ))}
      </div>
      <div className="cc-grid">
        <Breakdown title="By source" rows={tally(list, (a) => sourceLabel(a.job_id.split(":")[0]))} />
        <Breakdown title="By resume" rows={tally(list, (a) => (a.resume_version === "ai_manager" ? "AI Manager" : a.resume_version ? "FDE" : "Not recorded"))} />
        <Breakdown title="By week applied" rows={tally(list, (a) => weekOf(a.applied_at)).sort((x, y) => (x[0] < y[0] ? 1 : -1)).slice(0, 8)} />
      </div>
      {due.length > 0 && <div className="card"><strong>Follow-ups due:</strong> {due.map((a) => `${a.title} at ${a.company}`).join("; ")}</div>}
      <div className="tabs">
        {(["all", "confirmed", "unconfirmed"] as const).map((k) => (
          <button key={k} className={show === k ? "tab active" : "tab"} onClick={() => setShow(k)}>{k === "all" ? "All" : k === "confirmed" ? "Confirmed" : "Waiting for confirmation"}</button>
        ))}
      </div>
      <div className="table-wrap"><table>
        <thead><tr><th>Role</th><th>Applied</th><th>Proof</th><th>Stage</th><th>Emails</th><th>Next step</th><th></th></tr></thead>
        <tbody>
          {shown.length === 0 && <tr><td colSpan={7} className="muted">No applications here yet. Open a job in the <Link href="/">Command Center</Link>, apply, then press “I applied”.</td></tr>}
          {shown.map((a) => (
            <tr key={a.id}>
              <td><strong>{a.title}</strong><br />{a.company}<br /><span className="muted small">{METHOD[a.method] ?? a.method}{a.resume_version ? ` · ${a.resume_version === "ai_manager" ? "AI Manager" : "FDE"} resume` : ""}</span></td>
              <td className="muted">{ago(a.applied_at)}</td>
              <td className="small">{a.confirmed_at
                ? <><span className="badge-ok">✓ Confirmed</span><div className="muted">{a.confirmation_subject}</div></>
                : <span className="badge-wait">Waiting for confirmation email</span>}</td>
              <td>
                <select value={a.stage} onChange={(e) => setStage(a, e.target.value)}>{STAGES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}</select>
                <div className="muted small">since {ago(a.stage_at)}</div>
              </td>
              <td className="small">{(byApp.get(a.id) ?? []).map((m) => <div key={m.id}><span className="pill">{m.label}</span> {m.subject}</div>)}</td>
              <td className="small">{a.next_step}{a.follow_up_on ? <div className="muted">by {a.follow_up_on}</div> : null}</td>
              <td><button className="link-inline" onClick={() => remove(a)} title="Added by mistake? Remove it and put the job back in Approved.">Remove</button></td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <h2>Inbox</h2>
      <InboxView />
      <ApplyTools />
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

function tally<T>(list: T[], key: (t: T) => string): [string, number][] {
  const m = new Map<string, number>();
  for (const x of list) m.set(key(x), (m.get(key(x)) ?? 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]);
}
/** Monday of the week, as "Dec 1". */
function weekOf(iso: string): string {
  const d = new Date(iso); d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
function Breakdown({ title, rows }: { title: string; rows: [string, number][] }) {
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return (
    <div className="card"><strong>{title}</strong>
      {rows.length ? <div className="hbars" style={{ marginTop: 8 }}>{rows.map(([k, n]) => (
        <div key={k} style={{ display: "contents" }}><span>{/^\d{4}-/.test(k) ? `Week of ${new Date(k + "T12:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" })}` : k}</span>
          <div><div className="bar" style={{ width: `${(100 * n) / max}%` }} title={`${k}: ${n}`} /></div><strong>{n}</strong></div>
      ))}</div> : <p className="small muted">No applications yet.</p>}
    </div>
  );
}
