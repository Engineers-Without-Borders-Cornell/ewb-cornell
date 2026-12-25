import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import type { LeaderRole } from "../shared/handover.ts";
import { DAY, HOUR } from "../shared/time.ts";
import { DEFAULT_SETTINGS } from "../shared/settings.ts";
import { startSession } from "../worker/access/auth.ts";
import { tick } from "../worker/access/jobs.ts";
import * as t from "../worker/db/schema.ts";
import { build, call, db, env, now, raw } from "./world.ts";

const text = (o: Partial<Record<"does" | "ongoing" | "contacts" | "places" | "advice", string>> = {}) => ({ does: "", ongoing: "", contacts: "", places: "", advice: "", ...o });
const write = (who: string, key: string, does: string, version = 0) => call(who, "PUT", `/handover/${encodeURIComponent(key)}`, { ...text({ does }), version });
const roles = async (who: string) => (await call(who, "GET", "/handover")).body.roles as LeaderRole[];
const role = async (who: string, key: string) => (await roles(who)).find((r) => r.key === key)!;
const has = async (id: string) => (await db.select().from(t.memberRoles).where(eq(t.memberRoles.memberId, id))).map((r) => `${r.role}:${r.scopeId}`).sort();
const member = async (id: string) => (await db.select().from(t.members).where(eq(t.members.id, id)))[0]!;
const move = (who: string, v: object) => call(who, "POST", "/handover/move", { keep: false, roles: [], ...v });
const s1 = { role: "subteam_lead", scopeId: "s1" }, x1 = { role: "exec_lead", scopeId: "x1" }, board = { role: "eboard", scopeId: "" };

beforeAll(async () => {
  await build();
  await db.update(t.members).set({ title: "President" }).where(eq(t.members.id, "board"));
});

describe("handover notes", () => {
  it("are open to people with that role and to admins", async () => {
    expect((await write("lead1", "subteam:domestic", "Order the pipe early")).status).toBe(200);
    expect((await role("lead1b", "subteam:domestic")).note!.does).toBe("Order the pipe early"); expect((await role("root", "subteam:domestic")).note!.updatedBy).toBe("lead1");
    expect((await roles("lead2")).map((r) => r.key)).toEqual(["subteam:business"]); expect((await roles("exec1")).map((r) => r.key)).toEqual(["exec:talent"]); expect((await roles("board")).map((r) => r.key)).toEqual(["eboard:president"]);
    expect((await call("ann", "GET", "/handover")).status).toBe(403); expect((await write("lead2", "subteam:domestic", "x", 1)).status).toBe(404);
  });
  it("never overwrite a newer version, and keep the old text in the audit log", async () => {
    expect((await write("lead1b", "subteam:domestic", "x")).status).toBe(409); expect((await write("lead1b", "subteam:domestic", "Order the pipe in week 2", 1)).status).toBe(200);
    expect(JSON.stringify((await call("root", "GET", "/audit?action=handover")).body)).toContain("Order the pipe early");
  });
  it("follow a renamed subteam", async () => {
    await call("root", "PUT", "/subteams/s1", { name: "Local Projects" }); expect((await role("lead1", "subteam:local-projects")).note!.does).toBe("Order the pipe in week 2");
    expect((await call("root", "GET", "/handover")).body.old.map((o: { name: string }) => o.name)).toEqual(["Domestic lead"]); await call("root", "PUT", "/subteams/s1", { name: "Domestic" });
    expect((await role("lead1", "subteam:domestic")).note!.version).toBe(2);
  });
  it("stay apart in the demo", async () => {
    await call("root", "POST", "/demo", { memberId: "dm" }); expect((await call("root", "GET", "/handover")).status).toBe(403); await db.insert(t.adminGrants).values({ personId: "p_dm", at: 0 });
    const l = (await call("root", "GET", "/handover")).body; expect(l.roles.map((r: LeaderRole) => r.key)).toEqual(["demo:admin"]); expect(l.old).toEqual([]);
    expect(l.roles[0].holders.map((h: { name: string }) => h.name)).toEqual(["Demo Member"]);
    expect((await write("root", "demo:admin", "invented")).status).toBe(200); await call("root", "POST", "/demo", { memberId: null }); expect((await role("root", "admin")).note).toBeNull();
    expect((await role("root", "admin")).holders.map((h) => h.name)).toEqual(["root"]);
  });
});

