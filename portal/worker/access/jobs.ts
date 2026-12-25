import { and, desc, eq, sql } from "drizzle-orm";
import type { Settings } from "../../shared/settings.ts";
import { addDays, DAY, etDate, etParts, fmt, weekOf } from "../../shared/time.ts";
import { type Db, openDb, runAll } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Env } from "../env.ts";
import { broadcast, notifyFrom } from "../lib/notify.ts";
import { closeDueSessions } from "./attendance.ts";
import { cleanupAuth } from "./auth.ts";
import { cleanupFiles } from "./files.ts";
import { remindHandover } from "./handover.ts";
import { rollCycles } from "./tickets.ts";

type Sem = typeof t.semesters.$inferSelect;
const eligible = (s: Sem) => sql`m.semester_id = ${s.id} and m.active = 1 and not exists (select 1 from member_roles r where r.member_id = m.id and r.role = 'advisor')`;
/** These notices cover every subteam, so only admins get them. */
const adminsOf = (s: Sem) => sql`m.semester_id = ${s.id} and m.active = 1 and exists (select 1 from admin_grants a where a.person_id = m.person_id)`;

/** Claims a run. False if this job already ran for that key, so overlapping or repeated triggers are harmless. */
async function once(db: Db, job: string, runKey: string, now: number) {
  const r = await db.insert(t.jobRuns).values({ job, runKey, at: now, ok: true }).onConflictDoNothing().returning({ k: t.jobRuns.runKey });
  return r.length > 0;
}

/** One notice per person per deadline, a day ahead, only if it isn't done. */
async function reminders(db: Db, s: Sem, now: number) {
  const soon = sql`between ${now} and ${now + DAY}`;
  const when = (col: string) => sql.raw(`${col}`);
  await runAll(db, [
    notifyFrom(db, now, sql`select m.id, 'deadline', 'Due within a day: ' || d.title, '/work/' || d.id, 'due:' || d.id || ':' || d.due_at from deliverables d join members m on (d.subteam_id is null or d.subteam_id = m.subteam_id or exists (select 1 from member_subteams x where x.member_id = m.id and x.subteam_id = d.subteam_id)) where d.semester_id = ${s.id} and d.published = 1 and (d.audience = 'subteam' or exists (select 1 from deliverable_assignees a where a.deliverable_id = d.id and a.member_id = m.id)) and ${when("d.due_at")} ${soon} and ${eligible(s)} and not exists (select 1 from submissions x where x.deliverable_id = d.id and x.member_id = m.id and x.status <> 'draft')`),
    notifyFrom(db, now, sql`select m.id, 'deadline', 'Due within a day: ' || d.title, '/development', 'due:' || d.id || ':' || d.due_at from reflections d join members m on m.semester_id = d.semester_id where ${when("d.due_at")} ${soon} and m.course <> '1400' and ${eligible(s)} and not exists (select 1 from reflection_responses x where x.reflection_id = d.id and x.member_id = m.id)`),
    notifyFrom(db, now, sql`select m.id, 'deadline', 'Survey due within a day: ' || d.title, '/grades', 'due:' || d.id || ':' || d.due_at from surveys d join members m on m.semester_id = d.semester_id where ${when("d.due_at")} ${soon} and m.course <> '1400' and ${eligible(s)} and not exists (select 1 from survey_statuses x where x.survey_id = d.id and x.member_id = m.id)`),
    notifyFrom(db, now, sql`select m.id, 'deadline', 'On Canvas, due within a day: ' || d.name, '/canvas', 'due:' || d.id || ':' || d.due_at from canvas_assignments d join members m on m.semester_id = d.semester_id where ${when("d.due_at")} ${soon} and m.course = '3400' and ${eligible(s)} and not exists (select 1 from canvas_statuses x where x.assignment_id = d.id and x.member_id = m.id and (x.self_reported_at is not null or x.confirmed_at is not null))`),
    ...["subteam_tasks", "exec_tasks"].map((T) => notifyFrom(db, now, sql`select m.id, 'deadline', 'Task due within a day: ' || d.title, '/tasks', 'due:' || d.id || ':' || d.due_at from ${sql.raw(T)} d join members m on m.id = d.member_id where d.completed_at is null and ${when("d.due_at")} ${soon} and ${eligible(s)}`)),
  ]);
}

