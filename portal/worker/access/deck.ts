import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import { slidesId, slidesRecord, type Spot } from "../../shared/deck.ts";
import { type Db, runAll } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { bad, conflict, notFound, unavailable } from "../lib/http.ts";
import { notifyFrom } from "../lib/notify.ts";
import { rateLimit } from "./auth.ts";
import { audit, type Ctx, requireBoard, requireMember } from "./context.ts";
import { replaceAttachments } from "./files.ts";

const D = t.decks, V = t.deckViews, M = t.meetings, R = t.attendanceRecords;
/** Anyone with one of these missed the meeting, so the slides are theirs to go through. */
const MISSED = ["absent", "pending", "excused"] as const;

async function getGBody(c: Ctx, id: string) {
  requireBoard(c);
  const [m] = await c.db.select().from(M).where(and(eq(M.id, id), eq(M.semesterId, c.semester.id), eq(M.kind, "gbody")));
  if (!m) throw notFound("That G-Body meeting");
  return m;
}

/* ---------- Bringing the slides in ---------- */

/**
 * Passes Google's own export of a deck through to the browser, which can't fetch it directly. Only a Slides id goes in, so this can't be pointed anywhere else.
 * It works for decks anyone with the link can view. The portal has no other way into someone's Drive.
 */
export async function exportSlides(c: Ctx, id: string, type: "pdf" | "pptx") {
  requireBoard(c);
  if (slidesId(`https://docs.google.com/presentation/d/${id}/edit`) !== id) throw bad("That isn't a Google Slides link.");
  await rateLimit(c.env, `slides:${c.user.personId}`, 30, 5 * 60_000, Date.now());
  let r: Response;
  try { r = await fetch(`https://docs.google.com/presentation/d/${id}/export/${type}`, { signal: AbortSignal.timeout(60_000) }); } catch { throw unavailable("Google didn't answer. Try again in a moment."); }
  const kind = r.headers.get("content-type") ?? "";
  if (r.ok && kind.startsWith(type === "pdf" ? "application/pdf" : "application/vnd.openxmlformats")) return r.body;
  await r.body?.cancel();
  // A private deck answers with Google's sign-in page or a refusal.
  if (r.ok || [401, 403, 404].includes(r.status)) throw conflict("Google won't let the portal open that deck. In Google Slides, press Share and set General access to Anyone with the link, then try again.");
  throw unavailable("Google couldn't make a copy of that deck just now. Try again in a moment.");
}

export interface DeckInput { fileId: string; sourceUrl: string | null; ratio: number; titles: string[]; notes: string[]; spot: Spot }
export async function saveDeck(c: Ctx, meetingId: string, v: DeckInput) {
  const m = await getGBody(c, meetingId), pages = v.titles.length;
  const [f] = await c.db.select({ mime: t.files.mime }).from(t.files).where(eq(t.files.id, v.fileId));
  if (f && f.mime !== "application/pdf") throw bad("The slides need to be a PDF.");
  const set = { fileId: v.fileId, sourceUrl: v.sourceUrl, pages, ratio: v.ratio, titles: v.titles, notes: v.titles.map((_, i) => v.notes[i] ?? ""), spot: { ...v.spot, page: Math.min(v.spot.page, pages) }, updatedAt: c.now, updatedBy: c.user.realName };
  // Attaching the file also lets go of the last copy, which the weekly cleanup then removes.
  await runAll(c.db, [...await replaceAttachments(c, "deck", m.id, [{ fileId: v.fileId }]), c.db.insert(D).values({ meetingId: m.id, ...set }).onConflictDoUpdate({ target: D.meetingId, set }), audit(c, { action: "deck.save", entityType: "meeting", entityId: m.id, after: { meeting: m.title, pages, from: v.sourceUrl ? "google" : "pdf" } }), tellMissed(c.db, m, c.now)]);
}
export async function changeDeck(c: Ctx, meetingId: string, v: { spot?: Spot; shared?: boolean }) {
  const m = await getGBody(c, meetingId), [d] = await c.db.select({ pages: D.pages }).from(D).where(eq(D.meetingId, m.id));
  if (!d) throw notFound("Those slides");
  if (v.spot && v.spot.page > d.pages) throw bad("That slide isn't in the deck.");
  await runAll(c.db, [c.db.update(D).set({ ...(v.spot ? { spot: v.spot } : {}), ...(v.shared === undefined ? {} : { shared: v.shared }) }).where(eq(D.meetingId, m.id)),
    v.shared !== undefined && audit(c, { action: "deck.share", entityType: "meeting", entityId: m.id, after: { meeting: m.title, shared: v.shared } }), v.shared && tellMissed(c.db, m, c.now)]);
}
export async function removeDeck(c: Ctx, meetingId: string) {
  const m = await getGBody(c, meetingId);
  await runAll(c.db, [...await replaceAttachments(c, "deck", m.id, []), c.db.delete(V).where(eq(V.meetingId, m.id)), c.db.delete(D).where(eq(D.meetingId, m.id)), audit(c, { action: "deck.remove", entityType: "meeting", entityId: m.id, after: { meeting: m.title } })]);
}

