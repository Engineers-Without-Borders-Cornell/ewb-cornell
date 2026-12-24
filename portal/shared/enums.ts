export const ROLES = ["member", "subteam_lead", "exec_lead", "eboard", "advisor"] as const;
export type Role = (typeof ROLES)[number];
export const COURSES = ["3400", "1400", "none"] as const;
export type Course = (typeof COURSES)[number];
export const MEETING_KINDS = ["gbody", "subteam", "lead", "exec"] as const;
export type MeetingKind = (typeof MEETING_KINDS)[number];
export const KIND_LABEL: Record<MeetingKind, string> = {
  gbody: "G-Body", subteam: "Subteam meetings", lead: "Lead meetings", exec: "Exec team meetings",
};
export const ATTENDANCE = ["present", "late", "absent", "pending", "excused"] as const;
export type AttendanceStatus = (typeof ATTENDANCE)[number];
export const EXCUSE_CATEGORIES = ["illness", "family", "interview", "other"] as const;
export const EXCUSE_LABEL: Record<(typeof EXCUSE_CATEGORIES)[number], string> = {
  illness: "Illness", family: "Family emergency", interview: "Interview that couldn't be moved", other: "Other",
};
export const DELIVERABLE_KINDS = ["weekly", "midterm", "final", "presentation", "other"] as const;
export const FLAGS = {
  attendance: "Attendance and check-in",
  geofence: "Location check at check-in",
  deliverables: "Deliverables",
  onboarding: "Onboarding projects and checklists",
  development: "Reflections, presentations, notes and tasks",
  canvas: "Canvas checklist",
  gradebook: "Gradebook for leads, E-Board and admins",
  member_grades: "Members can see their own computed standing",
  tickets: "Issue tracker for subteams that turn it on",
  semester_form: "First sign-in setup and beginning-of-semester form",
} as const;
export type Flag = keyof typeof FLAGS;
export const FLAG_DEFAULTS: Record<Flag, boolean> = {
  attendance: true, geofence: false, deliverables: true, onboarding: true,
  development: true, canvas: true, gradebook: true, member_grades: true, tickets: true, semester_form: true,
};
export const SUBTEAMS = ["Business", "Domestic", "International", "Software Development", "Digital Agriculture"];
export const EXEC_TEAMS = ["Talent", "External Communications", "Internal Management", "Finance"];
export const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
