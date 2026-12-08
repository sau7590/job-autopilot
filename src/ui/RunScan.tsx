"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/browser";
import { SCAN_CHOICES, SOURCE_GROUPS } from "@/lib/sourceGroups";
import { useData } from "@/ui/hooks";
import { SCAN_STATE_EVENT, scanStarted } from "@/ui/ScanProgress";

type Run = { started_at: string; sources_run: string[] | null; source_logs: { source: string; ok: boolean; count: number; target: string }[] | null };

const ago = (iso?: string | null) => {
  if (!iso) return "never";
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

/**
 * Scan controls: one Run button per way of finding jobs, plus Run all. Each row shows when that source last ran,
 * how many openings it read, what it costs, and whether it is switched off in Settings. One scan runs at a time.
 */
export function RunScan() {
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const runs = useData(() => supabase().from("scan_runs").select("started_at, sources_run, source_logs").order("started_at", { ascending: false }).limit(15));
  const prof = useData(() => supabase().from("profiles").select("settings").maybeSingle());
  const sources = ((prof.data as { settings?: { sources?: Record<string, boolean> } } | null)?.settings?.sources) ?? {};

  useEffect(() => {
    const on = (e: Event) => setRunning(!!(e as CustomEvent<{ running: boolean }>).detail?.running);
    window.addEventListener(SCAN_STATE_EVENT, on);
    return () => window.removeEventListener(SCAN_STATE_EVENT, on);
  }, []);

  // Per source: the newest scan where it actually ran (a log line that wasn't "skipped"), and how many openings it read.
  const last = useMemo(() => {
    const out: Record<string, { at: string; jobs: number; failed: number } | undefined> = {};
    for (const c of SCAN_CHOICES) {
      const names = new Set<string>(SOURCE_GROUPS[c.group]);
      for (const r of (runs.data as Run[] | null) ?? []) {
        const lines = (r.source_logs ?? []).filter((l) => names.has(l.source) && !l.target.startsWith("skipped"));
        if (!lines.length) continue;
        out[c.group] = { at: r.started_at, jobs: lines.reduce((a, l) => a + (l.count ?? 0), 0), failed: lines.filter((l) => !l.ok).length };
        break;
      }
    }
    return out;
  }, [runs.data]);

  const start = async (groups: string[], key: string) => {
    setBusy(key); setMsg(null);
    const { data, error } = await supabase().rpc("request_scan", { sources: groups });
    setBusy(null);
    if (error) setMsg(/unknown source/.test(error.message) ? "Running one source at a time needs supabase/migrations/015_scan_one_source.sql to be run first." : error.message);
    else if (data === "sent") { setMsg("Scan started. Follow it below; pages refresh on their own when it finishes."); scanStarted(); }
    else if (data === "no_token") setMsg("The scan couldn't start: the GitHub token isn't saved in Supabase yet (see 005_scan_schedule.sql).");
    else setMsg(String(data));
  };

  const offIn = (group: string) => SOURCE_GROUPS[group].every((k) => sources[k] === false);
  return (
    <div className="card scan-controls">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div>
          <strong>Find jobs</strong>
          <div className="small muted">Run every source, or one at a time. One scan runs at a time; a single source usually takes 1 to 6 minutes.</div>
        </div>
        <button className="primary" disabled={running || !!busy} onClick={() => start([], "all")}>{busy === "all" ? "Starting…" : running ? "Scan running…" : "Run all sources"}</button>
      </div>
      <table className="small" style={{ marginTop: 10 }}>
        <thead><tr><th>Source</th><th>Last ran</th><th>Openings read</th><th>Cost</th><th /></tr></thead>
        <tbody>
          {SCAN_CHOICES.map((c) => {
            const l = last[c.group];
            const off = offIn(c.group);
            return (
              <tr key={c.group}>
                <td><strong>{c.label}</strong><div className="muted">{c.detail}</div>{off && <div className="warn">Switched off in Settings &gt; Sources and cadence</div>}</td>
                <td>{ago(l?.at)}{l?.failed ? <div className="err">{l.failed} failed</div> : null}</td>
                <td>{l ? l.jobs.toLocaleString() : "–"}</td>
                <td className="muted">{c.cost}</td>
                <td style={{ textAlign: "right" }}>
                  <button disabled={running || !!busy || off} title={off ? "Turn it on in Settings first" : undefined} onClick={() => start([c.group], c.group)}>
                    {busy === c.group ? "Starting…" : "Run"}
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {msg && <div className="small" style={{ marginTop: 8 }}>{msg}</div>}
    </div>
  );
}
