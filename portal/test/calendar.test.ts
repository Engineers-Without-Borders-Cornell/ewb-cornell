import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { addDays, DAY, etDate, HOUR, MIN, weekOf } from "../shared/time.ts";
import { runAll } from "../worker/db/index.ts";
import * as t from "../worker/db/schema.ts";
import { calendarFile } from "../worker/lib/ics.ts";
import { build, call, db, meetingRow, now, past, raw } from "./world.ts";

/** Reads a file the way a calendar app does: join the folded lines, then split into events. */
const read = (ics: string) => ics.replace(/\r\n /g, "").split(/^BEGIN:VEVENT\r\n/m).slice(1).map((e) => Object.fromEntries(e.split("\r\n").filter((l) => l.includes(":")).map((l) => { const i = l.indexOf(":"); return [l.slice(0, i).split(";")[0]!, l.slice(i + 1)]; })) as Record<string, string>);
const link = async (who: string) => (await call(who, "GET", "/account/calendar")).body.file as string;
/** No cookie, because a calendar app doesn't have one. */
const feed = async (who: string) => { const r = await raw("GET", `/calendar/${await link(who)}`); expect(r.status, who).toBe(200); return r.text(); };
const titles = async (who: string) => read(await feed(who)).map((e) => e.SUMMARY!);
const soon = now + 3 * DAY, next = { startsAt: soon, endsAt: soon + HOUR }, week = weekOf(etDate(now));
const born = (id: string, birthday: string) => db.insert(t.profiles).values({ personId: `p_${id}`, cornellId: "5550123", phone: "607-555-0123", major: "Math", gradYear: "2028", birthday, updatedAt: now });
const work = (id: string, o: Partial<typeof t.deliverables.$inferInsert> = {}) => db.insert(t.deliverables).values({ id, semesterId: "sem", subteamId: "s1", title: id, kind: "weekly", weekOf: week, dueAt: soon, points: 5, ...o });

beforeAll(async () => {
  await build();
  await runAll(db, [
    db.insert(t.meetings).values([meetingRow("G-Body 4", { ...next, location: "Upson 106", breakoutTopic: "Dams, soil; and rain" }), meetingRow("Weekly", { ...next, kind: "subteam", subteamId: "s1" }), meetingRow("Business weekly", { ...next, kind: "subteam", subteamId: "s2" }), meetingRow("Leads", { ...next, kind: "lead" }), meetingRow("Sync", { ...next, kind: "exec", execTeamId: "x1" }), meetingRow("Off", { ...next, cancelled: true }), meetingRow("Missed", past(2))]),
    db.insert(t.attendanceRecords).values({ id: "ar", meetingId: "Missed", memberId: "ann", status: "absent", source: "system", at: now }),
    work("Site plan"), work("Other team", { subteamId: "s2" }), work("Hidden", { published: false }), work("Handed in"), work("Just Bob", { audience: "people" }), work("Scored"),
    db.insert(t.deliverableAssignees).values({ deliverableId: "Just Bob", memberId: "bob" }),
    db.insert(t.submissions).values([{ id: "s_a", deliverableId: "Handed in", memberId: "ann", status: "submitted", submittedAt: now }, { id: "s_b", deliverableId: "Scored", memberId: "ann", status: "reviewed", submittedAt: now, score: 2, feedback: "Needs work" }]),
    db.insert(t.subteamTasks).values([{ id: "t1", subteamId: "s1", memberId: "ann", title: "Call the supplier", dueAt: soon }, { id: "t2", subteamId: "s1", memberId: "ann", title: "Done already", dueAt: soon, completedAt: now }, { id: "t3", subteamId: "s1", memberId: "bob", title: "Bob's task", dueAt: soon }, { id: "t4", subteamId: "s1", memberId: "ann", title: "Whenever" }]),
    db.insert(t.surveys).values([{ id: "sv1", semesterId: "sem", title: "Midterm survey", dueAt: soon }, { id: "sv2", semesterId: "sem", title: "First survey", dueAt: soon }]), db.insert(t.surveyStatuses).values({ surveyId: "sv2", memberId: "ann", completedAt: now, recordedBy: "x" }),
    db.insert(t.reflections).values({ id: "rf", semesterId: "sem", kind: "goals", title: "Goals", prompts: ["Why?"], dueAt: soon }),
    db.insert(t.canvasAssignments).values([{ id: "ca", semesterId: "sem", name: "Safety Training", dueAt: soon, points: 1 }, { id: "cb", semesterId: "sem", name: "No date", points: 1 }]),
    db.insert(t.checklistItems).values({ id: "ci", subteamId: "s1", title: "Join Slack", kind: "done", dueAt: soon }),
    db.insert(t.onboardingProjects).values({ id: "pj", semesterId: "sem", title: "Dam", published: true }), db.insert(t.onboardingPhases).values({ id: "ph", projectId: "pj", title: "Pick a site", dueAt: now + 15 * DAY, sort: 0 }),
    db.insert(t.onboardingGroups).values({ id: "gr", projectId: "pj", name: "Group 1", presentationAt: soon }), db.insert(t.onboardingGroupMembers).values({ projectId: "pj", memberId: "newbie", groupId: "gr" }),
    db.insert(t.groupUpdates).values({ id: "gu", groupId: "gr", weekOf: week, dueAt: soon, submittedAt: now, updatedAt: now }),
    db.insert(t.progressEntries).values({ id: "pe", subteamId: "s1", weekOf: week, submittedAt: now, updatedAt: now }),
    born("bob", "2005-03-09"), born("cat", "2004-02-29"),
  ]);
});

