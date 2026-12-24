import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { type AttendanceStatus, KIND_LABEL, type MeetingKind } from "../../shared/enums.ts";
import { atRisk as risky, canDecide, checkInStatus, type Counts, emptyCounts, isLateNotice, limitState } from "../../shared/rules.ts";
import { DAY, demoClock, etDate, etPlusDays, fmt, HOUR, MIN } from "../../shared/time.ts";
import { type Db, openDb, rawStmt, runAll } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Env } from "../env.ts";
import { hmac, b64url, newId, sign, unsign } from "../lib/crypto.ts";
import { bad, conflict, forbidden, notFound } from "../lib/http.ts";
import { notify } from "../lib/notify.ts";
import { matchCode, metres, qrToken, readQr, shortCode, WINDOW_MS, windowOf } from "../lib/qr.ts";
import { audit, type Ctx, getMember, isLead, isStaff, oversees, readOf, requireBoard, requireMember, seesAll, type User } from "./context.ts";
import { slidesAtSending, tellMissed } from "./deck.ts";
import { audience, managedBy, onSubteams, scopeForUser } from "./scope.ts";

type Meeting = typeof t.meetings.$inferSelect;
const M = t.meetings, R = t.attendanceRecords;

const approver = (u: User) => ({ memberId: u.memberId, isAdmin: isStaff(u), isEboard: u.isEboard, leadOf: u.leadOf, execLeadOf: u.execLeadOf });
export const canRunMeeting = (u: User, m: Pick<Meeting, "kind" | "subteamId" | "execTeamId">) =>
  isStaff(u) || (u.isEboard && (m.kind === "gbody" || m.kind === "lead")) || (m.kind === "subteam" && u.leadOf.includes(m.subteamId!)) || (m.kind === "exec" && u.execLeadOf.includes(m.execTeamId!));

/** Meetings this person is invited to, runs, or oversees. */
function visibleMeetings(c: Ctx): SQL {
  const u = c.user, sem = eq(M.semesterId, c.semester.id);
  if (seesAll(u)) return sem;
  const subs = [...new Set([...u.subteamIds, ...u.leadOf])], execs = [...new Set([u.execTeamId, ...u.execLeadOf].filter(Boolean))] as string[];
  return and(sem, or(eq(M.kind, "gbody"), isLead(u) || u.isEboard ? eq(M.kind, "lead") : undefined, subs.length ? and(eq(M.kind, "subteam"), inArray(M.subteamId, subs)) : undefined, execs.length ? and(eq(M.kind, "exec"), inArray(M.execTeamId, execs)) : undefined))!;
}
async function getMeeting(c: Ctx, id: string): Promise<Meeting> {
  const [m] = await c.db.select().from(M).where(and(eq(M.id, id), visibleMeetings(c)));
  if (!m) throw notFound("That meeting");
  return m;
}
async function getRunnable(c: Ctx, id: string) {
  const m = await getMeeting(c, id);
  if (!canRunMeeting(c.user, m)) throw forbidden("Only the people running this meeting can do that.");
  return m;
}

/* ---------- Meetings ---------- */

export async function listMeetings(c: Ctx, q: { from?: number; to?: number }) {
  const rows = await c.db.select({ m: M, openedAt: t.attendanceSessions.openedAt, finalizedAt: t.attendanceSessions.finalizedAt, sessionId: t.attendanceSessions.id,
    attended: sql<number>`(select count(*) from attendance_records r where r.meeting_id = ${M.id} and r.status in ('present','late'))`,
    recorded: sql<number>`(select count(*) from attendance_records r where r.meeting_id = ${M.id})` })
    .from(M).leftJoin(t.attendanceSessions, eq(t.attendanceSessions.meetingId, M.id))
    .where(and(visibleMeetings(c), q.from ? gte(M.endsAt, q.from) : undefined, q.to ? lte(M.startsAt, q.to) : undefined)).orderBy(asc(M.startsAt));
  return rows.map(({ m, attended, recorded, ...s }) => {
    const canRun = canRunMeeting(c.user, m);
    return { ...m, ...s, canRun, ...(canRun || seesAll(c.user) ? { attended, recorded } : {}) };
  });
}

