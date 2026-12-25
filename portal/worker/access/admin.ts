import { and, asc, desc, eq, lt, ne, sql } from "drizzle-orm";
import { COURSES, EXEC_TEAMS, type Flag, FLAGS, ROLES, type Role, SUBTEAMS, slugify } from "../../shared/enums.ts";
import { CANVAS_ASSIGNMENTS, REFLECTIONS, reflectionDates } from "../../shared/defaults.ts";
import { etToMs } from "../../shared/time.ts";
import { DEFAULT_SETTINGS, type Settings } from "../../shared/settings.ts";
import { rawStmt, runAll, type Stmt } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { newId } from "../lib/crypto.ts";
import { bad, conflict, forbidden, notFound } from "../lib/http.ts";
import { audit, type Ctx, isStaff, requireAdmin, requireSeesAll, requireStaff } from "./context.ts";
import { allGrades } from "./grades.ts";
import { copyNotes } from "./handover.ts";

/** Some actions reach beyond one semester, so demo mode can look but not touch. */
function notInDemo(c: Ctx) { if (c.user.demo) throw forbidden("That would change the real portal. Leave demo mode first."); }

/** The invented people in the demo. Demo mode only ever looks these up, never real ones. */
const DEMO_EMAIL = sql`${t.people.loginEmail} like '%@demo.invalid'`;

/* ---------- Semesters ---------- */

export async function listSemesters(c: Ctx) {
  const rows = await c.db.select({ id: t.semesters.id, name: t.semesters.name, startsOn: t.semesters.startsOn, endsOn: t.semesters.endsOn, status: t.semesters.status, isDemo: t.semesters.isDemo })
    .from(t.semesters).orderBy(desc(t.semesters.startsOn));
  if (isStaff(c.user)) return rows;
  const mine = await c.db.select({ s: t.members.semesterId }).from(t.members).where(eq(t.members.personId, c.user.personId));
  return rows.filter((r) => mine.some((m) => m.s === r.id));
}

/** Copies teams, settings and flags from the semester you're looking at, or uses the syllabus defaults. */
export async function createSemester(c: Ctx, v: { name: string; startsOn: string; endsOn: string }) {
  requireStaff(c); notInDemo(c);
  if (v.endsOn <= v.startsOn) throw bad("The semester must end after it starts.");
  const id = newId(c.now);
  const [subs, execs, flags] = await c.db.batch([
    c.db.select().from(t.subteams).where(and(eq(t.subteams.semesterId, c.semester.id), eq(t.subteams.active, true))).orderBy(t.subteams.sort),
    c.db.select().from(t.execTeams).where(eq(t.execTeams.semesterId, c.semester.id)),
    c.db.select().from(t.featureFlags).where(eq(t.featureFlags.semesterId, c.semester.id)),
  ]);
  const subNames = subs.length ? subs.map((s) => s.name) : SUBTEAMS, execNames = execs.length ? execs.map((s) => s.name) : EXEC_TEAMS;
  await runAll(c.db, [
    c.db.insert(t.semesters).values({ id, ...v, status: "draft", settings: c.semester.settings ?? DEFAULT_SETTINGS }),
    ...subNames.map((name, sort) => c.db.insert(t.subteams).values({ id: newId(c.now), semesterId: id, name, slug: slugify(name), sort })),
    ...execNames.map((name) => c.db.insert(t.execTeams).values({ id: newId(c.now), semesterId: id, name, slug: slugify(name) })),
    ...REFLECTIONS.map((r, i) => c.db.insert(t.reflections).values({ id: newId(c.now), semesterId: id, kind: r.kind, title: r.title, prompts: [...r.prompts], dueAt: etToMs(reflectionDates(v.startsOn, v.endsOn)[i]!) })),
    ...CANVAS_ASSIGNMENTS.map(([name, points], sort) => c.db.insert(t.canvasAssignments).values({ id: newId(c.now), semesterId: id, name, points, sort })),
    ...flags.map((f) => c.db.insert(t.featureFlags).values({ ...f, semesterId: id })),
    audit(c, { action: "semester.create", entityType: "semester", entityId: id, after: v }),
  ]);
  return { id };
}

