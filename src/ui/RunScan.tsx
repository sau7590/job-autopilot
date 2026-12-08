"use client";
import { useState } from "react";
import { supabase } from "@/lib/browser";
import { scanStarted } from "@/ui/ScanProgress";

const GROUPS = [
  ["linkedin", "LinkedIn jobs"], ["indeed", "Indeed"], ["ats", "Company job boards and career sites"], ["posts", "LinkedIn hiring posts"],
] as const;

/** "Run scan now" with a box per source. Starts the scan on GitHub for you only; it takes about 5 to 15 minutes. */
export function RunScan({ compact = false }: { compact?: boolean }) {
  const [picked, setPicked] = useState<string[]>(GROUPS.map((g) => g[0]));
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true); setMsg(null);
    const { data, error } = await supabase().rpc("request_scan", { sources: picked.length === GROUPS.length ? [] : picked });
    setBusy(false);
    if (error) setMsg(/request_scan/.test(error.message) ? "The Run scan now button needs supabase/migrations/008_discovery.sql to be run first." : error.message);
    else if (data === "sent") { setMsg("Scan started. Follow it in the progress card; pages refresh on their own when it finishes."); scanStarted(); }
    else if (data === "no_token") setMsg("The scan couldn't start: the GitHub token isn't saved in Supabase yet (see 005_scan_schedule.sql).");
    else setMsg(String(data));
  };
  return (
    <div className={compact ? "row" : "card"} style={{ gap: 12, flexWrap: "wrap", alignItems: "center" }}>
      <button className="primary" disabled={busy || !picked.length} onClick={run}>{busy ? "Starting…" : "Run scan now"}</button>
      {GROUPS.map(([k, label]) => (
        <label key={k} className="small" style={{ display: "inline-flex", gap: 4, alignItems: "center" }}>
          <input type="checkbox" checked={picked.includes(k)} onChange={(e) => setPicked(e.target.checked ? [...picked, k] : picked.filter((x) => x !== k))} />
          {label}
        </label>
      ))}
      {msg && <div className="small" style={{ flexBasis: "100%" }}>{msg}</div>}
    </div>
  );
}