export interface MeetingInput { kind: MeetingKind; subteamId?: string | null; execTeamId?: string | null; title: string; startsAt: number; endsAt: number; location?: string | null; slidesUrl?: string | null; breakoutTopic?: string | null; geoLat?: number | null; geoLng?: number | null; geoRadiusM?: number | null }
async function checkMeeting(c: Ctx, v: MeetingInput) {
  if (v.endsAt <= v.startsAt || v.endsAt - v.startsAt > 12 * HOUR) throw bad("The meeting must end after it starts, within 12 hours.");
  const m = { kind: v.kind, subteamId: v.kind === "subteam" ? v.subteamId ?? null : null, execTeamId: v.kind === "exec" ? v.execTeamId ?? null : null };
  if (v.kind === "subteam") {
    const [s] = v.subteamId ? await c.db.select().from(t.subteams).where(and(eq(t.subteams.id, v.subteamId), eq(t.subteams.semesterId, c.semester.id))) : [];
    if (!s) throw bad("Pick a subteam for this meeting.");
  }
  if (v.kind === "exec") {
    const [s] = v.execTeamId ? await c.db.select().from(t.execTeams).where(and(eq(t.execTeams.id, v.execTeamId), eq(t.execTeams.semesterId, c.semester.id))) : [];
    if (!s) throw bad("Pick an executive team for this meeting.");
  }
  if (!canRunMeeting(c.user, m)) throw forbidden("You can only schedule meetings for your own team.");
  return { ...v, ...m };
}
export async function createMeetings(c: Ctx, v: MeetingInput, repeat?: { until: string; everyWeeks: number; skip: string[] }) {
  const base = await checkMeeting(c, v);
  const rows: (typeof M.$inferInsert)[] = [];
  const len = v.endsAt - v.startsAt;
  for (let i = 0; i < 60; i++) {
    const startsAt = i ? etPlusDays(v.startsAt, 7 * i * (repeat?.everyWeeks ?? 1)) : v.startsAt, day = etDate(startsAt);
    if (i && (!repeat || day > repeat.until)) break;
    if (repeat?.skip.includes(day)) continue;
    rows.push({ ...base, id: newId(c.now + i), semesterId: c.semester.id, startsAt, endsAt: startsAt + len });
  }
  if (!rows.length) throw bad("Every date in that range is skipped.");
  await runAll(c.db, [...rows.map((r) => c.db.insert(M).values(r)), audit(c, { action: "meeting.create", entityType: "meeting", entityId: rows[0]!.id, after: { ...v, count: rows.length, repeat } })]);
  return { ids: rows.map((r) => r.id) };
}
export async function updateMeeting(c: Ctx, id: string, v: Partial<MeetingInput>) {
  const was = await getRunnable(c, id);
  const next = await checkMeeting(c, { ...was, ...v, kind: was.kind, subteamId: was.subteamId, execTeamId: was.execTeamId });
  const [s] = await c.db.select().from(t.attendanceSessions).where(eq(t.attendanceSessions.meetingId, id));
  if (s?.finalizedAt && (next.startsAt !== was.startsAt || next.endsAt !== was.endsAt)) throw conflict("Attendance is already final, so the time can't change.");
  const set = { title: next.title, startsAt: next.startsAt, endsAt: next.endsAt, location: next.location, slidesUrl: next.slidesUrl, breakoutTopic: next.breakoutTopic, geoLat: next.geoLat, geoLng: next.geoLng, geoRadiusM: next.geoRadiusM };
  await runAll(c.db, [
    c.db.update(M).set(set).where(eq(M.id, id)),
    s && c.db.update(t.attendanceSessions).set({ closesAt: next.endsAt }).where(eq(t.attendanceSessions.id, s.id)),
    audit(c, { action: "meeting.update", entityType: "meeting", entityId: id, before: was, after: set }),
  ]);
}
/** A cancelled meeting counts for no one. Its records are kept but ignored, so it can be restored. */
export async function setCancelled(c: Ctx, id: string, cancelled: boolean) {
  const was = await getRunnable(c, id);
  await runAll(c.db, [c.db.update(M).set({ cancelled }).where(eq(M.id, id)), audit(c, { action: cancelled ? "meeting.cancel" : "meeting.restore", entityType: "meeting", entityId: id, before: { cancelled: was.cancelled }, after: { cancelled } })]);
}

/* ---------- Sessions and the presenter screen ---------- */

export async function openSession(c: Ctx, meetingId: string) {
  const m = await getRunnable(c, meetingId);
  if (m.cancelled) throw conflict("This meeting is cancelled.");
  const opens = m.startsAt - c.semester.settings.attendance.opensBeforeMin * MIN;
  if (c.now < opens - DAY) throw conflict("You can open attendance from the day before the meeting.");
  const id = newId(c.now);
  await runAll(c.db, [c.db.insert(t.attendanceSessions).values({ id, meetingId, openedBy: c.user.realPersonId, openedAt: c.now, closesAt: m.endsAt }).onConflictDoNothing()]);
  // Opened after the fact: everyone expected starts as absent, and the lead marks who came.
  if (c.now >= m.endsAt) await finalize(c.db, m, c.semester.settings.attendance.limits[m.kind], c.now);
  const [s] = await c.db.select({ id: t.attendanceSessions.id }).from(t.attendanceSessions).where(eq(t.attendanceSessions.meetingId, meetingId));
  return { sessionId: s!.id, past: c.now >= m.endsAt };
}

export async function liveSession(c: Ctx, sessionId: string, withCode: boolean) {
  const [row] = await c.db.select({ s: t.attendanceSessions, m: M }).from(t.attendanceSessions).innerJoin(M, eq(M.id, t.attendanceSessions.meetingId)).where(and(eq(t.attendanceSessions.id, sessionId), eq(M.semesterId, c.semester.id)));
  if (!row || !canRunMeeting(c.user, row.m)) throw notFound("That attendance session");
  const { m } = row;
  const [[n], [e]] = await c.db.batch([
    c.db.select({ in: sql<number>`count(*)`, flagged: sql<number>`coalesce(sum(${R.flagged}),0)` }).from(R).where(and(eq(R.meetingId, m.id), inArray(R.status, ["present", "late"]))),
    c.db.select({ n: sql<number>`count(*)` }).from(t.members).where(audience(m, etDate(m.startsAt), true)),
  ]);
  const a = c.semester.settings.attendance, open = !m.cancelled && c.now >= m.startsAt - a.opensBeforeMin * MIN && c.now < m.endsAt;
  return {
    meeting: { id: m.id, title: m.title, startsAt: m.startsAt, endsAt: m.endsAt, location: m.location }, checkedIn: n!.in, flagged: n!.flagged, expected: e!.n,
    opensAt: m.startsAt - a.opensBeforeMin * MIN, state: open ? "open" : c.now >= m.endsAt || m.cancelled ? "closed" : "early",
    ...(open && withCode ? { token: await qrToken(c.env.QR_KEY, sessionId, c.now), code: await shortCode(c.env.QR_KEY, sessionId, windowOf(c.now)), nextInMs: WINDOW_MS - (c.now % WINDOW_MS) } : {}),
  };
}

