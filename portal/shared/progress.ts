import { addDays, etToMs, weekOf } from "./time.ts";

/** The project tracker's questions, in the order of the Google Doc it replaces. */
export const SNAPSHOT = [["project", "Project name"], ["partners", "Community partners"], ["goal", "Project goal"], ["phase", "Current phase"], ["mentor", "Faculty or professional mentor"], ["milestone", "Next major milestone"]] as const;
export type SnapshotKey = (typeof SNAPSHOT)[number][0];
export const SECTIONS = [
  ["summary", "Summary", "Two or three sentences a G-Body member would understand."],
  ["did", "What we did", "One item per line works best on the slide."],
  ["wentWell", "What went well", ""],
  ["difficult", "What was difficult", "Anything that didn't go to plan. E-Board reads this to see how to help, and it's left off the slide unless you add it."],
  ["decisions", "Decisions made", ""],
  ["nextActions", "Action items for next week", "Who is doing what."],
  ["lookingAhead", "Looking ahead", ""],
] as const;
export type SectionKey = (typeof SECTIONS)[number][0];

/** Saturday 11:59 PM, New York time, in the week that starts on this Monday. */
export const progressDue = (week: string) => etToMs(`${addDays(week, 5)}T23:59`);
const md = (d: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(Date.parse(`${d}T00:00:00Z`));
export const weekRange = (week: string) => `${md(week)} to ${md(addDays(week, 5))}`;
/** Counts from the semester's first week. A week before that has no number. */
export const weekName = (week: string, startsOn: string) => { const n = Math.round((Date.parse(week) - Date.parse(weekOf(startsOn))) / 604_800_000) + 1; return n > 0 ? `Week ${n}` : "Before the semester"; };