export async function updateSemester(c: Ctx, id: string, v: { name?: string; startsOn?: string; endsOn?: string; settings?: Settings }) {
  requireStaff(c);
  if (id !== c.semester.id) throw bad("Switch to that semester before editing it.");
  const before = { name: c.semester.name, startsOn: c.semester.startsOn, endsOn: c.semester.endsOn, settings: v.settings ? c.semester.settings : undefined };
  await runAll(c.db, [c.db.update(t.semesters).set(v).where(eq(t.semesters.id, id)), audit(c, { action: v.settings ? "semester.settings" : "semester.update", entityType: "semester", entityId: id, before, after: v })]);
}

/** Activating one semester archives the current one, after saving everyone's final standing. */
export async function activateSemester(c: Ctx, id: string) {
  requireStaff(c); notInDemo(c);
  const all = await c.db.select().from(t.semesters);
  const target = all.find((s) => s.id === id), current = all.find((s) => s.status === "active");
  if (!target || target.isDemo) throw notFound("That semester");
  if (target.status === "active") return;
  if (target.status === "archived") requireAdmin(c);
  const [anyone] = await c.db.select({ id: t.members.id }).from(t.members).where(and(eq(t.members.semesterId, id), eq(t.members.active, true))).limit(1);
  if (!anyone) throw conflict("Import the new roster first. Until then, only admins could sign in.");
  const snaps: Stmt[] = [];
  if (current) {
    const grades = await allGrades({ ...c, semester: current }, true);
    const json = JSON.stringify(grades.map((g) => ({ m: g.member.id, r: g.grade })));
    snaps.push(c.db.insert(t.gradeSnapshots).select(sql`select json_extract(value,'$.m'), json_extract(value,'$.r'), ${c.now} from json_each(${json}) where true`)
      .onConflictDoUpdate({ target: t.gradeSnapshots.memberId, set: { result: sql`excluded.result`, at: c.now } }));
  }
  await runAll(c.db, [...snaps,
    current && c.db.update(t.semesters).set({ status: "archived" }).where(eq(t.semesters.id, current.id)),
    c.db.update(t.semesters).set({ status: "active" }).where(eq(t.semesters.id, id)),
    audit(c, { action: "semester.activate", entityType: "semester", entityId: id, before: { active: current?.name ?? null }, after: { active: target.name } }),
  ]);
}

/* ---------- Teams ---------- */

export const listTeams = async (c: Ctx) => {
  const [subteams, execTeams] = await c.db.batch([
    c.db.select().from(t.subteams).where(eq(t.subteams.semesterId, c.semester.id)).orderBy(asc(t.subteams.sort)),
    c.db.select().from(t.execTeams).where(eq(t.execTeams.semesterId, c.semester.id)).orderBy(asc(t.execTeams.name)),
  ]);
  return { subteams, execTeams };
};
export async function saveSubteam(c: Ctx, id: string | null, v: { name: string; active?: boolean; sort?: number }) {
  requireStaff(c);
  const slug = slugify(v.name);
  const { subteams } = await listTeams(c);
  if (subteams.some((s) => s.slug === slug && s.id !== id)) throw conflict("There's already a subteam with that name.");
  const before = subteams.find((s) => s.id === id);
  if (id && !before) throw notFound("That subteam");
  const sid = id ?? newId(c.now);
  await runAll(c.db, [
    id ? c.db.update(t.subteams).set({ ...v, slug }).where(eq(t.subteams.id, id)) : c.db.insert(t.subteams).values({ id: sid, semesterId: c.semester.id, slug, sort: subteams.length, ...v }),
    !!before && before.slug !== slug && copyNotes(c, before.name, v.name),
    audit(c, { action: "subteam.save", entityType: "subteam", entityId: sid, before, after: v }),
  ]);
}

