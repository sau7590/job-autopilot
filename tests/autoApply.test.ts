import { describe, it, expect } from "vitest";
import { DEFAULT_AUTO, STOP_SIGNS, dailyTarget, hoursLeft, inHours, nextGapMinutes } from "@/lib/autoApply";
import { DEFAULT_PACE, paceStatus } from "@/lib/pace";
import { easyApplySearchUrl } from "@/lib/linkedinSearch";

describe("auto-apply pacing", () => {
  it("picks a daily target inside the limits, stable within a day", () => {
    const a = { ...DEFAULT_AUTO, dailyMin: 35, dailyMax: 50 };
    const t = dailyTarget(a, new Date("2026-12-07T15:00:00Z"));
    expect(t).toBeGreaterThanOrEqual(35); expect(t).toBeLessThanOrEqual(50);
    expect(dailyTarget(a, new Date("2026-12-07T22:00:00Z"))).toBe(t);
  });
  it("spreads the remaining applications with random gaps, never bursts", () => {
    expect(nextGapMinutes(40, 12, 0.5)).toBe(18); // 720 min / 40
    expect(nextGapMinutes(40, 12, 0)).toBe(9);
    expect(nextGapMinutes(40, 12, 0.999)).toBe(27);
    expect(nextGapMinutes(500, 1, 0)).toBe(4); // floor
    expect(nextGapMinutes(0, 5)).toBe(Infinity);
  });
  it("knows the active hours in Central time", () => {
    const a = { startHour: 8, endHour: 20 };
    expect(inHours(a, new Date("2026-12-07T15:00:00Z"))).toBe(true);  // 9 AM CST
    expect(inHours(a, new Date("2026-12-07T03:00:00Z"))).toBe(false); // 9 PM CST
    expect(hoursLeft(a, new Date("2026-12-07T15:00:00Z"))).toBe(11);
  });
  it("recognizes LinkedIn's stop signs", () => {
    expect(STOP_SIGNS.test("Let's do a quick security check")).toBe(true);
    expect(STOP_SIGNS.test("You've reached the daily application limit")).toBe(true);
    expect(STOP_SIGNS.test("We noticed unusual activity on your account")).toBe(true);
    expect(STOP_SIGNS.test("Forward Deployed Engineer at Acme, Dallas")).toBe(false);
  });
  it("hourly pace holds back once the hour's batch is done", () => {
    const pace = { ...DEFAULT_PACE, enabled: true, startHour: 0, endHour: 24 };
    const st = paceStatus(pace, 0, new Date("2026-12-07T15:10:00Z"));
    expect(st.left).toBe(st.target);
    expect(paceStatus(pace, 99, new Date("2026-12-07T15:10:00Z")).left).toBe(0);
  });
  it("builds saved-search links limited to Easy Apply", () => {
    const u = easyApplySearchUrl({ id: "a", keywords: "Forward Deployed Engineer", location: "Plano, TX", distance: 50, workplace: "", jobTypes: ["F"], experience: ["4", "5"], postedWithinHours: 168, enabled: true });
    expect(u).toContain("keywords=Forward%20Deployed%20Engineer");
    expect(u).toContain("f_AL=true"); expect(u).toContain("f_TPR=r604800"); expect(u).toContain("f_JT=F"); expect(u).toContain("f_E=4%2C5"); expect(u).toContain("distance=50");
  });
});
