import { localHour } from "./schedule";
import type { AutoApply } from "./types";

export const DEFAULT_AUTO: AutoApply = { enabled: false, dailyMin: 35, dailyMax: 50, startHour: 8, endHour: 20, minScore: 0 };

const hash = (s: string) => { let h = 2166136261; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return Math.abs(h); };
const localDate = (tz: string, now: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(now);

/** Today's number of applications: between the daily limits, different each day, the same all day. */
export function dailyTarget(a: AutoApply, now = new Date(), tz = "America/Chicago"): number {
  const lo = Math.max(0, Math.min(a.dailyMin, a.dailyMax)), hi = Math.max(a.dailyMin, a.dailyMax);
  return lo + (hash(localDate(tz, now)) % (hi - lo + 1));
}

/** Local midnight today, as a Date (whole-hour zones). */
export function localDayStart(now = new Date(), tz = "America/Chicago"): Date {
  const d = new Date(now);
  d.setUTCMinutes(0, 0, 0);
  return new Date(d.getTime() - localHour(tz, now) * 36e5);
}

export function inHours(a: Pick<AutoApply, "startHour" | "endHour">, now = new Date(), tz = "America/Chicago"): boolean {
  const h = localHour(tz, now);
  return a.startHour <= a.endHour ? h >= a.startHour && h < a.endHour : h >= a.startHour || h < a.endHour;
}

/** Hours left in today's window. */
export function hoursLeft(a: Pick<AutoApply, "startHour" | "endHour">, now = new Date(), tz = "America/Chicago"): number {
  const h = localHour(tz, now) + now.getUTCMinutes() / 60;
  const end = a.endHour > a.startHour ? a.endHour : a.endHour + 24;
  const cur = h < a.startHour && a.endHour < a.startHour ? h + 24 : h;
  return Math.max(0, end - cur);
}

/**
 * Minutes to wait before the next application: today's remaining time spread over the remaining applications,
 * then randomized between half and one and a half times that, so applications don't come at a steady beat or in bursts.
 * Never under 4 minutes. `rand` is for tests.
 */
export function nextGapMinutes(left: number, hoursRemaining: number, rand = Math.random()): number {
  if (left <= 0) return Infinity;
  const mean = (hoursRemaining * 60) / left;
  return Math.max(4, Math.round(mean * (0.5 + rand)));
}

/** Words that mean LinkedIn wants the automation to stop: a check, a warning, or a limit. */
export const STOP_SIGNS = /security (check|verification)|verify (you('| a)re|that you are) (a )?human|captcha|unusual activity|automated (activity|behavio)|temporarily (restricted|limited)|you('ve| have) reached the (daily )?(application )?limit|too many (applications|requests)|try again later|account (has been )?restricted/i;
