import { and, asc, desc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { runAll } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { newId } from "../lib/crypto.ts";
import { bad, forbidden, notFound } from "../lib/http.ts";
import { notify } from "../lib/notify.ts";
import { audit, canManageMember, type Ctx, getMember, isStaff, requireMember, requireStaff, seesAll } from "./context.ts";
import { managedBy } from "./scope.ts";

const RF = t.reflections, RR = t.reflectionResponses, N = t.checkinNotes, X = t.execTasks;

/** Everything on one member's development page. Notes are private to leads unless shared. */
export async function development(c: Ctx, memberId: string) {
  const m = await getMember(c, memberId), own = m.id === c.user.memberId, canManage = canManageMember(c.user, m);
  const [reflections, responses, talks, notes, tasks] = await c.db.batch([
    c.db.select().from(RF).where(eq(RF.semesterId, c.semester.id)).orderBy(asc(RF.dueAt)),
    c.db.select().from(RR).where(eq(RR.memberId, memberId)),
    c.db.select().from(t.presentations).where(eq(t.presentations.memberId, memberId)).orderBy(desc(t.presentations.givenOn)),
    // Your own private notes stay hidden from you even if you're a lead.
    c.db.select().from(N).where(and(eq(N.memberId, memberId), own ? isNotNull(N.sharedAt) : undefined)).orderBy(desc(N.metOn)),
    c.db.select({ task: X, team: t.execTeams.name }).from(X).innerJoin(t.execTeams, eq(t.execTeams.id, X.execTeamId)).where(eq(X.memberId, memberId)).orderBy(asc(X.dueAt)),
  ]);
  return { own, canManage, notes, presentations: talks, tasks: tasks.map((x) => ({ ...x.task, team: x.team })),
    reflections: reflections.map((r) => ({ ...r, response: responses.find((x) => x.reflectionId === r.id) ?? null })) };
}
export async function saveReflectionForm(c: Ctx, id: string, v: { title: string; prompts: string[]; dueAt: number }) {
  requireStaff(c);
  const [was] = await c.db.select().from(RF).where(and(eq(RF.id, id), eq(RF.semesterId, c.semester.id)));
  if (!was) throw notFound("That reflection");
  await runAll(c.db, [c.db.update(RF).set(v).where(eq(RF.id, id)), audit(c, { action: "reflection.form", entityType: "reflection", entityId: id, before: was, after: v })]);
}
export async function submitReflection(c: Ctx, id: string, answers: string[]) {
  const memberId = requireMember(c), [r] = await c.db.select().from(RF).where(and(eq(RF.id, id), eq(RF.semesterId, c.semester.id)));
  if (!r) throw notFound("That reflection");
  if (answers.length !== r.prompts.length || answers.some((a) => !a.trim())) throw bad("Answer every question first.");
  const [was] = await c.db.select().from(RR).where(and(eq(RR.reflectionId, id), eq(RR.memberId, memberId)));
  // Editing later doesn't change when it was first handed in.
  await c.db.insert(RR).values({ id: newId(c.now), reflectionId: id, memberId, answers, submittedAt: c.now }).onConflictDoUpdate({ target: [RR.reflectionId, RR.memberId], set: { answers, submittedAt: was?.submittedAt ?? c.now } });
}
export async function logPresentation(c: Ctx, memberId: string, v: { title: string; kind: "presentation" | "workshop"; givenOn: string; score: number | null }) {
  await getMember(c, memberId, "manage");
  const id = newId(c.now);
  await runAll(c.db, [c.db.insert(t.presentations).values({ id, memberId, ...v, loggedBy: c.user.name }), audit(c, { action: "presentation.log", entityType: "presentation", entityId: id, subject: memberId, after: v })]);
}
export async function addNote(c: Ctx, memberId: string, v: { body: string; metOn: string; share: boolean }) {
  await getMember(c, memberId, "manage");
  const id = newId(c.now);
  await runAll(c.db, [
    c.db.insert(N).values({ id, memberId, authorPersonId: c.user.personId, authorName: c.user.name, body: v.body, metOn: v.metOn, sharedAt: v.share ? c.now : null }),
    v.share && notify(c.db, c.now, { memberId, kind: "note", title: `${c.user.name} shared a check-in note`, link: "/development", dedupe: `note:${id}` }),
  ]);
}
export async function shareNote(c: Ctx, noteId: string, share: boolean) {
  const [n] = await c.db.select({ n: N, m: t.members }).from(N).innerJoin(t.members, eq(t.members.id, N.memberId)).where(and(eq(N.id, noteId), eq(t.members.semesterId, c.semester.id)));
  if (!n || !canManageMember(c.user, n.m)) throw notFound("That note");
  if (n.n.authorPersonId !== c.user.personId && !isStaff(c.user)) throw forbidden("Only its author can share a note.");
  await runAll(c.db, [
    c.db.update(N).set({ sharedAt: share ? c.now : null }).where(eq(N.id, noteId)),
    share && notify(c.db, c.now, { memberId: n.m.id, kind: "note", title: `${n.n.authorName} shared a check-in note`, link: "/development", dedupe: `note:${noteId}` }),
  ]);
}
/** Who has done what, for leads. */
export async function developmentOverview(c: Ctx) {
  const who = managedBy(c);
  return c.db.select({ id: t.members.id, name: t.people.name, subteam: t.subteams.name, isNew: t.members.isNew, course: t.members.course,
    reflections: sql<number>`(select count(*) from reflection_responses r where r.member_id = ${t.members.id})`, talks: sql<number>`(select count(*) from presentations r where r.member_id = ${t.members.id})`,
    lastCheckin: sql<string | null>`(select max(r.met_on) from checkin_notes r where r.member_id = ${t.members.id})` })
    .from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).leftJoin(t.subteams, eq(t.subteams.id, t.members.subteamId)).where(who).orderBy(t.people.name);
}

