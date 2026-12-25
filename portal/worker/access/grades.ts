import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import { computeGrade, type GradeInput, type GradeResult } from "../../shared/rules.ts";
import { weekOf } from "../../shared/time.ts";
import { runAll } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { newId } from "../lib/crypto.ts";
import { bad, forbidden, notFound } from "../lib/http.ts";
import { countsFor, emptyKinds } from "./attendance.ts";
import { audit, canManageMember, type Ctx, getMember, oversees, requireFlag, requireMember, requireStaff, seesAll } from "./context.ts";
import { managedBy, notAdvisor } from "./scope.ts";

export interface GradeRow { member: { id: string; name: string; netid: string; subteam: string | null; subteamId: string | null; course: "3400" | "1400" | "none"; isLead: boolean; execTeamId: string | null }; grade: GradeResult; weekly: { weekOf: string; score: number }[]; evaluation: number | null }

/** Loads every input in a fixed number of queries, then runs the shared formula per member. */
async function compute(c: Ctx, who: SQL, final = false): Promise<GradeRow[]> {
  const ids = sql`select ${t.members.id} from ${t.members} where ${who}`;
  const [members, dels, subs, surveys, done, refl, resp, talks, weekly, evals, tasks, snaps, asg] = await c.db.batch([
    c.db.select({ id: t.members.id, name: t.people.name, netid: t.people.netid, subteam: t.subteams.name, subteamId: t.members.subteamId, course: t.members.course, execTeamId: t.members.execTeamId, joinedOn: t.members.joinedOn,
      lead: sql<number>`exists (select 1 from member_roles r where r.member_id = ${t.members.id} and r.role = 'subteam_lead')` }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).leftJoin(t.subteams, eq(t.subteams.id, t.members.subteamId)).where(and(who, notAdvisor)).orderBy(t.people.name),
    c.db.select().from(t.deliverables).where(and(eq(t.deliverables.semesterId, c.semester.id), eq(t.deliverables.published, true))),
    c.db.select({ d: t.submissions.deliverableId, m: t.submissions.memberId, status: t.submissions.status, score: t.submissions.score, daysLate: t.submissions.daysLate, over: t.submissions.lateOverride }).from(t.submissions).where(sql`${t.submissions.memberId} in (${ids})`),
    c.db.select().from(t.surveys).where(eq(t.surveys.semesterId, c.semester.id)),
    c.db.select().from(t.surveyStatuses).where(sql`${t.surveyStatuses.memberId} in (${ids})`),
    c.db.select({ id: t.reflections.id, dueAt: t.reflections.dueAt }).from(t.reflections).where(eq(t.reflections.semesterId, c.semester.id)),
    c.db.select({ r: t.reflectionResponses.reflectionId, m: t.reflectionResponses.memberId, at: t.reflectionResponses.submittedAt }).from(t.reflectionResponses).where(sql`${t.reflectionResponses.memberId} in (${ids})`),
    c.db.select({ m: t.presentations.memberId, score: t.presentations.score }).from(t.presentations).where(sql`${t.presentations.memberId} in (${ids})`),
    c.db.select({ m: t.weeklyScores.memberId, weekOf: t.weeklyScores.weekOf, score: t.weeklyScores.score }).from(t.weeklyScores).where(sql`${t.weeklyScores.memberId} in (${ids})`).orderBy(asc(t.weeklyScores.weekOf)),
    c.db.select({ m: t.evaluations.memberId, score: t.evaluations.score }).from(t.evaluations).where(sql`${t.evaluations.memberId} in (${ids})`),
    c.db.select({ m: t.execTasks.memberId, total: sql<number>`count(*)`, done: sql<number>`sum(${t.execTasks.completedAt} is not null)` }).from(t.execTasks).where(sql`${t.execTasks.memberId} in (${ids}) and (${t.execTasks.completedAt} is not null or ${t.execTasks.dueAt} < ${c.now})`).groupBy(t.execTasks.memberId),
    c.db.select().from(t.gradeSnapshots).where(sql`${t.gradeSnapshots.memberId} in (${ids})`),
    c.db.select({ d: t.deliverableAssignees.deliverableId, m: t.deliverableAssignees.memberId }).from(t.deliverableAssignees).where(sql`${t.deliverableAssignees.memberId} in (${ids})`),
  ]);
  const counts = await countsFor(c, who);
  const by = <T extends { m: string }>(rows: T[]) => { const o = new Map<string, T[]>(); for (const r of rows) { const l = o.get(r.m); if (l) l.push(r); else o.set(r.m, [r]); } return (id: string) => o.get(id) ?? []; };
  const subsOf = by(subs), doneOf = by(done.map((d) => ({ ...d, m: d.memberId }))), respOf = by(resp), talksOf = by(talks), weekOf_ = by(weekly), evalOf = by(evals), tasksOf = by(tasks);
  return members.map(({ lead, joinedOn, ...m }) => {
    const mine = subsOf(m.id), tk = tasksOf(m.id)[0], input: GradeInput = {
      course: m.course, isLead: !!lead, hasExecTeam: !!m.execTeamId, attendance: counts.get(m.id) ?? emptyKinds(),
      tasks: { done: tk?.done ?? 0, total: tk?.total ?? 0 },
      surveys: surveys.map((s) => ({ dueAt: s.dueAt, completedAt: doneOf(m.id).find((x) => x.surveyId === s.id)?.completedAt ?? null })),
      evaluation: evalOf(m.id)[0]?.score ?? null,
      reflections: refl.map((r) => ({ dueAt: r.dueAt, submittedAt: respOf(m.id).find((x) => x.r === r.id)?.at ?? null })),
      // Work for named people counts only for them, wherever their main subteam is.
      deliverables: dels.filter((d) => (d.audience === "people" ? asg.some((a) => a.d === d.id && a.m === m.id) : !d.subteamId || d.subteamId === m.subteamId) && d.dueAt >= Date.parse(joinedOn)).map((d) => { const s = mine.find((x) => x.d === d.id), submitted = !!s && s.status !== "draft"; return { points: d.points, isMajor: d.isMajor, dueAt: d.dueAt, submitted, score: s?.status === "reviewed" ? s.score : null, daysLate: submitted ? s.over ?? s.daysLate : 0 }; }),
      presentations: talksOf(m.id).map((x) => x.score), weekly: weekOf_(m.id).map((x) => x.score),
    };
    const snap = c.readOnly && !final ? snaps.find((s) => s.memberId === m.id)?.result : undefined;
    return { member: { ...m, isLead: !!lead }, grade: snap ?? computeGrade(input, c.semester.settings, c.now, final), weekly: weekOf_(m.id).map(({ m: _m, ...x }) => x), evaluation: input.evaluation };
  });
}

