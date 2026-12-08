import { describe, it, expect } from "vitest";
import { fetchGreenhouse } from "@/agents/sources/greenhouse";
import { fetchLever } from "@/agents/sources/lever";
import { fetchAshby } from "@/agents/sources/ashby";
import { mapLinkedinJob, mapLinkedinPost, linkedinJobsInput } from "@/agents/sources/apify";
import { DEFAULT_SETTINGS } from "@/config/defaults";
import { fakeFetch, fixture } from "./helpers";

describe("sourcing agents", () => {
  it("maps Greenhouse postings and strips HTML", async () => {
    const jobs = await fetchGreenhouse({ name: "Acme", ats: "greenhouse", slug: "acme", tracks: ["fde"] }, fakeFetch({ "boards/acme": fixture("greenhouse.json") }));
    expect(jobs).toHaveLength(4);
    expect(jobs[0]).toMatchObject({ id: "greenhouse:acme:101", remote: true, company: "Acme", ats: "greenhouse" });
    expect(jobs[0].description).toBe("Build LLM agents with customers. Python, RAG, evals.");
  });

  it("maps Lever postings with yearly salary", async () => {
    const jobs = await fetchLever({ name: "Beta", ats: "lever", slug: "beta", tracks: ["fde"] }, fakeFetch({ "postings/beta": fixture("lever.json") }));
    expect(jobs[0]).toMatchObject({ title: "Staff AI Engineer", remote: true, salaryMin: 200000, salaryMax: 260000 });
    expect(jobs[0].applyUrl).toContain("/apply");
  });

  it("maps Ashby postings and skips unlisted ones", async () => {
    const jobs = await fetchAshby({ name: "Gamma", ats: "ashby", slug: "gamma", tracks: ["fde"] }, fakeFetch({ "job-board/gamma": fixture("ashby.json") }));
    expect(jobs.map((j) => j.sourceId)).toEqual(["x1", "x2"]);
    expect(jobs[0].salaryMin).toBe(180000);
    expect(jobs[1].remote).toBe(true);
  });

  it("throws on a missing board so the scan can log it", async () => {
    await expect(fetchGreenhouse({ name: "Nope", ats: "greenhouse", slug: "nope", tracks: [] }, fakeFetch({}))).rejects.toThrow(/404/);
  });

  it("maps LinkedIn job items with differing field names", () => {
    const a = mapLinkedinJob({ id: "1", title: "AI Lead", companyName: "Delta", link: "https://linkedin.com/jobs/view/1", location: "Dallas, TX" });
    const b = mapLinkedinJob({ jobId: 2, jobTitle: "Manager AI", company: { name: "Echo" }, jobUrl: "u", applyUrl: "https://echo.com/apply" });
    // No apply link proves nothing (the actor leaves applyUrl empty for most jobs), so Easy Apply stays unknown.
    expect(a).toMatchObject({ company: "Delta", ats: "linkedin" });
    expect(a?.easyApply).toBeUndefined();
    expect(mapLinkedinJob({ id: "1", title: "AI Lead", companyName: "Delta", link: "l", applyUrl: "" })?.easyApply).toBeUndefined();
    expect(b).toMatchObject({ company: "Echo", easyApply: false, easyApplySource: "search_external_link", applyUrl: "https://echo.com/apply" });
    // A search limited to Easy Apply is evidence.
    expect(mapLinkedinJob({ id: "3", title: "FDE", companyName: "F", link: "l", inputUrl: "https://www.linkedin.com/jobs/search/?keywords=x&f_TPR=r86400&f_AL=true" }))
      .toMatchObject({ easyApply: true, easyApplySource: "search_filter" });
    expect(mapLinkedinJob({ title: "no id" })).toBeNull();
  });

  it("keeps only hiring posts", () => {
    expect(mapLinkedinPost({ id: "p1", content: "We're hiring a Lead AI Engineer, remote!", linkedinUrl: "u", author: { name: "Priya" } })).toMatchObject({ remote: true, source: "linkedin_posts" });
    expect(mapLinkedinPost({ id: "p2", content: "Great conference this week", linkedinUrl: "u" })).toBeNull();
  });

  it("builds per title: one Dallas-Fort Worth metro search, other places, and remote US", () => {
    const input = linkedinJobsInput(DEFAULT_SETTINGS);
    const titles = new Set(DEFAULT_SETTINGS.tracks.flatMap((t) => t.titles)).size;
    // DFW suburbs collapse into one metro search; "Texas" stays its own search.
    expect(input.urls).toHaveLength(titles * 3);
    expect(input.urls.filter((u) => u.includes("Dallas-Fort%20Worth") && u.includes("distance=50"))).toHaveLength(titles);
    expect(input.urls.filter((u) => u.includes("f_WT=2"))).toHaveLength(titles);
    // 150 results split across the searches keeps one daily run near $0.30.
    expect(input.limitPerSource).toBe(Math.max(1, Math.floor(150 / input.urls.length)));
    expect(linkedinJobsInput(DEFAULT_SETTINGS, 100000).limitPerSource).toBe(25);
    expect(input.urls[0]).toContain("f_TPR=r100800"); // 24h + 4h
  });
});

import { mapCareerPageJob } from "@/agents/sources/apify";
describe("career page agent", () => {
  it("maps Workday postings from the career-page actor", () => {
    expect(mapCareerPageJob({ title: "Senior Manager, AI", companyName: "AT&T", url: "https://att.wd1.myworkdayjobs.com/x/1", location: "Dallas, TX" }))
      .toMatchObject({ ats: "workday", company: "AT&T", source: "career_pages" });
    expect(mapCareerPageJob({ title: "x" })).toBeNull();
  });
});

