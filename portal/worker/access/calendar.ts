import { and, asc, eq, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { progressDue } from "../../shared/progress.ts";
import { addDays, etDate, etToMs, MIN, weekOf } from "../../shared/time.ts";
import { openDb } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Env } from "../env.ts";
import { newId, randomToken, sign, unsign } from "../lib/crypto.ts";
import { forbidden } from "../lib/http.ts";
import { type CalEvent, calendarFile } from "../lib/ics.ts";
import { audit, type Ctx, loadContext } from "./context.ts";
import { updateDue } from "./onboarding.ts";
import { tasksFor } from "./tasks.ts";
import { listDeliverables } from "./work.ts";

const L = t.calendarLinks, M = t.meetings;

/* ---------- The private link ---------- */

/**
 * Calendar apps can't sign in, so the link itself is the key. It's a random value signed by us, and the database holds only the random part, so a backup can't be used to open anyone's calendar.
 * It belongs to the person, so it keeps working from semester to semester.
 */
const fileFor = async (env: Env, key: string) => `${await sign(env.SESSION_KEY, `cal_${key}`)}.ics`;

export async function myCalendar(c: Ctx): Promise<{ file: string | null }> {
  // The people in demo mode are invented, so there's nothing to subscribe to.
  if (c.user.demo) return { file: null };
  await c.db.insert(L).values({ personId: c.user.realPersonId, key: randomToken(24), createdAt: c.now }).onConflictDoNothing({ target: L.personId });
  const [row] = await c.db.select().from(L).where(eq(L.personId, c.user.realPersonId));
  return { file: await fileFor(c.env, row!.key) };
}
/** The old link stops working at once. */
export async function resetCalendar(c: Ctx) {
  if (c.user.demo) throw forbidden("There's no calendar link in demo mode.");
  const row = { key: randomToken(24), createdAt: c.now };
  await c.db.batch([c.db.insert(L).values({ personId: c.user.realPersonId, ...row }).onConflictDoUpdate({ target: L.personId, set: row }), audit(c, { action: "calendar.reset", entityType: "person", entityId: c.user.realPersonId, subject: c.user.memberId })]);
  return { file: await fileFor(c.env, row.key) };
}
/** Null for a link we never made or one that was reset. Someone who has left the roster gets an empty calendar, so their app clears what it had. */
export async function calendarFeed(env: Env, file: string, origin: string, now: number): Promise<string | null> {
  const key = await unsign(env.SESSION_KEY, file.replace(/\.ics$/, ""));
  if (!key?.startsWith("cal_")) return null;
  const [row] = await openDb(env.DB).select().from(L).where(eq(L.key, key.slice(4)));
  if (!row) return null;
  const found = await loadContext(env, { fresh: { id: newId(now), tokenHash: "", personId: row.personId, createdAt: now, refreshedAt: now, expiresAt: now, revokedAt: null, viewSemesterId: null, demoMemberId: null } }, now);
  return calendarFile("EWB Cornell", found?.ctx.semester.status === "active" ? await eventsFor(found.ctx, origin) : [], now);
}

/* ---------- What's on it ---------- */

/** Weeks as Mondays, from this one to the one holding `last`. Never more than half a year. */
function weeks(from: string, last: string): string[] {
  const out: string[] = [];
  for (let w = weekOf(from); w <= last && out.length < 26; w = addDays(w, 7)) out.push(w);
  return out;
}

