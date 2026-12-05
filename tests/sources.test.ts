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
    expect(a).toMatchObject({ company: "Delta", easyApply: true, ats: "linkedin" });
    expect(b).toMatchObject({ company: "Echo", easyApply: false, applyUrl: "https://echo.com/apply" });
    expect(mapLinkedinJob({ title: "no id" })).toBeNull();
  });

  it("keeps only hiring posts", () => {
    expect(mapLinkedinPost({ id: "p1", content: "We're hiring a Lead AI Engineer, remote!", linkedinUrl: "u", author: { name: "Priya" } })).toMatchObject({ remote: true, source: "linkedin_posts" });
    expect(mapLinkedinPost({ id: "p2", content: "Great conference this week", linkedinUrl: "u" })).toBeNull();
  });

  it("builds one LinkedIn search per title and location, including remote", () => {
    const input = linkedinJobsInput(DEFAULT_SETTINGS);
    const titles = new Set(DEFAULT_SETTINGS.tracks.flatMap((t) => t.titles)).size;
    expect(input.urls).toHaveLength(titles * (DEFAULT_SETTINGS.locations.length + 1));
    expect(input.urls.some((u) => u.includes("f_WT=2"))).toBe(true);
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
