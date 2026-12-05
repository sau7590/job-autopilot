"use client";
import { supabase } from "@/lib/browser";
import { useData } from "@/ui/hooks";

type App = { title: string; company: string; stage: string; resume_version: string; method: string; job_id: string };
type Sug = { id: number; kind: string; value: string; rationale: string; status: string; created_at: string };

function rate(apps: App[], key: (a: App) => string) {
  const m = new Map<string, { n: number; r: number }>();
  for (const a of apps) {
    const k = key(a), e = m.get(k) ?? { n: 0, r: 0 };
    e.n++; if (!["applied", "ghosted"].includes(a.stage)) e.r++; m.set(k, e);
  }
  return [...m].sort((a, b) => b[1].n - a[1].n);
}

export default function Insights() {
  const apps = useData(() => supabase().from("applications").select("title, company, stage, resume_version, method, job_id"));
  const sugs = useData(() => supabase().from("strategy_suggestions").select("*").eq("status", "pending").order("created_at", { ascending: false }));
  const list = (apps.data as App[] | null) ?? [];
  const decide = async (s: Sug, status: "accepted" | "rejected") => {
    await supabase().from("strategy_suggestions").update({ status }).eq("id", s.id);
    if (status === "accepted" && s.kind === "company") {
      const { data: u } = await supabase().auth.getUser();
      await supabase().from("watchlist").insert({ user_id: u.user!.id, name: s.value, ats: "other", slug: s.value, tracks: ["fde", "ai_manager", "genai_architect"] });
    }
    if (status === "accepted" && (s.kind === "title" || s.kind === "keyword")) {
      const { data: p } = await supabase().from("profiles").select("settings").single();
      const settings = p?.settings ?? {};
      if (s.kind === "keyword") settings.includeKeywords = [...(settings.includeKeywords ?? []), s.value];
      else if (settings.tracks?.[0]) settings.tracks[0].titles.push(s.value);
      const { data: u2 } = await supabase().auth.getUser();
      await supabase().from("profiles").update({ settings }).eq("user_id", u2.user!.id);
    }
    sugs.reload();
  };
  const Table = ({ title, rows }: { title: string; rows: [string, { n: number; r: number }][] }) => (
    <><h2>{title}</h2><table><thead><tr><th>{title.split(" ").pop()}</th><th>Applied</th><th>Responses</th><th>Rate</th></tr></thead>
      <tbody>{rows.map(([k, e]) => <tr key={k}><td>{k}</td><td>{e.n}</td><td>{e.r}</td><td>{Math.round((100 * e.r) / e.n)}%</td></tr>)}</tbody></table></>
  );
  return (
    <>
      <h1>Insights</h1>
      <h2>Role Strategist recommendations</h2>
      <p className="muted">Each week the strategist reviews what scores well and what gets replies, and suggests titles, companies or keywords to add.</p>
      {((sugs.data as Sug[] | null) ?? []).map((s) => (
        <div className="card row" key={s.id}>
          <span className="pill">{s.kind}</span><strong>{s.value}</strong><span className="muted small" style={{ flex: 1 }}>{s.rationale}</span>
          <button className="primary" onClick={() => decide(s, "accepted")}>Add</button><button onClick={() => decide(s, "rejected")}>Dismiss</button>
        </div>
      ))}
      {(sugs.data as Sug[] | null)?.length === 0 && <div className="card muted">No pending suggestions.</div>}
      <Table title="Response rate by resume" rows={rate(list, (a) => (a.resume_version === "ai_manager" ? "AI Manager" : "FDE"))} />
      <Table title="Response rate by source" rows={rate(list, (a) => a.job_id.split(":")[0])} />
      <Table title="Response rate by title" rows={rate(list, (a) => a.title)} />
    </>
  );
}