describe("handing over a role", () => {
  it("moves it at once, with its notes, and tells the new person", async () => {
    expect((await move("root", { from: "lead1", to: "ann", roles: [s1] })).status).toBe(200);
    expect(await has("ann")).toEqual(["member:", "subteam_lead:s1"]); expect(await has("lead1")).toEqual(["member:"]);
    expect((await role("ann", "subteam:domestic")).note!.does).toBe("Order the pipe in week 2"); expect((await call("lead1", "GET", "/handover")).status).toBe(403); expect((await call("lead1", "GET", "/progress/s1")).status).toBe(403);
    expect((await call("ann", "GET", "/notifications")).body.items[0].title).toBe("You're now Domestic lead. Read the handover notes.");
    const log = (await call("root", "GET", "/audit?action=member.handover")).body; expect(log.map((e: { subjectMemberId: string }) => e.subjectMemberId).sort()).toEqual(["ann", "lead1"]); expect(log[0].after).toMatchObject({ from: "lead1", to: "ann", roles: ["Domestic lead"] });
  });
  it("can leave both in it for a while, and keeps someone's main subteam", async () => {
    expect((await move("root", { from: "ann", to: "cat", roles: [s1], keep: true })).status).toBe(200);
    expect(await has("ann")).toContain("subteam_lead:s1"); expect(await has("cat")).toContain("subteam_lead:s1"); expect((await member("cat")).subteamId).toBe("s2");
    expect((await call("cat", "GET", "/me")).body.user).toMatchObject({ subteamIds: ["s2", "s1"], leadOf: ["s1"] });
  });
  it("moves an E-Board position with its title and other roles", async () => {
    await write("board", "eboard:president", "Runs E-Board"); await db.insert(t.memberRoles).values({ memberId: "board", role: "exec_lead", scopeId: "x1" });
    expect((await move("root", { from: "board", to: "bob", roles: [board, x1], title: "President" })).status).toBe(200);
    expect(await has("bob")).toEqual(["eboard:", "exec_lead:x1", "member:"]); expect((await member("bob")).title).toBe("President"); expect((await member("board")).title).toBeNull(); expect(await has("board")).toEqual(["member:"]);
    expect((await role("bob", "eboard:president")).note!.does).toBe("Runs E-Board"); expect((await member("bob")).execTeamId).toBe("x2");
  });
  it("fills an empty role, and leaves a member role behind", async () => {
    await db.delete(t.memberRoles).where(eq(t.memberRoles.memberId, "lead2")); await db.insert(t.memberRoles).values({ memberId: "lead2", role: "subteam_lead", scopeId: "s2" });
    expect((await move("root", { from: "lead2", to: "exec1", roles: [{ role: "subteam_lead", scopeId: "s2" }] })).status).toBe(200); expect(await has("lead2")).toEqual(["member:"]);
    await db.delete(t.memberRoles).where(eq(t.memberRoles.role, "exec_lead")); expect((await role("root", "exec:talent")).holders).toEqual([]);
    expect((await move("root", { from: null, to: "newbie", roles: [x1] })).status).toBe(200); expect((await member("newbie")).execTeamId).toBe("x1"); expect((await role("root", "exec:talent")).holders.map((h) => h.name)).toEqual(["newbie"]);
  });
  it("keeps an empty E-Board position on the list while it has notes", async () => {
    expect((await move("root", { from: "bob", to: "duo3", roles: [board] })).status).toBe(404); await db.update(t.members).set({ title: "Treasurer" }).where(eq(t.members.id, "bob"));
    const p = await role("root", "eboard:president"); expect(p).toMatchObject({ name: "President", holders: [] }); expect((await call("root", "GET", "/handover")).body.old.some((o: { key: string }) => o.key.startsWith("eboard"))).toBe(false); expect((await roles("bob")).map((r) => r.key)).not.toContain("eboard:president");
    expect((await move("root", { from: null, to: "bob", roles: [board], title: "President" })).status).toBe(200); expect((await role("root", "eboard:president")).holders.map((h) => h.name)).toEqual(["bob"]); expect((await roles("root")).map((r) => r.key)).not.toContain("eboard:treasurer");
  });
  it("does all of it or none", async () => {
    const before = await has("ann"); expect((await move("root", { from: "ann", to: "lead2", roles: [s1, x1] })).status).toBe(409); expect(await has("ann")).toEqual(before); expect(await has("lead2")).toEqual(["member:"]);
    expect((await move("root", { from: null, to: "lead2", roles: [{ role: "subteam_lead", scopeId: "nope" }] })).status).toBe(400);
    await db.update(t.members).set({ active: false }).where(eq(t.members.id, "lead2")); expect((await move("root", { from: "ann", to: "lead2", roles: [s1] })).status).toBe(409); await db.update(t.members).set({ active: true }).where(eq(t.members.id, "lead2"));
    expect((await move("root", { from: "ann", to: "ann_old", roles: [s1] })).status).toBe(404);
  });
  it("lets an admin pass on their own role and admin access, but never take one", async () => {
    await db.insert(t.adminGrants).values({ personId: "p_board2", at: 0 });
    expect((await move("board2", { from: "ann", to: "board2", roles: [s1] })).status).toBe(403);
    expect((await move("board2", { from: "board2", to: "lead1", roles: [board], title: "Secretary", admin: true })).status).toBe(200);
    expect(await has("board2")).toEqual(["member:"]); expect((await call("lead1", "GET", "/me")).body.user).toMatchObject({ isAdmin: true, isBoard: true, title: "Secretary" });
    // The new admin finishes the job, so there is never a moment without one.
    expect((await call("board2", "GET", "/roster")).status).toBe(200); expect((await call("lead1", "PUT", "/admins/board2", { grant: false })).status).toBe(200); expect((await call("board2", "GET", "/roster")).status).toBe(403);
    expect((await move("bob", { from: "ann", to: "cat", roles: [s1] })).status).toBe(403);
  });
});