/** For the people running the meeting: the slides, their notes, and how far everyone who missed it has got. */
export async function deckFor(c: Ctx, meetingId: string) {
  const m = await getGBody(c, meetingId);
  const [[d], missed] = await c.db.batch([
    c.db.select().from(D).where(eq(D.meetingId, m.id)),
    c.db.select({ memberId: R.memberId, name: t.people.name, subteam: t.subteams.name, status: R.status, openedAt: V.openedAt, lastAt: V.lastAt, seconds: V.seconds, sentAt: t.makeupForms.submittedAt, atSend: t.makeupForms.slides }).from(R)
      .innerJoin(t.members, eq(t.members.id, R.memberId)).innerJoin(t.people, eq(t.people.id, t.members.personId)).leftJoin(t.subteams, eq(t.subteams.id, t.members.subteamId))
      .leftJoin(V, and(eq(V.meetingId, R.meetingId), eq(V.memberId, R.memberId))).leftJoin(t.makeupForms, and(eq(t.makeupForms.meetingId, R.meetingId), eq(t.makeupForms.memberId, R.memberId)))
      .where(and(eq(R.meetingId, m.id), inArray(R.status, [...MISSED]))).orderBy(asc(t.people.name)),
  ]);
  return { meeting: { id: m.id, title: m.title, startsAt: m.startsAt, endsAt: m.endsAt, location: m.location, slidesUrl: m.slidesUrl, cancelled: m.cancelled }, deck: d ?? null,
    missed: missed.map(({ openedAt, seconds, ...x }) => ({ ...x, now: d ? slidesRecord(d.pages, openedAt === null ? null : { openedAt, seconds: seconds ?? [] }) : null })) };
}

/* ---------- For someone who missed the meeting ---------- */

/** Whether this person may open a meeting's slides because they missed it. Not until it's over, even if they were excused in advance. Speaker notes never leave deckFor. */
export async function missedSlides(c: Ctx, meetingId: string) {
  if (!c.user.memberId) return null;
  const [r] = await c.db.select({ d: D, m: M }).from(D).innerJoin(M, eq(M.id, D.meetingId)).innerJoin(R, and(eq(R.meetingId, D.meetingId), eq(R.memberId, c.user.memberId)))
    .where(and(eq(D.meetingId, meetingId), eq(D.shared, true), eq(M.semesterId, c.semester.id), eq(M.cancelled, false), lte(M.endsAt, c.now), inArray(R.status, [...MISSED])));
  return r ?? null;
}
export const canReadDeck = async (c: Ctx, meetingId: string) => {
  try { await getGBody(c, meetingId); return true; } catch { return !!(await missedSlides(c, meetingId)); }
};
export async function slidesToCatchUp(c: Ctx, meetingId: string) {
  const memberId = requireMember(c), r = await missedSlides(c, meetingId);
  if (!r) return { deck: null, seconds: [] };
  const [v] = await c.db.select().from(V).where(and(eq(V.meetingId, meetingId), eq(V.memberId, memberId)));
  return { deck: { fileId: r.d.fileId, pages: r.d.pages, ratio: r.d.ratio, titles: r.d.titles }, seconds: v?.seconds ?? [] };
}
/** Adds time to slides. The first call records that they were opened. Time can't add up faster than the clock, whatever the browser claims. */
export async function addViewing(c: Ctx, meetingId: string, seconds: Record<string, number>) {
  const memberId = requireMember(c), r = await missedSlides(c, meetingId);
  if (!r) throw notFound("Those slides");
  const at = and(eq(V.meetingId, meetingId), eq(V.memberId, memberId)), [was] = await c.db.select().from(V).where(at);
  if (!was) { await c.db.insert(V).values({ meetingId, memberId, openedAt: c.now, lastAt: c.now, seconds: [] }).onConflictDoNothing(); return { seconds: [] as number[] }; }
  const asked = Object.entries(seconds).map(([p, s]) => [Number(p), s] as const).filter(([p, s]) => Number.isInteger(p) && p >= 1 && p <= r.d.pages && s > 0), sum = asked.reduce((a, [, s]) => a + s, 0), room = Math.max(0, (c.now - was.lastAt) / 1000) + 1, k = sum > room ? room / sum : 1;
  const next = Array.from({ length: r.d.pages }, (_, i) => was.seconds[i] ?? 0);
  for (const [p, s] of asked) next[p - 1] = Math.round((next[p - 1]! + s * k) * 10) / 10;
  await c.db.update(V).set({ seconds: next, lastAt: c.now }).where(at);
  return { seconds: next };
}
/** Fixed onto the make-up form when it's sent, so looking afterwards doesn't change what E-Board reads. */
export async function slidesAtSending(c: Ctx, meetingId: string) {
  const r = await missedSlides(c, meetingId); if (!r) return null;
  const [v] = await c.db.select().from(V).where(and(eq(V.meetingId, meetingId), eq(V.memberId, c.user.memberId!)));
  return slidesRecord(r.d.pages, v ?? null);
}

/** Tells everyone who missed a meeting that its slides are waiting. Runs when attendance closes and when slides are added later. Nobody hears twice. */
export const tellMissed = (db: Db, m: { id: string; title: string }, now: number) => notifyFrom(db, now, sql`select r.member_id, 'makeup', ${`You missed ${m.title}. Look through the slides and send the make-up form.`}, ${`/attendance/makeup/${m.id}`}, ${`slides:${m.id}`}
  from attendance_records r join decks d on d.meeting_id = r.meeting_id and d.shared = 1 join meetings g on g.id = r.meeting_id and g.kind = 'gbody' and g.cancelled = 0 and g.ends_at <= ${now}
  where r.meeting_id = ${m.id} and r.status in ('absent','pending','excused') and not exists (select 1 from makeup_forms f where f.meeting_id = r.meeting_id and f.member_id = r.member_id)`);
