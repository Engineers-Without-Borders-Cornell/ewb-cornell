import { and, desc, eq, inArray } from "drizzle-orm";
import { progressDue, type SectionKey, type SnapshotKey } from "../../shared/progress.ts";
import { etDate, weekOf } from "../../shared/time.ts";
import { runAll } from "../db/index.ts";
import * as t from "../db/schema.ts";
import { newId } from "../lib/crypto.ts";
import { bad, conflict, forbidden, notFound } from "../lib/http.ts";
import { audit, canRunSubteam, type Ctx, oversees, readOf, seesAll } from "./context.ts";

const S = t.projectSnapshots, E = t.progressEntries;
/** Each subteam's tracker is open to its own leads and E-Board members. Admins see them all. */
async function getSubteam(c: Ctx, id: string, write = false) {
  if (!oversees(c.user)) throw forbidden("The project tracker is for subteam leads and E-Board.");
  const [s] = await c.db.select().from(t.subteams).where(and(eq(t.subteams.id, id), eq(t.subteams.semesterId, c.semester.id)));
  if (!s || !(seesAll(c.user) || readOf(c.user).includes(id))) throw notFound("That subteam");
  if (write && !canRunSubteam(c.user, id)) throw forbidden("Only this subteam's leads and E-Board members can change its tracker.");
  return s;
}

/** Which subteams have sent this week's entry. */
export async function progressOverview(c: Ctx) {
  if (!oversees(c.user)) throw forbidden("The project tracker is for subteam leads and E-Board.");
  const week = weekOf(etDate(c.now));
  const rows = await c.db.select({ id: t.subteams.id, name: t.subteams.name, submittedAt: E.submittedAt, writtenBy: E.writtenBy }).from(t.subteams)
    .leftJoin(E, and(eq(E.subteamId, t.subteams.id), eq(E.weekOf, week))).where(and(eq(t.subteams.semesterId, c.semester.id), eq(t.subteams.active, true), seesAll(c.user) ? undefined : inArray(t.subteams.id, readOf(c.user)))).orderBy(t.subteams.sort, t.subteams.name);
  return { week, dueAt: progressDue(week), subteams: rows.map((r) => ({ ...r, canEdit: canRunSubteam(c.user, r.id) })) };
}

export async function progressFor(c: Ctx, subteamId: string) {
  const s = await getSubteam(c, subteamId);
  const [[snapshot], entries] = await c.db.batch([c.db.select().from(S).where(eq(S.subteamId, subteamId)), c.db.select().from(E).where(eq(E.subteamId, subteamId)).orderBy(desc(E.weekOf))]);
  return { subteam: { id: s.id, name: s.name }, snapshot: snapshot ?? null, entries: entries.map((e) => ({ ...e, dueAt: progressDue(e.weekOf) })), canEdit: canRunSubteam(c.user, subteamId) };
}

const stale = (by: string | null | undefined) => conflict(`${by ?? "Someone"} saved a newer version. Copy your text, reload, and add it there.`);
export async function saveSnapshot(c: Ctx, subteamId: string, v: Record<SnapshotKey, string> & { version: number }) {
  await getSubteam(c, subteamId, true);
  const [was] = await c.db.select().from(S).where(eq(S.subteamId, subteamId));
  if ((was?.version ?? 0) !== v.version) throw stale(was?.updatedBy);
  const set = { ...v, version: v.version + 1, updatedBy: c.user.name, updatedAt: c.now };
  await runAll(c.db, [was ? c.db.update(S).set(set).where(and(eq(S.subteamId, subteamId), eq(S.version, v.version))) : c.db.insert(S).values({ subteamId, ...set }), audit(c, { action: "progress.snapshot", entityType: "subteam", entityId: subteamId, before: was, after: set })]);
  return { version: set.version };
}
export async function saveEntry(c: Ctx, subteamId: string, week: string, v: Record<SectionKey, string> & { writtenBy: string; version: number; submit: boolean }) {
  await getSubteam(c, subteamId, true);
  if (week !== weekOf(week)) throw bad("Weeks start on Monday.");
  if (week > weekOf(etDate(c.now))) throw bad("That week hasn't started yet.");
  const { submit, ...fields } = v;
  if (submit && !v.summary && !v.did) throw bad("Add a summary or what you did before you submit.");
  const [was] = await c.db.select().from(E).where(and(eq(E.subteamId, subteamId), eq(E.weekOf, week)));
  if ((was?.version ?? 0) !== v.version) throw stale(was?.updatedBy);
  const id = was?.id ?? newId(c.now), set = { ...fields, version: v.version + 1, updatedBy: c.user.name, updatedAt: c.now, submittedAt: was?.submittedAt ?? (submit ? c.now : null) };
  await runAll(c.db, [was ? c.db.update(E).set(set).where(and(eq(E.id, id), eq(E.version, v.version))) : c.db.insert(E).values({ id, subteamId, weekOf: week, ...set }), audit(c, { action: submit ? "progress.submit" : "progress.save", entityType: "progress_entry", entityId: id, before: was, after: set })]);
  return { version: set.version };
}