/** For archiving and exports. Callers check that the user is staff. */
export const allGrades = (c: Ctx, final = false) => compute(c, and(eq(t.members.semesterId, c.semester.id), eq(t.members.active, true))!, final);

export async function gradebook(c: Ctx) {
  requireFlag(c, "gradebook");
  if (!oversees(c.user)) throw forbidden("Only leads and E-Board can open the gradebook.");
  const rows = await compute(c, managedBy(c));
  // Your own row follows the same switch as everyone's Standing page.
  const shown = rows.filter((r) => r.member.id !== c.user.memberId || c.flags.member_grades || seesAll(c.user));
  return { rows: shown.map((r) => ({ ...r, canScore: canManageMember(c.user, r.member) })), settings: c.semester.settings.grading };
}
/** E-Board chooses whether members see their computed standing. Attendance and checklists always show. */
export async function myGrade(c: Ctx) {
  const id = requireMember(c), [row] = await compute(c, and(eq(t.members.semesterId, c.semester.id), eq(t.members.id, id))!);
  const surveys = await c.db.select({ id: t.surveys.id, title: t.surveys.title, url: t.surveys.url, dueAt: t.surveys.dueAt, completedAt: t.surveyStatuses.completedAt }).from(t.surveys).leftJoin(t.surveyStatuses, and(eq(t.surveyStatuses.surveyId, t.surveys.id), eq(t.surveyStatuses.memberId, id))).where(eq(t.surveys.semesterId, c.semester.id)).orderBy(asc(t.surveys.dueAt));
  return { visible: c.flags.member_grades, settings: c.semester.settings.grading, surveys, row: c.flags.member_grades ? row ?? null : null };
}
export async function memberGrade(c: Ctx, memberId: string) {
  requireFlag(c, "gradebook");
  const m = await getMember(c, memberId);
  if (m.id === c.user.memberId) return (await myGrade(c)).row;
  const [row] = await compute(c, and(eq(t.members.semesterId, c.semester.id), eq(t.members.id, memberId))!);
  return row ? { ...row, canScore: canManageMember(c.user, m) } : null;
}

