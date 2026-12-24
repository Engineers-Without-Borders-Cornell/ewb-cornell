import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type { Flag, Role } from "../../shared/enums.ts";
import { FLAG_DEFAULTS } from "../../shared/enums.ts";
import { demoClock, etDate } from "../../shared/time.ts";
import { type Db, openDb } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Env } from "../env.ts";
import { forbidden, notFound } from "../lib/http.ts";
import { newId } from "../lib/crypto.ts";

export type Semester = typeof t.semesters.$inferSelect;
export interface User {
  sessionId: string;
  /** The signed-in human. In demo mode this stays the real person, and it is what the audit log records. */
  realPersonId: string; realName: string; realNetid: string;
  personId: string; name: string; netid: string;
  memberId: string | null; subteamId: string | null; execTeamId: string | null; title: string | null;
  /** Every subteam this person is on. The first is their main one. */
  subteamIds: string[];
  isAdmin: boolean; isEboard: boolean; isAdvisor: boolean; isNew: boolean;
  /** Sees every subteam. Only portal admins, and the admin persona in the demo, which still can't change the real portal. */
  all: boolean;
  /** Teams this person runs: ones they lead, plus, for E-Board, ones they're on. */
  leadOf: string[]; execLeadOf: string[];
  /** Subteams they hold the lead role for, without the E-Board ones. */
  leadRoles: string[];
  /** Everyone's additional subteams this semester, by member. */
  extraTeams: Map<string, string[]>;
  demo: boolean; canDemo: boolean;
}
export interface Ctx { env: Env; db: Db; now: number; user: User; semester: Semester; flags: Record<Flag, boolean>; readOnly: boolean }

/** Runs the whole portal and sees every subteam. E-Board doesn't: they run the chapter's shared meetings and their own teams. */
export const isStaff = (u: User) => u.all;
export const seesAll = isStaff;
export const isBoard = (u: User) => u.all || u.isEboard;
export const isLead = (u: User) => u.leadOf.length > 0;
/** Subteams whose members' records this person may read. Advisors read the ones they're on. */
export const readOf = (u: User) => (u.isAdvisor ? [...new Set([...u.leadOf, ...u.subteamIds])] : u.leadOf);
export const oversees = (u: User) => u.all || readOf(u).length > 0;
/** Exec teams a subteam lead or exec lead may give tasks to: the ones they're on. E-Board may on all of them (see tasks.ts). */
export const execAssign = (u: User) => (u.leadRoles.length && u.execTeamId ? [...new Set([...u.execLeadOf, u.execTeamId])] : u.execLeadOf);
export const runsOnboarding = (u: User) => isBoard(u) || isLead(u);
export const canOnboard = (u: User) => u.isNew || u.isAdvisor || runsOnboarding(u);

type SessionRow = typeof t.sessions.$inferSelect;
type Rows = { m: typeof t.members.$inferSelect; role: Role | null; scopeId: string | null }[];
const pick = (rows: Rows, semesterId: string) => {
  const r = rows.filter((x) => x.m.semesterId === semesterId);
  const has = (role: Role) => r.some((x) => x.role === role);
  const scopes = (role: Role) => r.filter((x) => x.role === role && x.scopeId).map((x) => x.scopeId!);
  return { member: r[0]?.m ?? null, eboard: has("eboard"), advisor: has("advisor"), leadOf: scopes("subteam_lead"), execLeadOf: scopes("exec_lead") };
};

/**
 * Turns a session into a user with a semester and a scope. Null means "not signed in" or "not on the roster".
 * This runs on every request, so it is one round trip to the database. A session that expired or was signed out matches no row.
 */
