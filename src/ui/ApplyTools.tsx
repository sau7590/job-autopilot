"use client";
import { useEffect, useState } from "react";
import { api, supabase } from "@/lib/browser";
import { ANSWER_FIELDS } from "@/lib/answerFields";
import type { SearchSettings } from "@/lib/types";

type Prof = { user_id: string; settings: Partial<SearchSettings>; inbound_secret: string };

/** Gmail connector setup and the apply helper's saved answers and key (moved here from Settings). */
export function ApplyTools() {
  const [prof, setProf] = useState<Prof | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [dirty, setDirty] = useState(false);
  const [helperKey, setHelperKey] = useState("");
  const [msg, setMsg] = useState("");
  useEffect(() => {
    supabase().from("profiles").select("user_id, settings, inbound_secret").maybeSingle().then(({ data }) => {
      if (data) { setProf(data as Prof); setAnswers((data as Prof).settings?.applicationAnswers ?? {}); }
    });
  }, []);
  if (!prof) return null;
  const saveAnswers = async () => {
    const { data } = await supabase().from("profiles").select("settings").eq("user_id", prof.user_id).single();
    const { error } = await supabase().from("profiles").update({ settings: { ...(data?.settings ?? {}), applicationAnswers: answers } }).eq("user_id", prof.user_id);
    setMsg(error ? `Not saved: ${error.message}` : "Answers saved.");
    if (!error) setDirty(false);
  };
  const origin = typeof location !== "undefined" ? location.origin : "";
  return (
    <>
      <h2>Gmail connector</h2>
      <div className="card small">
        <p>Install the connector in the Gmail account where your job mail arrives. It only sends job mail to the app (job alerts, applicant tracking systems,
          and emails about an application or interview); the rest of your inbox stays in Gmail.</p>
        <ol>
          <li>Signed in to that Gmail account, open <a href="https://script.google.com/home/projects/create" target="_blank" rel="noreferrer">script.google.com, New project</a>.</li>
          <li>Delete what&apos;s there, press <b>Copy connector script</b>, and paste. Your app address and secret are already filled in.</li>
          <li>Save, choose <b>install</b> in the function menu, press <b>Run</b>, and approve Google&apos;s prompt.</li>
        </ol>
        <button onClick={async () => {
          const src = await (await fetch("/gmail-connector.gs")).text();
          await navigator.clipboard.writeText(src.replace("https://YOUR-APP.vercel.app/api/inbound-email", `${origin}/api/inbound-email`).replace("PASTE-FROM-PORTAL", prof.inbound_secret));
          setMsg("Connector script copied. Paste it into the new Apps Script project.");
        }}>Copy connector script</button>
        <details style={{ marginTop: 8 }}><summary>Values it uses</summary>
          <label>APP_URL</label><input readOnly value={`${origin}/api/inbound-email`} />
          <label>SECRET (keep private)</label><input readOnly value={prof.inbound_secret} />
        </details>
      </div>

      <h2>Application tools</h2>
      <div className="card small">
        <p><a href="/capture"><b>Capture a search page</b></a>: save the job cards from a LinkedIn or Indeed search you ran yourself.</p>
        <p><a href="/helper"><b>Apply helper</b></a>: a Chrome extension that fills LinkedIn Easy Apply forms from the answers below and stops before Submit.</p>
        <p className="muted">The Easy Apply auto-apply page is paused while the app focuses on finding jobs. Your saved Easy Apply settings are kept.</p>
        <details>
          <summary><b>Saved answers for application forms</b></summary>
          <div className="grid2">
            {ANSWER_FIELDS.map((f) => (
              <div key={f.key}>
                <label>{f.label}</label>
                <input value={answers[f.key] ?? ""} placeholder={f.hint ?? ""} onChange={(e) => { setAnswers({ ...answers, [f.key]: e.target.value }); setDirty(true); }} />
              </div>
            ))}
          </div>
          <button className="primary" disabled={!dirty} onClick={saveAnswers} style={{ marginTop: 8 }}>Save answers</button>
          <label>Helper key</label>
          <div className="row">
            <button onClick={async () => {
              if (prof.settings.helperKeyHash && !confirm("Make a new key? The helper stops working until you paste the new key into it.")) return;
              try {
                const r = await api<{ key: string; hash: string }>("/api/helper/key", {});
                setHelperKey(r.key); setProf({ ...prof, settings: { ...prof.settings, helperKeyHash: r.hash } });
              } catch (e) { setMsg(`Key not made: ${(e as Error).message}`); }
            }}>{prof.settings.helperKeyHash ? "Make a new helper key" : "Make a helper key"}</button>
            {helperKey && <input readOnly value={helperKey} onFocus={(e) => e.target.select()} style={{ flex: 1 }} />}
          </div>
          {helperKey && <p className="muted">Copy this into the helper&apos;s options now. It is shown only once.</p>}
        </details>
      </div>
      {msg && <div className="card">{msg}</div>}
    </>
  );
}