/* ---------- Check-in ---------- */

async function openSessionById(db: Db, id: string, now: number) {
  const [r] = await db.select({ s: t.attendanceSessions, m: M }).from(t.attendanceSessions).innerJoin(M, eq(M.id, t.attendanceSessions.meetingId)).where(eq(t.attendanceSessions.id, id));
  return r && !r.m.cancelled && now < r.m.endsAt ? r : null;
}
/**
 * Runs before sign-in. A live code earns a signed pass, kept in this browser until the meeting ends,
 * so a slow first sign-in can't make the code go stale.
 */
export async function claimScan(env: Env, token: string, now: number): Promise<{ pass: string; until: number; meeting: string }> {
  const db = openDb(env.DB);
  const [row] = await db.select({ demo: t.semesters.isDemo }).from(t.attendanceSessions).innerJoin(M, eq(M.id, t.attendanceSessions.meetingId)).innerJoin(t.semesters, eq(t.semesters.id, M.semesterId)).where(eq(t.attendanceSessions.id, token.split(".")[0] ?? ""));
  const clock = row?.demo ? demoClock(now) : now, sid = await readQr(env.QR_KEY, token, clock);
  const r = sid ? await openSessionById(db, sid, clock) : null;
  if (!r) throw bad("That code has expired. Scan the code on the screen again.");
  return { pass: await sign(env.SESSION_KEY, `pass:${r.s.id}:${r.m.endsAt}`), until: now + (r.m.endsAt - clock), meeting: r.m.title };
}

export interface CheckInVia { pass?: string; code?: string; device: string; location?: { lat: number; lng: number } | null }
export async function checkIn(c: Ctx, v: CheckInVia) {
  const memberId = requireMember(c);
  let sid: string | null = null;
  if (v.code) {
    const open = await c.db.select({ id: t.attendanceSessions.id }).from(t.attendanceSessions).innerJoin(M, eq(M.id, t.attendanceSessions.meetingId))
      .where(and(isNull(t.attendanceSessions.finalizedAt), gte(t.attendanceSessions.closesAt, c.now), eq(M.semesterId, c.semester.id)));
    sid = await matchCode(c.env.QR_KEY, v.code, open.map((x) => x.id), c.now);
    if (!sid) throw bad("That code isn't right, or it has changed. Use the one on the screen now.");
  } else {
    const msg = await unsign(c.env.SESSION_KEY, v.pass);
    const [tag, id, until] = msg?.split(":") ?? [];
    if (tag !== "pass" || !id || Number(until) <= c.now) throw bad("Scan the code on the screen to check in.");
    sid = id;
  }
  const row = await openSessionById(c.db, sid, c.now);
  if (!row || row.m.semesterId !== c.semester.id) throw bad("Check-in for this meeting has closed.");
  const { m } = row;
  const status = checkInStatus(c.now, m, c.semester.settings.attendance);
  if (status === "early") throw bad(`Check-in opens at ${fmt(m.startsAt - c.semester.settings.attendance.opensBeforeMin * MIN, { hour: "numeric", minute: "2-digit" })}.`);
  if (status === "closed") throw bad("Check-in for this meeting has closed.");

  const deviceHash = b64url(await hmac(c.env.SESSION_KEY, `device:${v.device}`)).slice(0, 24);
  const [expected, [existing], sameDevice] = await c.db.batch([
    c.db.select({ id: t.members.id }).from(t.members).where(and(audience(m, etDate(m.startsAt)), eq(t.members.id, memberId))),
    c.db.select().from(R).where(and(eq(R.meetingId, m.id), eq(R.memberId, memberId))),
    c.db.select({ id: R.id }).from(R).where(and(eq(R.meetingId, m.id), eq(R.deviceHash, deviceHash), ne(R.memberId, memberId))),
  ]);
  if (!expected.length) throw bad(`You aren't on the list for ${m.title}. If that's wrong, ask whoever is running it.`);
  const [team] = m.subteamId ? await c.db.select({ name: t.subteams.name }).from(t.subteams).where(eq(t.subteams.id, m.subteamId)) : m.execTeamId ? await c.db.select({ name: t.execTeams.name }).from(t.execTeams).where(eq(t.execTeams.id, m.execTeamId)) : [];
  const done = (s: AttendanceStatus, already: boolean) => ({ name: c.user.name, meeting: m.title, kind: m.kind, team: team?.name ?? null, status: s, already, at: existing?.at ?? c.now });
  if (existing && (existing.source === "manual" || existing.status === "present" || existing.status === "late")) return done(existing.status, true);

  let geofencePass: boolean | null = null;
  const fenced = c.flags.geofence && m.geoLat != null && m.geoLng != null;
  // Coordinates are compared here and dropped. Only pass or fail is stored.
  if (fenced) geofencePass = v.location ? metres(v.location.lat, v.location.lng, m.geoLat!, m.geoLng!) <= (m.geoRadiusM ?? 150) : null;
  const why = [sameDevice.length ? "Same device used for two people" : "", fenced && geofencePass === false ? "Outside the meeting area" : "", fenced && geofencePass === null ? "Location not shared" : ""].filter(Boolean).join("; ");
  const set = { status, source: v.code ? ("code" as const) : ("qr" as const), at: c.now, deviceHash, geofencePass, flagged: !!why, flagReason: why || null };
  await runAll(c.db, [
    c.db.insert(R).values({ id: newId(c.now), meetingId: m.id, memberId, ...set }).onConflictDoUpdate({ target: [R.meetingId, R.memberId], set }),
    sameDevice.length > 0 && c.db.update(R).set({ flagged: true, flagReason: "Same device used for two people" }).where(inArray(R.id, sameDevice.map((x) => x.id))),
  ]);
  return { ...done(status, false), at: c.now };
}

