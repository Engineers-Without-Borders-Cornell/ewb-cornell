import { and, eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { carrySpot, describeViewing, findSpot, type PageInfo, ranges, runningOrder, slidesId, slidesRecord, type Spot, UNDER_TITLE } from "../shared/deck.ts";
import { HOUR } from "../shared/time.ts";
import * as t from "../worker/db/schema.ts";
import { build, call, db, env, meetingRow, now, past } from "./world.ts";

const page = (title: string, text = title, squares: PageInfo["squares"] = []): PageInfo => ({ title, text, squares });
const DECK = [page("General Body Meeting"), page("Question of the day", "Question of the day Best place to eat?"), page("Attendance", "Attendance Take out your phone"), page("Agenda", "Agenda Question of the day Attendance Announcements")];

describe("finding where the code goes", () => {
  it("picks the attendance slide, not the agenda or a check-in assignment", () => {
    expect(findSpot(DECK)).toMatchObject({ at: "on", page: 3, by: "auto", ...UNDER_TITLE });
    expect(findSpot([page("Cover"), page("Mid-semester check-in", "Mid-semester check-ins due Friday"), page("Check in", "Scan the code")])).toMatchObject({ at: "on", page: 3 });
    expect(findSpot([page("Cover"), page("Welcome", "Welcome! Scan the QR code to mark your attendance")])).toMatchObject({ at: "on", page: 2 });
  });
  it("covers an old code, with room to grow", () => {
    const old = { x: 0.4, y: 0.35, w: 0.225, h: 0.4 }, s = findSpot([page("Attendance", "Attendance", [{ x: 0.9, y: 0.02, w: 0.05, h: 0.09 }, old])]);
    expect(s.x).toBeLessThanOrEqual(old.x); expect(s.y).toBeLessThanOrEqual(old.y); expect(s.x + s.w).toBeGreaterThanOrEqual(old.x + old.w); expect(s.y + s.h).toBeGreaterThanOrEqual(old.y + old.h);
    for (const corner of [{ x: 0.77, y: 0.58 }, { x: 0, y: 0 }]) { const e = findSpot([page("Attendance", "Attendance", [{ ...old, ...corner }])]); expect(e.x).toBeGreaterThanOrEqual(0); expect(e.y).toBeGreaterThanOrEqual(0); expect(e.x + e.w).toBeLessThanOrEqual(1); expect(e.y + e.h).toBeLessThanOrEqual(1); }
  });
  it("gives the code its own slide when there's nowhere for it", () => {
    const s = findSpot([page("Cover"), page("Icebreaker"), page("News")]); expect(s).toMatchObject({ at: "after", page: 2 });
    expect(runningOrder(3, s)).toEqual([{ page: 1, code: false }, { page: 2, code: false }, { page: 0, code: true }, { page: 3, code: false }]);
    expect(findSpot([page("Only")]).page).toBe(1);
  });
  it("keeps a spot someone chose with its slide when the deck changes", () => {
    const mine: Spot = { at: "on", page: 2, x: 0.1, y: 0.1, w: 0.3, h: 0.5, by: "hand", title: "Question of the day", bg: "#ffffff" };
    expect(carrySpot(mine, [page("New"), ...DECK])).toEqual({ ...mine, page: 3 });
    expect(carrySpot(mine, [page("A")])).toMatchObject({ page: 1, by: "hand" });
    expect(carrySpot({ ...mine, by: "auto" }, DECK)).toMatchObject({ page: 3, by: "auto" });
  });
  it("reads a Google Slides link and nothing else", () => {
    const id = "1EAYk18WDjIG-zp_0vLm3CsfQh_i8eXc67Jo2O9C6Vuc";
    for (const u of [`https://docs.google.com/presentation/d/${id}/edit?usp=sharing#slide=id.p`, `https://docs.google.com/presentation/u/1/d/${id}`, ` https://docs.google.com/a/cornell.edu/presentation/d/${id}/view `]) expect(slidesId(u)).toBe(id);
    for (const u of [`https://docs.google.com/document/d/${id}/edit`, `https://evil.test/presentation/d/${id}/edit`, `https://docs.google.com.evil.test/presentation/d/${id}`, "https://docs.google.com/presentation/d/../../x", ""]) expect(slidesId(u)).toBeNull();
  });
  it("says what someone looked at", () => {
    expect(ranges([3, 5, 7, 8, 9])).toBe("3, 5 and 7 to 9"); expect(ranges([1, 2])).toBe("1 and 2");
    expect(describeViewing(slidesRecord(4, null))).toBe("Never opened the slides");
    expect(describeViewing(slidesRecord(4, { openedAt: 1, seconds: [200, 2.9, 3] }))).toBe("Looked at 2 of 4 slides, 3 min. Missed slides 2 and 4");
    expect(describeViewing(slidesRecord(2, { openedAt: 1, seconds: [4, 5, 99] }))).toBe("Looked at all 2 slides, under a minute");
  });
});

const spot = findSpot(DECK), deck = (fileId: string) => ({ fileId, sourceUrl: "https://docs.google.com/presentation/d/1EAYk18WDjIG-zp_0vLm3CsfQh_i8eXc67Jo2O9C6Vuc/edit", ratio: 1.7778, titles: DECK.map((p) => p.title), notes: ["SECRET NOTE"], spot });
const file = (id: string, owner: string, mime = "application/pdf") => ({ id, semesterId: "sem", ownerMemberId: owner, ownerPersonId: `p_${owner}`, provider: "r2" as const, storageKey: id, filename: `${id}.pdf`, mime, size: 3, status: "ready" as const, createdAt: now });
const missed = (meetingId: string, memberId: string, status: "absent" | "present" | "excused" | "pending") => ({ id: `${meetingId}_${memberId}`, meetingId, memberId, status, source: "system" as const, at: now });
const told = async (memberId: string) => (await db.select().from(t.notifications).where(eq(t.notifications.memberId, memberId))).filter((n) => n.dedupeKey.startsWith("slides:"));
const view = async (memberId: string) => (await db.select().from(t.deckViews).where(and(eq(t.deckViews.meetingId, "old"), eq(t.deckViews.memberId, memberId))))[0];

beforeAll(async () => {
  await build();
  await db.insert(t.meetings).values([meetingRow("old", past(1)), meetingRow("soon", { startsAt: now + 24 * HOUR, endsAt: now + 25 * HOUR }), meetingRow("sub", { kind: "subteam", subteamId: "s1", ...past(1) })]);
  await db.insert(t.files).values([file("p1", "board"), file("p2", "board"), file("pic", "board", "image/png"), file("anns", "ann")]);
  for (const k of ["p1", "p2", "p3"]) await env.BUCKET!.put(k, "abc");
  await db.insert(t.attendanceRecords).values([missed("old", "ann", "absent"), missed("old", "bob", "present"), missed("old", "cat", "excused"), missed("old", "lead1", "absent"), missed("soon", "ann", "excused")]);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("slides for a G-Body", () => {
  it("are E-Board's to add, change and remove", async () => {
    for (const who of ["ann", "lead1", "exec1", "advisor"]) for (const [m, p, b] of [["PUT", "/meetings/old/deck", deck("p1")], ["PATCH", "/meetings/old/deck", { shared: false }], ["DELETE", "/meetings/old/deck", undefined], ["GET", "/meetings/old/deck", undefined]] as const) expect((await call(who, m, p, b)).status, `${who} ${m}`).toBe(403);
    expect((await call("board", "PUT", "/meetings/sub/deck", deck("p1"))).status).toBe(404);
    expect((await call("board", "PUT", "/meetings/old/deck", deck("pic"))).status).toBe(400);
    expect((await call("board", "PUT", "/meetings/old/deck", deck("anns"))).status).toBe(403);
    expect((await call("board", "PUT", "/meetings/old/deck", { ...deck("p1"), sourceUrl: "https://evil.test/x" })).status).toBe(400);
    expect((await call("board", "PUT", "/meetings/old/deck", deck("p1"))).status).toBe(200);
    expect((await call("board2", "GET", "/meetings/old/deck")).body.deck).toMatchObject({ pages: 4, notes: ["SECRET NOTE", "", "", ""], spot: { page: 3 }, shared: true });
  });
  it("keep only the newest copy", async () => {
    expect((await call("board", "PUT", "/meetings/old/deck", deck("p2"))).status).toBe(200);
    expect((await db.select().from(t.attachments).where(eq(t.attachments.entityType, "deck"))).map((a) => a.fileId)).toEqual(["p2"]);
    // Another E-Board member can refresh it without uploading the same file again.
    expect((await call("board2", "PUT", "/meetings/old/deck", deck("p2"))).status).toBe(200);
  });
  it("won't put the code on a slide that isn't there", async () => {
    expect((await call("board", "PATCH", "/meetings/old/deck", { spot: { ...spot, page: 9 } })).status).toBe(400);
    expect((await call("board", "PATCH", "/meetings/old/deck", { spot: { ...spot, x: 2 } })).status).toBe(400);
    expect((await call("board", "PATCH", "/meetings/old/deck", { spot: { ...spot, page: 1, by: "hand" } })).status).toBe(200);
  });
});

describe("people who missed it", () => {
  it("get the slides, once, without the speaker notes", async () => {
    const r = await call("ann", "GET", "/meetings/old/slides"); expect(r.body.deck).toMatchObject({ fileId: "p2", pages: 4 }); expect(JSON.stringify(r.body)).not.toContain("SECRET");
    expect((await call("cat", "GET", "/meetings/old/slides")).body.deck).not.toBeNull();
    expect(await told("ann")).toMatchObject([{ link: "/attendance/makeup/old" }]); expect(await told("bob")).toEqual([]);
  });
  it("are the only members who do", async () => {
    expect((await call("bob", "GET", "/meetings/old/slides")).body.deck).toBeNull(); expect((await call("bob", "POST", "/meetings/old/slides/seen", { seconds: {} })).status).toBe(404);
    expect((await call("bob", "GET", "/files/p2")).status).toBe(404); expect((await call("ann", "GET", "/files/p2")).status).toBe(200);
    expect((await call("ann", "GET", "/files/p1")).status).toBe(404);
  });
  it("don't get them before the meeting is over, even if excused", async () => {
    await db.insert(t.files).values(file("p3", "board")); expect((await call("board", "PUT", "/meetings/soon/deck", deck("p3"))).status).toBe(200);
    expect((await call("ann", "GET", "/meetings/soon/slides")).body.deck).toBeNull(); expect((await call("ann", "GET", "/files/p3")).status).toBe(404); expect(await told("ann")).toHaveLength(1);
  });
  it("lose them when E-Board turns that off", async () => {
    await call("board", "PATCH", "/meetings/old/deck", { shared: false }); expect((await call("ann", "GET", "/meetings/old/slides")).body.deck).toBeNull(); expect((await call("ann", "GET", "/files/p2")).status).toBe(404);
    await call("board", "PATCH", "/meetings/old/deck", { shared: true }); expect((await call("ann", "GET", "/meetings/old/slides")).body.deck).not.toBeNull(); expect(await told("ann")).toHaveLength(1);
  });
});

describe("tracking what they looked at", () => {
  const seen = (who: string, seconds: Record<string, number>) => call(who, "POST", "/meetings/old/slides/seen", { seconds }), row = async () => (await call("board", "GET", "/meetings/old/deck")).body.missed.find((m: { memberId: string }) => m.memberId === "ann");
  it("tells never opened from opened", async () => {
    expect((await row()).now).toMatchObject({ openedAt: null, seen: 0, total: 4 });
    expect((await seen("ann", {})).status).toBe(200); expect((await row()).now.openedAt).toEqual(expect.any(Number)); expect((await row()).now.seen).toBe(0);
  });
  it("can't run faster than the clock, or count slides that don't exist", async () => {
    await seen("ann", { 1: 3000, 2: 3000 }); expect((await view("ann"))!.seconds.reduce((a, b) => a + b, 0)).toBeLessThan(5);
    await db.update(t.deckViews).set({ seconds: [], lastAt: Date.now() - 60_000 }).where(eq(t.deckViews.memberId, "ann"));
    expect((await seen("ann", { 1: 8, 3: 4, 9: 20 })).body.seconds).toEqual([8, 0, 4, 0]);
    expect((await seen("ann", { x: 1 })).status).toBe(400);
  });
  it("puts what they'd seen on the make-up form, and doesn't change it later", async () => {
    expect((await call("ann", "PUT", "/meetings/old/makeup", { reason: "sick", breakoutResponse: "b" })).status).toBe(200);
    await db.update(t.deckViews).set({ lastAt: Date.now() - 60_000 }).where(eq(t.deckViews.memberId, "ann")); await seen("ann", { 2: 10 });
    expect((await call("board", "GET", "/makeups")).body[0].slides).toMatchObject({ seen: 2, missed: [2, 4] });
    const r = await row(); expect(r.atSend.seen).toBe(2); expect(r.now.seen).toBe(3);
  });
  it("doesn't stop someone who never opened them from sending the form", async () => {
    expect((await call("cat", "PUT", "/meetings/old/makeup", { reason: "sick", breakoutResponse: "b" })).status).toBe(200);
    expect((await call("board", "GET", "/makeups")).body.find((m: { memberId: string }) => m.memberId === "cat").slides).toMatchObject({ openedAt: null, seen: 0 });
  });
});

describe("Google's copy of a deck", () => {
  const id = "1EAYk18WDjIG-zp_0vLm3CsfQh_i8eXc67Jo2O9C6Vuc", google = (type: string, status = 200) => { const asked: string[] = []; vi.stubGlobal("fetch", async (u: string) => { asked.push(String(u)); return new Response("%PDF", { status, headers: { "content-type": type } }); }); return asked; };
  it("is passed through as a download, only from Google and only to E-Board", async () => {
    const asked = google("application/pdf"), r = await call("board", "GET", `/meetings/google/${id}/pdf`);
    expect(r.status).toBe(200); expect(r.body).toBe("%PDF"); expect(asked).toEqual([`https://docs.google.com/presentation/d/${id}/export/pdf`]); expect(r.res.headers.get("content-disposition")).toBe("attachment");
    expect((await call("lead1", "GET", `/meetings/google/${id}/pdf`)).status).toBe(403); expect(asked).toHaveLength(1);
    for (const bad of ["short", "..%2F..%2Fspreadsheets%2Fd%2F1EAYk18WDjIG", `${id}%3Fx`]) expect((await call("board", "GET", `/meetings/google/${bad}/pdf`)).status, bad).toBe(400);
    expect((await call("board", "GET", `/meetings/google/${id}/html`)).status).toBe(400); expect(asked).toHaveLength(1);
  });
  it("explains how to share a deck that's private", async () => {
    for (const [type, status] of [["text/html; charset=utf-8", 200], ["text/html", 401], ["text/html", 404]] as const) { google(type, status); const r = await call("board", "GET", `/meetings/google/${id}/pdf`); expect(r.status).toBe(409); expect(r.body.error).toContain("Anyone with the link"); }
    google("text/html", 500); expect((await call("board", "GET", `/meetings/google/${id}/pdf`)).status).toBe(503);
  });
  it("goes for good when the slides are removed", async () => {
    expect((await call("board", "DELETE", "/meetings/old/deck")).status).toBe(200); expect((await call("ann", "GET", "/files/p2")).status).toBe(404); expect((await call("ann", "GET", "/meetings/old/slides")).body.deck).toBeNull();
    expect(await db.select().from(t.attachments).where(and(eq(t.attachments.entityType, "deck"), eq(t.attachments.entityId, "old")))).toEqual([]);
    expect(await view("ann")).toBeUndefined();
  });
});
