import { describe, expect, it } from "vitest";
import { safeEdits } from "@/agents/tailor";

const resume = `Saurabh Dhoble
Valid visa | +1-806-000-0000 | someone@example.com
I build AI products and still write the code, with 12 years in retail and healthcare.
Shipped the assistant to production with an average 11% increase in add-to-cart rate over a 3-month rollout.`;

describe("resume edit guard", () => {
  it("keeps grounded edits and drops contact lines, invented lines and new numbers", () => {
    const out = safeEdits([
      { original: "I build AI products and still write the code, with 12 years in retail and healthcare.", revised: "Hands-on AI leader with 12 years shipping LLM products in retail and healthcare." },
      { original: "Valid visa | +1-806-000-0000 | someone@example.com", revised: "changed" },
      { original: "Led a team of 40 engineers at Google across three continents.", revised: "x" },
      { original: "Shipped the assistant to production with an average 11% increase in add-to-cart rate over a 3-month rollout.", revised: "Shipped the assistant with a 25% lift." },
    ], resume);
    expect(out).toHaveLength(1);
    expect(out[0].revised).toContain("Hands-on AI leader");
  });
});