export async function setWeekly(c: Ctx, v: { memberId: string; weekOf: string; score: number | null; note?: string | null }) {
  await getMember(c, v.memberId, "manage");
  const W = t.weeklyScores, week = weekOf(v.weekOf), key = and(eq(W.memberId, v.memberId), eq(W.weekOf, week));
  const [was] = await c.db.select().from(W).where(key);
  const set = { score: v.score ?? 0, note: v.note ?? null, scoredBy: c.user.name, at: c.now };
  await runAll(c.db, [
    v.score == null ? c.db.delete(W).where(key) : c.db.insert(W).values({ id: newId(c.now), memberId: v.memberId, weekOf: week, ...set }).onConflictDoUpdate({ target: [W.memberId, W.weekOf], set }),
    audit(c, { action: "score.weekly", entityType: "weekly_score", entityId: week, subject: v.memberId, before: was ? { score: was.score } : null, after: { score: v.score }, note: v.note }),
  ]);
}
/** Leads enter these for their subteam. A co-lead, the subteam's E-Board members or an admin enter them for a lead. */
export async function setEvaluation(c: Ctx, memberId: string, v: { score: number; note?: string | null }) {
  await getMember(c, memberId, "manage");
  const [was] = await c.db.select().from(t.evaluations).where(eq(t.evaluations.memberId, memberId)), set = { ...v, scoredBy: c.user.name, at: c.now };
  await runAll(c.db, [c.db.insert(t.evaluations).values({ memberId, ...set }).onConflictDoUpdate({ target: t.evaluations.memberId, set }), audit(c, { action: "score.evaluation", entityType: "evaluation", entityId: memberId, subject: memberId, before: was ? { score: was.score } : null, after: { score: v.score }, note: v.note })]);
}

/* ---------- Surveys ---------- */

export async function surveyBoard(c: Ctx) {
  if (!oversees(c.user)) throw forbidden("Only leads and E-Board can see this.");
  const who = managedBy(c);
  const [surveys, members, done] = await c.db.batch([
    c.db.select().from(t.surveys).where(eq(t.surveys.semesterId, c.semester.id)).orderBy(asc(t.surveys.dueAt)),
    c.db.select({ id: t.members.id, name: t.people.name, subteam: t.subteams.name }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).leftJoin(t.subteams, eq(t.subteams.id, t.members.subteamId)).where(and(who, notAdvisor)).orderBy(t.people.name),
    c.db.select({ surveyId: t.surveyStatuses.surveyId, memberId: t.surveyStatuses.memberId, completedAt: t.surveyStatuses.completedAt }).from(t.surveyStatuses).innerJoin(t.members, eq(t.members.id, t.surveyStatuses.memberId)).where(who),
  ]);
  return { surveys, members, done };
}
export async function saveSurvey(c: Ctx, id: string | null, v: { title: string; url: string | null; dueAt: number }) {
  requireStaff(c);
  if (id) { const [s] = await c.db.select().from(t.surveys).where(and(eq(t.surveys.id, id), eq(t.surveys.semesterId, c.semester.id))); if (!s) throw notFound("That survey"); }
  await (id ? c.db.update(t.surveys).set(v).where(eq(t.surveys.id, id)) : c.db.insert(t.surveys).values({ id: newId(c.now), semesterId: c.semester.id, ...v }));
}
export async function markSurvey(c: Ctx, surveyId: string, memberIds: string[], completedAt: number | null) {
  const [s] = await c.db.select().from(t.surveys).where(and(eq(t.surveys.id, surveyId), eq(t.surveys.semesterId, c.semester.id)));
  if (!s) throw notFound("That survey");
  const ms = await c.db.select().from(t.members).where(and(eq(t.members.semesterId, c.semester.id), sql`${t.members.id} in (select value from json_each(${JSON.stringify(memberIds)}))`));
  if (ms.length !== memberIds.length || ms.some((m) => !canManageMember(c.user, m))) throw forbidden("You can only record surveys for people you lead, not yourself.");
  if (completedAt != null && completedAt > c.now) throw bad("The completion time is in the future.");
  const SS = t.surveyStatuses;
  await runAll(c.db, [...ms.map((m) => completedAt == null ? c.db.delete(SS).where(and(eq(SS.surveyId, surveyId), eq(SS.memberId, m.id)))
    : c.db.insert(SS).values({ surveyId, memberId: m.id, completedAt, recordedBy: c.user.name }).onConflictDoUpdate({ target: [SS.surveyId, SS.memberId], set: { completedAt, recordedBy: c.user.name } })),
    audit(c, { action: "survey.mark", entityType: "survey", entityId: surveyId, after: { members: ms.map((m) => m.id), completedAt } })]);
}
