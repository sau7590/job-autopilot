export type Fetcher = typeof fetch;

export async function getJson<T>(url: string, fetcher: Fetcher = fetch, init?: RequestInit): Promise<T> {
  const res = await fetcher(url, { ...init, headers: { accept: "application/json", ...(init?.headers ?? {}) } });
  if (!res.ok) throw new Error(`GET ${url} failed: ${res.status}`);
  return (await res.json()) as T;
}

export function stripHtml(html: string): string {
  return html
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function looksRemote(...texts: (string | undefined)[]): boolean {
  return texts.some((t) => !!t && /\bremote\b/i.test(t));
}
