import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { MeetingKind } from "../../shared/enums.ts";
import * as t from "../db/schema.ts";
import { type Ctx, seesAll } from "./context.ts";

/** The one place that says which members' records a user may read. Every list query goes through it. */
export function scopeForUser(c: Ctx): SQL {
  const sem = eq(t.members.semesterId, c.semester.id);
  if (seesAll(c.user)) return sem;
  const mine = c.user.memberId ? eq(t.members.id, c.user.memberId) : sql`0`;
  return and(sem, c.user.leadOf.length ? or(mine, inArray(t.members.subteamId, c.user.leadOf)) : mine)!;
}

/** Roster members this user leads or oversees. Excludes plain members, who manage nobody. */
export function managedBy(c: Ctx): SQL {
  const sem = and(eq(t.members.semesterId, c.semester.id), eq(t.members.active, true))!;
  if (seesAll(c.user)) return sem;
  return and(sem, c.user.leadOf.length ? inArray(t.members.subteamId, c.user.leadOf) : sql`0`)!;
}

const hasRole = (role: string) => sql`exists (select 1 from ${t.memberRoles} r where r.member_id = ${t.members.id} and r.role = ${role})`;
export const notAdvisor = sql`not ${hasRole("advisor")}`;

/** Who a meeting expects: active, joined by that day, in its audience. Advisors are never expected. */
export function audience(m: { semesterId: string; kind: MeetingKind; subteamId: string | null; execTeamId: string | null }, day: string): SQL {
  const base = and(eq(t.members.semesterId, m.semesterId), eq(t.members.active, true), sql`${t.members.joinedOn} <= ${day}`, notAdvisor)!;
  if (m.kind === "subteam") return and(base, eq(t.members.subteamId, m.subteamId!))!;
  if (m.kind === "exec") return and(base, eq(t.members.execTeamId, m.execTeamId!))!;
  if (m.kind === "lead") return and(base, hasRole("subteam_lead"))!;
  return base;
}
