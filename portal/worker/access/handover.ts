import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { slugify } from "../../shared/enums.ts";
import type { Handover, HandoverKey, HandoverNote, Holder, LeaderRole, PastWeek, RoleKind } from "../../shared/handover.ts";
import { DAY } from "../../shared/time.ts";
import { type Db, rawStmt, runAll } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { newId } from "../lib/crypto.ts";
import { bad, conflict, forbidden, notFound } from "../lib/http.ts";
import { notify, notifyFrom } from "../lib/notify.ts";
import { audit, type Ctx, requireAdmin, requireStaff, type Semester, type User } from "./context.ts";

const N = t.handoverNotes;
type Role = Pick<LeaderRole, "key" | "kind" | "name" | "scopeId" | "holders">;

/**
 * Notes are kept under the role's name rather than its ID, because every semester has its own subteam rows.
 * That's what lets next semester's Domestic lead open what this semester's wrote. The demo's are kept apart.
 */
export const roleKey = (sem: Pick<Semester, "isDemo">, kind: RoleKind, name = "") => `${sem.isDemo ? "demo:" : ""}${kind}${kind === "admin" ? "" : `:${slugify(name) || "member"}`}`;

/** Every leadership role in a semester and who has it, including the ones nobody has. */
async function rolesIn(db: Db, sem: Semester): Promise<Role[]> {
  const [subs, execs, held, admins, kept] = await db.batch([
    db.select().from(t.subteams).where(and(eq(t.subteams.semesterId, sem.id), eq(t.subteams.active, true))).orderBy(asc(t.subteams.sort)),
    db.select().from(t.execTeams).where(eq(t.execTeams.semesterId, sem.id)).orderBy(asc(t.execTeams.name)),
    db.select({ memberId: t.members.id, name: t.people.name, title: t.members.title, role: t.memberRoles.role, scopeId: t.memberRoles.scopeId }).from(t.memberRoles)
      .innerJoin(t.members, eq(t.members.id, t.memberRoles.memberId)).innerJoin(t.people, eq(t.people.id, t.members.personId))
      .where(and(eq(t.members.semesterId, sem.id), eq(t.members.active, true), inArray(t.memberRoles.role, ["eboard", "subteam_lead", "exec_lead"]))).orderBy(asc(t.people.name)),
    db.select({ memberId: t.members.id, name: t.people.name }).from(t.adminGrants).innerJoin(t.people, eq(t.people.id, t.adminGrants.personId))
      .leftJoin(t.members, and(eq(t.members.personId, t.people.id), eq(t.members.semesterId, sem.id), eq(t.members.active, true)))
      .where(sem.isDemo ? sql`${t.people.loginEmail} like '%@demo.invalid'` : sql`${t.people.loginEmail} not like '%@demo.invalid'`).orderBy(asc(t.people.name)),
    // E-Board positions are only titles, so one nobody has would disappear. Its notes keep it on the list until someone clears them.
    db.select({ key: N.roleKey, name: N.roleName }).from(N).where(sql`${N.roleKey} like ${`${roleKey(sem, "eboard", "x").slice(0, -1)}%`} and ${N.does} || ${N.ongoing} || ${N.contacts} || ${N.places} || ${N.advice} <> ''`),
  ]);
  const who = (role: string, scopeId: string): Holder[] => held.filter((h) => h.role === role && h.scopeId === scopeId).map((h) => ({ memberId: h.memberId, name: h.name, onRoster: true }));
  const board = new Map<string, Role>();
  for (const h of held.filter((x) => x.role === "eboard")) {
    const key = roleKey(sem, "eboard", h.title ?? ""), r = board.get(key) ?? { key, kind: "eboard" as const, name: h.title?.trim() || "E-Board member", scopeId: "", holders: [] };
    r.holders.push({ memberId: h.memberId, name: h.name, onRoster: true }); board.set(key, r);
  }
  for (const n of kept) if (!board.has(n.key) && n.key !== roleKey(sem, "eboard")) board.set(n.key, { key: n.key, kind: "eboard", name: n.name, scopeId: "", holders: [] });
  return [...[...board.values()].sort((a, b) => a.name.localeCompare(b.name)),
    ...subs.map((s) => ({ key: roleKey(sem, "subteam", s.name), kind: "subteam" as const, name: `${s.name} lead`, scopeId: s.id, holders: who("subteam_lead", s.id) })),
    ...execs.map((s) => ({ key: roleKey(sem, "exec", s.name), kind: "exec" as const, name: `${s.name} exec lead`, scopeId: s.id, holders: who("exec_lead", s.id) })),
    { key: roleKey(sem, "admin"), kind: "admin", name: "Portal admin", scopeId: "", holders: admins.map((a) => ({ memberId: a.memberId, name: a.name, onRoster: !!a.memberId })) }];
}

