import { beforeAll, describe, expect, it } from "vitest";
import { BLANK_FORM, NO_LINKS } from "../shared/forms.ts";
import { HOUR } from "../shared/time.ts";
import * as t from "../worker/db/schema.ts";
import { app } from "../worker/index.ts";
import { build, call, db, env, login, meetingRow, now, past, raw, ORIGIN } from "./world.ts";

const WHO = ["ann", "bob", "cat", "lead1", "lead1b", "lead2", "exec1", "board", "advisor", "root", "newbie", "duo"] as const;
const att = { attachments: [], notes: "x", submit: true };

beforeAll(async () => {
  await build();
  // On two subteams, s1 first.
  await db.insert(t.people).values({ id: "p_duo", netid: "duo", loginEmail: "duo@cornell.edu", name: "duo" });
  await db.insert(t.members).values({ id: "duo", semesterId: "sem", personId: "p_duo", subteamId: "s1", joinedOn: "2020-01-01" });
  await db.insert(t.memberRoles).values({ memberId: "duo", role: "member", scopeId: "" });
  await db.insert(t.memberSubteams).values({ memberId: "duo", subteamId: "s2" });
  await db.insert(t.meetings).values([
    meetingRow("g1", past(7)), meetingRow("g2", past(5)), meetingRow("m1", { kind: "subteam", subteamId: "s1", ...past(6) }), meetingRow("m2", { kind: "subteam", subteamId: "s2", ...past(6) }),
    meetingRow("xm", { kind: "exec", execTeamId: "x1", ...past(6) }), meetingRow("future1", { kind: "subteam", subteamId: "s1", startsAt: now + 48 * HOUR, endsAt: now + 49 * HOUR }), meetingRow("live1", { kind: "subteam", subteamId: "s1" }),
  ]);
  await db.insert(t.attendanceSessions).values({ id: "ses1", meetingId: "live1", openedBy: "x", openedAt: now, closesAt: now + HOUR });
  await db.insert(t.attendanceRecords).values([["g1", "ann"], ["g1", "bob"], ["m1", "ann"], ["g1", "lead1"], ["m1", "lead1"], ["g2", "board"]].map(([m, w], i) => ({ id: `r${i}`, meetingId: m!, memberId: w!, status: "absent" as const, source: "system" as const, at: now })));
  await db.insert(t.excuses).values([["e_ann_sub", "m1", "ann"], ["e_ann_g", "g1", "ann"], ["e_lead_sub", "m1", "lead1"], ["e_board", "g2", "board"], ["e_exec", "xm", "ann"], ["e_execown", "xm", "exec1"]].map(([id, m, w]) => ({ id: id!, meetingId: m!, memberId: w!, category: "illness", details: "private reason", submittedAt: now, lateNotice: false })));
  await db.insert(t.makeupForms).values([["mk", "g1", "bob"], ["mk_board", "g2", "board"]].map(([id, m, w]) => ({ id: id!, meetingId: m!, memberId: w!, reason: "r", breakoutResponse: "b", dueAt: now, submittedAt: now })));
  await db.insert(t.deliverables).values([{ id: "d1", semesterId: "sem", subteamId: "s1", title: "D1", kind: "weekly", weekOf: "2026-01-05", dueAt: now + HOUR, points: 5 }]);
  await db.insert(t.files).values({ id: "f_ann", semesterId: "sem", ownerMemberId: "ann", ownerPersonId: "p_ann", provider: "r2", storageKey: "k1", filename: "a.pdf", mime: "application/pdf", size: 3, status: "ready", createdAt: now });
  await env.BUCKET!.put("k1", "abc");
  await db.insert(t.submissions).values([{ id: "sb_ann", deliverableId: "d1", memberId: "ann", notes: "my work", status: "submitted", submittedAt: now, score: 4, feedback: "secret feedback" }, { id: "sb_lead", deliverableId: "d1", memberId: "lead1", notes: "lead work", status: "submitted", submittedAt: now }, { id: "sb_bob", deliverableId: "d1", memberId: "bob", notes: "unfinished", status: "draft" }]);
  await db.insert(t.attachments).values({ id: "a1", entityType: "submission", entityId: "sb_ann", kind: "file", fileId: "f_ann" });
  await db.insert(t.onboardingProjects).values([{ id: "pj", semesterId: "sem", title: "Dam", published: true }, { id: "pj_draft", semesterId: "sem", title: "Secret", published: false }]);
  await db.insert(t.onboardingGroups).values({ id: "gr", projectId: "pj", name: "Group 1" });
  await db.insert(t.onboardingGroupMembers).values({ projectId: "pj", memberId: "newbie", groupId: "gr" });
  await db.insert(t.groupUpdates).values({ id: "gu", groupId: "gr", weekOf: "2026-01-05", dueAt: now, updatedAt: now });
  await db.insert(t.checklistItems).values([{ id: "ci", subteamId: "s1", title: "Sign", kind: "signoff" }, { id: "ci2", subteamId: "s1", title: "Do", kind: "done" }]);
  await db.insert(t.reflections).values({ id: "rf", semesterId: "sem", kind: "goals", title: "Goals", prompts: ["Why?"], dueAt: now });
  await db.insert(t.reflectionResponses).values({ id: "rr", reflectionId: "rf", memberId: "ann", answers: ["private goal"], submittedAt: now });
  await db.insert(t.checkinNotes).values([{ id: "n_private", memberId: "ann", authorPersonId: "p_lead1", authorName: "lead1", body: "private note", metOn: "2026-01-01" }, { id: "n_shared", memberId: "ann", authorPersonId: "p_lead1", authorName: "lead1", body: "shared note", metOn: "2026-01-02", sharedAt: now }]);
  await db.insert(t.execTasks).values([{ id: "tk", execTeamId: "x1", memberId: "ann", title: "T" }, { id: "tk_own", execTeamId: "x1", memberId: "exec1", title: "T" }]);
  await db.insert(t.subteamTasks).values([{ id: "st", subteamId: "s1", memberId: "ann", title: "T" }, { id: "st_drop", subteamId: "s1", memberId: "ann", title: "Wrong one" }]);
  await db.insert(t.surveys).values({ id: "sv", semesterId: "sem", title: "S", dueAt: now });
  await db.insert(t.canvasAssignments).values({ id: "ca", semesterId: "sem", name: "Attendance", points: 36 });
  // Issue tracker on s1, key PM
  await db.insert(t.ticketTeams).values({ subteamId: "s1", key: "PM", enabled: true, nextNumber: 3, updatedAt: now });
  await db.insert(t.ticketStates).values([["tst", "triage"], ["tsb", "backlog"], ["tsu", "unstarted"], ["tss", "started"], ["tsc", "completed"], ["tsx", "canceled"]].map(([id, type], sort) => ({ id: id!, subteamId: "s1", name: id!, type: type as "backlog", color: "#000000", sort })));
  await db.insert(t.tickets).values([1, 2].map((n) => ({ id: `tk${n}`, subteamId: "s1", number: n, title: `Issue ${n}`, stateId: "tsu", creatorPersonId: "p_ann", creatorName: "ann", createdAt: now, updatedAt: now })));
  await db.insert(t.ticketLabels).values({ id: "lb1", subteamId: "s1", name: "bug", color: "#000000" });
  await db.insert(t.ticketProjects).values([{ id: "pr1", subteamId: "s1", name: "Leach field", createdAt: now }, { id: "pr2", subteamId: "s1", name: "Old", createdAt: now }]);
  await db.insert(t.ticketCycles).values({ id: "cy1", subteamId: "s1", number: 1, startsAt: now - HOUR, endsAt: now + 100 * HOUR });
  await db.insert(t.ticketComments).values({ id: "cm1", ticketId: "tk1", authorPersonId: "p_ann", authorName: "ann", body: "c", at: now });
  await db.insert(t.ticketViews).values([{ id: "vw1", subteamId: "s1", name: "Shared", filters: {} }, { id: "vw_ann", subteamId: "s1", ownerPersonId: "p_ann", name: "Mine", filters: {} }]);
});

