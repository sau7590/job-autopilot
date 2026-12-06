import { describe, expect, it } from "vitest";
import { inScanWindow, localHour, windowLabel } from "@/lib/schedule";

const s = { scanStartHour: 6, scanEndHour: 21, scanTimeZone: "America/Chicago" };

describe("scan window", () => {
  it("reads the Central hour across daylight saving", () => {
    expect(localHour("America/Chicago", new Date("2026-12-06T12:17:00Z"))).toBe(6); // CST, UTC-6
    expect(localHour("America/Chicago", new Date("2026-07-06T11:17:00Z"))).toBe(6); // CDT, UTC-5
  });
  it("allows 6 AM through the 9 PM hour and blocks the night", () => {
    expect(inScanWindow(s, new Date("2026-12-06T12:17:00Z"))).toBe(true); // 6:17 AM
    expect(inScanWindow(s, new Date("2026-12-07T03:17:00Z"))).toBe(true); // 9:17 PM
    expect(inScanWindow(s, new Date("2026-12-07T04:17:00Z"))).toBe(false); // 10:17 PM
    expect(inScanWindow(s, new Date("2026-12-06T11:17:00Z"))).toBe(false); // 5:17 AM
  });
  it("handles windows that wrap midnight", () => {
    expect(inScanWindow({ ...s, scanStartHour: 22, scanEndHour: 2 }, new Date("2026-12-07T05:00:00Z"))).toBe(true); // 11 PM
  });
  it("labels the window", () => expect(windowLabel(s)).toBe("from 6 AM to 9 PM Central"));
});