/* ---------- Closing ---------- */

/** Everyone expected without a record becomes absent, or excused or pending if they asked. One statement, safe to repeat. */
export async function finalize(db: Db, m: Meeting, limit: number, now: number) {
  const day = etDate(m.startsAt);
  await runAll(db, [
    rawStmt(db, sql`insert into attendance_records (id, meeting_id, member_id, status, source, at, flagged)
      select lower(hex(randomblob(10))), ${m.id}, "members"."id", case e.status when 'approved' then 'excused' when 'pending' then 'pending' else 'absent' end, 'system', ${now}, 0
      from ${t.members} left join excuses e on e.meeting_id = ${m.id} and e.member_id = "members"."id" where ${audience(m, day, true)} on conflict do nothing`),
    db.update(t.attendanceSessions).set({ finalizedAt: now }).where(and(eq(t.attendanceSessions.meetingId, m.id), isNull(t.attendanceSessions.finalizedAt))),
    rawStmt(db, sql`insert into notifications (id, member_id, kind, title, link, dedupe_key, at)
      select lower(hex(randomblob(10))), q.member_id, 'limit',
        case when q.n > ${limit} then ${`You are over the ${KIND_LABEL[m.kind]} absence limit. Talk to E-Board.`} when q.n = ${limit} then ${`You have used every allowed absence for ${KIND_LABEL[m.kind]}.`} else ${`You have one absence left for ${KIND_LABEL[m.kind]}.`} end,
        '/attendance', ${`limit:${m.kind}:`} || q.n, ${now}
      from (select r.member_id, count(*) n from attendance_records r join meetings mm on mm.id = r.meeting_id
        where r.member_id in (select member_id from attendance_records where meeting_id = ${m.id} and status = 'absent')
          and r.status = 'absent' and mm.kind = ${m.kind} and mm.semester_id = ${m.semesterId} and mm.cancelled = 0 group by r.member_id) q
      where q.n >= ${limit - 1} and q.n > 0 on conflict do nothing`),
    tellMissed(db, m, now),
  ]);
}
export async function closeDueSessions(env: Env, now: number): Promise<number> {
  const db = openDb(env.DB);
  const due = await db.select({ m: M, settings: t.semesters.settings }).from(t.attendanceSessions).innerJoin(M, eq(M.id, t.attendanceSessions.meetingId)).innerJoin(t.semesters, eq(t.semesters.id, M.semesterId))
    .where(and(isNull(t.attendanceSessions.finalizedAt), lte(t.attendanceSessions.closesAt, now), eq(t.semesters.isDemo, false))).limit(20);
  for (const d of due) {
    if (d.m.cancelled) await db.update(t.attendanceSessions).set({ finalizedAt: now }).where(eq(t.attendanceSessions.meetingId, d.m.id));
    else await finalize(db, d.m, d.settings.attendance.limits[d.m.kind], now);
  }
  return due.length;
}

/* ---------- Session view and manual marks ---------- */

/** Everyone expected at one meeting, with their record. Leads of other teams can't open this. */
export async function meetingRoster(c: Ctx, meetingId: string) {
  const m = await getMeeting(c, meetingId);
  if (!canRunMeeting(c.user, m) && !(m.subteamId && readOf(c.user).includes(m.subteamId))) throw forbidden("Only the people running this meeting can see its list.");
  const rows = await c.db.select({ memberId: t.members.id, name: t.people.name, netid: t.people.netid, subteam: t.subteams.name, status: R.status, source: R.source, at: R.at, flagged: R.flagged, flagReason: R.flagReason, note: R.note, excuse: t.excuses.status })
    .from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).leftJoin(t.subteams, eq(t.subteams.id, t.members.subteamId))
    .leftJoin(R, and(eq(R.memberId, t.members.id), eq(R.meetingId, m.id))).leftJoin(t.excuses, and(eq(t.excuses.memberId, t.members.id), eq(t.excuses.meetingId, m.id)))
    .where(audience(m, etDate(m.startsAt))).orderBy(t.people.name);
  const [s] = await c.db.select().from(t.attendanceSessions).where(eq(t.attendanceSessions.meetingId, m.id));
  return { meeting: m, session: s ?? null, canRun: canRunMeeting(c.user, m), ownId: c.user.memberId, rows };
}

