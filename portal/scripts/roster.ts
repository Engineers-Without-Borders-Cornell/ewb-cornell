// Loads a roster into the active semester without signing in, for a first setup. After that, use Manage > Roster in the portal.
//   npm run roster -- private/roster.csv [--remote]
// Columns: netid,name,subteam,exec_team,course,roles,title. Separate several subteams or roles with a semicolon; the first subteam is the main one, and the newb role marks a nEWB.
// Keep the file in private/, which git ignores: this repository is public.
// Running it again updates the same people. It never removes anyone.
import { readFileSync } from "node:fs";
import { COURSES, ROLES } from "../shared/enums.ts";
import { parseCsv } from "../shared/csv.ts";
import { isRemote, run } from "./d1.ts";

const file = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!file) { console.error("Usage: npm run roster -- private/roster.csv [--remote]"); process.exit(1); }
const [head, ...lines] = parseCsv(readFileSync(file, "utf8")), q = (s: string) => `'${s.replaceAll("'", "''")}'`, id = (p: string) => `${p}${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
const rows = lines.filter((l) => l.some(Boolean)).map((l) => Object.fromEntries(head!.map((h, i) => [h.trim(), (l[i] ?? "").trim()])) as Record<"netid" | "name" | "subteam" | "exec_team" | "course" | "roles" | "title", string>);
const rolesOf = (r: { roles: string }) => r.roles.split(";").map((x) => x.trim()).filter((x) => x && x !== "newb"), isNewb = (r: { roles: string }) => r.roles.split(";").some((x) => x.trim() === "newb"), teamsOf = (r: { subteam: string }) => r.subteam.split(";").map((x) => x.trim()).filter(Boolean);
const problems = rows.flatMap((r) => [
  ...(/^[a-z]{2,4}\d{1,5}$/.test(r.netid) ? [] : [`${r.name}: "${r.netid}" isn't a NetID`]), ...(r.name ? [] : [`${r.netid}: no name`]), ...((COURSES as readonly string[]).includes(r.course) ? [] : [`${r.name}: unknown course "${r.course}"`]),
  ...rolesOf(r).filter((x) => !(ROLES as readonly string[]).includes(x)).map((x) => `${r.name}: unknown role "${x}"`),
]);
if (new Set(rows.map((r) => r.netid)).size !== rows.length) problems.push("A NetID appears twice.");
if (problems.length) { console.error(problems.join("\n")); process.exit(1); }

const sem = "(select id from semesters where status = 'active')";
// A name with no match stops the whole import: json('') is an error, and wrangler runs the file as one transaction.
const team = (table: string, name: string) => name ? `coalesce((select id from ${table} where semester_id = ${sem} and (name = ${q(name)} or name like ${q(`${name} %`)})), json('no team called ${name.replaceAll("'", "")}'))` : "null";
const member = (netid: string) => `(select m.id from members m join people p on p.id = m.person_id where m.semester_id = ${sem} and p.netid = ${q(netid)})`;
run(rows.flatMap((r) => [
  `insert into people (id, netid, login_email, name) values (${q(id("p"))}, ${q(r.netid)}, ${q(`${r.netid}@cornell.edu`)}, ${q(r.name)}) on conflict (netid) do update set name = excluded.name;`,
  `insert into members (id, semester_id, person_id, subteam_id, exec_team_id, course, title, is_new, joined_on, active) select ${q(id("m"))}, s.id, (select id from people where netid = ${q(r.netid)}), ${team("subteams", teamsOf(r)[0] ?? "")}, ${team("exec_teams", r.exec_team)}, ${q(r.course)}, ${r.title ? q(r.title) : "null"}, ${isNewb(r) ? 1 : 0}, s.starts_on, 1 from semesters s where s.status = 'active'
     on conflict (semester_id, person_id) do update set subteam_id = excluded.subteam_id, exec_team_id = excluded.exec_team_id, course = excluded.course, title = excluded.title, is_new = excluded.is_new, active = 1;`,
  `delete from member_subteams where member_id = ${member(r.netid)};`,
  ...teamsOf(r).slice(1).map((x) => `insert into member_subteams (member_id, subteam_id) values (${member(r.netid)}, ${team("subteams", x)});`),
  `delete from member_roles where member_id = ${member(r.netid)};`,
  ...rolesOf(r).map((x) => `insert into member_roles (member_id, role, scope_id) select id, ${q(x)}, ${x === "subteam_lead" ? "subteam_id" : x === "exec_lead" ? "exec_team_id" : "''"} from members where id = ${member(r.netid)};`),
]).concat(`insert into audit_log (id, semester_id, actor_person_id, actor_name, action, entity_type, entity_id, after, at) select ${q(id("a"))}, id, 'setup', 'Setup script', 'roster.import', 'semester', id, ${q(JSON.stringify(rows.map((r) => ({ netid: r.netid, roles: r.roles }))))}, ${Date.now()} from semesters where status = 'active';`).join("\n"));
console.log(`${rows.length} people are on the ${isRemote ? "live" : "local"} roster.`);