describe("the file itself", () => {
  const one = (o: object) => calendarFile("EWB", [{ uid: "a", title: "x", start: Date.UTC(2027, 0, 25, 22), end: Date.UTC(2027, 0, 25, 23), ...o }], now);
  it("keeps every line within 75 bytes, and nothing is lost", () => {
    const title = "Présentation 🌍 of the sanitary sewer design, phase 1; ".repeat(6).trim(), ics = one({ title });
    for (const l of ics.split("\r\n")) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    expect(read(ics)[0]!.SUMMARY!.replace(/\\(.)/g, "$1")).toBe(title); expect(ics.endsWith("END:VCALENDAR\r\n")).toBe(true); expect(ics.replaceAll("\r\n", "")).not.toMatch(/[\r\n]/);
  });
  it("doesn't let a title or place add events or fields of its own", () => {
    const l = read(one({ title: "Hi\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:Fake", where: "A\nURL:https://evil.test" }));
    expect(l).toHaveLength(1); expect(l[0]!.SUMMARY).toBe("Hi\\nEND:VEVENT\\nBEGIN:VEVENT\\nSUMMARY:Fake"); expect(l[0]!.URL).toBeUndefined();
  });
  it("writes times in UTC and birthdays as whole days", () => {
    expect(read(one({}))[0]).toMatchObject({ DTSTART: "20270125T220000Z", DTEND: "20270125T230000Z" });
    expect(read(calendarFile("EWB", [{ uid: "b", title: "x", day: "2026-12-31" }], now))[0]).toMatchObject({ DTSTART: "20261231", DTEND: "20270101", TRANSP: "TRANSPARENT" });
  });
});

