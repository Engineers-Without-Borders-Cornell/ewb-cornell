import type { Me } from "./types.ts";

/**
 * Who sees which page. The menu, the Manage page and the walkthrough all read these two lists, so they always agree.
 * A page added here needs its own entry in walkthrough.ts, or the types won't check.
 */
export type Path =
  | "/" | "/attendance" | "/work" | "/tasks" | "/issues" | "/canvas" | "/onboarding/team" | "/onboarding/subteam" | "/grades" | "/development" | "/account" | "/semester-form" | "/calendar"
  | "/lead/progress" | "/lead/tasks" | "/lead/slides" | "/lead/gbody" | "/lead/present" | "/lead/attendance" | "/work?assign=1" | "/work/plan" | "/lead/review" | "/lead/members" | "/lead/scores" | "/lead/surveys" | "/lead/info" | "/lead/handover"
  | "/admin/at-risk" | "/admin/roster" | "/admin/semester" | "/admin/operations" | "/admin/audit";
type Item = readonly [to: Path, label: string, show: boolean];

/** The five places a member goes. Anything that belongs together is a tab inside one of them. */
export const places = (me: Me): { label: string; data?: string; tabs: Item[] }[] => {
  const u = me.user, f = me.flags, own = !!u.memberId && !u.isAdvisor;
  return ([
    { label: "Home", data: "/dashboard", tabs: [["/", "Home", true]] },
    { label: "Attendance", data: "/attendance/me", tabs: [["/attendance", "Attendance", f.attendance && own]] },
    { label: "Work", data: "/deliverables", tabs: [["/work", "Deliverables", f.deliverables], ["/tasks", "Tasks", f.development && own], ["/issues", "Issues", f.tickets && (u.subteamIds.length > 0 || u.seesAll || u.leadOf.length > 0 || u.readOf.length > 0)], ["/canvas", "Canvas", f.canvas]] },
    { label: "Onboarding", tabs: [["/onboarding/team", "Team project", f.onboarding && u.canOnboard], ["/onboarding/subteam", "Subteam checklist", f.onboarding && u.canOnboard && (u.subteamIds.length > 0 || u.seesAll)]] },
    { label: "Standing", tabs: [["/grades", "Standing", own], ["/development", "Development", f.development && own]] },
  ] as { label: string; data?: string; tabs: Item[] }[]).map((p) => ({ ...p, tabs: p.tabs.filter((t) => t[2]) })).filter((p) => p.tabs.length);
};
/** Under someone's own name, rather than in the menu. */
export const yours = (me: Me): { label: string; data?: string; tabs: Item[] } => {
  const form = !!me.user.memberId && !me.user.isAdvisor && me.flags.semester_form;
  return { label: "Your account", tabs: ([["/account", "Manage account", true], ["/semester-form", "Semester form", form], ["/calendar", "Calendar", true]] as Item[]).filter((t) => t[2]) };
};
/** What leads, E-Board and admins run. Listed on one page so it never crowds the menu. */
export const manage = (me: Me) => {
  const u = me.user, f = me.flags, lead = u.isLead || u.seesAll, reads = u.oversees, meets = u.isBoard || reads || u.execLeadOf.length > 0;
  return ([
    ["Your team", [["/lead/progress", "Project tracker", "The weekly snapshot, due Saturdays at 11:59 PM", lead], ["/lead/tasks", "Assign tasks", "Give subteam and exec team work to people", f.development && (lead || u.execAssign.length > 0)], ["/lead/slides", "Subteam Slide Generator for GBody", "Turn a week into a PowerPoint slide", lead], ["/lead/gbody", "GBody Slide Generator", "Make the whole G-Body deck for Google Slides", u.isBoard], ["/lead/present", "Present GBody Slides", "Your Google Slides with live check-in on them, and slides for people who missed it", f.attendance && u.isBoard], ["/lead/attendance", "Meetings", "Run check-in, decide excuses, see who came", f.attendance && meets], ["/work?assign=1", "Assign work", "Give work to your subteam or exec team: everyone, a group, or one person", f.deliverables && (lead || (f.development && u.execAssign.length > 0)) && !me.readOnly], ["/work/plan", "Weekly plan", "Who's doing what this week, carry-overs, and a view to present", f.deliverables && (lead || reads)], ["/lead/review", "Review work", "Submissions waiting for feedback", f.deliverables && lead], ["/lead/members", "Members", "One person's attendance, standing and notes", f.development && reads], ["/lead/scores", "Scores", "Weekly effort and subteam evaluations", f.gradebook && reads], ["/lead/surveys", "Surveys", "Record who finished each one", lead], ["/lead/info", "Member info", "Contact details, semester forms, and who still has to fill them in", f.semester_form && u.isBoard], ["/lead/handover", "Handover", u.isStaff ? "Move roles to new people, and the notes that go with them" : "Notes for whoever has your role next", u.isBoard || u.isLead || u.execLeadOf.length > 0]]],
    ["Admin", [["/admin/at-risk", "At risk", "People close to an absence limit", u.seesAll && f.attendance], ["/admin/roster", "Roster", "Who can sign in, and as what", u.seesAll], ["/admin/semester", "Semester settings", "Dates, rules and what's turned on", u.isStaff], ["/admin/operations", "Exports and backups", "Downloads, storage and the weekly backup", u.seesAll], ["/admin/audit", "Audit log", "Every change, and who made it", u.seesAll]]],
  ] as [string, [Path, string, string, boolean][]][]).map(([t, l]) => [t, l.filter((x) => x[3])] as const).filter(([, l]) => l.length);
};
