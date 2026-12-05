/**
 * Background worker: one scan for every user. Runs every 3 hours from GitHub Actions
 * (see .github/workflows/scan.yml), so long scans are not limited by web hosting timeouts.
 * Each user's own cadence setting decides whether this run scans for them.
 */
import { runScan } from "@/agents/orchestrator";
import { Scorer } from "@/agents/scorer";
import { loadUsers, saveScan, serviceClient } from "@/lib/store";

async function main() {
  const db = serviceClient();
  const users = await loadUsers(db);
  for (const u of users) {
    const { data: last } = await db.from("scan_runs").select("started_at").eq("user_id", u.userId).order("started_at", { ascending: false }).limit(1);
    const hoursSince = last?.[0] ? (Date.now() - new Date(last[0].started_at).getTime()) / 36e5 : Infinity;
    if (hoursSince < u.settings.cadenceHours - 0.25 && !process.env.FORCE_SCAN) {
      console.log(`skip ${u.userId}: last scan ${hoursSince.toFixed(1)}h ago`);
      continue;
    }
    if (!Object.keys(u.resumes).length) {
      console.log(`skip ${u.userId}: no resume uploaded yet`);
      continue;
    }
    const scorer = new Scorer({ resumes: u.resumes, tracks: u.settings.tracks, preferences: u.preferences, feedbackExamples: u.feedback });
    const result = await runScan({
      settings: u.settings, watchlist: u.watchlist, connections: u.connections, seenIds: u.seenIds, scorer,
      apifyToken: process.env.APIFY_TOKEN, maxScoresPerScan: Number(process.env.MAX_SCORES_PER_SCAN ?? 150),
    });
    await saveScan(db, u.userId, result, u.settings.scoreThreshold);
    console.log(`user ${u.userId}: fetched ${result.fetched}, new ${result.newJobs}, scored ${result.scored.length}, A-grade ${result.scored.filter((s) => s.grade === "A").length}`);
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
