import { and, asc, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { daysLate, finalizeProblem } from "../../shared/rules.ts";
import { addDays, etDate, etToMs, weekOf } from "../../shared/time.ts";
import { runAll, type Stmt } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { newId } from "../lib/crypto.ts";
import { bad, conflict, forbidden, notFound } from "../lib/http.ts";
import { notify, notifyFrom } from "../lib/notify.ts";
import { audit, canManageMember, canReadMember, canRunSubteam, type Ctx, oversees, readOf, requireMember, requireStaff, seesAll } from "./context.ts";
import { type AttachInput, attachmentsOf, replaceAttachments } from "./files.ts";
import { notAdvisor, onSubteams, scopeForUser } from "./scope.ts";

const D = t.deliverables, S = t.submissions, A = t.deliverableAssignees;
export interface DeliverableInput { subteamId: string | null; title: string; description: string; kind: typeof D.$inferSelect.kind; weekOf: string; dueAt: number; points: number; isMajor: boolean; uploadRequired: boolean; published: boolean;
  /** Null or empty means everyone on the subteam. */
  assignees?: string[] | null; checklist?: string[]; allowDone?: boolean; groupWork?: boolean; resources?: AttachInput[]; carriedFrom?: string | null }

const assigned = (memberId: string) => sql`exists (select 1 from deliverable_assignees a where a.deliverable_id = deliverables.id and a.member_id = ${memberId})`;
/** Whole-subteam work is visible to the subteam. Work for named people, and work that's still hidden, is visible to whoever runs or reads that subteam. */
const visible = (c: Ctx) => {
  const u = c.user, subs = [...new Set([...u.subteamIds, ...u.leadOf])], reads = [...new Set([...readOf(u), ...u.leadOf])];
  return and(eq(D.semesterId, c.semester.id), seesAll(u) ? undefined : or(isNull(D.subteamId), subs.length ? inArray(D.subteamId, subs) : undefined),
    seesAll(u) ? undefined : or(eq(D.audience, "subteam"), assigned(u.memberId ?? ""), reads.length ? inArray(D.subteamId, reads) : undefined),
    seesAll(u) ? undefined : or(eq(D.published, true), reads.length ? inArray(D.subteamId, reads) : undefined))!;
};
/** For file permissions: a lead's file on a task is readable by whoever can see the task. */
export async function canReadDeliverable(c: Ctx, id: string) { try { await getDeliverable(c, id); return true; } catch { return false; } }
async function getDeliverable(c: Ctx, id: string) {
  const [d] = await c.db.select().from(D).where(and(eq(D.id, id), visible(c)));
  if (!d) throw notFound("That deliverable");
  return d;
}
const names = sql<string | null>`(select group_concat(p.name, ', ') from deliverable_assignees a join members m on m.id = a.member_id join people p on p.id = m.person_id where a.deliverable_id = deliverables.id)`;

export async function listDeliverables(c: Ctx) {
  const rows = await c.db.select({ d: D, subteam: t.subteams.name, who: names, mine: { status: S.status, submittedAt: S.submittedAt, daysLate: S.daysLate, lateOverride: S.lateOverride, score: S.score },
    isAssigned: assigned(c.user.memberId ?? ""),
    toReview: sql<number>`(select count(*) from submissions s join members m on m.id = s.member_id where s.deliverable_id = ${D.id} and s.status = 'submitted' ${seesAll(c.user) ? sql`` : sql`and (m.subteam_id in (select value from json_each(${JSON.stringify(readOf(c.user))})) or exists (select 1 from member_subteams x where x.member_id = m.id and x.subteam_id in (select value from json_each(${JSON.stringify(readOf(c.user))}))))`})` })
    .from(D).leftJoin(t.subteams, eq(t.subteams.id, D.subteamId)).leftJoin(S, and(eq(S.deliverableId, D.id), eq(S.memberId, c.user.memberId ?? ""))).where(visible(c)).orderBy(desc(D.dueAt));
  return rows.map(({ d, subteam, who, mine, toReview, isAssigned }) => {
    const canManage = canRunSubteam(c.user, d.subteamId);
    const isMine = !!c.user.memberId && (d.audience === "people" ? !!isAssigned : !d.subteamId || c.user.subteamIds.includes(d.subteamId));
    return { ...d, subteam, who, mine, isMine, canManage, ...(canManage || oversees(c.user) ? { toReview } : {}) };
  });
}

/** The people a deliverable can go to: the subteam's active members, nEWBs and leads marked, so leads can pick groups. */
export async function assignable(c: Ctx, subteamId: string) {
  if (!canRunSubteam(c.user, subteamId)) throw forbidden("Only this subteam's leads, E-Board and admins assign its work.");
  const rows = await c.db.select({ id: t.members.id, name: t.people.name, isNew: t.members.isNew, course: t.members.course, lead: sql<number>`exists (select 1 from member_roles r where r.member_id = ${t.members.id} and r.role = 'subteam_lead' and r.scope_id = ${subteamId})` })
    .from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).where(and(eq(t.members.semesterId, c.semester.id), eq(t.members.active, true), notAdvisor, onSubteams([subteamId]))).orderBy(t.people.name);
  return rows.map((r) => ({ ...r, lead: !!r.lead }));
}

