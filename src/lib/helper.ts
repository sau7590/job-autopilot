import { createHash, randomBytes } from "node:crypto";
import { serviceClient } from "@/lib/store";
import { requireUser } from "@/lib/auth";

export const hashKey = (key: string) => createHash("sha256").update(key).digest("hex");
export const newHelperKey = () => `jah_${randomBytes(24).toString("hex")}`;

/** The Chrome apply helper sends the key made in Settings; the app stores only its hash. */
export async function requireHelper(req: Request): Promise<string> {
  const key = req.headers.get("x-helper-key")?.trim();
  if (!key || !key.startsWith("jah_")) throw new Response("Missing apply helper key", { status: 401 });
  const { data } = await serviceClient().from("profiles").select("user_id").eq("settings->>helperKeyHash", hashKey(key)).limit(1);
  if (!data?.length) throw new Response("Unknown apply helper key. Make a new one in Settings.", { status: 401 });
  return data[0].user_id as string;
}

/** Signed-in portal user, or the apply helper. */
export async function requireUserOrHelper(req: Request): Promise<string> {
  return req.headers.get("x-helper-key") ? requireHelper(req) : requireUser(req);
}

/** CORS for the extension, which calls the app from linkedin.com pages. */
export const corsHeaders = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, x-helper-key", "access-control-allow-methods": "GET, POST, OPTIONS" };
export const preflight = () => new Response(null, { status: 204, headers: corsHeaders });
export function cors(res: Response): Response {
  const h = new Headers(res.headers);
  for (const [k, v] of Object.entries(corsHeaders)) h.set(k, v);
  return new Response(res.body, { status: res.status, headers: h });
}
