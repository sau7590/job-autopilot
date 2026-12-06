import { describe, it, expect } from "vitest";
import { jobsFromCapture, bookmarkletSource } from "@/lib/capture";

describe("captured search page", () => {
  it("turns LinkedIn job cards into jobs, skipping badges and noise", () => {
    const jobs = jobsFromCapture({ page: "https://www.linkedin.com/jobs/search/?keywords=fde&currentJobId=4434848440", cards: [
      { id: "4434848440", url: "https://www.linkedin.com/jobs/view/4434848440/", lines: ["Promoted", "Sr. Forward Deployed Engineer", "Databricks", "United States (Remote)", "Easy Apply", "3 days ago"], description: "Build agents with customers." },
      { id: "999", url: "https://www.linkedin.com/jobs/view/999/", lines: ["Only a title"] },
    ] });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ id: "linkedin_jobs:4434848440", title: "Sr. Forward Deployed Engineer", company: "Databricks", location: "United States (Remote)", remote: true, description: "Build agents with customers.", easyApply: true });
  });
  it("builds a javascript: bookmark that opens the app's capture page", () => {
    const b = bookmarkletSource("https://example.app/");
    expect(b.startsWith("javascript:")).toBe(true);
    expect(decodeURIComponent(b)).toContain('"https://example.app/capture#"');
  });
});