async function checkAssignees(c: Ctx, subteamId: string | null, ids: string[]) {
  if (!ids.length) return;
  if (!subteamId) throw bad("Work for named people needs a subteam.");
  const ok = await c.db.select({ id: t.members.id }).from(t.members).where(and(eq(t.members.semesterId, c.semester.id), eq(t.members.active, true), onSubteams([subteamId]), inArray(t.members.id, ids)));
  if (ok.length !== new Set(ids).size) throw bad("Everyone you assign has to be on that subteam.");
}
async function deliverableStmts(c: Ctx, id: string | null, v: DeliverableInput, carried: string[] = []): Promise<{ id: string; stmts: (Stmt | false | null | undefined)[] }> {
  if (!canRunSubteam(c.user, v.subteamId)) throw forbidden(v.subteamId ? "You can only assign work to your own subteam." : "Only an admin can assign work to everyone.");
  if (v.subteamId) {
    const [s] = await c.db.select().from(t.subteams).where(and(eq(t.subteams.id, v.subteamId), eq(t.subteams.semesterId, c.semester.id)));
    if (!s) throw bad("Pick a subteam.");
  }
  const people = [...new Set(v.assignees ?? [])];
  await checkAssignees(c, v.subteamId, people);
  const was = id ? await getDeliverable(c, id) : null;
  if (was && !canRunSubteam(c.user, was.subteamId)) throw forbidden("You can't edit this deliverable.");
  const did = id ?? newId(c.now), { assignees: _a, resources, ...rest } = v;
  const set = { ...rest, weekOf: weekOf(v.weekOf), audience: people.length ? "people" as const : "subteam" as const, checklist: (v.checklist ?? []).map((x) => x.trim()).filter(Boolean).slice(0, 30), allowDone: !!v.allowDone, groupWork: people.length > 1 && !!v.groupWork };
  const who = people.length ? inArray(t.members.id, people) : v.subteamId ? onSubteams([v.subteamId]) : undefined;
  return { id: did, stmts: [
    id ? c.db.update(D).set(set).where(eq(D.id, id)) : c.db.insert(D).values({ id: did, semesterId: c.semester.id, ...set, createdBy: c.user.name }),
    c.db.delete(A).where(eq(A.deliverableId, did)), ...people.map((memberId) => c.db.insert(A).values({ deliverableId: did, memberId })),
    ...(resources ? await replaceAttachments(c, "deliverable", did, resources, carried) : []),
    // A moved deadline re-measures lateness for work already handed in.
    was && was.dueAt !== v.dueAt && c.db.update(S).set({ daysLate: sql`case when ${S.submittedAt} <= ${v.dueAt} then 0 else cast((${S.submittedAt} - ${v.dueAt} + 86399999) / 86400000 as integer) end` }).where(and(eq(S.deliverableId, did), sql`${S.submittedAt} is not null`)),
    v.published && !was?.published && notifyFrom(c.db, c.now, sql`select ${t.members.id}, 'deliverable', ${`New: ${v.title}`}, ${`/work/${did}`}, ${`deliverable:${did}`} from ${t.members} where ${and(eq(t.members.semesterId, c.semester.id), eq(t.members.active, true), notAdvisor, who)}`),
    audit(c, { action: "deliverable.save", entityType: "deliverable", entityId: did, before: was, after: { ...set, assignees: people } }),
  ] };
}
/** `carried` are files already on the task this one continues, which a co-lead may have uploaded. Never taken from the request. */
export async function saveDeliverable(c: Ctx, id: string | null, v: DeliverableInput, carried: string[] = []) {
  const r = await deliverableStmts(c, id, v, carried);
  await runAll(c.db, r.stmts);
  return { id: r.id };
}
/** Several tasks at once, like a week's slide: "Abby & Ethan: drawings", "Medhansh: fundraising", "nEWBs: research". All or nothing. */
export async function saveMany(c: Ctx, list: DeliverableInput[]) {
  const all: { id: string; stmts: (Stmt | false | null | undefined)[] }[] = [];
  for (const v of list) all.push(await deliverableStmts(c, null, v));
  await runAll(c.db, all.flatMap((r) => r.stmts));
  return { ids: all.map((r) => r.id) };
}
export async function deleteDeliverable(c: Ctx, id: string) {
  const d = await getDeliverable(c, id);
  if (!canRunSubteam(c.user, d.subteamId)) throw forbidden("You can't delete this deliverable.");
  const [n] = await c.db.select({ n: sql<number>`count(*)` }).from(S).where(and(eq(S.deliverableId, id), ne(S.status, "draft")));
  if (n!.n > 0) throw conflict("Someone has already handed this in. Hide it instead, so their work and grade are kept.");
  await runAll(c.db, [c.db.delete(S).where(eq(S.deliverableId, id)), c.db.delete(A).where(eq(A.deliverableId, id)), c.db.delete(t.attachments).where(and(eq(t.attachments.entityType, "deliverable"), eq(t.attachments.entityId, id))),
    c.db.update(t.ticketCycles).set({ deliverableId: null }).where(eq(t.ticketCycles.deliverableId, id)), c.db.delete(D).where(eq(D.id, id)), audit(c, { action: "deliverable.delete", entityType: "deliverable", entityId: id, before: d })]);
}