/** Uses the live roles in the context, which are empty for someone looking back at an old semester. */
const holds = (u: User, r: Role) => r.kind === "admin" ? u.all : r.holders.some((h) => h.memberId === u.memberId) && (r.kind === "eboard" ? u.isEboard : r.kind === "subteam" ? u.leadRoles.includes(r.scopeId) : u.execLeadOf.includes(r.scopeId));

/** Someone with a role sees that role's notes and no others. Admins see them all, like everything else. */
async function visible(c: Ctx) {
  const all = await rolesIn(c.db, c.semester), roles = c.user.all ? all : all.filter((r) => holds(c.user, r));
  if (!roles.length) throw forbidden("Handover notes are for people with a leadership role.");
  return { all, roles };
}

export async function handover(c: Ctx): Promise<Handover> {
  const { all, roles } = await visible(c), slugs = roles.filter((r) => r.kind === "subteam").map((r) => r.key.split(":").at(-1)!);
  const [rows, past] = await Promise.all([
    c.db.select().from(N).where(c.user.all ? undefined : inArray(N.roleKey, roles.map((r) => r.key))),
    // The last three weeks each subteam sent in before this semester. "What was difficult" stays with the people it was written for.
    slugs.length ? c.db.all<PastWeek & { slug: string }>(sql`select slug, semester, week_of weekOf, did, next_actions nextActions, looking_ahead lookingAhead from (
      select s.slug, m.name semester, e.*, row_number() over (partition by s.slug order by e.week_of desc) n from progress_entries e join subteams s on s.id = e.subteam_id join semesters m on m.id = s.semester_id
      where m.is_demo = ${c.semester.isDemo ? 1 : 0} and m.starts_on < ${c.semester.startsOn} and e.submitted_at is not null and s.slug in (select value from json_each(${JSON.stringify(slugs)}))) where n <= 3 order by week_of desc`) : [],
  ]);
  const note = (r: typeof rows[number]): HandoverNote => ({ does: r.does, ongoing: r.ongoing, contacts: r.contacts, places: r.places, advice: r.advice, version: r.version, updatedBy: r.updatedBy, updatedAt: r.updatedAt });
  return {
    roles: roles.map((r) => { const n = rows.find((x) => x.roleKey === r.key), slug = r.key.split(":").at(-1); return { ...r, mine: holds(c.user, r), note: n ? note(n) : null, past: r.kind === "subteam" ? past.filter((p) => p.slug === slug).map(({ slug: _, ...p }) => p) : [] }; }),
    old: c.user.all ? rows.filter((n) => n.roleKey.startsWith("demo:") === c.semester.isDemo && !n.roleKey.includes("eboard:") && !all.some((r) => r.key === n.roleKey)).map((n) => ({ key: n.roleKey, name: n.roleName, note: note(n) })) : [],
  };
}

export async function saveHandover(c: Ctx, key: string, v: Record<HandoverKey, string> & { version: number }) {
  const role = (await visible(c)).roles.find((r) => r.key === key);
  if (!role) throw notFound("That role");
  const [was] = await c.db.select().from(N).where(eq(N.roleKey, key));
  if ((was?.version ?? 0) !== v.version) throw conflict(`${was?.updatedBy ?? "Someone"} saved a newer version. Copy your text, reload, and add it there.`);
  const set = { ...v, roleName: role.name, version: v.version + 1, updatedBy: c.user.name, updatedAt: c.now };
  // The audit log keeps the old text, so nothing is lost if someone clears it.
  await runAll(c.db, [was ? c.db.update(N).set(set).where(and(eq(N.roleKey, key), eq(N.version, v.version))) : c.db.insert(N).values({ roleKey: key, ...set }), audit(c, { action: "handover.save", entityType: "handover", entityId: key, before: was, after: set })]);
  return { version: set.version };
}

/** A renamed subteam starts with a copy. The old name keeps its notes too, since another semester may still use it. */
export const copyNotes = (c: Ctx, from: string, to: string) => rawStmt(c.db, sql`insert into handover_notes (role_key, role_name, does, ongoing, contacts, places, advice, version, updated_by, updated_at)
  select ${roleKey(c.semester, "subteam", to)}, ${`${to} lead`}, does, ongoing, contacts, places, advice, 1, updated_by, updated_at from handover_notes where role_key = ${roleKey(c.semester, "subteam", from)} on conflict do nothing`);

type Moved = { role: "eboard" | "subteam_lead" | "exec_lead"; scopeId: string };
/**
 * Gives roles to someone, and takes them from whoever had them unless both should keep them for a while. All of it happens or none of it does.
 * An admin can pass on their own roles here, because that only ever takes something away from them. They can't give any to themselves.
 */
