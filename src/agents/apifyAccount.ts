import type { Fetcher } from "@/lib/http";

/** Apify's own numbers for this billing month: what has been used and what the plan allows. */
export interface ApifyUsage { usedUsd: number | null; limitUsd: number | null; cycleStart: string | null; cycleEnd: string | null; checkedAt: string; plan?: string | null }

/** Reads GET /v2/users/me/limits (usage this billing cycle and the plan's monthly limit). Null if Apify can't be reached. */
export async function fetchApifyUsage(token: string, f: Fetcher = fetch): Promise<ApifyUsage | null> {
  const res = await f("https://api.apify.com/v2/users/me/limits", { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  const d = ((await res.json()) as { data?: Record<string, Record<string, unknown>> }).data ?? {};
  const num = (v: unknown) => (typeof v === "number" ? Math.round(v * 100) / 100 : null);
  return {
    usedUsd: num(d.current?.monthlyUsageUsd),
    limitUsd: num(d.limits?.maxMonthlyUsageUsd),
    cycleStart: (d.monthlyUsageCycle?.startAt as string) ?? null,
    cycleEnd: (d.monthlyUsageCycle?.endAt as string) ?? null,
    checkedAt: new Date().toISOString(),
  };
}
