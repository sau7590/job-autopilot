import { requireUser } from "@/lib/auth";
import { serviceClient } from "@/lib/store";
import { hashKey, newHelperKey } from "@/lib/helper";

export const runtime = "nodejs";

/** Makes a new key for the Chrome apply helper. Shown once; only its hash is kept, and a new key replaces the old one. */
export async function POST(req: Request) {
  try {
    const userId = await requireUser(req);
    const db = serviceClient();
    const { data: prof } = await db.from("profiles").select("settings").eq("user_id", userId).single();
    const key = newHelperKey();
    const { error } = await db.from("profiles").update({ settings: { ...(prof?.settings ?? {}), helperKeyHash: hashKey(key) } }).eq("user_id", userId);
    if (error) return new Response(error.message, { status: 500 });
    return Response.json({ key, hash: hashKey(key) });
  } catch (e) {
    if (e instanceof Response) return e;
    throw e;
  }
}
