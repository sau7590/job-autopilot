"use client";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

let client: SupabaseClient | null = null;
export function supabase(): SupabaseClient {
  client ??= createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
  return client;
}

/** Calls one of the app's API routes with the signed-in user's token. */
export async function api<T>(path: string, body: unknown): Promise<T> {
  const { data } = await supabase().auth.getSession();
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${data.session?.access_token ?? ""}` },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<T>;
}

async function authHeader() {
  const { data } = await supabase().auth.getSession();
  return { authorization: `Bearer ${data.session?.access_token ?? ""}` };
}

/** Uploads a file with form fields to an API route. */
export async function apiUpload<T>(path: string, fields: Record<string, string | File>): Promise<T> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  const res = await fetch(path, { method: "POST", headers: await authHeader(), body: form });
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<T>;
}

export async function apiGet<T>(path: string): Promise<T> {
  const res = await fetch(path, { headers: await authHeader() });
  if (!res.ok) throw new Error(await res.text());
  return res.json() as Promise<T>;
}

/** Downloads a file from an API route (with the user's token) and saves it in the browser. */
export async function apiDownload(path: string, fallbackName: string): Promise<void> {
  const res = await fetch(path, { headers: await authHeader() });
  if (!res.ok) throw new Error(await res.text());
  const cd = res.headers.get("content-disposition") ?? "";
  const name = decodeURIComponent(cd.match(/filename\*=UTF-8''([^;]+)/)?.[1] ?? cd.match(/filename="([^"]+)"/)?.[1] ?? fallbackName);
  saveBlob(await res.blob(), name);
}

export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Reads every row of a query in pages of 1000 (Supabase returns at most 1000 rows per request). */
export async function selectAll<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>, max = 20000): Promise<{ data: T[]; error: unknown }> {
  const out: T[] = [];
  for (let from = 0; from < max; from += 1000) {
    const { data: raw, error } = await page(from, Math.min(from + 999, max - 1));
    if (error) return { data: out, error };
    const data = raw as T[] | null;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return { data: out, error: null };
}
