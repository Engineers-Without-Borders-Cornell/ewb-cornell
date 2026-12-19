/** Splits SQL into statements, leaving semicolons inside quotes and triggers alone. */
export function statements(sql: string): string[] {
  const out: string[] = []; let from = 0, quote = "", i = 0;
  for (; i < sql.length; i++) {
    const ch = sql[i]!;
    if (quote) { if (ch === quote) quote = ""; }
    else if (ch === "'" || ch === '"' || ch === "`") quote = ch;
    else if (ch === ";") {
      const s = sql.slice(from, i + 1).trim();
      if (/^CREATE\s+TRIGGER/i.test(s) && !/\bEND\s*;$/i.test(s)) continue;
      if (s !== ";") out.push(s);
      from = i + 1;
    }
  }
  if (quote || sql.slice(from).trim()) throw new Error("The export is cut off partway through a statement.");
  return out;
}

const named = (s: string, re: RegExp) => re.exec(s)?.[1] ?? "";

/**
 * Cloudflare exports each table followed by its rows, in alphabetical order, so a row can refer to a table that doesn't exist yet and the
 * file won't load. This puts every table first, then rows with the tables they depend on ahead of them, then indexes and triggers.
 */
export function orderDump(sql: string): string {
  const all = statements(sql), is = (re: RegExp) => all.filter((s) => re.test(s));
  const tables = is(/^CREATE TABLE/i), rows = new Map<string, string[]>(), done = new Set<string>(), sorted: string[] = [];
  for (const s of is(/^INSERT/i)) { const t = named(s, /^INSERT INTO\s+["`]?(\w+)/i); rows.set(t, [...(rows.get(t) ?? []), s]); }
  const needs = new Map(tables.map((s) => [named(s, /^CREATE TABLE\s+(?:IF NOT EXISTS\s+)?["`]?(\w+)/i), [...s.matchAll(/REFERENCES\s+["`]?(\w+)/gi)].map((m) => m[1]!)]));
  const visit = (t: string) => { if (done.has(t)) return; done.add(t); needs.get(t)?.forEach(visit); sorted.push(...(rows.get(t) ?? [])); rows.delete(t); };
  [...needs.keys()].forEach(visit);
  visit("sqlite_sequence"); // SQLite's own counter table: never listed, always there
  const other = all.filter((s) => !/^(CREATE TABLE|INSERT|PRAGMA)/i.test(s));
  const late = other.filter((s) => /^CREATE/i.test(s)), early = other.filter((s) => !/^CREATE/i.test(s));
  const result = [...is(/^PRAGMA/i), ...tables, ...early, ...sorted, ...late];
  if (result.length !== all.length) throw new Error("Some rows belong to a table that isn't in the export.");
  return `${result.join("\n")}\n`;
}
