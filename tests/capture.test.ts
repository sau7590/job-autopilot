import { describe, it, expect } from "vitest";
import { jobsFromCapture, bookmarkletSource } from "@/lib/capture";

describe("captured search page", () => {
  it("turns LinkedIn job cards into jobs, skipping badges and noise", () => {
    const jobs = jobsFromCapture({ page: "https://www.linkedin.com/jobs/search/?keywords=fde&currentJobId=4434848440", cards: [
      { id: "4434848440", url: "https://www.linkedin.com/jobs/view/4434848440/", lines: ["Promoted", "Sr. Forward Deployed Engineer", "Databricks", "United States (Remote)", "Easy Apply", "3 days ago"], description: "Build agents with customers." },
      { id: "999", url: "https://www.linkedin.com/jobs/view/999/", lines: ["Only a title"] },
    ] });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ id: "linkedin_jobs:4434848440", title: "Sr. Forward Deployed Engineer", company: "Databricks", location: "United States (Remote)", remote: true, description: "Build agents with customers.", easyApply: true, easyApplySource: "search_card" });
  });
  it("never marks a card without the Easy Apply label, unless the search was limited to Easy Apply", () => {
    const card = { id: "5", url: "https://www.linkedin.com/jobs/view/5/", lines: ["Staff AI Engineer", "Acme", "Dallas, TX"] };
    expect(jobsFromCapture({ page: "https://www.linkedin.com/jobs/search/?keywords=ai", cards: [card] })[0].easyApply).toBeUndefined();
    expect(jobsFromCapture({ page: "https://www.linkedin.com/jobs/search/?keywords=ai&f_AL=true", cards: [card] })[0]).toMatchObject({ easyApply: true, easyApplySource: "search_filter" });
  });
  it("builds a javascript: bookmark that opens the app's capture page", () => {
    const b = bookmarkletSource("https://example.app/");
    expect(b.startsWith("javascript:")).toBe(true);
    expect(decodeURIComponent(b)).toContain('"https://example.app/capture#"');
  });
});

describe("LinkedIn's new search page", () => {
  it("reads cards with the screen-reader title and the Easy Apply label", () => {
    const now = Date.now();
    const jobs = jobsFromCapture({ page: "https://www.linkedin.com/jobs/search-results/?keywords=fde&f_AL=true", cards: [
      { id: "4489960414", url: "u", lines: ["Selected, Forward Deployed AI Engineer - 2605441 (Verified job)", "Forward Deployed AI Engineer - 2605441", "LaSalle Intelligent Solutions", "Arlington, TX", "Medical, Vision, Dental", "Actively reviewing applicants", "Viewed", "·", "Easy Apply"] },
      { id: "4400000001", url: "u", lines: ["AI/ML Technical Instructor", "CyberCoders", "Dallas, TX (Hybrid)", "$125K/yr - $175K/yr", "1 connection works here", "Posted 1 day ago", "1 day ago", "·", "Easy Apply"] },
    ] });
    expect(jobs[0]).toMatchObject({ title: "Forward Deployed AI Engineer - 2605441", company: "LaSalle Intelligent Solutions", location: "Arlington, TX", easyApplySource: "search_card" });
    expect(jobs[1]).toMatchObject({ title: "AI/ML Technical Instructor", company: "CyberCoders", location: "Dallas, TX (Hybrid)", easyApplySource: "search_card" });
    expect(Math.abs(new Date(jobs[1].postedAt!).getTime() - (now - 864e5))).toBeLessThan(5000);
  });
  it("keeps jobs you saved from your own search even when they miss the title rules", async () => {
    const { applyRules } = await import("@/agents/filter");
    const { DEFAULT_SETTINGS } = await import("@/config/defaults");
    const base = { id: "linkedin_jobs:1", source: "linkedin_jobs" as const, sourceId: "1", title: "AI/ML Technical Instructor", company: "C", location: "Dallas, TX", remote: false, url: "u", description: "" };
    expect(applyRules([base], DEFAULT_SETTINGS).kept).toHaveLength(0);
    expect(applyRules([{ ...base, easyApplySource: "search_card" }], DEFAULT_SETTINGS).kept).toHaveLength(1);
  });
  it("the bookmarklet is valid JavaScript", () => {
    const src = decodeURIComponent(bookmarkletSource("https://x.app").slice("javascript:".length));
    expect(() => new Function(src)).not.toThrow();
    expect(src).toContain('componentkey^="job-card-component-ref-"');
  });
});
