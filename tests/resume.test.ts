import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { resumeExt, resumeText } from "@/lib/resume";

describe("resume upload", () => {
  it("accepts docx, pdf and txt only", () => {
    expect(["a.DOCX", "b.pdf", "c.txt", "d.doc", "e"].map(resumeExt)).toEqual(["docx", "pdf", "txt", null, null]);
  });
  it("extracts and tidies text", async () => {
    expect(await resumeText(Buffer.from("Name\r\n\n\n\nSummary   \nLine"), "txt")).toBe("Name\n\nSummary\nLine");
  });
  const docx = "tests/fixtures/sample-resume.docx";
  it.runIf(existsSync(docx))("reads a real .docx", async () => {
    const text = await resumeText(readFileSync(docx), "docx");
    expect(text.length).toBeGreaterThan(200);
  });
});

describe("resume upload, pdf", () => {
  const pdf = "tests/fixtures/sample-resume.pdf";
  it.runIf(existsSync(pdf))("reads a real .pdf", async () => {
    const text = await resumeText(readFileSync(pdf), "pdf");
    expect(text).toContain("agentic systems");
  });
});
