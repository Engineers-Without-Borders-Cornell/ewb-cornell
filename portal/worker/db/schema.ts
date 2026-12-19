import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import type { AttendanceStatus, Course, Flag, MeetingKind, Role } from "../../shared/enums.ts";
import type { Settings } from "../../shared/settings.ts";
import type { GradeResult } from "../../shared/rules.ts";

const id = () => text().primaryKey();
const bool = () => integer({ mode: "boolean" });
const at = () => integer(); // UTC milliseconds

/* ---------- People and semesters ---------- */

export const semesters = sqliteTable("semesters", {
  id: id(), name: text().notNull(), startsOn: text().notNull(), endsOn: text().notNull(),
  status: text().$type<"draft" | "active" | "archived">().notNull().default("draft"),
  isDemo: bool().notNull().default(false),
  settings: text({ mode: "json" }).$type<Settings>().notNull(),
}, (t) => [uniqueIndex("one_active_semester").on(t.status).where(sql`status = 'active'`)]);

export const people = sqliteTable("people", {
  id: id(), netid: text().notNull(), loginEmail: text().notNull(), name: text().notNull(),
}, (t) => [uniqueIndex("people_netid").on(t.netid), uniqueIndex("people_email").on(t.loginEmail)]);

export const adminGrants = sqliteTable("admin_grants", {
  personId: text().primaryKey().references(() => people.id), grantedBy: text(), at: at().notNull(),
});

export const subteams = sqliteTable("subteams", {
  id: id(), semesterId: text().notNull().references(() => semesters.id), name: text().notNull(), slug: text().notNull(),
  sort: integer().notNull().default(0), active: bool().notNull().default(true),
}, (t) => [uniqueIndex("subteams_slug").on(t.semesterId, t.slug)]);

export const execTeams = sqliteTable("exec_teams", {
  id: id(), semesterId: text().notNull().references(() => semesters.id), name: text().notNull(), slug: text().notNull(),
}, (t) => [uniqueIndex("exec_teams_slug").on(t.semesterId, t.slug)]);

/** A person's membership in one semester. Everything else hangs off this, so every record has a semester. */
export const members = sqliteTable("members", {
  id: id(), semesterId: text().notNull().references(() => semesters.id), personId: text().notNull().references(() => people.id),
  subteamId: text().references(() => subteams.id), execTeamId: text().references(() => execTeams.id),
  course: text().$type<Course>().notNull().default("3400"), credits: integer(), title: text(),
  isNew: bool().notNull().default(false), joinedOn: text().notNull(), active: bool().notNull().default(true),
}, (t) => [uniqueIndex("members_person").on(t.semesterId, t.personId), index("members_subteam").on(t.semesterId, t.subteamId), index("members_exec").on(t.semesterId, t.execTeamId), index("members_by_person").on(t.personId)]);

/** scopeId is a subteam for subteam_lead, an exec team for exec_lead, and '' otherwise. */
export const memberRoles = sqliteTable("member_roles", {
  memberId: text().notNull().references(() => members.id), role: text().$type<Role>().notNull(), scopeId: text().notNull().default(""),
}, (t) => [primaryKey({ columns: [t.memberId, t.role, t.scopeId] })]);

/** Subteams beyond the main one in members.subteam_id. They give access and work; only the main subteam counts toward grades and absence limits. */
export const memberSubteams = sqliteTable("member_subteams", {
  memberId: text().notNull().references(() => members.id), subteamId: text().notNull().references(() => subteams.id),
}, (t) => [primaryKey({ columns: [t.memberId, t.subteamId] }), index("member_subteams_team").on(t.subteamId)]);

export const sessions = sqliteTable("sessions", {
  id: id(), tokenHash: text().notNull(), personId: text().notNull().references(() => people.id),
  createdAt: at().notNull(), refreshedAt: at().notNull(), expiresAt: at().notNull(), revokedAt: at(),
  viewSemesterId: text(), demoMemberId: text(),
}, (t) => [uniqueIndex("sessions_token").on(t.tokenHash), index("sessions_person").on(t.personId), index("sessions_expiry").on(t.expiresAt)]);

export const featureFlags = sqliteTable("feature_flags", {
  semesterId: text().notNull().references(() => semesters.id), key: text().$type<Flag>().notNull(), enabled: bool().notNull(),
}, (t) => [primaryKey({ columns: [t.semesterId, t.key] })]);

