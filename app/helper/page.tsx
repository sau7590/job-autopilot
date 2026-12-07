"use client";
import Link from "next/link";
import { useState } from "react";
import { apiGet } from "@/lib/browser";

/** Install steps for the Chrome apply helper, and a button that opens the next approved LinkedIn job. */
export default function Helper() {
  const [msg, setMsg] = useState("");
  const start = async () => {
    try {
      const r = await apiGet<{ remaining: number; next: { url: string; title: string; company: string } | null }>("/api/helper/next");
      if (!r.next) return setMsg("No approved LinkedIn jobs yet. Approve some in Jobs first.");
      setMsg(`${r.remaining} approved LinkedIn jobs. Opening ${r.next.title} at ${r.next.company}…`);
      window.open(r.next.url, "_blank");
    } catch (e) { setMsg(String((e as Error).message)); }
  };
  return (
    <div>
      <h1>Apply helper for LinkedIn Easy Apply</h1>
      <div className="card" id="start">
        <p>Approve jobs in <Link href="/?tab=approved">Command Center</Link>, then press Start. Each job opens on LinkedIn. Click <b>Easy Apply</b>, and the helper fills each page from your saved answers and resume.
          Green fields were filled; yellow ones need you. Click Next on each page, check the last page, and click <b>Submit application</b> yourself.
          The helper marks the job applied and the panel&apos;s <b>Next approved job</b> button opens the next one.</p>
        <button className="primary" onClick={start}>Start: open my next approved job</button> <span className="muted small">{msg}</span>
      </div>
      <h2>Install (once, about 2 minutes)</h2>
      <div className="card">
        <ol>
          <li><a href="/apply-helper.zip" download>Download the helper</a> (version 1.5.2) and unzip it to a folder you&apos;ll keep (for example Documents\apply-helper).</li>
          <li>In Chrome, open <code>chrome://extensions</code> and turn on <b>Developer mode</b> (top right).</li>
          <li>Click <b>Load unpacked</b> and choose the unzipped folder. Pin <b>Job Autopilot Apply Helper</b> from the puzzle-piece menu.</li>
          <li>In <Link href="/settings">Settings</Link>, under <b>Applying on LinkedIn</b>, fill in your saved answers, press <b>Save settings</b>, then <b>Make a helper key</b>.</li>
          <li>Click the helper&apos;s icon in Chrome, paste the key, and press <b>Save and test</b>. It should say how many approved jobs are waiting.</li>
        </ol>
        <p className="muted small">
          The helper only works on LinkedIn job pages you open. It reads the form on your screen and types answers in; it never clicks Next or Submit, never sees your LinkedIn password,
          and sends the form&apos;s questions (not your LinkedIn data) to this app. Answers come from your saved answers first, then your resume; anything it can&apos;t back up from those is left for you.
        </p>
      </div>
    </div>
  );
}
