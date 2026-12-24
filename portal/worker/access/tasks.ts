import { and, asc, eq, gte, inArray, isNull, or } from "drizzle-orm";
import { DAY } from "../../shared/time.ts";
import { runAll } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { newId } from "../lib/crypto.ts";
import { bad, forbidden, notFound } from "../lib/http.ts";
import { notify } from "../lib/notify.ts";
import { audit, canRunSubteam, type Ctx, execAssign, isBoard, isStaff } from "./context.ts";
import { notAdvisor, onSubteams } from "./scope.ts";

const S = t.subteamTasks, X = t.execTasks;
export type TeamKind = "subteam" | "exec";
const cols = (T: typeof S | typeof X) => ({ id: T.id, memberId: T.memberId, title: T.title, details: T.details, dueAt: T.dueAt, completedAt: T.completedAt, completedBy: T.completedBy, assignedBy: T.assignedBy });

const runsExec = (c: Ctx, id: string) => isStaff(c.user) || c.user.execLeadOf.includes(id);
const canAssign = (c: Ctx, kind: TeamKind, id: string) => kind === "subteam" ? canRunSubteam(c.user, id) : isBoard(c.user) || execAssign(c.user).includes(id);
async function getTeam(c: Ctx, kind: TeamKind, id: string) {
  const T = kind === "subteam" ? t.subteams : t.execTeams;
  const [team] = await c.db.select({ id: T.id, name: T.name }).from(T).where(and(eq(T.id, id), eq(T.semesterId, c.semester.id)));
  if (!team || !canAssign(c, kind, id)) throw forbidden("You can only give tasks to teams you're on.");
  return team;
}

/** Your own tasks from every team. Finished ones stay for two months. */
export async function tasksFor(c: Ctx, memberId: string, since = c.now - 60 * DAY) {
  const keep = (T: typeof S | typeof X) => and(eq(T.memberId, memberId), or(isNull(T.completedAt), gte(T.completedAt, since)));
  const [subteam, exec] = await c.db.batch([
    c.db.select({ ...cols(S), team: t.subteams.name }).from(S).innerJoin(t.subteams, eq(t.subteams.id, S.subteamId)).where(keep(S)),
    c.db.select({ ...cols(X), team: t.execTeams.name }).from(X).innerJoin(t.execTeams, eq(t.execTeams.id, X.execTeamId)).where(keep(X)),
  ]);
  // Exec tasks count toward participation, so whoever assigned one, or the team's lead, marks it done.
  return [...subteam.map((x) => ({ ...x, kind: "subteam" as const, canFinish: true })), ...exec.map((x) => ({ ...x, kind: "exec" as const, canFinish: false }))]
    .sort((a, b) => Number(!!a.completedAt) - Number(!!b.completedAt) || (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity));
}
export const myTasks = async (c: Ctx) => c.user.memberId ? tasksFor(c, c.user.memberId) : [];

/** One team's people and tasks. Someone who assigns on an exec team without leading it sees only what they assigned. */
export async function teamTasks(c: Ctx, kind: TeamKind, id: string) {
  const team = await getTeam(c, kind, id), T = kind === "subteam" ? S : X, all = kind === "subteam" || runsExec(c, id);
  const [members, tasks] = await c.db.batch([
    c.db.select({ id: t.members.id, name: t.people.name }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).where(onTeam(c, kind, id)).orderBy(t.people.name),
    c.db.select({ ...cols(T), name: t.people.name }).from(T).innerJoin(t.members, eq(t.members.id, T.memberId)).innerJoin(t.people, eq(t.people.id, t.members.personId))
      .where(and(kind === "subteam" ? eq(S.subteamId, id) : eq(X.execTeamId, id), all ? undefined : eq(T.assignerPersonId, c.user.personId))).orderBy(asc(T.dueAt), t.people.name),
  ]);
  return { team, members, tasks: tasks.map((x) => ({ ...x, canFinish: kind === "subteam" || x.memberId !== c.user.memberId })) };
}
const onTeam = (c: Ctx, kind: TeamKind, id: string) => and(eq(t.members.semesterId, c.semester.id), eq(t.members.active, true), notAdvisor, kind === "subteam" ? onSubteams([id]) : eq(t.members.execTeamId, id));