/** Who should succeed. Everyone else must get 403 or 404. "all" means every signed-in role, for data that is filtered per person and checked separately below. */
type Case = [method: string, path: string, body: unknown, allowed: readonly (typeof WHO)[number][] | "all", route?: string];
// Only root, the portal admin, reaches everything. board is E-Board on s1 and x1; advisor reads s1; duo is on s1 and s2; newbie is the only nEWB.
const admin = ["root"] as const, board = ["board", "root"] as const, leads1 = ["lead1", "lead1b", ...board] as const, read1 = [...leads1, "advisor"] as const, on1 = ["ann", "bob", "newbie", "duo", ...read1] as const;
const runs = ["lead1", "lead1b", "lead2", ...board] as const, anyLead = [...runs, "advisor"] as const, onboard = ["newbie", ...anyLead] as const, exec1 = ["exec1", ...board] as const, mem = WHO.filter((w) => w !== "root");
const week = "2026-01-05", work1 = on1.filter((w) => w !== "advisor");
const tpl = { name: "Bug", title: "", description: "", priority: 0, estimate: null, labelIds: [] }, proj = { name: "P", description: "", status: "planned", leadMemberId: null, startDate: null, targetDate: null };
const dl = { subteamId: "s1", title: "New", description: "", kind: "weekly", weekOf: week, dueAt: now, points: 5, isMajor: false, uploadRequired: false, published: false };
const snap = { project: "Garden", partners: "", goal: "", phase: "", mentor: "", milestone: "" }, entry = { writtenBy: "lead1", summary: "s", did: "", wentWell: "", difficult: "", decisions: "", nextActions: "", lookingAhead: "", submit: true };
const task = (who: string) => ({ memberIds: [who], title: "t", details: "", dueAt: null });
const notes = { does: "Run the build", ongoing: "", contacts: "", places: "", advice: "" };
const CASES: Case[] = [
  // Reading one member's record: themselves, the people who run a subteam they're on, and admins
  ["GET", "/attendance/member/ann", undefined, ["ann", ...read1], "/attendance/member/:id"],
  ["GET", "/attendance/member/cat", undefined, ["cat", "lead2", "root"], "/attendance/member/:id"],
  ["GET", "/attendance/member/duo", undefined, ["duo", "lead2", ...read1], "/attendance/member/:id"],
  ["GET", "/grades/ann", undefined, ["ann", ...read1], "/grades/:id"], ["GET", "/grades/cat", undefined, ["cat", "lead2", "root"], "/grades/:id"],
  ["GET", "/development/ann", undefined, ["ann", ...read1], "/development/:id"], ["GET", "/development/cat", undefined, ["cat", "lead2", "root"], "/development/:id"],
  ["GET", "/files/f_ann", undefined, on1, "/files/:id"],
  // Attendance
  ["GET", "/attendance/grid?kind=subteam&teamId=s1", undefined, read1, "/attendance/grid"],
  ["GET", "/attendance/grid?kind=subteam&teamId=s2", undefined, ["lead2", "root"], "/attendance/grid"],
  ["GET", "/attendance/grid?kind=gbody&teamId=s1", undefined, read1, "/attendance/grid"],
  ["GET", "/attendance/grid?kind=gbody", undefined, admin, "/attendance/grid"],
  ["GET", "/attendance/grid?kind=exec&teamId=x1", undefined, exec1, "/attendance/grid"],
  ["GET", "/attendance/at-risk", undefined, anyLead], ["GET", "/attendance/turnout", undefined, admin],
  ["GET", "/meetings/m1/roster", undefined, read1, "/meetings/:id/roster"], ["GET", "/meetings/m2/roster", undefined, ["lead2", "root"], "/meetings/:id/roster"],
  ["GET", "/meetings/g1/roster", undefined, board, "/meetings/:id/roster"],
  ["PUT", "/meetings/m1/attendance/bob", { status: "present", note: "was here" }, leads1, "/meetings/:id/attendance/:memberId"],
  ["PUT", "/meetings/m2/attendance/cat", { status: "present", note: "was here" }, ["lead2", "root"], "/meetings/:id/attendance/:memberId"],
  ["PUT", "/meetings/g1/attendance/bob", { status: "present", note: "was here" }, board, "/meetings/:id/attendance/:memberId"],
  ["PUT", "/meetings/m1/attendance", { marks: [{ memberId: "bob", status: "present" }], note: "forgot to run it" }, leads1, "/meetings/:id/attendance"],
  ["PUT", "/meetings/m2/attendance", { marks: [{ memberId: "cat", status: "present" }], note: "forgot to run it" }, ["lead2", "root"], "/meetings/:id/attendance"],
  ["PUT", "/meetings/g1/attendance", { marks: [{ memberId: "bob", status: "present" }], note: "forgot to run it" }, board, "/meetings/:id/attendance"],
  ["PUT", "/meetings/m1/attendance/lead1", { status: "present", note: "me" }, ["lead1b", ...board], "/meetings/:id/attendance/:memberId"],
  ["PUT", "/meetings/g1/attendance/board", { status: "present", note: "me" }, admin, "/meetings/:id/attendance/:memberId"],
  ["POST", "/meetings/live1/session", {}, leads1, "/meetings/:id/session"], ["GET", "/sessions/ses1/live", undefined, leads1, "/sessions/:id/live"],
  ["PATCH", "/meetings/m1", { title: "x" }, leads1, "/meetings/:id"], ["POST", "/meetings/m1/cancel", { cancelled: false }, leads1, "/meetings/:id/cancel"],
  ["POST", "/meetings", { kind: "subteam", subteamId: "s1", title: "x", startsAt: now, endsAt: now + HOUR }, leads1], ["POST", "/meetings", { kind: "gbody", title: "x", startsAt: now, endsAt: now + HOUR }, board],
  ["POST", "/meetings", { kind: "subteam", subteamId: "s2", title: "x", startsAt: now, endsAt: now + HOUR }, ["lead2", "root"]],
  ["POST", "/meetings", { kind: "exec", execTeamId: "x1", title: "x", startsAt: now, endsAt: now + HOUR }, exec1],
  ["GET", "/meetings", undefined, "all"], ["GET", "/attendance/me", undefined, "all"],
  // Excuses: the right approver, never your own
  ["GET", "/excuses", undefined, [...runs, "exec1"]],
  ["POST", "/excuses/e_ann_sub/decision", { approve: true }, leads1, "/excuses/:id/decision"], ["POST", "/excuses/e_ann_g/decision", { approve: true }, board, "/excuses/:id/decision"],
  ["POST", "/excuses/e_lead_sub/decision", { approve: true }, ["lead1b", ...board], "/excuses/:id/decision"], ["POST", "/excuses/e_board/decision", { approve: true }, admin, "/excuses/:id/decision"],
  ["POST", "/excuses/e_exec/decision", { approve: true }, exec1, "/excuses/:id/decision"], ["POST", "/excuses/e_execown/decision", { approve: true }, board, "/excuses/:id/decision"],
  ["GET", "/makeups", undefined, board], ["POST", "/makeups/mk/decision", { restore: false }, board, "/makeups/:id/decision"], ["POST", "/makeups/mk_board/decision", { restore: true }, admin, "/makeups/:id/decision"],
  // Deliverables
  ["GET", "/deliverables", undefined, "all"], ["GET", "/deliverables/d1", undefined, on1, "/deliverables/:id"], ["GET", "/review", undefined, anyLead],
  ["POST", "/deliverables", dl, leads1], ["POST", "/deliverables", { ...dl, subteamId: "s2" }, ["lead2", "root"]], ["POST", "/deliverables", { ...dl, subteamId: null }, admin], ["PUT", "/deliverables/d1", { ...dl, title: "D1", published: true }, leads1, "/deliverables/:id"],
  ["POST", "/submissions/sb_ann/review", { score: 4, feedback: "ok", reopen: true }, leads1, "/submissions/:id/review"], ["POST", "/submissions/sb_lead/review", { score: 5, feedback: "ok", reopen: true }, ["lead1b", ...board], "/submissions/:id/review"],
  ["GET", `/present/s1/${week}`, undefined, read1, "/present/:subteamId/:week"], ["PUT", "/present/s1/order", { ids: ["sb_ann"] }, leads1, "/present/:subteamId/order"], ["GET", `/exports/week-manifest?week=${week}`, undefined, admin, "/exports/week-manifest"],
  // Onboarding: nEWBs and the people who run it
  ["GET", "/onboarding/projects", undefined, onboard], ["GET", "/onboarding/projects/pj", undefined, onboard, "/onboarding/projects/:id"], ["GET", "/onboarding/projects/pj_draft", undefined, anyLead, "/onboarding/projects/:id"],
  ["PUT", "/onboarding/projects/pj", { title: "Dam", brief: "", published: true, phases: [] }, runs, "/onboarding/projects/:id"], ["GET", "/onboarding/candidates", undefined, runs], ["POST", "/onboarding/balance", { count: 2 }, runs],
  ["PUT", "/onboarding/projects/pj_draft/groups", { groups: [] }, runs, "/onboarding/projects/:id/groups"], ["GET", "/onboarding/projects/pj/present", undefined, anyLead, "/onboarding/projects/:id/present"],
  ["GET", "/onboarding/groups/gr/updates", undefined, onboard, "/onboarding/groups/:id/updates"], ["POST", "/onboarding/updates/gu/comments", { body: "hi" }, runs, "/onboarding/updates/:id/comments"],
  ["GET", "/checklists?subteamId=s1", undefined, ["newbie", ...read1], "/checklists"], ["PUT", "/checklists/s2", { items: [] }, ["lead2", "root"], "/checklists/:subteamId"], ["PUT", "/checklist-items/ci/signoff/newbie", { done: true }, leads1, "/checklist-items/:id/signoff/:memberId"],
  // Development and tasks
  ["GET", "/development", undefined, "all"], ["PUT", "/reflections/rf/form", { title: "Goals", prompts: ["Why?"], dueAt: now }, admin, "/reflections/:id/form"],
  ["POST", "/development/ann/presentations", { title: "t", kind: "workshop", givenOn: week, score: 5 }, leads1, "/development/:id/presentations"], ["POST", "/development/ann/notes", { body: "b", metOn: week, share: false }, leads1, "/development/:id/notes"], ["PUT", "/notes/n_private/share", { share: false }, ["lead1", "root"], "/notes/:id/share"],
  ["GET", "/tasks", undefined, "all"], ["GET", "/tasks/team/subteam/s1", undefined, leads1, "/tasks/team/:kind/:teamId"], ["GET", "/tasks/team/subteam/s2", undefined, ["lead2", "root"], "/tasks/team/:kind/:teamId"], ["GET", "/tasks/team/exec/x1", undefined, ["lead1", ...exec1], "/tasks/team/:kind/:teamId"],
  ["POST", "/tasks/team/subteam/s1", task("ann"), leads1, "/tasks/team/:kind/:teamId"], ["POST", "/tasks/team/subteam/s2", task("duo"), ["lead2", "root"], "/tasks/team/:kind/:teamId"],
  ["POST", "/tasks/team/exec/x1", task("ann"), ["lead1", ...exec1], "/tasks/team/:kind/:teamId"], ["POST", "/tasks/team/exec/x2", task("bob"), ["lead1b", "lead2", ...board], "/tasks/team/:kind/:teamId"],
  ["PUT", "/tasks/tk", { done: true }, exec1, "/tasks/:id"], ["PUT", "/tasks/tk_own", { done: true }, board, "/tasks/:id"], ["PUT", "/tasks/st", { done: true }, ["ann", ...leads1], "/tasks/:id"],
  // Scores
  ["GET", "/grades", undefined, anyLead], ["GET", "/grades/me", undefined, mem], ["PUT", "/weekly-scores", { memberId: "ann", weekOf: week, score: 4 }, leads1], ["PUT", "/weekly-scores", { memberId: "lead1", weekOf: week, score: 5 }, ["lead1b", ...board]], ["PUT", "/weekly-scores", { memberId: "cat", weekOf: week, score: 4 }, ["lead2", "root"]],
  ["PUT", "/evaluations/ann", { score: 4 }, leads1, "/evaluations/:memberId"], ["PUT", "/evaluations/board", { score: 5 }, ["lead1", "lead1b", "root"], "/evaluations/:memberId"],
  ["GET", "/surveys", undefined, anyLead], ["POST", "/surveys", { title: "s", url: "", dueAt: now }, admin], ["PUT", "/surveys/sv", { title: "s", url: "", dueAt: now }, admin, "/surveys/:id"], ["PUT", "/surveys/sv/marks", { memberIds: ["ann"], completedAt: now - 1000 }, leads1, "/surveys/:id/marks"],
  ["GET", "/exports/gradebook", undefined, admin],
  ["GET", "/canvas", undefined, "all"], ["POST", "/canvas/assignments", { name: "n", dueAt: null, points: 1, url: "" }, admin], ["PUT", "/canvas/assignments/ca", { name: "Attendance", dueAt: null, points: 36, url: "" }, admin, "/canvas/assignments/:id"],
  ["POST", "/canvas/imports", { hasSisUserId: false, columns: [{ header: "Attendance (1)", name: "Attendance", points: 36 }], rows: [] }, admin], ["GET", "/exports/canvas-attendance", undefined, admin],
  // Project tracker: each subteam's own
  ["GET", "/gbody", undefined, board],
  // Slides for a G-Body. Bringing one in and looking through it are in slides.test.ts.
  ["GET", "/meetings/g1/deck", undefined, board, "/meetings/:id/deck"], ["GET", "/meetings/g1/slides", undefined, mem, "/meetings/:id/slides"],
  ["GET", "/progress", undefined, anyLead], ["GET", "/progress/s1", undefined, read1, "/progress/:subteamId"], ["GET", "/progress/s2", undefined, ["lead2", "root"], "/progress/:subteamId"],
  ["PUT", "/progress/s1/snapshot", { ...snap, version: 0 }, leads1, "/progress/:subteamId/snapshot"], ["PUT", `/progress/s1/weeks/${week}`, { ...entry, version: 0 }, leads1, "/progress/:subteamId/weeks/:week"], ["PUT", `/progress/s2/weeks/${week}`, { ...entry, version: 0 }, ["lead2", "root"], "/progress/:subteamId/weeks/:week"],
  // Assigning work
  ["POST", "/deliverables/many", { items: [dl] }, leads1], ["GET", "/deliverables/people/s1", undefined, leads1, "/deliverables/people/:subteamId"], ["GET", `/deliverables/plan/s1/${week}`, undefined, read1, "/deliverables/plan/:subteamId/:week"],
  ["POST", "/deliverables/d1/carry", { weekOf: week, dueAt: now, memberIds: ["ann"] }, leads1, "/deliverables/:id/carry"],
  // Issue tracker: read by s1 and its leads and advisors, changed by s1 (not advisors), set up by its leads
  ["GET", "/tickets", undefined, "all"], ["GET", "/tickets/search?q=Issue", undefined, "all"], ["GET", "/tickets/teams/s1", undefined, on1, "/tickets/teams/:sid"], ["GET", "/tickets/teams/s1/issues", undefined, on1, "/tickets/teams/:sid/issues"],
  ["POST", "/tickets/teams/s1/issues", { title: "t", description: "" }, work1, "/tickets/teams/:sid/issues"], ["PUT", "/tickets/teams/s1/settings", { key: "PM", enabled: true, replacesDeliverables: false, cycleWeeks: 1, cyclePoints: 10 }, leads1, "/tickets/teams/:sid/settings"],
  ["PUT", "/tickets/teams/s1/webhooks/github", { secret: null }, leads1, "/tickets/teams/:sid/webhooks/:kind"], ["PUT", "/tickets/teams/s1/states", { states: ["backlog", "unstarted", "started", "completed", "canceled"].map((type) => ({ name: type, type, color: "#000000" })) }, leads1, "/tickets/teams/:sid/states"],
  ["POST", "/tickets/teams/s1/labels", { name: "new", color: "#000000" }, work1, "/tickets/teams/:sid/labels"], ["PUT", "/tickets/teams/s1/labels/lb1", { name: "bug", color: "#111111" }, work1, "/tickets/teams/:sid/labels/:id"],
  ["POST", "/tickets/teams/s1/templates", tpl, leads1, "/tickets/teams/:sid/templates"], ["PUT", "/tickets/teams/s1/templates/none", tpl, leads1, "/tickets/teams/:sid/templates/:id"], ["DELETE", "/tickets/teams/s1/templates/none", undefined, leads1, "/tickets/teams/:sid/templates/:id"],
  ["POST", "/tickets/teams/s1/views", { name: "v", filters: {}, shared: false }, on1, "/tickets/teams/:sid/views"], ["PUT", "/tickets/teams/s1/views/vw1", { name: "v", filters: {}, shared: true }, leads1, "/tickets/teams/:sid/views/:id"], ["DELETE", "/tickets/views/vw_ann", undefined, ["ann"], "/tickets/views/:id"],
  ["POST", "/tickets/teams/s1/projects", proj, work1, "/tickets/teams/:sid/projects"], ["PUT", "/tickets/teams/s1/projects/pr1", proj, work1, "/tickets/teams/:sid/projects/:id"],
  ["POST", "/tickets/teams/s1/cycles/plan", undefined, leads1, "/tickets/teams/:sid/cycles/plan"], ["POST", "/tickets/teams/s1/cycles", { name: "", startWeek: "2031-01-06", weeks: 1 }, leads1, "/tickets/teams/:sid/cycles"], ["PUT", "/tickets/teams/s1/cycles/cy1", { name: "One", startWeek: week, weeks: 1 }, leads1, "/tickets/teams/:sid/cycles/:id"],
  ["GET", `/tickets/teams/s1/tracker-draft?week=${week}`, undefined, leads1, "/tickets/teams/:sid/tracker-draft"], ["GET", "/tickets/cycles/cy1", undefined, on1, "/tickets/cycles/:id"], ["POST", "/tickets/cycles/cy1/submit", {}, work1, "/tickets/cycles/:id/submit"],
  ["POST", "/tickets/issues/bulk", { ids: ["tk1"], patch: { priority: 1 } }, work1], ["GET", "/tickets/issues/PM-1", undefined, on1, "/tickets/issues/:ref"], ["PATCH", "/tickets/issues/PM-1", { priority: 2 }, work1, "/tickets/issues/:ref"],
  ["POST", "/tickets/issues/PM-2/archive", { archived: false }, ["ann", ...leads1], "/tickets/issues/:ref/archive"], ["POST", "/tickets/issues/PM-1/comments", { body: "hi" }, work1, "/tickets/issues/:ref/comments"], ["PUT", "/tickets/comments/cm1", { body: "edit" }, ["ann"], "/tickets/comments/:id"],
  ["POST", "/tickets/issues/PM-1/relations", { to: "PM-2", kind: "related" }, work1, "/tickets/issues/:ref/relations"], ["POST", "/tickets/issues/PM-1/links", { url: "https://example.com/a", title: "a" }, work1, "/tickets/issues/:ref/links"], ["PUT", "/tickets/issues/PM-1/attachments", { attachments: [] }, work1, "/tickets/issues/:ref/attachments"],
  ["POST", "/tasks/team/exec/x1/many", { items: [task("ann"), task("cat")] }, ["lead1", ...exec1], "/tasks/team/:kind/:teamId/many"], ["POST", "/tasks/team/subteam/s1/many", { items: [task("ann")] }, leads1, "/tasks/team/:kind/:teamId/many"],
  // Account details and semester forms. Leads and advisors never see anyone else's.
  ["GET", "/account", undefined, "all"], ["GET", "/account/calendar", undefined, "all"], ["POST", "/account/calendar/reset", undefined, "all"], ["GET", "/semester-form", undefined, mem], ["PUT", "/semester-form", { answers: BLANK_FORM, submit: false }, mem.filter((w) => w !== "advisor")],
  ["GET", "/member-info", undefined, board], ["GET", "/member-info/ann", undefined, board, "/member-info/:id"], ["GET", "/member-info/export", undefined, board], ["POST", "/member-info/remind", {}, board], ["GET", "/member-info/website/export", undefined, board], ["POST", "/member-info/website/done", { people: [] }, board], ["PUT", "/member-info/links", NO_LINKS, board],
  // Handover notes: only for people with that role, and admins. Moving a role is an admin's job; ann has none to give, so allowed means 409 here.
  ["GET", "/handover", undefined, ["lead1", "lead1b", "lead2", "exec1", "board", "root"]], ["PUT", "/handover/subteam:domestic", { ...notes, version: 0 }, ["lead1", "lead1b", "root"], "/handover/:key"], ["PUT", "/handover/exec:talent", { ...notes, version: 0 }, ["exec1", "root"], "/handover/:key"],
  ["PUT", "/handover/admin", { ...notes, version: 0 }, admin, "/handover/:key"], ["POST", "/handover/move", { from: "ann", to: "bob", roles: [{ role: "subteam_lead", scopeId: "s1" }], keep: false }, admin],
  // Administration
  ["GET", "/roster", undefined, admin], ["POST", "/roster/import", { apply: false, rows: [{ netid: "zz1", name: "Z" }] }, admin], ["PATCH", "/members/ann", { credits: 2 }, admin, "/members/:id"], ["DELETE", "/members/ann", undefined, admin, "/members/:id"], ["PUT", "/flags/canvas", { enabled: true }, admin, "/flags/:key"],
  ["PATCH", "/semesters/sem", { name: "Test Term" }, admin, "/semesters/:id"], ["POST", "/semesters", { name: "n", startsOn: "2030-01-01", endsOn: "2030-05-01" }, admin], ["POST", "/subteams", { name: "Another" }, admin], ["PUT", "/subteams/s2", { name: "Business" }, admin, "/subteams/:id"],
  ["GET", "/audit", undefined, admin], ["GET", "/operations", undefined, admin], ["GET", "/admins", undefined, admin], ["PUT", "/admins/stranger", { grant: false }, admin, "/admins/:netid"], ["GET", "/demo/people", undefined, "all"],
  ["GET", "/me", undefined, "all"], ["GET", "/dashboard", undefined, "all"], ["GET", "/notifications", undefined, "all"],
];
/** Acts only on the caller's own data, or is covered by its own test. */
const ELSEWHERE = new Set(["GET /calendar/:file", "PUT /account", "GET /auth/config", "POST /auth/google", "POST /auth/dev", "POST /auth/logout", "POST /me/semester", "POST /demo", "POST /checkin/claim", "POST /checkin/confirm", "POST /ops/backup-report", "POST /uploads", "PUT /uploads/:id/parts/:n",
  "PUT /deliverables/:id/submission", "POST /excuses", "POST /excuses/:id/withdraw", "PUT /meetings/:id/makeup", "PUT /meetings/:id/deck", "PATCH /meetings/:id/deck", "DELETE /meetings/:id/deck", "POST /meetings/:id/slides/seen", "GET /meetings/google/:doc/:type", "PUT /onboarding/groups/:id/updates/:week", "PUT /checklist-items/:id", "PUT /reflections/:id/response", "PUT /canvas/assignments/:id/self-report", "POST /notifications/read", "POST /semesters/:id/activate", "DELETE /tasks/:id",
  // Issue tracker: removals that only work once, the Linear import (it calls Linear), and the signed webhooks. In tickets.test.ts and security.test.ts.
  "DELETE /deliverables/:id", "DELETE /tickets/teams/:sid/labels/:id", "DELETE /tickets/teams/:sid/projects/:id", "DELETE /tickets/comments/:id", "DELETE /tickets/relations/:id", "DELETE /tickets/links/:id", "POST /tickets/teams/:sid/import/linear", "POST /hooks/linear/:sid", "POST /hooks/github/:sid"]);

