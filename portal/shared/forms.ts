import { z } from "zod";
import type { Course } from "./enums.ts";

/** What stays the same from semester to semester. It belongs to the person, so it's filled in once and carries over. */
export interface Profile { cornellId: string; phone: string; otherContact: string; major: string; gradYear: string; /** YYYY-MM-DD, or empty. */ birthday: string }
export const BLANK_PROFILE: Profile = { cornellId: "", phone: "", otherContact: "", major: "", gradYear: "", birthday: "" };

/** How someone is taking part this semester. */
export const ENROLLMENT = {
  volunteer: "Volunteering",
  "3400": "Enrolled in ENGRG 3400",
  "1400": "Enrolled in ENGRG 1400",
  ineligible: "Ineligible for ENGRG 1400",
} as const;
export type Enrollment = keyof typeof ENROLLMENT;
/** In the order people read them. An object would list the course numbers first. */
export const ENROLLMENTS: Enrollment[] = ["volunteer", "3400", "1400", "ineligible"];
/** The course the roster should say, or null where E-Board decides. The roster sets how someone is graded, so an answer here never changes it by itself. */
export const courseFor = (e: Enrollment | ""): Course | null => (e === "3400" || e === "1400" ? e : null);

export interface FormAnswers {
  enrollment: Enrollment | ""; /** Only for ENGRG 3400. */ enrolled: "yes" | "soon" | ""; credits: number | null;
  subteam: string; role: string; hometown: string; involvements: string; experience: string; interests: string; linkedin: string; /** "I don't have one yet." */ linkedinSoon: boolean;
  /** Whether the profile on the website is still right. Empty for someone who isn't on it. */ website: "same" | "edit" | ""; /** They uploaded a new headshot. */ headshot: boolean; /** The photo on the website stays. */ keepPhoto: boolean;
  goals: string; worked: string; different: string; resume: "yes" | "soon" | "";
  safety: boolean; social: string;
}
export const BLANK_FORM: FormAnswers = {
  enrollment: "", enrolled: "", credits: null, subteam: "", role: "", hometown: "", involvements: "", experience: "", interests: "", linkedin: "", linkedinSoon: false, website: "", headshot: false, keepPhoto: false,
  goals: "", worked: "", different: "", resume: "", safety: false, social: "",
};
/** Answers worth copying from someone's last form. The rest is asked fresh each semester. */
export const CARRIED = ["hometown", "involvements", "experience", "interests", "linkedin"] as const;

const text = (max: number) => z.string().trim().max(max, `keep this under ${max} characters`);
export const ProfileInput = z.object({ cornellId: text(20), phone: text(40), otherContact: text(300), major: text(120), gradYear: text(40), birthday: z.union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "use YYYY-MM-DD"), z.literal("")]) });
/** Lenient, so a half-finished form can be saved. `formProblems` decides whether it can be sent. */
export const FormInput = z.object({
  enrollment: z.union([z.enum(ENROLLMENTS), z.literal("")]), enrolled: z.enum(["yes", "soon", ""]), credits: z.number().int().min(1).max(3).nullable(),
  subteam: text(80), role: text(120), hometown: text(200), involvements: text(3000), experience: text(3000), interests: text(2000), linkedin: text(500), linkedinSoon: z.boolean().default(false), website: z.enum(["same", "edit", ""]).default(""), headshot: z.boolean(), keepPhoto: z.boolean().default(false),
  goals: text(3000), worked: text(3000), different: text(3000), resume: z.enum(["yes", "soon", ""]), safety: z.boolean(), social: text(3000),
});

