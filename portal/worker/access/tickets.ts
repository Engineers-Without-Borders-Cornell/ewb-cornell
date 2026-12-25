import { and, asc, desc, eq, inArray, isNull, like, ne, or, sql } from "drizzle-orm";
import { branchName, cycleLabel, cyclePhase, cycleRange, cycleStats, burnUp, DEFAULT_STATES, identifier, isClosed, keyOk, parseIdentifier, planCycles, type StateType, trackerDraft } from "../../shared/tickets.ts";
import { addDays, etDate, etToMs, weekOf } from "../../shared/time.ts";
import { rawStmt, runAll, type Stmt } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { newId, randomToken } from "../lib/crypto.ts";
import { bad, conflict, forbidden, notFound } from "../lib/http.ts";
import { notify } from "../lib/notify.ts";
import { audit, canRunSubteam, type Ctx, readOf, seesAll, type User } from "./context.ts";
import { type AttachInput, attachmentsOf, replaceAttachments } from "./files.ts";
import { notAdvisor, onSubteams } from "./scope.ts";
import * as W from "./work.ts";

const T = t.tickets, ST = t.ticketStates, TT = t.ticketTeams, L = t.ticketLabels, LL = t.ticketLabelLinks, P = t.ticketProjects, MS = t.ticketMilestones, CY = t.ticketCycles;

/* ---------- Who may do what ---------- */

/** Read a subteam's tracker: people on it, its leads, advisors who read it, and admins. */
export const canSeeTeam = (u: User, id: string) => seesAll(u) || u.subteamIds.includes(id) || u.leadOf.includes(id) || readOf(u).includes(id);
/** Create and edit issues: people on it and its leads. Advisors only read. */
export const canWorkTeam = (u: User, id: string) => !u.isAdvisor && (seesAll(u) || u.subteamIds.includes(id) || u.leadOf.includes(id));

type Need = "read" | "work" | "run";
async function team(c: Ctx, subteamId: string, need: Need = "read", enabled = true) {
  const [r] = await c.db.select({ s: t.subteams, cfg: TT }).from(t.subteams).leftJoin(TT, eq(TT.subteamId, t.subteams.id)).where(and(eq(t.subteams.id, subteamId), eq(t.subteams.semesterId, c.semester.id)));
  if (!r || !canSeeTeam(c.user, subteamId)) throw notFound("That subteam");
  if (enabled && !r.cfg?.enabled && !canRunSubteam(c.user, subteamId)) throw notFound("This subteam's issue tracker");
  if (need === "work" && !canWorkTeam(c.user, subteamId)) throw forbidden("Only people on this subteam can change its issues.");
  if (need === "run" && !canRunSubteam(c.user, subteamId)) throw forbidden("Only this subteam's leads can change this.");
  if (enabled && !r.cfg) throw notFound("This subteam's issue tracker");
  return { subteam: r.s, cfg: r.cfg! };
}

/* ---------- Overview, search ---------- */

export async function overview(c: Ctx) {
  const u = c.user, mine = seesAll(u) ? undefined : inArray(t.subteams.id, [...new Set([...u.subteamIds, ...u.leadOf, ...readOf(u)])].concat(""));
  const [teams, issues] = await c.db.batch([
    c.db.select({ id: t.subteams.id, name: t.subteams.name, slug: t.subteams.slug, key: TT.key, enabled: TT.enabled, replacesDeliverables: TT.replacesDeliverables,
      open: sql<number>`(select count(*) from tickets x join ticket_states s on s.id = x.state_id where x.subteam_id = ${t.subteams.id} and x.archived_at is null and s.type not in ('completed','canceled'))` })
      .from(t.subteams).leftJoin(TT, eq(TT.subteamId, t.subteams.id)).where(and(eq(t.subteams.semesterId, c.semester.id), eq(t.subteams.active, true), mine)).orderBy(t.subteams.sort, t.subteams.name),
    c.db.select({ ...issueCols, key: TT.key }).from(T).innerJoin(ST, eq(ST.id, T.stateId)).innerJoin(TT, eq(TT.subteamId, T.subteamId)).innerJoin(t.subteams, eq(t.subteams.id, T.subteamId))
      .where(and(eq(T.assigneeMemberId, u.memberId ?? ""), isNull(T.archivedAt), eq(TT.enabled, true), eq(t.subteams.semesterId, c.semester.id), sql`${ST.type} not in ('completed','canceled')`)).orderBy(asc(T.priority), desc(T.updatedAt)),
  ]);
  return {
    teams: teams.filter((x) => x.enabled || canRunSubteam(u, x.id)).map((x) => ({ ...x, enabled: !!x.enabled, canRun: canRunSubteam(u, x.id), canWork: canWorkTeam(u, x.id) })),
    mine: issues.map((i) => shape(i, i.key)),
  };
}

export async function search(c: Ctx, q: string) {
  const u = c.user, ids = seesAll(u) ? null : [...new Set([...u.subteamIds, ...u.leadOf, ...readOf(u)])];
  const n = parseIdentifier(q), text = `%${q.replace(/[%_]/g, "")}%`;
  const rows = await c.db.select({ ...issueCols, key: TT.key }).from(T).innerJoin(ST, eq(ST.id, T.stateId)).innerJoin(TT, eq(TT.subteamId, T.subteamId)).innerJoin(t.subteams, eq(t.subteams.id, T.subteamId))
    .where(and(eq(t.subteams.semesterId, c.semester.id), eq(TT.enabled, true), ids ? inArray(T.subteamId, ids.concat("")) : undefined,
      n ? or(and(eq(TT.key, n.key), eq(T.number, n.number)), like(T.title, text)) : like(T.title, text))).orderBy(desc(T.updatedAt)).limit(20);
  return rows.map((i) => shape(i, i.key));
}

/* ---------- A team's whole tracker ---------- */

const issueCols = {
  id: T.id, subteamId: T.subteamId, number: T.number, title: T.title, stateId: T.stateId, stateType: ST.type, priority: T.priority, assigneeMemberId: T.assigneeMemberId, externalAssignee: T.externalAssignee,
  estimate: T.estimate, dueDate: T.dueDate, parentId: T.parentId, projectId: T.projectId, milestoneId: T.milestoneId, cycleId: T.cycleId, sortOrder: T.sortOrder,
  createdAt: T.createdAt, updatedAt: T.updatedAt, startedAt: T.startedAt, completedAt: T.completedAt, archivedAt: T.archivedAt, creatorName: T.creatorName,
  labelIds: sql<string | null>`(select group_concat(label_id) from ticket_label_links where ticket_id = tickets.id)`,
  comments: sql<number>`(select count(*) from ticket_comments where ticket_id = tickets.id)`,
};
type IssueRow = { [K in keyof typeof issueCols]: unknown } & { number: number; labelIds: string | null; parentId: string | null };
const shape = <R extends IssueRow>(i: R, key: string | null) => ({ ...i, identifier: identifier(key ?? "?", i.number), labelIds: i.labelIds ? i.labelIds.split(",") : [], parentId: i.parentId?.startsWith("linear:") ? null : i.parentId });

