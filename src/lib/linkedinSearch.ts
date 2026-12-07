import type { EasyApplySearch, SearchSettings } from "./types";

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

/** The LinkedIn URL for one saved search, always limited to Easy Apply. */
export function easyApplySearchUrl(x: EasyApplySearch): string {
  const p = new URLSearchParams({ keywords: x.keywords.trim() });
  if (x.location.trim()) p.set("location", x.location.trim());
  if (x.location.trim() && x.distance) p.set("distance", String(x.distance));
  p.set("f_AL", "true");
  if (x.postedWithinHours) p.set("f_TPR", `r${Math.round(x.postedWithinHours * 3600)}`);
  if (x.workplace) p.set("f_WT", x.workplace);
  if (x.jobTypes.length) p.set("f_JT", x.jobTypes.join(","));
  if (x.experience.length) p.set("f_E", x.experience.join(","));
  return `https://www.linkedin.com/jobs/search/?${p.toString().replace(/\+/g, "%20")}`;
}

/** Plain-words label, e.g. "Forward Deployed Engineer · Plano, TX (50 mi) · past week · full-time". */
export function easyApplySearchLabel(x: EasyApplySearch): string {
  const age = x.postedWithinHours <= 24 ? "past 24 hours" : x.postedWithinHours <= 72 ? "past 3 days" : x.postedWithinHours <= 168 ? "past week" : "past month";
  const types: Record<string, string> = { F: "full-time", C: "contract", P: "part-time", T: "temporary" };
  const wt: Record<string, string> = { "1": "on-site", "2": "remote", "3": "hybrid" };
  return [x.keywords, x.location ? `${x.location}${x.distance ? ` (${x.distance} mi)` : ""}` : "anywhere", wt[x.workplace], age, x.jobTypes.map((t) => types[t] ?? t).join("/")]
    .filter(Boolean).join(" · ");
}

/** Every title against every place, plus remote: a starting set of saved searches. */
export function searchesFromTitles(s: S, base: Partial<EasyApplySearch> = {}): EasyApplySearch[] {
  const out: EasyApplySearch[] = [];
  const mk = (keywords: string, location: string, workplace: EasyApplySearch["workplace"], distance: number): EasyApplySearch => ({
    id: Math.random().toString(36).slice(2, 10), keywords, location, distance, workplace, jobTypes: ["F"], experience: [], postedWithinHours: 168, enabled: true, ...base,
  });
  for (const t of linkedinTitles(s)) {
    for (const place of linkedinPlaces(s)) out.push(mk(t, place === DFW_METRO ? "Plano, TX" : place, "", place === DFW_METRO ? 50 : 25));
    if (s.allowRemote) out.push(mk(t, s.remoteCountry, "2", 0));
  }
  return out;
}
