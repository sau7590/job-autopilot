/** Board names to try for a company: from its website ("databricks.com" -> "databricks") and from its name. */
export function slugCandidates(name: string, domain: string): string[] {
  const base = domain.replace(/^https?:\/\//, "").replace(/^www\./, "").split(/[./]/)[0];
  const n = name.toLowerCase().replace(/\(.*?\)/g, "").replace(/&/g, "and").trim();
  return [...new Set([base, n.replace(/[^a-z0-9]/g, ""), n.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")])]
    .filter((c) => c.length >= 2);
}