export async function teamBundle(c: Ctx, subteamId: string) {
  const { subteam, cfg } = await team(c, subteamId, "read", false);
  if (!cfg) return { subteam: { id: subteam.id, name: subteam.name }, cfg: null, canRun: canRunSubteam(c.user, subteamId), canWork: false };
  const [states, labels, projects, milestones, cycles, members, views, templates] = await c.db.batch([
    c.db.select().from(ST).where(eq(ST.subteamId, subteamId)).orderBy(asc(ST.sort)),
    c.db.select().from(L).where(eq(L.subteamId, subteamId)).orderBy(asc(L.name)),
    c.db.select().from(P).where(eq(P.subteamId, subteamId)).orderBy(asc(P.sort), asc(P.createdAt)),
    c.db.select({ m: MS }).from(MS).innerJoin(P, eq(P.id, MS.projectId)).where(eq(P.subteamId, subteamId)).orderBy(asc(MS.sort)),
    c.db.select().from(CY).where(eq(CY.subteamId, subteamId)).orderBy(asc(CY.number)),
    c.db.select({ id: t.members.id, name: t.people.name, personId: t.people.id }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).where(and(eq(t.members.semesterId, c.semester.id), eq(t.members.active, true), notAdvisor, onSubteams([subteamId]))).orderBy(t.people.name),
    c.db.select().from(t.ticketViews).where(and(eq(t.ticketViews.subteamId, subteamId), or(isNull(t.ticketViews.ownerPersonId), eq(t.ticketViews.ownerPersonId, c.user.personId)))).orderBy(asc(t.ticketViews.sort), asc(t.ticketViews.name)),
    c.db.select().from(t.ticketTemplates).where(eq(t.ticketTemplates.subteamId, subteamId)).orderBy(asc(t.ticketTemplates.name)),
  ]);
  const run = canRunSubteam(c.user, subteamId);
  return {
    subteam: { id: subteam.id, name: subteam.name },
    // Webhook secrets are shown to leads once, when made. After that only whether one is set.
    cfg: { key: cfg.key, enabled: cfg.enabled, replacesDeliverables: cfg.replacesDeliverables, cycleWeeks: cfg.cycleWeeks, cyclePoints: cfg.cyclePoints, linearTeamId: cfg.linearTeamId, linearWebhook: !!cfg.linearWebhookSecret, githubWebhook: !!cfg.githubWebhookSecret },
    states, labels, members: members.map(({ id, name }) => ({ id, name })), templates,
    projects: projects.map((p) => ({ ...p, milestones: milestones.filter((m) => m.m.projectId === p.id).map((m) => m.m) })),
    cycles: cycles.map((x) => ({ ...x, label: cycleLabel(x), phase: cyclePhase(x, c.now) })),
    views: views.map((v) => ({ ...v, shared: !v.ownerPersonId, canEdit: v.ownerPersonId === c.user.personId || (!v.ownerPersonId && run) })),
    canRun: run, canWork: canWorkTeam(c.user, subteamId) && !c.readOnly, me: c.user.memberId,
  };
}

export async function teamIssues(c: Ctx, subteamId: string, archived: boolean) {
  const { cfg } = await team(c, subteamId);
  const rows = await c.db.select(issueCols).from(T).innerJoin(ST, eq(ST.id, T.stateId)).where(and(eq(T.subteamId, subteamId), archived ? sql`${T.archivedAt} is not null` : isNull(T.archivedAt))).orderBy(asc(T.sortOrder), desc(T.createdAt));
  return rows.map((i) => shape(i, cfg.key));
}

/* ---------- Settings ---------- */

export async function saveSettings(c: Ctx, subteamId: string, v: { key: string; enabled: boolean; replacesDeliverables: boolean; cycleWeeks: number; cyclePoints: number }) {
  const { subteam, cfg } = await team(c, subteamId, "run", false);
  const key = v.key.toUpperCase();
  if (!keyOk(key)) throw bad("The key is 2 to 7 capital letters or digits, starting with a letter, like SWD.");
  const [taken] = await c.db.select({ id: TT.subteamId }).from(TT).innerJoin(t.subteams, eq(t.subteams.id, TT.subteamId)).where(and(eq(TT.key, key), eq(t.subteams.semesterId, c.semester.id), ne(TT.subteamId, subteamId)));
  if (taken) throw conflict(`Another subteam already uses ${key}.`);
  const set = { key, enabled: v.enabled, replacesDeliverables: v.replacesDeliverables, cycleWeeks: v.cycleWeeks, cyclePoints: v.cyclePoints, updatedAt: c.now };
  const states: Stmt[] = cfg ? [] : DEFAULT_STATES.map((s, sort) => c.db.insert(ST).values({ id: newId(c.now), subteamId, ...s, sort }));
  await runAll(c.db, [cfg ? c.db.update(TT).set(set).where(eq(TT.subteamId, subteamId)) : c.db.insert(TT).values({ subteamId, ...set }), ...states,
    audit(c, { action: "tickets.settings", entityType: "subteam", entityId: subteamId, before: cfg && { key: cfg.key, enabled: cfg.enabled, replacesDeliverables: cfg.replacesDeliverables, cyclePoints: cfg.cyclePoints }, after: set, note: subteam.name })]);
  await syncDeliverables(c, subteamId);
}

/** Leads paste Linear's signing secret. GitHub's is made here and shown once. */
export async function setWebhook(c: Ctx, subteamId: string, kind: "linear" | "github", secret: string | null, linearTeamId: string | null) {
  await team(c, subteamId, "run");
  if (kind === "linear" && secret && secret.length < 16) throw bad("That doesn't look like Linear's signing secret. Copy it from the webhook's page in Linear.");
  const value = kind === "github" ? (secret === null ? null : randomToken(24)) : secret;
  await runAll(c.db, [c.db.update(TT).set(kind === "github" ? { githubWebhookSecret: value } : { linearWebhookSecret: value, ...(linearTeamId !== null ? { linearTeamId } : {}) }).where(eq(TT.subteamId, subteamId)),
    audit(c, { action: `tickets.webhook.${kind}`, entityType: "subteam", entityId: subteamId, after: { on: !!value } })]);
  return { secret: kind === "github" ? value : null, path: `/api/hooks/${kind}/${subteamId}` };
}

