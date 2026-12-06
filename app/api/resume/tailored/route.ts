import JSZip from "jszip";
import { requireUserOrHelper as requireUser } from "@/lib/helper";
import { serviceClient } from "@/lib/store";
import { applyResumeEdits, tailoredFileName, type ResumeEdit } from "@/lib/docx";
import { RESUME_TYPES } from "@/lib/resume";

export const runtime = "nodejs";
export const maxDuration = 60;

type Row = { id: string; title: string; company: string; track: string; tailored: { resume_edits?: ResumeEdit[] } | null };

/**
 * Downloads tailored resumes: your uploaded .docx with the approved job's line edits applied.
 * One job id gives a .docx; several give a .zip. No Claude call happens here, the edits were written at approval.
 */
export async function GET(req: Request) {
  try {
    const userId = await requireUser(req);
    const ids = (new URL(req.url).searchParams.get("jobIds") ?? "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 100);
    if (!ids.length) return new Response("Pass jobIds", { status: 400 });
    const db = serviceClient();
    const [{ data: jobs }, { data: prof }] = await Promise.all([
      db.from("jobs").select("id, title, company, track, tailored").eq("user_id", userId).in("id", ids),
      db.from("profiles").select("settings").eq("user_id", userId).single(),
    ]);
    const files = (prof?.settings?.resumeFiles ?? {}) as Record<string, { path: string; name: string }>;
    const tracks = (prof?.settings?.tracks ?? []) as { id: string; resumeKey: string }[];
    const originals = new Map<string, Buffer>();
    const out: { name: string; buffer: Buffer; applied: number; missed: number }[] = [];
    const problems: string[] = [];

    for (const job of (jobs ?? []) as Row[]) {
      const edits = job.tailored?.resume_edits;
      if (!edits?.length) { problems.push(`${job.company}: not tailored yet (approve it, or press Re-tailor)`); continue; }
      const key = tracks.find((t) => t.id === job.track)?.resumeKey ?? job.track;
      const file = files[key] ?? Object.values(files)[0];
      if (!file?.path?.startsWith(`${userId}/`)) { problems.push(`${job.company}: upload your resume in Settings first`); continue; }
      if (!file.path.endsWith(".docx")) { problems.push(`${job.company}: tailored files need a .docx resume (yours is ${file.name})`); continue; }
      if (!originals.has(file.path)) {
        const { data, error } = await db.storage.from("resumes").download(file.path);
        if (error || !data) { problems.push(`${job.company}: could not read your resume file`); continue; }
        originals.set(file.path, Buffer.from(await data.arrayBuffer()));
      }
      const r = await applyResumeEdits(originals.get(file.path)!, edits);
      out.push({ name: tailoredFileName(file.name, job.company, job.title), buffer: r.buffer, applied: r.applied.length, missed: r.missed.length });
    }

    if (!out.length) return new Response(problems.join("\n") || "Nothing to download", { status: 409 });
    if (out.length === 1 && ids.length === 1) {
      return new Response(new Uint8Array(out[0].buffer), {
        headers: {
          "content-type": RESUME_TYPES.docx,
          "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(out[0].name)}`,
          "x-edits-applied": String(out[0].applied),
        },
      });
    }
    const zip = new JSZip();
    const names = new Set<string>();
    for (const f of out) {
      let n = f.name, i = 2;
      while (names.has(n)) n = f.name.replace(/\.docx$/, ` (${i++}).docx`);
      names.add(n);
      zip.file(n, f.buffer);
    }
    if (problems.length) zip.file("not included.txt", problems.join("\n"));
    const buf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
    return new Response(new Uint8Array(buf), {
      headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="tailored-resumes-${new Date().toISOString().slice(0, 10)}.zip"` },
    });
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
}
