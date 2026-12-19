import { beforeAll, describe, expect, it } from "vitest";
import { branchName, cycleStats, mentioned, parseIdentifier, planCycles } from "../shared/tickets.ts";
import { fmt } from "../shared/time.ts";
import { rollCycles } from "../worker/access/tickets.ts";
import * as t from "../worker/db/schema.ts";
import { eq } from "drizzle-orm";
import { build, call, db, now, raw } from "./world.ts";

beforeAll(build);
const enable = (who = "lead1", extra = {}) => call(who, "PUT", "/tickets/teams/s1/settings", { key: "DOM", enabled: true, replacesDeliverables: false, cycleWeeks: 1, cyclePoints: 10, ...extra });
const bundle = async () => (await call("lead1", "GET", "/tickets/teams/s1")).body;

describe("issue tracker rules", () => {
  it("parses identifiers and finds them in pull requests", () => {
    expect(parseIdentifier("dom-12")).toEqual({ key: "DOM", number: 12 }); expect(parseIdentifier("12")).toBeNull();
    expect(mentioned("DOM", "Fix DOM-3 and dom-14", "feature/dom-7-thing", "ADOM-9 no, DOM-31x no")).toEqual([3, 14, 7]);
    expect(branchName("DOM", 4, "Fix the Leach-field calc!")).toBe("dom-4-fix-the-leach-field-calc");
  });
  it("plans Monday-to-Sunday cycles in New York time", () => {
    const p = planCycles(Date.parse("2026-11-04T15:00:00Z"), "2026-11-30", 1, 1);
    expect(p.map((x) => x.weekOf)).toEqual(["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"]);
    expect(fmt(p[0]!.endsAt, { weekday: "long", hour: "numeric", minute: "2-digit" })).toBe("Sunday 11:59 PM");
  });
  it("counts points when the team estimates, and issues when it doesn't", () => {
    const i = (stateType: "completed" | "started" | "canceled", estimate: number | null) => ({ stateType, estimate, completedAt: null, createdAt: 0, assigneeMemberId: null });
    expect(cycleStats([i("completed", 3), i("started", 5), i("canceled", 8)])).toMatchObject({ unit: "points", scope: 8, completed: 3, percent: 38 });
    expect(cycleStats([i("completed", null), i("started", null)])).toMatchObject({ unit: "issues", scope: 2, completed: 1 });
  });
});

describe("issue tracker access", () => {
  it("stays hidden until a lead turns it on, and only leads can", async () => {
    expect((await call("ann", "GET", "/tickets/teams/s1/issues")).status).toBe(404);
    expect((await enable("ann")).status).toBe(403);
    expect((await enable("lead1", { key: "d!" })).status).toBe(400);
    expect((await enable()).status).toBe(200);
    expect((await call("lead2", "PUT", "/tickets/teams/s2/settings", { key: "DOM", enabled: true, replacesDeliverables: false, cycleWeeks: 1, cyclePoints: 10 })).status).toBe(409);
    expect((await bundle()).states.map((s: { name: string }) => s.name)).toContain("In Review");
  });
  it("is closed to other subteams, and read-only for advisors", async () => {
    expect((await call("cat", "GET", "/tickets/teams/s1/issues")).status).toBe(404);
    expect((await call("advisor", "GET", "/tickets/teams/s1/issues")).status).toBe(200);
    expect((await call("advisor", "POST", "/tickets/teams/s1/issues", { title: "x", description: "" })).status).toBe(403);
  });
  it("numbers issues, sends members' to Triage and leads' to Todo", async () => {
    const a = await call("ann", "POST", "/tickets/teams/s1/issues", { title: "Size the leach field", description: "" });
    const b = await call("lead1", "POST", "/tickets/teams/s1/issues", { title: "Order pipe", description: "", assigneeMemberId: "ann", priority: 2 });
    expect([a.body.identifier, b.body.identifier]).toEqual(["DOM-1", "DOM-2"]);
    const [x, y] = [(await call("ann", "GET", "/tickets/issues/DOM-1")).body.issue, (await call("ann", "GET", "/tickets/issues/dom-2")).body.issue];
    expect([x.state.type, y.state.type]).toEqual(["triage", "unstarted"]);
    expect((await call("ann", "GET", "/notifications")).body.items[0].title).toContain("DOM-2");
    expect((await call("cat", "GET", "/tickets/issues/DOM-1")).status).toBe(404);
  });
  it("records history, stamps completion and refuses another subteam's people", async () => {
    const st = (await bundle()).states, done = st.find((s: { type: string }) => s.type === "completed");
    expect((await call("bob", "PATCH", "/tickets/issues/DOM-2", { assigneeMemberId: "cat" })).status).toBe(400);
    expect((await call("bob", "PATCH", "/tickets/issues/DOM-2", { stateId: done.id, estimate: 3 })).status).toBe(200);
    const d = (await call("bob", "GET", "/tickets/issues/DOM-2")).body;
    expect(d.issue.completedAt).toBeGreaterThan(0); expect(d.activity.map((a: { field: string }) => a.field)).toEqual(expect.arrayContaining(["created", "status", "estimate"]));
    expect((await call("bob", "PATCH", "/tickets/issues/DOM-2", { parentId: d.issue.id })).status).toBe(400);
  });
  it("links blockers both ways and closes duplicates", async () => {
    await call("ann", "POST", "/tickets/teams/s1/issues", { title: "Dupe", description: "" });
    expect((await call("ann", "POST", "/tickets/issues/DOM-1/relations", { to: "DOM-2", kind: "blocked_by" })).status).toBe(200);
    expect((await call("ann", "GET", "/tickets/issues/DOM-2")).body.relations[0].label).toBe("Blocks");
    await call("ann", "POST", "/tickets/issues/DOM-3/relations", { to: "DOM-1", kind: "duplicate" });
    expect((await call("ann", "GET", "/tickets/issues/DOM-3")).body.issue.state.type).toBe("canceled");
  });
  it("lets only the author edit a comment, and a lead remove it", async () => {
    const id = (await call("ann", "POST", "/tickets/issues/DOM-1/comments", { body: "Soil test is back" })).body.id;
    expect((await call("bob", "PUT", `/tickets/comments/${id}`, { body: "no" })).status).toBe(403);
    expect((await call("bob", "DELETE", `/tickets/comments/${id}`)).status).toBe(403);
    expect((await call("lead1", "DELETE", `/tickets/comments/${id}`)).status).toBe(200);
  });
  it("closes with the feature flag", async () => {
    await call("root", "PUT", "/flags/tickets", { enabled: false });
    expect((await call("ann", "GET", "/tickets")).status).toBe(404);
    await call("root", "PUT", "/flags/tickets", { enabled: true });
    expect((await call("ann", "GET", "/tickets")).status).toBe(200);
  });
});