/* ---------- Roster ---------- */

export async function roster(c: Ctx) {
  requireSeesAll(c);
  const rows = await c.db.select({
    id: t.members.id, netid: t.people.netid, name: t.people.name, loginEmail: t.people.loginEmail, subteamId: t.members.subteamId, alsoOn: sql<string>`(select json_group_array(x.subteam_id) from member_subteams x where x.member_id = ${t.members.id})`, execTeamId: t.members.execTeamId,
    course: t.members.course, credits: t.members.credits, title: t.members.title, isNew: t.members.isNew, joinedOn: t.members.joinedOn, active: t.members.active,
    roles: sql<string>`(select json_group_array(json_object('role', r.role, 'scopeId', r.scope_id)) from member_roles r where r.member_id = ${t.members.id})`,
  }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).where(eq(t.members.semesterId, c.semester.id)).orderBy(t.people.name);
  return rows.map((r) => ({ ...r, alsoOn: JSON.parse(r.alsoOn) as string[], roles: JSON.parse(r.roles) as { role: Role; scopeId: string }[] }));
}

export interface RosterRow { netid: string; name: string; subteam?: string; roles?: string; credits?: string; exec_team?: string; login_email?: string; course?: string; is_new?: string; joined_on?: string; title?: string }
type Planned = { netid: string; name: string; change: "add" | "update" | "same"; details: string[]; errors: string[] };