/** Who a deliverable is for: named people, or the whole subteam (or everyone). */
const audienceOf = (c: Ctx, d: typeof D.$inferSelect) => and(eq(t.members.semesterId, c.semester.id), eq(t.members.active, true), notAdvisor,
  d.audience === "people" ? sql`exists (select 1 from deliverable_assignees a where a.deliverable_id = ${d.id} and a.member_id = ${t.members.id})` : d.subteamId ? onSubteams([d.subteamId]) : undefined);

/** One deliverable with your own submission and, for leads, everyone's. */
export async function deliverableDetail(c: Ctx, id: string) {
  const d = await getDeliverable(c, id), u = c.user;
  const canManage = canRunSubteam(u, d.subteamId), leads = canManage || oversees(u);
  const rows = await c.db.select({ memberId: t.members.id, subteamId: t.members.subteamId, name: t.people.name, s: S }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId))
    .leftJoin(S, and(eq(S.memberId, t.members.id), eq(S.deliverableId, id))).where(and(audienceOf(c, d), or(scopeForUser(c), onSubteams(u.subteamIds)))).orderBy(t.people.name);
  const files = await attachmentsOf(c.db, "submission", rows.flatMap((r) => (r.s ? [r.s.id] : [])));
  const resources = (await attachmentsOf(c.db, "deliverable", [id])).get(id) ?? [];
  // A deliverable made by an issue-tracker cycle is handed in from that cycle.
  const [cycle] = await c.db.select({ id: t.ticketCycles.id }).from(t.ticketCycles).where(eq(t.ticketCycles.deliverableId, id));
  const own = rows.find((r) => r.memberId === u.memberId);
  const others = rows.filter((r) => r.memberId !== u.memberId);
  return {
    deliverable: { ...d, resources }, canManage, expected: !!own, cycleId: cycle?.id ?? null,
    assignees: d.audience === "people" ? rows.map((r) => ({ memberId: r.memberId, name: r.name })) : null,
    mine: own?.s ? { ...own.s, attachments: files.get(own.s.id) ?? [] } : null,
    review: leads ? others.filter((r) => canReadMember(u, { id: r.memberId, subteamId: r.subteamId })).map((r) => ({ memberId: r.memberId, name: r.name, canReview: canManageMember(u, { id: r.memberId, subteamId: r.subteamId }), submission: r.s && (r.s.status !== "draft") ? { ...r.s, attachments: files.get(r.s.id) ?? [] } : null })) : [],
    // The work only. Scores, feedback and lateness stay between the member and their leads.
    shared: others.filter((r) => r.s && r.s.status !== "draft").map((r) => ({ name: r.name, notes: r.s!.notes, attachments: files.get(r.s!.id) ?? [] })),
  };
}

