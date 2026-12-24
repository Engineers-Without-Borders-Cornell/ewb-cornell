import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { progressDue } from "../../shared/progress.ts";
import { DAY, etDate, weekOf } from "../../shared/time.ts";
import * as t from "../db/schema.ts";
import { attendanceOf, atRiskList, excuseQueue, listMeetings } from "./attendance.ts";
import { type Ctx, isBoard, isLead, isStaff, oversees, requireMember } from "./context.ts";
import { listDeliverables, reviewQueue } from "./work.ts";
import { updateDue } from "./onboarding.ts";
import { tasksFor } from "./tasks.ts";

export async function dashboard(c: Ctx) {
  const u = c.user, me = u.memberId;
  const thisWeek = weekOf(etDate(c.now));
  const [attendance, meetings, work, refl, group, tracker, tasks, checklist] = await Promise.all([
    me && c.flags.attendance && !u.isAdvisor ? attendanceOf(c, me) : null,
    c.flags.attendance ? listMeetings(c, { from: c.now, to: c.now + 8 * DAY }) : [],
    c.flags.deliverables ? listDeliverables(c) : [],
    me && c.flags.development ? c.db.select({ id: t.reflections.id, title: t.reflections.title, dueAt: t.reflections.dueAt }).from(t.reflections).where(and(eq(t.reflections.semesterId, c.semester.id), gte(t.reflections.dueAt, c.now - 14 * DAY), lte(t.reflections.dueAt, c.now + 14 * DAY), sql`not exists (select 1 from reflection_responses r where r.reflection_id = ${t.reflections.id} and r.member_id = ${me})`)) : [],
    me && u.isNew && c.flags.onboarding ? c.db.select({ name: t.onboardingGroups.name, submittedAt: t.groupUpdates.submittedAt }).from(t.onboardingGroupMembers).innerJoin(t.onboardingGroups, eq(t.onboardingGroups.id, t.onboardingGroupMembers.groupId)).innerJoin(t.onboardingProjects, and(eq(t.onboardingProjects.id, t.onboardingGroupMembers.projectId), eq(t.onboardingProjects.published, true)))
      .leftJoin(t.groupUpdates, and(eq(t.groupUpdates.groupId, t.onboardingGroups.id), eq(t.groupUpdates.weekOf, weekOf(etDate(c.now))))).where(and(eq(t.onboardingGroupMembers.memberId, me), sql`exists (select 1 from onboarding_phases p where p.project_id = ${t.onboardingProjects.id} and p.due_at > ${c.now})`)) : [],
    u.leadRoles.length && thisWeek >= weekOf(c.semester.startsOn) && etDate(c.now) <= c.semester.endsOn ? c.db.select({ name: t.subteams.name }).from(t.subteams).where(and(inArray(t.subteams.id, u.leadRoles), eq(t.subteams.active, true), sql`not exists (select 1 from progress_entries e where e.subteam_id = ${t.subteams.id} and e.week_of = ${thisWeek} and e.submitted_at is not null)`)) : [],
    me && c.flags.development ? tasksFor(c, me, c.now) : [],
    me && u.isNew && u.subteamIds.length && c.flags.onboarding ? c.db.select({ title: t.checklistItems.title, dueAt: t.checklistItems.dueAt }).from(t.checklistItems).where(and(inArray(t.checklistItems.subteamId, u.subteamIds), eq(t.checklistItems.active, true), lte(t.checklistItems.dueAt, c.now + 14 * DAY), sql`not exists (select 1 from checklist_progress p where p.item_id = ${t.checklistItems.id} and p.member_id = ${me} and p.status = 'complete')`)) : [],
  ]);
  const due: { title: string; dueAt: number | null; link: string; kind: string }[] = [
    ...work.filter((d) => d.isMine && d.published && (!d.mine?.status || d.mine.status === "draft") && d.dueAt > c.now - 30 * DAY && d.dueAt < c.now + 14 * DAY).map((d) => ({ title: d.title, dueAt: d.dueAt, link: `/work/${d.id}`, kind: "Deliverable" })),
    ...tasks.filter((x) => !x.completedAt).map((x) => ({ title: x.title, dueAt: x.dueAt, link: "/tasks", kind: `${x.team} task` })),
    ...checklist.map((x) => ({ title: x.title, dueAt: x.dueAt, link: "/onboarding/subteam", kind: "Onboarding" })),
    ...refl.map((r) => ({ title: r.title, dueAt: r.dueAt, link: "/development", kind: "Reflection" })),
    ...group.filter((g) => !g.submittedAt).map((g) => ({ title: `${g.name} weekly update`, dueAt: updateDue(weekOf(etDate(c.now))), link: "/onboarding/team", kind: "Onboarding" })),
    ...tracker.map((s) => ({ title: `${s.name} project tracker`, dueAt: progressDue(thisWeek), link: "/lead/progress", kind: "Tracker" })),
    ...(attendance?.history.filter((h) => h.makeupOpen && h.makeupDue > c.now - 2 * DAY).map((h) => ({ title: `Make-up form: ${h.title}`, dueAt: h.makeupDue, link: `/attendance/makeup/${h.meetingId}`, kind: "Make-up" })) ?? []),
  ].sort((a, b) => (a.dueAt ?? Infinity) - (b.dueAt ?? Infinity));
  const leads = oversees(u) || isBoard(u) || u.execLeadOf.length > 0;
  const [risk, excuses, review, makeups, flagged] = leads ? await Promise.all([
    c.flags.attendance && oversees(u) ? atRiskList(c) : [], c.flags.attendance && (isBoard(u) || isLead(u) || u.execLeadOf.length) ? excuseQueue(c) : [], c.flags.deliverables && oversees(u) ? reviewQueue(c) : [],
    isBoard(u) ? c.db.select({ n: sql<number>`count(*)` }).from(t.makeupForms).innerJoin(t.meetings, eq(t.meetings.id, t.makeupForms.meetingId)).where(and(eq(t.meetings.semesterId, c.semester.id), eq(t.makeupForms.decision, "pending"))) : [{ n: 0 }],
    isStaff(u) ? c.db.select({ n: sql<number>`count(*)` }).from(t.attendanceRecords).innerJoin(t.meetings, eq(t.meetings.id, t.attendanceRecords.meetingId)).where(and(eq(t.meetings.semesterId, c.semester.id), eq(t.attendanceRecords.flagged, true))) : [{ n: 0 }],
  ]) : [[], [], [], [{ n: 0 }], [{ n: 0 }]];
  return { limits: attendance?.limits ?? [], meetings: meetings.filter((m) => !m.cancelled).slice(0, 5), due,
    lead: leads ? { risk: risk.slice(0, 6), riskCount: risk.length, excuses: excuses.length, review: review.length, makeups: makeups[0]?.n ?? 0, flagged: flagged[0]?.n ?? 0 } : null };
}

