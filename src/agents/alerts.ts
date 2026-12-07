import { looksRemote } from "@/lib/http";
import type { Job } from "@/lib/types";
import type { IncomingEmail } from "./inbox";

/**
 * Job-alert emails (LinkedIn, Indeed, Glassdoor) sent to the job inbox, turned into jobs.
 * Free replacement for paid LinkedIn search: LinkedIn and Indeed already run the searches and email the results.
 * The emails carry title, company and place for each job, plus its link; there is no full description.
 */
const BOILERPLATE = /^(view job|apply|easy apply|actively recruiting|promoted|be an early applicant|new|see all jobs|see more jobs|this company is actively hiring|\d+\s+(connections?|alumni|applicants?|school alum)|.*\b(connections?|alumni) work here\b|responsive employer|urgently hiring|just posted|\d+ (hours?|days?) ago|today|unsubscribe|manage (your )?alerts?|you are receiving|-{3,}|={3,}|_{3,}|\$[\d,.]+[kK]?\s*(-|–)\s*\$?[\d,.]+[kK]?(\s*\/\s*\w+)?.*)$/i;

type Kind = { source: "linkedin_jobs" | "indeed" | "glassdoor"; link: RegExp; url: (id: string) => string };
const KINDS: Kind[] = [
  { source: "linkedin_jobs", link: /https?:\/\/[^\s<>"')\]]*linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[^\s/<>"')\]]*?-)?(\d{6,})[^\s<>"')\]]*/gi, url: (id) => `https://www.linkedin.com/jobs/view/${id}` },
  { source: "indeed", link: /https?:\/\/[^\s<>"')\]]*indeed\.com\/[^\s<>"')\]]*?[?&](?:jk|vjk)=([a-f0-9]{16})[^\s<>"')\]]*/gi, url: (id) => `https://www.indeed.com/viewjob?jk=${id}` },
  { source: "glassdoor", link: /https?:\/\/[^\s<>"')\]]*glassdoor\.com\/[^\s<>"')\]]*?jobListingId=(\d+)[^\s<>"')\]]*/gi, url: (id) => `https://www.glassdoor.com/job-listing/?jl=${id}` },
];

export function isJobAlert(e: Pick<IncomingEmail, "from" | "subject" | "body">): boolean {
  const from = e.from.toLowerCase();
  return (/@([\w-]+\.)*(linkedin|indeed|glassdoor)\.com/.test(from) || /job alert|jobs? (for|matching) you|new jobs? (match|for)/i.test(e.subject))
    && KINDS.some((k) => new RegExp(k.link.source, "i").test(e.body));
}

/** Reads the jobs out of one alert email. Title, company and place are the last meaningful lines before each job link. */
export function jobsFromAlert(e: IncomingEmail): Job[] {
  const out = new Map<string, Job>();
  for (const k of KINDS) {
    const re = new RegExp(k.link.source, "gi");
    let prevEnd = 0;
    for (let m = re.exec(e.body); m; m = re.exec(e.body)) {
      const id = m[1];
      const chunk = e.body.slice(prevEnd, m.index);
      prevEnd = m.index + m[0].length;
      if (out.has(`${k.source}:${id}`)) continue;
      const lines = chunk.split(/\r?\n/).map((l) => l.replace(/https?:\/\/\S+/g, "").replace(/^[\s•·*>|-]+|[\s:|]+$/g, "").trim())
        .filter((l) => l.length > 1 && !BOILERPLATE.test(l));
      // "Company - City, ST" on one line (Indeed, Glassdoor) means only the line above it is the title.
      const last = / [-–·] /.test(lines[lines.length - 1] ?? "") ? lines.slice(-2) : lines.slice(-3);
      if (!last.length) continue;
      let [title, company, location] = last.length === 3 ? last : last.length === 2 ? [last[0], last[1], ""] : [last[0], "", ""];
      if (!location && / [-–·] /.test(company)) [company, location] = company.split(/ [-–·] /, 2) as [string, string];
      if (title.length > 140 || !company) continue;
      out.set(`${k.source}:${id}`, {
        id: `${k.source}:${id}`, source: k.source === "glassdoor" ? "indeed" : k.source, sourceId: id,
        title, company, location, remote: looksRemote(location, title),
        url: k.url(id), applyUrl: k.url(id),
        description: `From a ${k.source === "linkedin_jobs" ? "LinkedIn" : k.source === "indeed" ? "Indeed" : "Glassdoor"} job alert: ${title} at ${company}${location ? `, ${location}` : ""}. Open the job for the full description.`,
        postedAt: e.receivedAt, ats: k.source === "linkedin_jobs" ? "linkedin" : undefined,
        // LinkedIn alerts label some jobs "Easy Apply" between the job's lines and its link. No label proves nothing.
        ...(k.source === "linkedin_jobs" && /^\s*easy apply\s*$/im.test(chunk.slice(-600)) ? { easyApply: true, easyApplySource: "alert_badge" as const } : {}),
      });
    }
  }
  return [...out.values()];
}
