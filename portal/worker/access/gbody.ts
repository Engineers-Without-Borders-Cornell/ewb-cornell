import { and, asc, desc, eq, gte, isNotNull, lte } from "drizzle-orm";
import { addDays, etDate, weekOf } from "../../shared/time.ts";
import * as t from "../db/schema.ts";
import { type Ctx, requireBoard } from "./context.ts";

const DAY = 86_400_000;
/**
 * What E-Board needs to start a G-Body deck. Subteams' updates come from the latest tracker entry each has sent, and only the parts written to be shared:
 * what they did and what's next. All of E-Board gets every subteam's here, an agreed exception to seeing only the subteams they're on, because these go in front of the whole chapter.
 * Drafts, and what a team found difficult, never leave that subteam's tracker.
 */
export async function gbodyStart(c: Ctx) {
  requireBoard(c);
  const E = t.progressEntries, sem = c.semester.id, since = addDays(weekOf(etDate(c.now)), -21);
  const [meetings, subteams, entries, exec, canvas, surveys] = await c.db.batch([
    c.db.select({ id: t.meetings.id, title: t.meetings.title, startsAt: t.meetings.startsAt }).from(t.meetings).where(and(eq(t.meetings.semesterId, sem), eq(t.meetings.kind, "gbody"), eq(t.meetings.cancelled, false), gte(t.meetings.endsAt, c.now - 7 * DAY))).orderBy(asc(t.meetings.startsAt)).limit(30),
    c.db.select({ id: t.subteams.id, name: t.subteams.name }).from(t.subteams).where(and(eq(t.subteams.semesterId, sem), eq(t.subteams.active, true))).orderBy(t.subteams.sort, t.subteams.name),
    c.db.select({ subteamId: E.subteamId, weekOf: E.weekOf, did: E.did, nextActions: E.nextActions }).from(E).innerJoin(t.subteams, eq(t.subteams.id, E.subteamId)).where(and(eq(t.subteams.semesterId, sem), isNotNull(E.submittedAt), gte(E.weekOf, since))).orderBy(desc(E.weekOf)),
    c.db.select({ id: t.execTeams.id, name: t.execTeams.name }).from(t.execTeams).where(eq(t.execTeams.semesterId, sem)).orderBy(t.execTeams.name),
    c.db.select({ title: t.canvasAssignments.name, dueAt: t.canvasAssignments.dueAt }).from(t.canvasAssignments).where(and(eq(t.canvasAssignments.semesterId, sem), gte(t.canvasAssignments.dueAt, c.now), lte(t.canvasAssignments.dueAt, c.now + 28 * DAY))),
    c.db.select({ title: t.surveys.title, dueAt: t.surveys.dueAt }).from(t.surveys).where(and(eq(t.surveys.semesterId, sem), gte(t.surveys.dueAt, c.now), lte(t.surveys.dueAt, c.now + 28 * DAY))),
  ]);
  const latest = new Map<string, Omit<(typeof entries)[number], "subteamId">>();
  for (const { subteamId, ...e } of entries) if (!latest.has(subteamId)) latest.set(subteamId, e);
  return { meetings, subteams: subteams.map((s) => ({ ...s, update: latest.get(s.id) ?? null })), exec, due: [...(c.flags.canvas ? canvas : []), ...surveys].sort((a, b) => a.dueAt! - b.dueAt!) };
}