export async function saveStates(c: Ctx, subteamId: string, list: { id?: string; name: string; type: StateType; color: string }[]) {
  await team(c, subteamId, "run");
  for (const ty of ["backlog", "unstarted", "started", "completed", "canceled"] as StateType[]) if (!list.some((s) => s.type === ty)) throw bad(`Keep at least one ${ty} status.`);
  const was = await c.db.select({ id: ST.id, used: sql<number>`(select count(*) from tickets x where x.state_id = ticket_states.id)` }).from(ST).where(eq(ST.subteamId, subteamId));
  for (const s of list) if (s.id && !was.some((w) => w.id === s.id)) throw bad("A status from another subteam was sent.");
  const gone = was.filter((w) => !list.some((s) => s.id === w.id));
  if (gone.some((g) => g.used > 0)) throw conflict("Move the issues out of a status before you remove it.");
  await runAll(c.db, [...gone.map((g) => c.db.delete(ST).where(eq(ST.id, g.id))),
    ...list.map((s, sort) => (s.id ? c.db.update(ST).set({ name: s.name, type: s.type, color: s.color, sort }).where(eq(ST.id, s.id)) : c.db.insert(ST).values({ id: newId(c.now), subteamId, name: s.name, type: s.type, color: s.color, sort })))]);
}

export async function saveLabel(c: Ctx, subteamId: string, id: string | null, v: { name: string; color: string }) {
  await team(c, subteamId, "work");
  const [dupe] = await c.db.select({ id: L.id }).from(L).where(and(eq(L.subteamId, subteamId), eq(L.name, v.name)));
  if (dupe && dupe.id !== id) throw conflict(`There's already a label called ${v.name}.`);
  const lid = id ?? newId(c.now);
  await (id ? c.db.update(L).set(v).where(and(eq(L.id, id), eq(L.subteamId, subteamId))) : c.db.insert(L).values({ id: lid, subteamId, ...v }));
  return { id: lid };
}
export async function deleteLabel(c: Ctx, subteamId: string, id: string) {
  await team(c, subteamId, "run");
  const [was] = await c.db.select({ id: L.id }).from(L).where(and(eq(L.id, id), eq(L.subteamId, subteamId)));
  if (!was) throw notFound("That label");
  await runAll(c.db, [c.db.delete(LL).where(eq(LL.labelId, id)), c.db.delete(L).where(and(eq(L.id, id), eq(L.subteamId, subteamId)))]);
}

export async function saveTemplate(c: Ctx, subteamId: string, id: string | null, v: { name: string; title: string; description: string; priority: number; estimate: number | null; labelIds: string[] }) {
  await team(c, subteamId, "run");
  const tid = id ?? newId(c.now);
  await (id ? c.db.update(t.ticketTemplates).set(v).where(and(eq(t.ticketTemplates.id, id), eq(t.ticketTemplates.subteamId, subteamId))) : c.db.insert(t.ticketTemplates).values({ id: tid, subteamId, ...v }));
  return { id: tid };
}
export async function deleteTemplate(c: Ctx, subteamId: string, id: string) { await team(c, subteamId, "run"); await c.db.delete(t.ticketTemplates).where(and(eq(t.ticketTemplates.id, id), eq(t.ticketTemplates.subteamId, subteamId))); }

export async function saveView(c: Ctx, subteamId: string, id: string | null, v: { name: string; filters: Record<string, unknown>; shared: boolean }) {
  await team(c, subteamId, v.shared ? "run" : "read");
  const V = t.ticketViews, owner = v.shared ? null : c.user.personId;
  if (id) {
    const [was] = await c.db.select().from(V).where(and(eq(V.id, id), eq(V.subteamId, subteamId)));
    if (!was || (was.ownerPersonId ? was.ownerPersonId !== c.user.personId : !canRunSubteam(c.user, subteamId))) throw notFound("That view");
    await c.db.update(V).set({ name: v.name, filters: v.filters, ownerPersonId: owner }).where(eq(V.id, id));
    return { id };
  }
  const vid = newId(c.now);
  await c.db.insert(V).values({ id: vid, subteamId, ownerPersonId: owner, name: v.name, filters: v.filters });
  return { id: vid };
}
export async function deleteView(c: Ctx, id: string) {
  const V = t.ticketViews, [was] = await c.db.select().from(V).where(eq(V.id, id));
  if (!was || !canSeeTeam(c.user, was.subteamId) || (was.ownerPersonId ? was.ownerPersonId !== c.user.personId : !canRunSubteam(c.user, was.subteamId))) throw notFound("That view");
  await c.db.delete(V).where(eq(V.id, id));
}

/* ---------- Issues ---------- */

export interface IssueInput { title: string; description: string; stateId: string | null; priority: number; assigneeMemberId: string | null; estimate: number | null; dueDate: string | null; parentId: string | null; projectId: string | null; milestoneId: string | null; cycleId: string | null; labelIds: string[] }
export type IssuePatch = Partial<IssueInput> & { sortOrder?: number };

