import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import { balanceGroups } from "../../shared/rules.ts";
import { addDays, etDate, etToMs, weekOf } from "../../shared/time.ts";
import { rawStmt, runAll } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { newId } from "../lib/crypto.ts";
import { bad, conflict, forbidden, notFound } from "../lib/http.ts";
import { notify, notifyFrom } from "../lib/notify.ts";
import { audit, canRunSubteam, type Ctx, getMember, readOf, requireMember, runsOnboarding, teamsOf } from "./context.ts";
import { type AttachInput, attachmentsOf, replaceAttachments } from "./files.ts";
import { notAdvisor, onSubteams } from "./scope.ts";

const P = t.onboardingProjects, H = t.onboardingPhases, G = t.onboardingGroups, GM = t.onboardingGroupMembers, U = t.groupUpdates;

/* ---------- Whole-team project ---------- */

/** The people who set onboarding work can see it before it's published. */
const drafts = (c: Ctx) => runsOnboarding(c.user) || c.user.isAdvisor;
function requireRuns(c: Ctx) { if (!runsOnboarding(c.user)) throw forbidden("Subteam leads and E-Board set onboarding work."); }

async function getProject(c: Ctx, id: string) {
  const [p] = await c.db.select().from(P).where(and(eq(P.id, id), eq(P.semesterId, c.semester.id)));
  if (!p || (!p.published && !drafts(c))) throw notFound("That project");
  return p;
}
export const listProjects = (c: Ctx) => c.db.select().from(P).where(and(eq(P.semesterId, c.semester.id), drafts(c) ? undefined : eq(P.published, true)));