export async function moveRoles(c: Ctx, v: { from: string | null; to: string; roles: Moved[]; keep: boolean; title: string; admin: boolean }) {
  requireStaff(c); if (v.admin) requireAdmin(c);
  if (v.to === c.user.memberId) throw forbidden("You can't give yourself a role. Ask another admin.");
  if (v.from === v.to) throw bad("Pick two different people.");
  const people = await c.db.select({ m: t.members, name: t.people.name, roles: sql<string>`(select json_group_array(r.role || ':' || r.scope_id) from member_roles r where r.member_id = ${t.members.id})`, also: sql<string>`(select json_group_array(x.subteam_id) from member_subteams x where x.member_id = ${t.members.id})` })
    .from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).where(and(eq(t.members.semesterId, c.semester.id), inArray(t.members.id, [v.to, ...(v.from ? [v.from] : [])])));
  const to = people.find((p) => p.m.id === v.to), from = v.from ? people.find((p) => p.m.id === v.from) : undefined;
  if (!to || (v.from && !from)) throw notFound("That member");
  if (!to.m.active) throw conflict(`${to.name} isn't active on the roster, so they can't sign in. Turn on Active for them first.`);
  const all = await rolesIn(c.db, c.semester), had = from ? JSON.parse(from.roles) as string[] : [], id = (r: Moved) => `${r.role}:${r.scopeId}`;
  const names = v.roles.map((r) => {
    if (from && !had.includes(id(r))) throw conflict(`${from.name} doesn't have that role any more. Reload the page.`);
    if (r.role === "eboard") return v.title || from?.m.title || "E-Board member";
    const known = all.find((x) => x.scopeId === r.scopeId && x.kind === (r.role === "subteam_lead" ? "subteam" : "exec"));
    if (!known) throw bad("That team isn't in this semester.");
    return known.name;
  });
  const board = v.roles.some((r) => r.role === "eboard"), title = v.title || from?.m.title || to.m.title, take = from && !v.keep ? from : null;
  const led = v.roles.filter((r) => r.role === "subteam_lead").map((r) => r.scopeId), on = [to.m.subteamId, ...(JSON.parse(to.also) as string[])], join = led.filter((s) => !on.includes(s));
  // Someone leading a team belongs to it. A first subteam becomes their main one. Otherwise their main subteam and exec team stay, since grades follow them.
  const main = to.m.subteamId ?? join[0] ?? null, exec = to.m.execTeamId ?? v.roles.find((r) => r.role === "exec_lead")?.scopeId ?? null;
  const said = { from: from?.name ?? null, to: to.name, roles: names, bothForNow: !!from && v.keep };
  await runAll(c.db, [
    c.db.update(t.members).set({ subteamId: main, execTeamId: exec, ...(board ? { title } : {}) }).where(eq(t.members.id, to.m.id)),
    ...join.filter((s) => s !== main).map((subteamId) => c.db.insert(t.memberSubteams).values({ memberId: to.m.id, subteamId }).onConflictDoNothing()),
    ...v.roles.map((r) => c.db.insert(t.memberRoles).values({ memberId: to.m.id, ...r }).onConflictDoNothing()),
    ...(take ? v.roles.map((r) => c.db.delete(t.memberRoles).where(and(eq(t.memberRoles.memberId, take.m.id), eq(t.memberRoles.role, r.role), eq(t.memberRoles.scopeId, r.scopeId)))) : []),
    take && board && c.db.update(t.members).set({ title: null }).where(eq(t.members.id, take.m.id)),
    // They're still a member, with their own records and work.
    take && rawStmt(c.db, sql`insert into member_roles (member_id, role, scope_id) select ${take.m.id}, 'member', '' where not exists (select 1 from member_roles where member_id = ${take.m.id})`),
    v.admin && c.db.insert(t.adminGrants).values({ personId: to.m.personId, grantedBy: c.user.realPersonId, at: c.now }).onConflictDoNothing(),
    v.admin && audit(c, { action: "admin.grant", entityType: "person", entityId: to.m.personId, after: { name: to.name } }),
    notify(c.db, c.now, { memberId: to.m.id, kind: "role", title: `You're now ${new Intl.ListFormat("en-US").format([...names, ...(v.admin ? ["portal admin"] : [])])}. Read the handover notes.`, link: "/lead/handover", dedupe: `role:${newId(c.now)}` }),
    audit(c, { action: "member.handover", entityType: "member", entityId: to.m.id, subject: to.m.id, after: said }),
    from && audit(c, { action: "member.handover", entityType: "member", entityId: from.m.id, subject: from.m.id, after: said }),
  ]);
}

/** Two weeks before the semester ends, asks everyone whose notes haven't been touched for a month. */
export async function remindHandover(db: Db, sem: Semester, now: number) {
  const roles = await rolesIn(db, sem), fresh = new Set((await db.select({ k: N.roleKey }).from(N).where(sql`${N.updatedAt} > ${now - 30 * DAY}`)).map((x) => x.k));
  const who = [...new Set(roles.filter((r) => !fresh.has(r.key)).flatMap((r) => r.holders.flatMap((h) => (h.memberId ? [h.memberId] : []))))];
  if (who.length) await runAll(db, [notifyFrom(db, now, sql`select value, 'handover', 'The semester ends soon. Update the handover notes for your role.', '/lead/handover', ${`handover:${sem.id}`} from json_each(${JSON.stringify(who)})`)]);
}