/** Append-only: triggers in the first migration reject updates and deletes. */
export const auditLog = sqliteTable("audit_log", {
  id: id(), semesterId: text(), actorPersonId: text(), actorName: text().notNull(), action: text().notNull(),
  entityType: text().notNull(), entityId: text().notNull(), subjectMemberId: text(),
  before: text({ mode: "json" }).$type<unknown>(), after: text({ mode: "json" }).$type<unknown>(), note: text(), at: at().notNull(),
}, (t) => [index("audit_semester").on(t.semesterId, t.at), index("audit_entity").on(t.entityType, t.entityId), index("audit_subject").on(t.subjectMemberId, t.at)]);

/* ---------- Attendance ---------- */

export const meetings = sqliteTable("meetings", {
  id: id(), semesterId: text().notNull().references(() => semesters.id), kind: text().$type<MeetingKind>().notNull(),
  subteamId: text().references(() => subteams.id), execTeamId: text().references(() => execTeams.id),
  title: text().notNull(), startsAt: at().notNull(), endsAt: at().notNull(), location: text(), slidesUrl: text(), breakoutTopic: text(),
  cancelled: bool().notNull().default(false), geoLat: real(), geoLng: real(), geoRadiusM: integer(),
}, (t) => [index("meetings_time").on(t.semesterId, t.startsAt), index("meetings_subteam").on(t.subteamId, t.startsAt), index("meetings_exec").on(t.execTeamId, t.startsAt)]);

export const attendanceSessions = sqliteTable("attendance_sessions", {
  id: id(), meetingId: text().notNull().references(() => meetings.id), openedBy: text().notNull(),
  openedAt: at().notNull(), closesAt: at().notNull(), finalizedAt: at(),
}, (t) => [uniqueIndex("session_meeting").on(t.meetingId), index("session_open").on(t.finalizedAt, t.closesAt)]);

export const attendanceRecords = sqliteTable("attendance_records", {
  id: id(), meetingId: text().notNull().references(() => meetings.id), memberId: text().notNull().references(() => members.id),
  status: text().$type<AttendanceStatus>().notNull(), source: text().$type<"qr" | "code" | "manual" | "system">().notNull(),
  at: at().notNull(), deviceHash: text(), geofencePass: bool(), flagged: bool().notNull().default(false), flagReason: text(), note: text(),
}, (t) => [uniqueIndex("attendance_once").on(t.meetingId, t.memberId), index("attendance_member").on(t.memberId, t.meetingId), index("attendance_device").on(t.meetingId, t.deviceHash)]);

export const excuses = sqliteTable("excuses", {
  id: id(), meetingId: text().notNull().references(() => meetings.id), memberId: text().notNull().references(() => members.id),
  category: text().notNull(), details: text().notNull(), submittedAt: at().notNull(), lateNotice: bool().notNull(),
  status: text().$type<"pending" | "approved" | "denied" | "withdrawn">().notNull().default("pending"),
  decidedBy: text(), decidedAt: at(), decisionNote: text(),
}, (t) => [uniqueIndex("excuse_once").on(t.meetingId, t.memberId), index("excuse_status").on(t.status, t.meetingId), index("excuse_member").on(t.memberId)]);

/** E-Board decides whether a completed form restores the absence, based on the member's reason. */
export const makeupForms = sqliteTable("makeup_forms", {
  id: id(), meetingId: text().notNull().references(() => meetings.id), memberId: text().notNull().references(() => members.id),
  reason: text().notNull(), breakoutResponse: text().notNull(), questions: text(), dueAt: at().notNull(), submittedAt: at().notNull(),
  decision: text().$type<"pending" | "restored" | "not_restored">().notNull().default("pending"), decidedBy: text(), decidedAt: at(), decisionNote: text(),
}, (t) => [uniqueIndex("makeup_once").on(t.meetingId, t.memberId), index("makeup_decision").on(t.decision, t.meetingId), index("makeup_member").on(t.memberId)]);

/* ---------- Files and deliverables ---------- */

export const files = sqliteTable("files", {
  id: id(), semesterId: text().notNull().references(() => semesters.id), ownerMemberId: text().references(() => members.id), ownerPersonId: text().notNull(),
  provider: text().$type<"r2" | "drive">().notNull(), storageKey: text().notNull(), uploadState: text({ mode: "json" }).$type<unknown>(),
  filename: text().notNull(), mime: text().notNull(), size: integer().notNull(),
  status: text().$type<"uploading" | "ready" | "deleted">().notNull(), createdAt: at().notNull(),
}, (t) => [index("files_owner").on(t.ownerPersonId), index("files_status").on(t.status, t.createdAt), index("files_semester").on(t.semesterId)]);