export interface NewTask { memberIds: string[]; title: string; details: string; dueAt: number | null }
/** Saves every task or none, so a mistake in one doesn't leave half a list behind. */
export async function assignTasks(c: Ctx, kind: TeamKind, teamId: string, list: NewTask[]) {
  const team = await getTeam(c, kind, teamId), ids = [...new Set(list.flatMap((v) => v.memberIds))];
  const ok = await c.db.select({ id: t.members.id }).from(t.members).where(and(onTeam(c, kind, teamId), inArray(t.members.id, ids)));
  if (ok.length !== ids.length) throw bad(`Pick people who are on ${team.name}.`);
  await runAll(c.db, list.flatMap((v) => [...new Set(v.memberIds)].flatMap((memberId) => {
    const id = newId(c.now), row = { id, memberId, title: v.title, details: v.details || null, dueAt: v.dueAt, assignedBy: c.user.name, assignerPersonId: c.user.personId };
    return [kind === "subteam" ? c.db.insert(S).values({ ...row, subteamId: teamId }) : c.db.insert(X).values({ ...row, execTeamId: teamId }),
      memberId !== c.user.memberId && notify(c.db, c.now, { memberId, kind: "task", title: `New task: ${v.title}`, link: "/tasks", dedupe: `task:${id}` })];
  })));
}

async function getTask(c: Ctx, id: string) {
  const [[s], [x]] = await c.db.batch([
    c.db.select({ ...cols(S), teamId: S.subteamId, by: S.assignerPersonId }).from(S).innerJoin(t.members, eq(t.members.id, S.memberId)).where(and(eq(S.id, id), eq(t.members.semesterId, c.semester.id))),
    c.db.select({ ...cols(X), teamId: X.execTeamId, by: X.assignerPersonId }).from(X).innerJoin(t.members, eq(t.members.id, X.memberId)).where(and(eq(X.id, id), eq(t.members.semesterId, c.semester.id))),
  ]);
  const kind: TeamKind = s ? "subteam" : "exec", task = s ?? x;
  if (!task) throw notFound("That task");
  const manages = kind === "subteam" ? canRunSubteam(c.user, task.teamId) : runsExec(c, task.teamId) || (canAssign(c, kind, task.teamId) && task.by === c.user.personId);
  const own = task.memberId === c.user.memberId;
  if (!manages && !own) throw notFound("That task");
  return { ...task, kind, manages, own };
}
export async function finishTask(c: Ctx, id: string, done: boolean) {
  const x = await getTask(c, id), T = x.kind === "subteam" ? S : X;
  if (x.kind === "exec" && x.own) throw forbidden("Whoever assigned this marks it done, since it counts toward participation.");
  await runAll(c.db, [c.db.update(T).set({ completedAt: done ? c.now : null, completedBy: done ? c.user.name : null }).where(eq(T.id, id)),
    audit(c, { action: "task.complete", entityType: `${x.kind}_task`, entityId: id, subject: x.memberId, before: { done: !!x.completedAt }, after: { done } })]);
}
/** For a task given by mistake. The audit log keeps what it was. */
export async function removeTask(c: Ctx, id: string) {
  const x = await getTask(c, id), T = x.kind === "subteam" ? S : X;
  if (!x.manages || (x.kind === "exec" && x.own && x.by !== c.user.personId)) throw forbidden("Only the people who assign tasks for this team can remove one.");
  await runAll(c.db, [c.db.delete(T).where(eq(T.id, id)), c.db.delete(t.notifications).where(and(eq(t.notifications.memberId, x.memberId), eq(t.notifications.dedupeKey, `task:${id}`))),
    audit(c, { action: "task.remove", entityType: `${x.kind}_task`, entityId: id, subject: x.memberId, before: { title: x.title, dueAt: x.dueAt, completedAt: x.completedAt } })]);
}