describe("who sees what", () => {
  it("gives a member their own meetings and what they still have to do", async () => {
    const l = (await titles("ann")).filter((x) => !x.startsWith("EWBirthday"));
    expect(l.sort()).toEqual(["Canceled: Off", "Domestic: Weekly", "Due: Call the supplier", "Due: Goals", "Due: Midterm survey", "Due: Safety Training", "Due: Site plan", "G-Body 4", "Missed", "Talent: Sync"]);
  });
  it("puts the place, topic and a link on a meeting, and a due date just before its time", async () => {
    const l = read(await feed("ann")), g = l.find((e) => e.SUMMARY === "G-Body 4")!, d = l.find((e) => e.SUMMARY === "Due: Site plan")!, off = l.find((e) => e.SUMMARY === "Canceled: Off")!;
    expect(g).toMatchObject({ LOCATION: "Upson 106", STATUS: "CONFIRMED", URL: "http://localhost/attendance" }); expect(g.DESCRIPTION).toContain("Dams\\, soil\\; and rain"); expect(off.STATUS).toBe("CANCELLED");
    const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, ""); expect([d.DTSTART, d.DTEND]).toEqual([stamp(soon - 30 * MIN), stamp(soon)]); expect(d.URL).toBe("http://localhost/work/Site plan");
  });
  it("shows work for named people only to them", async () => { expect(await titles("bob")).toContain("Due: Just Bob"); expect(await titles("ann")).not.toContain("Due: Just Bob"); expect(await titles("cat")).toContain("Due: Other team"); });
  it("gives leads the lead meeting and the tracker weeks they haven't sent", async () => {
    const l = read(await feed("lead1")), tracker = l.filter((e) => e.SUMMARY === "Due: Domestic project tracker"); expect(l.map((e) => e.SUMMARY)).toContain("Leads"); expect(await titles("ann")).not.toContain("Leads");
    expect(tracker.length).toBeGreaterThan(10); expect(tracker.length).toBeLessThan(27); expect(tracker.some((e) => e.UID!.startsWith(`tracker-s1-${week}`))).toBe(false); expect(tracker.some((e) => e.UID!.startsWith(`tracker-s1-${addDays(week, 7)}`))).toBe(true);
  });
  it("gives nEWBs their onboarding", async () => {
    const l = await titles("newbie"); for (const x of ["Due: Join Slack", "Due: Pick a site", "Group 1 presents"]) expect(l).toContain(x); expect(await titles("ann")).not.toContain("Due: Join Slack");
    const u = read(await feed("newbie")).filter((e) => e.SUMMARY === "Due: Group 1 weekly update"); expect(u.length).toBeGreaterThanOrEqual(2); expect(u.length).toBeLessThanOrEqual(3); expect(u.some((e) => e.UID!.startsWith(`update-gr-${week}`))).toBe(false);
  });
  it("gives an admin only the meetings they'd go to, and advisors no homework", async () => {
    expect((await titles("root")).filter((x) => !x.startsWith("EWBirthday")).sort()).toEqual(["Canceled: Off", "G-Body 4", "Missed"]); const adv = await titles("advisor"); expect(adv).toContain("Domestic: Weekly"); expect(adv.some((x) => x.startsWith("Due:"))).toBe(false);
  });
  it("follows what's switched off", async () => {
    await call("root", "PUT", "/flags/canvas", { enabled: false }); await call("root", "PUT", "/flags/attendance", { enabled: false }); const l = await titles("ann"); expect(l).not.toContain("Due: Safety Training"); expect(l).not.toContain("G-Body 4"); expect(l).toContain("Due: Site plan");
    await call("root", "PUT", "/flags/canvas", { enabled: true }); await call("root", "PUT", "/flags/attendance", { enabled: true });
  });
});

describe("birthdays", () => {
  it("shows everyone's to every member, never the year or anything else about them", async () => {
    const y = Number(etDate(now).slice(0, 4)), ics = await feed("ann"), l = read(ics).filter((e) => e.SUMMARY!.startsWith("EWBirthday"));
    expect(l.filter((e) => e.SUMMARY === "EWBirthday: bob").map((e) => e.DTSTART)).toEqual([`${y}0309`, `${y + 1}0309`]);
    const leap = (n: number) => new Date(Date.UTC(n, 1, 29)).getUTCMonth() === 1; expect(l.filter((e) => e.SUMMARY === "EWBirthday: cat").map((e) => e.DTSTART)).toEqual([y, y + 1].map((n) => `${n}${leap(n) ? "0229" : "0228"}`));
    for (const secret of ["2005", "2004", "5550123", "555-0123"]) expect(ics.replace(/^(DTSTAMP|UID).*$/gm, "")).not.toContain(secret);
  });
  it("leaves out someone who has left", async () => { await db.update(t.members).set({ active: false }).where(eq(t.members.id, "bob")); expect(await titles("ann")).not.toContain("EWBirthday: bob"); await db.update(t.members).set({ active: true }).where(eq(t.members.id, "bob")); });
});