/** Preview and import share this, so what you approve is what happens. Nobody is ever removed by an import. */
export async function importRoster(c: Ctx, rows: RosterRow[], apply: boolean) {
  requireStaff(c);
  const [{ subteams, execTeams }, current, people] = await Promise.all([listTeams(c), roster(c), c.db.select().from(t.people).where(c.user.demo ? DEMO_EMAIL : undefined)]);
  const find = <T extends { name: string; slug: string }>(list: T[], name: string) => list.find((x) => x.slug === slugify(name) || x.slug.startsWith(`${slugify(name)}-`));
  const seen = new Set<string>(), plan: Planned[] = [];
  const out: { id: string; personId: string; netid: string; name: string; email: string; sub: string | null; also: string[]; exec: string | null; course: string; credits: number | null; isNew: number; joined: string; title: string | null; roles: { role: Role; scopeId: string }[] }[] = [];

  const teamNames = (ids: string[]) => subteams.filter((s) => ids.includes(s.id)).map((s) => s.name).join(", ");
  for (const r of rows) {
    const errors: string[] = [], details: string[] = [];
    const netid = r.netid.trim().toLowerCase().replace(/@cornell\.edu$/, "");
    if (!/^[a-z0-9.]{2,40}$/.test(netid)) errors.push(`"${r.netid}" isn't a valid NetID`);
    if (seen.has(netid)) errors.push("appears twice in the file");
    seen.add(netid);
    if (!r.name.trim()) errors.push("name is missing");
    const asked = (r.subteam ?? "").split(/[;|]/).map((x) => x.trim()).filter(Boolean), subs = asked.map((x) => find(subteams, x)), sub = subs[0] ?? null, also = [...new Set(subs.slice(1).flatMap((x) => (x && x.id !== sub?.id ? [x.id] : [])))], exec = r.exec_team?.trim() ? find(execTeams, r.exec_team) : null;
    asked.forEach((x, i) => { if (!subs[i]) errors.push(`no subteam called "${x}"`); });
    if (r.exec_team?.trim() && !exec) errors.push(`no executive team called "${r.exec_team}"`);
    const was = current.find((m) => m.netid === netid), person = people.find((p) => p.netid === netid);
    const course = r.course?.trim() || was?.course || "3400";
    if (!(COURSES as readonly string[]).includes(course)) errors.push(`course must be ${COURSES.join(", ")}`);
    const joined = r.joined_on?.trim() || was?.joinedOn || c.semester.startsOn;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(joined)) errors.push("joined_on must be YYYY-MM-DD");
    const email = (r.login_email?.trim() || person?.loginEmail || `${netid}@cornell.edu`).toLowerCase();
    if (!email.endsWith("@cornell.edu")) errors.push("login_email must end in @cornell.edu");
    if (people.some((p) => p.loginEmail === email && p.netid !== netid)) errors.push(`${email} already belongs to someone else`);

    let roles: { role: Role; scopeId: string }[] = [];
    // nEWB is kept as a mark on the person rather than a role row, so one place decides who sees Onboarding.
    const listed = (r.roles ?? "").split(/[;|,]/).map((x) => slugify(x).replaceAll("-", "_")).filter(Boolean), newb = listed.some((x) => x === "newb" || x === "newbie");
    const names = listed.filter((x) => x !== "newb" && x !== "newbie");
    if (names.length === 0 && was) roles = was.roles;
    else for (const n of new Set(names.length ? names : ["member"])) {
      const role = ({ lead: "subteam_lead", e_board: "eboard" } as Record<string, string>)[n] ?? n;
      if (!(ROLES as readonly string[]).includes(role)) { errors.push(`unknown role "${n}"`); continue; }
      if (role === "subteam_lead" && !sub) errors.push("a subteam lead needs a subteam");
      if (role === "exec_lead" && !exec) errors.push("an exec lead needs an exec team");
      if (role === "subteam_lead") { for (const s of [...(sub ? [sub.id] : []), ...(was?.roles.filter((x) => x.role === "subteam_lead" && also.includes(x.scopeId)).map((x) => x.scopeId) ?? [])]) roles.push({ role, scopeId: s }); continue; }
      roles.push({ role: role as Role, scopeId: role === "exec_lead" ? exec?.id ?? "" : "" });
    }
    const key = (x: typeof roles) => x.map((y) => `${y.role}:${y.scopeId}`).sort().join();
    if (was && was.id === c.user.memberId && !c.user.isAdmin && key(roles) !== key(was.roles)) { roles = was.roles; details.push("your own roles stay as they are; ask another admin"); }

    const credits = r.credits?.trim() ? Number(r.credits) : was?.credits ?? null;
    if (credits != null && !(credits >= 0 && credits <= 6)) errors.push("credits must be a number from 0 to 6");
    const isNew = newb || (r.is_new?.trim() ? /^(1|y|yes|true)$/i.test(r.is_new.trim()) : was?.isNew ?? false);
    const title = r.title?.trim() || was?.title || null;
    if (was) {
      const diff = (label: string, a: unknown, b: unknown) => { if ((a ?? "") !== (b ?? "")) details.push(`${label}: ${String(a ?? "none") || "none"} → ${String(b ?? "none") || "none"}`); };
      diff("name", was.name, r.name.trim());
      diff("subteam", subteams.find((s) => s.id === was.subteamId)?.name, sub?.name);
      diff("also on", teamNames(was.alsoOn), teamNames(also));
      diff("exec team", execTeams.find((s) => s.id === was.execTeamId)?.name, exec?.name);
      diff("roles", was.roles.map((x) => x.role).sort().join(" "), roles.map((x) => x.role).sort().join(" "));
      diff("nEWB", was.isNew ? "yes" : "no", isNew ? "yes" : "no"); diff("credits", was.credits, credits); diff("course", was.course, course); diff("login email", was.loginEmail, email);
      if (!was.active) details.push("reactivated");
    }
    plan.push({ netid, name: r.name.trim(), change: was ? (details.length ? "update" : "same") : "add", details, errors });
    out.push({ id: was?.id ?? newId(c.now), personId: person?.id ?? newId(c.now), netid, name: r.name.trim(), email, sub: sub?.id ?? null, also, exec: exec?.id ?? null, course, credits, isNew: isNew ? 1 : 0, joined, title, roles });
  }
  const missing = current.filter((m) => m.active && !seen.has(m.netid)).map((m) => ({ id: m.id, netid: m.netid, name: m.name }));
  const errors = plan.filter((p) => p.errors.length).length;
  if (apply) {
    notInDemo(c);
    if (errors) throw bad(`Fix ${errors} row${errors === 1 ? "" : "s"} with errors first.`);
    const j = JSON.stringify(out), g = (k: string) => sql.raw(`json_extract(value,'$.${k}')`);
    await runAll(c.db, [
      // Before the new emails go in: whoever signed in with an old one is signed out. Never the person importing.
      rawStmt(c.db, sql`update sessions set revoked_at = ${c.now} where revoked_at is null and person_id <> ${c.user.realPersonId} and person_id in (select p.id from people p join json_each(${j}) e on p.netid = json_extract(e.value,'$.netid') where p.login_email <> json_extract(e.value,'$.email'))`),
      c.db.insert(t.people).select(sql`select ${g("personId")}, ${g("netid")}, ${g("email")}, ${g("name")} from json_each(${j}) where true`)
        .onConflictDoUpdate({ target: t.people.netid, set: { name: sql`excluded.name`, loginEmail: sql`excluded.login_email` } }),
      rawStmt(c.db, sql`insert into members (id, semester_id, person_id, subteam_id, exec_team_id, course, credits, title, is_new, joined_on, active)
        select ${g("id")}, ${c.semester.id}, ${g("personId")}, ${g("sub")}, ${g("exec")}, ${g("course")}, ${g("credits")}, ${g("title")}, ${g("isNew")}, ${g("joined")}, 1 from json_each(${j}) where true
        on conflict (semester_id, person_id) do update set subteam_id=excluded.subteam_id, exec_team_id=excluded.exec_team_id, course=excluded.course, credits=excluded.credits, title=excluded.title, is_new=excluded.is_new, joined_on=excluded.joined_on, active=1`),
      rawStmt(c.db, sql`delete from member_subteams where member_id in (select json_extract(value,'$.id') from json_each(${j}))`),
      rawStmt(c.db, sql`insert into member_subteams (member_id, subteam_id) select distinct json_extract(m.value,'$.id'), s.value from json_each(${j}) m, json_each(m.value,'$.also') s where true`),
      rawStmt(c.db, sql`delete from member_roles where member_id in (select json_extract(value,'$.id') from json_each(${j}))`),
      rawStmt(c.db, sql`insert into member_roles (member_id, role, scope_id) select distinct json_extract(m.value,'$.id'), json_extract(r.value,'$.role'), json_extract(r.value,'$.scopeId') from json_each(${j}) m, json_each(m.value,'$.roles') r where true`),
      audit(c, { action: "roster.import", entityType: "semester", entityId: c.semester.id, after: plan.filter((p) => p.change !== "same").map((p) => ({ netid: p.netid, change: p.change, details: p.details })) }),
    ]);
  }
  return { plan, missing, errors };
}

