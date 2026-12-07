import type { SearchSettings } from "./types";

/** Dallas-Fort Worth suburbs: one metro search with a radius covers them all. */
const DFW = /^(dallas|plano|irving|frisco|fort worth|richardson|addison|westlake|las colinas|arlington|carrollton|allen|mckinney|grapevine|southlake|coppell|denton)\b/i;
export const DFW_METRO = "Dallas-Fort Worth Metroplex";

type S = Pick<SearchSettings, "tracks" | "locations" | "allowRemote" | "remoteCountry" | "linkedinEasyApplyOnly" | "linkedinPostedWithinHours" | "linkedinJobsEveryHours"> &
  Partial<Pick<SearchSettings, "linkedinTitles" | "linkedinLocations">>;

/** The titles the LinkedIn search uses: its own list, or every title in the resume tracks. */
export function linkedinTitles(s: S): string[] {
  const own = (s.linkedinTitles ?? []).map((t) => t.trim()).filter(Boolean);
  return [...new Set(own.length ? own : s.tracks.flatMap((t) => t.titles))];
}

/** The places the LinkedIn search uses; Dallas-area suburbs collapse into one metro search. */
export function linkedinPlaces(s: S): string[] {
  const own = (s.linkedinLocations ?? []).map((l) => l.trim()).filter(Boolean);
  const places = new Set<string>();
  for (const l of own.length ? own : s.locations) places.add(DFW.test(l.trim()) ? DFW_METRO : l.trim());
  return [...places];
}

export interface LinkedinSearch { title: string; place: string; remote: boolean; url: string }

/**
 * One LinkedIn job search per title and place, plus a remote search per title. These are the same searches the paid
 * daily search runs and the ones the Easy Apply page offers to open in your own browser.
 */
export function linkedinSearches(s: S, opts: { easyApplyOnly?: boolean; hours?: number } = {}): LinkedinSearch[] {
  const hours = opts.hours ?? (s.linkedinPostedWithinHours || (s.linkedinJobsEveryHours || 24) + 4);
  const easy = opts.easyApplyOnly ?? s.linkedinEasyApplyOnly;
  const tail = `&f_TPR=r${Math.round(hours * 3600)}${easy ? "&f_AL=true" : ""}`;
  const base = (title: string, loc: string) =>
    `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(title)}&location=${encodeURIComponent(loc)}${tail}`;
  const out: LinkedinSearch[] = [];
  for (const title of linkedinTitles(s)) {
    for (const place of linkedinPlaces(s)) out.push({ title, place, remote: false, url: `${base(title, place)}${place === DFW_METRO ? "&distance=50" : ""}` });
    if (s.allowRemote) out.push({ title, place: `Remote, ${s.remoteCountry}`, remote: true, url: `${base(title, s.remoteCountry)}&f_WT=2` });
  }
  return out;
}

const STOP = new Set(["and", "of", "the", "a", "an", "for", "in", "to", "&", "-", "/", ","]);
const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9+#/ ]/g, " ").split(/[\s/]+/).filter((w) => w && !STOP.has(w));

/** True when a job title contains every word of one of the search titles, in any order ("Manager, AI Engineering"). */
export function titleMatches(jobTitle: string, titles: string[]): boolean {
  const have = new Set(words(jobTitle));
  return titles.some((t) => { const need = words(t); return need.length > 0 && need.every((w) => have.has(w)); });
}

/** True when a job is remote (and remote is allowed) or sits in one of the places. */
export function placeMatches(job: { location: string | null; remote: boolean | null }, s: S): boolean {
  if (job.remote && s.allowRemote) return true;
  const loc = (job.location ?? "").toLowerCase();
  if (!loc) return false;
  const own = (s.linkedinLocations ?? []).map((l) => l.trim()).filter(Boolean);
  return (own.length ? own : s.locations).some((p) => loc.includes(p.toLowerCase().trim())) ||
    (linkedinPlaces(s).includes(DFW_METRO) && (DFW.test(loc) || /dallas-fort worth/.test(loc)));
}