/** Every id in a change must belong to the same subteam. Returns the names, for the activity log. */
async function checkRefs(c: Ctx, subteamId: string, v: IssuePatch, self?: string) {
  const [st, assignee, project, milestone, cycle, labels, parent] = await c.db.batch([
    c.db.select().from(ST).where(and(eq(ST.id, v.stateId ?? ""), eq(ST.subteamId, subteamId))),
    c.db.select({ id: t.members.id, name: t.people.name }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).where(and(eq(t.members.id, v.assigneeMemberId ?? ""), eq(t.members.semesterId, c.semester.id), eq(t.members.active, true), onSubteams([subteamId]))),
    c.db.select({ id: P.id, name: P.name }).from(P).where(and(eq(P.id, v.projectId ?? ""), eq(P.subteamId, subteamId))),
    c.db.select({ id: MS.id, name: MS.name, projectId: MS.projectId }).from(MS).innerJoin(P, eq(P.id, MS.projectId)).where(and(eq(MS.id, v.milestoneId ?? ""), eq(P.subteamId, subteamId))),
    c.db.select().from(CY).where(and(eq(CY.id, v.cycleId ?? ""), eq(CY.subteamId, subteamId))),
    c.db.select({ id: L.id, name: L.name }).from(L).where(and(eq(L.subteamId, subteamId), inArray(L.id, (v.labelIds ?? []).concat("")))),
    c.db.select({ id: T.id, parentId: T.parentId, number: T.number }).from(T).where(and(eq(T.id, v.parentId ?? ""), eq(T.subteamId, subteamId))),
  ]);
  if (v.stateId && !st[0]) throw bad("Pick one of this subteam's statuses.");
  if (v.assigneeMemberId && !assignee[0]) throw bad("You can only assign people on this subteam.");
  if (v.projectId && !project[0]) throw bad("Pick one of this subteam's projects.");
  if (v.milestoneId && (!milestone[0] || (v.projectId !== undefined && milestone[0].projectId !== v.projectId))) throw bad("That milestone belongs to another project.");
  if (v.cycleId && !cycle[0]) throw bad("Pick one of this subteam's cycles.");
  if (v.labelIds && labels.length !== new Set(v.labelIds).size) throw bad("Pick this subteam's labels.");
  if (v.parentId) {
    if (!parent[0] || v.parentId === self) throw bad("An issue can't be its own parent.");
    // Walk up a few levels so a sub-issue can't become its own grandparent.
    let up = parent[0].parentId;
    for (let i = 0; up && i < 6; i++) { if (up === self) throw bad("That would make a loop of sub-issues."); const [p] = await c.db.select({ parentId: T.parentId }).from(T).where(eq(T.id, up)); up = p?.parentId ?? null; }
  }
  return { state: st[0], assignee: assignee[0], project: project[0], milestone: milestone[0], cycle: cycle[0], labels };
}
const stamps = (type: StateType, was: { startedAt: number | null } | null, now: number) => ({
  startedAt: type === "started" || type === "completed" ? was?.startedAt ?? now : was?.startedAt ?? null,
  completedAt: type === "completed" ? now : null, canceledAt: type === "canceled" ? now : null,
});
const act = (c: Ctx, ticketId: string, field: string, from: unknown, to: unknown) => c.db.insert(t.ticketActivity).values({ id: newId(c.now), ticketId, actorName: c.user.name, field, fromText: from == null ? null : String(from), toText: to == null ? null : String(to), at: c.now });
const tellAssignee = (c: Ctx, memberId: string | null | undefined, ident: string, title: string) => !!memberId && memberId !== c.user.memberId && notify(c.db, c.now, { memberId, kind: "issue", title: `Assigned to you: ${ident} ${title}`, link: `/issue/${ident}`, dedupe: `issue:${ident}:${memberId}:${c.now}` });

export async function createIssue(c: Ctx, subteamId: string, v: IssueInput) {
  const { cfg } = await team(c, subteamId, "work");
  const r = await checkRefs(c, subteamId, v);
  let state = r.state;
  if (!state) {
    // New issues from people who don't run the subteam land in Triage, as in Linear. Leads' go straight to Todo.
    const all = await c.db.select().from(ST).where(eq(ST.subteamId, subteamId)).orderBy(asc(ST.sort));
    state = (canRunSubteam(c.user, subteamId) ? undefined : all.find((s) => s.type === "triage")) ?? all.find((s) => s.type === "unstarted") ?? all.find((s) => s.type === "backlog");
    if (!state) throw conflict("This subteam has no statuses yet. A lead sets them up in settings.");
  }
  const [n] = await c.db.update(TT).set({ nextNumber: sql`${TT.nextNumber} + 1` }).where(eq(TT.subteamId, subteamId)).returning({ n: TT.nextNumber });
  const number = n!.n - 1, id = newId(c.now), ident = identifier(cfg.key, number);
  await runAll(c.db, [
    c.db.insert(T).values({ id, subteamId, number, title: v.title, description: v.description, stateId: state.id, priority: v.priority, assigneeMemberId: v.assigneeMemberId, estimate: v.estimate, dueDate: v.dueDate, parentId: v.parentId,
      projectId: v.projectId, milestoneId: v.milestoneId, cycleId: v.cycleId, sortOrder: -c.now / 1000, creatorPersonId: c.user.personId, creatorName: c.user.name, createdAt: c.now, updatedAt: c.now, ...stamps(state.type, null, c.now) }),
    ...[...new Set(v.labelIds)].map((labelId) => c.db.insert(LL).values({ ticketId: id, labelId })),
    act(c, id, "created", null, state.name), tellAssignee(c, v.assigneeMemberId, ident, v.title),
  ]);
  return { id, identifier: ident };
}

async function getIssue(c: Ctx, ref: string, need: Need = "read") {
  const p = parseIdentifier(ref);
  const [r] = await c.db.select({ i: T, key: TT.key, state: ST, enabled: TT.enabled, subteam: t.subteams.name }).from(T).innerJoin(TT, eq(TT.subteamId, T.subteamId)).innerJoin(ST, eq(ST.id, T.stateId)).innerJoin(t.subteams, eq(t.subteams.id, T.subteamId))
    .where(and(eq(t.subteams.semesterId, c.semester.id), p ? and(eq(TT.key, p.key), eq(T.number, p.number)) : eq(T.id, ref)));
  if (!r || !canSeeTeam(c.user, r.i.subteamId) || (!r.enabled && !canRunSubteam(c.user, r.i.subteamId))) throw notFound("That issue");
  if (need !== "read" && (!canWorkTeam(c.user, r.i.subteamId) || c.readOnly)) throw forbidden("Only people on this subteam can change its issues.");
  if (need === "run" && !canRunSubteam(c.user, r.i.subteamId) && r.i.creatorPersonId !== c.user.personId) throw forbidden("Only a lead or whoever made this issue can do that.");
  return { ...r, ident: identifier(r.key, r.i.number) };
}

