import { beforeAll, expect, it } from "vitest";
import worker from "../worker/index.ts";
import * as t from "../worker/db/schema.ts";
import { build, db, env, login, meetingRow, ORIGIN, past } from "./world.ts";

/** The free plan allows 50 D1 queries per request. A batch counts as one. */
let n = 0;
const real = env.DB, inner = new WeakMap<object, D1PreparedStatement>();
const wrap = (s: D1PreparedStatement): D1PreparedStatement => {
  const w = { bind: (...a: unknown[]) => wrap(s.bind(...a)), all: () => (n++, s.all()), run: () => (n++, s.run()), raw: (o?: never) => (n++, s.raw(o!)), first: (c?: never) => (n++, s.first(c!)) } as unknown as D1PreparedStatement;
  inner.set(w, s); return w;
};
const counted = { prepare: (q: string) => wrap(real.prepare(q)), batch: (l: D1PreparedStatement[]) => (n++, real.batch(l.map((s) => inner.get(s)!))) } as unknown as D1Database;

beforeAll(async () => { await build(); await db.insert(t.meetings).values(Array.from({ length: 14 }, (_, i) => meetingRow(`w${i}`, past(i + 1)))); });

it("keeps the heaviest pages well under the free plan's query limit", async () => {
  const seen: Record<string, number> = {};
  for (const who of ["root", "lead1"]) for (const p of ["/dashboard", "/me", "/grades", "/attendance/at-risk", "/deliverables", "/canvas", "/development/ann", "/grades/ann", "/exports/gradebook", "/roster", "/notifications", "/progress", "/progress/s1", "/tasks/team/subteam/s1", "/tasks", "/account", "/account/calendar"]) {
    if (who === "lead1" && ["/exports/gradebook", "/roster"].includes(p)) continue;
    n = 0; const r = await worker.fetch(new Request(`${ORIGIN}/api${p}`, { headers: { cookie: await login(who) } }) as never, { ...env, DB: counted }); expect(r.status, p).toBe(200); seen[`${who} ${p}`] = n;
  }
  expect(Math.max(...Object.values(seen)), JSON.stringify(seen)).toBeLessThan(30); console.log(JSON.stringify(seen));
});