export async function projectDetail(c: Ctx, id: string) {
  const project = await getProject(c, id);
  const [phases, groups, gm] = await c.db.batch([
    c.db.select().from(H).where(eq(H.projectId, id)).orderBy(asc(H.sort)),
    c.db.select().from(G).where(eq(G.projectId, id)).orderBy(asc(G.presentOrder)),
    c.db.select({ groupId: GM.groupId, memberId: GM.memberId, name: t.people.name, subteam: t.subteams.name }).from(GM).innerJoin(t.members, eq(t.members.id, GM.memberId)).innerJoin(t.people, eq(t.people.id, t.members.personId)).leftJoin(t.subteams, eq(t.subteams.id, t.members.subteamId)).where(eq(GM.projectId, id)).orderBy(t.people.name),
  ]);
  const files = await attachmentsOf(c.db, "phase", phases.map((p) => p.id));
  const myGroup = gm.find((x) => x.memberId === c.user.memberId)?.groupId ?? null;
  return { project, canManage: runsOnboarding(c.user), myGroup, phases: phases.map((p) => ({ ...p, attachments: files.get(p.id) ?? [] })),
    groups: groups.map((g) => ({ ...g, canOpen: g.id === myGroup || drafts(c), members: gm.filter((x) => x.groupId === g.id) })) };
}
export async function saveProject(c: Ctx, id: string | null, v: { title: string; brief: string; published: boolean; phases: { id?: string; title: string; brief: string; dueAt: number; attachments: AttachInput[] }[] }) {
  requireRuns(c);
  if (id) await getProject(c, id);
  const pid = id ?? newId(c.now);
  const old = id ? await c.db.select().from(H).where(eq(H.projectId, id)) : [];
  const phases = v.phases.map((p, sort) => ({ ...p, id: p.id && old.some((o) => o.id === p.id) ? p.id : newId(c.now), sort }));
  const gone = old.filter((o) => !phases.some((p) => p.id === o.id)).map((o) => o.id);
  const attach = await Promise.all(phases.map((p) => replaceAttachments(c, "phase", p.id, p.attachments)));
  const set = { title: v.title, brief: v.brief, published: v.published };
  await runAll(c.db, [
    c.db.insert(P).values({ id: pid, semesterId: c.semester.id, ...set }).onConflictDoUpdate({ target: P.id, set }),
    gone.length > 0 && c.db.delete(t.attachments).where(and(eq(t.attachments.entityType, "phase"), inArray(t.attachments.entityId, gone))),
    gone.length > 0 && c.db.delete(H).where(inArray(H.id, gone)),
    ...phases.map(({ attachments: _a, id: hid, ...p }) => c.db.insert(H).values({ id: hid, projectId: pid, ...p }).onConflictDoUpdate({ target: H.id, set: p })),
    ...attach.flat(),
    audit(c, { action: "onboarding.save", entityType: "onboarding_project", entityId: pid, after: { title: v.title, phases: phases.map((p) => p.title) } }),
  ]);
  return { id: pid };
}
/** Only nEWBs are put in groups. An admin sets who they are on the roster. */
export async function onboardingCandidates(c: Ctx) {
  requireRuns(c);
  return c.db.select({ id: t.members.id, name: t.people.name, subteamId: t.members.subteamId, subteam: t.subteams.name }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).leftJoin(t.subteams, eq(t.subteams.id, t.members.subteamId))
    .where(and(eq(t.members.semesterId, c.semester.id), eq(t.members.active, true), eq(t.members.isNew, true), notAdvisor)).orderBy(t.people.name);
}
/** Saves groups exactly as given. A group that already has updates can't be removed. */
export async function saveGroups(c: Ctx, projectId: string, list: { id?: string; name: string; presentationAt?: number | null; memberIds: string[] }[]) {
  requireRuns(c);
  const project = await getProject(c, projectId);
  const before = await c.db.select({ m: GM.memberId, g: GM.groupId }).from(GM).where(eq(GM.projectId, projectId));
  const all = list.flatMap((g) => g.memberIds), known = new Set([...(await onboardingCandidates(c)).map((m) => m.id), ...before.map((x) => x.m)]);
  if (new Set(all).size !== all.length) throw bad("Someone is in two groups.");
  if (all.some((m) => !known.has(m))) throw bad("One of those people isn't a nEWB. An admin can set that on the roster.");
  const old = await c.db.select({ id: G.id, updates: sql<number>`(select count(*) from group_updates u where u.group_id = ${G.id})` }).from(G).where(eq(G.projectId, projectId));
  const groups = list.map((g, presentOrder) => ({ ...g, id: g.id && old.some((o) => o.id === g.id) ? g.id : newId(c.now), presentOrder }));
  const gone = old.filter((o) => !groups.some((g) => g.id === o.id));
  if (gone.some((g) => g.updates)) throw conflict("A group with weekly updates can't be removed.");
  await runAll(c.db, [
    c.db.delete(GM).where(eq(GM.projectId, projectId)),
    gone.length > 0 && c.db.delete(G).where(inArray(G.id, gone.map((g) => g.id))),
    ...groups.map((g) => { const set = { name: g.name, presentationAt: g.presentationAt ?? null, presentOrder: g.presentOrder }; return c.db.insert(G).values({ id: g.id, projectId, ...set }).onConflictDoUpdate({ target: G.id, set }); }),
    rawStmt(c.db, sql`insert into onboarding_group_members (project_id, member_id, group_id) select ${projectId}, json_extract(value,'$[0]'), json_extract(value,'$[1]') from json_each(${JSON.stringify(groups.flatMap((g) => g.memberIds.map((m) => [m, g.id])))}) where true`),
    ...(project.published ? groups.flatMap((g) => g.memberIds.filter((m) => !before.some((x) => x.m === m)).map((memberId) => notify(c.db, c.now, { memberId, kind: "onboarding", title: `You're in ${g.name} for ${project.title}`, link: "/onboarding/team", dedupe: `group:${g.id}` }))) : []),
    audit(c, { action: "onboarding.groups", entityType: "onboarding_project", entityId: projectId, after: groups.map((g) => ({ name: g.name, members: g.memberIds.length })) }),
  ]);
}
/** Suggests balanced groups. Nothing is saved until someone saves them. */
export async function suggestGroups(c: Ctx, count: number) {
  return balanceGroups(await onboardingCandidates(c), count).map((members, i) => ({ name: `Group ${i + 1}`, members }));
}

/* ---------- Weekly group updates ---------- */

async function getGroup(c: Ctx, id: string) {
  const [g] = await c.db.select({ g: G, p: P }).from(G).innerJoin(P, eq(P.id, G.projectId)).where(and(eq(G.id, id), eq(P.semesterId, c.semester.id)));
  const members = g ? await c.db.select({ id: GM.memberId }).from(GM).where(eq(GM.groupId, id)) : [];
  const inGroup = members.some((m) => m.id === c.user.memberId);
  if (!g || !(inGroup || drafts(c))) throw notFound("That group");
  return { ...g, inGroup };
}
/** Sunday 11:59 PM, New York time, at the end of that week. */
export const updateDue = (week: string) => etToMs(`${addDays(week, 6)}T23:59`);