export async function issueDetail(c: Ctx, ref: string) {
  const { i, key, state, subteam, ident } = await getIssue(c, ref);
  const R = t.ticketRelations, O = t.tickets;
  const [labels, children, parent, relOut, relIn, comments, activity, links, assignee] = await c.db.batch([
    c.db.select({ id: L.id, name: L.name, color: L.color }).from(LL).innerJoin(L, eq(L.id, LL.labelId)).where(eq(LL.ticketId, i.id)),
    c.db.select(issueCols).from(T).innerJoin(ST, eq(ST.id, T.stateId)).where(and(eq(T.parentId, i.id), isNull(T.archivedAt))).orderBy(asc(T.sortOrder)),
    c.db.select({ id: O.id, number: O.number, title: O.title }).from(O).where(eq(O.id, i.parentId ?? "")),
    c.db.select({ id: R.id, kind: R.kind, other: O.id, number: O.number, title: O.title, stateType: ST.type }).from(R).innerJoin(O, eq(O.id, R.toId)).innerJoin(ST, eq(ST.id, O.stateId)).where(eq(R.fromId, i.id)),
    c.db.select({ id: R.id, kind: R.kind, other: O.id, number: O.number, title: O.title, stateType: ST.type }).from(R).innerJoin(O, eq(O.id, R.fromId)).innerJoin(ST, eq(ST.id, O.stateId)).where(eq(R.toId, i.id)),
    c.db.select().from(t.ticketComments).where(eq(t.ticketComments.ticketId, i.id)).orderBy(asc(t.ticketComments.at)),
    c.db.select().from(t.ticketActivity).where(eq(t.ticketActivity.ticketId, i.id)).orderBy(asc(t.ticketActivity.at)),
    c.db.select().from(t.ticketLinks).where(eq(t.ticketLinks.ticketId, i.id)).orderBy(asc(t.ticketLinks.at)),
    c.db.select({ name: t.people.name }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).where(eq(t.members.id, i.assigneeMemberId ?? "")),
  ]);
  const files = (await attachmentsOf(c.db, "ticket", [i.id])).get(i.id) ?? [];
  const run = canRunSubteam(c.user, i.subteamId), work = canWorkTeam(c.user, i.subteamId) && !c.readOnly;
  return {
    issue: { ...i, parentId: i.parentId?.startsWith("linear:") ? null : i.parentId, identifier: ident, key, subteam, state, labelIds: labels.map((l) => l.id), labels, assignee: assignee[0]?.name ?? i.externalAssignee, branch: branchName(key, i.number, i.title) },
    parent: parent[0] ? { ...parent[0], identifier: identifier(key, parent[0].number) } : null,
    children: children.map((x) => shape(x, key)),
    // "blocks" read from the other side is "blocked by".
    relations: [...relOut.map((r) => ({ ...r, dir: "out" as const })), ...relIn.map((r) => ({ ...r, dir: "in" as const }))].map((r) => ({ ...r, identifier: identifier(key, r.number), label: r.kind === "blocks" ? (r.dir === "out" ? "Blocks" : "Blocked by") : r.kind === "duplicate" ? (r.dir === "out" ? "Duplicate of" : "Duplicated by") : "Related" })),
    comments: comments.map((x) => ({ ...x, canEdit: x.authorPersonId === c.user.personId && work, canDelete: (x.authorPersonId === c.user.personId && work) || run })),
    activity, links, attachments: files, canWork: work, canRun: run || i.creatorPersonId === c.user.personId,
  };
}

/** One change to one issue, with a line of history per field. */
export async function updateIssue(c: Ctx, ref: string, v: IssuePatch) {
  const { i, state: was, ident } = await getIssue(c, ref, "work");
  return runAll(c.db, await patchStatements(c, i, was, ident, v));
}
async function patchStatements(c: Ctx, i: typeof T.$inferSelect, was: typeof ST.$inferSelect, ident: string, v: IssuePatch): Promise<(Stmt | false)[]> {
  const r = await checkRefs(c, i.subteamId, v, i.id), out: (Stmt | false)[] = [], set: Partial<typeof T.$inferInsert> = { updatedAt: c.now };
  const field = <K extends keyof IssueInput & keyof typeof T.$inferInsert>(k: K, from: unknown, to: unknown, name: string) => { if (v[k] !== undefined && v[k] !== i[k as keyof typeof i]) { (set as Record<string, unknown>)[k] = v[k]; out.push(act(c, i.id, name, from, to)); } };
  if (v.stateId !== undefined && v.stateId && v.stateId !== i.stateId) { set.stateId = v.stateId; Object.assign(set, stamps(r.state!.type, i, c.now)); out.push(act(c, i.id, "status", was.name, r.state!.name)); }
  field("title", i.title, v.title, "title"); field("description", null, null, "description"); field("priority", i.priority, v.priority, "priority");
  field("estimate", i.estimate, v.estimate, "estimate"); field("dueDate", i.dueDate, v.dueDate, "due date");
  if (v.assigneeMemberId !== undefined && v.assigneeMemberId !== i.assigneeMemberId) { set.assigneeMemberId = v.assigneeMemberId; set.externalAssignee = null; out.push(act(c, i.id, "assignee", null, r.assignee?.name ?? null), tellAssignee(c, v.assigneeMemberId, ident, v.title ?? i.title)); }
  field("projectId", null, r.project?.name ?? null, "project"); field("milestoneId", null, r.milestone?.name ?? null, "milestone"); field("cycleId", null, r.cycle ? cycleLabel(r.cycle) : null, "cycle"); field("parentId", null, v.parentId ? "set" : null, "parent");
  if (v.projectId !== undefined && v.projectId !== i.projectId && v.milestoneId === undefined) set.milestoneId = null;
  if (v.sortOrder !== undefined) set.sortOrder = v.sortOrder;
  if (v.labelIds) {
    const now = await c.db.select({ id: LL.labelId }).from(LL).where(eq(LL.ticketId, i.id)), had = new Set(now.map((x) => x.id)), want = new Set(v.labelIds);
    const add = [...want].filter((x) => !had.has(x)), drop = [...had].filter((x) => !want.has(x));
    if (add.length || drop.length) out.push(c.db.delete(LL).where(eq(LL.ticketId, i.id)), ...[...want].map((labelId) => c.db.insert(LL).values({ ticketId: i.id, labelId })), act(c, i.id, "labels", drop.length ? `-${drop.length}` : null, r.labels.filter((l) => add.includes(l.id)).map((l) => l.name).join(", ") || null));
  }
  return [c.db.update(T).set(set).where(eq(T.id, i.id)), ...out];
}

/** Board drags and multi-select edits: the same change to many issues in one transaction. */
export async function bulkUpdate(c: Ctx, ids: string[], v: IssuePatch & { archived?: boolean }) {
  const all: (Stmt | false)[] = [];
  for (const id of ids) {
    const { i, state, ident } = await getIssue(c, id, v.archived === undefined ? "work" : "run");
    if (v.archived !== undefined) all.push(c.db.update(T).set({ archivedAt: v.archived ? c.now : null, updatedAt: c.now }).where(eq(T.id, i.id)), act(c, i.id, v.archived ? "archived" : "restored", null, null));
    else all.push(...(await patchStatements(c, i, state, ident, v)));
  }
  await runAll(c.db, all);
}
export async function archiveIssue(c: Ctx, ref: string, archived: boolean) {
  const { i } = await getIssue(c, ref, "run");
  await runAll(c.db, [c.db.update(T).set({ archivedAt: archived ? c.now : null, updatedAt: c.now }).where(eq(T.id, i.id)), act(c, i.id, archived ? "archived" : "restored", null, null)]);
}

