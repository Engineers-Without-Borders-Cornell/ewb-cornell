import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import { DAY } from "../../shared/time.ts";
import { openDb } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Env } from "../env.ts";
import { newId, randomToken, sha256, sign, unsign } from "../lib/crypto.ts";
import { tooMany, unauthorized } from "../lib/http.ts";
import { type Ctx, loadContext } from "./context.ts";

const SESSION_DAYS = 14;
const googleKeys = createRemoteJWKSet(new URL("https://www.googleapis.com/oauth2/v3/certs"));

/** Checks signature, audience, issuer, expiry, verified email, the cornell.edu domain and our nonce. */
export async function verifyGoogle(token: string, clientId: string, nonce: string, keys: JWTVerifyGetKey = googleKeys): Promise<string> {
  let p;
  try {
    p = (await jwtVerify(token, keys, { audience: clientId, issuer: ["https://accounts.google.com", "accounts.google.com"], algorithms: ["RS256"] })).payload;
  } catch { throw unauthorized("Google sign-in couldn't be verified. Please try again."); }
  if (p.nonce !== nonce) throw unauthorized("That sign-in expired. Please try again.");
  if (p.hd !== "cornell.edu" || p.email_verified !== true || typeof p.email !== "string") throw unauthorized("Use your Cornell Google account (netid@cornell.edu).");
  return p.email.toLowerCase();
}

/** Never creates an account. Null means the person isn't on the active roster. */
export async function startSession(env: Env, by: { email: string } | { personId: string }, now: number): Promise<string | null> {
  const db = openDb(env.DB);
  const [p] = await db.select().from(t.people).where("email" in by ? eq(t.people.loginEmail, by.email) : eq(t.people.id, by.personId));
  if (!p) return null;
  const token = randomToken();
  const row = { id: newId(now), tokenHash: await sha256(token), personId: p.id, createdAt: now, refreshedAt: now, expiresAt: now + SESSION_DAYS * DAY, revokedAt: null, viewSemesterId: null, demoMemberId: null };
  if (!(await loadContext(env, row, now))) return null;
  await db.insert(t.sessions).values(row);
  return sign(env.SESSION_KEY, token);
}

export async function readSession(env: Env, cookie: string | undefined, now: number): Promise<{ ctx: Ctx; refreshed: boolean } | null> {
  const token = await unsign(env.SESSION_KEY, cookie);
  if (!token) return null;
  const db = openDb(env.DB);
  const [s] = await db.select().from(t.sessions).where(and(eq(t.sessions.tokenHash, await sha256(token)), isNull(t.sessions.revokedAt), gt(t.sessions.expiresAt, now)));
  if (!s) return null;
  const ctx = await loadContext(env, s, now);
  if (!ctx) return null;
  // Sliding expiry, written at most once a day to save D1 writes.
  const refreshed = now - s.refreshedAt > DAY;
  if (refreshed) await db.update(t.sessions).set({ refreshedAt: now, expiresAt: now + SESSION_DAYS * DAY }).where(eq(t.sessions.id, s.id));
  return { ctx, refreshed };
}
export const endSession = (c: Ctx) => c.db.update(t.sessions).set({ revokedAt: c.now }).where(eq(t.sessions.id, c.user.sessionId));
export const setSessionView = (c: Ctx, v: { viewSemesterId?: string | null; demoMemberId?: string | null }) => c.db.update(t.sessions).set(v).where(eq(t.sessions.id, c.user.sessionId));

/** People to sign in as while developing locally. The route that calls this doesn't exist in production. */
export async function devPeople(env: Env) {
  const db = openDb(env.DB);
  return db.select({ personId: t.people.id, name: t.people.name, netid: t.people.netid }).from(t.adminGrants).innerJoin(t.people, eq(t.people.id, t.adminGrants.personId));
}

export async function rateLimit(env: Env, key: string, max: number, windowMs: number, now: number) {
  const db = openDb(env.DB), slot = Math.floor(now / windowMs);
  const [r] = await db.insert(t.rateLimits).values({ key: `${key}:${slot}`, count: 1, expiresAt: (slot + 1) * windowMs })
    .onConflictDoUpdate({ target: t.rateLimits.key, set: { count: sql`${t.rateLimits.count} + 1` } }).returning({ count: t.rateLimits.count });
  if ((r?.count ?? 0) > max) throw tooMany("Too many tries. Wait a few minutes and try again.");
}
export const cleanupAuth = (env: Env, now: number) => {
  const db = openDb(env.DB);
  return db.batch([db.delete(t.sessions).where(lt(t.sessions.expiresAt, now - 30 * DAY)), db.delete(t.rateLimits).where(lt(t.rateLimits.expiresAt, now))]);
};