export async function markAttendance(c: Ctx, meetingId: string, memberId: string, v: { status: AttendanceStatus; note: string }) {
  const m = await getRunnable(c, meetingId);
  if (!canDecide(approver(c.user), m, memberId)) throw forbidden("You can't change your own attendance. Ask a co-lead or an admin.");
  const [member] = await c.db.select({ id: t.members.id }).from(t.members).where(and(eq(t.members.id, memberId), audience(m, "9999-12-31")));
  if (!member) throw notFound("That member");
  const [was] = await c.db.select().from(R).where(and(eq(R.meetingId, meetingId), eq(R.memberId, memberId)));
  const set = { status: v.status, note: v.note, source: "manual" as const, flagged: false, at: was?.at ?? c.now };
  await runAll(c.db, [
    c.db.insert(R).values({ id: newId(c.now), meetingId, memberId, ...set }).onConflictDoUpdate({ target: [R.meetingId, R.memberId], set }),
    audit(c, { action: "attendance.override", entityType: "attendance", entityId: meetingId, subject: memberId, before: was ? { status: was.status, source: was.source, flagReason: was.flagReason } : null, after: { meeting: m.title, status: v.status }, note: v.note }),
  ]);
}

/**
 * Attendance filled in by hand, for when nobody ran check-in. Every changed person gets their own audit entry.
 * After the meeting, anyone expected and left blank becomes absent, the same as when check-in closes on its own.
 */
export async function saveAttendance(c: Ctx, meetingId: string, v: { marks: { memberId: string; status: AttendanceStatus }[]; note: string }) {
  const m = await getRunnable(c, meetingId), past = c.now >= m.endsAt;
  if (m.cancelled) throw conflict("This meeting is cancelled.");
  if (c.now < m.startsAt - c.semester.settings.attendance.opensBeforeMin * MIN) throw conflict("This meeting hasn't started yet.");
  const marks = new Map(v.marks.map((x) => [x.memberId, x.status]));
  if ([...marks.keys()].some((id) => !canDecide(approver(c.user), m, id))) throw forbidden("You can't change your own attendance. Ask a co-lead or an admin.");
  const [people, records, [session]] = await c.db.batch([
    c.db.select({ id: t.members.id }).from(t.members).where(audience(m, "9999-12-31")),
    c.db.select().from(R).where(eq(R.meetingId, m.id)),
    c.db.select().from(t.attendanceSessions).where(eq(t.attendanceSessions.meetingId, m.id)),
  ]);
  const expected = new Set(people.map((p) => p.id)), was = new Map(records.map((r) => [r.memberId, r]));
  if ([...marks.keys()].some((id) => !expected.has(id))) throw bad("Someone on that list isn't expected at this meeting. Reload the page and try again.");
  const changed = [...marks].filter(([id, status]) => was.get(id)?.status !== status || was.get(id)?.flagged);
  await runAll(c.db, [
    past && !session && c.db.insert(t.attendanceSessions).values({ id: newId(c.now), meetingId: m.id, openedBy: c.user.realPersonId, openedAt: c.now, closesAt: m.endsAt }).onConflictDoNothing(),
    past && !session && audit(c, { action: "attendance.by_hand", entityType: "attendance", entityId: m.id, after: { meeting: m.title }, note: v.note }),
    ...changed.flatMap(([memberId, status]) => {
      const old = was.get(memberId), set = { status, note: v.note, source: "manual" as const, flagged: false, at: old?.at ?? c.now };
      return [
        c.db.insert(R).values({ id: newId(c.now), meetingId: m.id, memberId, ...set }).onConflictDoUpdate({ target: [R.meetingId, R.memberId], set }),
        audit(c, { action: "attendance.override", entityType: "attendance", entityId: m.id, subject: memberId, before: old ? { status: old.status, source: old.source, flagReason: old.flagReason } : null, after: { meeting: m.title, status }, note: v.note }),
      ];
    }),
  ]);
  if (past) await finalize(c.db, m, c.semester.settings.attendance.limits[m.kind], c.now);
  return { changed: changed.length };
}

/* ---------- Summaries ---------- */

export type KindCounts = Record<MeetingKind, Counts>;
export const emptyKinds = (): KindCounts => ({ gbody: emptyCounts(), subteam: emptyCounts(), lead: emptyCounts(), exec: emptyCounts() });

/** Counts per member, meeting type and status. Cancelled meetings and second subteams are left out. */
export async function countsFor(c: Ctx, who: SQL): Promise<Map<string, KindCounts>> {
  const rows = await c.db.select({ memberId: R.memberId, kind: M.kind, status: R.status, n: sql<number>`count(*)` }).from(t.members)
    .innerJoin(R, eq(R.memberId, t.members.id)).innerJoin(M, eq(M.id, R.meetingId)).where(and(who, eq(M.cancelled, false), or(ne(M.kind, "subteam"), eq(M.subteamId, t.members.subteamId)))).groupBy(R.memberId, M.kind, R.status);
  const out = new Map<string, KindCounts>();
  for (const r of rows) {
    if (!out.has(r.memberId)) out.set(r.memberId, emptyKinds());
    out.get(r.memberId)![r.kind][r.status] = r.n;
  }
  return out;
}
export const limitsFor = (c: Ctx, counts: KindCounts, m: { isLead: boolean; execTeamId: string | null }) =>
  (["gbody", "subteam", "lead", "exec"] as const).filter((k) => (k !== "lead" || m.isLead) && (k !== "exec" || m.execTeamId))
    .map((kind) => ({ kind, ...limitState(counts[kind].absent, c.semester.settings.attendance.limits[kind]), counts: counts[kind] }));

