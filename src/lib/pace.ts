import { localHour } from "./schedule";
import type { ApplyPace } from "./types";

export const DEFAULT_PACE: ApplyPace = { enabled: false, minPerHour: 5, maxPerHour: 10, startHour: 9, endHour: 17 };

/** This hour's target, between min and max, varying hour to hour but stable within an hour. */
export function hourTarget(pace: ApplyPace, now = new Date(), timeZone = "America/Chicago"): number {
  const key = `${new Intl.DateTimeFormat("en-CA", { timeZone }).format(now)}-${localHour(timeZone, now)}`;
  let h = 2166136261;
  for (const c of key) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const span = Math.max(0, pace.maxPerHour - pace.minPerHour);
  return pace.minPerHour + (Math.abs(h) % (span + 1));
}

/** The start of the current local hour, as a Date. */
export function hourStart(now = new Date()): Date {
  const d = new Date(now);
  d.setUTCMinutes(0, 0, 0); // every IANA zone in use here is offset by whole hours
  return d;
}

const fmt = (h: number) => (h % 24 === 0 ? "12 AM" : h % 24 < 12 ? `${h % 24} AM` : h % 24 === 12 ? "12 PM" : `${(h % 24) - 12} PM`);

export interface PaceStatus { inWindow: boolean; target: number; done: number; left: number; message: string }

/** Where this hour stands: how many applications the pace allows now, and when the next batch opens if none. */
export function paceStatus(pace: ApplyPace, doneThisHour: number, now = new Date(), timeZone = "America/Chicago"): PaceStatus {
  const h = localHour(timeZone, now);
  const inWindow = pace.startHour <= pace.endHour ? h >= pace.startHour && h < pace.endHour : h >= pace.startHour || h < pace.endHour;
  if (!inWindow) return { inWindow, target: 0, done: doneThisHour, left: 0, message: `Outside your applying hours (${fmt(pace.startHour)} to ${fmt(pace.endHour)}). The next batch opens at ${fmt(pace.startHour)}.` };
  const target = hourTarget(pace, now, timeZone);
  const left = Math.max(0, target - doneThisHour);
  return { inWindow, target, done: doneThisHour, left,
    message: left ? `This hour: ${doneThisHour} of ${target} done.` : `This hour's ${target} are done. The next batch opens at ${fmt(h + 1)}.` };
}