describe("permission matrix", () => {
  for (const [method, path, data, allowed] of CASES) it(`${method} ${path} ${allowed === "all" ? "" : `(${allowed.join(", ")})`}`, async () => {
    for (const who of WHO) {
      const r = await call(who, method, path, data), ok = allowed === "all" || (allowed as readonly string[]).includes(who);
      if (ok) expect([200, 206, 400, 409], `${who} should be allowed: ${JSON.stringify(r.body).slice(0, 200)}`).toContain(r.status);
      else expect([403, 404], `${who} must be refused but got ${r.status}`).toContain(r.status);
      if (ok && r.status === 400) expect(path, JSON.stringify(r.body)).toBe("/exports/canvas-attendance");
    }
  });
  it("covers every route", () => {
    const tested = new Set(CASES.map(([m, p, , , route]) => `${m} ${route ?? p.split("?")[0]}`));
    const missing = app.routes.filter((r) => r.method !== "ALL").map((r) => `${r.method} ${r.path.replace(/^\/api/, "")}`).filter((r) => !tested.has(r) && !ELSEWHERE.has(r));
    expect([...new Set(missing)]).toEqual([]);
  });
  it("needs a session for everything", async () => { for (const [m, p] of CASES) expect((await raw(m, p, { headers: { origin: ORIGIN, "x-ewb": "1" } })).status, p).toBe(401); });
});

