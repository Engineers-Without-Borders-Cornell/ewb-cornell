import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { MAX_FILE, PART_SIZE, signatureMatches, TYPES } from "../../shared/files.ts";
import { classifyLink, ext } from "../../shared/rules.ts";
import { DAY } from "../../shared/time.ts";
import { type Db, openDb, runAll, type Stmt } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { AttachTo } from "../db/schema.ts";
import type { Env } from "../env.ts";
import { newId } from "../lib/crypto.ts";
import { bad, conflict, forbidden, notFound, tooBig, tooMany } from "../lib/http.ts";
import { storage } from "../lib/storage.ts";
import { canReadDeck } from "./deck.ts";
import { canReadTicket } from "./tickets.ts";
import { canReadDeliverable } from "./work.ts";
import { canOnboard, canReadMember, type Ctx, readOf, requireSeesAll, runsOnboarding, seesAll, teamsOf } from "./context.ts";

const F = t.files, A = t.attachments;
const GB = 1024 ** 3;
/** What one person can upload in a day, so nobody can fill the club's storage alone. */
const DAILY = { bytes: GB, files: 200 };

export async function storageUse(c: Ctx) {
  requireSeesAll(c);
  return usage(c.db, c.env);
}
async function usage(db: Db, env: Env) {
  const [r] = await db.select({ bytes: sql<number>`coalesce(sum(${F.size}),0)`, files: sql<number>`count(*)` }).from(F).where(inArray(F.status, ["ready", "uploading"]));
  return { bytes: r!.bytes, files: r!.files, capBytes: Number(env.STORAGE_CAP_GB || 12) * GB, provider: env.STORAGE, ready: !!storage(env) };
}

export async function beginUpload(c: Ctx, v: { filename: string; size: number }) {
  const store = storage(c.env);
  if (!store) throw conflict("File uploads aren't set up yet. Share a Google Drive link instead.");
  const type = TYPES[ext(v.filename)];
  if (!type) throw bad("That file type isn't allowed. Use PDF, images, video, Office files, DWG, DXF or ZIP.");
  if (v.size > MAX_FILE) throw tooBig("Files can be up to 100 MB. Share a Google Drive link for anything bigger.");
  const [today] = await c.db.select({ bytes: sql<number>`coalesce(sum(case when ${F.status} = 'deleted' then 0 else ${F.size} end),0)`, files: sql<number>`count(*)` }).from(F).where(and(eq(F.ownerPersonId, c.user.personId), sql`${F.createdAt} > ${c.now - DAY}`));
  if (today!.bytes + v.size > DAILY.bytes || today!.files >= DAILY.files) throw tooMany("You've uploaded as much as one person can in a day. Share a Google Drive link, or try again tomorrow.");
  const use = await usage(c.db, c.env);
  if (use.bytes + v.size > use.capBytes) throw conflict("The portal's storage is full. Tell an admin, and share a Google Drive link for now.");
  const { key, state } = await store.begin(v.filename, type.mime, v.size), id = newId(c.now);
  await c.db.insert(F).values({ id, semesterId: c.semester.id, ownerMemberId: c.user.memberId, ownerPersonId: c.user.personId, provider: store.name, storageKey: key, uploadState: { next: 0, state }, filename: v.filename, mime: type.mime, size: v.size, status: "uploading", createdAt: c.now });
  return { id, partSize: PART_SIZE, parts: Math.ceil(v.size / PART_SIZE) };
}
export async function uploadPart(c: Ctx, id: string, n: number, data: ArrayBuffer) {
  const [f] = await c.db.select().from(F).where(and(eq(F.id, id), eq(F.ownerPersonId, c.user.personId)));
  if (!f) throw notFound("That upload");
  const s = f.uploadState as { next: number; state: unknown } | null;
  if (f.status === "ready" || (s && n < s.next)) return { done: f.status === "ready", next: s?.next ?? 0 }; // a retry of a part that arrived
  if (!s || n !== s.next) throw conflict(`Expected part ${s?.next ?? 0}.`);
  if (data.byteLength !== Math.min(PART_SIZE, f.size - n * PART_SIZE)) throw bad("That part is the wrong size.");
  if (n === 0 && !signatureMatches(f.filename, new Uint8Array(data, 0, Math.min(1024, data.byteLength)))) {
    await c.db.update(F).set({ status: "deleted", uploadState: null }).where(eq(F.id, id));
    throw bad(`That doesn't look like a real .${ext(f.filename)} file.`);
  }
  const store = storage(c.env, f.provider);
  if (!store) throw conflict("File storage isn't available.");
  const r = await store.part(f.storageKey, s.state, n, data, f.size, f.mime), done = (n + 1) * PART_SIZE >= f.size;
  await c.db.update(F).set(done ? { status: "ready", storageKey: r.key, uploadState: null } : { storageKey: r.key, uploadState: { next: n + 1, state: r.state } }).where(eq(F.id, id));
  return { done, next: n + 1 };
}