export type AttachTo = "submission" | "group_update" | "checklist" | "phase" | "canvas";
export const attachments = sqliteTable("attachments", {
  id: id(), entityType: text().$type<AttachTo>().notNull(), entityId: text().notNull(),
  kind: text().$type<"file" | "drive" | "linear" | "github" | "link">().notNull(),
  fileId: text().references(() => files.id), url: text(), driveFileId: text(), label: text(), sort: integer().notNull().default(0),
}, (t) => [index("attachments_entity").on(t.entityType, t.entityId), index("attachments_file").on(t.fileId)]);

/** subteamId null means everyone. */
export const deliverables = sqliteTable("deliverables", {
  id: id(), semesterId: text().notNull().references(() => semesters.id), subteamId: text().references(() => subteams.id),
  title: text().notNull(), description: text().notNull().default(""), kind: text().$type<"weekly" | "midterm" | "final" | "presentation" | "other">().notNull(),
  weekOf: text().notNull(), dueAt: at().notNull(), points: real().notNull(), isMajor: bool().notNull().default(false),
  uploadRequired: bool().notNull().default(false), published: bool().notNull().default(true),
}, (t) => [index("deliverables_due").on(t.semesterId, t.dueAt), index("deliverables_subteam").on(t.subteamId, t.weekOf)]);

export const submissions = sqliteTable("submissions", {
  id: id(), deliverableId: text().notNull().references(() => deliverables.id), memberId: text().notNull().references(() => members.id),
  notes: text().notNull().default(""), status: text().$type<"draft" | "submitted" | "reviewed">().notNull().default("draft"),
  submittedAt: at(), daysLate: integer().notNull().default(0), lateOverride: integer(), overrideNote: text(),
  score: real(), feedback: text(), reviewedBy: text(), reviewedAt: at(), presentOrder: integer(),
}, (t) => [uniqueIndex("submission_once").on(t.deliverableId, t.memberId), index("submission_member").on(t.memberId), index("submission_status").on(t.deliverableId, t.status)]);

/* ---------- Member development ---------- */

export const onboardingProjects = sqliteTable("onboarding_projects", {
  id: id(), semesterId: text().notNull().references(() => semesters.id), title: text().notNull(), brief: text().notNull().default(""), published: bool().notNull().default(false),
}, (t) => [index("onboarding_semester").on(t.semesterId)]);
export const onboardingPhases = sqliteTable("onboarding_phases", {
  id: id(), projectId: text().notNull().references(() => onboardingProjects.id), title: text().notNull(), brief: text().notNull().default(""), dueAt: at().notNull(), sort: integer().notNull(),
}, (t) => [index("phases_project").on(t.projectId, t.sort)]);
export const onboardingGroups = sqliteTable("onboarding_groups", {
  id: id(), projectId: text().notNull().references(() => onboardingProjects.id), name: text().notNull(), presentationAt: at(), presentOrder: integer().notNull().default(0),
}, (t) => [index("groups_project").on(t.projectId, t.presentOrder)]);
export const onboardingGroupMembers = sqliteTable("onboarding_group_members", {
  projectId: text().notNull().references(() => onboardingProjects.id), memberId: text().notNull().references(() => members.id), groupId: text().notNull().references(() => onboardingGroups.id),
}, (t) => [primaryKey({ columns: [t.projectId, t.memberId] }), index("group_members").on(t.groupId), index("group_by_member").on(t.memberId)]);
export const groupUpdates = sqliteTable("group_updates", {
  id: id(), groupId: text().notNull().references(() => onboardingGroups.id), weekOf: text().notNull(),
  progress: text().notNull().default(""), nextSteps: text().notNull().default(""), blockers: text().notNull().default(""), contributions: text().notNull().default(""),
  dueAt: at().notNull(), submittedAt: at(), updatedBy: text(), updatedAt: at().notNull(), version: integer().notNull().default(1),
}, (t) => [uniqueIndex("update_week").on(t.groupId, t.weekOf)]);
export const comments = sqliteTable("comments", {
  id: id(), entityType: text().$type<"group_update">().notNull(), entityId: text().notNull(), authorPersonId: text().notNull(), authorName: text().notNull(), body: text().notNull(), at: at().notNull(),
}, (t) => [index("comments_entity").on(t.entityType, t.entityId, t.at)]);

