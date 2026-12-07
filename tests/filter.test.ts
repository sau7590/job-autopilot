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

  it("drops company-board listings older than the cutoff (14 days by default) and keeps nationwide roles", () => {
    const old = applyRules([job({ title: "AI Engineer – Forward Deployed Engineering (AI FDE)", location: "United States", remote: false, postedAt: "2026-05-13T12:00:00Z" })], DEFAULT_SETTINGS, now);
    expect(old.dropped[0].reason).toBe("too old");
    const { kept } = applyRules([
      job({ title: "AI Engineer – Forward Deployed Engineering (AI FDE)", location: "United States", remote: false }),
      job({ title: "Staff Forward Deployed Engineer", location: "USCA", remote: false }),
      job({ title: "Sr. Forward Deployed Engineer", location: "Central - United States", remote: false }),
    ], DEFAULT_SETTINGS, now);
    expect(kept).toHaveLength(3);
    const { dropped } = applyRules([job({ title: "Sr. Forward Deployed Engineer", location: "London, United Kingdom", remote: false })], DEFAULT_SETTINGS, now);
    expect(dropped[0].reason).toBe("outside the US");
  });

  it("drops remote jobs meant for people outside the US", () => {
    const reasons = (p: Partial<Job>) => applyRules([job(p)], DEFAULT_SETTINGS, now).dropped.map((d) => d.reason);
    expect(reasons({ title: "Forward Deployed Engineer", location: "Remote", description: "This role is remote - Canada. You must be located in Canada." })).toEqual(["outside the US"]);
    expect(reasons({ title: "Forward Deployed Engineer, EMEA", location: "Remote" })).toEqual(["outside the US"]);
    expect(reasons({ title: "Staff AI Engineer - London", location: "" })).toEqual(["outside the US"]);
    expect(reasons({ title: "Forward Deployed Engineer", location: "Remote", description: "Candidates must be based in the United States or Canada." })).toEqual([]);
    expect(reasons({ title: "Forward Deployed Engineer", location: "New York, NY", description: "Teams in London and Toronto." })).toEqual([]);
  });

  it("keeps only full-time roles", () => {
    const reasons = (p: Partial<Job>) => applyRules([job(p)], DEFAULT_SETTINGS, now).dropped.map((d) => d.reason);
    expect(reasons({ title: "Forward Deployed Engineer (Contract)" })).toEqual(["not full-time"]);
    expect(reasons({ title: "Forward Deployed Engineer", employmentType: "Contract" })).toEqual(["not full-time"]);
    expect(reasons({ title: "Forward Deployed Engineer", description: "Job type: 6 month contract" })).toEqual(["not full-time"]);
    expect(reasons({ title: "Forward Deployed Engineer", employmentType: "FullTime", description: "You will manage contractors." })).toEqual([]);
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
