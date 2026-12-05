import { describe, it, expect } from "vitest";
import { applyRules, dedupe, normalizeKey } from "@/agents/filter";
import { DEFAULT_SETTINGS } from "@/config/defaults";
import type { Job } from "@/lib/types";

const job = (p: Partial<Job>): Job => ({
  id: p.id ?? Math.random().toString(), source: "greenhouse", sourceId: "1", title: "Lead AI Engineer", company: "Acme",
  location: "Remote", remote: true, url: "u", description: "", postedAt: "2026-12-04T00:00:00Z", ...p,
});
const now = new Date("2026-12-05T00:00:00Z");

describe("dedupe and filter agent", () => {
  it("normalizes company suffixes and punctuation", () => {
    expect(normalizeKey({ company: "Acme, Inc.", title: "Senior Manager, ML", location: "Dallas, TX" }))
      .toBe(normalizeKey({ company: "acme", title: "Senior Manager ML", location: "Dallas TX (Hybrid)" }));
  });

  it("prefers the employer's own ATS posting over LinkedIn", () => {
    const out = dedupe([job({ id: "li", source: "linkedin_jobs" }), job({ id: "gh", source: "greenhouse" })]);
    expect(out.map((j) => j.id)).toEqual(["gh"]);
  });

  it("keeps senior AI roles that are remote or in DFW", () => {
    const { kept } = applyRules(
      [job({ title: "Senior Manager, Machine Learning", location: "Plano, TX", remote: false }), job({ title: "Forward Deployed Engineer" })],
      DEFAULT_SETTINGS, now);
    expect(kept).toHaveLength(2);
  });

  it("drops with a reason the portal can show", () => {
    const { dropped } = applyRules([
      job({ title: "Machine Learning Intern" }),
      job({ title: "Account Executive" }),
      job({ title: "Lead AI Engineer", location: "Seattle, WA", remote: false }),
      job({ title: "Director of AI", postedAt: "2026-10-01T00:00:00Z" }),
      job({ title: "AI Engineer" }),
      job({ title: "Director of AI", company: "Kroger" }),
      job({ title: "Staff AI Engineer", salaryMax: 90000 }),
    ], { ...DEFAULT_SETTINGS, salaryFloor: 150000, blockedCompanies: ["Kroger"] }, now);
    expect(dropped.map((d) => d.reason)).toEqual([
      "excluded title keyword", "title not relevant", "location", "too old", "not senior", "blocked company", "below salary floor",
    ]);
  });

  it("lets hiring posts through title rules so Claude can judge them", () => {
    const { kept } = applyRules([job({ source: "linkedin_posts", title: "Hiring post by Priya", location: "" })], DEFAULT_SETTINGS, now);
    expect(kept).toHaveLength(1);
  });
});