describe("what people see inside allowed pages", () => {
  it("shows subteam-mates the work, never the score, feedback, lateness or drafts", async () => {
    const r = await call("bob", "GET", "/deliverables/d1"), text = JSON.stringify(r.body);
    expect(text).toContain("my work"); expect(text).not.toContain("secret feedback"); expect(r.body.review).toEqual([]);
    expect(r.body.shared.every((s: object) => Object.keys(s).sort().join() === "attachments,name,notes")).toBe(true);
    expect(JSON.stringify((await call("ann", "GET", "/deliverables/d1")).body)).not.toContain("unfinished");
  });
  it("keeps private notes from the member but shows shared ones", async () => {
    const own = JSON.stringify((await call("ann", "GET", "/development/me")).body);
    expect(own).toContain("shared note"); expect(own).not.toContain("private note");
    expect(JSON.stringify((await call("lead1", "GET", "/development/ann")).body)).toContain("private note");
  });
  it("gives excuse reasons only to the people who decide them", async () => {
    const ids = async (w: string) => (await call(w, "GET", "/excuses?all=1")).body.map((e: { id: string }) => e.id).sort();
    expect(await ids("lead2")).toEqual([]); expect(await ids("lead1b")).toEqual(["e_ann_sub", "e_lead_sub"]); expect(await ids("exec1")).toEqual(["e_exec"]);
    expect(JSON.stringify((await call("lead1", "GET", "/attendance/member/ann")).body)).not.toContain("private reason");
  });
  it("limits lists to the caller's scope", async () => {
    const names = async (w: string, p: string, f: (b: any) => any[]) => f((await call(w, "GET", p)).body).map((x) => x.id ?? x.member?.id).sort();
    expect(await names("lead2", "/grades", (b) => b.rows)).toEqual(["board2", "cat", "duo", "exec1", "lead2"]);
    expect(await names("ann", "/development", (b) => b)).toEqual([]);
    expect((await call("ann", "GET", "/canvas")).body.members).toEqual([]);
    expect((await call("lead2", "GET", "/canvas")).body.members.map((m: { id: string }) => m.id).sort()).toEqual(["board2", "cat", "duo", "exec1", "lead2"]);
    const own = (await call("ann", "GET", "/dashboard")).body; expect(own.lead).toBeNull();
  });
  it("keeps team-wide deliverables and the review queue inside each subteam", async () => {
    await db.insert(t.deliverables).values({ id: "d_all", semesterId: "sem", subteamId: null, title: "Everyone", kind: "other", weekOf: "2026-01-05", dueAt: now + HOUR, points: 5 });
    await db.insert(t.submissions).values([{ id: "sa", deliverableId: "d_all", memberId: "ann", notes: "s1 work", status: "submitted", submittedAt: now }, { id: "sc", deliverableId: "d_all", memberId: "cat", notes: "s2 work", status: "submitted", submittedAt: now }]);
    const see = async (w: string) => { const s = JSON.stringify((await call(w, "GET", "/deliverables/d_all")).body); return [s.includes("s1 work"), s.includes("s2 work")]; };
    expect(await see("bob")).toEqual([true, false]); expect(await see("exec1")).toEqual([false, true]); expect(await see("lead2")).toEqual([false, true]); expect(await see("board")).toEqual([true, false]); expect(await see("root")).toEqual([true, true]);
    const queue = async (w: string) => (await call(w, "GET", "/review")).body.map((x: { id: string }) => x.id); expect(await queue("lead2")).toEqual(["sc"]); expect(await queue("lead1")).not.toContain("sc"); expect(await queue("lead1")).not.toContain("sb_lead");
    expect((await call("lead2", "GET", "/attendance/at-risk")).body.every((m: { subteam: string }) => m.subteam === "Business")).toBe(true);
    expect((await call("lead2", "GET", "/surveys")).body.members.map((m: { id: string }) => m.id)).not.toContain("ann");
  });
  it("won't attach someone else's file", async () => { expect((await call("bob", "PUT", "/deliverables/d1/submission", { ...att, attachments: [{ fileId: "f_ann" }] })).status).toBe(403); });
  it("gives someone on two subteams both, and nobody else either", async () => {
    await db.insert(t.deliverables).values({ id: "d2", semesterId: "sem", subteamId: "s2", title: "D2", kind: "weekly", weekOf: "2026-01-05", dueAt: now + HOUR, points: 5, published: true });
    const work = async (w: string) => (await call(w, "GET", "/deliverables")).body.map((d: { id: string }) => d.id);
    expect(await work("duo")).toEqual(expect.arrayContaining(["d1", "d2"])); for (const w of ["ann", "board"]) { expect(await work(w)).not.toContain("d2"); expect((await call(w, "GET", "/deliverables/d2")).status).toBe(404); }
    const me = (await call("duo", "GET", "/me")).body.user; expect(me).toMatchObject({ subteamIds: ["s1", "s2"], oversees: false, isStaff: false, canOnboard: false });
    expect((await call("board", "GET", "/me")).body.user).toMatchObject({ isStaff: false, seesAll: false, isBoard: true, leadOf: ["s1"], readOf: ["s1"], execAssign: expect.arrayContaining(["x1", "x2"]) });
    expect((await call("root", "GET", "/me")).body.user).toMatchObject({ isStaff: true, seesAll: true });
  });
  it("shows a task to the person it's for, and to the people who run the team", async () => {
    const tasks = async (w: string) => (await call(w, "GET", "/tasks")).body.map((x: { title: string }) => x.title), team = async (w: string, p: string) => (await call(w, "GET", `/tasks/team/${p}`)).body.tasks.map((x: { title: string }) => x.title);
    expect((await call("lead1", "POST", "/tasks/team/subteam/s1", { memberIds: ["bob", "duo"], title: "Order pipe", details: "Two lengths", dueAt: now + HOUR })).status).toBe(200);
    expect(await tasks("bob")).toContain("Order pipe"); expect(await tasks("duo")).toContain("Order pipe"); expect(await tasks("cat")).not.toContain("Order pipe");
    const dash = (await call("bob", "GET", "/dashboard")).body.due.map((x: { title: string }) => x.title); expect(dash).toContain("Order pipe");
    expect((await call("bob", "GET", "/notifications")).body.items.map((x: { title: string }) => x.title)).toContain("New task: Order pipe");
    // Only people on the team can be given its work.
    expect((await call("lead1", "POST", "/tasks/team/subteam/s1", { memberIds: ["cat"], title: "No", details: "", dueAt: null })).status).toBe(400);
    // A subteam lead on an exec team sees and finishes only what they assigned there.
    await call("lead1", "POST", "/tasks/team/exec/x1", { memberIds: ["cat"], title: "Book the room", details: "", dueAt: null }); await call("exec1", "POST", "/tasks/team/exec/x1", { memberIds: ["cat"], title: "From the exec lead", details: "", dueAt: null });
    expect(await team("lead1", "exec/x1")).toContain("Book the room"); expect(await team("lead1", "exec/x1")).not.toContain("From the exec lead"); expect(await team("exec1", "exec/x1")).toEqual(expect.arrayContaining(["Book the room", "From the exec lead"]));
    const mine = (await call("cat", "GET", "/tasks")).body.find((x: { title: string }) => x.title === "Book the room"); expect(mine.canFinish).toBe(false);
    expect((await call("cat", "PUT", `/tasks/${mine.id}`, { done: true })).status).toBe(403); expect((await call("lead1", "PUT", `/tasks/${mine.id}`, { done: true })).status).toBe(200);
  });
  it("lets the people who assign remove a task, and nobody else", async () => {
    for (const w of ["ann", "bob", "lead2", "exec1", "advisor"]) expect([403, 404], w).toContain((await call(w, "DELETE", "/tasks/st_drop")).status);
    expect((await call("lead1b", "DELETE", "/tasks/st_drop")).status).toBe(200); expect((await call("ann", "GET", "/tasks")).body.map((x: { id: string }) => x.id)).not.toContain("st_drop");
  });
  it("won't let a lead change roles or an E-Board member change their own", async () => {
    expect((await call("lead1", "PATCH", "/members/lead1", { roles: [{ role: "eboard" }] })).status).toBe(403);
    expect((await call("board", "PATCH", "/members/board", { roles: [{ role: "eboard" }] })).status).toBe(403); expect((await call("board", "PATCH", "/members/ann", { isNew: true })).status).toBe(403);
    expect((await call("board", "PUT", "/admins/board", { grant: true })).status).toBe(403);
  });
  it("uses the login to pick the person, so a session can't be swapped", async () => { expect((await call("ann", "GET", "/me")).body.user.memberId).toBe("ann"); expect(await login("ann")).not.toBe(await login("bob")); });
});