describe("a new semester", () => {
  it("starts with the notes, and shows how the last one ended", async () => {
    await db.insert(t.progressEntries).values(["2026-04-06", "2026-04-13", "2026-04-20", "2026-04-27"].map((weekOf, i) => ({ id: `pe${i}`, subteamId: "s1", weekOf, did: `did ${weekOf}`, difficult: "private trouble", nextActions: "call the mentor", submittedAt: i === 3 ? null : now, updatedAt: now })));
    const id = (await call("root", "POST", "/semesters", { name: "Next", startsOn: "2100-01-01", endsOn: "2100-05-01" })).body.id; await call("root", "POST", "/me/semester", { id });
    expect((await roles("root")).filter((r) => r.kind !== "admin").every((r) => r.holders.length === 0)).toBe(true);
    await call("root", "POST", "/roster/import", { apply: true, rows: [{ netid: "duo2", name: "New Lead", subteam: "Domestic", roles: "member;lead" }, { netid: "ann", name: "ann", subteam: "Business" }] }); await call("root", "POST", `/semesters/${id}/activate`);
    const [p] = await db.select().from(t.people).where(eq(t.people.netid, "duo2")); expect(p!.name).toBe("New Lead");
    const cookie = `ewb_session=${await startSession(env, { personId: p!.id }, Date.now())}`;
    const mine = (await (await raw("GET", "/handover", { headers: { cookie } })).json() as { roles: LeaderRole[] }).roles; expect(mine.map((r) => r.key)).toEqual(["subteam:domestic"]); expect(mine[0]!.note!.does).toBe("Order the pipe in week 2");
    expect(mine[0]!.past.map((w) => w.weekOf)).toEqual(["2026-04-20", "2026-04-13", "2026-04-06"]); expect(mine[0]!.past[0]).toEqual({ semester: "Test Term", weekOf: "2026-04-20", did: "did 2026-04-20", nextActions: "call the mentor", lookingAhead: "" });
    // Last semester's lead isn't one now, so neither the notes nor the tracker are theirs any more.
    expect((await call("ann", "GET", "/handover")).status).toBe(403); await call("ann", "POST", "/me/semester", { id: "sem" }); expect((await call("ann", "GET", "/handover")).status).toBe(403);
    await call("root", "POST", "/semesters/sem/activate"); await call("root", "POST", "/me/semester", { id: "sem" });
  });
  it("reminds people once, two weeks before the end, if their notes are old", async () => {
    await db.insert(t.semesters).values({ id: "x", name: "x", startsOn: "2019-01-01", endsOn: "2019-05-01", status: "archived", settings: DEFAULT_SETTINGS }); await db.update(t.semesters).set({ endsOn: "2027-05-10" }).where(eq(t.semesters.id, "sem"));
    const told = async () => (await db.select().from(t.notifications)).filter((n) => n.kind === "handover").map((n) => n.memberId).sort(), at = (d: string) => Date.parse(`${d}T15:00:00Z`);
    await tick(env, at("2027-04-20")); expect(await told()).toEqual([]);
    await db.update(t.handoverNotes).set({ updatedAt: at("2027-04-25") }).where(eq(t.handoverNotes.roleKey, "eboard:president"));
    await tick(env, at("2027-04-27")); const first = await told(); expect(first).toEqual(expect.arrayContaining(["ann", "cat", "lead1b"])); expect(first).not.toContain("bob"); expect(first).not.toContain("lead2");
    await tick(env, at("2027-04-27") + DAY + HOUR); expect(await told()).toEqual(first);
  });
});