/**
 * Hand in work any way the task allows: a note, files, links, ticked steps, or (if the lead allowed it) just "done".
 * Group work: one person hands in, and everyone assigned gets the same submission, each reviewed on its own.
 */
export async function saveSubmission(c: Ctx, deliverableId: string, v: { notes: string; attachments: AttachInput[]; submit: boolean; checked?: number[]; done?: boolean }) {
  const memberId = requireMember(c), d = await getDeliverable(c, deliverableId);
  const mineToDo = d.audience === "people" ? (await c.db.select().from(A).where(and(eq(A.deliverableId, d.id), eq(A.memberId, memberId)))).length > 0 : !d.subteamId || c.user.subteamIds.includes(d.subteamId);
  if (!d.published || !mineToDo) throw forbidden("This deliverable isn't assigned to you.");
  const checked = [...new Set((v.checked ?? []).filter((i) => Number.isInteger(i) && i >= 0 && i < d.checklist.length))].sort((a, b) => a - b);
  const team = d.groupWork ? (await c.db.select({ m: A.memberId }).from(A).where(eq(A.deliverableId, d.id))).map((x) => x.m) : [memberId];
  const rows = await c.db.select().from(S).where(and(eq(S.deliverableId, d.id), inArray(S.memberId, team)));
  const was = rows.find((r) => r.memberId === memberId);
  if (was?.status === "reviewed") throw conflict("This has been reviewed. Ask your lead to reopen it.");
  // Only handing in again changes handed-in work, so it always gets a new time stamp and the same checks.
  if (!v.submit && was?.status === "submitted") throw conflict("This is already handed in. Hand it in again to change it.");
  if (v.submit) {
    const fids = v.attachments.flatMap((a) => (a.fileId ? [a.fileId] : []));
    const files = fids.length ? await c.db.select({ filename: t.files.filename }).from(t.files).where(inArray(t.files.id, fids)) : [];
    const ticked = d.checklist.length > 0 && checked.length === d.checklist.length;
    const problem = d.allowDone || ticked ? (d.uploadRequired && !files.length ? "This deliverable needs an uploaded file. A link alone isn't enough." : null) : finalizeProblem(files, v.attachments.length - fids.length, !!v.notes.trim(), d.uploadRequired);
    if (problem) throw bad(problem);
  }
  const by = team.length > 1 ? c.user.name : null, late = v.submit ? daysLate(c.now, d.dueAt) : 0;
  const stmts: Stmt[] = [];
  let myId = was?.id ?? "";
  for (const m of team) {
    const r = rows.find((x) => x.memberId === m);
    // Someone else's reviewed copy stays as their lead scored it.
    if (r?.status === "reviewed" && m !== memberId) continue;
    // A teammate's draft never overwrites submitted group work.
    if (!v.submit && m !== memberId && r && r.status !== "draft") continue;
    const id = r?.id ?? newId(c.now);
    if (m === memberId) myId = id;
    const set = { notes: v.notes, checked, submittedBy: by, ...(v.submit ? { status: "submitted" as const, submittedAt: c.now, daysLate: late } : { status: "draft" as const }) };
    stmts.push(c.db.insert(S).values({ id, deliverableId: d.id, memberId: m, ...set }).onConflictDoUpdate({ target: [S.deliverableId, S.memberId], set }), ...(await replaceAttachments(c, "submission", id, v.attachments)));
  }
  await runAll(c.db, stmts);
  return { id: myId, daysLate: late, forGroup: team.length };
}

