import { looksRemote, stripHtml } from "@/lib/http";
import type { Job } from "@/lib/types";
import { postCompanyHint, postRoleHint } from "@/agents/sources/apify";

const meta = (html: string, name: string) =>
  html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${name}["'][^>]*content=["']([^"']*)["']`, "i"))?.[1] ??
  html.match(new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${name}["']`, "i"))?.[1];

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");

type Ld = Record<string, unknown>;
function jsonLd(html: string): Ld[] {
  const out: Ld[] = [];
  for (const m of html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const v = JSON.parse(m[1]);
      for (const x of Array.isArray(v) ? v : v["@graph"] ?? [v]) out.push(x as Ld);
    } catch { /* ignore broken blocks */ }
  }
  return out;
}

/**
 * Turns any job page or LinkedIn hiring post into a Job, using the page's structured data when it has some.
 * `pasted` text (from the user) is used as the description when the page can't be read.
 */
export function jobFromPage(url: string, html: string, pasted = ""): Job {
  const ld = jsonLd(html);
  const posting = ld.find((x) => x["@type"] === "JobPosting");
  const social = ld.find((x) => x["@type"] === "SocialMediaPosting");
  const id = `manual:${Buffer.from(url.replace(/[?#].*$/, "")).toString("base64url").slice(-40)}`;
  if (posting) {
    const org = posting.hiringOrganization as Ld | undefined;
    const loc = (Array.isArray(posting.jobLocation) ? posting.jobLocation[0] : posting.jobLocation) as Ld | undefined;
    const addr = loc?.address as Ld | undefined;
    const location = [addr?.addressLocality, addr?.addressRegion].filter(Boolean).join(", ");
    const description = stripHtml(decode(String(posting.description ?? ""))) || pasted;
    return {
      id, source: "manual", sourceId: url, url, applyUrl: url,
      title: String(posting.title ?? "Job"), company: String(org?.name ?? new URL(url).hostname),
      location, remote: posting.jobLocationType === "TELECOMMUTE" || looksRemote(`${location} ${description.slice(0, 500)}`),
      description, postedAt: posting.datePosted ? String(posting.datePosted) : undefined,
    };
  }
  const text = pasted || (social?.articleBody ? String(social.articleBody) : "") || decode(meta(html, "og:description") ?? "") || stripHtml(html).slice(0, 15000);
  const title = decode(meta(html, "og:title") ?? html.match(/<title>([^<]*)<\/title>/i)?.[1] ?? "");
  const author = (social?.author as Ld | undefined)?.name;
  const role = postRoleHint(text);
  return {
    id, source: "manual", sourceId: url, url, applyUrl: url,
    title: role ? (author ? `${role} (hiring post by ${author})` : role) : title.split("|")[0].trim() || "Job from link",
    company: postCompanyHint(text) ?? title.split("|")[1]?.trim() ?? new URL(url).hostname.replace(/^www\./, ""),
    location: "", remote: looksRemote(text), description: author ? `Posted by ${author}.\n\n${text}` : text,
    postedAt: social?.datePublished ? String(social.datePublished) : undefined,
  };
}