describe("the private link", () => {
  it("says nothing about grades, feedback, absences or make-ups", async () => { expect(await feed("ann")).not.toMatch(/absent|absence|excuse|make-up|score|Needs work|Handed in/i); });
  it("stays the same, differs for everyone, and is a calendar no one else caches", async () => {
    expect(await link("ann")).toBe(await link("ann")); expect(await link("ann")).not.toBe(await link("bob"));
    const r = await raw("GET", `/calendar/${await link("ann")}`); expect(r.headers.get("content-type")).toContain("text/calendar"); expect(r.headers.get("cache-control")).toBe("no-store"); expect(r.headers.get("x-robots-tag")).toBe("noindex");
  });
  it("can't be guessed, changed or made from what's in the database", async () => {
    const file = await link("ann"), [row] = await db.select().from(t.calendarLinks).where(eq(t.calendarLinks.personId, "p_ann")); expect(file).toContain(row!.key);
    for (const bad of [`cal_${row!.key}.ics`, `${row!.key}.ics`, `cal_${row!.key}.AAAA.ics`, file.replace(/.\.ics$/, (m) => (m[0] === "A" ? "E" : "A") + ".ics"), "x", "p_ann.ics"]) expect((await raw("GET", `/calendar/${bad}`)).status, bad).toBe(404);
  });
  it("opens only the calendar, and signing in doesn't open anyone else's", async () => { const key = (await link("ann")).replace(/\.ics$/, ""); expect((await raw("GET", "/me", { headers: { cookie: `ewb_session=${key}` } })).status).toBe(401); expect((await raw("GET", "/account/calendar")).status).toBe(401); });
  it("stops working when it's reset, and the new one works", async () => {
    const old = await link("ann"), r = await call("ann", "POST", "/account/calendar/reset"); expect(r.status).toBe(200); expect(r.body.file).not.toBe(old); expect(await link("ann")).toBe(r.body.file);
    expect((await raw("GET", `/calendar/${old}`)).status).toBe(404); expect(await titles("ann")).toContain("G-Body 4");
    expect(JSON.stringify(await db.select().from(t.auditLog).where(eq(t.auditLog.action, "calendar.reset")))).not.toContain(r.body.file.slice(4, 30));
  });
  it("empties when someone leaves the roster, so their app clears itself", async () => {
    const file = await link("bob"); await db.update(t.members).set({ active: false }).where(eq(t.members.id, "bob")); const r = await raw("GET", `/calendar/${file}`); expect(r.status).toBe(200); expect(read(await r.text())).toEqual([]); await db.update(t.members).set({ active: true }).where(eq(t.members.id, "bob"));
  });
  it("isn't made for the invented people in demo mode", async () => {
    expect((await call("root", "POST", "/demo", { memberId: "dm" })).status).toBe(200); expect((await call("root", "GET", "/account/calendar")).body).toEqual({ file: null }); expect((await call("root", "POST", "/account/calendar/reset")).status).toBe(403); await call("root", "POST", "/demo", { memberId: null });
  });
  it("goes when someone added by mistake is removed", async () => {
    await db.insert(t.people).values({ id: "p_oops", netid: "oops", loginEmail: "oops@cornell.edu", name: "oops" }); await db.insert(t.members).values({ id: "oops", semesterId: "sem", personId: "p_oops", joinedOn: "2020-01-01" });
    const file = await link("oops"); expect((await call("root", "DELETE", "/members/oops")).status).toBe(200); expect((await raw("GET", `/calendar/${file}`)).status).toBe(404);
  });
});
