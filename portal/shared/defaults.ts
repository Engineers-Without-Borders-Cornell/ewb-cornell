import { addDays } from "./time.ts";
/** From the Fall 2026 Canvas course. Due dates are set each semester. */
export const CANVAS_ASSIGNMENTS: [string, number][] = [
  ["Attendance", 36], ["Subteam Evaluations", 4], ["Safety Training for ELL Access", 1], ["Mid-Semester Presentation", 5], ["Attendance & Work Sessions", 1], ["Semester Goals & Beginning of Semester Survey", 4],
  ["Mid-Semester Deliverable", 25], ["Mid-Semester Check-in", 2], ["Final Reflection", 3], ["Final Deliverable", 25], ["[EWB] Fundraising & Outreach", 3],
];
export const REFLECTIONS = [
  { kind: "goals", title: "Semester learning goals", prompts: ["What do you want to learn or get better at this semester?", "What will you contribute to your subteam?", "What support do you need from your leads?"] },
  { kind: "midterm", title: "Mid-semester check-in", prompts: ["What progress have you made on your goals?", "What has been harder than you expected?", "What would you like to change for the rest of the semester?"] },
  { kind: "final", title: "Final reflection", prompts: ["What are you proudest of this semester?", "How did you do against your learning goals?", "What should the team keep doing, and what should it change?"] },
] as const;
/** Placeholder due dates: two weeks in, halfway, and the last day. E-Board adjusts them. */
export function reflectionDates(startsOn: string, endsOn: string): string[] {
  const days = Math.round((Date.parse(endsOn) - Date.parse(startsOn)) / 86_400_000);
  return [addDays(startsOn, 14), addDays(startsOn, Math.round(days / 2)), endsOn].map((d) => `${d}T23:59`);
}
