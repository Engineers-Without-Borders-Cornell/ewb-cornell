import { and, desc, eq, isNotNull, ne, sql } from "drizzle-orm";
import { toCsv } from "../../shared/csv.ts";
import { BLANK_FORM, BLANK_PROFILE, CARRIED, ENROLLMENT, type FormAnswers, type FormLinks, formProblems, linkedInUrl, noLinkedIn, type Profile, profileProblems } from "../../shared/forms.ts";
import { etDate } from "../../shared/time.ts";
import { SITE_ANSWERS, SITE_LABELS, type SiteProfile, type SiteStatus, sameTeam, siteStatus, siteWanted } from "../../shared/website.ts";
import { rawStmt, runAll } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { bad, conflict, forbidden, notFound } from "../lib/http.ts";
import { notifyFrom } from "../lib/notify.ts";
import { cardFor, websiteCards } from "../lib/website.ts";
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

/* ---------- The website ---------- */

interface Who { netid: string; name: string; isNew: boolean; title: string | null; subteam: string | null; posted?: SiteProfile | null }
/** Looks people up on ewbcornell.org. Gives null for someone who isn't on it, and undefined when it can't be read. The people in demo mode are invented, so they get an invented profile. About half have no photo, so the form's headshot prompt can be tried. */
async function website(c: Ctx): Promise<(w: Who, teams: string[]) => SiteProfile | null | undefined> {
  if (c.semester.isDemo) return (w) => w.posted ?? (w.isNew ? null : { subteam: w.subteam ?? "", role: w.title ?? "Member", major: "Civil Engineering", gradYear: "2028", hometown: "Ithaca, NY", involvements: "Concert Band", experience: "", interests: "Hiking and photography", linkedin: "", photo: Number(w.netid.at(-1)) % 2 ? "/favicon.png" : "" });
  const cards = await websiteCards();
  return (w, teams) => {
    const card = cards && cardFor(cards, w);
    if (!card) return cards ? null : undefined;
    const { netid: _, name: __, ...site } = card;
    return { ...site, subteam: teams.find((x) => sameTeam(x, card.subteam)) ?? "" };
  };
}
const teamsOf = (c: Ctx) => c.db.select({ id: t.subteams.id, name: t.subteams.name }).from(t.subteams).where(eq(t.subteams.semesterId, c.semester.id));
const whoIs = (c: Ctx) => c.db.select({ netid: t.people.netid, name: t.people.name, email: t.people.loginEmail }).from(t.people).where(eq(t.people.id, c.user.personId));
/** The signed-in person's own profile on the website. */
const mySite = async (c: Ctx, person: { netid: string; name: string }, teams: { id: string; name: string }[]) => (await website(c))({ ...person, isNew: c.user.isNew, title: c.user.title, subteam: teams.find((s) => s.id === c.user.subteamId)?.name ?? null }, teams.map((s) => s.name));

/* ---------- Your own ---------- */