export type Problems<T> = Partial<Record<keyof T, string>>;
/** What still has to be filled in, by field. The page and the server both ask this, so they never disagree. Only other contact info and the birthday are optional. */
export function profileProblems(p: Profile): Problems<Profile> {
  const digits = p.phone.replace(/\D/g, "").length, out: Problems<Profile> = {};
  if (!/^\d{7}$/.test(p.cornellId.trim())) out.cornellId = p.cornellId.trim() ? "Your Cornell ID number has 7 digits." : "Enter your Cornell ID number.";
  if (digits < 10 || digits > 15) out.phone = p.phone.trim() ? "Enter the whole number, with its area code." : "Enter your phone number.";
  if (!p.major.trim()) out.major = "Enter your major.";
  if (!p.gradYear.trim()) out.gradYear = "Choose your graduation year.";
  return out;
}
const isLink = (s: string) => /^(https?:\/\/)?([\w-]+\.)*linkedin\.com\/\S+$/i.test(s.trim());
export const noLinkedIn = (s: string) => /^n\/?a$/i.test(s.trim());
/** Turns "linkedin.com/in/me" into a full link. */
export const linkedInUrl = (s: string) => (isLink(s) ? (/^https?:\/\//i.test(s.trim()) ? s.trim().replace(/^http:/i, "https:") : `https://${s.trim()}`) : null);
/** `onSite` is whether they have a profile on the website to look over. */
export function formProblems(f: FormAnswers, onSite = false): Problems<FormAnswers> {
  const out: Problems<FormAnswers> = {}, need = (k: "subteam" | "role" | "hometown" | "involvements" | "experience" | "interests" | "goals" | "worked" | "different", say: string) => { if (!f[k].trim()) out[k] = say; };
  if (!f.enrollment) out.enrollment = "Choose one.";
  if (f.enrollment === "3400") { if (!f.enrolled) out.enrolled = "Choose one."; if (!f.credits) out.credits = "Choose how many credits."; }
  if (onSite && !f.website) out.website = "Choose one.";
  need("subteam", "Choose your subteam."); need("role", "Choose your role."); need("hometown", "Enter your hometown.");
  need("involvements", "Write NA if there's nothing to list."); need("experience", "Write NA if there's nothing to list."); need("interests", "Tell us at least one.");
  if (!f.linkedinSoon && !isLink(f.linkedin)) out.linkedin = f.linkedin.trim() ? "Paste a link to a LinkedIn profile." : "Paste your link, or tick the box below.";
  if (!f.headshot && !f.keepPhoto) out.headshot = "Upload your headshot, then tick this.";
  need("goals", "Tell us what you're hoping for."); need("worked", "Write NA if this is your first semester."); need("different", "Write NA if nothing comes to mind.");
  if (!f.resume) out.resume = "Choose one.";
  if (!f.safety) out.safety = "Finish the two modules, then tick this.";
  return out;
}

/** The parts of the form, in order. Each is one screen. */
export const PARTS: { title: string; fields: (keyof FormAnswers)[] }[] = [
  { title: "Course enrollment", fields: ["enrollment", "enrolled", "credits"] },
  { title: "EWB website", fields: ["website", "subteam", "role", "hometown", "involvements", "experience", "interests", "linkedin", "linkedinSoon", "headshot", "keepPhoto"] },
  { title: "Feedback", fields: ["goals", "worked", "different", "resume"] },
  { title: "ELL access and extras", fields: ["safety", "social"] },
];

/** Links that change each semester. They live in the semester's settings, because this code is public and those folders aren't. */
const link = z.string().trim().max(1000).regex(/^https:\/\/\S+$/, "must start with https://"), maybe = z.union([link, z.literal("")]);
export const FormLinks = z.object({
  pastHeadshots: z.array(z.object({ label: z.string().trim().min(1).max(60), url: link })).max(6),
  headshots: maybe, resumes: maybe, safety: maybe,
});
export type FormLinks = z.infer<typeof FormLinks>;
export const NO_LINKS: FormLinks = { pastHeadshots: [], headshots: "", resumes: "", safety: "" };

const spring = (startsOn: string) => Number(startsOn.slice(5, 7)) < 7, year = (startsOn: string) => Number(startsOn.slice(0, 4));
/** The next four graduating classes. */
export const gradYears = (startsOn: string) => { const y = year(startsOn) + (spring(startsOn) ? 0 : 1); return [0, 1, 2, 3].map((n) => String(y + n)); };
/** "2026-27", which is how Canvas names each year's safety modules. */
export const schoolYear = (startsOn: string) => { const y = year(startsOn) - (spring(startsOn) ? 1 : 0); return `${y}-${String(y + 1).slice(2)}`; };
