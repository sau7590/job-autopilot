import { describe, it, expect } from "vitest";
import { easyApplyStatus, strongerEvidence } from "@/lib/easyApply";
import { linkedinSearches, placeMatches, titleMatches } from "@/lib/linkedinSearch";
import { jobsFromAlert } from "@/agents/alerts";
import { DEFAULT_SETTINGS } from "@/config/defaults";

const li = (easy_apply: boolean | null, easy_apply_source: string | null = null) => ({ id: "linkedin_jobs:1", easy_apply, easy_apply_source });

describe("Easy Apply rule", () => {
  it("labels jobs by their evidence", () => {
    expect(easyApplyStatus(li(true, "helper_button"))).toBe("confirmed");
    expect(easyApplyStatus(li(true, "search_card"))).toBe("confirmed");
    expect(easyApplyStatus(li(true, "search_filter"))).toBe("likely");
    expect(easyApplyStatus(li(true, "alert_badge"))).toBe("likely");
    expect(easyApplyStatus(li(false, "helper_external"))).toBe("external");
    expect(easyApplyStatus(li(null))).toBe("unknown");
    // A bare true with no evidence (the old scraper bug) is not trusted.
    expect(easyApplyStatus(li(true))).toBe("unknown");
    expect(easyApplyStatus({ id: "greenhouse:a:1", easy_apply: null })).toBe("not_linkedin");
  });
  it("never lets weaker evidence override stronger", () => {
    expect(strongerEvidence("helper_external", "search_filter")).toBe(true);
    expect(strongerEvidence("alert_badge", "helper_external")).toBe(false);
    expect(strongerEvidence("search_filter", "search_card")).toBe(false);
    expect(strongerEvidence("helper_button", "helper_external")).toBe(true); // the latest look at the page wins
    expect(strongerEvidence("search_card", "search_card")).toBe(false);
    expect(strongerEvidence("alert_badge", null)).toBe(true);
  });
});

describe("Easy Apply search", () => {
  it("builds Easy Apply searches from its own titles and places", () => {
    const s = { ...DEFAULT_SETTINGS, linkedinTitles: ["Forward Deployed Engineer"], linkedinLocations: ["Plano", "Austin"] };
    const urls = linkedinSearches(s, { easyApplyOnly: true, hours: 24 }).map((x) => x.url);
    expect(urls).toHaveLength(3); // DFW metro, Austin, remote
    expect(urls.every((u) => u.includes("f_AL=true") && u.includes("f_TPR=r86400"))).toBe(true);
  });
  it("matches titles by words in any order, and places", () => {
    expect(titleMatches("Manager, AI Engineering", ["AI Engineering Manager"])).toBe(true);
    expect(titleMatches("Senior Forward Deployed Engineer", ["Forward Deployed Engineer"])).toBe(true);
    expect(titleMatches("Sales Engineer", ["Forward Deployed Engineer"])).toBe(false);
    expect(placeMatches({ location: "Fort Worth, TX", remote: false }, DEFAULT_SETTINGS)).toBe(true);
    expect(placeMatches({ location: "Seattle, WA", remote: false }, DEFAULT_SETTINGS)).toBe(false);
    expect(placeMatches({ location: "Seattle, WA", remote: true }, DEFAULT_SETTINGS)).toBe(true);
  });
  it("reads the Easy Apply label from LinkedIn alert emails, and nothing else", () => {
    const body = "Forward Deployed Engineer\nAcme\nDallas, TX\nEasy Apply\nhttps://www.linkedin.com/comm/jobs/view/4411111111/?x=1\n\nAI Lead\nBeta\nRemote\nhttps://www.linkedin.com/comm/jobs/view/4422222222/";
    const jobs = jobsFromAlert({ from: "jobalerts-noreply@linkedin.com", subject: "New jobs", body, receivedAt: "2026-12-07T00:00:00Z" } as never);
    expect(jobs[0]).toMatchObject({ title: "Forward Deployed Engineer", easyApply: true, easyApplySource: "alert_badge" });
    expect(jobs[1].easyApply).toBeUndefined();
  });
});