export async function myNotifications(c: Ctx) {
  if (!c.user.memberId) return { items: [], unread: 0 };
  const N = t.notifications, mine = eq(N.memberId, c.user.memberId);
  const [items, [n]] = await c.db.batch([c.db.select({ id: N.id, kind: N.kind, title: N.title, link: N.link, at: N.at, readAt: N.readAt }).from(N).where(mine).orderBy(desc(N.at)).limit(40), c.db.select({ n: sql<number>`count(*)` }).from(N).where(and(mine, isNull(N.readAt)))]);
  return { items, unread: n!.n };
}
export const markRead = (c: Ctx, ids: string[] | null) => c.db.update(t.notifications).set({ readAt: c.now }).where(and(eq(t.notifications.memberId, requireMember(c)), isNull(t.notifications.readAt), ids ? inArray(t.notifications.id, ids) : undefined));

/** Job history for the operations page. */
export const recentJobs = (c: Ctx) => c.db.select().from(t.jobRuns).where(eq(t.jobRuns.job, "backup")).orderBy(desc(t.jobRuns.at)).limit(8);
export const turnout = (c: Ctx) => c.db.select({ id: t.meetings.id, title: t.meetings.title, kind: t.meetings.kind, startsAt: t.meetings.startsAt, subteam: t.subteams.name, exec: t.execTeams.name,
  attended: sql<number>`sum(${t.attendanceRecords.status} in ('present','late'))`, total: sql<number>`count(*)`, flagged: sql<number>`sum(${t.attendanceRecords.flagged})` })
  .from(t.meetings).innerJoin(t.attendanceRecords, eq(t.attendanceRecords.meetingId, t.meetings.id)).leftJoin(t.subteams, eq(t.subteams.id, t.meetings.subteamId)).leftJoin(t.execTeams, eq(t.execTeams.id, t.meetings.execTeamId))
  .where(and(eq(t.meetings.semesterId, c.semester.id), eq(t.meetings.cancelled, false))).groupBy(t.meetings.id).orderBy(asc(t.meetings.startsAt));
