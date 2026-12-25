import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { DAY, HOUR } from "../shared/time.ts";
import * as t from "../worker/db/schema.ts";
import worker from "../worker/index.ts";
import { build, call, db, env, forget, now, ORIGIN, raw } from "./world.ts";

/** Each of these was once possible. They stay here so it can't come back. */
beforeAll(async () => {
  await build();
  for (const [who, s, key] of [["lead1", "s1", "DOM"], ["lead2", "s2", "BIZ"]]) expect((await call(who!, "PUT", `/tickets/teams/${s}/settings`, { key, enabled: true, replacesDeliverables: true, cycleWeeks: 1, cyclePoints: 10 })).status).toBe(200);
});
const task = (o: Partial<typeof t.deliverables.$inferInsert> & { id: string }) => db.insert(t.deliverables).values({ semesterId: "sem", subteamId: "s1", title: o.id, kind: "weekly", weekOf: "2026-01-05", dueAt: now + DAY, points: 5, published: true, ...o });
const file = (id: string, owner: string) => db.insert(t.files).values({ id, semesterId: "sem", ownerMemberId: owner, ownerPersonId: `p_${owner}`, provider: "r2", storageKey: id, filename: `${id}.pdf`, mime: "application/pdf", size: 3, status: "ready", createdAt: now });

describe("a lead can't reach into another subteam's issue tracker", () => {
  let issue = "", label = "", project = "", milestone = "";
  beforeAll(async () => {
    label = (await call("lead1", "POST", "/tickets/teams/s1/labels", { name: "bug", color: "#000000" })).body.id;
    project = (await call("lead1", "POST", "/tickets/teams/s1/projects", { name: "Leach field", description: "", status: "planned", leadMemberId: null, startDate: null, targetDate: null, milestones: [{ name: "Survey", targetDate: null }] })).body.id;
    milestone = (await db.select().from(t.ticketMilestones).where(eq(t.ticketMilestones.projectId, project)))[0]!.id;
    issue = (await call("lead1", "POST", "/tickets/teams/s1/issues", { title: "Dig", description: "", labelIds: [label], projectId: project, milestoneId: milestone })).body.id;
  });
  it("labels", async () => {
    expect((await call("lead2", "DELETE", `/tickets/teams/s2/labels/${label}`)).status).toBe(404);
    expect(await db.select().from(t.ticketLabelLinks).where(eq(t.ticketLabelLinks.labelId, label))).toHaveLength(1);
  });
  it("projects and milestones", async () => {
    expect((await call("lead2", "DELETE", `/tickets/teams/s2/projects/${project}`)).status).toBe(404);
    expect((await db.select().from(t.tickets).where(eq(t.tickets.id, issue)))[0]).toMatchObject({ projectId: project, milestoneId: milestone });
    expect(await db.select().from(t.ticketMilestones).where(eq(t.ticketMilestones.id, milestone))).toHaveLength(1);
  });
  it("cycles, and the graded deadline behind them", async () => {
    await call("lead1", "POST", "/tickets/teams/s1/cycles/plan");
    const y = (await db.select().from(t.ticketCycles).where(eq(t.ticketCycles.subteamId, "s1")))[0]!; expect(y.deliverableId).toBeTruthy();
    const due = async () => (await db.select().from(t.deliverables).where(eq(t.deliverables.id, y.deliverableId!)))[0]!.dueAt, was = await due();
    expect((await call("lead2", "PUT", `/tickets/teams/s2/cycles/${y.id}`, { name: "x", startWeek: "2050-01-03", weeks: 1 })).status).toBe(404);
    expect(await due()).toBe(was);
  });
  it("only a lead or the author archives an issue, one at a time or in bulk", async () => {
    expect((await call("ann", "POST", `/tickets/issues/${issue}/archive`, { archived: true })).status).toBe(403);
    expect((await call("ann", "POST", "/tickets/issues/bulk", { ids: [issue], patch: { archived: true } })).status).toBe(403);
    expect((await call("lead1", "POST", "/tickets/issues/bulk", { ids: [issue], patch: { archived: true } })).status).toBe(200);
  });
  it("the same label sent twice counts once", async () => {
    const r = await call("ann", "POST", "/tickets/teams/s1/issues", { title: "Twice", description: "", labelIds: [label, label] }); expect(r.status).toBe(200);
    expect((await call("ann", "PATCH", `/tickets/issues/${r.body.id}`, { labelIds: [] })).status).toBe(200);
    expect((await call("ann", "PATCH", `/tickets/issues/${r.body.id}`, { labelIds: [label, label] })).status).toBe(200);
  });
  it("deleting is for the subteam's own leads, and still works for them", async () => {
    for (const path of [`labels/${label}`, `projects/${project}`]) { expect((await call("ann", "DELETE", `/tickets/teams/s1/${path}`)).status).toBe(403); expect((await call("advisor", "DELETE", `/tickets/teams/s1/${path}`)).status).toBe(403); expect((await call("cat", "DELETE", `/tickets/teams/s1/${path}`)).status).toBe(404); }
    expect((await call("lead1", "DELETE", `/tickets/teams/s1/labels/${label}`)).status).toBe(200);
    expect((await call("lead1", "DELETE", `/tickets/teams/s1/projects/${project}`)).status).toBe(200);
  });
});

