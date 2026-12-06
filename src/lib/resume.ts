import mammoth from "mammoth";
import { extractText } from "unpdf";

export const RESUME_TYPES = {
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
  txt: "text/plain",
} as const;
export type ResumeExt = keyof typeof RESUME_TYPES;

export function resumeExt(fileName: string): ResumeExt | null {
  const ext = fileName.toLowerCase().split(".").pop();
  return ext === "docx" || ext === "pdf" || ext === "txt" ? ext : null;
}

/** Plain text from a resume file, with whitespace tidied for the prompts. */
export async function resumeText(buf: Buffer, ext: ResumeExt): Promise<string> {
  let text: string;
  if (ext === "docx") text = (await mammoth.extractRawText({ buffer: buf })).value;
  else if (ext === "pdf") text = (await extractText(new Uint8Array(buf), { mergePages: true })).text;
  else text = buf.toString("utf8");
  return text.replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