/* ---------- The week as a plan: last week, this week, next week ---------- */

/** What a subteam was given for three weeks around this one, per item and per person. Leads see who's finished; the projected view hides that. */
export async function weekPlan(c: Ctx, subteamId: string, week: string) {
  if (!canRunSubteam(c.user, subteamId) && !readOf(c.user).includes(subteamId)) throw forbidden("The weekly plan is for this subteam's leads and E-Board.");
  const w = weekOf(week), weeks = [addDays(w, -7), w, addDays(w, 7)];
  const items = await c.db.select({ d: D, who: names }).from(D).where(and(eq(D.semesterId, c.semester.id), eq(D.subteamId, subteamId), inArray(D.weekOf, weeks))).orderBy(asc(D.dueAt), asc(D.title));
  const ids = items.map((i) => i.d.id);
  const [people, subs, team] = ids.length ? await c.db.batch([
    c.db.select({ d: A.deliverableId, m: A.memberId }).from(A).where(inArray(A.deliverableId, ids)),
    c.db.select({ d: S.deliverableId, m: S.memberId, status: S.status, checked: S.checked }).from(S).where(inArray(S.deliverableId, ids)),
    c.db.select({ id: t.members.id, name: t.people.name }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).where(and(eq(t.members.semesterId, c.semester.id), eq(t.members.active, true), notAdvisor, onSubteams([subteamId]))).orderBy(t.people.name),
  ]) : [[], [], []];
  const nameOf = new Map(team.map((m) => [m.id, m.name]));
  const shape = (x: (typeof items)[number]) => {
    const forWho = x.d.audience === "people" ? people.filter((p) => p.d === x.d.id).map((p) => p.m) : team.map((m) => m.id);
    const status = forWho.map((m) => { const s = subs.find((y) => y.d === x.d.id && y.m === m); return { memberId: m, name: nameOf.get(m) ?? "Former member", status: s?.status ?? null, steps: s?.checked.length ?? 0 }; });
    return { ...x.d, who: x.d.audience === "people" ? x.who : "Everyone", status, done: status.filter((s) => s.status && s.status !== "draft").length, total: status.length };
  };
  return { week: w, weeks: weeks.map((wk) => ({ weekOf: wk, items: items.filter((i) => i.d.weekOf === wk).map(shape) })), canManage: canRunSubteam(c.user, subteamId) };
}

