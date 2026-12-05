"use client";
import { supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { ago } from "@/ui/Shell";

const STAGES = ["applied", "recruiter_reply", "assessment", "interview", "offer", "rejected", "withdrawn", "ghosted"];
type App = { id: number; company: string; title: string; applied_at: string; method: string; resume_version: string; stage: string; stage_at: string; next_step: string | null; follow_up_on: string | null };
type Mail = { id: string; application_id: number; subject: string; label: string; received_at: string };

export default function Applications() {
  const apps = useData(() => supabase().from("applications").select("*").order("stage_at", { ascending: false }));
  const mails = useData(() => supabase().from("emails").select("id, application_id, subject, label, received_at").not("application_id", "is", null).order("received_at"));
  const list = (apps.data as App[] | null) ?? [];
  const byApp = new Map<number, Mail[]>();
  for (const m of (mails.data as Mail[] | null) ?? []) byApp.set(m.application_id, [...(byApp.get(m.application_id) ?? []), m]);
  const due = list.filter((a) => a.follow_up_on && a.follow_up_on <= new Date().toISOString().slice(0, 10) && a.stage === "applied");

  const setStage = async (a: App, stage: string) => {
    await supabase().from("applications").update({ stage, stage_at: new Date().toISOString() }).eq("id", a.id);
    apps.reload();
  };

  return (
    <>
      <h1>Applications</h1>
      <p className="muted">Stages move automatically when the Gmail connector sees a reply. You can also change them here.</p>
      <div className="grid" style={{ margin: "12px 0" }}>
        {STAGES.slice(0, 6).map((s) => (
          <div className="stat" key={s}><div className="stat-value">{list.filter((a) => a.stage === s).length}</div><div className="stat-label">{s.replace("_", " ")}</div></div>
        ))}
      </div>
      {due.length > 0 && <div className="card"><strong>Follow-ups due:</strong> {due.map((a) => `${a.title} at ${a.company}`).join("; ")}</div>}
      <table>
        <thead><tr><th>Role</th><th>Applied</th><th>Stage</th><th>Emails</th><th>Next step</th></tr></thead>
        <tbody>
          {list.map((a) => (
            <tr key={a.id}>
              <td><strong>{a.title}</strong><br />{a.company}<br /><span className="muted small">{a.resume_version === "ai_manager" ? "AI Manager" : "FDE"} resume · {a.method}</span></td>
              <td className="muted">{ago(a.applied_at)}</td>
              <td>
                <select value={a.stage} onChange={(e) => setStage(a, e.target.value)}>{STAGES.map((s) => <option key={s} value={s}>{s.replace("_", " ")}</option>)}</select>
                <div className="muted small">since {ago(a.stage_at)}</div>
              </td>
              <td className="small">{(byApp.get(a.id) ?? []).map((m) => <div key={m.id}><span className="pill">{m.label}</span> {m.subject}</div>)}</td>
              <td className="small">{a.next_step}{a.follow_up_on ? <div className="muted">by {a.follow_up_on}</div> : null}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
