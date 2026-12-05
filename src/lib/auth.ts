import { serviceClient } from "@/lib/store";

/** Verifies the caller's Supabase access token and returns their user id. */
export async function requireUser(req: Request): Promise<string> {
  const token = req.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!token) throw new Response("Unauthorized", { status: 401 });
  const { data, error } = await serviceClient().auth.getUser(token);
  if (error || !data.user) throw new Response("Unauthorized", { status: 401 });
  return data.user.id;
}
