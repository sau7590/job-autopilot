"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/browser";
import { ago } from "@/ui/Shell";

type Status = {
  connections: number; withCompany: number; connUploaded: string | null;
  follows: number; followsUploaded: string | null;
  judged: number; candidates: number; relevant: number; fromNetwork: number; referralJobs: number;
};

const head = (q: PromiseLike<{ count: number | null }>) => Promise.resolve(q).then((r) => r.count ?? 0);

/** What the portal holds from your LinkedIn export, so you can see an upload landed and what it led to. */
export function LinkedinStatus({ reloadKey }: { reloadKey: number }) {
  const [st, setSt] = useState<Status | null>(null);
  useEffect(() => {
    (async () => {
      const db = supabase();
      const [connections, withCompany, follows, judged, candidates, relevant, fromNetwork, referralJobs, connLast, followLast] = await Promise.all([
        head(db.from("connections").select("id", { count: "exact", head: true })),
        head(db.from("connections").select("id", { count: "exact", head: true }).neq("company", "")),
        head(db.from("company_candidates").select("norm", { count: "exact", head: true }).eq("follows", true)),
        head(db.from("company_candidates").select("norm", { count: "exact", head: true }).not("judged_at", "is", null)),
        head(db.from("company_candidates").select("norm", { count: "exact", head: true })),
        head(db.from("company_candidates").select("norm", { count: "exact", head: true }).eq("relevant", true)),
        head(db.from("watchlist").select("id", { count: "exact", head: true }).in("origin", ["connections", "follows"])),
        head(db.from("jobs").select("id", { count: "exact", head: true }).in("status", ["new", "approved"]).not("referral_names", "is", null).neq("referral_names", "{}")),
        db.from("connections").select("uploaded_at").order("uploaded_at", { ascending: false }).limit(1),
        db.from("company_candidates").select("follows_uploaded_at").not("follows_uploaded_at", "is", null).order("follows_uploaded_at", { ascending: false }).limit(1),
      ]);
      setSt({ connections, withCompany, follows, judged, candidates, relevant, fromNetwork, referralJobs,
        connUploaded: connLast.data?.[0]?.uploaded_at ?? null, followsUploaded: followLast.data?.[0]?.follows_uploaded_at ?? null });
    })();
  }, [reloadKey]);
  if (!st) return <p className="small muted">Checking what is loaded…</p>;
  const line = (ok: boolean, text: string) => <div><strong className={ok ? "ok" : "err"}>{ok ? "✓" : "✗"}</strong> {text}</div>;
  return (
    <div className="small" style={{ display: "grid", gap: 4, margin: "8px 0" }}>
      {line(st.connections > 0, st.connections ? `Connections.csv: ${st.connections.toLocaleString()} connections loaded${st.connUploaded ? ` (${ago(st.connUploaded)})` : ""}, ${st.withCompany.toLocaleString()} with a current company.` : "Connections.csv not uploaded yet.")}
      {line(st.follows > 0, st.follows ? `Company Follows.csv: ${st.follows.toLocaleString()} companies you follow${st.followsUploaded ? ` (${ago(st.followsUploaded)})` : ""}.` : "Company Follows.csv not uploaded yet.")}
      {st.candidates > 0 && <div className="muted">
        Network employers checked by the scan: {st.judged.toLocaleString()} of {st.candidates.toLocaleString()} ({st.relevant.toLocaleString()} hire for AI roles; {st.fromNetwork.toLocaleString()} added to the companies we watch).
        {st.judged < st.candidates ? " Each scan checks up to 300 more." : ""} {st.referralJobs.toLocaleString()} open jobs show &quot;Referral available&quot;.
      </div>}
    </div>
  );
}
