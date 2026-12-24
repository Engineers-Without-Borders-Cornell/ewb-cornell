import { z } from "zod";
import { FormLinks } from "./forms.ts";

/** Per-semester settings. Defaults come from the Fall 2026 syllabus. Everything here is editable by E-Board. */
export const Settings = z.object({
  attendance: z.object({
    limits: z.object({ gbody: z.number().int().min(0), subteam: z.number().int().min(0), lead: z.number().int().min(0), exec: z.number().int().min(0) }),
    opensBeforeMin: z.number().int().min(0).max(120),
    lateAfterMin: z.number().int().min(0).max(240),
    /** Syllabus: leads who are more than 15 minutes late lose that subteam meeting's points. */
    leadsLosePointsWhenLate: z.boolean(),
  }),
  grading: z.object({
    passPercent: z.number().min(0).max(100),
    requireExecTeam: z.boolean(),
    weights: z.object({
      gbody: z.number().min(0), subteam: z.number().min(0), participation: z.number().min(0), surveys: z.number().min(0),
      evaluations: z.number().min(0), reflections: z.number().min(0), deliverables: z.number().min(0),
    }),
    /** Parts of "deliverables". They are scaled to that category's weight, because the syllabus parts sum to 55, not 50. */
    deliverableParts: z.object({ quality: z.number().min(0), responsiveness: z.number().min(0), presentations: z.number().min(0), effort: z.number().min(0) }),
    /** Share of a lead's subteam-attendance points that comes from lead meetings. */
    leadMeetingShare: z.number().min(0).max(1),
    /** Share of participation points that comes from exec-meeting attendance; the rest is tasks. */
    execAttendanceShare: z.number().min(0).max(1),
    effort: z.object({ fullAverage: z.number().min(1).max(5), requireFive: z.boolean(), capWithoutFive: z.number().min(0).max(1) }),
    latePerDay: z.number().min(0),
    surveyLateHours: z.number().min(0),
    surveyLateCredit: z.number().min(0).max(1),
  }),
  notifications: z.object({ email: z.boolean(), slack: z.boolean() }),
  /** Folders and pages the beginning-of-semester form sends people to. Missing until E-Board adds them. */
  formLinks: FormLinks.optional(),
});
export type Settings = z.infer<typeof Settings>;

export const DEFAULT_SETTINGS: Settings = {
  attendance: { limits: { gbody: 4, subteam: 3, lead: 2, exec: 3 }, opensBeforeMin: 10, lateAfterMin: 15, leadsLosePointsWhenLate: true },
  grading: {
    passPercent: 90, requireExecTeam: true,
    weights: { gbody: 15, subteam: 15, participation: 6, surveys: 4, evaluations: 5, reflections: 5, deliverables: 50 },
    deliverableParts: { quality: 25, responsiveness: 15, presentations: 5, effort: 10 },
    leadMeetingShare: 0.5, execAttendanceShare: 0.5,
    effort: { fullAverage: 4, requireFive: true, capWithoutFive: 0.9 },
    latePerDay: 1, surveyLateHours: 48, surveyLateCredit: 0.5,
  },
  notifications: { email: false, slack: false },
};
