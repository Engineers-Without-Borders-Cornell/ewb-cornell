import { beforeAll, describe, expect, it } from "vitest";
import { addDays, etDate, weekOf } from "../shared/time.ts";
import { build, call, now } from "./world.ts";

beforeAll(build);
const week = weekOf(etDate(now)), base = { subteamId: "s1", description: "", kind: "weekly", weekOf: week, dueAt: now + 3 * 864e5, points: 0, isMajor: false, uploadRequired: false, published: true };
const item = (title: string, extra: object = {}) => ({ ...base, title, ...extra });

describe("assigning work to people", () => {
  let pair = "", solo = "", everyone = "";
  it("assigns a week's tasks to different people in one go", async () => {
    const r = await call("lead1", "POST", "/deliverables/many", { items: [item("Finalize drawings for AA", { assignees: ["ann", "bob"], groupWork: true, checklist: ["Plan view", "Profile"] }), item("Fundraising", { assignees: ["newbie"], allowDone: true }), item("Read the onboarding packet")] });
    expect(r.status).toBe(200); [pair, solo, everyone] = r.body.ids;
    expect((await call("lead1", "POST", "/deliverables/many", { items: [item("x", { assignees: ["cat"] })] })).status).toBe(400);
    expect((await call("ann", "POST", "/deliverables/many", { items: [item("x")] })).status).toBe(403);
  });
  it("shows named work only to those people and the subteam's leads", async () => {
    const mine = async (who: string) => (await call(who, "GET", "/deliverables")).body.filter((d: { isMine: boolean }) => d.isMine).map((d: { title: string }) => d.title);
    expect(await mine("ann")).toEqual(expect.arrayContaining(["Finalize drawings for AA", "Read the onboarding packet"])); expect(await mine("ann")).not.toContain("Fundraising");
    expect((await call("cat", "GET", `/deliverables/${pair}`)).status).toBe(404);
    expect((await call("lead1", "GET", `/deliverables/${pair}`)).body.assignees.map((a: { name: string }) => a.name)).toEqual(["ann", "bob"]);
    expect((await call("ann", "GET", "/notifications")).body.items.map((n: { title: string }) => n.title)).not.toContain("New: Fundraising");
  });
  it("lets one person hand in for the pair, and the lead review each", async () => {
    expect((await call("ann", "PUT", `/deliverables/${pair}/submission`, { notes: "", attachments: [], checked: [0], submit: true })).status).toBe(400);
    expect((await call("ann", "PUT", `/deliverables/${pair}/submission`, { notes: "", attachments: [], checked: [0, 1], submit: true })).body.forGroup).toBe(2);
    const bob = (await call("bob", "GET", `/deliverables/${pair}`)).body.mine; expect(bob.status).toBe("submitted"); expect(bob.submittedBy).toBe("ann"); expect(bob.checked).toEqual([0, 1]);
    expect((await call("lead1", "GET", "/review")).body.filter((r: { deliverableId: string }) => r.deliverableId === pair)).toHaveLength(2);
  });
  it("shows group work once in meeting mode, under everyone's names", async () => {
    const items = (await call("lead1", "GET", `/present/s1/${week}`)).body.items.filter((x: { title: string }) => x.title === "Finalize drawings for AA");
    expect(items).toHaveLength(1); expect(items[0].name).toContain("ann"); expect(items[0].name).toContain("bob");
  });
  it("accepts a plain 'done' only where the lead allowed it", async () => {
    expect((await call("newbie", "PUT", `/deliverables/${solo}/submission`, { notes: "", attachments: [], submit: true, done: true })).status).toBe(200);
    expect((await call("ann", "PUT", `/deliverables/${everyone}/submission`, { notes: "", attachments: [], submit: true, done: true })).status).toBe(400);
    expect((await call("ann", "PUT", `/deliverables/${solo}/submission`, { notes: "x", attachments: [], submit: true })).status).toBe(404);
  });
  it("plans the week, and carries unfinished work to the next one", async () => {
    const p = (await call("lead1", "GET", `/deliverables/plan/s1/${week}`)).body, cur = p.weeks[1].items;
    expect(cur.find((x: { id: string }) => x.id === pair)).toMatchObject({ who: "ann, bob", done: 2, total: 2 });
    expect((await call("ann", "GET", `/deliverables/plan/s1/${week}`)).status).toBe(403);
    const next = addDays(week, 7), r = await call("lead1", "POST", `/deliverables/${everyone}/carry`, { weekOf: next, dueAt: now + 10 * 864e5 });
    const copy = (await call("lead1", "GET", `/deliverables/${r.body.id}`)).body; expect(copy.assignees).toBeNull(); expect(copy.deliverable.weekOf).toBe(next);
    expect((await call("lead1", "POST", `/deliverables/${pair}/carry`, { weekOf: next, dueAt: now + 10 * 864e5 })).status).toBe(409);
  });
  it("won't delete work someone handed in", async () => {
    expect((await call("lead1", "DELETE", `/deliverables/${pair}`)).status).toBe(409);
    const id = (await call("lead1", "POST", "/deliverables", item("Typo"))).body.id;
    expect((await call("ann", "DELETE", `/deliverables/${id}`)).status).toBe(403);
    expect((await call("lead1", "DELETE", `/deliverables/${id}`)).status).toBe(200);
  });
  it("counts named work in the grade only for those people", async () => {
    await call("lead1", "POST", "/deliverables", item("Graded pair task", { points: 10, assignees: ["ann"], dueAt: now - 864e5 }));
    const g = async (who: string) => (await call("lead1", "GET", `/grades/${who}`)).body;
    expect(JSON.stringify(await g("ann"))).not.toEqual(JSON.stringify(await g("bob")));
  });
});