describe("cycles in place of deliverables", () => {
  let cycleId = "", deliverableId = "";
  it("makes a graded deliverable for each cycle when turned on", async () => {
    expect((await call("lead1", "POST", "/tickets/teams/s1/cycles/plan")).body.made).toBeGreaterThan(0);
    expect((await bundle()).cycles.every((y: { deliverableId: string | null }) => !y.deliverableId)).toBe(true);
    await enable("lead1", { replacesDeliverables: true, cyclePoints: 12 });
    const cur = (await bundle()).cycles.find((y: { phase: string }) => y.phase === "current");
    cycleId = cur.id; deliverableId = cur.deliverableId;
    expect(deliverableId).toBeTruthy();
    const d = (await call("ann", "GET", `/deliverables/${deliverableId}`)).body.deliverable; expect(d.points).toBe(12); expect(d.kind).toBe("weekly");
  });
  it("hands in a snapshot of your issues, which your lead reviews", async () => {
    await call("lead1", "PATCH", "/tickets/issues/DOM-2", { cycleId });
    expect((await call("cat", "POST", `/tickets/cycles/${cycleId}/submit`, {})).status).toBe(404);
    expect((await call("ann", "POST", `/tickets/cycles/${cycleId}/submit`, { note: "Waiting on the supplier" })).status).toBe(200);
    const mine = (await call("ann", "GET", `/deliverables/${deliverableId}`)).body.mine; expect(mine.notes).toContain("DOM-2 Order pipe (Done, 3 pts)"); expect(mine.notes).toContain("Waiting on the supplier");
    const sub = (await call("lead1", "GET", `/deliverables/${deliverableId}`)).body.review.find((r: { memberId: string }) => r.memberId === "ann").submission;
    expect((await call("lead1", "POST", `/submissions/${sub.id}/review`, { score: 11, feedback: "Good week" })).status).toBe(200);
    const c = (await call("lead1", "GET", `/tickets/cycles/${cycleId}`)).body; expect(c.review.find((r: { memberId: string }) => r.memberId === "ann").score).toBe(11); expect(c.stats.completed).toBe(3);
  });
  it("moves unfinished issues to the next cycle when one ends", async () => {
    await call("ann", "PATCH", "/tickets/issues/DOM-1", { cycleId });
    await db.update(t.ticketCycles).set({ endsAt: now - 1000 }).where(eq(t.ticketCycles.id, cycleId));
    await rollCycles(db, now);
    const [i] = await db.select().from(t.tickets).where(eq(t.tickets.number, 1));
    expect(i!.cycleId).not.toBe(cycleId); expect(i!.cycleId).toBeTruthy();
  });
});

describe("GitHub pull requests", () => {
  const send = async (secret: string, payload: unknown, event = "pull_request") => {
    const bodyText = JSON.stringify(payload), k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const sig = [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(bodyText)))].map((b) => b.toString(16).padStart(2, "0")).join("");
    return raw("POST", "/hooks/github/s1", { body: bodyText, headers: { "x-hub-signature-256": `sha256=${sig}`, "x-github-event": event, "content-type": "application/json" } });
  };
  it("refuses unsigned calls, then moves issues as PRs open and merge", async () => {
    const pr = (action: string, merged = false) => ({ action, pull_request: { html_url: "https://github.com/ewb/portal/pull/5", title: "Hydraulics for DOM-1", body: null, draft: false, merged, head: { ref: "dom-1-hydraulics" } } });
    expect((await send("wrong-secret-wrong-secret", pr("opened"))).status).toBe(403);
    const secret = (await call("lead1", "PUT", "/tickets/teams/s1/webhooks/github", { secret: "" })).body.secret;
    expect((await send(secret, pr("opened"))).status).toBe(200);
    let d = (await call("ann", "GET", "/tickets/issues/DOM-1")).body; expect(d.issue.state.name).toBe("In Review"); expect(d.links[0].state).toBe("open");
    await send(secret, pr("closed", true));
    d = (await call("ann", "GET", "/tickets/issues/DOM-1")).body; expect(d.issue.state.type).toBe("completed"); expect(d.links).toHaveLength(1); expect(d.links[0].state).toBe("merged");
  });
});
