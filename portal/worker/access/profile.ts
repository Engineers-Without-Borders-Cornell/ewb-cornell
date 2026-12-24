import { and, desc, eq, isNotNull, ne, sql } from "drizzle-orm";
import { toCsv } from "../../shared/csv.ts";
import { BLANK_FORM, BLANK_PROFILE, CARRIED, ENROLLMENT, type FormAnswers, type FormLinks, formProblems, linkedInUrl, type Profile, profileProblems } from "../../shared/forms.ts";
import { etDate } from "../../shared/time.ts";
import { rawStmt, runAll } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { bad, conflict, forbidden, notFound } from "../lib/http.ts";
import { notifyFrom } from "../lib/notify.ts";
import { audit, type Ctx, requireBoard, requireMember } from "./context.ts";
import { notAdvisor } from "./scope.ts";

const P = t.profiles, F = t.semesterForms;
/** The columns a person fills in, without the ones the portal keeps. */
const asProfile = (r: typeof P.$inferSelect | undefined): Profile | null => r ? { cornellId: r.cornellId, phone: r.phone, otherContact: r.otherContact, major: r.major, gradYear: r.gradYear, birthday: r.birthday } : null;

/** What the first sign-in still has to ask. Null for anyone who isn't asked: advisors, people who aren't on the roster, and anyone looking at a past or unopened semester. */
export async function setupOf(c: Ctx) {
  const u = c.user;
  if (!u.memberId || u.isAdvisor || !c.flags.semester_form || !(c.semester.status === "active" || c.semester.isDemo)) return null;
  const [p, f] = await c.db.batch([c.db.select({ x: P.personId }).from(P).where(eq(P.personId, u.personId)), c.db.select({ at: F.submittedAt }).from(F).where(eq(F.memberId, u.memberId))]);
  return { account: p.length > 0, form: !!f[0]?.at };
}

/* ---------- Your own ---------- */

export async function myAccount(c: Ctx) {
  const [[who], [row]] = await c.db.batch([c.db.select({ name: t.people.name, netid: t.people.netid, email: t.people.loginEmail }).from(t.people).where(eq(t.people.id, c.user.personId)), c.db.select().from(P).where(eq(P.personId, c.user.personId))]);
  return { ...who!, profile: asProfile(row) ?? BLANK_PROFILE, updatedAt: row?.updatedAt ?? null };
}
export async function saveAccount(c: Ctx, v: Profile) {
  const wrong = Object.values(profileProblems(v))[0];
  if (wrong) throw bad(wrong);
  if (v.birthday && (v.birthday > etDate(c.now) || v.birthday < "1900-01-01")) throw bad("Check your birthday.");
  const [was] = await c.db.select().from(P).where(eq(P.personId, c.user.personId)), row = { ...v, updatedAt: c.now }, before = asProfile(was) ?? BLANK_PROFILE;
  await runAll(c.db, [
    c.db.insert(P).values({ personId: c.user.personId, ...row }).onConflictDoUpdate({ target: P.personId, set: row }),
    // The audit log can't be edited, so it says which details changed and never what they are.
    audit(c, { action: "account.update", entityType: "person", entityId: c.user.personId, subject: c.user.memberId, after: { changed: (Object.keys(v) as (keyof Profile)[]).filter((k) => v[k] !== before[k]) } }),
  ]);
}

/** Someone's form this semester. A new one starts with what the roster knows and what they wrote last time. */
export async function myForm(c: Ctx) {
  const memberId = requireMember(c), [[row], [last], teams] = await c.db.batch([
    c.db.select().from(F).where(eq(F.memberId, memberId)),
    c.db.select({ answers: F.answers }).from(F).innerJoin(t.members, eq(t.members.id, F.memberId)).innerJoin(t.semesters, eq(t.semesters.id, t.members.semesterId))
      .where(and(eq(t.members.personId, c.user.personId), ne(t.members.id, memberId), isNotNull(F.submittedAt))).orderBy(desc(t.semesters.startsOn)).limit(1),
    c.db.select({ id: t.subteams.id, name: t.subteams.name }).from(t.subteams).where(eq(t.subteams.semesterId, c.semester.id)),
  ]);
  if (row) return { answers: { ...BLANK_FORM, ...row.answers }, submittedAt: row.submittedAt, updatedAt: row.updatedAt, carried: false };
  const u = c.user, answers: FormAnswers = { ...BLANK_FORM, subteam: teams.find((s) => s.id === u.subteamId)?.name ?? "", role: u.leadRoles.length ? "Subteam Lead" : u.title ?? "Member" };
  for (const k of CARRIED) answers[k] = last?.answers[k] ?? "";
  return { answers, submittedAt: null, updatedAt: null, carried: !!last };
}
export async function saveForm(c: Ctx, v: FormAnswers, submit: boolean) {
  const memberId = requireMember(c), [was] = await c.db.select({ at: F.submittedAt }).from(F).where(eq(F.memberId, memberId));
  if (c.user.isAdvisor) throw forbidden("Advisors don't fill this in.");
  if (submit) { const wrong = Object.values(formProblems(v))[0]; if (wrong) throw bad(wrong); }
  else if (was?.at) throw conflict("You've already sent this form. Send it again to save your changes.");
  // Credits only mean something for ENGRG 3400.
  const answers = { ...v, linkedin: linkedInUrl(v.linkedin) ?? v.linkedin, ...(v.enrollment === "3400" ? {} : { enrolled: "" as const, credits: null }) }, row = { answers, submittedAt: submit ? was?.at ?? c.now : null, updatedAt: c.now };
  await runAll(c.db, [
    c.db.insert(F).values({ memberId, ...row }).onConflictDoUpdate({ target: F.memberId, set: row }),
    submit && audit(c, { action: "form.submit", entityType: "semester_form", entityId: memberId, subject: memberId, after: { enrollment: answers.enrollment, credits: answers.credits } }),
  ]);
}