export async function updateMember(c: Ctx, id: string, v: { subteamId?: string | null; alsoOn?: string[]; execTeamId?: string | null; course?: (typeof COURSES)[number]; credits?: number | null; title?: string | null; isNew?: boolean; joinedOn?: string; active?: boolean; loginEmail?: string; roles?: { role: Role; scopeId: string }[] }) {
  requireStaff(c);
  const was = (await roster(c)).find((m) => m.id === id);
  if (!was) throw notFound("That member");
  const { roles, loginEmail, alsoOn, ...fields } = v;
  const { subteams, execTeams } = await listTeams(c);
  if (fields.subteamId && !subteams.some((s) => s.id === fields.subteamId)) throw bad("That subteam isn't in this semester.");
  if (alsoOn?.some((x) => !subteams.some((s) => s.id === x))) throw bad("That subteam isn't in this semester.");
  const main = fields.subteamId === undefined ? was.subteamId : fields.subteamId, extra = [...new Set(alsoOn ?? was.alsoOn)].filter((x) => x !== main);
  if (!main && extra.length) throw bad("Pick a main subteam first.");
  if (fields.execTeamId && !execTeams.some((s) => s.id === fields.execTeamId)) throw bad("That executive team isn't in this semester.");
  if (id === c.user.memberId && (roles || fields.active === false)) throw forbidden("You can't change your own roles. Ask another admin.");
  for (const r of roles ?? []) {
    if (r.role === "subteam_lead" && !subteams.some((s) => s.id === r.scopeId)) throw bad("Pick a subteam for the lead role.");
    if (r.role === "exec_lead" && !execTeams.some((s) => s.id === r.scopeId)) throw bad("Pick an executive team for the exec lead role.");
  }
  if (loginEmail) {
    notInDemo(c);
    const [taken] = await c.db.select().from(t.people).where(and(eq(t.people.loginEmail, loginEmail), ne(t.people.netid, was.netid)));
    if (taken) throw conflict("That email already belongs to someone else.");
  }
  const before = Object.fromEntries(Object.keys(v).map((k) => [k, (was as Record<string, unknown>)[k]]));
  await runAll(c.db, [
    Object.keys(fields).length > 0 && c.db.update(t.members).set(fields).where(eq(t.members.id, id)),
    c.db.delete(t.memberSubteams).where(eq(t.memberSubteams.memberId, id)),
    ...extra.map((subteamId) => c.db.insert(t.memberSubteams).values({ memberId: id, subteamId })),
    !!loginEmail && c.db.update(t.people).set({ loginEmail }).where(eq(t.people.netid, was.netid)),
    // A new sign-in email signs out whoever used the old one, except yourself.
    !!loginEmail && loginEmail !== was.loginEmail && rawStmt(c.db, sql`update sessions set revoked_at = ${c.now} where revoked_at is null and person_id <> ${c.user.realPersonId} and person_id = (select person_id from members where id = ${id})`),
    // Signing out happens at once: the next request finds no active membership and no live session.
    fields.active === false && rawStmt(c.db, sql`update sessions set revoked_at = ${c.now} where revoked_at is null and person_id = (select person_id from members where id = ${id})`),
    roles && c.db.delete(t.memberRoles).where(eq(t.memberRoles.memberId, id)),
    ...(roles ?? []).map((r) => c.db.insert(t.memberRoles).values({ memberId: id, role: r.role, scopeId: ["subteam_lead", "exec_lead"].includes(r.role) ? r.scopeId : "" }).onConflictDoNothing()),
    audit(c, { action: roles ? "member.roles" : "member.update", entityType: "member", entityId: id, subject: id, before, after: v }),
  ]);
}

