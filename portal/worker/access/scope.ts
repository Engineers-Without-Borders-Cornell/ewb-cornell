import { and, eq, inArray, or, sql, type SQL } from "drizzle-orm";
import type { MeetingKind } from "../../shared/enums.ts";
import * as t from "../db/schema.ts";
import { type Ctx, readOf, seesAll } from "./context.ts";

/** Members on any of these subteams, whether it's their main one or an additional one. */
export const onSubteams = (ids: string[]): SQL => ids.length ? or(inArray(t.members.subteamId, ids), sql`exists (select 1 from member_subteams x where x.member_id = ${t.members.id} and x.subteam_id in (select value from json_each(${JSON.stringify(ids)})))`)! : sql`0`;

/** The one place that says which members' records a user may read. Every list query goes through it. */
export function scopeForUser(c: Ctx): SQL {
  const sem = eq(t.members.semesterId, c.semester.id);
  if (seesAll(c.user)) return sem;
  const mine = c.user.memberId ? eq(t.members.id, c.user.memberId) : sql`0`;
  return and(sem, or(mine, onSubteams(readOf(c.user))))!;
}

/** Roster members this user leads or oversees. Excludes plain members, who manage nobody. */
export function managedBy(c: Ctx): SQL {
  const sem = and(eq(t.members.semesterId, c.semester.id), eq(t.members.active, true))!;
  if (seesAll(c.user)) return sem;
  return and(sem, onSubteams(readOf(c.user)))!;
}

const hasRole = (role: string) => sql`exists (select 1 from ${t.memberRoles} r where r.member_id = ${t.members.id} and r.role = ${role})`;
export const notAdvisor = sql`not ${hasRole("advisor")}`;

/**
 * Who a meeting is for: active, joined by that day, in its audience. Advisors are never expected.
 * Someone on two subteams can attend both, but only their main one is `required`, so a second subteam can't use up their absences.
 */
export function audience(m: { semesterId: string; kind: MeetingKind; subteamId: string | null; execTeamId: string | null }, day: string, required = false): SQL {
  const base = and(eq(t.members.semesterId, m.semesterId), eq(t.members.active, true), sql`${t.members.joinedOn} <= ${day}`, notAdvisor)!;
  if (m.kind === "subteam") return and(base, required ? eq(t.members.subteamId, m.subteamId!) : onSubteams([m.subteamId!]))!;
  if (m.kind === "exec") return and(base, eq(t.members.execTeamId, m.execTeamId!))!;
  if (m.kind === "lead") return and(base, hasRole("subteam_lead"))!;
  return base;
}
