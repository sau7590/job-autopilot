import { makeClaude } from "@/lib/claude";
import { requireUser } from "@/lib/auth";
import { pageAll, serviceClient } from "@/lib/store";
import { contactsAt, referralRank, type Connection } from "@/agents/referrals";
import { draftReferralMessages, jobIdFrom } from "@/agents/referralDraft";

export const maxDuration = 60;

/** Your connections at a job's company (GET), or referral messages drafted for up to 3 of them (POST). */
async function contactsFor(userId: string, jobId: string) {
  const db = serviceClient();
  const { data: job } = await db.from("jobs").select("id, title, company, url, apply_url, track, summary").eq("user_id", userId).eq("id", jobId).single();
  if (!job) throw new Response("Not found", { status: 404 });
  const rows = await pageAll<{ first_name: string; last_name: string; url: string; company: string; position: string }>((a, b) =>
    db.from("connections").select("first_name, last_name, url, company, position").eq("user_id", userId).order("url").range(a, b));
  const all: Connection[] = rows.map((c) => ({ firstName: c.first_name, lastName: c.last_name, url: c.url, company: c.company, position: c.position }));
  const contacts = contactsAt(job.company, all).sort((x, y) => referralRank(y) - referralRank(x));
  return { db, job, contacts };
}

export async function GET(req: Request) {
  try {
    const userId = await requireUser(req);
    const { job, contacts } = await contactsFor(userId, new URL(req.url).searchParams.get("jobId") ?? "");
    return Response.json({ company: job.company, contacts });
  } catch (e) { if (e instanceof Response) return e; throw e; }
}

export async function POST(req: Request) {
  try {
    const userId = await requireUser(req);
    const { jobId, contactUrls } = (await req.json()) as { jobId: string; contactUrls?: string[] };
    const { db, job, contacts } = await contactsFor(userId, jobId);
    const picked = (contactUrls?.length ? contacts.filter((c) => contactUrls.includes(c.url)) : contacts).slice(0, 3);
    if (!picked.length) return new Response("No connections at this company", { status: 404 });
    const { data: profile } = await db.from("profiles").select("resumes, settings").eq("user_id", userId).single();
    const track = (profile?.settings?.tracks ?? []).find((t: { id: string }) => t.id === job.track);
    const resume = String(profile?.resumes?.[track?.resumeKey ?? job.track ?? "fde"] ?? Object.values(profile?.resumes ?? {})[0] ?? "");
    const link = job.apply_url || job.url;
    const drafts = await draftReferralMessages(makeClaude(),
      { title: job.title, company: job.company, url: link, jobId: jobIdFrom(link, job.id), track: job.track ?? "fde", summary: job.summary ?? undefined }, picked, resume);
    return Response.json({ drafts: drafts.map((d) => ({ ...d, url: picked.find((c) => `${c.firstName} ${c.lastName}`.toLowerCase() === d.contact.toLowerCase())?.url ?? null })) });
  } catch (e) { if (e instanceof Response) return e; throw e; }
}
