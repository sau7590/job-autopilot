import { describe, it, expect } from "vitest";
import { quickLabel, classifyEmail, matchApplication } from "@/agents/inbox";
import { groundedBullets } from "@/agents/tailor";
import { buildStats } from "@/agents/strategist";

const email = (subject: string, body = "", from = "no-reply@greenhouse.io") => ({ id: "e1", from, subject, body, receivedAt: "2026-12-05T00:00:00Z" });
const fakeClaude = (out: unknown) => ({ beta: { messages: { parse: async () => ({ stop_reason: "end_turn", parsed_output: out }) } } }) as never;

describe("inbox agent", () => {
  it("labels obvious mail without Claude", () => {
    expect(quickLabel(email("Thank you for applying to Acme"))).toBe("confirmation");
    expect(quickLabel(email("Update on your application", "Unfortunately we will not move forward"))).toBe("rejection");
    expect(quickLabel(email("New jobs for you: AI Lead"))).toBe("job_alert");
    expect(quickLabel(email("Quick chat?"))).toBeNull();
  });
  it("asks Claude for the rest", async () => {
    const out = { label: "interview", company: "Acme", role: "AI Lead", next_step: "Pick a slot", deadline: "" };
    expect(await classifyEmail(fakeClaude(out), email("Interview availability"))).toEqual(out);
  });
  it("links mail to an application by company or sender domain", () => {
    const apps = [{ id: 1, company: "Acme Inc", title: "AI Lead" }, { id: 2, company: "Beta", title: "FDE" }];
    expect(matchApplication("Acme", apps)?.id).toBe(1);
    expect(matchApplication("", apps, "jane@beta.com")?.id).toBe(2);
    expect(matchApplication("Zeta", apps)).toBeUndefined();
  });
});

describe("tailoring writer", () => {
  it("keeps only bullets grounded in the resume", () => {
    const resume = "Led a team of 12 data scientists building agentic AI. Shipped the Kroger Shopping Assistant on Cloud Run.";
    const out = groundedBullets([
      { text: "Led 12 DS", source_quote: "Led a team of 12 data scientists" },
      { text: "Invented", source_quote: "Managed a 50 person org at Google" },
      { text: "Too short", source_quote: "Led" },
    ], resume);
    expect(out.map((b) => b.text)).toEqual(["Led 12 DS"]);
  });
});

describe("role strategist", () => {
  it("summarizes titles, responses, missing skills and unwatched companies", () => {
    const s = buildStats(
      [
        { title: "Senior AI Lead", company: "Acme", score: 80, status: "applied", missing_skills: ["Kubernetes"] },
        { title: "AI Lead", company: "Acme", score: 70, status: "new", missing_skills: ["Kubernetes", "Rust"] },
        { title: "Data Engineer", company: "Beta", score: 30, status: "skipped" },
      ],
      [{ title: "AI Lead", stage: "interview" }],
      ["AI Lead"], ["Beta"],
    );
    expect(s.byTitle[0]).toMatchObject({ title: "ai lead", seen: 2, avgScore: 75, applied: 1, responses: 1 });
    expect(s.topMissingSkills[0]).toBe("Kubernetes");
    expect(s.topCompaniesSeen).toEqual([{ company: "Acme", highScoring: 2, onWatchlist: false }]);
  });
});