export async function loadContext(env: Env, key: { tokenHash: string } | { fresh: SessionRow }, now: number): Promise<{ ctx: Ctx; session: SessionRow } | null> {
  const db = openDb(env.DB), S = t.sessions, live = "tokenHash" in key ? and(eq(S.tokenHash, key.tokenHash), isNull(S.revokedAt), gt(S.expiresAt, now))! : sql`0`;
  const me = "fresh" in key ? sql`${key.fresh.personId}` : sql`(select ${S.personId} from ${S} where ${live})`;
  const persona = "fresh" in key ? sql`${key.fresh.demoMemberId}` : sql`(select ${S.demoMemberId} from ${S} where ${live})`;
  const [found, people, grants, sems, rows, demoRows, flagRows, extraRows] = await db.batch([
    db.select().from(S).where(live),
    db.select().from(t.people).where(eq(t.people.id, me)),
    db.select().from(t.adminGrants).where(eq(t.adminGrants.personId, me)),
    db.select().from(t.semesters),
    db.select({ m: t.members, role: t.memberRoles.role, scopeId: t.memberRoles.scopeId }).from(t.members)
      .leftJoin(t.memberRoles, eq(t.memberRoles.memberId, t.members.id)).where(eq(t.members.personId, me)),
    db.select({ m: t.members, p: t.people, role: t.memberRoles.role, scopeId: t.memberRoles.scopeId, all: sql<number>`exists (select 1 from admin_grants a where a.person_id = ${t.people.id})` }).from(t.members)
      .innerJoin(t.people, eq(t.people.id, t.members.personId)).leftJoin(t.memberRoles, eq(t.memberRoles.memberId, t.members.id)).where(eq(t.members.id, persona)),
    db.select().from(t.featureFlags),
    db.select({ m: t.memberSubteams.memberId, s: t.memberSubteams.subteamId, sem: t.subteams.semesterId }).from(t.memberSubteams).innerJoin(t.subteams, eq(t.subteams.id, t.memberSubteams.subteamId)),
  ]);
  const s = "fresh" in key ? key.fresh : found[0], person = people[0];
  if (!s || !person) return null;
  const finish = (clock: number, sem: Semester, who: Teamless) => ({ session: s, ctx: assemble(env, db, clock, sem, who, flagRows.filter((r) => r.semesterId === sem.id), extraRows.filter((r) => r.sem === sem.id)) });
  const admin = grants.length > 0;
  const active = sems.find((x) => x.status === "active");
  const now_ = active ? pick(rows, active.id) : null;
  const onRoster = !!now_?.member?.active;
  if (!admin && !onRoster) return null;

  const base = { sessionId: s.id, realPersonId: person.id, realName: person.name, realNetid: person.netid, canDemo: admin || (onRoster && now_!.eboard) || env.DEV_LOGIN === "1" };

  if (s.demoMemberId && base.canDemo) {
    const demoSem = sems.find((x) => x.isDemo);
    const dm = demoRows.find((r) => r.m.semesterId === demoSem?.id);
    if (demoSem && dm) {
      const i = pick(demoRows, demoSem.id);
      return finish(demoClock(now), demoSem, {
        ...base, personId: dm.p.id, name: dm.p.name, netid: dm.p.netid, memberId: dm.m.id, subteamId: dm.m.subteamId, execTeamId: dm.m.execTeamId, title: dm.m.title,
        isAdmin: false, all: !!dm.all, isEboard: i.eboard, isAdvisor: i.advisor, isNew: dm.m.isNew, leadRoles: i.leadOf, execLeadOf: i.execLeadOf, demo: true,
      });
    }
  }

  const real = sems.filter((x) => !x.isDemo);
  const wanted = real.find((x) => x.id === s.viewSemesterId && (admin || rows.some((r) => r.m.semesterId === x.id)));
  const sem = wanted ?? active ?? real.sort((a, b) => b.startsOn.localeCompare(a.startsOn))[0] ?? sems[0];
  if (!sem) return null;
  const i = pick(rows, sem.id);
  const current = sem.id === active?.id;
  return finish(now, sem, {
    ...base, personId: person.id, name: person.name, netid: person.netid,
    memberId: i.member?.id ?? null, subteamId: i.member?.subteamId ?? null, execTeamId: i.member?.execTeamId ?? null, title: i.member?.title ?? null,
    isAdmin: admin, all: admin, isEboard: current && i.eboard, isAdvisor: current && i.advisor, isNew: !!i.member?.isNew,
    // A former lead looking back at an old semester sees only their own records.
    leadRoles: current ? i.leadOf : [], execLeadOf: current ? i.execLeadOf : [], demo: false,
  });
}