/** For someone added by mistake. Anyone with records is kept: the database refuses, since those rows point at them. */
export async function removeMember(c: Ctx, id: string) {
  requireStaff(c); notInDemo(c);
  const was = (await roster(c)).find((m) => m.id === id);
  if (!was) throw notFound("That member");
  if (id === c.user.memberId) throw forbidden("You can't remove yourself. Ask another admin.");
  const gone = sql`(select p.id from people p where p.netid = ${was.netid} and not exists (select 1 from members m where m.person_id = p.id) and not exists (select 1 from admin_grants a where a.person_id = p.id))`;
  try {
    await runAll(c.db, [
      c.db.delete(t.notifications).where(eq(t.notifications.memberId, id)),
      c.db.delete(t.memberSubteams).where(eq(t.memberSubteams.memberId, id)),
      c.db.delete(t.memberRoles).where(eq(t.memberRoles.memberId, id)),
      c.db.delete(t.members).where(eq(t.members.id, id)),
      rawStmt(c.db, sql`delete from sessions where person_id in ${gone}`),
      rawStmt(c.db, sql`delete from profiles where person_id in ${gone}`),
      rawStmt(c.db, sql`delete from calendar_links where person_id in ${gone}`),
      rawStmt(c.db, sql`delete from people where id in ${gone}`),
      audit(c, { action: "member.remove", entityType: "member", entityId: id, before: { netid: was.netid, name: was.name, roles: was.roles.map((r) => r.role) } }),
    ]);
  } catch (e) {
    if (/FOREIGN KEY/i.test(`${e} ${(e as Error).cause ?? ""}`)) throw conflict(`${was.name} already has attendance, work or other records, so they can't be removed. Turn off Active instead. That stops them signing in and keeps the records.`);
    throw e;
  }
}