const isLeadSql = sql<number>`exists (select 1 from member_roles r where r.member_id = ${t.members.id} and r.role = 'subteam_lead')`;

export async function attendanceOf(c: Ctx, memberId: string) {
  const m = await getMember(c, memberId);
  const [[lead], history] = await c.db.batch([
    c.db.select({ isLead: isLeadSql }).from(t.members).where(eq(t.members.id, memberId)),
    c.db.select({ meetingId: M.id, title: M.title, kind: M.kind, startsAt: M.startsAt, endsAt: M.endsAt, cancelled: M.cancelled, slidesUrl: M.slidesUrl, breakoutTopic: M.breakoutTopic, status: R.status, note: R.note, at: R.at,
      excuse: t.excuses.status, makeup: t.makeupForms.decision, makeupAt: t.makeupForms.submittedAt, makeupDue: t.makeupForms.dueAt })
      .from(R).innerJoin(M, eq(M.id, R.meetingId)).leftJoin(t.excuses, and(eq(t.excuses.meetingId, M.id), eq(t.excuses.memberId, memberId)))
      .leftJoin(t.makeupForms, and(eq(t.makeupForms.meetingId, M.id), eq(t.makeupForms.memberId, memberId))).where(eq(R.memberId, memberId)).orderBy(desc(M.startsAt)),
  ]);
  const counts = (await countsFor(c, and(scopeForUser(c), eq(t.members.id, memberId))!)).get(memberId) ?? emptyKinds();
  return {
    limits: limitsFor(c, counts, { isLead: !!lead?.isLead, execTeamId: m.execTeamId }),
    history: history.map((h) => ({ ...h, makeupOpen: h.kind === "gbody" && !h.cancelled && ["absent", "pending", "excused"].includes(h.status) && !h.makeupAt, makeupDue: h.makeupDue ?? makeupDue(h.endsAt) })),
  };
}

/** Members by meetings for one team. */
export async function grid(c: Ctx, q: { kind: MeetingKind; teamId?: string }) {
  const u = c.user;
  let who: SQL, meet: SQL;
  if (q.kind === "exec") {
    if (!q.teamId || !(seesAll(u) || u.execLeadOf.includes(q.teamId))) throw forbidden("You can only see your own executive team.");
    who = and(eq(t.members.semesterId, c.semester.id), eq(t.members.execTeamId, q.teamId))!; meet = eq(M.execTeamId, q.teamId);
  } else {
    if (!seesAll(u) && (!q.teamId || !readOf(u).includes(q.teamId))) throw forbidden("You can only see your own subteam.");
    who = and(managedBy(c), q.teamId ? onSubteams([q.teamId]) : undefined)!;
    if (q.kind === "subteam" && !q.teamId) throw bad("Pick a subteam.");
    meet = q.kind === "subteam" ? eq(M.subteamId, q.teamId!) : eq(M.kind, q.kind);
  }
  const [members, meetings, records] = await c.db.batch([
    c.db.select({ id: t.members.id, name: t.people.name, isLead: isLeadSql }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).where(and(who, eq(t.members.active, true), q.kind === "lead" ? sql`${isLeadSql}` : undefined)).orderBy(t.people.name),
    c.db.select({ id: M.id, title: M.title, startsAt: M.startsAt, endsAt: M.endsAt }).from(M).innerJoin(t.attendanceSessions, eq(t.attendanceSessions.meetingId, M.id)).where(and(eq(M.semesterId, c.semester.id), eq(M.kind, q.kind), meet, eq(M.cancelled, false), lte(M.startsAt, c.now + HOUR))).orderBy(M.startsAt),
    c.db.select({ memberId: R.memberId, meetingId: R.meetingId, status: R.status, flagged: R.flagged }).from(t.members).innerJoin(R, eq(R.memberId, t.members.id)).innerJoin(M, eq(M.id, R.meetingId)).where(and(who, eq(M.kind, q.kind), meet, eq(M.cancelled, false))),
  ]);
  return { members, meetings, records, limit: c.semester.settings.attendance.limits[q.kind] };
}

export async function atRiskList(c: Ctx) {
  if (!oversees(c.user)) throw forbidden("Only leads and E-Board can see this.");
  const who = managedBy(c);
  const [members, counts] = await Promise.all([
    c.db.select({ id: t.members.id, name: t.people.name, netid: t.people.netid, subteam: t.subteams.name, execTeamId: t.members.execTeamId, isLead: isLeadSql }).from(t.members)
      .innerJoin(t.people, eq(t.people.id, t.members.personId)).leftJoin(t.subteams, eq(t.subteams.id, t.members.subteamId)).where(who).orderBy(t.people.name),
    countsFor(c, who),
  ]);
  const rank = { over: 0, limit: 1, warn: 2, ok: 3 };
  return members.flatMap((m) => {
    const limits = limitsFor(c, counts.get(m.id) ?? emptyKinds(), { isLead: !!m.isLead, execTeamId: m.execTeamId }).filter((l) => risky(l.state));
    return limits.length ? [{ id: m.id, name: m.name, netid: m.netid, subteam: m.subteam, limits, worst: Math.min(...limits.map((l) => rank[l.state])) }] : [];
  }).sort((a, b) => a.worst - b.worst);
}

