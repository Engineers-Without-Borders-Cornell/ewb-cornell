import { and, asc, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { daysLate, finalizeProblem } from "../../shared/rules.ts";
import { addDays, etDate, etToMs, weekOf } from "../../shared/time.ts";
import { runAll } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { newId } from "../lib/crypto.ts";
import { bad, conflict, forbidden, notFound } from "../lib/http.ts";
import { notify, notifyFrom } from "../lib/notify.ts";
import { audit, canManageMember, canReadMember, canRunSubteam, type Ctx, isLead, oversees, readOf, requireMember, requireStaff, seesAll } from "./context.ts";
import { type AttachInput, attachmentsOf, replaceAttachments } from "./files.ts";
import { notAdvisor, onSubteams, scopeForUser } from "./scope.ts";

const D = t.deliverables, S = t.submissions;
export interface DeliverableInput { subteamId: string | null; title: string; description: string; kind: typeof D.$inferSelect.kind; weekOf: string; dueAt: number; points: number; isMajor: boolean; uploadRequired: boolean; published: boolean }

const visible = (c: Ctx) => {
  const u = c.user, subs = [...new Set([...u.subteamIds, ...u.leadOf])];
  return and(eq(D.semesterId, c.semester.id), seesAll(u) ? undefined : or(isNull(D.subteamId), subs.length ? inArray(D.subteamId, subs) : undefined),
    seesAll(u) || isLead(u) ? undefined : eq(D.published, true))!;
};
async function getDeliverable(c: Ctx, id: string) {
  const [d] = await c.db.select().from(D).where(and(eq(D.id, id), visible(c)));
  if (!d) throw notFound("That deliverable");
  return d;
}

export async function listDeliverables(c: Ctx) {
  const rows = await c.db.select({ d: D, subteam: t.subteams.name, mine: { status: S.status, submittedAt: S.submittedAt, daysLate: S.daysLate, lateOverride: S.lateOverride, score: S.score },
    toReview: sql<number>`(select count(*) from submissions s join members m on m.id = s.member_id where s.deliverable_id = ${D.id} and s.status = 'submitted' ${seesAll(c.user) ? sql`` : sql`and (m.subteam_id in (select value from json_each(${JSON.stringify(readOf(c.user))})) or exists (select 1 from member_subteams x where x.member_id = m.id and x.subteam_id in (select value from json_each(${JSON.stringify(readOf(c.user))}))))`})` })
    .from(D).leftJoin(t.subteams, eq(t.subteams.id, D.subteamId)).leftJoin(S, and(eq(S.deliverableId, D.id), eq(S.memberId, c.user.memberId ?? ""))).where(visible(c)).orderBy(desc(D.dueAt));
  return rows.map(({ d, subteam, mine, toReview }) => {
    const canManage = canRunSubteam(c.user, d.subteamId);
    return { ...d, subteam, mine, isMine: !!c.user.memberId && (!d.subteamId || c.user.subteamIds.includes(d.subteamId)), canManage, ...(canManage || oversees(c.user) ? { toReview } : {}) };
  });
}
export async function saveDeliverable(c: Ctx, id: string | null, v: DeliverableInput) {
  if (!canRunSubteam(c.user, v.subteamId)) throw forbidden(v.subteamId ? "You can only create deliverables for your own subteam." : "Only an admin can assign work to everyone.");
  if (v.subteamId) {
    const [s] = await c.db.select().from(t.subteams).where(and(eq(t.subteams.id, v.subteamId), eq(t.subteams.semesterId, c.semester.id)));
    if (!s) throw bad("Pick a subteam.");
  }
  const was = id ? await getDeliverable(c, id) : null;
  if (was && !canRunSubteam(c.user, was.subteamId)) throw forbidden("You can't edit this deliverable.");
  const did = id ?? newId(c.now), set = { ...v, weekOf: weekOf(v.weekOf) };
  await runAll(c.db, [
    id ? c.db.update(D).set(set).where(eq(D.id, id)) : c.db.insert(D).values({ id: did, semesterId: c.semester.id, ...set }),
    // A moved deadline re-measures lateness for work already handed in.
    was && was.dueAt !== v.dueAt && c.db.update(S).set({ daysLate: sql`case when ${S.submittedAt} <= ${v.dueAt} then 0 else cast((${S.submittedAt} - ${v.dueAt} + 86399999) / 86400000 as integer) end` }).where(and(eq(S.deliverableId, did), sql`${S.submittedAt} is not null`)),
    v.published && !was?.published && notifyFrom(c.db, c.now, sql`select ${t.members.id}, 'deliverable', ${`New: ${v.title}`}, ${`/work/${did}`}, ${`deliverable:${did}`} from ${t.members} where ${and(eq(t.members.semesterId, c.semester.id), eq(t.members.active, true), notAdvisor, v.subteamId ? onSubteams([v.subteamId]) : undefined)}`),
    audit(c, { action: "deliverable.save", entityType: "deliverable", entityId: did, before: was, after: set }),
  ]);
  return { id: did };
}

/** One deliverable with your own submission and, for leads, everyone's. */
export async function deliverableDetail(c: Ctx, id: string) {
  const d = await getDeliverable(c, id), u = c.user;
  const canManage = canRunSubteam(u, d.subteamId), leads = canManage || oversees(u);
  const audienceOf = and(eq(t.members.semesterId, c.semester.id), eq(t.members.active, true), notAdvisor, d.subteamId ? onSubteams([d.subteamId]) : undefined);
  const rows = await c.db.select({ memberId: t.members.id, subteamId: t.members.subteamId, name: t.people.name, s: S }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId))
    .leftJoin(S, and(eq(S.memberId, t.members.id), eq(S.deliverableId, id))).where(and(audienceOf, or(scopeForUser(c), onSubteams(u.subteamIds)))).orderBy(t.people.name);
  const files = await attachmentsOf(c.db, "submission", rows.flatMap((r) => (r.s ? [r.s.id] : [])));
  // A deliverable made by an issue-tracker cycle is handed in from that cycle.
  const [cycle] = await c.db.select({ id: t.ticketCycles.id }).from(t.ticketCycles).where(eq(t.ticketCycles.deliverableId, id));
  const own = rows.find((r) => r.memberId === u.memberId);
  const others = rows.filter((r) => r.memberId !== u.memberId);
  return {
    deliverable: d, canManage, expected: !!own, cycleId: cycle?.id ?? null,
    mine: own?.s ? { ...own.s, attachments: files.get(own.s.id) ?? [] } : null,
    review: leads ? others.filter((r) => canReadMember(u, { id: r.memberId, subteamId: r.subteamId })).map((r) => ({ memberId: r.memberId, name: r.name, canReview: canManageMember(u, { id: r.memberId, subteamId: r.subteamId }), submission: r.s && (r.s.status !== "draft") ? { ...r.s, attachments: files.get(r.s.id) ?? [] } : null })) : [],
    // The work only. Scores, feedback and lateness stay between the member and their leads.
    shared: others.filter((r) => r.s && r.s.status !== "draft").map((r) => ({ name: r.name, notes: r.s!.notes, attachments: files.get(r.s!.id) ?? [] })),
  };
}
export async function saveSubmission(c: Ctx, deliverableId: string, v: { notes: string; attachments: AttachInput[]; submit: boolean }) {
  const memberId = requireMember(c), d = await getDeliverable(c, deliverableId);
  if (!d.published || (d.subteamId && !c.user.subteamIds.includes(d.subteamId))) throw forbidden("This deliverable isn't assigned to you.");
  const [was] = await c.db.select().from(S).where(and(eq(S.deliverableId, d.id), eq(S.memberId, memberId)));
  if (was?.status === "reviewed") throw conflict("This has been reviewed. Ask your lead to reopen it.");
  if (was?.status === "submitted" && !v.submit) throw conflict("You've already submitted this. Submit again to replace it.");
  const id = was?.id ?? newId(c.now), attach = await replaceAttachments(c, "submission", id, v.attachments);
  if (v.submit) {
    const fids = v.attachments.flatMap((a) => (a.fileId ? [a.fileId] : []));
    const files = fids.length ? await c.db.select({ filename: t.files.filename }).from(t.files).where(inArray(t.files.id, fids)) : [];
    const problem = finalizeProblem(files, v.attachments.length - fids.length, !!v.notes.trim(), d.uploadRequired);
    if (problem) throw bad(problem);
  }
  const set = { notes: v.notes, ...(v.submit ? { status: "submitted" as const, submittedAt: c.now, daysLate: daysLate(c.now, d.dueAt) } : {}) };
  await runAll(c.db, [c.db.insert(S).values({ id, deliverableId: d.id, memberId, ...set }).onConflictDoUpdate({ target: [S.deliverableId, S.memberId], set }), ...attach]);
  return { id, daysLate: v.submit ? daysLate(c.now, d.dueAt) : 0 };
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
  const rows = await c.db.select({ id: S.id, title: D.title, name: t.people.name, notes: S.notes, order: S.presentOrder, submittedAt: S.submittedAt }).from(S).innerJoin(D, eq(D.id, S.deliverableId)).innerJoin(t.members, eq(t.members.id, S.memberId)).innerJoin(t.people, eq(t.people.id, t.members.personId))
    .where(and(eq(t.members.semesterId, c.semester.id), onSubteams([subteamId]), or(isNull(D.subteamId), eq(D.subteamId, subteamId)), eq(D.weekOf, weekOf(week)), inArray(S.status, ["submitted", "reviewed"]))).orderBy(sql`${S.presentOrder} is null`, S.presentOrder, S.submittedAt);
  const files = await attachmentsOf(c.db, "submission", rows.map((r) => r.id));
  return { items: rows.map((r) => ({ id: r.id, title: r.title, name: r.name, notes: r.notes, attachments: files.get(r.id) ?? [] })), canOrder: canRunSubteam(c.user, subteamId) };
}
export async function setPresentOrder(c: Ctx, subteamId: string, ids: string[]) {
  if (!canRunSubteam(c.user, subteamId)) throw forbidden("Only this subteam's leads can set the order.");
  await runAll(c.db, ids.map((id, i) => c.db.update(S).set({ presentOrder: i }).where(and(eq(S.id, id), sql`${S.memberId} in (select ${t.members.id} from ${t.members} where ${onSubteams([subteamId])})`))));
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
