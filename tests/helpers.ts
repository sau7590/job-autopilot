import { readFileSync } from "node:fs";
import path from "node:path";
import type { Fetcher } from "@/lib/http";

export const fixture = (name: string) => readFileSync(path.join(import.meta.dirname, "fixtures", name), "utf8");

/** Fake fetch: maps URL substrings to fixture bodies; anything else is a 404. */
export function fakeFetch(routes: Record<string, string>): Fetcher {
  return (async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    for (const [k, body] of Object.entries(routes)) if (url.includes(k)) return new Response(body, { status: 200 });
    return new Response("not found", { status: 404 });
  }) as Fetcher;
}
