import { createHash } from "node:crypto";
import { z } from "zod";
import { careersPages } from "@/lib/boards";
import { looksRemote, stripHtml, type Fetcher } from "@/lib/http";
import { structured, type ClaudeClient } from "@/lib/claude";
import type { Job, WatchCompany } from "@/lib/types";

/**
 * Jobs from a company's own careers page, for companies with no free job board feed. Two free steps first:
 *  1. schema.org JobPosting data that many careers pages embed for Google Jobs (exact titles, dates, places);
 *  2. if there is none, Claude (Haiku) reads the page's job links, but only when the page changed since it last
 *     read it, so an unchanged page costs nothing.
 */

type Item = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");

function postings(node: unknown, out: Item[] = []): Item[] {
  if (Array.isArray(node)) node.forEach((n) => postings(n, out));
  else if (node && typeof node === "object") {
    const o = node as Item;
    const t = o["@type"];
    if (t === "JobPosting" || (Array.isArray(t) && t.includes("JobPosting"))) out.push(o);
    if (o["@graph"]) postings(o["@graph"], out);
    if (o.itemListElement) postings(o.itemListElement, out);
    if (o.item) postings(o.item, out);
  }
  return out;
}

function placeOf(p: Item): string {
  const locs = ([] as unknown[]).concat(p.jobLocation ?? []);
  const parts = locs.map((l) => {
    const a = (l as Item)?.address as Item | undefined;
    if (!a) return str((l as Item)?.name);
    return [str(a.addressLocality), str(a.addressRegion), str(typeof a.addressCountry === "object" ? (a.addressCountry as Item).name : a.addressCountry)].filter(Boolean).join(", ");
  }).filter(Boolean);
  const remoteIn = ([] as unknown[]).concat(p.applicantLocationRequirements ?? []).map((r) => str((r as Item)?.name)).filter(Boolean);
  return [...parts, ...remoteIn.map((r) => `Remote (${r})`)].join("; ");
}

/** schema.org JobPosting entries in a page's JSON-LD blocks. */
export function jobsFromJsonLd(html: string, pageUrl: string, company: WatchCompany): Job[] {
  const out: Job[] = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data: unknown;
    try { data = JSON.parse(m[1].trim()); } catch { continue; }
    for (const p of postings(data)) {
      const title = str(p.title);
      if (!title) continue;
      const url = str(p.url) || pageUrl;
      const location = placeOf(p);
      const id = str((p.identifier as Item)?.value) || str(p.identifier) || url + "#" + title;
      out.push({
        id: `career_pages:${company.slug}:${createHash("sha1").update(id).digest("hex").slice(0, 16)}`,
        source: "career_pages", sourceId: id, title, company: company.name, location,
        remote: str(p.jobLocationType).toUpperCase() === "TELECOMMUTE" || looksRemote(location, title),
        url, applyUrl: url, description: stripHtml(str(p.description)).slice(0, 20000),
        postedAt: str(p.datePosted) || undefined,
        employmentType: ([] as unknown[]).concat(p.employmentType ?? []).map(str).filter(Boolean).join(", ") || undefined,
        ruleId: "career_sites",
      });
    }
  }
  return out;
}

/** The page's links with their text, absolute URLs, de-duplicated: what Claude reads when there's no JobPosting data. */
export function linkList(html: string, baseUrl: string, max = 400): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const text = stripHtml(m[2]).slice(0, 140);
    if (text.length < 4) continue;
    let href: string;
    try { href = new URL(m[1], baseUrl).toString(); } catch { continue; }
    if (!/^https?:/.test(href) || seen.has(href)) continue;
    seen.add(href);
    lines.push(`${text} | ${href}`);
    if (lines.length >= max) break;
  }
  return lines.join("\n");
}

export const ExtractSchema = z.object({
  jobs: z.array(z.object({
    title: z.string(), url: z.string(), location: z.string().describe("As shown, or empty"),
  })).describe("Only real job openings listed on the page; empty when the page lists none"),
});

