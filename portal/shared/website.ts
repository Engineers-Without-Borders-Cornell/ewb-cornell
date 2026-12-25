import { type FormAnswers, linkedInUrl, noLinkedIn, type Profile } from "./forms.ts";

/** One person's profile on ewbcornell.org. A field the website doesn't show is empty. */
export interface SiteProfile { subteam: string; role: string; major: string; gradYear: string; hometown: string; involvements: string; experience: string; interests: string; linkedin: string; /** The picture's address. */ photo: string }
export type SiteKey = keyof SiteProfile;
export const SITE_LABELS: Record<SiteKey, string> = { subteam: "Subteam", role: "Role", major: "Major", gradYear: "Graduation year", hometown: "Hometown", involvements: "Other campus involvements", experience: "Professional experience", interests: "Interests", linkedin: "LinkedIn profile", photo: "Headshot" };
export const SITE_KEYS = Object.keys(SITE_LABELS) as SiteKey[];
/** The ones the semester form asks for as text. Major and graduation year are account details, and the headshot is a file in the Drive. */
export const SITE_ANSWERS = ["subteam", "role", "hometown", "involvements", "experience", "interests", "linkedin"] as const;

const letters = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
/** The website says "Software" and "Digital Agriculture/Internet of Things" where the portal may say "Software Development" and "Digital Agriculture". */
export const sameTeam = (a: string, b: string) => { const x = letters(a), y = letters(b); return !!x && !!y && (x.startsWith(y) || y.startsWith(x)); };
/** "NA" means there's nothing to show, which is the same as leaving it off. */
const tidy = (s: string) => (noLinkedIn(s) ? "" : s.trim().replace(/\s+/g, " "));
const same = (k: SiteKey, a: string, b: string) => k === "subteam" ? sameTeam(a, b) || tidy(a) === tidy(b)
  : k === "linkedin" ? bare(a) === bare(b) : tidy(a) === tidy(b);
const bare = (s: string) => (linkedInUrl(s) ?? "").toLowerCase().replace(/^https:\/\/(www\.)?/, "").replace(/[?#].*$/, "").replace(/\/+$/, "");

/** What the website should say, going by someone's form and account. */
export const siteWanted = (a: FormAnswers, p: Profile | null): SiteProfile => ({
  subteam: a.subteam, role: a.role, major: p?.major ?? "", gradYear: p?.gradYear ?? "", hometown: a.hometown, involvements: tidy(a.involvements) && a.involvements.trim(), experience: tidy(a.experience) && a.experience.trim(), interests: a.interests,
  linkedin: a.linkedinSoon ? "" : linkedInUrl(a.linkedin) ?? "", photo: "",
});
export interface SiteChange { key: SiteKey; was: string; now: string }
export interface SiteStatus { kind: "new" | "updated" | null; changes: SiteChange[] }
/**
 * What E-Board still has to put on the website for one person.
 * `live` is the website now: null if they aren't on it, undefined if it couldn't be read.
 * `posted` is what they and the website last agreed on: the page when they sent the form, or their answers when E-Board marked them done.
 * A field counts only if it differs from both, so E-Board can fix a typo or reword something on the website without it being flagged again.
 */
export function siteStatus(a: FormAnswers, p: Profile | null, live: SiteProfile | null | undefined, posted: SiteProfile | null): SiteStatus {
  const now = siteWanted(a, p), isNew = !live && !posted, changes: SiteChange[] = [];
  for (const k of SITE_KEYS) {
    if (k === "photo") { if (a.headshot) changes.push({ key: k, was: live?.photo ?? "", now: "new" }); continue; }
    // These can be taken off the website. The rest are always filled in, so an empty one only means we don't know it yet.
    if (!now[k] && !(["involvements", "experience", "linkedin"] as SiteKey[]).includes(k)) continue;
    const was = live?.[k] ?? posted?.[k] ?? "";
    if (!same(k, now[k], was) && !(posted && same(k, now[k], posted[k]))) changes.push({ key: k, was, now: now[k] });
  }
  return { kind: isNew ? "new" : changes.length ? "updated" : null, changes };
}
