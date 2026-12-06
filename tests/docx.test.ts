import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import mammoth from "mammoth";
import { applyResumeEdits, paragraphText, rewriteParagraph, tailoredFileName } from "@/lib/docx";

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const bullet = (lead: string, rest: string) =>
  `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>${lead}</w:t></w:r><w:r><w:rPr><w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">${rest}</w:t></w:r></w:p>`;

async function makeDocx(body: string) {
  const zip = new JSZip();
  zip.file("[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`);
  zip.file("_rels/.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`);
  zip.file("word/document.xml", `<?xml version="1.0"?><w:document ${W}><w:body>${body}</w:body></w:document>`);
  return zip.generateAsync({ type: "nodebuffer" });
}

describe("resume .docx editing", () => {
  it("keeps a bold lead-in and the bullet style when rewriting a line", () => {
    const p = bullet("Kroger Shopping Assistant:", " Built a chatbot with Gemini.");
    const out = rewriteParagraph(p, "Kroger Shopping Assistant: Led a production agentic assistant on Google ADK and Gemini.");
    expect(out).toContain("<w:numId");
    expect(out).toContain("<w:b/>");
    expect(paragraphText(out)).toBe("Kroger Shopping Assistant: Led a production agentic assistant on Google ADK and Gemini.");
  });

  it("applies matching edits, reports misses, and produces a readable Word file", async () => {
    const doc = await makeDocx(
      `<w:p><w:r><w:t>Summary: Data science leader with 12 years of experience &amp; AI delivery.</w:t></w:r></w:p>` +
      bullet("Kroger Shopping Assistant:", " Built a chatbot with Gemini."),
    );
    const { buffer, applied, missed } = await applyResumeEdits(doc, [
      { original: "Summary: Data science leader with 12 years of experience & AI delivery.", revised: "Summary: AI engineering leader with 12+ years shipping LLM products & agents." },
      { original: "Kroger Shopping Assistant: Built a chatbot with Gemini.", revised: "Kroger Shopping Assistant: Built a production agent with Gemini and MCP." },
      { original: "A line that is not in the resume at all", revised: "x" },
    ]);
    expect(applied).toHaveLength(2);
    expect(missed).toHaveLength(1);
    const text = (await mammoth.extractRawText({ buffer })).value;
    expect(text).toContain("AI engineering leader with 12+ years shipping LLM products & agents.");
    expect(text).toContain("production agent with Gemini and MCP");
    expect(text).not.toContain("Built a chatbot");
  });

  it("makes a safe file name", () => {
    expect(tailoredFileName("Saurabh_FDE_v8.docx", "Atlassian", "Principal FDE / AI")).toBe("Saurabh_FDE_v8 - Atlassian - Principal FDE AI.docx");
  });
});
