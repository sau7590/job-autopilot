import { describe, it, expect } from "vitest";
import { discoverBoard, checkedRecently, noBoardNote } from "@/agents/discover";
import { DEFAULT_SETTINGS } from "@/config/defaults";

const gh = { jobs: [{ id: 1, title: "Forward Deployed Engineer", absolute_url: "https://x/1", location: { name: "Remote, US" }, updated_at: "2026-12-01T00:00:00Z", content: "" }] };

describe("board discovery", () => {
  it("switches a website company to the Greenhouse board its careers page links to", async () => {
    const f = (async (url: string) => {
      if (url === "https://acme.io/careers") return new Response('<a href="https://job-boards.greenhouse.io/acmeinc">Jobs</a>');
      if (url.includes("boards-api.greenhouse.io/v1/boards/acmeinc/jobs")) return Response.json(gh);
      return new Response("nope", { status: 404 });
    }) as unknown as typeof fetch;
    const r = await discoverBoard("Acme", "acme.io", DEFAULT_SETTINGS, f);
    expect(r).toMatchObject({ ok: true, ats: "greenhouse", slug: "acmeinc", fromCareersPage: true, openings: 1, relevant: 1 });
  });

  it("returns null when nothing answers, and the weekly re-check marker works", async () => {
    const f = (async () => new Response("nope", { status: 404 })) as unknown as typeof fetch;
    expect(await discoverBoard("Nobody", "nobody.example", DEFAULT_SETTINGS, f)).toBeNull();
    const now = new Date("2026-12-06T00:00:00Z");
    expect(checkedRecently(noBoardNote(now), new Date("2026-12-10T00:00:00Z"))).toBe(true);
    expect(checkedRecently(noBoardNote(now), new Date("2026-12-20T00:00:00Z"))).toBe(false);
    expect(checkedRecently("HTTP 404", now)).toBe(false);
  });
});