import { runActor } from "@/agents/sources/apify";
describe("runActor", () => {
  it("starts a run, polls until it finishes, then reads the dataset", async () => {
    const calls: string[] = [];
    const replies = [
      { data: { id: "r1", status: "RUNNING", defaultDatasetId: "d1" } },
      { data: { id: "r1", status: "TIMED-OUT", defaultDatasetId: "d1" } },
      [{ title: "Staff AI Engineer" }],
    ];
    const fetcher = (async (url: string) => { calls.push(url); return new Response(JSON.stringify(replies.shift())); }) as typeof fetch;
    const items = await runActor("a~b", {}, "t", fetcher, 60, 1);
    expect(items).toEqual([{ title: "Staff AI Engineer" }]);
    expect(calls[0]).toContain("/acts/a~b/runs?timeout=60");
    expect(calls[1]).toContain("/actor-runs/r1");
    expect(calls[2]).toContain("/datasets/d1/items");
  });

  it("throws when the run fails", async () => {
    const fetcher = (async () => new Response(JSON.stringify({ data: { id: "r", status: "FAILED", defaultDatasetId: "d" } }))) as typeof fetch;
    await expect(runActor("a~b", {}, "t", fetcher, 60, 1)).rejects.toThrow(/failed/);
  });
});

import { postRoleHint, postCompanyHint, linkedinPostsInput } from "@/agents/sources/apify";
describe("LinkedIn hiring posts", () => {
  const atlassian = "If you’re an engineer who hates being siloed from customers and loves shipping production AI, take a look at what our Forward Deployed Engineering (FDE) team at Atlassian is building.\nWe’re hiring Senior, Principal, and Senior Principal FDEs across Bengaluru, San Francisco, London, and Gdańsk (with Atlassian’s flexible remote-first setup).\n#Atlassian #EngineeringJobs #FDE #AI #Hiring";
  it("pulls the role and company out of a real-style post", () => {
    expect(postRoleHint(atlassian)).toMatch(/^Senior, Principal, and Senior Principal FDEs/);
    expect(postCompanyHint(atlassian)).toBe("Atlassian");
    const job = mapLinkedinPost({ id: "7534975042728742912", content: atlassian, linkedinUrl: "https://www.linkedin.com/posts/x", author: { name: "Rajat Dubey" } });
    expect(job?.company).toBe("Atlassian");
    expect(job?.title).toContain("FDEs");
    expect(job?.remote).toBe(true);
  });
  it("searches public posts with the user's queries, and connections separately", () => {
    expect(linkedinPostsInput(DEFAULT_SETTINGS).searchQueries).toContain('hiring "forward deployed"');
    expect(linkedinPostsInput(DEFAULT_SETTINGS).authorUrls).toBeUndefined();
    expect(linkedinPostsInput(DEFAULT_SETTINGS, ["https://linkedin.com/in/a"]).authorUrls).toEqual(["https://linkedin.com/in/a"]);
    // The post budget is split across queries, so a scan never reads more than about 100 posts.
    const pub = linkedinPostsInput(DEFAULT_SETTINGS);
    expect(pub.searchQueries.length * pub.maxPosts).toBeLessThanOrEqual(100);
    const many = Array.from({ length: 80 }, (_, i) => `https://linkedin.com/in/p${i}`);
    expect(linkedinPostsInput(DEFAULT_SETTINGS, many, 50)).toMatchObject({ searchQueries: ["hiring"], maxPosts: 50 });
    expect(linkedinPostsInput(DEFAULT_SETTINGS, many).authorUrls).toHaveLength(50);
  });
});

import { fetchWorkday, parseWorkdaySlug, workdayPostedOn } from "@/agents/sources/workday";
describe("Workday feed", () => {
  it("reads the site address and posted dates", () => {
    expect(parseWorkdaySlug("adobe.wd5.myworkdayjobs.com/en-US/external_experienced")).toEqual({ host: "adobe.wd5.myworkdayjobs.com", tenant: "adobe", site: "external_experienced" });
    const now = new Date("2026-12-06T12:00:00Z");
    expect(workdayPostedOn("Posted 3 Days Ago", now)).toBe("2026-12-03T12:00:00.000Z");
    expect(workdayPostedOn("Posted 30+ Days Ago", now)).toBe("2026-11-06T12:00:00.000Z");
  });
  it("searches, merges and fetches descriptions only for fitting titles", async () => {
    const calls: string[] = [];
    const fetcher = (async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/jobs")) {
        const q = JSON.parse(String(init?.body)).searchText;
        const postings = q === "AI" ? [{ title: "Senior Manager, Applied AI", externalPath: "/job/Dallas-TX/Senior-Manager--Applied-AI_R1", locationsText: "Dallas, TX", postedOn: "Posted Today" },
          { title: "Payroll Specialist", externalPath: "/job/Austin/Payroll_R2", locationsText: "Austin, TX" }] : [];
        return new Response(JSON.stringify({ total: postings.length, jobPostings: postings }));
      }
      return new Response(JSON.stringify({ jobPostingInfo: { jobDescription: "<p>Lead our applied AI team. Open to remote candidates in the US? This role is fully remote.</p>" } }));
    }) as typeof fetch;
    const jobs = await fetchWorkday({ name: "Acme", ats: "workday", slug: "acme.wd1.myworkdayjobs.com/External", tracks: [] }, fetcher, DEFAULT_SETTINGS);
    expect(jobs.map((j) => j.title)).toEqual(["Senior Manager, Applied AI", "Payroll Specialist"]);
    expect(jobs[0].description).toContain("applied AI team");
    expect(jobs[0].remote).toBe(true);
    expect(jobs[1].description).toBe("");
    expect(calls.filter((c) => c.startsWith("GET"))).toHaveLength(1);
  });
});
