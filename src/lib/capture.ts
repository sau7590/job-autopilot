import type { Job } from "./types";

/** One job card as the bookmarklet read it from a job search page the user has open in their own browser. */
export interface CapturedCard { id: string; url: string; lines: string[]; description?: string }
export interface CapturePayload { page: string; cards: CapturedCard[] }

const NOISE = /^(promoted|viewed|easy apply|actively (hiring|recruiting|reviewing applicants)|be an early applicant|applied|saved|new|[·•|-]|\d+ (applicants?|connections?|alumni|school alumni).*|.*(ago|reposted).*|.*works? here|with verification|response insights.*|\$[\d,.kK]+.*|.*benefits?)$/i;

/** LinkedIn's new search page repeats the title for screen readers: "Selected, Title (Verified job)". */
const cleanLine = (l: string) => l.trim().replace(/^selected,\s*/i, "").replace(/\s*\((verified job|verified)\)$/i, "").trim();

/** "Posted 3 days ago", "4 hours ago" on a card, as a date. */
export function postedFromLines(lines: string[], now = new Date()): string | undefined {
  for (const l of lines) {
    const m = String(l).match(/(\d+)\s+(minute|hour|day|week|month)s?\s+ago/i);
    if (m) {
      const unit = { minute: 6e4, hour: 36e5, day: 864e5, week: 6048e5, month: 2592e6 }[m[2].toLowerCase() as "day"];
      return new Date(now.getTime() - Number(m[1]) * unit).toISOString();
    }
  }
  return undefined;
}

/** Turns captured cards into jobs: first line is the title, then company, then location. */
export function jobsFromCapture(p: CapturePayload): Job[] {
  const out = new Map<string, Job>();
  const linkedin = /linkedin\.com/i.test(p.page);
  for (const c of p.cards ?? []) {
    const id = String(c.id ?? "").replace(/[^\w-]/g, "").slice(0, 40);
    if (!id || !c.url) continue;
    const lines = [...new Set((c.lines ?? []).map((l) => cleanLine(String(l))).filter((l) => l && l.length < 160 && !NOISE.test(l)))];
    const [title, company, location = ""] = lines;
    if (!title || !company) continue;
    const key = linkedin ? `linkedin_jobs:${id}` : `manual:${id}`;
    const description = String(c.description ?? "").slice(0, 20000);
    // The card's own "Easy Apply" label is seen evidence; a page searched with the Easy Apply filter is a strong hint.
    // A card without the label proves nothing (it may be cut off), so it stays unknown.
    const badge = linkedin && (c.lines ?? []).some((l) => /^easy apply$/i.test(String(l).trim()));
    const filtered = linkedin && /[?&]f_AL=true\b/.test(p.page);
    const easyApplySource = badge ? "search_card" as const : filtered ? "search_filter" as const : undefined;
    // LinkedIn puts "Applied" on cards of jobs you already applied to.
    const appliedOnLinkedin = linkedin && (c.lines ?? []).some((l) => /^applied(\s+\d+\s+\w+\s+ago)?$/i.test(String(l).trim()));
    out.set(key, {
      id: key,
      source: linkedin ? "linkedin_jobs" : "manual",
      sourceId: id,
      title: title.replace(/\s+with verification$/i, ""),
      company,
      location,
      remote: /\bremote\b/i.test(location),
      ...(postedFromLines(c.lines ?? []) ? { postedAt: postedFromLines(c.lines ?? []) } : {}),
      url: linkedin ? `https://www.linkedin.com/jobs/view/${id}/` : c.url,
      ...(easyApplySource ? { easyApply: true, easyApplySource, ats: "linkedin" as const } : {}),
      ...(appliedOnLinkedin ? { appliedOnLinkedin: true } : {}),
      description: description || `Saved from a job search page you had open (${title} at ${company}, ${location || "no location"}).`,
    });
  }
  return [...out.values()];
}

/**
 * The bookmarklet: run on a job search page in the user's own browser, it reads the job cards already on screen (title,
 * company, location, link) and the description of the job that is open, then opens this app's Capture page with them.
 * It reads only what the page already shows; it does not click, scroll, or sign in.
 */
export function bookmarkletSource(appUrl: string): string {
  const js = `(()=>{const cards=[];const seen=new Set();
document.querySelectorAll('a[href*="/jobs/view/"],a[href*="currentJobId="],a[href*="jk="]').forEach(a=>{
const m=a.href.match(/jobs\\/view\\/(?:[^/]*-)?(\\d+)|currentJobId=(\\d+)|jk=([\\w]+)/);if(!m)return;const id=m[1]||m[2]||m[3];if(seen.has(id))return;
const box=a.closest('li,[data-job-id],[data-occludable-job-id],.job_seen_beacon,article')||a.parentElement;if(!box)return;seen.add(id);
cards.push({id,url:a.href.split('?')[0],lines:box.innerText.split('\\n').map(s=>s.trim()).filter(Boolean).slice(0,12)});});
document.querySelectorAll('[componentkey^="job-card-component-ref-"],[data-occludable-job-id],[data-job-id]').forEach(box=>{
const id=(box.getAttribute('componentkey')||'').replace('job-card-component-ref-','')||box.getAttribute('data-occludable-job-id')||box.getAttribute('data-job-id');if(!id||!/^\\d+$/.test(id)||seen.has(id))return;seen.add(id);
cards.push({id,url:'https://www.linkedin.com/jobs/view/'+id+'/',lines:box.innerText.split('\\n').map(s=>s.trim()).filter(Boolean).slice(0,14)});});
const cur=(location.href.match(/currentJobId=(\\d+)/)||[])[1];const d=document.querySelector('.jobs-description__content,.jobs-description,#jobDescriptionText,[class*="description__text"]');
if(cur&&d){const c=cards.find(c=>c.id===cur);if(c)c.description=d.innerText.slice(0,8000);}
if(!cards.length){alert('No job cards found on this page. Open a job search results page first.');return;}
window.open(${JSON.stringify(appUrl.replace(/\/$/, "") + "/capture#")}+encodeURIComponent(JSON.stringify({page:location.href,cards})),'_blank');})();`;
  return `javascript:${encodeURIComponent(js)}`;
}