/* ---------- Exec teams ---------- */

const canRunExec = (c: Ctx, teamId: string) => isStaff(c.user) || c.user.execLeadOf.includes(teamId);
export async function execTeam(c: Ctx, teamId: string) {
  if (!canRunExec(c, teamId) && !seesAll(c.user)) throw forbidden("You can only open the executive team you lead.");
  const [members, tasks] = await c.db.batch([
    c.db.select({ id: t.members.id, name: t.people.name }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).where(and(eq(t.members.semesterId, c.semester.id), eq(t.members.execTeamId, teamId), eq(t.members.active, true))).orderBy(t.people.name),
    c.db.select({ task: X, name: t.people.name }).from(X).innerJoin(t.members, eq(t.members.id, X.memberId)).innerJoin(t.people, eq(t.people.id, t.members.personId)).where(and(eq(X.execTeamId, teamId), eq(t.members.semesterId, c.semester.id))).orderBy(asc(X.dueAt)),
  ]);
  return { members, tasks: tasks.map((x) => ({ ...x.task, name: x.name, isMine: x.task.memberId === c.user.memberId })), canManage: canRunExec(c, teamId) };
}
export async function assignTask(c: Ctx, teamId: string, v: { memberIds: string[]; title: string; dueAt: number | null }) {
  if (!canRunExec(c, teamId)) throw forbidden("You can only assign tasks to the team you lead.");
  const ok = await c.db.select({ id: t.members.id }).from(t.members).where(and(eq(t.members.semesterId, c.semester.id), eq(t.members.execTeamId, teamId), inArray(t.members.id, v.memberIds)));
  if (ok.length !== new Set(v.memberIds).size) throw bad("Pick people who are on this executive team.");
  await runAll(c.db, ok.flatMap(({ id: memberId }) => { const id = newId(c.now); return [c.db.insert(X).values({ id, execTeamId: teamId, memberId, title: v.title, dueAt: v.dueAt }), notify(c.db, c.now, { memberId, kind: "task", title: `New task: ${v.title}`, link: "/development", dedupe: `task:${id}` })]; }));
}
export async function completeTask(c: Ctx, id: string, done: boolean) {
  const [x] = await c.db.select({ x: X }).from(X).innerJoin(t.members, eq(t.members.id, X.memberId)).where(and(eq(X.id, id), eq(t.members.semesterId, c.semester.id)));
  if (!x || !canRunExec(c, x.x.execTeamId)) throw notFound("That task");
  if (x.x.memberId === c.user.memberId) throw forbidden("Another E-Board member marks your tasks complete.");
  await runAll(c.db, [c.db.update(X).set({ completedAt: done ? c.now : null, completedBy: done ? c.user.name : null }).where(eq(X.id, id)), audit(c, { action: "task.complete", entityType: "exec_task", entityId: id, subject: x.x.memberId, before: { done: !!x.x.completedAt }, after: { done } })]);
}