/* ---------- Excuses ---------- */

const E = t.excuses;
export async function submitExcuse(c: Ctx, v: { meetingId: string; category: string; details: string }) {
  const memberId = requireMember(c), m = await getMeeting(c, v.meetingId);
  const [me] = await c.db.select({ id: t.members.id }).from(t.members).where(and(eq(t.members.id, memberId), audience(m, "9999-12-31")));
  if (!me) throw bad("You aren't expected at that meeting.");
  if (m.cancelled) throw bad("That meeting is cancelled, so it counts for no one.");
  const [[was], [rec]] = await c.db.batch([c.db.select().from(E).where(and(eq(E.meetingId, m.id), eq(E.memberId, memberId))), c.db.select().from(R).where(and(eq(R.meetingId, m.id), eq(R.memberId, memberId)))]);
  if (was?.status === "approved" || was?.status === "denied") throw conflict(`That request was already ${was.status}. Talk to the person who decided it.`);
  if (rec && ["present", "late"].includes(rec.status)) throw conflict("You're marked as attending that meeting.");
  const set = { category: v.category, details: v.details, submittedAt: c.now, lateNotice: isLateNotice(c.now, m.startsAt), status: "pending" as const };
  await runAll(c.db, [
    c.db.insert(E).values({ id: was?.id ?? newId(c.now), meetingId: m.id, memberId, ...set }).onConflictDoUpdate({ target: [E.meetingId, E.memberId], set }),
    rec?.status === "absent" && c.db.update(R).set({ status: "pending" }).where(eq(R.id, rec.id)),
  ]);
  return { lateNotice: set.lateNotice };
}
export async function withdrawExcuse(c: Ctx, id: string) {
  const [e] = await c.db.select().from(E).where(and(eq(E.id, id), eq(E.memberId, requireMember(c))));
  if (!e) throw notFound("That request");
  if (e.status !== "pending") throw conflict("That request has already been decided.");
  await runAll(c.db, [c.db.update(E).set({ status: "withdrawn" }).where(eq(E.id, id)), c.db.update(R).set({ status: "absent" }).where(and(eq(R.meetingId, e.meetingId), eq(R.memberId, e.memberId), eq(R.status, "pending")))]);
}
const excuseCols = { id: E.id, meetingId: M.id, meeting: M.title, kind: M.kind, subteamId: M.subteamId, execTeamId: M.execTeamId, startsAt: M.startsAt, memberId: E.memberId, name: t.people.name, subteam: t.subteams.name, category: E.category, details: E.details, submittedAt: E.submittedAt, lateNotice: E.lateNotice, status: E.status, decisionNote: E.decisionNote, decidedAt: E.decidedAt };
const excuseRows = (c: Ctx, where: SQL | undefined) => c.db.select(excuseCols).from(E).innerJoin(M, eq(M.id, E.meetingId)).innerJoin(t.members, eq(t.members.id, E.memberId)).innerJoin(t.people, eq(t.people.id, t.members.personId))
  .leftJoin(t.subteams, eq(t.subteams.id, t.members.subteamId)).where(and(eq(M.semesterId, c.semester.id), where)).orderBy(desc(E.submittedAt)).limit(300);

export const myExcuses = (c: Ctx) => excuseRows(c, eq(E.memberId, requireMember(c)));
/** Only excuses this person may decide. The reasons can be medical, so nobody else gets them. */
export async function excuseQueue(c: Ctx, all = false) {
  const u = c.user, mine = [u.isEboard ? inArray(M.kind, ["gbody", "lead"]) : undefined, u.leadOf.length ? and(eq(M.kind, "subteam"), inArray(M.subteamId, u.leadOf)) : undefined, u.execLeadOf.length ? and(eq(M.kind, "exec"), inArray(M.execTeamId, u.execLeadOf)) : undefined].filter(Boolean) as SQL[];
  if (!seesAll(u) && !mine.length) throw forbidden("Only leads and E-Board can see this.");
  const rows = await excuseRows(c, and(all ? ne(E.status, "withdrawn") : eq(E.status, "pending"), seesAll(u) ? undefined : or(...mine)));
  return rows.filter((r) => r.memberId !== u.memberId).map((r) => ({ ...r, canDecide: canDecide(approver(u), r, r.memberId) }));
}
export async function decideExcuse(c: Ctx, id: string, v: { approve: boolean; note?: string | null }) {
  const [e] = await excuseRows(c, eq(E.id, id));
  if (!e || e.status === "withdrawn") throw notFound("That request");
  if (!canDecide(approver(c.user), e, e.memberId)) throw e.memberId === c.user.memberId ? forbidden("You can't decide your own request. A co-lead or an admin will.") : notFound("That request");
  const status = v.approve ? ("approved" as const) : ("denied" as const);
  await runAll(c.db, [
    c.db.update(E).set({ status, decidedBy: c.user.realPersonId, decidedAt: c.now, decisionNote: v.note ?? null }).where(eq(E.id, id)),
    c.db.update(R).set({ status: v.approve ? "excused" : "absent" }).where(and(eq(R.meetingId, e.meetingId), eq(R.memberId, e.memberId), inArray(R.status, ["absent", "pending", "excused"]))),
    notify(c.db, c.now, { memberId: e.memberId, kind: "excuse", title: `Your excuse for ${e.meeting} was ${status}.`, link: "/attendance", dedupe: `excuse:${id}:${status}:${c.now}` }),
    audit(c, { action: "excuse.decide", entityType: "excuse", entityId: id, subject: e.memberId, before: { status: e.status }, after: { status }, note: v.note }),
  ]);
}