export async function groupUpdatesFor(c: Ctx, groupId: string) {
  const { g, inGroup } = await getGroup(c, groupId);
  const updates = await c.db.select().from(U).where(eq(U.groupId, groupId)).orderBy(sql`${U.weekOf} desc`), ids = updates.map((u) => u.id);
  const [files, comments] = await Promise.all([attachmentsOf(c.db, "group_update", ids), ids.length ? c.db.select().from(t.comments).where(and(eq(t.comments.entityType, "group_update"), inArray(t.comments.entityId, ids))).orderBy(asc(t.comments.at)) : []]);
  const week = weekOf(etDate(c.now));
  return { group: g, inGroup, week, dueAt: updateDue(week), canComment: runsOnboarding(c.user),
    updates: updates.map((u) => ({ ...u, attachments: files.get(u.id) ?? [], comments: comments.filter((x) => x.entityId === u.id) })) };
}
export async function saveGroupUpdate(c: Ctx, groupId: string, week: string, v: { progress: string; nextSteps: string; blockers: string; contributions: string; attachments: AttachInput[]; version: number; submit: boolean }) {
  const { inGroup } = await getGroup(c, groupId);
  if (!inGroup) throw forbidden("Only this group's members can write its update.");
  if (week !== weekOf(week)) throw bad("Weeks start on Monday.");
  if (c.now > updateDue(week)) throw conflict("The deadline for that week has passed.");
  if (week > weekOf(etDate(c.now))) throw bad("That week hasn't started yet.");
  const [was] = await c.db.select().from(U).where(and(eq(U.groupId, groupId), eq(U.weekOf, week)));
  if ((was?.version ?? 0) !== v.version) throw conflict(`${was?.updatedBy ?? "Someone"} saved a newer version. Copy your text, reload, and add it there.`);
  const id = was?.id ?? newId(c.now), attach = await replaceAttachments(c, "group_update", id, v.attachments);
  const set = { progress: v.progress, nextSteps: v.nextSteps, blockers: v.blockers, contributions: v.contributions, updatedBy: c.user.name, updatedAt: c.now, version: v.version + 1, submittedAt: v.submit ? c.now : was?.submittedAt ?? null };
  await runAll(c.db, [was ? c.db.update(U).set(set).where(and(eq(U.id, id), eq(U.version, v.version))) : c.db.insert(U).values({ id, groupId, weekOf: week, dueAt: updateDue(week), ...set }), ...attach]);
  return { version: v.version + 1 };
}
export async function commentOnUpdate(c: Ctx, updateId: string, text: string) {
  const [u] = await c.db.select().from(U).where(eq(U.id, updateId));
  if (!u) throw notFound("That update");
  await getGroup(c, u.groupId);
  if (!runsOnboarding(c.user)) throw forbidden("Leads and E-Board comment on updates.");
  const id = newId(c.now);
  await runAll(c.db, [
    c.db.insert(t.comments).values({ id, entityType: "group_update", entityId: updateId, authorPersonId: c.user.personId, authorName: c.user.name, body: text, at: c.now }),
    notifyFrom(c.db, c.now, sql`select ${GM.memberId}, 'comment', ${`${c.user.name} commented on your group's update`}, '/onboarding/team', ${`comment:${id}`} from ${GM} where ${GM.groupId} = ${u.groupId}`),
  ]);
}
export async function presentProject(c: Ctx, projectId: string) {
  if (!drafts(c)) throw forbidden("Only leads and E-Board can open meeting mode.");
  await getProject(c, projectId);
  const rows = await c.db.select({ id: U.id, group: G.name, weekOf: U.weekOf, progress: U.progress }).from(G).innerJoin(U, eq(U.groupId, G.id)).where(and(eq(G.projectId, projectId), sql`${U.weekOf} = (select max(x.week_of) from group_updates x where x.group_id = ${G.id} and exists (select 1 from attachments a where a.entity_type = 'group_update' and a.entity_id = x.id))`)).orderBy(asc(G.presentOrder));
  const files = await attachmentsOf(c.db, "group_update", rows.map((r) => r.id));
  return { items: rows.map((r) => ({ id: r.id, title: r.group, name: "", notes: r.progress, attachments: files.get(r.id) ?? [] })), canOrder: false };
}

/* ---------- Subteam checklists ---------- */

const I = t.checklistItems, K = t.checklistProgress;
export async function checklist(c: Ctx, subteamId: string | null) {
  const sid = subteamId ?? c.user.subteamId ?? c.user.leadOf[0] ?? null;
  if (!sid) return { subteamId: null, items: [], mine: [], members: [], canManage: false };
  const leads = canRunSubteam(c.user, sid) || readOf(c.user).includes(sid);
  if (!leads && !c.user.subteamIds.includes(sid)) throw notFound("That subteam");
  const [items, progress, members] = await c.db.batch([
    c.db.select().from(I).where(and(eq(I.subteamId, sid), eq(I.active, true))).orderBy(asc(I.sort)),
    c.db.select({ p: K }).from(K).innerJoin(I, eq(I.id, K.itemId)).innerJoin(t.members, eq(t.members.id, K.memberId)).where(and(eq(I.subteamId, sid), eq(t.members.semesterId, c.semester.id), leads ? undefined : eq(K.memberId, c.user.memberId ?? ""))),
    c.db.select({ id: t.members.id, name: t.people.name }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).where(and(eq(t.members.semesterId, c.semester.id), onSubteams([sid]), eq(t.members.active, true), or(eq(t.members.isNew, true), sql`exists (select 1 from checklist_progress k where k.member_id = ${t.members.id})`), leads ? undefined : sql`0`)).orderBy(t.people.name),
  ]);
  const files = await attachmentsOf(c.db, "checklist", progress.map((p) => p.p.id)), full = progress.map((p) => ({ ...p.p, attachments: files.get(p.p.id) ?? [] }));
  return { subteamId: sid, items, mine: full.filter((p) => p.memberId === c.user.memberId), members: members.map((m) => ({ ...m, canSign: canRunSubteam(c.user, sid) && m.id !== c.user.memberId, progress: full.filter((p) => p.memberId === m.id) })), canManage: canRunSubteam(c.user, sid) };
}
export async function saveChecklist(c: Ctx, subteamId: string, list: { id?: string; title: string; description: string; kind: "done" | "proof" | "signoff"; dueAt?: number | null }[]) {
  if (!canRunSubteam(c.user, subteamId)) throw forbidden("Only this subteam's leads can edit its checklist.");
  const old = await c.db.select().from(I).innerJoin(t.subteams, eq(t.subteams.id, I.subteamId)).where(and(eq(I.subteamId, subteamId), eq(t.subteams.semesterId, c.semester.id)));
  const items = list.map((x, sort) => ({ ...x, dueAt: x.dueAt ?? null, sort, id: x.id && old.some((o) => o.checklist_items.id === x.id) ? x.id : newId(c.now) }));
  await runAll(c.db, [
    // Removed items are hidden, not deleted, so members' proof survives.
    c.db.update(I).set({ active: false }).where(eq(I.subteamId, subteamId)),
    ...items.map(({ id, ...x }) => c.db.insert(I).values({ id, subteamId, ...x }).onConflictDoUpdate({ target: I.id, set: { ...x, active: true } })),
    items.some((i) => !old.some((o) => o.checklist_items.id === i.id)) && notifyFrom(c.db, c.now, sql`select ${t.members.id}, 'checklist', 'New on your onboarding checklist', '/onboarding/subteam', ${`checklist:${subteamId}:${c.now}`} from ${t.members} where ${and(eq(t.members.semesterId, c.semester.id), eq(t.members.active, true), eq(t.members.isNew, true), onSubteams([subteamId]))}`),
    audit(c, { action: "checklist.save", entityType: "subteam", entityId: subteamId, after: items.map((i) => i.title) }),
  ]);
}
export async function doChecklistItem(c: Ctx, itemId: string, v: { done: boolean; proofText: string; attachments: AttachInput[] }) {
  const memberId = requireMember(c);
  if (!c.user.isNew) throw forbidden("The checklist is for nEWBs.");
  const [item] = await c.db.select().from(I).where(and(eq(I.id, itemId), eq(I.active, true), inArray(I.subteamId, c.user.subteamIds)));
  if (!item) throw notFound("That item");
  if (item.kind === "signoff") throw forbidden("Your lead signs this one off.");
  if (v.done && item.kind === "proof" && !v.proofText.trim() && !v.attachments.length) throw bad("Add a note, a file or a link as proof.");
  const [was] = await c.db.select().from(K).where(and(eq(K.itemId, itemId), eq(K.memberId, memberId)));
  const id = was?.id ?? newId(c.now), set = { status: v.done ? ("complete" as const) : ("open" as const), proofText: v.proofText || null, updatedAt: c.now };
  await runAll(c.db, [c.db.insert(K).values({ id, itemId, memberId, ...set }).onConflictDoUpdate({ target: [K.itemId, K.memberId], set }), ...(await replaceAttachments(c, "checklist", id, v.attachments))]);
}
export async function signOff(c: Ctx, itemId: string, memberId: string, done: boolean) {
  const m = await getMember(c, memberId, "manage");
  const [item] = await c.db.select().from(I).where(and(eq(I.id, itemId), inArray(I.subteamId, teamsOf(c.user, m))));
  if (!item || !canRunSubteam(c.user, item.subteamId)) throw notFound("That item");
  const set = { status: done ? ("complete" as const) : ("open" as const), updatedAt: c.now, signedOffBy: done ? c.user.name : null };
  await runAll(c.db, [
    c.db.insert(K).values({ id: newId(c.now), itemId, memberId, ...set }).onConflictDoUpdate({ target: [K.itemId, K.memberId], set }),
    done && notify(c.db, c.now, { memberId, kind: "checklist", title: `${c.user.name} signed off "${item.title}"`, link: "/onboarding/subteam", dedupe: `signoff:${itemId}` }),
    audit(c, { action: "checklist.signoff", entityType: "checklist_item", entityId: itemId, subject: memberId, after: { done } }),
  ]);
}