export async function addComment(c: Ctx, ref: string, text: string) {
  const { i, ident } = await getIssue(c, ref, "work"), id = newId(c.now);
  const creator = i.creatorPersonId ? await c.db.select({ id: t.members.id }).from(t.members).where(and(eq(t.members.personId, i.creatorPersonId), eq(t.members.semesterId, c.semester.id))) : [];
  const tell = [...new Set([i.assigneeMemberId, creator[0]?.id].filter((x): x is string => !!x && x !== c.user.memberId))];
  await runAll(c.db, [c.db.insert(t.ticketComments).values({ id, ticketId: i.id, authorPersonId: c.user.personId, authorName: c.user.name, body: text, at: c.now }), c.db.update(T).set({ updatedAt: c.now }).where(eq(T.id, i.id)),
    ...tell.map((memberId) => notify(c.db, c.now, { memberId, kind: "issue", title: `${c.user.name} commented on ${ident}`, link: `/issue/${ident}`, dedupe: `comment:${id}:${memberId}` }))]);
  return { id };
}
async function getComment(c: Ctx, id: string) {
  const [x] = await c.db.select().from(t.ticketComments).where(eq(t.ticketComments.id, id));
  if (!x) throw notFound("That comment");
  const { i } = await getIssue(c, x.ticketId, "work");
  return { x, run: canRunSubteam(c.user, i.subteamId) };
}
export async function editComment(c: Ctx, id: string, text: string) {
  const { x } = await getComment(c, id);
  if (x.authorPersonId !== c.user.personId) throw forbidden("You can only edit your own comments.");
  await c.db.update(t.ticketComments).set({ body: text, editedAt: c.now }).where(eq(t.ticketComments.id, id));
}
export async function deleteComment(c: Ctx, id: string) {
  const { x, run } = await getComment(c, id);
  if (x.authorPersonId !== c.user.personId && !run) throw forbidden("Only the author or a lead can delete a comment.");
  await c.db.delete(t.ticketComments).where(eq(t.ticketComments.id, id));
}

export async function addRelation(c: Ctx, ref: string, v: { to: string; kind: "blocks" | "blocked_by" | "related" | "duplicate" }) {
  const a = await getIssue(c, ref, "work"), b = await getIssue(c, v.to);
  if (a.i.id === b.i.id) throw bad("An issue can't relate to itself.");
  if (a.i.subteamId !== b.i.subteamId) throw bad("Link issues from the same subteam.");
  const [from, to] = v.kind === "blocked_by" ? [b.i.id, a.i.id] : [a.i.id, b.i.id], kind = v.kind === "blocked_by" ? "blocks" : v.kind;
  await runAll(c.db, [c.db.insert(t.ticketRelations).values({ id: newId(c.now), fromId: from, toId: to, kind }).onConflictDoNothing(), act(c, a.i.id, "relation", null, `${v.kind.replace("_", " ")} ${b.ident}`),
    // Marking a duplicate closes it, as Linear does.
    v.kind === "duplicate" && (await dupeClose(c, a.i)).s]);
}
/** Wrapped, because an async function would run a returned query instead of handing it back. */
async function dupeClose(c: Ctx, i: typeof T.$inferSelect) {
  const [d] = await c.db.select().from(ST).where(and(eq(ST.subteamId, i.subteamId), eq(ST.type, "canceled"))).orderBy(sql`${ST.name} = 'Duplicate' desc`, asc(ST.sort)).limit(1);
  return { s: !!d && c.db.update(T).set({ stateId: d.id, canceledAt: c.now, completedAt: null, updatedAt: c.now }).where(eq(T.id, i.id)) };
}
export async function removeRelation(c: Ctx, id: string) {
  const R = t.ticketRelations, [r] = await c.db.select().from(R).where(eq(R.id, id));
  if (!r) throw notFound("That link");
  await getIssue(c, r.fromId, "work");
  await c.db.delete(R).where(eq(R.id, id));
}

export async function addLink(c: Ctx, ref: string, v: { url: string; title: string }) {
  const { i } = await getIssue(c, ref, "work"), pr = /^https:\/\/github\.com\/[^/]+\/[^/]+\/pull\/\d+/.test(v.url);
  await runAll(c.db, [c.db.insert(t.ticketLinks).values({ id: newId(c.now), ticketId: i.id, kind: pr ? "github_pr" : "link", url: v.url, title: v.title || v.url, state: pr ? "open" : null, at: c.now }).onConflictDoNothing(), act(c, i.id, "link", null, v.title || v.url)]);
}
export async function removeLink(c: Ctx, id: string) {
  const [x] = await c.db.select().from(t.ticketLinks).where(eq(t.ticketLinks.id, id));
  if (!x) throw notFound("That link");
  await getIssue(c, x.ticketId, "work");
  await c.db.delete(t.ticketLinks).where(eq(t.ticketLinks.id, id));
}
export async function setAttachments(c: Ctx, ref: string, list: AttachInput[]) {
  const { i } = await getIssue(c, ref, "work");
  await runAll(c.db, [...(await replaceAttachments(c, "ticket", i.id, list)), c.db.update(T).set({ updatedAt: c.now }).where(eq(T.id, i.id))]);
}
/** For file permissions: a file on an issue is readable by whoever can read the issue. */
export async function canReadTicket(c: Ctx, id: string) { try { await getIssue(c, id); return true; } catch { return false; } }

/* ---------- Projects ---------- */

