import { beforeAll, describe, expect, it } from "vitest";
import { progressDue, weekName } from "../shared/progress.ts";
import { addDays, etDate, fmt, weekOf } from "../shared/time.ts";
import { build, call, now } from "./world.ts";

beforeAll(build);
const week = weekOf(etDate(now)), path = `/progress/s1/weeks/${week}`;
const entry = { writtenBy: "lead1", summary: "", did: "", wentWell: "", difficult: "", decisions: "", nextActions: "", lookingAhead: "", version: 0, submit: false };

describe("project tracker", () => {
  it("is due Saturday at 11:59 PM in New York, on both sides of a clock change", () => {
    for (const w of ["2026-10-26", "2026-11-02", "2027-03-08"]) expect(fmt(progressDue(w), { weekday: "long", hour: "numeric", minute: "2-digit" })).toBe("Saturday 11:59 PM");
  });
  it("numbers weeks from the first week of the semester", () => {
    expect(weekName("2027-01-25", "2027-01-25")).toBe("Week 1"); expect(weekName("2027-03-15", "2027-01-27")).toBe("Week 8"); expect(weekName("2027-01-18", "2027-01-25")).toBe("Before the semester");
  });
  it("keeps drafts, then records when it was first sent", async () => {
    expect((await call("lead1", "PUT", path, entry)).body.version).toBe(1);
    expect((await call("lead1", "GET", "/progress")).body.subteams.find((s: { id: string }) => s.id === "s1").submittedAt).toBeNull();
    expect((await call("lead1", "GET", "/dashboard")).body.due.map((d: { kind: string }) => d.kind)).toContain("Tracker");
    expect((await call("lead1", "PUT", path, { ...entry, version: 1, submit: true })).status).toBe(400);
    expect((await call("lead1", "PUT", path, { ...entry, did: "Surveyed the site", version: 1, submit: true })).body.version).toBe(2);
    const first = (await call("lead1", "GET", "/progress/s1")).body.entries[0]; expect(first.submittedAt).toBeGreaterThan(0);
    await call("lead1b", "PUT", path, { ...entry, did: "Surveyed the site twice", version: 2 });
    const second = (await call("lead1", "GET", "/progress/s1")).body.entries[0]; expect(second.did).toBe("Surveyed the site twice"); expect(second.submittedAt).toBe(first.submittedAt);
    expect((await call("lead1", "GET", "/dashboard")).body.due.map((d: { kind: string }) => d.kind)).not.toContain("Tracker");
  });
  it("won't overwrite a co-lead's newer text", async () => { const r = await call("lead1", "PUT", path, { ...entry, did: "old tab", version: 1 }); expect(r.status).toBe(409); expect(r.body.error).toContain("lead1b"); });
  it("refuses future weeks, dates that aren't Mondays and another semester's subteam", async () => {
    expect((await call("lead1", "PUT", `/progress/s1/weeks/${addDays(week, 7)}`, entry)).status).toBe(400); expect((await call("lead1", "PUT", `/progress/s1/weeks/${addDays(week, 1)}`, entry)).status).toBe(400);
    expect((await call("board", "GET", "/progress/nope")).status).toBe(404);
  });
});