/* ---------- E-Board ---------- */

const asked = (c: Ctx) => and(eq(t.members.semesterId, c.semester.id), eq(t.members.active, true), notAdvisor);
const everyone = (c: Ctx) => c.db.select({ id: t.members.id, name: t.people.name, netid: t.people.netid, email: t.people.loginEmail, subteam: t.subteams.name, course: t.members.course, credits: t.members.credits, profile: P, answers: F.answers, submittedAt: F.submittedAt })
  .from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).leftJoin(t.subteams, eq(t.subteams.id, t.members.subteamId)).leftJoin(P, eq(P.personId, t.members.personId)).leftJoin(F, eq(F.memberId, t.members.id)).where(asked(c)).orderBy(t.people.name);

/** Who has filled in what. The answers themselves are fetched one person at a time. */
export async function memberInfo(c: Ctx) {
  requireBoard(c);
  return (await everyone(c)).map((r) => ({ id: r.id, name: r.name, netid: r.netid, subteam: r.subteam, course: r.course, credits: r.credits, account: !!r.profile, submittedAt: r.submittedAt,
    // An unsent form is still theirs, so its answers stay private.
    enrollment: r.submittedAt ? r.answers!.enrollment : "", enrolled: r.submittedAt ? r.answers!.enrolled : "", formCredits: r.submittedAt ? r.answers!.credits : null }));
}
export async function memberInfoFor(c: Ctx, id: string) {
  requireBoard(c);
  const r = (await everyone(c)).find((x) => x.id === id);
  if (!r) throw notFound("That member");
  return { name: r.name, netid: r.netid, email: r.email, subteam: r.subteam, profile: asProfile(r.profile ?? undefined), answers: r.submittedAt ? r.answers : null, submittedAt: r.submittedAt };
}
/** Once a day at most for each person, however often it's pressed. */
export async function remindMissing(c: Ctx) {
  requireBoard(c);
  const left = (await everyone(c)).filter((r) => !r.profile || !r.submittedAt).map((r) => r.id);
  if (left.length) await runAll(c.db, [notifyFrom(c.db, c.now, sql`select value, 'form', 'Please fill in your beginning-of-semester form', '/semester-form', ${`form:${etDate(c.now)}`} from json_each(${JSON.stringify(left)})`)]);
  return { people: left.length };
}
export async function saveFormLinks(c: Ctx, formLinks: FormLinks) {
  requireBoard(c);
  await runAll(c.db, [
    rawStmt(c.db, sql`update semesters set settings = json_set(settings, '$.formLinks', json(${JSON.stringify(formLinks)})) where id = ${c.semester.id}`),
    audit(c, { action: "form.links", entityType: "semester", entityId: c.semester.id, before: c.semester.settings.formLinks ?? null, after: formLinks }),
  ]);
}
export async function exportMemberInfo(c: Ctx) {
  requireBoard(c);
  const rows = await everyone(c), soon = (v: string) => (v === "yes" ? "Yes" : v === "soon" ? "Not yet" : "");
  await runAll(c.db, [audit(c, { action: "form.export", entityType: "semester", entityId: c.semester.id, after: { people: rows.length } })]);
  return { filename: `member-info-${c.semester.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-$/, "")}-${etDate(c.now)}.csv`, csv: toCsv([
    ["Name", "NetID", "Email", "Cornell ID", "Phone", "Other contact info", "Major", "Graduation year", "Birthday", "Form sent", "Enrollment", "Enrolled already", "Credits", "Subteam", "Role", "Hometown", "Campus involvements", "Professional experience", "Interests", "LinkedIn", "Headshot uploaded", "Goals", "What has worked", "What should be different", "Resume uploaded", "Safety modules done", "Social ideas"],
    ...rows.map((r) => { const p = r.profile, a = r.submittedAt ? r.answers : null; return [r.name, r.netid, r.email, p?.cornellId, p?.phone.replace(/^\+1[\s.-]*/, ""), p?.otherContact, p?.major, p?.gradYear, p?.birthday, r.submittedAt ? etDate(r.submittedAt) : "", a?.enrollment ? ENROLLMENT[a.enrollment] : "", soon(a?.enrolled ?? ""), a?.credits, a?.subteam ?? r.subteam, a?.role, a?.hometown, a?.involvements, a?.experience, a?.interests, a?.linkedin, a ? "Yes" : "", a?.goals, a?.worked, a?.different, soon(a?.resume ?? ""), a ? "Yes" : "", a?.social]; }),
  ]) };
}