/* ---------- Who may read an attachment ---------- */

async function canReadEntity(c: Ctx, type: AttachTo, id: string): Promise<boolean> {
  const u = c.user, sem = c.semester.id;
  if (type === "submission") {
    const [s] = await c.db.select({ id: t.members.id, subteamId: t.members.subteamId, status: t.submissions.status, forTeam: t.deliverables.subteamId }).from(t.submissions).innerJoin(t.deliverables, eq(t.deliverables.id, t.submissions.deliverableId)).innerJoin(t.members, eq(t.members.id, t.submissions.memberId)).where(and(eq(t.submissions.id, id), eq(t.members.semesterId, sem)));
    // Subteam-mates can open finished work, but not drafts, and never scores or feedback.
    if (!s || s.id === u.memberId || seesAll(u)) return !!s;
    if (s.forTeam && !u.subteamIds.includes(s.forTeam) && !readOf(u).includes(s.forTeam)) return false;
    return canReadMember(u, s) || (s.status !== "draft" && teamsOf(u, s).some((x) => u.subteamIds.includes(x)));
  }
  if (type === "checklist" || type === "canvas") {
    const [s] = type === "checklist"
      ? await c.db.select({ id: t.members.id, subteamId: t.members.subteamId }).from(t.checklistProgress).innerJoin(t.members, eq(t.members.id, t.checklistProgress.memberId)).where(and(eq(t.checklistProgress.id, id), eq(t.members.semesterId, sem)))
      : await c.db.select({ id: t.members.id, subteamId: t.members.subteamId }).from(t.members).where(and(eq(t.members.id, id.split(":")[1] ?? ""), eq(t.members.semesterId, sem)));
    return !!s && canReadMember(u, s);
  }
  if (type === "deck") return canReadDeck(c, id);
  if (type === "ticket") return canReadTicket(c, id);
  if (type === "deliverable") return canReadDeliverable(c, id);
  if (!canOnboard(u)) return false;
  if (type === "phase") {
    const [p] = await c.db.select({ ok: t.onboardingProjects.published }).from(t.onboardingPhases).innerJoin(t.onboardingProjects, eq(t.onboardingProjects.id, t.onboardingPhases.projectId)).where(and(eq(t.onboardingPhases.id, id), eq(t.onboardingProjects.semesterId, sem)));
    return !!p && (p.ok || runsOnboarding(u) || u.isAdvisor);
  }
  const [g] = await c.db.select({ groupId: t.onboardingGroups.id }).from(t.groupUpdates).innerJoin(t.onboardingGroups, eq(t.onboardingGroups.id, t.groupUpdates.groupId)).innerJoin(t.onboardingProjects, eq(t.onboardingProjects.id, t.onboardingGroups.projectId)).where(and(eq(t.groupUpdates.id, id), eq(t.onboardingProjects.semesterId, sem)));
  if (!g) return false;
  if (runsOnboarding(u) || u.isAdvisor) return true;
  const [me] = u.memberId ? await c.db.select().from(t.onboardingGroupMembers).where(and(eq(t.onboardingGroupMembers.groupId, g.groupId), eq(t.onboardingGroupMembers.memberId, u.memberId))) : [];
  return !!me;
}

