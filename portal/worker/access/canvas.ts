import { and, asc, desc, eq, sql } from "drizzle-orm";
import { buildCanvasAttendance, type CanvasRow, toCsv } from "../../shared/csv.ts";
import { etDate } from "../../shared/time.ts";
import { rawStmt, runAll } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { newId } from "../lib/crypto.ts";
import { bad, forbidden, notFound } from "../lib/http.ts";
import { audit, type Ctx, isLead, requireMember, requireSeesAll, requireStaff, seesAll } from "./context.ts";
import { type AttachInput, attachmentsOf, replaceAttachments } from "./files.ts";
import { allGrades } from "./grades.ts";
import { managedBy, notAdvisor } from "./scope.ts";

const A = t.canvasAssignments, K = t.canvasStatuses;

/** Cornell blocks personal Canvas tokens, so v1 moves CSV files by hand. An LTI or developer-key version would implement this same interface. */
export interface CanvasAdapter {
  importScores(c: Ctx, file: { rows: CanvasRow[]; columns: { header: string; name: string; points: number | null }[]; hasSisUserId: boolean }): Promise<{ matched: number; confirmed: number; unmatched: { student: string; login: string; why: string }[]; unlinked: string[] }>;
  exportAttendance(c: Ctx): Promise<{ filename: string; csv: string; missing: string[] }>;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
export const csvAdapter: CanvasAdapter = {
  async importScores(c, file) {
    requireStaff(c);
    const [members, assignments] = await c.db.batch([
      c.db.select({ id: t.members.id, netid: t.people.netid, active: t.members.active }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).where(eq(t.members.semesterId, c.semester.id)),
      c.db.select().from(A).where(eq(A.semesterId, c.semester.id)),
    ]);
    const byNetid = new Map(members.map((m) => [m.netid, m])), seen = new Set<string>(), unmatched: { student: string; login: string; why: string }[] = [], matched: (CanvasRow & { memberId: string })[] = [];
    for (const r of file.rows) {
      const m = byNetid.get(r.login);
      const why = !r.login ? "No SIS Login ID in the file" : !m ? "Not on this semester's roster" : seen.has(r.login) ? "Appears twice in the file" : null;
      if (why) unmatched.push({ student: r.student, login: r.login, why }); else { seen.add(r.login); matched.push({ ...r, memberId: m!.id }); }
    }
    const link = new Map<string, string>();
    for (const col of file.columns) {
      const a = assignments.find((x) => x.canvasColumn === col.header) ?? assignments.find((x) => !x.canvasColumn && norm(x.name) === norm(col.name));
      if (a) link.set(col.header, a.id);
    }
    const id = newId(c.now);
    const people = JSON.stringify(matched.map((r) => [r.memberId, r.canvasId, r.sisUserId, r.section, r.student]));
    const scores = matched.flatMap((r) => Object.entries(r.scores).flatMap(([h, s]) => (link.has(h) ? [[link.get(h)!, r.memberId, s]] : [])));
    const j = (i: number) => sql.raw(`json_extract(value,'$[${i}]')`);
    await runAll(c.db, [
      rawStmt(c.db, sql`insert into canvas_identities (member_id, canvas_id, sis_user_id, section, student_label) select ${j(0)}, cast(${j(1)} as text), cast(${j(2)} as text), ${j(3)}, ${j(4)} from json_each(${people}) where true
        on conflict (member_id) do update set canvas_id=excluded.canvas_id, sis_user_id=excluded.sis_user_id, section=excluded.section, student_label=excluded.student_label`),
      ...[...link].map(([header, aid]) => c.db.update(A).set({ canvasColumn: header }).where(eq(A.id, aid))),
      rawStmt(c.db, sql`insert into canvas_statuses (assignment_id, member_id, confirmed_at, score, import_id) select ${j(0)}, ${j(1)}, ${c.now}, ${j(2)}, ${id} from json_each(${JSON.stringify(scores)}) where true
        on conflict (assignment_id, member_id) do update set confirmed_at=excluded.confirmed_at, score=excluded.score, import_id=excluded.import_id`),
      c.db.insert(t.canvasImports).values({ id, semesterId: c.semester.id, uploadedBy: c.user.name, at: c.now, matched: matched.length, hasSisUserId: file.hasSisUserId, unmatched }),
      audit(c, { action: "canvas.import", entityType: "canvas_import", entityId: id, after: { matched: matched.length, unmatched: unmatched.length, scores: scores.length } }),
    ]);
    return { matched: matched.length, confirmed: scores.length, unmatched, unlinked: file.columns.filter((x) => !link.has(x.header)).map((x) => x.name) };
  },

  /** Canvas's Attendance assignment covers G-Body, subteam and executive-team points: 15 + 15 + 6 = 36. */
  async exportAttendance(c) {
    requireSeesAll(c);
    const [[a], ids, [imp]] = await c.db.batch([
      c.db.select().from(A).where(and(eq(A.semesterId, c.semester.id), sql`lower(${A.name}) = 'attendance'`)),
      c.db.select({ i: t.canvasIdentities }).from(t.canvasIdentities).innerJoin(t.members, eq(t.members.id, t.canvasIdentities.memberId)).where(eq(t.members.semesterId, c.semester.id)),
      c.db.select().from(t.canvasImports).where(eq(t.canvasImports.semesterId, c.semester.id)).orderBy(desc(t.canvasImports.at)).limit(1),
    ]);
    if (!a) throw notFound("The Canvas assignment called Attendance");
    if (!a.canvasColumn || !imp) throw bad("First upload a gradebook export from Canvas. It holds the student IDs and the exact column name that Canvas needs.");
    const grades = await allGrades(c), missing: string[] = [], rows = [];
    for (const g of grades) {
      const i = ids.find((x) => x.i.memberId === g.member.id)?.i;
      if (!i) { if (g.member.course === "3400") missing.push(g.member.name); continue; }
      const lines = g.grade.lines.filter((l) => ["gbody", "subteam", "participation"].includes(l.key) && l.earned != null), w = lines.reduce((s, l) => s + l.weight, 0);
      rows.push({ student: i.studentLabel, canvasId: i.canvasId, sisUserId: i.sisUserId, login: g.member.netid, section: i.section, score: w ? Math.round((lines.reduce((s, l) => s + l.earned!, 0) / w) * a.points * 100) / 100 : null });
    }
    return { filename: `canvas-attendance-${etDate(c.now)}.csv`, csv: buildCanvasAttendance(rows, a.canvasColumn, a.points, imp.hasSisUserId), missing };
  },
};

export async function canvasList(c: Ctx) {
  const leads = seesAll(c.user) || isLead(c.user), me = c.user.memberId ?? "";
  const [assignments, mine, members, all, imports] = await c.db.batch([
    c.db.select().from(A).where(eq(A.semesterId, c.semester.id)).orderBy(asc(A.sort)),
    c.db.select().from(K).where(eq(K.memberId, me)),
    c.db.select({ id: t.members.id, name: t.people.name, subteam: t.subteams.name }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).leftJoin(t.subteams, eq(t.subteams.id, t.members.subteamId)).where(and(managedBy(c), notAdvisor)).orderBy(t.people.name),
    c.db.select({ assignmentId: K.assignmentId, memberId: K.memberId, selfReportedAt: K.selfReportedAt, confirmedAt: K.confirmedAt }).from(K).innerJoin(t.members, eq(t.members.id, K.memberId)).where(managedBy(c)),
    c.db.select().from(t.canvasImports).where(eq(t.canvasImports.semesterId, c.semester.id)).orderBy(desc(t.canvasImports.at)).limit(5),
  ]);
  const shots = await attachmentsOf(c.db, "canvas", assignments.map((a) => `${a.id}:${me}`));
  return { assignments: assignments.map((a) => ({ ...a, mine: mine.find((m) => m.assignmentId === a.id) ?? null, attachments: shots.get(`${a.id}:${me}`) ?? [] })), members: leads ? members : [], statuses: leads ? all : [], imports: seesAll(c.user) ? imports : [] };
}
export async function saveCanvasAssignment(c: Ctx, id: string | null, v: { name: string; dueAt: number | null; points: number; url: string | null }) {
  requireStaff(c);
  if (id) { const [a] = await c.db.select().from(A).where(and(eq(A.id, id), eq(A.semesterId, c.semester.id))); if (!a) throw notFound("That assignment"); }
  await (id ? c.db.update(A).set(v).where(eq(A.id, id)) : c.db.insert(A).values({ id: newId(c.now), semesterId: c.semester.id, sort: sql`(select coalesce(max(sort),0)+1 from canvas_assignments where semester_id = ${c.semester.id})`, ...v }));
}
export async function selfReport(c: Ctx, assignmentId: string, v: { done: boolean; attachments: AttachInput[] }) {
  const memberId = requireMember(c), [a] = await c.db.select().from(A).where(and(eq(A.id, assignmentId), eq(A.semesterId, c.semester.id)));
  if (!a) throw notFound("That assignment");
  const set = { selfReportedAt: v.done ? c.now : null };
  await runAll(c.db, [c.db.insert(K).values({ assignmentId, memberId, ...set }).onConflictDoUpdate({ target: [K.assignmentId, K.memberId], set }), ...(await replaceAttachments(c, "canvas", `${assignmentId}:${memberId}`, v.attachments))]);
}

export async function exportGradebook(c: Ctx) {
  if (!seesAll(c.user)) throw forbidden("Only E-Board can export the gradebook.");
  const rows = await allGrades(c), keys = ["gbody", "subteam", "participation", "surveys", "evaluations", "reflections", "deliverables"], parts = ["quality", "responsiveness", "presentations", "effort"];
  const get = (ls: { key: string; earned: number | null }[], k: string) => ls.find((l) => l.key === k)?.earned ?? null;
  return { filename: `gradebook-${c.semester.name.toLowerCase().replaceAll(" ", "-")}-${etDate(c.now)}.csv`, csv: toCsv([
    ["NetID", "Name", "Subteam", "Course", "Percent so far", "Status", "Reasons", ...keys, ...parts.map((p) => `deliverables: ${p}`)],
    ...rows.map((r) => [r.member.netid, r.member.name, r.member.subteam, r.member.course, r.grade.percent, r.grade.status, r.grade.reasons.join(" "), ...keys.map((k) => get(r.grade.lines, k)), ...parts.map((k) => get(r.grade.parts, k))]),
  ]) };
}
