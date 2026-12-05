import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Job, SearchSettings, WatchCompany } from "@/lib/types";
import type { Connection } from "@/agents/referrals";
import type { ScanResult } from "@/agents/orchestrator";
import { DEFAULT_SETTINGS } from "@/config/defaults";

/** Service-role client for the background worker only. Never shipped to the browser. */
export function serviceClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
  return createClient(url, key, { auth: { persistSession: false } });
}

export interface UserContext {
  userId: string;
  settings: SearchSettings;
  resumes: Record<string, string>;
  preferences: string;
  watchlist: WatchCompany[];
  connections: Connection[];
  seenIds: Set<string>;
  feedback: { title: string; company: string; verdict: "good" | "bad"; note?: string }[];
}

export async function loadUsers(db: SupabaseClient): Promise<UserContext[]> {
  const { data: profiles, error } = await db.from("profiles").select("user_id, settings, resumes, preferences");
  if (error) throw error;
  const out: UserContext[] = [];
  for (const p of profiles ?? []) {
    const [wl, conns, seen, fb] = await Promise.all([
      db.from("watchlist").select("name, ats, slug, tracks").eq("user_id", p.user_id).eq("enabled", true),
      db.from("connections").select("first_name, last_name, url, company, position").eq("user_id", p.user_id),
      db.from("jobs").select("id").eq("user_id", p.user_id).gte("first_seen_at", new Date(Date.now() - 60 * 864e5).toISOString()),
      db.from("jobs").select("title, company, feedback, feedback_note").eq("user_id", p.user_id).not("feedback", "is", null).order("status_at", { ascending: false }).limit(20),
    ]);
    out.push({
      userId: p.user_id,
      settings: { ...DEFAULT_SETTINGS, ...(p.settings ?? {}) },
      resumes: p.resumes ?? {},
      preferences: p.preferences ?? "",
      watchlist: (wl.data ?? []) as WatchCompany[],
      connections: (conns.data ?? []).map((c) => ({ firstName: c.first_name, lastName: c.last_name, url: c.url, company: c.company, position: c.position })),
      seenIds: new Set((seen.data ?? []).map((r) => r.id)),
      feedback: (fb.data ?? []).map((r) => ({ title: r.title, company: r.company, verdict: r.feedback, note: r.feedback_note ?? undefined })),
    });
  }
  return out;
}

export function jobRow(userId: string, j: Job) {
  return {
    user_id: userId, id: j.id, source: j.source, title: j.title, company: j.company, location: j.location, remote: j.remote,
    url: j.url, apply_url: j.applyUrl, description: j.description.slice(0, 20000), posted_at: j.postedAt ?? null,
    salary_min: j.salaryMin ?? null, salary_max: j.salaryMax ?? null, ats: j.ats ?? null, easy_apply: j.easyApply ?? null,
  };
}

export async function saveScan(db: SupabaseClient, userId: string, r: ScanResult, threshold: number) {
  const rows = r.scored.map((s) => ({
    ...jobRow(userId, s.job),
    score: s.score, grade: s.grade, track: s.track, reasons: s.reasons, matched_skills: s.matchedSkills,
    missing_skills: s.missingSkills, seniority_fit: s.seniorityFit, work_auth_flag: s.workAuthFlag, summary: s.summary,
    referral_names: s.referrals.map((c) => `${c.firstName} ${c.lastName} (${c.position})`),
    status: r.autoApproved.includes(s.jobId) ? "approved" : s.score >= threshold ? "new" : "archived",
    status_at: new Date().toISOString(),
  }));
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await db.from("jobs").upsert(rows.slice(i, i + 200), { onConflict: "user_id,id", ignoreDuplicates: true });
    if (error) throw error;
  }
  const { error } = await db.from("scan_runs").insert({
    user_id: userId, started_at: r.startedAt, finished_at: new Date().toISOString(), fetched: r.fetched, after_dedupe: r.afterDedupe,
    new_jobs: r.newJobs, passed_rules: r.passedRules, scored: r.scored.length, auto_approved: r.autoApproved.length,
    dropped: r.dropped, source_logs: r.logs,
  });
  if (error) throw error;
}
