/** Parses LinkedIn's "Connections.csv" data export and finds warm contacts at a company. */
export interface Connection {
  firstName: string;
  lastName: string;
  url: string;
  company: string;
  position: string;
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
  const idx = { f: col("first name"), l: col("last name"), u: col("url"), c: col("company"), p: col("position") };
  return lines
    .slice(headerIdx + 1)
    .filter((l) => l.trim())
    .map(parseCsvLine)
    .map((r) => ({ firstName: r[idx.f] ?? "", lastName: r[idx.l] ?? "", url: r[idx.u] ?? "", company: r[idx.c] ?? "", position: r[idx.p] ?? "" }))
    .filter((c) => c.company);
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(inc|llc|corp|corporation|company|co)$/g, "");

export function contactsAt(company: string, connections: Connection[]): Connection[] {
  const target = norm(company);
  if (!target) return [];
  return connections.filter((c) => {
    const n = norm(c.company);
    return n === target || (n.length > 3 && (n.startsWith(target) || target.startsWith(n)));
  });
}