export async function saveProject(c: Ctx, subteamId: string, id: string | null, v: { name: string; description: string; status: typeof P.$inferSelect.status; leadMemberId: string | null; startDate: string | null; targetDate: string | null; milestones?: { id?: string; name: string; targetDate: string | null }[] }) {
  await team(c, subteamId, "work");
  if (v.leadMemberId) { const r = await checkRefs(c, subteamId, { assigneeMemberId: v.leadMemberId }); if (!r.assignee) throw bad("The project lead must be on this subteam."); }
  if (v.startDate && v.targetDate && v.targetDate < v.startDate) throw bad("The target date is before the start date.");
  const pid = id ?? newId(c.now), { milestones, ...row } = v, stmts: Stmt[] = [];
  if (id) {
    const [was] = await c.db.select().from(P).where(and(eq(P.id, id), eq(P.subteamId, subteamId)));
    if (!was) throw notFound("That project");
    stmts.push(c.db.update(P).set(row).where(eq(P.id, id)));
  } else stmts.push(c.db.insert(P).values({ id: pid, subteamId, ...row, createdAt: c.now }));
  if (milestones) {
    const have = id ? await c.db.select({ id: MS.id }).from(MS).where(eq(MS.projectId, id)) : [];
    for (const m of milestones) if (m.id && !have.some((h) => h.id === m.id)) throw bad("That milestone belongs to another project.");
    const gone = have.filter((h) => !milestones.some((m) => m.id === h.id)).map((h) => h.id);
    if (gone.length) stmts.push(c.db.update(T).set({ milestoneId: null }).where(inArray(T.milestoneId, gone)), c.db.delete(MS).where(inArray(MS.id, gone)));
    stmts.push(...milestones.map((m, sort) => (m.id ? c.db.update(MS).set({ name: m.name, targetDate: m.targetDate, sort }).where(eq(MS.id, m.id)) : c.db.insert(MS).values({ id: newId(c.now), projectId: pid, name: m.name, targetDate: m.targetDate, sort }))));
  }
  await runAll(c.db, stmts);
  return { id: pid };
}
export async function deleteProject(c: Ctx, subteamId: string, id: string) {
  await team(c, subteamId, "run");
  const [was] = await c.db.select({ id: P.id }).from(P).where(and(eq(P.id, id), eq(P.subteamId, subteamId)));
  if (!was) throw notFound("That project");
  const ms = await c.db.select({ id: MS.id }).from(MS).where(eq(MS.projectId, id));
  await runAll(c.db, [c.db.update(T).set({ projectId: null, milestoneId: null }).where(eq(T.projectId, id)), ms.length > 0 && c.db.delete(MS).where(eq(MS.projectId, id)), c.db.delete(P).where(and(eq(P.id, id), eq(P.subteamId, subteamId)))]);
}

/* ---------- Cycles, and grading through them ---------- */

/** With "replaces deliverables" on, each current or upcoming cycle has a weekly deliverable. Turned off, unused upcoming ones are unpublished. */
async function syncDeliverables(c: Ctx, subteamId: string) {
  const [cfg] = await c.db.select().from(TT).where(eq(TT.subteamId, subteamId));
  if (!cfg) return;
  const cycles = await c.db.select().from(CY).where(and(eq(CY.subteamId, subteamId), sql`${CY.endsAt} > ${c.now}`));
  const stmts: Stmt[] = [];
  for (const y of cycles) {
    if (cfg.enabled && cfg.replacesDeliverables && !y.deliverableId) {
      const did = newId(c.now);
      stmts.push(c.db.insert(t.deliverables).values({ id: did, semesterId: c.semester.id, subteamId, title: `${cycleLabel(y)} (issues)`, description: `Graded from the issues you work on in ${cycleLabel(y)}. Open the cycle under Issues and submit it before it ends.`, kind: "weekly", weekOf: weekOf(etDate(y.startsAt)), dueAt: y.endsAt, points: cfg.cyclePoints, isMajor: false, uploadRequired: false, published: true }),
        c.db.update(CY).set({ deliverableId: did }).where(eq(CY.id, y.id)));
    } else if (y.deliverableId) {
      const on = cfg.enabled && cfg.replacesDeliverables;
      stmts.push(c.db.update(t.deliverables).set({ published: on, points: cfg.cyclePoints }).where(and(eq(t.deliverables.id, y.deliverableId), on ? undefined : sql`not exists (select 1 from submissions s where s.deliverable_id = ${t.deliverables.id} and s.status <> 'draft')`)));
    }
  }
  await runAll(c.db, stmts);
}

export async function planTeamCycles(c: Ctx, subteamId: string) {
  const { cfg } = await team(c, subteamId, "run");
  const have = await c.db.select().from(CY).where(eq(CY.subteamId, subteamId)).orderBy(desc(CY.number));
  const lastEnd = have[0]?.endsAt ?? 0, start = Math.max(c.now, lastEnd + 60_000);
  const plan = planCycles(start, c.semester.endsOn, cfg.cycleWeeks, (have[0]?.number ?? 0) + 1).filter((p) => p.startsAt > lastEnd);
  if (!plan.length) throw conflict("Cycles already run to the end of the semester.");
  await runAll(c.db, plan.map((p) => c.db.insert(CY).values({ id: newId(c.now), subteamId, number: p.number, startsAt: p.startsAt, endsAt: p.endsAt })));
  await syncDeliverables(c, subteamId);
  return { made: plan.length };
}
export async function saveCycle(c: Ctx, subteamId: string, id: string | null, v: { name: string | null; startWeek: string; weeks: number }) {
  await team(c, subteamId, "run");
  // Checked before anything changes: a cycle can carry a graded deadline.
  const [y] = id ? await c.db.select().from(CY).where(and(eq(CY.id, id), eq(CY.subteamId, subteamId))) : [];
  if (id && !y) throw notFound("That cycle");
  const r = cycleRange(v.startWeek, v.weeks);
  const clash = await c.db.select({ id: CY.id }).from(CY).where(and(eq(CY.subteamId, subteamId), sql`${CY.startsAt} <= ${r.endsAt} and ${CY.endsAt} >= ${r.startsAt}`, id ? ne(CY.id, id) : undefined));
  if (clash.length) throw conflict("That overlaps another cycle.");
  if (id) await c.db.update(CY).set({ name: v.name, startsAt: r.startsAt, endsAt: r.endsAt }).where(and(eq(CY.id, id), eq(CY.subteamId, subteamId)));
  else {
    const [last] = await c.db.select({ n: sql<number>`coalesce(max(${CY.number}), 0)` }).from(CY).where(eq(CY.subteamId, subteamId));
    await c.db.insert(CY).values({ id: newId(c.now), subteamId, number: last!.n + 1, name: v.name, startsAt: r.startsAt, endsAt: r.endsAt });
  }
  if (y?.deliverableId) await c.db.update(t.deliverables).set({ dueAt: r.endsAt, weekOf: r.weekOf, title: `${cycleLabel({ ...y, name: v.name })} (issues)` }).where(eq(t.deliverables.id, y.deliverableId));
  await syncDeliverables(c, subteamId);
}

