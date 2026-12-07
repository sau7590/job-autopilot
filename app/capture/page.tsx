"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/browser";
import { bookmarkletSource, type CapturePayload } from "@/lib/capture";

type Result = { found: number; kept: number; filtered: number; titles: string[] };

/**
 * Capture a job search page: the bookmarklet reads the job cards already on a search page in your own browser
 * (LinkedIn, Indeed, and others) and opens this page with them. No password or sign-in is shared with the app.
 */
export default function Capture() {
  const [payload, setPayload] = useState<CapturePayload | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const href = useMemo(() => (typeof window === "undefined" ? "#" : bookmarkletSource(window.location.origin)), []);

  useEffect(() => {
    const raw = window.location.hash.slice(1);
    if (!raw) return;
    try { setPayload(JSON.parse(decodeURIComponent(raw))); } catch { setError("The captured page could not be read. Try the bookmark again."); }
    history.replaceState(null, "", window.location.pathname);
  }, []);

  useEffect(() => {
    if (!payload) return;
    api<Result>("/api/capture", payload).then(setResult).catch((e) => setError(String(e.message ?? e)));
  }, [payload]);

  return (
    <div>
      <h1>Capture a job search</h1>
      {payload && !result && !error && <div className="card">Saving {payload.cards.length} jobs from the page you captured…</div>}
      {error && <div className="card err">{error}</div>}
      {result && (
        <div className="card">
          <p><b>{result.found}</b> jobs read from the page. <b>{result.kept}</b> fit your filters and will be scored in the next scan
            (or open them and press Score now). {result.filtered > 0 && <>{result.filtered} did not fit your filters and are under Filtered out.</>}</p>
          <p><Link href="/?tab=pending">See them in the Command Center, Not scored yet</Link></p>
          <details><summary className="small">What was read</summary><ul className="small">{result.titles.map((t) => <li key={t}>{t}</li>)}</ul></details>
        </div>
      )}
      <h2>How to set it up (once)</h2>
      <div className="card">
        <ol>
          <li>Show your browser&apos;s bookmarks bar (Ctrl+Shift+B, or Cmd+Shift+B on a Mac).</li>
          <li>Drag this button onto the bookmarks bar: <a className="btn" href={href} onClick={(e) => e.preventDefault()}>Save jobs to Autopilot</a></li>
          <li>On LinkedIn (or Indeed), run a job search the way you normally do, for example &quot;forward deployed engineer&quot; in Dallas-Fort Worth or Remote.</li>
          <li>Click <b>Save jobs to Autopilot</b> on the bookmarks bar. This page opens and saves every job card on screen. Scroll or go to page 2 and click it again for more.</li>
        </ol>
        <p className="muted small">
          It only reads what is already on your screen: titles, companies, locations, links, and the description of the job you have open.
          It never sees your password, never clicks or scrolls for you, and runs only when you click it.
        </p>
      </div>
    </div>
  );
}
