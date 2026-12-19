import { and, eq } from "drizzle-orm";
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
  realPersonId: string; realName: string;
  personId: string; name: string; netid: string;
  memberId: string | null; subteamId: string | null; execTeamId: string | null; title: string | null;
  isAdmin: boolean; isEboard: boolean; isAdvisor: boolean;
  leadOf: string[]; execLeadOf: string[];
  demo: boolean; canDemo: boolean;
}
export interface Ctx { env: Env; db: Db; now: number; user: User; semester: Semester; flags: Record<Flag, boolean>; readOnly: boolean }

export const isStaff = (u: User) => u.isEboard || u.isAdmin;
export const seesAll = (u: User) => isStaff(u) || u.isAdvisor;
export const isLead = (u: User) => u.leadOf.length > 0;

type SessionRow = typeof t.sessions.$inferSelect;

async function identities(db: Db, personId: string) {
  return db.select({ m: t.members, role: t.memberRoles.role, scopeId: t.memberRoles.scopeId })
    .from(t.members).leftJoin(t.memberRoles, eq(t.memberRoles.memberId, t.members.id)).where(eq(t.members.personId, personId));
}
type Rows = Awaited<ReturnType<typeof identities>>;
const pick = (rows: Rows, semesterId: string) => {
  const r = rows.filter((x) => x.m.semesterId === semesterId);
  const has = (role: Role) => r.some((x) => x.role === role);
  const scopes = (role: Role) => r.filter((x) => x.role === role && x.scopeId).map((x) => x.scopeId!);
  return { member: r[0]?.m ?? null, eboard: has("eboard"), advisor: has("advisor"), leadOf: scopes("subteam_lead"), execLeadOf: scopes("exec_lead") };
};

/** Turns a session into a user with a semester and a scope. Null means "not on the roster". */
export async function loadContext(env: Env, s: SessionRow, now: number): Promise<Ctx | null> {
  const db = openDb(env.DB);
  const [people, grants, sems, rows] = await db.batch([
    db.select().from(t.people).where(eq(t.people.id, s.personId)),
    db.select().from(t.adminGrants).where(eq(t.adminGrants.personId, s.personId)),
    db.select().from(t.semesters),
    db.select({ m: t.members, role: t.memberRoles.role, scopeId: t.memberRoles.scopeId }).from(t.members)
      .leftJoin(t.memberRoles, eq(t.memberRoles.memberId, t.members.id)).where(eq(t.members.personId, s.personId)),
  ]);
  const person = people[0];
  if (!person) return null;
  const admin = grants.length > 0;
  const active = sems.find((x) => x.status === "active");
  const now_ = active ? pick(rows, active.id) : null;
  const onRoster = !!now_?.member?.active;
  if (!admin && !onRoster) return null;
  const staff = admin || (onRoster && now_!.eboard);
  const broad = staff || (onRoster && now_!.advisor);

  const base = { sessionId: s.id, realPersonId: person.id, realName: person.name, canDemo: staff || env.DEV_LOGIN === "1" };

  if (s.demoMemberId && base.canDemo) {
    const demoSem = sems.find((x) => x.isDemo);
    const [dm] = demoSem ? await db.select({ m: t.members, p: t.people }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId))
      .where(and(eq(t.members.id, s.demoMemberId), eq(t.members.semesterId, demoSem.id))) : [];
    if (demoSem && dm) {
      const i = pick(await identities(db, dm.p.id), demoSem.id);
      return finish(env, db, demoClock(now), demoSem, {
        ...base, personId: dm.p.id, name: dm.p.name, netid: dm.p.netid, memberId: dm.m.id, subteamId: dm.m.subteamId, execTeamId: dm.m.execTeamId, title: dm.m.title,
        isAdmin: false, isEboard: i.eboard, isAdvisor: i.advisor, leadOf: i.leadOf, execLeadOf: i.execLeadOf, demo: true,
      });
    }
  }

  const real = sems.filter((x) => !x.isDemo);
  const wanted = real.find((x) => x.id === s.viewSemesterId && (broad || rows.some((r) => r.m.semesterId === x.id)));
  const sem = wanted ?? active ?? real.sort((a, b) => b.startsOn.localeCompare(a.startsOn))[0] ?? sems[0];
  if (!sem) return null;
  const i = pick(rows, sem.id);
  const current = sem.id === active?.id;
  return finish(env, db, now, sem, {
    ...base, personId: person.id, name: person.name, netid: person.netid,
    memberId: i.member?.id ?? null, subteamId: i.member?.subteamId ?? null, execTeamId: i.member?.execTeamId ?? null, title: i.member?.title ?? null,
    isAdmin: admin, isEboard: staff, isAdvisor: broad && !staff,
    // A former lead looking back at an old semester sees only their own records.
    leadOf: current || staff ? i.leadOf : [], execLeadOf: current || staff ? i.execLeadOf : [], demo: false,
  });
}

async function finish(env: Env, db: Db, now: number, semester: Semester, user: User): Promise<Ctx> {
  const rows = await db.select().from(t.featureFlags).where(eq(t.featureFlags.semesterId, semester.id));
  return { env, db, now, user, semester, readOnly: semester.status === "archived" && !semester.isDemo, flags: { ...FLAG_DEFAULTS, ...Object.fromEntries(rows.map((r) => [r.key, r.enabled])) } };
}

/** A context for scheduled jobs, which act for the system rather than a person. */
export const todayEt = (c: { now: number }) => etDate(c.now);

/* ---------- Guards ---------- */

export function requireStaff(c: Ctx) { if (!isStaff(c.user)) throw forbidden("Only E-Board can do this."); }
export function requireSeesAll(c: Ctx) { if (!seesAll(c.user)) throw forbidden("Only E-Board and advisors can see this."); }
export function requireAdmin(c: Ctx) { if (!c.user.isAdmin) throw forbidden("Only a portal admin can do this."); }
export function requireMember(c: Ctx): string { if (!c.user.memberId) throw forbidden("You aren't on this semester's roster."); return c.user.memberId; }
export function requireFlag(c: Ctx, f: Flag) { if (!c.flags[f]) throw notFound("This page"); }

type MemberRef = { id: string; subteamId: string | null };
export const canReadMember = (u: User, m: MemberRef) => seesAll(u) || m.id === u.memberId || (!!m.subteamId && u.leadOf.includes(m.subteamId));
/** Scores, sign-offs, notes. Never on yourself, whatever your role. */
export const canManageMember = (u: User, m: MemberRef) => m.id !== u.memberId && (isStaff(u) || (!!m.subteamId && u.leadOf.includes(m.subteamId)));
export const canRunSubteam = (u: User, subteamId: string | null) => isStaff(u) || (!!subteamId && u.leadOf.includes(subteamId));

export async function getMember(c: Ctx, id: string, need: "read" | "manage" = "read") {
  const [m] = await c.db.select().from(t.members).where(and(eq(t.members.id, id), eq(t.members.semesterId, c.semester.id)));
  if (!m || !canReadMember(c.user, m)) throw notFound("That member");
  if (need === "manage" && !canManageMember(c.user, m)) throw forbidden(m.id === c.user.memberId ? "You can't act on your own record. Ask a co-lead or E-Board." : "You can't change this member's record.");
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
