import { describe, expect, it } from "vitest";
import { jobFromPage } from "@/lib/page";

describe("add a job from a link", () => {
  it("reads a JobPosting page", () => {
    const html = `<script type="application/ld+json">${JSON.stringify({ "@type": "JobPosting", title: "Principal FDE", hiringOrganization: { name: "Atlassian" }, jobLocationType: "TELECOMMUTE", description: "<p>Build AI agents with customers and ship production LLM systems end to end.</p>", datePosted: "2026-12-05" })}</script>`;
    const j = jobFromPage("https://jobs.example.com/123?src=x", html);
    expect(j).toMatchObject({ title: "Principal FDE", company: "Atlassian", remote: true, source: "manual" });
    expect(j.description).toContain("Build AI agents");
    expect(j.id.startsWith("manual:")).toBe(true);
  });
  it("reads a LinkedIn hiring post", () => {
    const body = "Our Forward Deployed Engineering (FDE) team at Atlassian is growing. We’re hiring Senior, Principal, and Senior Principal FDEs (remote-first).";
    const html = `<meta property="og:title" content="Atlassian Jobs | Atlassian | Rajat Dubey"><script type="application/ld+json">${JSON.stringify({ "@type": "SocialMediaPosting", articleBody: body, author: { name: "Rajat Dubey" }, datePublished: "2026-12-05T13:40:43Z" })}</script>`;
    const j = jobFromPage("https://www.linkedin.com/posts/x", html);
    expect(j.company).toBe("Atlassian");
    expect(j.title).toContain("FDEs (hiring post by Rajat Dubey)");
    expect(j.postedAt).toBe("2026-12-05T13:40:43Z");
  });
  it("uses pasted text when the page can't be read", () => {
    const j = jobFromPage("https://example.com/job", "", "We are hiring a Head of AI at Acme Corp to lead our applied ML team across products.");
    expect(j.description).toContain("Head of AI");
  });
});

import { slugCandidates } from "@/lib/boards";
describe("finding a company's job board", () => {
  it("tries names from the website and the company name", () => {
    expect(slugCandidates("Databricks", "databricks.com")).toEqual(["databricks"]);
    expect(slugCandidates("Scale AI", "scale.com")).toEqual(["scale", "scaleai", "scale-ai"]);
    expect(slugCandidates("Cursor (Anysphere)", "cursor.com")).toEqual(["cursor"]);
  });
});