type Teamless = Omit<User, "leadOf" | "subteamIds" | "extraTeams">;
function assemble(env: Env, db: Db, now: number, semester: Semester, who: Teamless, rows: { key: string; enabled: boolean }[], extra: { m: string; s: string }[]): Ctx {
  const extraTeams = new Map<string, string[]>();
  for (const x of extra) extraTeams.set(x.m, [...(extraTeams.get(x.m) ?? []), x.s]);
  const subteamIds = who.memberId ? teams({ id: who.memberId, subteamId: who.subteamId }, extraTeams) : [];
  const user: User = { ...who, extraTeams, subteamIds, leadOf: [...new Set([...who.leadRoles, ...(who.isEboard ? subteamIds : [])])],
    execLeadOf: [...new Set([...who.execLeadOf, ...(who.isEboard && who.execTeamId ? [who.execTeamId] : [])])] };
  return { env, db, now, user, semester, readOnly: semester.status === "archived" && !semester.isDemo, flags: { ...FLAG_DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, r.enabled])) } };
}

/** A context for scheduled jobs, which act for the system rather than a person. */
export const todayEt = (c: { now: number }) => etDate(c.now);

/* ---------- Guards ---------- */

export function requireStaff(c: Ctx) { if (!isStaff(c.user)) throw forbidden("Only a portal admin can do this."); }
export function requireSeesAll(c: Ctx) { if (!seesAll(c.user)) throw forbidden("Only a portal admin can see this."); }
export function requireBoard(c: Ctx) { if (!isBoard(c.user)) throw forbidden("Only E-Board can do this."); }
export function requireOnboarding(c: Ctx) { if (!canOnboard(c.user)) throw forbidden("Onboarding is for nEWBs and the people who run it."); }
export function requireAdmin(c: Ctx) { if (!c.user.isAdmin) throw forbidden("Only a portal admin can do this."); }
export function requireMember(c: Ctx): string { if (!c.user.memberId) throw forbidden("You aren't on this semester's roster."); return c.user.memberId; }
export function requireFlag(c: Ctx, f: Flag) { if (!c.flags[f]) throw notFound("This page"); }

export type MemberRef = { id: string; subteamId: string | null };
const teams = (m: MemberRef, extra: Map<string, string[]>) => [...new Set([...(m.subteamId ? [m.subteamId] : []), ...(extra.get(m.id) ?? [])])];
/** Every subteam a member is on. */
export const teamsOf = (u: User, m: MemberRef) => teams(m, u.extraTeams);
export const canReadMember = (u: User, m: MemberRef) => seesAll(u) || m.id === u.memberId || teamsOf(u, m).some((s) => readOf(u).includes(s));
/** Scores, sign-offs, notes. Never on yourself, whatever your role. */
export const canManageMember = (u: User, m: MemberRef) => m.id !== u.memberId && (isStaff(u) || teamsOf(u, m).some((s) => u.leadOf.includes(s)));
export const canRunSubteam = (u: User, subteamId: string | null) => isStaff(u) || (!!subteamId && u.leadOf.includes(subteamId));

export async function getMember(c: Ctx, id: string, need: "read" | "manage" = "read") {
  const [m] = await c.db.select().from(t.members).where(and(eq(t.members.id, id), eq(t.members.semesterId, c.semester.id)));
  if (!m || !canReadMember(c.user, m)) throw notFound("That member");
  if (need === "manage" && !canManageMember(c.user, m)) throw forbidden(m.id === c.user.memberId ? "You can't act on your own record. Ask a co-lead or an admin." : "You can't change this member's record.");
  return m;
}

/* ---------- Audit ---------- */

export interface AuditEntry { action: string; entityType: string; entityId: string; subject?: string | null; before?: unknown; after?: unknown; note?: string | null }
/** Returns a statement, so the entry commits in the same transaction as the change it describes. */
export const audit = (c: Pick<Ctx, "db" | "now" | "user" | "semester">, e: AuditEntry) => c.db.insert(t.auditLog).values({
  id: newId(c.now), semesterId: c.semester.id, actorPersonId: c.user.realPersonId,
  actorName: c.user.demo ? `${c.user.realName} (demo as ${c.user.name})` : c.user.realName,
  action: e.action, entityType: e.entityType, entityId: e.entityId, subjectMemberId: e.subject ?? null, before: e.before ?? null, after: e.after ?? null, note: e.note ?? null, at: c.now,
});
