import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const lit = (v: unknown): string => v == null ? "NULL" : typeof v === "number" ? String(v) : typeof v === "boolean" ? (v ? "1" : "0") : `'${(typeof v === "object" ? JSON.stringify(v) : String(v)).replaceAll("'", "''")}'`;
export function insert(table: string, rows: Record<string, unknown>[], tail = ""): string {
  let sql = "";
  for (let i = 0; i < rows.length; i += 40) {
    const keys = Object.keys(rows[0]!);
    sql += `INSERT INTO ${table} (${keys.map(snake).join(",")}) VALUES\n${rows.slice(i, i + 40).map((r) => `(${keys.map((k) => lit(r[k])).join(",")})`).join(",\n")}${tail};\n`;
  }
  return sql;
}
export const isRemote = process.argv.includes("--remote");
export function run(sql: string) {
  const dir = mkdtempSync(join(tmpdir(), "ewb-")), file = join(dir, "run.sql");
  writeFileSync(file, sql);
  try { execFileSync("npx", ["wrangler", "d1", "execute", "ewb-portal", ...(isRemote ? ["--env", "production", "--remote"] : ["--local"]), "--yes", "--file", file], { stdio: ["ignore", "ignore", "inherit"] }); }
  finally { rmSync(dir, { recursive: true }); }
}
