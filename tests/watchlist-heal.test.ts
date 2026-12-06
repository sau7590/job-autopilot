import { describe, expect, it } from "vitest";
import { healWatchlist } from "@/lib/store";
import { DEFAULT_WATCHLIST, WATCHLIST_FIXES } from "@/config/defaults";

function fakeDb() {
  const calls: { op: string; id: unknown; patch?: unknown }[] = [];
  const db = {
    from: () => ({
      update: (patch: unknown) => ({ eq: async (_c: string, id: unknown) => { calls.push({ op: "update", id, patch }); return { error: null }; } }),
      delete: () => ({ eq: async (_c: string, id: unknown) => { calls.push({ op: "delete", id }); return { error: null }; } }),
    }),
  };
  return { db: db as never, calls };
}

describe("healWatchlist", () => {
  it("rewrites known-bad entries and keeps the rest", async () => {
    const { db, calls } = fakeDb();
    const out = await healWatchlist(db, [
      { id: 1, name: "Plaid", ats: "lever", slug: "plaid", tracks: [] },
      { id: 2, name: "Glean", ats: "greenhouse", slug: "gleanwork", tracks: [] },
    ]);
    expect(out.map((c) => `${c.ats}:${c.slug}`)).toEqual(["other:plaid.com", "greenhouse:gleanwork"]);
    expect(calls).toEqual([{ op: "update", id: 1, patch: { ats: "other", slug: "plaid.com", last_error: null } }]);
  });

  it("deletes the bad row when the fixed entry already exists", async () => {
    const { db, calls } = fakeDb();
    const out = await healWatchlist(db, [
      { id: 1, name: "Plaid", ats: "lever", slug: "plaid", tracks: [] },
      { id: 3, name: "Plaid", ats: "other", slug: "plaid.com", tracks: [] },
    ]);
    expect(out).toHaveLength(1);
    expect(calls).toEqual([{ op: "delete", id: 1 }]);
  });

  it("every fix target is in the starter list and no bad slug remains there", () => {
    const keys = new Set(DEFAULT_WATCHLIST.map((c) => `${c.ats}:${c.slug}`));
    for (const [bad, fix] of Object.entries(WATCHLIST_FIXES)) {
      expect(keys.has(bad)).toBe(false);
      expect(keys.has(`${fix.ats}:${fix.slug}`)).toBe(true);
    }
  });
});