describe("graded work", () => {
  it("can't be swapped after the deadline while keeping its on-time stamp", async () => {
    await task({ id: "swap", dueAt: now + DAY });
    expect((await call("ann", "PUT", "/deliverables/swap/submission", { notes: "placeholder", attachments: [], submit: true })).status).toBe(200);
    await db.update(t.deliverables).set({ dueAt: now - 2 * DAY }).where(eq(t.deliverables.id, "swap"));
    expect((await call("ann", "PUT", "/deliverables/swap/submission", { notes: "the real work", attachments: [], submit: false })).status).toBe(409);
    expect((await call("ann", "GET", "/deliverables/swap")).body.mine.notes).toBe("placeholder");
    expect((await call("ann", "PUT", "/deliverables/swap/submission", { notes: "the real work", attachments: [], submit: true })).body.daysLate).toBeGreaterThan(0);
  });
  it("keeps drafts to the leads of the subteam they're for", async () => {
    await task({ id: "secret", subteamId: "s2", published: false }); await task({ id: "secret_all", subteamId: null, published: false });
    await db.insert(t.memberSubteams).values({ memberId: "lead1", subteamId: "s2" });
    const seen = async (who: string) => (await call(who, "GET", "/deliverables")).body.map((d: { id: string }) => d.id);
    expect((await call("lead1", "GET", "/deliverables/secret")).status).toBe(404); expect(await seen("lead1")).not.toContain("secret"); expect(await seen("lead1")).not.toContain("secret_all");
    expect((await call("lead2", "GET", "/deliverables/secret")).status).toBe(200); expect(await seen("root")).toEqual(expect.arrayContaining(["secret", "secret_all"]));
    await db.delete(t.memberSubteams).where(eq(t.memberSubteams.memberId, "lead1"));
  });
  it("a co-lead can carry over a task that has files on it", async () => {
    await task({ id: "withfile" }); await file("f_lead1b", "lead1b"); await db.insert(t.attachments).values({ id: "at1", entityType: "deliverable", entityId: "withfile", kind: "file", fileId: "f_lead1b" });
    const r = await call("lead1", "POST", "/deliverables/withfile/carry", { weekOf: "2026-01-12", dueAt: now + 7 * DAY }); expect(r.status).toBe(200);
    expect((await call("ann", "GET", `/deliverables/${r.body.id}`)).body.deliverable.resources).toHaveLength(1);
    // Someone else's file still can't be attached by guessing its id.
    await file("f_cat", "cat"); expect((await call("ann", "PUT", "/deliverables/withfile/submission", { notes: "", attachments: [{ fileId: "f_cat" }], submit: true })).status).toBe(403);
  });
  it("a lead can only reorder slides for their own subteam's work", async () => {
    await task({ id: "biz", subteamId: "s2" }); await db.insert(t.memberSubteams).values({ memberId: "bob", subteamId: "s2" });
    await db.insert(t.submissions).values({ id: "sb_biz", deliverableId: "biz", memberId: "bob", status: "submitted", submittedAt: now });
    await call("lead1", "PUT", "/present/s1/order", { ids: ["sb_biz"] });
    expect((await db.select().from(t.submissions).where(eq(t.submissions.id, "sb_biz")))[0]!.presentOrder).toBeNull();
    await db.delete(t.memberSubteams).where(eq(t.memberSubteams.memberId, "bob"));
  });
});