/** One person's meetings and what they still have to do. It never says anything about grades, absences or excuses, because anyone holding the link can read it. */
async function eventsFor(c: Ctx, origin: string): Promise<CalEvent[]> {
  const u = c.user, me = u.isAdvisor ? null : u.memberId, today = etDate(c.now), from = today > c.semester.startsOn ? today : c.semester.startsOn;
  const [meetings, birthdays, work, tasks, mine] = await Promise.all([
    c.flags.attendance ? c.db.select({ m: M, subteam: t.subteams.name, exec: t.execTeams.name }).from(M).leftJoin(t.subteams, eq(t.subteams.id, M.subteamId)).leftJoin(t.execTeams, eq(t.execTeams.id, M.execTeamId))
      // Only what they're invited to. An admin can open every subteam's meetings, but doesn't go to them all.
      .where(and(eq(M.semesterId, c.semester.id), or(eq(M.kind, "gbody"), u.leadRoles.length || u.isEboard ? eq(M.kind, "lead") : undefined, u.subteamIds.length ? and(eq(M.kind, "subteam"), inArray(M.subteamId, u.subteamIds)) : undefined, u.execTeamId ? and(eq(M.kind, "exec"), eq(M.execTeamId, u.execTeamId)) : undefined))).orderBy(asc(M.startsAt)) : [],
    c.db.select({ id: t.people.id, name: t.people.name, birthday: t.profiles.birthday }).from(t.profiles).innerJoin(t.people, eq(t.people.id, t.profiles.personId)).innerJoin(t.members, and(eq(t.members.personId, t.people.id), eq(t.members.semesterId, c.semester.id), eq(t.members.active, true))).where(ne(t.profiles.birthday, "")).orderBy(t.people.name),
    me && c.flags.deliverables ? listDeliverables(c) : [],
    me && c.flags.development ? tasksFor(c, me, c.now) : [],
    me ? c.db.batch([
      c.db.select({ id: t.reflections.id, title: t.reflections.title, dueAt: t.reflections.dueAt }).from(t.reflections).where(and(eq(t.reflections.semesterId, c.semester.id), sql`not exists (select 1 from reflection_responses r where r.reflection_id = ${t.reflections.id} and r.member_id = ${me})`)),
      c.db.select({ id: t.surveys.id, title: t.surveys.title, dueAt: t.surveys.dueAt }).from(t.surveys).where(and(eq(t.surveys.semesterId, c.semester.id), sql`not exists (select 1 from survey_statuses s where s.survey_id = ${t.surveys.id} and s.member_id = ${me})`)),
      // Volunteers aren't on Canvas.
      c.db.select({ id: t.canvasAssignments.id, title: t.canvasAssignments.name, dueAt: t.canvasAssignments.dueAt }).from(t.canvasAssignments).where(and(eq(t.canvasAssignments.semesterId, c.semester.id), isNotNull(t.canvasAssignments.dueAt), sql`exists (select 1 from members m where m.id = ${me} and m.course <> 'none')`, sql`not exists (select 1 from canvas_statuses s where s.assignment_id = ${t.canvasAssignments.id} and s.member_id = ${me} and (s.self_reported_at is not null or s.confirmed_at is not null))`)),
      c.db.select({ id: t.checklistItems.id, title: t.checklistItems.title, dueAt: t.checklistItems.dueAt }).from(t.checklistItems).where(and(inArray(t.checklistItems.subteamId, u.subteamIds), eq(t.checklistItems.active, true), isNotNull(t.checklistItems.dueAt), sql`not exists (select 1 from checklist_progress p where p.item_id = ${t.checklistItems.id} and p.member_id = ${me} and p.status in ('submitted','complete'))`)),
      c.db.select({ id: t.onboardingPhases.id, title: t.onboardingPhases.title, dueAt: t.onboardingPhases.dueAt, groupId: t.onboardingGroups.id, group: t.onboardingGroups.name, presentsAt: t.onboardingGroups.presentationAt }).from(t.onboardingGroupMembers).innerJoin(t.onboardingGroups, eq(t.onboardingGroups.id, t.onboardingGroupMembers.groupId))
        .innerJoin(t.onboardingProjects, and(eq(t.onboardingProjects.id, t.onboardingGroupMembers.projectId), eq(t.onboardingProjects.published, true), eq(t.onboardingProjects.semesterId, c.semester.id))).innerJoin(t.onboardingPhases, eq(t.onboardingPhases.projectId, t.onboardingProjects.id)).where(eq(t.onboardingGroupMembers.memberId, me)),
      c.db.select({ groupId: t.groupUpdates.groupId, week: t.groupUpdates.weekOf }).from(t.groupUpdates).where(and(isNotNull(t.groupUpdates.submittedAt), sql`${t.groupUpdates.groupId} in (select group_id from onboarding_group_members where member_id = ${me})`)),
      c.db.select({ id: t.subteams.id, name: t.subteams.name }).from(t.subteams).where(and(inArray(t.subteams.id, u.leadRoles), eq(t.subteams.active, true))),
      c.db.select({ id: t.progressEntries.subteamId, week: t.progressEntries.weekOf }).from(t.progressEntries).where(and(inArray(t.progressEntries.subteamId, u.leadRoles), isNotNull(t.progressEntries.submittedAt))),
      c.db.select({ id: t.tickets.id, number: t.tickets.number, title: t.tickets.title, day: t.tickets.dueDate, key: t.ticketTeams.key }).from(t.tickets).innerJoin(t.ticketTeams, and(eq(t.ticketTeams.subteamId, t.tickets.subteamId), eq(t.ticketTeams.enabled, true))).where(and(eq(t.tickets.assigneeMemberId, me), isNotNull(t.tickets.dueDate), isNull(t.tickets.completedAt), isNull(t.tickets.canceledAt), isNull(t.tickets.archivedAt))),
    ]) : null,
  ]);

  const out: CalEvent[] = meetings.map(({ m, subteam, exec }) => {
    const team = subteam ?? exec;
    return { uid: `meeting-${m.id}`, title: team && !m.title.toLowerCase().includes(team.toLowerCase()) ? `${team}: ${m.title}` : m.title, about: m.breakoutTopic ? `Topic: ${m.breakoutTopic}` : "", where: m.location, link: `${origin}/attendance`, start: m.startsAt, end: m.endsAt, cancelled: m.cancelled };
  });
  /** The half hour up to the deadline, so 11:59 PM stays on its own day. */
  const due = (uid: string, title: string, at: number | null, about: string, link: string) => { if (at) out.push({ uid, title: `Due: ${title}`, about, link: origin + link, start: at - 30 * MIN, end: at }); };

  for (const d of work) if (d.isMine && d.published && (!d.mine?.status || d.mine.status === "draft")) due(`work-${d.id}`, d.title, d.dueAt, d.subteam ? `${d.subteam} deliverable` : "Deliverable", `/work/${d.id}`);
  for (const x of tasks) if (!x.completedAt) due(`task-${x.id}`, x.title, x.dueAt, `${x.team} task`, "/tasks");
  if (mine) {
    const [reflections, surveys, canvas, checklist, phases, sent, leads, tracked, issues] = mine;
    if (c.flags.development) for (const x of reflections) due(`reflection-${x.id}`, x.title, x.dueAt, "Reflection", "/development");
    for (const x of surveys) due(`survey-${x.id}`, x.title, x.dueAt, "Survey", "/grades");
    if (c.flags.canvas) for (const x of canvas) due(`canvas-${x.id}`, x.title, x.dueAt, "Hand this in on Canvas", "/canvas");
    if (c.flags.onboarding && u.isNew) {
      for (const x of checklist) due(`checklist-${x.id}`, x.title, x.dueAt, "Subteam onboarding", "/onboarding/subteam");
      for (const x of phases) due(`phase-${x.id}`, x.title, x.dueAt, "nEWB team project", "/onboarding/team");
      for (const g of new Map(phases.map((x) => [x.groupId, x])).values()) {
        if (g.presentsAt) out.push({ uid: `presents-${g.groupId}`, title: `${g.group} presents`, about: "nEWB team project", link: `${origin}/onboarding/team`, start: g.presentsAt, end: g.presentsAt + 30 * MIN });
        const last = Math.max(...phases.filter((x) => x.groupId === g.groupId).map((x) => x.dueAt));
        if (last > c.now) for (const w of weeks(from, etDate(last))) if (!sent.some((s) => s.groupId === g.groupId && s.week === w)) due(`update-${g.groupId}-${w}`, `${g.group} weekly update`, updateDue(w), "nEWB team project", "/onboarding/team");
      }
    }
    for (const s of leads) for (const w of weeks(from, c.semester.endsOn)) if (!tracked.some((x) => x.id === s.id && x.week === w)) due(`tracker-${s.id}-${w}`, `${s.name} project tracker`, progressDue(w), "For the subteam's leads", "/lead/progress");
    if (c.flags.tickets) for (const x of issues) due(`issue-${x.id}`, `${x.key}-${x.number} ${x.title}`, etToMs(`${x.day}T23:59`), "Issue assigned to you", `/issue/${x.key}-${x.number}`);
  }
  // The day only, never the year they were born.
  const year = Number(today.slice(0, 4));
  for (const b of birthdays) for (const y of [year, year + 1]) out.push({ uid: `birthday-${b.id}-${y}`, title: `EWBirthday: ${b.name}`, day: b.birthday.endsWith("-02-29") && !leap(y) ? `${y}-02-28` : `${y}${b.birthday.slice(4)}` });
  return out;
}
const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