/* ---------- Weekly project tracker ---------- */

/** What a subteam's project is. One row per subteam, kept current by its leads. */
export const projectSnapshots = sqliteTable("project_snapshots", {
  subteamId: text().primaryKey().references(() => subteams.id),
  project: text().notNull().default(""), partners: text().notNull().default(""), goal: text().notNull().default(""), phase: text().notNull().default(""), mentor: text().notNull().default(""), milestone: text().notNull().default(""),
  updatedBy: text(), updatedAt: at().notNull(), version: integer().notNull().default(1),
});
export const progressEntries = sqliteTable("progress_entries", {
  id: id(), subteamId: text().notNull().references(() => subteams.id), weekOf: text().notNull(), writtenBy: text().notNull().default(""),
  summary: text().notNull().default(""), did: text().notNull().default(""), wentWell: text().notNull().default(""), difficult: text().notNull().default(""), decisions: text().notNull().default(""), nextActions: text().notNull().default(""), lookingAhead: text().notNull().default(""),
  submittedAt: at(), updatedBy: text(), updatedAt: at().notNull(), version: integer().notNull().default(1),
}, (t) => [uniqueIndex("progress_week").on(t.subteamId, t.weekOf)]);

export const checklistItems = sqliteTable("checklist_items", {
  id: id(), subteamId: text().notNull().references(() => subteams.id), title: text().notNull(), description: text().notNull().default(""),
  kind: text().$type<"done" | "proof" | "signoff">().notNull(), dueAt: at(), sort: integer().notNull().default(0), active: bool().notNull().default(true),
}, (t) => [index("checklist_subteam").on(t.subteamId, t.sort)]);
export const checklistProgress = sqliteTable("checklist_progress", {
  id: id(), itemId: text().notNull().references(() => checklistItems.id), memberId: text().notNull().references(() => members.id),
  status: text().$type<"open" | "submitted" | "complete">().notNull(), proofText: text(), updatedAt: at().notNull(), signedOffBy: text(),
}, (t) => [uniqueIndex("checklist_once").on(t.itemId, t.memberId), index("checklist_member").on(t.memberId)]);

export const reflections = sqliteTable("reflections", {
  id: id(), semesterId: text().notNull().references(() => semesters.id), kind: text().$type<"goals" | "midterm" | "final">().notNull(),
  title: text().notNull(), prompts: text({ mode: "json" }).$type<string[]>().notNull(), dueAt: at().notNull(),
}, (t) => [uniqueIndex("reflection_kind").on(t.semesterId, t.kind)]);
export const reflectionResponses = sqliteTable("reflection_responses", {
  id: id(), reflectionId: text().notNull().references(() => reflections.id), memberId: text().notNull().references(() => members.id),
  answers: text({ mode: "json" }).$type<string[]>().notNull(), submittedAt: at().notNull(),
}, (t) => [uniqueIndex("response_once").on(t.reflectionId, t.memberId), index("response_member").on(t.memberId)]);

export const presentations = sqliteTable("presentations", {
  id: id(), memberId: text().notNull().references(() => members.id), title: text().notNull(), kind: text().$type<"presentation" | "workshop">().notNull(),
  givenOn: text().notNull(), score: real(), loggedBy: text().notNull(),
}, (t) => [index("presentations_member").on(t.memberId)]);
export const checkinNotes = sqliteTable("checkin_notes", {
  id: id(), memberId: text().notNull().references(() => members.id), authorPersonId: text().notNull(), authorName: text().notNull(),
  body: text().notNull(), metOn: text().notNull(), sharedAt: at(),
}, (t) => [index("notes_member").on(t.memberId, t.metOn)]);
export const execTasks = sqliteTable("exec_tasks", {
  id: id(), execTeamId: text().notNull().references(() => execTeams.id), memberId: text().notNull().references(() => members.id),
  title: text().notNull(), dueAt: at(), completedAt: at(), completedBy: text(),
  details: text(), assignedBy: text(), assignerPersonId: text(),
}, (t) => [index("tasks_team").on(t.execTeamId, t.dueAt), index("tasks_member").on(t.memberId)]);

