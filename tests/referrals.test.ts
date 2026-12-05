import { describe, it, expect } from "vitest";
import { parseConnectionsCsv, contactsAt } from "@/agents/referrals";
import { fixture } from "./helpers";

describe("referral finder", () => {
  const conns = parseConnectionsCsv(fixture("Connections.csv"));
  it("skips LinkedIn's notes header and blank companies, handles quoted commas", () => {
    expect(conns).toHaveLength(2);
    expect(conns[1].firstName).toBe("Lee, Jr.");
  });
  it("matches company names loosely", () => {
    expect(contactsAt("Acme", conns).map((c) => c.firstName)).toEqual(["Priya"]);
    expect(contactsAt("ACME Inc.", conns)).toHaveLength(1);
    expect(contactsAt("Zeta", conns)).toHaveLength(0);
  });
});