/** Moves unfinished work on to another week: a copy for only the people who hadn't handed it in, like "Jason: finish as-builts" again. */
export async function carryOver(c: Ctx, id: string, v: { weekOf: string; dueAt: number; memberIds?: string[] }) {
  const d = await getDeliverable(c, id);
  if (!canRunSubteam(c.user, d.subteamId)) throw forbidden("Only this subteam's leads can move its work.");
  if (!d.subteamId) throw bad("Work for the whole club can't be carried over. Assign it again instead.");
  const forWho = d.audience === "people" ? (await c.db.select({ m: A.memberId }).from(A).where(eq(A.deliverableId, id))).map((x) => x.m) : (await assignable(c, d.subteamId)).map((m) => m.id);
  const finished = new Set((await c.db.select({ m: S.memberId }).from(S).where(and(eq(S.deliverableId, id), ne(S.status, "draft")))).map((x) => x.m));
  const people = v.memberIds ?? forWho.filter((m) => !finished.has(m));
  if (!people.length) throw conflict("Everyone has handed this in already.");
  const resources = ((await attachmentsOf(c.db, "deliverable", [id])).get(id) ?? []).map((a) => (a.fileId ? { fileId: a.fileId, label: a.label ?? undefined } : { url: a.url!, label: a.label ?? undefined }));
  return saveDeliverable(c, null, { subteamId: d.subteamId, title: d.title, description: d.description, kind: d.kind, weekOf: v.weekOf, dueAt: v.dueAt, points: d.points, isMajor: d.isMajor, uploadRequired: d.uploadRequired, published: true,
    assignees: d.audience === "subteam" && people.length === forWho.length ? null : people, checklist: d.checklist, allowDone: d.allowDone, groupWork: d.groupWork, resources, carriedFrom: d.id }, resources.flatMap((a) => ("fileId" in a && a.fileId ? [a.fileId] : [])));
}

export async function reviewSubmission(c: Ctx, id: string, v: { score: number | null; feedback: string; lateOverride?: number | null; overrideNote?: string | null; reopen?: boolean }) {
  const [r] = await c.db.select({ s: S, d: D, m: t.members }).from(S).innerJoin(D, eq(D.id, S.deliverableId)).innerJoin(t.members, eq(t.members.id, S.memberId)).where(and(eq(S.id, id), eq(D.semesterId, c.semester.id)));
  if (!r || r.s.status === "draft" || (r.d.subteamId && r.m.id !== c.user.memberId && !canRunSubteam(c.user, r.d.subteamId)) || !(canManageMember(c.user, r.m) || r.m.id === c.user.memberId)) throw notFound("That submission");
  if (!canManageMember(c.user, r.m)) throw forbidden("You can't review your own work. Ask a co-lead or an admin.");
  if (v.score != null && v.score > r.d.points) throw bad(`The most this can score is ${r.d.points}.`);
  if (v.lateOverride != null && !v.overrideNote?.trim()) throw bad("Add a note saying why the lateness changed.");
  const set = v.reopen ? { status: "submitted" as const } : { status: "reviewed" as const, score: v.score, feedback: v.feedback, lateOverride: v.lateOverride ?? null, overrideNote: v.overrideNote ?? null, reviewedBy: c.user.name, reviewedAt: c.now };
  await runAll(c.db, [
    c.db.update(S).set(set).where(eq(S.id, id)),
    !v.reopen && notify(c.db, c.now, { memberId: r.m.id, kind: "feedback", title: `Feedback on ${r.d.title}`, link: `/work/${r.d.id}`, dedupe: `feedback:${id}:${c.now}` }),
    audit(c, { action: "submission.review", entityType: "submission", entityId: id, subject: r.m.id, before: { status: r.s.status, score: r.s.score, lateOverride: r.s.lateOverride }, after: { status: set.status, score: v.reopen ? r.s.score : v.score, lateOverride: v.reopen ? r.s.lateOverride : v.lateOverride ?? null }, note: v.overrideNote }),
  ]);
}

/** Submissions waiting for a review, oldest first. */
export async function reviewQueue(c: Ctx) {
  if (!oversees(c.user)) throw forbidden("Only leads and E-Board review work.");
  return c.db.select({ id: S.id, deliverableId: D.id, title: D.title, name: t.people.name, subteam: t.subteams.name, submittedAt: S.submittedAt, daysLate: S.daysLate, isMajor: D.isMajor })
    .from(S).innerJoin(D, eq(D.id, S.deliverableId)).innerJoin(t.members, eq(t.members.id, S.memberId)).innerJoin(t.people, eq(t.people.id, t.members.personId)).leftJoin(t.subteams, eq(t.subteams.id, t.members.subteamId))
    .where(and(scopeForUser(c), visible(c), eq(S.status, "submitted"), sql`${t.members.id} <> ${c.user.memberId ?? ""}`)).orderBy(asc(S.submittedAt));
}