/* ---------- G-Body make-up forms ---------- */

const F = t.makeupForms;
/** 24 hours after the meeting ends, by the clock on the wall: Monday 6 PM becomes Tuesday 6 PM. */
export const makeupDue = (endsAt: number) => etPlusDays(endsAt, 1);

export async function submitMakeup(c: Ctx, meetingId: string, v: { reason: string; breakoutResponse: string; questions?: string | null }) {
  const memberId = requireMember(c), m = await getMeeting(c, meetingId);
  if (m.kind !== "gbody") throw bad("Make-up forms are for G-Body meetings.");
  const [[rec], [was]] = await c.db.batch([c.db.select().from(R).where(and(eq(R.meetingId, m.id), eq(R.memberId, memberId))), c.db.select().from(F).where(and(eq(F.meetingId, m.id), eq(F.memberId, memberId)))]);
  if (!rec || !["absent", "pending", "excused"].includes(rec.status)) throw bad("You weren't marked absent from that meeting.");
  if (was && was.decision !== "pending") throw conflict("E-Board has already reviewed this form.");
  const set = { ...v, submittedAt: c.now, slides: await slidesAtSending(c, m.id) };
  await runAll(c.db, [c.db.insert(F).values({ id: newId(c.now), meetingId: m.id, memberId, dueAt: makeupDue(m.endsAt), ...set }).onConflictDoUpdate({ target: [F.meetingId, F.memberId], set })]);
  return { late: c.now > makeupDue(m.endsAt) };
}
export async function makeupQueue(c: Ctx, all = false) {
  requireBoard(c);
  return c.db.select({ id: F.id, memberId: F.memberId, name: t.people.name, subteam: t.subteams.name, meeting: M.title, startsAt: M.startsAt, breakoutTopic: M.breakoutTopic, reason: F.reason, breakoutResponse: F.breakoutResponse, questions: F.questions, dueAt: F.dueAt, submittedAt: F.submittedAt, decision: F.decision, decisionNote: F.decisionNote, status: R.status, slides: F.slides })
    .from(F).innerJoin(M, eq(M.id, F.meetingId)).innerJoin(t.members, eq(t.members.id, F.memberId)).innerJoin(t.people, eq(t.people.id, t.members.personId)).leftJoin(t.subteams, eq(t.subteams.id, t.members.subteamId))
    .leftJoin(R, and(eq(R.meetingId, F.meetingId), eq(R.memberId, F.memberId))).where(and(eq(M.semesterId, c.semester.id), all ? undefined : eq(F.decision, "pending"))).orderBy(desc(F.submittedAt)).limit(300);
}
/** Finishing the form isn't enough on its own: E-Board weighs the reason and decides if the absence is restored. */
export async function decideMakeup(c: Ctx, id: string, v: { restore: boolean; note?: string | null }) {
  requireBoard(c);
  const [f] = await c.db.select({ f: F, m: M }).from(F).innerJoin(M, eq(M.id, F.meetingId)).where(and(eq(F.id, id), eq(M.semesterId, c.semester.id)));
  if (!f) throw notFound("That form");
  if (f.f.memberId === c.user.memberId) throw forbidden("You can't decide your own form. Another E-Board member will.");
  const [rec] = await c.db.select().from(R).where(and(eq(R.meetingId, f.m.id), eq(R.memberId, f.f.memberId)));
  const [ex] = await c.db.select({ s: E.status }).from(E).where(and(eq(E.meetingId, f.m.id), eq(E.memberId, f.f.memberId)));
  const decision = v.restore ? ("restored" as const) : ("not_restored" as const);
  // Undoing a restore puts the absence back, unless a separate excuse was approved.
  const status = v.restore ? "excused" : f.f.decision === "restored" && ex?.s !== "approved" && rec?.status === "excused" ? "absent" : null;
  await runAll(c.db, [
    c.db.update(F).set({ decision, decidedBy: c.user.realPersonId, decidedAt: c.now, decisionNote: v.note ?? null }).where(eq(F.id, id)),
    status && c.db.update(R).set({ status }).where(and(eq(R.meetingId, f.m.id), eq(R.memberId, f.f.memberId), inArray(R.status, ["absent", "pending", "excused"]))),
    notify(c.db, c.now, { memberId: f.f.memberId, kind: "makeup", title: v.restore ? `Your make-up for ${f.m.title} was accepted. The absence no longer counts.` : `Your make-up for ${f.m.title} was reviewed. The absence still counts.`, link: "/attendance", dedupe: `makeup:${id}:${c.now}` }),
    audit(c, { action: "makeup.decide", entityType: "makeup", entityId: id, subject: f.f.memberId, before: { decision: f.f.decision, status: rec?.status }, after: { decision, status: status ?? rec?.status }, note: v.note }),
  ]);
}
