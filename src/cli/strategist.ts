/** Weekly Role Strategist run for every user (see .github/workflows/strategist.yml). */
import { makeClaude } from "@/lib/claude";
import { buildStats, recommend } from "@/agents/strategist";
import { loadUsers, serviceClient } from "@/lib/store";

async function main() {
  const db = serviceClient();
  const claude = makeClaude();
  for (const u of await loadUsers(db)) {
    const since = new Date(Date.now() - 30 * 864e5).toISOString();
    const [{ data: jobs }, { data: apps }] = await Promise.all([
      db.from("jobs").select("title, company, score, status, missing_skills").eq("user_id", u.userId).not("status", "in", "(filtered,pending)").gte("first_seen_at", since),
      db.from("applications").select("title, stage").eq("user_id", u.userId),
    ]);
    if (!jobs?.length) continue;
    const stats = buildStats(jobs, apps ?? [], u.settings.tracks.flatMap((t) => t.titles), u.watchlist.map((c) => c.name));
    const resumeSummary = Object.values(u.resumes).join("\n\n").slice(0, 6000);
    const out = await recommend(claude, stats, resumeSummary);
    if (!out?.suggestions.length) continue;
    await db.from("strategy_suggestions").insert(out.suggestions.map((s) => ({ user_id: u.userId, ...s })));
    console.log(`user ${u.userId}: ${out.suggestions.length} suggestions`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