export async function myAccount(c: Ctx) {
  const [[who], [row]] = await c.db.batch([whoIs(c), c.db.select().from(P).where(eq(P.personId, c.user.personId))]);
  if (row) return { ...who!, profile: asProfile(row)!, updatedAt: row.updatedAt, fromSite: false };
  // The first time, start with what the website already says.
  const site = c.user.memberId ? await mySite(c, who!, []) : null;
  return { ...who!, profile: { ...BLANK_PROFILE, major: site?.major ?? "", gradYear: site?.gradYear ?? "" }, updatedAt: null, fromSite: !!(site?.major || site?.gradYear) };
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

/** Someone's form this semester. A new one starts with what the website says about them, then what they wrote last time, then the roster. */
export async function myForm(c: Ctx) {
  const memberId = requireMember(c), u = c.user, [[row], [last], teams, [who]] = await c.db.batch([
    c.db.select().from(F).where(eq(F.memberId, memberId)),
    c.db.select({ answers: F.answers }).from(F).innerJoin(t.members, eq(t.members.id, F.memberId)).innerJoin(t.semesters, eq(t.semesters.id, t.members.semesterId))
      .where(and(eq(t.members.personId, c.user.personId), ne(t.members.id, memberId), isNotNull(F.submittedAt))).orderBy(desc(t.semesters.startsOn)).limit(1),
    teamsOf(c), whoIs(c),
  ]);
  const own = teams.find((s) => s.id === u.subteamId)?.name ?? "", site = (await mySite(c, who!, teams)) ?? null;
  if (row?.submittedAt) return { answers: { ...BLANK_FORM, ...row.answers }, submittedAt: row.submittedAt, updatedAt: row.updatedAt, carried: false, site };
  const answers: FormAnswers = row ? { ...BLANK_FORM, ...row.answers } : { ...BLANK_FORM, subteam: own, role: u.leadRoles.length ? "Subteam Lead" : u.title ?? "Member" };
  if (!row && last) for (const k of CARRIED) answers[k] = last.answers[k] ?? "";
  if (noLinkedIn(answers.linkedin)) answers.linkedin = "";
  // Someone who said it's all still right gets the website as it is now. Someone editing keeps their own words.
  if (site && answers.website !== "edit") for (const k of SITE_ANSWERS) if (site[k] && (!row || answers.website === "same" || !answers[k])) answers[k] = site[k];
  if (!site) answers.website = "";
  answers.keepPhoto = answers.keepPhoto && !!site?.photo;
  return { answers, submittedAt: null, updatedAt: row?.updatedAt ?? null, carried: !row && !!last, site };
}
export async function saveForm(c: Ctx, v: FormAnswers, submit: boolean) {
  const memberId = requireMember(c), [[was], teams, [who], [p]] = await c.db.batch([c.db.select({ at: F.submittedAt, posted: F.posted }).from(F).where(eq(F.memberId, memberId)), teamsOf(c), whoIs(c), c.db.select().from(P).where(eq(P.personId, c.user.personId))]);
  if (c.user.isAdvisor) throw forbidden("Advisors don't fill this in.");
  if (submit) { const wrong = Object.values(formProblems(v))[0]; if (wrong) throw bad(wrong); }
  else if (was?.at) throw conflict("You've already sent this form. Send it again to save your changes.");
  // Credits only mean something for ENGRG 3400.
  const answers = { ...v, linkedin: v.linkedinSoon ? "" : linkedInUrl(v.linkedin) ?? v.linkedin, ...(v.enrollment === "3400" ? {} : { enrolled: "" as const, credits: null }) }, site = submit ? await mySite(c, who!, teams) : undefined;
  // The page as they saw it the first time they sent the form. After that, only E-Board marking them done moves it.
  const posted = submit ? was?.posted ?? site ?? null : null, row = { answers, submittedAt: submit ? was?.at ?? c.now : null, updatedAt: c.now, posted };
  const flagged = submit && siteStatus(answers, asProfile(p), site, posted).kind;
  await runAll(c.db, [
    c.db.insert(F).values({ memberId, ...row }).onConflictDoUpdate({ target: F.memberId, set: row }),
    submit && audit(c, { action: "form.submit", entityType: "semester_form", entityId: memberId, subject: memberId, after: { enrollment: answers.enrollment, credits: answers.credits } }),
    // One a day at most, however many people send theirs.
    flagged && notifyFrom(c.db, c.now, sql`select m.id, 'form', 'There are new updates for the website', '/lead/info?show=website', ${`website:${etDate(c.now)}`} from members m join member_roles r on r.member_id = m.id where r.role = 'eboard' and m.active = 1 and m.semester_id = ${c.semester.id} and m.id <> ${memberId}`),
  ]);
}

/* ---------- E-Board ---------- */

const asked = (c: Ctx) => and(eq(t.members.semesterId, c.semester.id), eq(t.members.active, true), notAdvisor);
const everyone = (c: Ctx) => c.db.select({ id: t.members.id, name: t.people.name, netid: t.people.netid, email: t.people.loginEmail, subteam: t.subteams.name, course: t.members.course, credits: t.members.credits, isNew: t.members.isNew, title: t.members.title, profile: P, answers: F.answers, submittedAt: F.submittedAt, formAt: F.updatedAt, posted: F.posted })
  .from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).leftJoin(t.subteams, eq(t.subteams.id, t.members.subteamId)).leftJoin(P, eq(P.personId, t.members.personId)).leftJoin(F, eq(F.memberId, t.members.id)).where(asked(c)).orderBy(t.people.name);

/** Everyone, with what E-Board still has to put on the website for them. */
async function everyoneAndSite(c: Ctx) {
  const [[rows, teams], find] = await Promise.all([c.db.batch([everyone(c), teamsOf(c)]), website(c)]), names = teams.map((x) => x.name);
  let down = false;
  const people = rows.map((r) => {
    const live = find(r, names), answers = r.submittedAt ? { ...BLANK_FORM, ...r.answers! } : null, profile = asProfile(r.profile ?? undefined);
    if (live === undefined) down = true;
    const site: SiteStatus = answers ? siteStatus(answers, profile, live, r.posted) : { kind: null, changes: [] };
    // `at` changes whenever they change something, so nobody is marked done on an answer E-Board hasn't seen.
    return { ...r, answers, profile, site, at: Math.max(r.formAt ?? 0, r.profile?.updatedAt ?? 0) };
  });
  return { people, down };
}