export async function readFile(c: Ctx, id: string, range: string | null) {
  const [f] = await c.db.select().from(F).where(and(eq(F.id, id), eq(F.semesterId, c.semester.id), eq(F.status, "ready")));
  if (!f) throw notFound("That file");
  if (f.ownerPersonId !== c.user.personId) {
    const at = await c.db.select().from(A).where(eq(A.fileId, id)).limit(10);
    let ok = false;
    for (const a of at) if ((ok = await canReadEntity(c, a.entityType, a.entityId))) break;
    if (!ok) throw notFound("That file");
  }
  const o = await storage(c.env, f.provider)?.get(f.storageKey, range);
  if (!o) throw notFound("That file");
  return { file: f, ...o };
}

/* ---------- Attachments ---------- */

export interface AttachInput { fileId?: string; url?: string; label?: string }
export type Attachment = { id: string; entityId: string; kind: "file" | "drive" | "linear" | "github" | "link"; fileId: string | null; url: string | null; driveFileId: string | null; label: string | null; filename: string | null; mime: string | null; size: number | null };

/** Callers check access to the entities first. */
export async function attachmentsOf(db: Db, type: AttachTo, ids: string[]): Promise<Map<string, Attachment[]>> {
  const out = new Map<string, Attachment[]>();
  if (!ids.length) return out;
  const rows = await db.select({ id: A.id, entityId: A.entityId, kind: A.kind, fileId: A.fileId, url: A.url, driveFileId: A.driveFileId, label: A.label, filename: F.filename, mime: F.mime, size: F.size })
    .from(A).leftJoin(F, eq(F.id, A.fileId)).where(and(eq(A.entityType, type), sql`${A.entityId} in (select value from json_each(${JSON.stringify(ids)}))`)).orderBy(asc(A.sort));
  for (const r of rows) out.set(r.entityId, [...(out.get(r.entityId) ?? []), r]);
  return out;
}
/** Checks that each file is yours, already attached here, or in `allowed` (files the caller has already checked), and returns statements that replace the list. */
export async function replaceAttachments(c: Ctx, type: AttachTo, entityId: string, list: AttachInput[], allowed: string[] = []): Promise<Stmt[]> {
  const ids = list.flatMap((a) => (a.fileId ? [a.fileId] : []));
  const existing = (await attachmentsOf(c.db, type, [entityId])).get(entityId) ?? [];
  const own = ids.length ? await c.db.select({ id: F.id }).from(F).where(and(inArray(F.id, ids), eq(F.status, "ready"), eq(F.semesterId, c.semester.id), eq(F.ownerPersonId, c.user.personId))) : [];
  for (const id of ids) if (!own.some((o) => o.id === id) && !existing.some((e) => e.fileId === id) && !allowed.includes(id)) throw forbidden("You can only attach files you uploaded.");
  const rows = list.map((a, sort) => {
    if (a.fileId) return { kind: "file" as const, fileId: a.fileId, url: null, driveFileId: null, label: a.label ?? null, sort };
    const link = a.url ? classifyLink(a.url) : null;
    if (!link) throw bad("Links must start with https://");
    return { kind: link.kind, fileId: null, url: a.url!, driveFileId: link.driveFileId, label: a.label ?? null, sort };
  });
  return [c.db.delete(A).where(and(eq(A.entityType, type), eq(A.entityId, entityId))), ...rows.map((r) => c.db.insert(A).values({ id: newId(c.now), entityType: type, entityId, ...r }))];
}

/** Uploads abandoned for a day, plus finished files nothing points to after a week. */
export async function cleanupFiles(env: Env, now: number): Promise<number> {
  const db = openDb(env.DB);
  const stale = await db.select().from(F).where(sql`(${F.status} = 'uploading' and ${F.createdAt} < ${now - DAY}) or (${F.status} = 'ready' and ${F.createdAt} < ${now - 7 * DAY} and not exists (select 1 from attachments a where a.file_id = ${F.id}))`).limit(15);
  for (const f of stale) { try { await storage(env, f.provider)?.remove(f.storageKey); } catch (e) { console.error("cleanup", f.id, e); } }
  await runAll(db, stale.map((f) => db.update(F).set({ status: "deleted", uploadState: null }).where(eq(F.id, f.id))));
  return stale.length;
}
