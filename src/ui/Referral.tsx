"use client";
import { useState } from "react";
import { api, apiGet } from "@/lib/browser";

type Contact = { firstName: string; lastName: string; url: string; position: string; company: string };
type Draft = { contact: string; message: string; url: string | null };

/** "Referral available" box: your connections at the company, and one-click referral messages naming the job. */
export function ReferralBox({ jobId, names }: { jobId: string; names: string[] }) {
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  if (!names.length) return null;
  const load = async () => {
    setErr(null);
    try { const r = await apiGet<{ contacts: Contact[] }>(`/api/referral-draft?jobId=${encodeURIComponent(jobId)}`); setContacts(r.contacts); setPicked(r.contacts.slice(0, 1).map((c) => c.url)); }
    catch (e) { setErr((e as Error).message); }
  };
  const draft = async () => {
    setBusy(true); setErr(null);
    try { setDrafts((await api<{ drafts: Draft[] }>("/api/referral-draft", { jobId, contactUrls: picked })).drafts); }
    catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  return (
    <div className="card referral" style={{ marginTop: 10 }}>
      <div><span className="pill grade-A">Referral available</span> <span className="small">{names.length} of your connections work here: {names.slice(0, 3).join("; ")}{names.length > 3 ? ` and ${names.length - 3} more` : ""}</span></div>
      {!contacts && <button style={{ marginTop: 8 }} onClick={load}>Draft referral message</button>}
      {contacts && (
        <div className="small" style={{ marginTop: 8 }}>
          {contacts.map((c) => (
            <label key={c.url} style={{ display: "block" }}>
              <input type="checkbox" style={{ width: "auto" }} checked={picked.includes(c.url)} disabled={!picked.includes(c.url) && picked.length >= 3}
                onChange={(e) => setPicked(e.target.checked ? [...picked, c.url] : picked.filter((u) => u !== c.url))} />{" "}
              <a href={c.url} target="_blank" rel="noreferrer">{c.firstName} {c.lastName}</a> <span className="muted">{c.position}</span>
            </label>
          ))}
          <button className="primary" style={{ marginTop: 6 }} disabled={busy || !picked.length} onClick={draft}>{busy ? "Writing…" : `Write ${picked.length > 1 ? `${picked.length} messages` : "the message"}`}</button>
        </div>
      )}
      {drafts?.map((d) => (
        <div key={d.contact} style={{ marginTop: 10 }}>
          <div className="small"><strong>To {d.contact}</strong>{d.url && <> · <a href={d.url} target="_blank" rel="noreferrer">open their profile to send</a></>}</div>
          <textarea rows={6} defaultValue={d.message} style={{ width: "100%" }} />
          <button onClick={() => navigator.clipboard?.writeText(d.message)}>Copy</button>
        </div>
      ))}
      {err && <div className="err small">{err}</div>}
    </div>
  );
}