/** Who has filled in what. The answers themselves are fetched one person at a time. */
export async function memberInfo(c: Ctx) {
  requireBoard(c);
  const { people, down } = await everyoneAndSite(c);
  return { siteDown: down, people: people.map((r) => ({ id: r.id, name: r.name, netid: r.netid, subteam: r.subteam, course: r.course, credits: r.credits, account: !!r.profile, submittedAt: r.submittedAt,
    // An unsent form is still theirs, so its answers stay private.
    enrollment: r.submittedAt ? r.answers!.enrollment : "", enrolled: r.submittedAt ? r.answers!.enrolled : "", formCredits: r.submittedAt ? r.answers!.credits : null,
    website: r.site.kind, changed: r.site.changes.map((x) => x.key), at: r.at })) };
}
export async function memberInfoFor(c: Ctx, id: string) {
  requireBoard(c);
  const r = (await everyoneAndSite(c)).people.find((x) => x.id === id);
  if (!r) throw notFound("That member");
  return { name: r.name, netid: r.netid, email: r.email, subteam: r.subteam, profile: r.profile, answers: r.answers, submittedAt: r.submittedAt, website: r.site, at: r.at };
}
/** E-Board has put these people's answers on the website. Anyone who changed something since the list was opened is left alone. */
export async function websiteDone(c: Ctx, seen: { id: string; at: number }[]) {
  requireBoard(c);
  const at = new Map(seen.map((x) => [x.id, x.at])), rows = (await everyone(c)).filter((r) => r.submittedAt && at.get(r.id) === Math.max(r.formAt ?? 0, r.profile?.updatedAt ?? 0));
  const list = JSON.stringify(rows.map((r) => ({ id: r.id, posted: siteWanted({ ...BLANK_FORM, ...r.answers! }, asProfile(r.profile ?? undefined)) })));
  if (rows.length) await runAll(c.db, [
    // Their new headshot is up now, so it becomes the one to keep.
    rawStmt(c.db, sql`update semester_forms set posted = (select json_extract(value, '$.posted') from json_each(${list}) where json_extract(value, '$.id') = member_id),
      answers = case when json_extract(answers, '$.headshot') then json_set(answers, '$.headshot', json('false'), '$.keepPhoto', json('true')) else answers end where member_id in (select json_extract(value, '$.id') from json_each(${list}))`),
    audit(c, { action: "website.done", entityType: "semester", entityId: c.semester.id, after: { people: rows.length } }),
  ]);
  return { people: rows.length };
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
const fileFor = (c: Ctx, what: string) => `${what}-${c.semester.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/-$/, "")}-${etDate(c.now)}.csv`;
const linkedInCell = (a: FormAnswers) => (a.linkedinSoon ? "Making one" : a.linkedin), photoCell = (a: FormAnswers) => (a.headshot ? "New one uploaded" : a.keepPhoto ? "Keep the one on the website" : "");
/** Only the people who are new or changed something, with everything their profile should say. */
export async function exportWebsiteUpdates(c: Ctx) {
  requireBoard(c);
  const rows = (await everyoneAndSite(c)).people.filter((r) => r.site.kind);
  await runAll(c.db, [audit(c, { action: "website.export", entityType: "semester", entityId: c.semester.id, after: { people: rows.length } })]);
  return { filename: fileFor(c, "website-updates"), csv: toCsv([
    ["Name", "NetID", "Email", "Status", "What changed", ...SITE_ANSWERS.slice(0, 2).map((k) => SITE_LABELS[k]), "Major", "Graduation year", "Hometown", "Other campus involvements", "Professional experience", "Interests", "LinkedIn", "Headshot"],
    ...rows.map((r) => { const a = r.answers!, w = siteWanted(a, r.profile); return [r.name, r.netid, r.email, r.site.kind === "new" ? "New" : "Updated", r.site.kind === "new" ? "Everything" : r.site.changes.map((x) => SITE_LABELS[x.key]).join(", "), w.subteam, w.role, w.major, w.gradYear, w.hometown, w.involvements, w.experience, w.interests, linkedInCell(a), photoCell(a)]; }),
  ]) };
}
export async function exportMemberInfo(c: Ctx) {
  requireBoard(c);
  const rows = (await everyoneAndSite(c)).people, soon = (v: string) => (v === "yes" ? "Yes" : v === "soon" ? "Not yet" : "");
  await runAll(c.db, [audit(c, { action: "form.export", entityType: "semester", entityId: c.semester.id, after: { people: rows.length } })]);
  return { filename: fileFor(c, "member-info"), csv: toCsv([
    ["Name", "NetID", "Email", "Cornell ID", "Phone", "Other contact info", "Major", "Graduation year", "Birthday", "Form sent", "Enrollment", "Enrolled already", "Credits", "Subteam", "Role", "Hometown", "Campus involvements", "Professional experience", "Interests", "LinkedIn", "Headshot", "Website", "Goals", "What has worked", "What should be different", "Resume uploaded", "Safety modules done", "Social ideas"],
    ...rows.map((r) => { const p = r.profile, a = r.answers; return [r.name, r.netid, r.email, p?.cornellId, p?.phone.replace(/^\+1[\s.-]*/, ""), p?.otherContact, p?.major, p?.gradYear, p?.birthday, r.submittedAt ? etDate(r.submittedAt) : "", a?.enrollment ? ENROLLMENT[a.enrollment] : "", soon(a?.enrolled ?? ""), a?.credits, a?.subteam ?? r.subteam, a?.role, a?.hometown, a?.involvements, a?.experience, a?.interests, a && linkedInCell(a), a && photoCell(a), !a ? "" : r.site.kind === "new" ? "New" : r.site.kind ? "Updated" : "Up to date", a?.goals, a?.worked, a?.different, soon(a?.resume ?? ""), a ? "Yes" : "", a?.social]; }),
  ]) };
}
