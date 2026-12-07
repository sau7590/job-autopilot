/** Parses LinkedIn's "Connections.csv" data export and finds warm contacts at a company. */
export interface Connection {
  firstName: string;
  lastName: string;
  url: string;
  company: string;
  position: string;
  /** "06 Dec 2026" in the export, kept as an ISO date. */
  connectedOn?: string;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === ",") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

export function parseConnectionsCsv(csv: string): Connection[] {
  const lines = csv.split(/\r?\n/);
  // LinkedIn puts a few "Notes:" lines before the header row.
  const headerIdx = lines.findIndex((l) => /^First Name,/i.test(l));
  if (headerIdx < 0) return [];
  const header = parseCsvLine(lines[headerIdx]).map((h) => h.toLowerCase());
  const col = (name: string) => header.indexOf(name);
  const idx = { f: col("first name"), l: col("last name"), u: col("url"), c: col("company"), p: col("position"), d: col("connected on") };
  return lines
    .slice(headerIdx + 1)
    .filter((l) => l.trim())
    .map(parseCsvLine)
    .map((r) => {
      const d = idx.d >= 0 && r[idx.d] ? new Date(`${r[idx.d]} UTC`) : null;
      return { firstName: r[idx.f] ?? "", lastName: r[idx.l] ?? "", url: r[idx.u] ?? "", company: r[idx.c] ?? "", position: r[idx.p] ?? "",
        ...(d && !Number.isNaN(d.getTime()) ? { connectedOn: d.toISOString().slice(0, 10) } : {}) };
    })
    .filter((c) => c.company);
}

/** A company name reduced for matching: "Kroger Technology & Digital, Inc." -> "kroger". */
export function normCompany(s: string): string {
  return s.toLowerCase().replace(/\(.*?\)/g, " ").replace(/&/g, " and ")
    .replace(/\b(inc|llc|ltd|plc|corp|corporation|company|co|group|holdings|technologies|technology|digital|labs|the|and)\b\.?/g, " ")
    .replace(/[^a-z0-9]/g, "");
}

/** Your 1st-degree connections who work at a company. Short names (4 letters or fewer) must match exactly. */
export function contactsAt(company: string, connections: Connection[]): Connection[] {
  const target = normCompany(company);
  if (!target) return [];
  return connections.filter((c) => {
    const n = normCompany(c.company);
    if (!n) return false;
    if (n === target) return true;
    return n.length > 4 && target.length > 4 && (n.startsWith(target) || target.startsWith(n));
  });
}

/** Contacts most likely to help first: recruiters and hiring leaders in AI, data and engineering. */
export function referralRank(c: Pick<Connection, "position">): number {
  const p = c.position.toLowerCase();
  let r = 0;
  if (/recruit|talent|sourc|hiring|people partner/.test(p)) r += 3;
  if (/\b(head|director|vp|vice president|chief|cto|manager|lead|principal)\b/.test(p)) r += 2;
  if (/\b(ai|ml|machine learning|data|genai|llm|engineer|engineering|platform|applied)\b/.test(p)) r += 2;
  return r;
}

/** Connections whose LinkedIn posts are worth watching for hiring news, best first. */
export function postWatchList(connections: Connection[], max = 200): Connection[] {
  return connections.filter((c) => c.url).map((c) => [c, referralRank(c)] as const).filter(([, r]) => r > 0)
    .sort((a, b) => b[1] - a[1]).slice(0, max).map(([c]) => c);
}

/** Employers in your network with how many of your connections work there, biggest first. */
export function networkCompanies(connections: Connection[]): { name: string; norm: string; connections: number }[] {
  const by = new Map<string, { name: string; norm: string; connections: number }>();
  for (const c of connections) {
    const n = normCompany(c.company);
    if (!n) continue;
    const e = by.get(n) ?? { name: c.company.trim(), norm: n, connections: 0 };
    e.connections++;
    by.set(n, e);
  }
  return [...by.values()].sort((a, b) => b.connections - a.connections);
}

/** LinkedIn's "Company Follows.csv": the companies you follow. */
export function parseCompanyFollows(csv: string): string[] {
  const lines = csv.split(/\r?\n/);
  const h = lines.findIndex((l) => /^Organization,/i.test(l));
  if (h < 0) return [];
  return lines.slice(h + 1).filter((l) => l.trim()).map((l) => parseCsvLine(l)[0]).filter(Boolean);
}