export async function cycleDetail(c: Ctx, id: string) {
  const [y] = await c.db.select().from(CY).where(eq(CY.id, id));
  if (!y) throw notFound("That cycle");
  const { cfg, subteam } = await team(c, y.subteamId);
  const issues = await c.db.select({ ...issueCols, assignee: t.people.name }).from(T).innerJoin(ST, eq(ST.id, T.stateId)).leftJoin(t.members, eq(t.members.id, T.assigneeMemberId)).leftJoin(t.people, eq(t.people.id, t.members.personId))
    .where(and(eq(T.cycleId, id), isNull(T.archivedAt))).orderBy(asc(T.sortOrder));
  const list = issues.map((i) => shape(i, cfg.key));
  const people = new Map<string, { memberId: string | null; name: string; issues: typeof list }>();
  for (const i of list) { const k = i.assigneeMemberId ?? "none"; people.set(k, { memberId: i.assigneeMemberId, name: (i.assignee as string | null) ?? i.externalAssignee ?? "Unassigned", issues: [...(people.get(k)?.issues ?? []), i] }); }
  // Grading: your own submission, and for leads everyone's status on the cycle's deliverable.
  const grading = y.deliverableId ? await W.deliverableDetail(c, y.deliverableId).catch(() => null) : null;
  return {
    cycle: { ...y, label: cycleLabel(y), phase: cyclePhase(y, c.now) }, subteam: { id: subteam.id, name: subteam.name }, key: cfg.key, graded: !!grading, deliverableId: y.deliverableId,
    stats: cycleStats(list), burnUp: burnUp(y, list, c.now),
    people: [...people.values()].map((p) => ({ ...p, stats: cycleStats(p.issues) })).sort((a, b) => a.name.localeCompare(b.name)),
    mine: grading?.mine ? { status: grading.mine.status, submittedAt: grading.mine.submittedAt, score: grading.mine.score, feedback: grading.mine.feedback } : null, expected: !!grading?.expected,
    review: grading?.review.map((r) => ({ memberId: r.memberId, name: r.name, canReview: r.canReview, status: r.submission?.status ?? null, score: r.submission?.score ?? null, submittedAt: r.submission?.submittedAt ?? null })) ?? [],
    canManage: canRunSubteam(c.user, y.subteamId),
  };
}

/** Hands in this cycle as the week's deliverable: a snapshot of the issues you worked on, which your lead reviews and scores. */
export async function submitCycle(c: Ctx, id: string, note: string) {
  const [y] = await c.db.select().from(CY).where(eq(CY.id, id));
  if (!y) throw notFound("That cycle");
  const { cfg } = await team(c, y.subteamId, "work");
  if (!y.deliverableId) throw conflict("This cycle isn't graded. Your subteam grades work through deliverables instead.");
  const me = c.user.memberId ?? "";
  const rows = await c.db.select({ number: T.number, title: T.title, type: ST.type, state: ST.name, estimate: T.estimate, completedAt: T.completedAt }).from(T).innerJoin(ST, eq(ST.id, T.stateId))
    .where(and(eq(T.assigneeMemberId, me), isNull(T.archivedAt), or(eq(T.cycleId, id), sql`${T.completedAt} between ${y.startsAt} and ${y.endsAt}`))).orderBy(asc(T.number));
  const line = (r: (typeof rows)[number]) => `- ${identifier(cfg.key, r.number)} ${r.title} (${r.state}${r.estimate != null ? `, ${r.estimate} pts` : ""})`;
  const done = rows.filter((r) => r.type === "completed"), open = rows.filter((r) => !isClosed(r.type));
  const notes = [`${cycleLabel(y)}: ${done.length} done, ${open.length} still open.`, done.length ? `Done:\n${done.map(line).join("\n")}` : "", open.length ? `Still open:\n${open.map(line).join("\n")}` : "", note.trim() ? `Notes:\n${note.trim()}` : ""].filter(Boolean).join("\n\n");
  return W.saveSubmission(c, y.deliverableId, { notes, attachments: [], submit: true });
}

/** Unfinished issues move to the next cycle when one ends, as in Linear. Runs from the scheduled job. */
export async function rollCycles(db: Ctx["db"], now: number) {
  const ended = await db.select().from(CY).where(and(sql`${CY.endsAt} < ${now}`, isNull(CY.rolledOverAt))).limit(20);
  const stmts: Stmt[] = [];
  for (const y of ended) {
    const [next] = await db.select().from(CY).where(and(eq(CY.subteamId, y.subteamId), sql`${CY.startsAt} > ${y.endsAt}`)).orderBy(asc(CY.startsAt)).limit(1);
    const open = sql`${T.cycleId} = ${y.id} and ${T.archivedAt} is null and ${T.stateId} in (select id from ticket_states where type not in ('completed','canceled'))`;
    if (next) stmts.push(rawStmt(db, sql`insert into ticket_activity (id, ticket_id, actor_name, field, from_text, to_text, at) select lower(hex(randomblob(10))), id, 'Portal', 'cycle', ${cycleLabel(y)}, ${cycleLabel(next)}, ${now} from tickets where cycle_id = ${y.id} and archived_at is null and state_id in (select id from ticket_states where type not in ('completed','canceled'))`));
    stmts.push(db.update(T).set({ cycleId: next?.id ?? null, updatedAt: now }).where(open), db.update(CY).set({ rolledOverAt: now }).where(eq(CY.id, y.id)));
  }
  await runAll(db, stmts);
  return ended.length;
}

/* ---------- Weekly tracker draft ---------- */

export async function trackerFromIssues(c: Ctx, subteamId: string, week: string) {
  const { cfg } = await team(c, subteamId, "run");
  const from = etToMs(`${weekOf(week)}T00:00`), to = etToMs(`${addDays(weekOf(week), 7)}T00:00`);
  const rows = await c.db.select({ number: T.number, title: T.title, type: ST.type, completedAt: T.completedAt, priority: T.priority, blocked: sql<number>`exists (select 1 from ticket_relations r join tickets b on b.id = r.from_id join ticket_states bs on bs.id = b.state_id where r.to_id = ${T.id} and r.kind = 'blocks' and bs.type not in ('completed','canceled'))` })
    .from(T).innerJoin(ST, eq(ST.id, T.stateId)).where(and(eq(T.subteamId, subteamId), isNull(T.archivedAt))).orderBy(asc(T.priority));
  const it = (r: (typeof rows)[number]) => ({ identifier: identifier(cfg.key, r.number), title: r.title });
  return trackerDraft(rows.filter((r) => r.completedAt && r.completedAt >= from && r.completedAt < to).map(it), rows.filter((r) => r.type === "started").map(it), rows.filter((r) => r.blocked && !isClosed(r.type)).map(it), rows.filter((r) => r.type === "unstarted").slice(0, 8).map(it));
}