/** Same shape as exec tasks, but these never feed a grade, so people tick off their own. */
export const subteamTasks = sqliteTable("subteam_tasks", {
  id: id(), subteamId: text().notNull().references(() => subteams.id), memberId: text().notNull().references(() => members.id),
  title: text().notNull(), dueAt: at(), completedAt: at(), completedBy: text(),
  details: text(), assignedBy: text(), assignerPersonId: text(),
}, (t) => [index("subteam_tasks_team").on(t.subteamId, t.dueAt), index("subteam_tasks_member").on(t.memberId)]);

/* ---------- Canvas and gradebook ---------- */

export const canvasIdentities = sqliteTable("canvas_identities", {
  memberId: text().primaryKey().references(() => members.id), canvasId: text().notNull(), sisUserId: text().notNull().default(""), section: text().notNull().default(""), studentLabel: text().notNull(),
});
/** canvasColumn is the exact heading Canvas uses, e.g. "Attendance (123456)". Learned from an uploaded export. */
export const canvasAssignments = sqliteTable("canvas_assignments", {
  id: id(), semesterId: text().notNull().references(() => semesters.id), name: text().notNull(), dueAt: at(), points: real().notNull(), url: text(), canvasColumn: text(), sort: integer().notNull().default(0),
}, (t) => [index("canvas_semester").on(t.semesterId, t.sort)]);
export const canvasStatuses = sqliteTable("canvas_statuses", {
  assignmentId: text().notNull().references(() => canvasAssignments.id), memberId: text().notNull().references(() => members.id),
  selfReportedAt: at(), confirmedAt: at(), score: real(), importId: text(),
}, (t) => [primaryKey({ columns: [t.assignmentId, t.memberId] }), index("canvas_status_member").on(t.memberId)]);
export const canvasImports = sqliteTable("canvas_imports", {
  id: id(), semesterId: text().notNull().references(() => semesters.id), uploadedBy: text().notNull(), at: at().notNull(), matched: integer().notNull(), hasSisUserId: bool().notNull().default(false),
  unmatched: text({ mode: "json" }).$type<{ student: string; login: string; why: string }[]>().notNull(),
}, (t) => [index("imports_semester").on(t.semesterId, t.at)]);

export const weeklyScores = sqliteTable("weekly_scores", {
  id: id(), memberId: text().notNull().references(() => members.id), weekOf: text().notNull(), score: integer().notNull(), note: text(), scoredBy: text().notNull(), at: at().notNull(),
}, (t) => [uniqueIndex("weekly_once").on(t.memberId, t.weekOf)]);
export const evaluations = sqliteTable("evaluations", {
  memberId: text().primaryKey().references(() => members.id), score: real().notNull(), note: text(), scoredBy: text().notNull(), at: at().notNull(),
});
export const surveys = sqliteTable("surveys", {
  id: id(), semesterId: text().notNull().references(() => semesters.id), title: text().notNull(), url: text(), dueAt: at().notNull(),
}, (t) => [index("surveys_due").on(t.semesterId, t.dueAt)]);
export const surveyStatuses = sqliteTable("survey_statuses", {
  surveyId: text().notNull().references(() => surveys.id), memberId: text().notNull().references(() => members.id), completedAt: at().notNull(), recordedBy: text().notNull(),
}, (t) => [primaryKey({ columns: [t.surveyId, t.memberId] }), index("survey_member").on(t.memberId)]);
export const gradeSnapshots = sqliteTable("grade_snapshots", {
  memberId: text().primaryKey().references(() => members.id), result: text({ mode: "json" }).$type<GradeResult>().notNull(), at: at().notNull(),
});

/* ---------- Operations ---------- */

export const notifications = sqliteTable("notifications", {
  id: id(), memberId: text().notNull().references(() => members.id), kind: text().notNull(), title: text().notNull(), link: text(), dedupeKey: text().notNull(), readAt: at(), at: at().notNull(),
}, (t) => [uniqueIndex("notify_once").on(t.memberId, t.dedupeKey), index("notify_unread").on(t.memberId, t.readAt, t.at)]);
export const jobRuns = sqliteTable("job_runs", {
  job: text().notNull(), runKey: text().notNull(), at: at().notNull(), ok: bool().notNull(), detail: text({ mode: "json" }).$type<Record<string, unknown>>(),
}, (t) => [primaryKey({ columns: [t.job, t.runKey] }), index("jobs_at").on(t.job, t.at)]);
export const rateLimits = sqliteTable("rate_limits", { key: text().primaryKey(), count: integer().notNull(), expiresAt: at().notNull() }, (t) => [index("rate_expiry").on(t.expiresAt)]);