async function digest(env: Env, db: Db, s: Sem, now: number) {
  const L = (s.settings as Settings).attendance.limits;
  const [r] = await db.all<{ risk: number; excuses: number; makeups: number }>(sql`select
    (select count(distinct member_id) from (select a.member_id, g.kind, count(*) n from attendance_records a join meetings g on g.id = a.meeting_id join members m on m.id = a.member_id where g.semester_id = ${s.id} and g.cancelled = 0 and m.active = 1 and a.status = 'absent' group by a.member_id, g.kind)
      where n >= case kind when 'gbody' then ${L.gbody - 1} when 'subteam' then ${L.subteam - 1} when 'lead' then ${L.lead - 1} else ${L.exec - 1} end) risk,
    (select count(*) from excuses e join meetings g on g.id = e.meeting_id where g.semester_id = ${s.id} and e.status = 'pending') excuses,
    (select count(*) from makeup_forms e join meetings g on g.id = e.meeting_id where g.semester_id = ${s.id} and e.decision = 'pending') makeups`);
  const line = `${r!.risk} at risk on attendance, ${r!.excuses} excuses and ${r!.makeups} make-up forms waiting`;
  await runAll(db, [notifyFrom(db, now, sql`select m.id, 'digest', ${`Weekly digest: ${line}`}, '/admin/at-risk', ${`digest:${weekOf(etDate(now))}`} from members m where ${adminsOf(s)}`)]);
  if (s.settings.notifications.email || s.settings.notifications.slack) {
    const to = await db.all<{ e: string }>(sql`select p.login_email e from members m join people p on p.id = m.person_id where ${adminsOf(s)}`);
    await broadcast(env, s.settings, { to: to.map((x) => x.e), subject: "EWB Portal weekly digest", text: `${line}. Sign in to the portal for names and details.` });
  }
}

async function warnOps(db: Db, s: Sem, now: number) {
  const [last] = await db.select().from(t.jobRuns).where(and(eq(t.jobRuns.job, "backup"), eq(t.jobRuns.ok, true))).orderBy(desc(t.jobRuns.at)).limit(1);
  const tell = (title: string, key: string) => runAll(db, [notifyFrom(db, now, sql`select m.id, 'ops', ${title}, '/admin/operations', ${key} from members m where ${adminsOf(s)}`)]);
  // Weekly backups get 10 days. Monthly ones say so in their report.
  const every = Number(last?.detail?.everyDays ?? 7);
  if ((last?.at ?? Date.parse(s.startsOn)) < now - (every + 3) * DAY) await tell(last ? `No backup has succeeded since ${fmt(last.at, { month: "short", day: "numeric" })}.` : "No backup has run yet.", `backup:${weekOf(etDate(now))}`);
  const used = Number(last?.detail?.driveUsedPercent ?? 0);
  if (used >= 80) await tell(`The club's Google Drive is ${used}% full.`, `drive:${weekOf(etDate(now))}`);
}

/** Runs every 5 minutes and does whatever is due. New York time decides "daily" and "Monday". */
export async function tick(env: Env, now: number) {
  const db = openDb(env.DB), p = etParts(now);
  await closeDueSessions(env, now);
  await rollCycles(db, now);
  const [s] = await db.select().from(t.semesters).where(eq(t.semesters.status, "active"));
  if (s && (await once(db, "reminders", `${p.date}T${p.time.slice(0, 2)}`, now))) await reminders(db, s, now);
  if (s && p.weekday === "Mon" && p.hour >= 8 && (await once(db, "digest", p.date, now))) await digest(env, db, s, now);
  if (p.hour >= 3 && (await once(db, "daily", p.date, now))) {
    await cleanupAuth(env, now);
    await cleanupFiles(env, now);
    if (s) await warnOps(db, s, now);
    if (s && p.date >= addDays(s.endsOn, -14) && p.date <= s.endsOn && (await once(db, "handover", s.id, now))) await remindHandover(db, s, now);
    await db.delete(t.jobRuns).where(sql`${t.jobRuns.job} <> 'backup' and ${t.jobRuns.at} < ${now - 30 * DAY}`);
  }
}

export async function recordBackup(env: Env, v: { ok: boolean; driveUsedPercent?: number; driveUsedGb?: number; dumpBytes?: number; message?: string; everyDays?: number }, now: number) {
  await openDb(env.DB).insert(t.jobRuns).values({ job: "backup", runKey: String(now), at: now, ok: v.ok, detail: v });
}