/* ---------- Meeting mode ---------- */

export async function presentWeek(c: Ctx, subteamId: string, week: string) {
  if (!canRunSubteam(c.user, subteamId) && !readOf(c.user).includes(subteamId)) throw forbidden("Only this subteam's leads and E-Board can open meeting mode.");
  const rows = await c.db.select({ id: S.id, deliverableId: D.id, groupWork: D.groupWork, group: names, title: D.title, name: t.people.name, notes: S.notes, order: S.presentOrder, submittedAt: S.submittedAt }).from(S).innerJoin(D, eq(D.id, S.deliverableId)).innerJoin(t.members, eq(t.members.id, S.memberId)).innerJoin(t.people, eq(t.people.id, t.members.personId))
    .where(and(eq(t.members.semesterId, c.semester.id), onSubteams([subteamId]), or(isNull(D.subteamId), eq(D.subteamId, subteamId)), eq(D.weekOf, weekOf(week)), inArray(S.status, ["submitted", "reviewed"]))).orderBy(sql`${S.presentOrder} is null`, S.presentOrder, S.submittedAt);
  // Group work is one submission copied to each person, so it's shown once, under everyone's names.
  const seen = new Set<string>(), shown = rows.filter((r) => !r.groupWork || (!seen.has(r.deliverableId) && seen.add(r.deliverableId)));
  const files = await attachmentsOf(c.db, "submission", shown.map((r) => r.id));
  return { items: shown.map((r) => ({ id: r.id, title: r.title, name: r.groupWork && r.group ? r.group : r.name, notes: r.notes, attachments: files.get(r.id) ?? [] })), canOrder: canRunSubteam(c.user, subteamId) };
}
export async function setPresentOrder(c: Ctx, subteamId: string, ids: string[]) {
  if (!canRunSubteam(c.user, subteamId)) throw forbidden("Only this subteam's leads can set the order.");
  await runAll(c.db, ids.map((id, i) => c.db.update(S).set({ presentOrder: i }).where(and(eq(S.id, id), sql`${S.memberId} in (select ${t.members.id} from ${t.members} where ${onSubteams([subteamId])})`, sql`${S.deliverableId} in (select ${D.id} from ${D} where ${or(isNull(D.subteamId), eq(D.subteamId, subteamId))})`))));
}

/** File names and IDs for the in-browser ZIP. */
export async function weekManifest(c: Ctx, week: string, subteamId: string | null) {
  requireStaff(c);
  const from = etToMs(`${weekOf(week)}T00:00`), to = etToMs(`${addDays(weekOf(week), 7)}T00:00`);
  return c.db.select({ fileId: t.files.id, filename: t.files.filename, size: t.files.size, name: t.people.name, netid: t.people.netid, subteam: t.subteams.name, title: D.title })
    .from(S).innerJoin(D, eq(D.id, S.deliverableId)).innerJoin(t.members, eq(t.members.id, S.memberId)).innerJoin(t.people, eq(t.people.id, t.members.personId)).leftJoin(t.subteams, eq(t.subteams.id, t.members.subteamId))
    .innerJoin(t.attachments, and(eq(t.attachments.entityType, "submission"), eq(t.attachments.entityId, S.id))).innerJoin(t.files, and(eq(t.files.id, t.attachments.fileId), eq(t.files.status, "ready")))
    .where(and(eq(D.semesterId, c.semester.id), sql`${S.submittedAt} >= ${from} and ${S.submittedAt} < ${to}`, subteamId ? onSubteams([subteamId]) : undefined)).orderBy(t.subteams.name, t.people.name);
}
export const thisWeek = (c: Ctx) => weekOf(etDate(c.now));
