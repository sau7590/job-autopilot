"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { supabase } from "@/lib/browser";
import { useSession } from "./hooks";

const NAV = [
  ["/", "Home"], ["/jobs", "Jobs"], ["/applications", "Applications"], ["/inbox", "Inbox"],
  ["/sources", "Search sources"], ["/easy-apply", "Easy Apply"], ["/capture", "Capture"], ["/helper", "Apply helper"], ["/insights", "Insights"], ["/settings", "Settings"],
] as const;

export function Shell({ children }: { children: ReactNode }) {
  const session = useSession();
  const path = usePathname();
  if (session === undefined) return <main className="center">Loading…</main>;
  if (!session)
    return (
      <main className="center">
        <h1>Job Autopilot</h1>
        <p className="muted">Finds, ranks and tracks jobs that fit your resume.</p>
        <button className="primary" onClick={() => supabase().auth.signInWithOAuth({ provider: "google", options: { redirectTo: location.origin } })}>
          Sign in with Google
        </button>
      </main>
    );
  return (
    <div className="shell">
      <nav>
        <strong className="brand">Job Autopilot</strong>
        {NAV.map(([href, label]) => (
          <Link key={href} href={href} className={path === href ? "active" : ""}>{label}</Link>
        ))}
        <button className="link" onClick={() => supabase().auth.signOut()}>Sign out</button>
      </nav>
      <main>{children}</main>
    </div>
  );
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="stat">
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
      {hint && <div className="muted small">{hint}</div>}
    </div>
  );
}

export const ago = (iso?: string | null) => {
  if (!iso) return "unknown";
  const h = (Date.now() - new Date(iso).getTime()) / 36e5;
  return h < 1 ? "under 1h ago" : h < 48 ? `${Math.round(h)}h ago` : `${Math.round(h / 24)}d ago`;
};
