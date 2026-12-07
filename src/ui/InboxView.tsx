"use client";
import { useState } from "react";
import { supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";
import { ago } from "@/ui/Shell";

type Mail = { id: string; from_addr: string; subject: string; snippet: string; label: string; company_guess: string; suggested_next_step: string; received_at: string; application_id: number | null };
const LABELS = ["all", "interview", "assessment", "recruiter_reply", "offer", "rejection", "confirmation", "job_alert", "other"];

/** Job mail from your Gmail, labeled. Shown on the Applications & Inbox page. */
export function InboxView() {
  const [label, setLabel] = useState("all");
  const { data } = useData(() => {
    const q = supabase().from("emails").select("*").order("received_at", { ascending: false }).limit(200);
    return label === "all" ? q : q.eq("label", label);
  }, [label]);
  const mails = (data as Mail[] | null) ?? [];
  return (
    <>
      <p className="muted">Job mail from the Gmail account where you installed the Gmail connector (it sends new job mail every 10 minutes). Simple rules label most of it and Claude labels the rest. Mail that matches an application updates it: a confirmation marks it confirmed, a reply moves its stage.</p>
      <div className="row" style={{ margin: "12px 0" }}>
        {LABELS.map((l) => <button key={l} className={l === label ? "primary" : ""} onClick={() => setLabel(l)}>{l.replace("_", " ")}</button>)}
      </div>
      {mails.length === 0 && <div className="card muted">No mail yet. Install the Gmail connector below.</div>}
      {mails.map((m) => (
        <div className="card" key={m.id}>
          <div className="row"><span className="pill">{m.label}</span><strong>{m.subject}</strong><span className="muted small">{m.from_addr} · {ago(m.received_at)}</span></div>
          <p className="small muted">{m.snippet}</p>
          {m.suggested_next_step && <div className="small"><strong>Next:</strong> {m.suggested_next_step}</div>}
          {m.company_guess && <div className="small muted">Company: {m.company_guess}{m.application_id ? " · linked to an application" : " · no matching application"}</div>}
        </div>
      ))}
    </>
  );
}