/* ---------- Flags, admins, audit ---------- */

export async function setFlag(c: Ctx, key: Flag, enabled: boolean) {
  requireStaff(c);
  if (!(key in FLAGS)) throw notFound("That setting");
  await runAll(c.db, [
    c.db.insert(t.featureFlags).values({ semesterId: c.semester.id, key, enabled }).onConflictDoUpdate({ target: [t.featureFlags.semesterId, t.featureFlags.key], set: { enabled } }),
    audit(c, { action: "flag.set", entityType: "flag", entityId: key, before: { enabled: c.flags[key] }, after: { enabled } }),
  ]);
}
export const listAdmins = async (c: Ctx) => { requireStaff(c); return c.db.select({ personId: t.people.id, name: t.people.name, netid: t.people.netid }).from(t.adminGrants).innerJoin(t.people, eq(t.people.id, t.adminGrants.personId)).where(c.user.demo ? DEMO_EMAIL : sql`not (${DEMO_EMAIL})`); };
export async function setAdmin(c: Ctx, netid: string, grant: boolean) {
  requireAdmin(c);
  const [p] = await c.db.select().from(t.people).where(eq(t.people.netid, netid));
  if (!p) throw notFound("That person");
  if (p.id === c.user.realPersonId) throw forbidden("You can't change your own admin access. Ask another admin.");
  await runAll(c.db, [
    grant ? c.db.insert(t.adminGrants).values({ personId: p.id, grantedBy: c.user.realPersonId, at: c.now }).onConflictDoNothing() : c.db.delete(t.adminGrants).where(eq(t.adminGrants.personId, p.id)),
    audit(c, { action: grant ? "admin.grant" : "admin.revoke", entityType: "person", entityId: p.id, after: { netid } }),
  ]);
}
export async function readAudit(c: Ctx, q: { before?: number; action?: string; subject?: string }) {
  requireSeesAll(c);
  return c.db.select().from(t.auditLog).where(and(eq(t.auditLog.semesterId, c.semester.id), q.before ? lt(t.auditLog.at, q.before) : undefined,
    q.action ? sql`${t.auditLog.action} >= ${q.action} and ${t.auditLog.action} < ${`${q.action}~`}` : undefined, q.subject ? eq(t.auditLog.subjectMemberId, q.subject) : undefined))
    .orderBy(desc(t.auditLog.at)).limit(100);
}

/* ---------- Demo mode ---------- */

export async function demoPeople(c: Ctx) {
  if (!c.user.canDemo) throw forbidden("Demo mode is for E-Board and admins.");
  return c.db.select({ id: t.members.id, name: t.people.name, title: t.members.title, subteam: t.subteams.name, course: t.members.course,
    roles: sql<string>`(select group_concat(r.role, ' ') from member_roles r where r.member_id = ${t.members.id})`, isNew: t.members.isNew, isAdmin: sql<number>`exists (select 1 from admin_grants a where a.person_id = ${t.members.personId})` })
    .from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).innerJoin(t.semesters, and(eq(t.semesters.id, t.members.semesterId), eq(t.semesters.isDemo, true)))
    .leftJoin(t.subteams, eq(t.subteams.id, t.members.subteamId)).orderBy(t.people.name);
}
