import { sql } from "drizzle-orm";
import type { Settings } from "../../shared/settings.ts";
import { type Db, rawStmt } from "../db/index.ts";
import * as t from "../db/schema.ts";
import type { Env } from "../env.ts";
import { newId } from "./crypto.ts";

export interface Notice { memberId: string; kind: string; title: string; link: string; dedupe: string }
/** In-app delivery. The dedupe key means the same notice can't arrive twice. */
export const notify = (db: Db, now: number, n: Notice) => db.insert(t.notifications)
  .values({ id: newId(now), memberId: n.memberId, kind: n.kind, title: n.title, link: n.link, dedupeKey: n.dedupe, at: now }).onConflictDoNothing();

/** For many people at once: a select returning (member_id, kind, title, link, dedupe_key). One statement, no loop. */
export const notifyFrom = (db: Db, now: number, select: ReturnType<typeof sql>) =>
  rawStmt(db, sql`insert into notifications (id, member_id, kind, title, link, dedupe_key, read_at, at) select lower(hex(randomblob(10))), q.*, null, ${now} from (${select}) q where true on conflict do nothing`);

/* ---------- Optional providers, off by default ---------- */

export interface Provider { name: string; ready(env: Env): boolean; enabled(s: Settings): boolean; send(env: Env, msg: { to: string[]; subject: string; text: string }): Promise<void> }
async function post(url: string, headers: Record<string, string>, payload: unknown) {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(payload) });
  await r.body?.cancel();
  if (!r.ok) throw new Error(`Notification provider returned ${r.status}`);
}
export const providers: Provider[] = [
  // A Slack channel may have readers who can't see member records, so callers send counts, never names.
  { name: "slack", ready: (e) => !!e.SLACK_WEBHOOK_URL, enabled: (s) => s.notifications.slack, send: (e, m) => post(e.SLACK_WEBHOOK_URL!, {}, { text: `*${m.subject}*\n${m.text}` }) },
  { name: "email", ready: (e) => !!e.EMAIL_API_KEY && !!e.EMAIL_FROM, enabled: (s) => s.notifications.email,
    send: (e, m) => post("https://api.resend.com/emails", { authorization: `Bearer ${e.EMAIL_API_KEY}` }, { from: e.EMAIL_FROM, to: e.EMAIL_FROM, bcc: m.to, subject: m.subject, text: m.text }) },
];
export async function broadcast(env: Env, s: Settings, msg: { to: string[]; subject: string; text: string }): Promise<string[]> {
  const done: string[] = [];
  for (const p of providers) if (p.enabled(s) && p.ready(env)) {
    try { await p.send(env, msg); done.push(p.name); } catch (e) { console.error(p.name, e); }
  }
  return done;
}
