import type { SearchSettings } from "@/lib/types";

/** The hour (0-23) right now in the given IANA time zone. */
export function localHour(timeZone: string, now = new Date()): number {
  const h = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(now);
  return Number(h) % 24;
}

/** True when `now` falls inside the user's scan window (start..end hour, inclusive). Handles windows that wrap past midnight. */
export function inScanWindow(s: Pick<SearchSettings, "scanStartHour" | "scanEndHour" | "scanTimeZone">, now = new Date()): boolean {
  const start = s.scanStartHour ?? 0, end = s.scanEndHour ?? 23;
  const h = localHour(s.scanTimeZone || "America/Chicago", now);
  return start <= end ? h >= start && h <= end : h >= start || h <= end;
}

/** Human label such as "from 6 AM to 9 PM Central". */
export function windowLabel(s: Pick<SearchSettings, "scanStartHour" | "scanEndHour" | "scanTimeZone">): string {
  const fmt = (h: number) => (h === 0 ? "12 AM" : h < 12 ? `${h} AM` : h === 12 ? "12 PM" : `${h - 12} PM`);
  const zone = s.scanTimeZone === "America/Chicago" ? "Central" : s.scanTimeZone;
  return `from ${fmt(s.scanStartHour)} to ${fmt(s.scanEndHour)} ${zone}`;
}
