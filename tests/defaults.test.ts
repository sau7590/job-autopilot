import { describe, it, expect } from "vitest";
import { DEFAULT_WATCHLIST } from "@/config/defaults";

describe("seed watchlist", () => {
  it("has one entry per ATS and slug, matching the database's unique key", () => {
    const keys = DEFAULT_WATCHLIST.map((c) => `${c.ats}:${c.slug.toLowerCase()}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(DEFAULT_WATCHLIST.length).toBeGreaterThan(250);
  });
});
