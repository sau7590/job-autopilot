import { describe, it, expect } from "vitest";
import { enrichFromPage, jobsFromJsonLd, linkList, readCareerSite } from "@/agents/careerSite";
import { contactsAt, networkCompanies, normCompany, parseCompanyFollows, postWatchList } from "@/agents/referrals";
import { fakeFetch } from "./helpers";

const co = { name: "Acme", ats: "other" as const, slug: "acme.com", tracks: [] };
const ld = (o: object) => `<html><script type="application/ld+json">${JSON.stringify(o)}</script></html>`;

describe("careers pages", () => {
  it("reads schema.org JobPosting data, including @graph lists", () => {
    const html = ld({ "@graph": [{ "@type": "JobPosting", title: "Forward Deployed Engineer", url: "https://acme.com/jobs/1", datePosted: "2026-12-01",
      employmentType: "FULL_TIME", jobLocationType: "TELECOMMUTE", applicantLocationRequirements: { "@type": "Country", name: "USA" }, description: "<p>Agents</p>" },
      { "@type": "Organization", name: "Acme" }] });
    const [j] = jobsFromJsonLd(html, "https://acme.com/careers", co);
    expect(j).toMatchObject({ title: "Forward Deployed Engineer", remote: true, postedAt: "2026-12-01", employmentType: "FULL_TIME", location: "Remote (USA)", description: "Agents", ruleId: "career_sites" });
    expect(j.id).toMatch(/^career_pages:acme\.com:[0-9a-f]{16}$/);
  });

  it("lists a page's links as text | absolute URL", () => {
    expect(linkList('<a href="/jobs/42">Staff AI Engineer</a><a href="#top">Top</a><a href="/jobs/42">dup</a>', "https://acme.com/careers"))
      .toBe("Staff AI Engineer | https://acme.com/jobs/42");
  });

  it("asks Claude only when the page changed, and reuses the last answer otherwise", async () => {
    const f = fakeFetch({ "acme.com/careers": '<a href="/jobs/7">Head of Applied AI</a>' });
    let calls = 0;
    const extract = async () => { calls++; return [{ title: "Head of Applied AI", url: "https://acme.com/jobs/7", location: "Remote" }]; };
    const first = await readCareerSite(co, {}, f, extract);
    expect(first).toMatchObject({ method: "claude", careersUrl: "https://acme.com/careers" });
    expect(first.jobs[0]).toMatchObject({ title: "Head of Applied AI", remote: true });
    const again = await readCareerSite(co, { careersUrl: first.careersUrl, pageHash: first.pageHash, pageJobs: first.jobs }, f, extract);
    expect(again.method).toBe("cached");
    expect(calls).toBe(1);
  });

  it("fills a job's description and date from its own page", async () => {
    const f = fakeFetch({ "acme.com/jobs/7": ld({ "@type": "JobPosting", title: "Head of Applied AI", datePosted: "2026-12-05", description: "Lead the team" }) });
    const j = await enrichFromPage({ id: "x", source: "career_pages", sourceId: "x", title: "Head of Applied AI", company: "Acme", location: "", remote: false, url: "https://acme.com/jobs/7", description: "" }, f);
    expect(j).toMatchObject({ description: "Lead the team", postedAt: "2026-12-05" });
  });
});

describe("network", () => {
  const conns = [
    { firstName: "A", lastName: "R", url: "https://linkedin.com/in/a", company: "Kroger Technology & Digital", position: "Senior Technical Recruiter" },
    { firstName: "B", lastName: "S", url: "https://linkedin.com/in/b", company: "The Kroger Co.", position: "Director, AI Engineering" },
    { firstName: "C", lastName: "T", url: "https://linkedin.com/in/c", company: "Meta", position: "Product Designer" },
    { firstName: "D", lastName: "U", url: "https://linkedin.com/in/d", company: "Metal Works Inc", position: "Engineer" },
  ];
  it("matches company names loosely but not short names by prefix", () => {
    expect(normCompany("Kroger Technology & Digital")).toBe("kroger");
    expect(contactsAt("Kroger", conns).map((c) => c.firstName)).toEqual(["A", "B"]);
    expect(contactsAt("Meta", conns).map((c) => c.firstName)).toEqual(["C"]);
  });
  it("counts employers and picks recruiters and AI leaders to watch", () => {
    expect(networkCompanies(conns)[0]).toMatchObject({ norm: "kroger", connections: 2 });
    expect(postWatchList(conns).map((c) => c.firstName)).toEqual(["B", "A", "D"]);
  });
  it("reads Company Follows.csv", () => {
    expect(parseCompanyFollows("Organization,Followed On\nEaton,Fri Dec 04\n\"Acme, Inc.\",x\n")).toEqual(["Eaton", "Acme, Inc."]);
  });
});

import { jobIdFrom } from "@/agents/referralDraft";
describe("referral messages", () => {
  it("finds the job id in common job links", () => {
    expect(jobIdFrom("https://www.linkedin.com/jobs/view/forward-deployed-engineer-at-acme-4123456789", "x")).toBe("4123456789");
    expect(jobIdFrom("https://job-boards.greenhouse.io/acme/jobs/7012345", "x")).toBe("7012345");
    expect(jobIdFrom("https://www.indeed.com/viewjob?jk=0123456789abcdef", "x")).toBe("0123456789abcdef");
    expect(jobIdFrom("https://jobs.ashbyhq.com/acme/1a2b3c4d-1111-2222-3333-444455556666", "x")).toBe("1a2b3c4d-1111-2222-3333-444455556666");
    expect(jobIdFrom("https://acme.com/careers", "career_pages:acme.com:abc")).toBe("abc");
  });
});
