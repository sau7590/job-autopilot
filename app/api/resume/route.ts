import { requireUser } from "@/lib/auth";
import { serviceClient } from "@/lib/store";
import { RESUME_TYPES, resumeExt, resumeText } from "@/lib/resume";

export const runtime = "nodejs";
const BUCKET = "resumes";
const MAX_BYTES = 5 * 1024 * 1024;
const KEYS = new Set(["fde", "ai_manager"]);

/**
 * Upload a resume (.docx, .pdf or .txt). The original file is kept in private storage for applications,
 * and its text goes into the profile for scoring and tailoring.
 */
export async function POST(req: Request) {
  try {
    const userId = await requireUser(req);
    const form = await req.formData();
    const file = form.get("file"), key = String(form.get("key") ?? "");
    if (!(file instanceof File) || !KEYS.has(key)) return new Response("Send a file and a resume key", { status: 400 });
    if (file.size > MAX_BYTES) return new Response("File is over 5 MB", { status: 413 });
    const ext = resumeExt(file.name);
    if (!ext) return new Response("Use a .docx, .pdf or .txt file", { status: 415 });

    const buf = Buffer.from(await file.arrayBuffer());
    const text = await resumeText(buf, ext);
    if (text.length < 200) return new Response("Could not read enough text from that file. If it is a scanned PDF, upload the .docx instead.", { status: 422 });

    const db = serviceClient();
    const { data: buckets } = await db.storage.listBuckets();
    if (!buckets?.some((b) => b.name === BUCKET)) await db.storage.createBucket(BUCKET, { public: false, fileSizeLimit: MAX_BYTES });
    const path = `${userId}/${key}.${ext}`;
    const up = await db.storage.from(BUCKET).upload(path, buf, { contentType: RESUME_TYPES[ext], upsert: true });
    if (up.error) return new Response(`Storage error: ${up.error.message}`, { status: 500 });

    const { data: prof } = await db.from("profiles").select("resumes, settings").eq("user_id", userId).single();
    const resumes = { ...(prof?.resumes ?? {}), [key]: text };
    const files = { ...(prof?.settings?.resumeFiles ?? {}), [key]: { path, name: file.name, uploadedAt: new Date().toISOString() } };
    const { error } = await db.from("profiles").update({ resumes, settings: { ...(prof?.settings ?? {}), resumeFiles: files } }).eq("user_id", userId);
    if (error) return new Response(error.message, { status: 500 });
    return Response.json({ text, file: files[key] });
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
}

/** A short-lived download link for the user's own stored resume file. */
export async function GET(req: Request) {
  try {
    const userId = await requireUser(req);
    const key = new URL(req.url).searchParams.get("key") ?? "";
    if (!KEYS.has(key)) return new Response("Unknown resume", { status: 400 });
    const db = serviceClient();
    const { data: prof } = await db.from("profiles").select("settings").eq("user_id", userId).single();
    const path = prof?.settings?.resumeFiles?.[key]?.path as string | undefined;
    if (!path || !path.startsWith(`${userId}/`)) return new Response("No file uploaded", { status: 404 });
    const { data, error } = await db.storage.from(BUCKET).createSignedUrl(path, 300);
    if (error) return new Response(error.message, { status: 500 });
    return Response.json({ url: data.signedUrl });
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
}
