import JSZip from "jszip";

export interface ResumeEdit { original: string; revised: string }
export interface EditResult { buffer: Buffer; applied: ResumeEdit[]; missed: ResumeEdit[] }

const unescapeXml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const escapeXml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** Compares text loosely: case, spacing, punctuation and bullet glyphs are ignored. */
export const normText = (s: string) => s.toLowerCase().replace(/[•●▪–—]/g, " ").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const RUN = /<w:r[ >][\s\S]*?<\/w:r>/g;
const runText = (run: string) => [...run.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>/g)].map((m) => (m[1] === undefined ? "\t" : unescapeXml(m[1]))).join("");
export const paragraphText = (p: string) => (p.match(RUN) ?? []).map(runText).join("");
const runProps = (run: string) => run.match(/<w:rPr>[\s\S]*?<\/w:rPr>/)?.[0] ?? "";
const makeRun = (rPr: string, text: string) => `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;

/**
 * Rewrites one paragraph's text but keeps its paragraph style (bullets, spacing, indent) and its font.
 * If the paragraph starts with a separately formatted lead-in (for example a bold "Kroger Shopping Assistant:")
 * and the new text starts the same way, the lead-in run is kept as it was.
 */
export function rewriteParagraph(p: string, text: string): string {
  const runs = (p.match(RUN) ?? []).filter((r) => runText(r).length > 0);
  if (!runs.length) return p;
  const open = p.match(/^<w:p(?:\s[^>]*)?>/)?.[0] ?? "<w:p>";
  const pPr = p.match(/<w:pPr>[\s\S]*?<\/w:pPr>/)?.[0] ?? "";
  const lead = runText(runs[0]);
  let body: string;
  if (runs.length > 1 && lead.trim().length >= 3 && text.startsWith(lead)) {
    body = runs[0] + makeRun(runProps(runs[1]), text.slice(lead.length));
  } else {
    body = makeRun(runProps(runs[0]), text);
  }
  return `${open}${pPr}${body}</w:p>`;
}

/** Finds the paragraph an edit refers to: an exact (loose) match first, then a close containment match. */
function findParagraph(paragraphs: string[], texts: string[], original: string, used: Set<number>): number {
  const o = normText(original);
  if (o.length < 8) return -1;
  let i = texts.findIndex((t, k) => !used.has(k) && t === o);
  if (i >= 0) return i;
  i = texts.findIndex((t, k) => !used.has(k) && t.length > 0 && ((t.includes(o) && o.length >= 0.7 * t.length) || (o.includes(t) && t.length >= 0.7 * o.length)));
  return i;
}

/** Applies line edits to a .docx resume, leaving everything else (layout, fonts, sections) untouched. */
export async function applyResumeEdits(docx: Buffer | Uint8Array, edits: ResumeEdit[]): Promise<EditResult> {
  const zip = await JSZip.loadAsync(docx);
  const file = zip.file("word/document.xml");
  if (!file) throw new Error("Not a Word document (word/document.xml missing)");
  let xml = await file.async("string");
  const paragraphs = xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? [];
  const texts = paragraphs.map((p) => normText(paragraphText(p)));
  const used = new Set<number>();
  const applied: ResumeEdit[] = [], missed: ResumeEdit[] = [];
  const replacements = new Map<number, string>();
  for (const e of edits) {
    if (!e.revised.trim() || normText(e.revised) === normText(e.original)) continue;
    const i = findParagraph(paragraphs, texts, e.original, used);
    if (i < 0) { missed.push(e); continue; }
    used.add(i);
    replacements.set(i, rewriteParagraph(paragraphs[i], e.revised.trim()));
    applied.push(e);
  }
  if (replacements.size) {
    let k = -1;
    xml = xml.replace(/<w:p[ >][\s\S]*?<\/w:p>/g, (p) => { k++; return replacements.get(k) ?? p; });
    zip.file("word/document.xml", xml);
  }
  const buffer = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
  return { buffer, applied, missed };
}

/** Builds a safe download file name such as "Resume - Atlassian - Principal FDE.docx". */
export function tailoredFileName(base: string, company: string, title: string): string {
  const clean = (s: string) => s.replace(/[^\p{L}\p{N} _.,&()-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 50);
  return `${clean(base.replace(/\.docx$/i, "")) || "Resume"} - ${clean(company)} - ${clean(title)}.docx`;
}
