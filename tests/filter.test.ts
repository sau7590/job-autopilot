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
      job({ title: "Director of AI", source: "linkedin_jobs", postedAt: "2026-10-01T00:00:00Z" }),
      job({ title: "AI Engineer" }),
      job({ title: "Director of AI", company: "Kroger" }),
      job({ title: "Staff AI Engineer", salaryMax: 90000 }),
    ], { ...DEFAULT_SETTINGS, salaryFloor: 150000, blockedCompanies: ["Kroger"] }, now);
    expect(dropped.map((d) => d.reason)).toEqual([
      "excluded title keyword", "title not relevant", "location", "too old", "not senior", "blocked company", "below salary floor",
    ]);
  });

  it("keeps old-dated live listings and nationwide roles (the missed Databricks AI FDE case)", () => {
    const { kept } = applyRules([
      job({ title: "AI Engineer – Forward Deployed Engineering (AI FDE)", location: "United States", remote: false, postedAt: "2026-05-13T12:00:00Z" }),
      job({ title: "Staff Forward Deployed Engineer", location: "USCA", remote: false }),
      job({ title: "Sr. Forward Deployed Engineer", location: "Central - United States", remote: false }),
    ], DEFAULT_SETTINGS, now);
    expect(kept).toHaveLength(3);
    const { dropped } = applyRules([job({ title: "Sr. Forward Deployed Engineer", location: "London, United Kingdom", remote: false })], DEFAULT_SETTINGS, now);
    expect(dropped[0].reason).toBe("location");
  });

  it("lets hiring posts through title rules so Claude can judge them", () => {
    const { kept } = applyRules([job({ source: "linkedin_posts", title: "Hiring post by Priya", location: "" })], DEFAULT_SETTINGS, now);
    expect(kept).toHaveLength(1);
  });
});

import { remoteInText } from "@/lib/http";
describe("remote wording in descriptions", () => {
  it("spots remote-friendly roles and ignores 'not remote'", () => {
    expect(remoteInText("This team is the right fit for you... Open to remote locations.")).toBe(true);
    expect(remoteInText("This role is fully remote within the US.")).toBe(true);
    expect(remoteInText("This role is not remote. Fully remote work is not available.")).toBe(false);
    expect(remoteInText("We build remote sensing products in our Austin office.")).toBe(false);
  });
});

import { priority } from "@/agents/filter";
describe("scoring order", () => {
  it("puts a Dallas or remote FDE ahead of a generic AI role", () => {
    const fde = job({ title: "AI Engineer – Forward Deployed Engineering (AI FDE)", location: "United States", remote: false, postedAt: "2026-05-13T00:00:00Z" });
    const generic = job({ title: "Senior Data Science Manager", location: "Seattle, WA", remote: false });
    expect(priority(fde, DEFAULT_SETTINGS, now)).toBeGreaterThan(priority(generic, DEFAULT_SETTINGS, now));
  });
});

import { foreignOnly } from "@/agents/filter";
describe("jobs outside the US", () => {
  it("drops locations that name only foreign places, keeps US ones", () => {
    for (const l of ["Europe; London; Paris; Berlin; United Kingdom; Prague", "Korea", "Abu Dhabi, UAE", "Munich, Germany", "London Office", "United Kingdom (Remote)", "Remote - Canada", "Bengaluru, India"])
      expect(foreignOnly(l), l).toBe(true);
    for (const l of ["Remote - US", "Dallas, TX", "United States", "San Francisco; Remote; Toronto; New York", "New York City", "Foster City, CA; NYC (SoHo)", "", "Remote"])
      expect(foreignOnly(l), l).toBe(false);
  });
});
