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

/** Job descriptions that say the role can be done remotely ("Open to remote locations", "fully remote", ...). */
export function remoteInText(text: string | undefined): boolean {
  if (!text) return false;
  const t = text.slice(0, 6000);
  if (/\b(not (a )?remote|no remote|remote work is not|this role is not remote|in[- ]office only|onsite only|on-site only)\b/i.test(t)) return false;
  return /\b(open to remote|remote[- ]friendly|fully remote|100% remote|remote[- ]first|remote[- ]eligible|remote within the (us|u\.s\.|united states)|work remotely|remote \((us|u\.s\.|usa)\)|remote,? (us|usa|united states)|can be remote|may be remote|remote or hybrid|hybrid or remote|remote opportunity)\b/i.test(t);
}
