import { env as rawEnv } from "cloudflare:test";
import { DEFAULT_SETTINGS } from "../shared/settings.ts";
import { HOUR, MIN } from "../shared/time.ts";
import type { Role } from "../shared/enums.ts";
import { startSession } from "../worker/access/auth.ts";
import { openDb, runAll } from "../worker/db/index.ts";
import * as t from "../worker/db/schema.ts";
import worker from "../worker/index.ts";
import type { Env } from "../worker/env.ts";

export const env = rawEnv as unknown as Env;
export const db = openDb(env.DB);
export const ORIGIN = "http://localhost";

/** name: [subteam, exec team, roles, extra] */
const PEOPLE: Record<string, [string | null, string | null, [Role, string?][], Partial<typeof t.members.$inferInsert>?]> = {
  ann: ["s1", "x1", [["member"]]], bob: ["s1", "x2", [["member"]]], cat: ["s2", "x1", [["member"]]],
  lead1: ["s1", "x1", [["member"], ["subteam_lead", "s1"]]], lead1b: ["s1", "x2", [["member"], ["subteam_lead", "s1"]]], lead2: ["s2", "x2", [["member"], ["subteam_lead", "s2"]]],
  exec1: ["s2", "x1", [["member"], ["exec_lead", "x1"]]],
  board: ["s1", "x1", [["member"], ["eboard"]]], board2: ["s2", "x2", [["member"], ["eboard"]]],
  advisor: [null, null, [["advisor"]], { course: "none" }], newbie: ["s1", null, [["member"]], { course: "1400", isNew: true }],
};
export const now = Date.now();
export const meetingRow = (id: string, o: Partial<typeof t.meetings.$inferInsert> = {}) => ({ id, semesterId: "sem", kind: "gbody" as const, title: id, startsAt: now - 5 * MIN, endsAt: now + HOUR, ...o });
export const past = (days: number) => ({ startsAt: now - days * 24 * HOUR, endsAt: now - days * 24 * HOUR + HOUR });

export async function build() {
  await db.insert(t.semesters).values([
    { id: "sem", name: "Test Term", startsOn: "2020-01-01", endsOn: "2099-01-01", status: "active", settings: DEFAULT_SETTINGS },
    { id: "old", name: "Old Term", startsOn: "2019-01-01", endsOn: "2019-05-01", status: "archived", settings: DEFAULT_SETTINGS },
    { id: "demo", name: "Demo Term", startsOn: "2026-08-24", endsOn: "2026-12-07", status: "archived", isDemo: true, settings: DEFAULT_SETTINGS },
  ]);
  await db.insert(t.subteams).values([{ id: "s1", semesterId: "sem", name: "Domestic", slug: "domestic", sort: 0 }, { id: "s2", semesterId: "sem", name: "Business", slug: "business", sort: 1 }]);
  await db.insert(t.execTeams).values([{ id: "x1", semesterId: "sem", name: "Talent", slug: "talent" }, { id: "x2", semesterId: "sem", name: "Finance", slug: "finance" }]);
  await runAll(db, Object.entries(PEOPLE).flatMap(([name, [sub, exec, roles, extra]]) => [
    db.insert(t.people).values({ id: `p_${name}`, netid: name, loginEmail: `${name}@cornell.edu`, name }),
    db.insert(t.members).values({ id: name, semesterId: "sem", personId: `p_${name}`, subteamId: sub, execTeamId: exec, joinedOn: "2020-01-01", ...extra }),
    ...roles.map(([role, scopeId]) => db.insert(t.memberRoles).values({ memberId: name, role, scopeId: scopeId ?? "" })),
  ]));
  await db.insert(t.people).values([{ id: "p_root", netid: "root", loginEmail: "root@cornell.edu", name: "root" }, { id: "p_stranger", netid: "stranger", loginEmail: "stranger@cornell.edu", name: "stranger" }, { id: "p_dm", netid: "dm", loginEmail: "dm@demo.invalid", name: "Demo Member" }]);
  await db.insert(t.adminGrants).values({ personId: "p_root", at: 0 });
  await db.insert(t.members).values([{ id: "dm", semesterId: "demo", personId: "p_dm", joinedOn: "2026-08-24" }, { id: "ann_old", semesterId: "old", personId: "p_ann", joinedOn: "2019-01-01" }]);
}
const cookies = new Map<string, string>();
export async function login(who: string): Promise<string> {
  if (!cookies.has(who)) cookies.set(who, `ewb_session=${await startSession(env, { personId: `p_${who}` }, Date.now())}`);
  return cookies.get(who)!;
}
export const forget = (who: string) => cookies.delete(who);
export async function raw(method: string, path: string, init: RequestInit = {}) {
  const r = await worker.fetch(new Request(`${ORIGIN}/api${path}`, { method, ...init }) as never, env);
  return r;
}
export async function call(who: string, method: string, path: string, data?: unknown, extraCookie = ""): Promise<{ status: number; body: any; res: Response }> {
  const res = await raw(method, path, { headers: { cookie: `${await login(who)}; ${extraCookie}`, origin: ORIGIN, "x-ewb": "1", "content-type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
  const text = new TextDecoder().decode(await res.clone().arrayBuffer());
  let body: unknown = text;
  try { body = JSON.parse(text); } catch { /* csv or a file */ }
  return { status: res.status, body, res };
}
