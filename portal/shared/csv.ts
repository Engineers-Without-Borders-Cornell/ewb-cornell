/** RFC 4180 parser: quotes, escaped quotes, CRLF, BOM. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = "", q = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) {
      if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell); cell = ""; rows.push(row); row = [];
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}
/** `safe` prefixes cells a spreadsheet would run as a formula. Off for Canvas, which needs exact values. */
export function toCsv(rows: (string | number | null | undefined)[][], safe = true): string {
  return rows.map((r) => r.map((v) => {
    let s = v == null ? "" : String(v);
    if (safe && typeof v === "string" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  }).join(",")).join("\r\n") + "\r\n";
}

/* ---------- Canvas gradebook files ---------- */

export interface CanvasRow { student: string; canvasId: string; sisUserId: string; login: string; section: string; scores: Record<string, number> }
export interface CanvasFile { rows: CanvasRow[]; columns: { header: string; name: string; canvasId: string | null; points: number | null }[]; hasSisUserId: boolean }

/** Canvas exports put "Points Possible" under the header, and sometimes a "Manual Posting" row above it. */
export function parseCanvasGradebook(text: string): CanvasFile | { error: string } {
  const [head, ...body] = parseCsv(text);
  if (!head) return { error: "The file is empty." };
  const h = head.map((x) => x.trim());
  const col = (n: string) => h.indexOf(n);
  const iStudent = col("Student"), iId = col("ID"), iLogin = col("SIS Login ID"), iSection = col("Section"), iSis = col("SIS User ID");
  const missing = Object.entries({ Student: iStudent, ID: iId, "SIS Login ID": iLogin, Section: iSection }).filter(([, i]) => i < 0).map(([n]) => n);
  if (missing.length) return { error: `This doesn't look like a Canvas gradebook export. Missing: ${missing.join(", ")}.` };
  const last = Math.max(iStudent, iId, iLogin, iSection, iSis);
  const pointsRow = body.find((r) => (r[iStudent] ?? "").trim().toLowerCase() === "points possible");
  const columns = h.slice(last + 1).map((header, k) => {
    const m = header.match(/^(.*) \((\d+)\)$/);
    const pts = Number(pointsRow?.[last + 1 + k]);
    return { header, name: (m?.[1] ?? header).trim(), canvasId: m?.[2] ?? null, points: pointsRow?.[last + 1 + k]?.trim() && Number.isFinite(pts) ? pts : null, i: last + 1 + k };
  }).filter((c) => c.canvasId);
  const rows = body.filter((r) => (r[iId] ?? "").trim() && !/^student, test$/i.test((r[iStudent] ?? "").trim())).map((r) => {
    const scores: Record<string, number> = {};
    for (const c of columns) { const v = (r[c.i] ?? "").trim(); if (v !== "" && Number.isFinite(Number(v))) scores[c.header] = Number(v); }
    return { student: (r[iStudent] ?? "").trim(), canvasId: r[iId]!.trim(), sisUserId: iSis < 0 ? "" : (r[iSis] ?? "").trim(), login: (r[iLogin] ?? "").trim().toLowerCase().replace(/@cornell\.edu$/, ""), section: (r[iSection] ?? "").trim(), scores };
  });
  return { rows, columns: columns.map(({ i: _i, ...c }) => c), hasSisUserId: iSis >= 0 };
}

export function buildCanvasAttendance(rows: { student: string; canvasId: string; sisUserId: string; login: string; section: string; score: number | null }[], column: string, points: number, withSisUserId: boolean): string {
  const id = withSisUserId ? ["SIS User ID"] : [];
  return toCsv([
    ["Student", "ID", ...id, "SIS Login ID", "Section", column],
    ["    Points Possible", "", ...id.map(() => ""), "", "", points],
    ...rows.map((r) => [r.student, r.canvasId, ...id.map(() => r.sisUserId), r.login, r.section, r.score]),
  ], false);
}