/** Claude reads the links of a careers page and returns the job openings among them. */
export function claudeExtractor(client: ClaudeClient, model = process.env.SCORER_MODEL) {
  return async (company: string, pageUrl: string, links: string) => {
    const r = await structured(client, {
      schema: ExtractSchema, model, effort: "low", maxTokens: 6000,
      system: "You read a company's careers page as a list of 'link text | URL' lines and return the job openings among them: title, absolute URL, location if shown. Ignore navigation, blog, benefits, team and category links. Never invent openings.",
      user: `Company: ${company}\nPage: ${pageUrl}\n\n${links}`,
    });
    return r?.jobs ?? [];
  };
}
export type Extractor = ReturnType<typeof claudeExtractor>;

/** What the scan remembers about each careers page, so an unchanged page is not read by Claude again. */
export interface PageCache { careersUrl?: string | null; pageHash?: string | null; pageJobs?: Job[] | null }

export interface CareerSiteResult { jobs: Job[]; careersUrl: string | null; pageHash: string | null; method: "jsonld" | "claude" | "cached" | "none" }

/** Reads one company's careers page (the remembered one, or the usual addresses) and returns its openings. */
export async function readCareerSite(company: WatchCompany, cache: PageCache, f: Fetcher = fetch, extract?: Extractor): Promise<CareerSiteResult> {
  const tries = cache.careersUrl ? [cache.careersUrl] : careersPages(company.slug);
  for (const url of tries) {
    let html: string, finalUrl: string;
    try {
      const res = await f(url, { redirect: "follow", signal: AbortSignal.timeout(15000), headers: { "user-agent": "Mozilla/5.0 (compatible; JobAutopilot/1.0)" } });
      if (!res.ok) continue;
      html = (await res.text()).slice(0, 3_000_000);
      finalUrl = res.url || url;
    } catch { continue; }
    const fromLd = jobsFromJsonLd(html, finalUrl, company);
    const links = linkList(html, finalUrl);
    const hash = createHash("sha1").update(fromLd.length ? fromLd.map((j) => j.id).join() : links).digest("hex");
    if (fromLd.length) return { jobs: fromLd, careersUrl: url, pageHash: hash, method: "jsonld" };
    if (!links) continue;
    if (cache.pageHash === hash && cache.pageJobs) return { jobs: cache.pageJobs, careersUrl: url, pageHash: hash, method: "cached" };
    if (!extract) return { jobs: [], careersUrl: url, pageHash: null, method: "none" };
    const found = await extract(company.name, finalUrl, links);
    const jobs: Job[] = found.filter((j) => j.title && /^https?:/.test(j.url)).map((j) => ({
      id: `career_pages:${company.slug}:${createHash("sha1").update(j.url).digest("hex").slice(0, 16)}`,
      source: "career_pages", sourceId: j.url, title: j.title, company: company.name, location: j.location ?? "",
      remote: looksRemote(j.location, j.title), url: j.url, applyUrl: j.url, description: "", ruleId: "career_sites",
    }));
    return { jobs, careersUrl: url, pageHash: hash, method: "claude" };
  }
  return { jobs: [], careersUrl: null, pageHash: null, method: "none" };
}

/** Fills in a careers-page job's description and posted date from its own page (JobPosting data, or the page text). */
export async function enrichFromPage(job: Job, f: Fetcher = fetch): Promise<Job> {
  try {
    const res = await f(job.url, { redirect: "follow", signal: AbortSignal.timeout(15000), headers: { "user-agent": "Mozilla/5.0 (compatible; JobAutopilot/1.0)" } });
    if (!res.ok) return job;
    const html = (await res.text()).slice(0, 3_000_000);
    const ld = jobsFromJsonLd(html, job.url, { name: job.company, ats: "other", slug: "x", tracks: [] })[0];
    if (ld) return { ...job, description: ld.description || job.description, postedAt: ld.postedAt ?? job.postedAt, location: job.location || ld.location, employmentType: ld.employmentType ?? job.employmentType, remote: job.remote || ld.remote };
    const body = html.replace(/<(script|style|nav|header|footer)[\s\S]*?<\/\1>/gi, " ");
    return { ...job, description: stripHtml(body).slice(0, 12000) };
  } catch { return job; }
}