describe("accounts", () => {
  it("changing someone's sign-in email signs out whoever was using the old one", async () => {
    expect((await call("bob", "GET", "/me")).status).toBe(200);
    expect((await call("root", "PATCH", "/members/bob", { loginEmail: "bob2@cornell.edu" })).status).toBe(200);
    expect((await call("bob", "GET", "/me")).status).toBe(401);
    expect((await call("cat", "GET", "/me")).status).toBe(200);
    const rows = [{ netid: "cat", name: "cat", subteam: "Business", login_email: "cat2@cornell.edu" }, { netid: "ann", name: "ann", subteam: "Domestic" }];
    expect((await call("root", "POST", "/roster/import", { apply: true, rows })).status).toBe(200);
    expect((await call("cat", "GET", "/me")).status).toBe(401); expect((await call("ann", "GET", "/me")).status).toBe(200);
    forget("bob"); forget("cat");
  });
  it("demo mode shows no real people", async () => {
    await db.insert(t.people).values({ id: "p_dadm", netid: "dadm", loginEmail: "dadm@demo.invalid", name: "Demo Admin" }); await db.insert(t.adminGrants).values({ personId: "p_dadm", at: 0 });
    await db.insert(t.members).values({ id: "dadm", semesterId: "demo", personId: "p_dadm", joinedOn: "2026-08-24" });
    expect((await call("board2", "POST", "/demo", { memberId: "dadm" })).status).toBe(200);
    expect((await call("board2", "GET", "/admins")).body.map((a: { netid: string }) => a.netid)).toEqual(["dadm"]);
    const r = await call("board2", "POST", "/roster/import", { apply: false, rows: [{ netid: "zz1", name: "Z", login_email: "ann@cornell.edu" }] });
    expect(JSON.stringify(r.body)).not.toContain("belongs to someone else");
    await call("board2", "POST", "/demo", { memberId: null });
  });
  it("a lead's own standing stays hidden in the gradebook when members' is", async () => {
    const mine = async () => (await call("lead1", "GET", "/grades")).body.rows.some((r: { member: { id: string } }) => r.member.id === "lead1");
    await db.insert(t.featureFlags).values({ semesterId: "sem", key: "member_grades", enabled: false }); expect(await mine()).toBe(false);
    await db.delete(t.featureFlags).where(eq(t.featureFlags.key, "member_grades"));
  });
});

describe("the front door", () => {
  const live = { ...env, DEV_LOGIN: undefined } as typeof env, go = (url: string, init: RequestInit = {}) => worker.fetch(new Request(url, { redirect: "manual", ...init }) as never, live);
  it("never answers over plain http on the live site", async () => {
    const r = await go("http://portal.example/api/auth/config?a=1"); expect(r.status).toBe(308); expect(r.headers.get("location")).toBe("https://portal.example/api/auth/config?a=1");
    expect((await go("http://portal.example/api/auth/google", { method: "POST", headers: { origin: "http://portal.example", "x-ewb": "1" }, body: "{}" })).status).toBe(403);
    expect((await go("https://portal.example/api/auth/config")).status).toBe(200);
  });
  it("sends protective headers with every answer", async () => {
    for (const p of ["/auth/config", "/me", "/nothing"]) { const h = (await raw("GET", p)).headers; expect([h.get("x-content-type-options"), h.get("x-frame-options"), h.get("strict-transport-security")]).toEqual(["nosniff", "DENY", expect.stringContaining("max-age=")]); }
  });
  it("turns away huge requests before reading them, even with no length given", async () => {
    const stream = () => new ReadableStream({ start(c) { for (let i = 0; i < 6; i++) c.enqueue(new Uint8Array(1024 * 1024)); c.close(); } });
    expect((await raw("POST", "/auth/google", { headers: { origin: ORIGIN, "x-ewb": "1" }, body: "x".repeat(3 * 1024 * 1024) })).status).toBe(413);
    expect((await raw("POST", "/auth/google", { headers: { origin: ORIGIN, "x-ewb": "1" }, body: stream(), duplex: "half" } as RequestInit)).status).toBe(413);
  });
  it("stops one person filling the club's storage", async () => {
    const big = { semesterId: "sem", ownerMemberId: "exec1", ownerPersonId: "p_exec1", provider: "r2" as const, mime: "video/mp4", size: 100 * 1024 * 1024, status: "ready" as const };
    await db.insert(t.files).values(Array.from({ length: 5 }, (_, i) => ({ ...big, id: `big${i}`, storageKey: `big${i}`, filename: `${i}.mp4`, createdAt: now - HOUR })));
    expect((await call("exec1", "POST", "/uploads", { filename: "a.pdf", size: 1000 })).status).toBe(200);
    await db.insert(t.files).values(Array.from({ length: 6 }, (_, i) => ({ ...big, id: `more${i}`, storageKey: `more${i}`, filename: `${i}.mp4`, createdAt: now - HOUR })));
    expect((await call("exec1", "POST", "/uploads", { filename: "a.pdf", size: 1000 })).status).toBe(429);
    expect((await call("ann", "POST", "/uploads", { filename: "a.pdf", size: 1000 })).status).toBe(200);
  });
});
