import { and, desc, eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { PART_SIZE } from "../shared/files.ts";
import { DAY, demoClock, etParts, HOUR, MIN } from "../shared/time.ts";
import { closeDueSessions } from "../worker/access/attendance.ts";
import { startSession, verifyGoogle } from "../worker/access/auth.ts";
import { recordBackup, tick } from "../worker/access/jobs.ts";
import * as t from "../worker/db/schema.ts";
import { hmac, sign } from "../worker/lib/crypto.ts";
import { matchCode, qrToken, readQr, shortCode, WINDOW_MS, windowOf } from "../worker/lib/qr.ts";
import { storage } from "../worker/lib/storage.ts";
import { build, call, db, env, forget, login, meetingRow, now, ORIGIN, past, raw } from "./world.ts";

beforeAll(build);
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });
const records = (m: string) => db.select().from(t.attendanceRecords).where(eq(t.attendanceRecords.meetingId, m));
const status = async (m: string, w: string) => (await records(m)).find((r) => r.memberId === w)?.status;
const gbody = async (who: string) => (await call(who, "GET", "/attendance/me")).body.limits.find((l: { kind: string }) => l.kind === "gbody");

describe("sign-in", () => {
  it("accepts only a genuine Cornell token meant for us", async () => {
    const info = { aud: "us", sub: "1", expires_in: "3000" }, who = { sub: "1", email: "Ann@cornell.edu", email_verified: true, hd: "cornell.edu" };
    const google = (i: object, w: object, status = 200) => { vi.stubGlobal("fetch", async (u: string) => Response.json(u.includes("tokeninfo") ? { ...info, ...i } : { ...who, ...w }, { status })); return verifyGoogle("tok", "us"); };
    expect(await google({}, {})).toBe("ann@cornell.edu");
    await expect(google({ aud: "another-site" }, {})).rejects.toThrow("couldn't be verified"); await expect(google({ sub: "2" }, {})).rejects.toThrow(); await expect(google({ expires_in: "0" }, {})).rejects.toThrow();
    for (const w of [{ hd: "gmail.com" }, { hd: undefined }, { email_verified: false }, { email: undefined }]) await expect(google({}, w)).rejects.toThrow("Cornell Google account");
    await expect(google({}, {}, 400)).rejects.toThrow("couldn't be verified"); await expect(google({}, {}, 503)).rejects.toThrow("isn't answering");
    vi.stubGlobal("fetch", async () => Response.json(info)); await expect(verifyGoogle("tok", "")).rejects.toThrow();
  });
  it("turns away people who aren't on the roster, and never creates them", async () => {
    expect(await startSession(env, { email: "stranger@cornell.edu" }, now)).toBeNull(); expect(await startSession(env, { email: "nobody@cornell.edu" }, now)).toBeNull();
    expect((await db.select().from(t.people)).some((p) => p.loginEmail === "nobody@cornell.edu")).toBe(false);
  });
  it("rejects forged cookies and requests from other sites", async () => {
    expect((await raw("GET", "/me", { headers: { cookie: "ewb_session=abc.def" } })).status).toBe(401);
    const cookie = await login("ann"), send = (h: Record<string, string>) => raw("POST", "/notifications/read", { headers: { cookie, "content-type": "application/json", ...h }, body: '{"ids":null}' });
    expect((await send({ origin: "https://evil.com", "x-ewb": "1" })).status).toBe(403); expect((await send({ origin: ORIGIN })).status).toBe(403); expect((await send({ origin: ORIGIN, "x-ewb": "1" })).status).toBe(200);
  });
  it("signs people out at once when they're deactivated, and after 14 days", async () => {
    expect((await call("newbie", "GET", "/me")).status).toBe(200);
    expect((await call("root", "PATCH", "/members/newbie", { active: false })).status).toBe(200); expect((await call("newbie", "GET", "/me")).status).toBe(401);
    await call("root", "PATCH", "/members/newbie", { active: true }); forget("newbie");
    const c = `ewb_session=${await startSession(env, { personId: "p_bob" }, now)}`;
    vi.setSystemTime(now + 15 * DAY); expect((await raw("GET", "/me", { headers: { cookie: c } })).status).toBe(401);
  });
  it("removes someone added by mistake, but never anyone with records", async () => {
    expect((await call("root", "POST", "/roster/import", { apply: true, rows: [{ netid: "oops1", name: "Oops" }] })).status).toBe(200);
    const find = async () => (await call("root", "GET", "/roster")).body.find((m: { netid: string }) => m.netid === "oops1"), m = await find(), session = `ewb_session=${await startSession(env, { email: "oops1@cornell.edu" }, now)}`;
    expect((await raw("GET", "/me", { headers: { cookie: session } })).status).toBe(200);
    expect((await call("root", "DELETE", `/members/${m.id}`)).status).toBe(200); expect(await find()).toBeUndefined();
    expect((await raw("GET", "/me", { headers: { cookie: session } })).status).toBe(401); expect((await db.select().from(t.people)).some((p) => p.netid === "oops1")).toBe(false);
    await db.insert(t.checkinNotes).values({ id: "n_keep", memberId: "newbie", authorPersonId: "p_board", authorName: "board", body: "x", metOn: "2026-01-05" });
    const refused = await call("root", "DELETE", "/members/newbie"); expect(refused.status).toBe(409); expect(JSON.stringify(refused.body)).toContain("Turn off Active");
    expect((await call("root", "GET", "/roster")).body.find((x: { id: string }) => x.id === "newbie").roles).toHaveLength(1); await db.delete(t.checkinNotes).where(eq(t.checkinNotes.id, "n_keep"));
    expect((await call("board", "DELETE", "/members/board")).status).toBe(403);
  });
  it("keeps the local sign-in off any other address", async () => { const { app } = await import("../worker/index.ts"); const r = await app.fetch(new Request("https://portal.example.org/api/auth/dev", { method: "POST", headers: { origin: "https://portal.example.org", "x-ewb": "1", "content-type": "application/json" }, body: '{"personId":"p_root"}' }), env); expect(r.status).toBe(404); });
});

describe("rotating codes", () => {
  it("accepts this window and the last one only", async () => {
    const at = 1_000_000 * WINDOW_MS, tok = await qrToken("a-test-key-that-is-long-enough", "ses", at);
    expect(await readQr("a-test-key-that-is-long-enough", tok, at)).toBe("ses"); expect(await readQr("a-test-key-that-is-long-enough", tok, at + 2 * WINDOW_MS - 1)).toBe("ses");
    for (const bad of [readQr("a-test-key-that-is-long-enough", tok, at + 2 * WINDOW_MS), readQr("a-test-key-that-is-long-enough", tok, at - 1), readQr("another-key-that-is-long-enough", tok, at), readQr("a-test-key-that-is-long-enough", tok.replace("ses", "sex"), at), readQr("a-test-key-that-is-long-enough", tok.replace(String(windowOf(at)), String(windowOf(at) + 1)), at + WINDOW_MS), readQr("a-test-key-that-is-long-enough", "junk", at)]) expect(await bad).toBeNull();
    const code = await shortCode("a-test-key-that-is-long-enough", "ses", windowOf(at)); expect(code).toMatch(/^[2-9A-Z]{6}$/);
    expect(await matchCode("a-test-key-that-is-long-enough", code.toLowerCase(), ["a", "ses"], at + WINDOW_MS)).toBe("ses"); expect(await matchCode("a-test-key-that-is-long-enough", code, ["ses"], at + 2 * WINDOW_MS)).toBeNull();
  });
});

describe("check-in", () => {
  beforeAll(async () => {
    await db.insert(t.meetings).values([meetingRow("live"), meetingRow("live_s2", { kind: "subteam", subteamId: "s2" }), meetingRow("late", { startsAt: now - 20 * MIN })]);
    await db.insert(t.attendanceSessions).values(["live", "live_s2", "late"].map((m) => ({ id: `ses_${m}`, meetingId: m, openedBy: "x", openedAt: now, closesAt: now + HOUR })));
  });
  const scan = async (ses: string) => { const r = await raw("POST", "/checkin/claim", { headers: { origin: ORIGIN, "x-ewb": "1", "content-type": "application/json" }, body: JSON.stringify({ token: await qrToken(env.QR_KEY, ses, Date.now()) }) }); return (r.headers.get("set-cookie") ?? "").split(";")[0]!; };
  it("holds a scan through a slow first sign-in, until the meeting ends", async () => {
    const pass = await scan("ses_live");
    vi.setSystemTime(now + 10 * MIN); const r = await call("ann", "POST", "/checkin/confirm", {}, pass); expect(r.body).toMatchObject({ name: "ann", status: "present", already: false });
    expect((await call("ann", "POST", "/checkin/confirm", {}, pass)).body.already).toBe(true); expect((await records("live")).filter((x) => x.memberId === "ann")).toHaveLength(1);
    vi.setSystemTime(now + 61 * MIN); expect((await call("bob", "POST", "/checkin/confirm", {}, pass)).status).toBe(400);
  });
  it("refuses a made-up pass and people who aren't expected", async () => {
    expect((await call("bob", "POST", "/checkin/confirm", {}, `ewb_pass=${await sign("the-wrong-key-but-long-enough", `pass:ses_live:${now + HOUR}`)}`)).status).toBe(400);
    expect((await call("bob", "POST", "/checkin/confirm", {}, await scan("ses_live_s2"))).body.error).toContain("aren't on the list");
  });
  it("marks late arrivals late, which doesn't use an absence", async () => { expect((await call("cat", "POST", "/checkin/confirm", {}, await scan("ses_late"))).body.status).toBe("late"); expect((await gbody("cat")).used).toBe(0); });
  it("flags both people when one device checks in twice, without blocking either", async () => {
    const dev = "ewb_device=shared-phone", a = await call("lead1", "POST", "/checkin/confirm", {}, `${dev}; ${await scan("ses_live")}`), b = await call("lead2", "POST", "/checkin/confirm", {}, `${dev}; ${await scan("ses_live")}`);
    expect([a.status, b.status]).toEqual([200, 200]); expect((await records("live")).filter((r) => r.flagged).map((r) => r.memberId).sort()).toEqual(["lead1", "lead2"]);
  });
  it("takes the typed code and limits guessing", async () => {
    expect((await call("bob", "POST", "/checkin/confirm", { code: await shortCode(env.QR_KEY, "ses_live", windowOf(Date.now())) })).body.status).toBe("present");
    let last = 0; for (let i = 0; i < 12; i++) last = (await call("board2", "POST", "/checkin/confirm", { code: "AAAAAA" })).status; expect(last).toBe(429);
  });
});

describe("closing a session", () => {
  it("marks absences once, respects excuses, skips late joiners and advisors", async () => {
    const m = meetingRow("close", past(1)); await db.insert(t.meetings).values(m); await db.insert(t.attendanceSessions).values({ id: "sc", meetingId: "close", openedBy: "x", openedAt: m.startsAt, closesAt: m.endsAt });
    await db.insert(t.attendanceRecords).values({ id: "rc", meetingId: "close", memberId: "ann", status: "present", source: "qr", at: m.startsAt });
    await db.insert(t.excuses).values([["bob", "approved"], ["cat", "pending"], ["lead1", "denied"]].map(([w, s]) => ({ id: `ex_${w}`, meetingId: "close", memberId: w!, category: "illness", details: "d", submittedAt: now, lateNotice: false, status: s as "pending" })));
    await db.update(t.members).set({ joinedOn: "2098-01-01" }).where(eq(t.members.id, "exec1"));
    await closeDueSessions(env, now); await closeDueSessions(env, now);
    const r = Object.fromEntries((await records("close")).map((x) => [x.memberId, x.status]));
    expect(r).toEqual({ ann: "present", bob: "excused", cat: "pending", lead1: "absent", lead1b: "absent", lead2: "absent", board: "absent", board2: "absent", newbie: "absent" });
    expect((await gbody("bob")).used).toBe(0); expect((await gbody("cat")).used).toBe(0);
  });
  it("ignores cancelled meetings", async () => { const before = (await gbody("lead1")).used; await call("board", "POST", "/meetings/close/cancel", { cancelled: true }); expect((await gbody("lead1")).used).toBe(before - 1); await call("board", "POST", "/meetings/close/cancel", { cancelled: false }); expect((await gbody("lead1")).used).toBe(before); });
  it("turns an approved excuse into an excused absence, and writes it down", async () => {
    await call("board", "POST", "/excuses/ex_cat/decision", { approve: true, note: "ok" }); expect(await status("close", "cat")).toBe("excused");
    await call("board", "POST", "/excuses/ex_cat/decision", { approve: false }); expect(await status("close", "cat")).toBe("absent");
    const log = (await call("root", "GET", "/audit?action=excuse")).body; expect(log).toHaveLength(2); expect(log[0]).toMatchObject({ actorName: "board", before: { status: "approved" }, after: { status: "denied" } });
    await expect(env.DB.prepare("delete from audit_log").run()).rejects.toThrow(/append-only/); await expect(env.DB.prepare("update audit_log set note='x'").run()).rejects.toThrow(/append-only/);
  });
});

describe("attendance filled in by hand", () => {
  it("works when nobody ran check-in, and logs each person", async () => {
    await db.insert(t.meetings).values(meetingRow("forgot", { ...past(2), kind: "subteam", subteamId: "s1" }));
    const put = (marks: [string, string][]) => call("lead1", "PUT", "/meetings/forgot/attendance", { marks: marks.map(([memberId, status]) => ({ memberId, status })), note: "forgot to run it" });
    expect((await put([["ann", "present"], ["lead1", "present"]])).status).toBe(403); expect(await records("forgot")).toHaveLength(0);
    expect((await put([["cat", "present"]])).status).toBe(400);
    expect((await put([["ann", "present"], ["bob", "late"]])).body.changed).toBe(2);
    expect([await status("forgot", "ann"), await status("forgot", "bob"), await status("forgot", "lead1b"), await status("forgot", "lead1")]).toEqual(["present", "late", "absent", "absent"]);
    expect((await put([["ann", "present"], ["bob", "excused"]])).body.changed).toBe(1);
    const log = (await call("root", "GET", "/audit?action=attendance")).body.filter((x: { entityId: string }) => x.entityId === "forgot");
    expect(log).toHaveLength(4); expect(log[0]).toMatchObject({ actorName: "lead1", subjectMemberId: "bob", before: { status: "late" }, after: { status: "excused" }, note: "forgot to run it" });
  });
  it("isn't open before the meeting", async () => {
    await db.insert(t.meetings).values(meetingRow("later", { kind: "subteam", subteamId: "s1", startsAt: now + DAY, endsAt: now + DAY + HOUR }));
    expect((await call("lead1", "PUT", "/meetings/later/attendance", { marks: [], note: "x" })).status).toBe(409);
  });
});

describe("G-Body make-up forms", () => {
  it("only restores the absence when E-Board says so", async () => {
    const form = { reason: "bus broke down", breakoutResponse: "my take", questions: "" };
    expect((await call("ann", "PUT", "/meetings/close/makeup", form)).status).toBe(400); // she was there
    const used = (await gbody("board2")).used, r = await call("board2", "PUT", "/meetings/close/makeup", form); expect(r.status).toBe(200); expect((await gbody("board2")).used).toBe(used);
    const [f] = await db.select().from(t.makeupForms).where(and(eq(t.makeupForms.meetingId, "close"), eq(t.makeupForms.memberId, "board2"))); expect(Math.abs(f!.dueAt - past(1).endsAt - DAY)).toBeLessThan(HOUR + MIN); // the hour allows for a clock change
    expect((await call("board2", "POST", `/makeups/${f!.id}/decision`, { restore: true })).status).toBe(403);
    await call("board", "POST", `/makeups/${f!.id}/decision`, { restore: true, note: "fair" }); expect((await gbody("board2")).used).toBe(used - 1);
    await call("board", "POST", `/makeups/${f!.id}/decision`, { restore: false }); expect((await gbody("board2")).used).toBe(used);
  });
});

describe("files", () => {
  const pdf = (n: number) => { const b = new Uint8Array(n); b.set(new TextEncoder().encode("%PDF-1.7")); b[n - 1] = 7; return b; };
  const part = async (who: string, id: string, n: number, b: Uint8Array) => { const r = await raw("PUT", `/uploads/${id}/parts/${n}`, { headers: { cookie: await login(who), origin: ORIGIN, "x-ewb": "1" }, body: b as BodyInit }); return { status: r.status, body: (await r.json()) as any }; };
  it("uploads in parts, survives a repeated part, and serves ranges", async () => {
    const data = pdf(PART_SIZE + 5), up = (await call("ann", "POST", "/uploads", { filename: "plan.pdf", size: data.length })).body; expect(up.parts).toBe(2);
    expect((await part("ann", up.id, 1, data.slice(PART_SIZE))).status).toBe(409);
    expect((await part("ann", up.id, 0, data.slice(0, PART_SIZE))).body.done).toBe(false); expect((await part("ann", up.id, 0, data.slice(0, PART_SIZE))).body.next).toBe(1); expect((await part("bob", up.id, 1, data.slice(PART_SIZE))).status).toBe(404);
    expect((await part("ann", up.id, 1, data.slice(PART_SIZE))).body.done).toBe(true);
    const r = await raw("GET", `/files/${up.id}`, { headers: { cookie: await login("ann"), range: "bytes=0-4" } }); expect(r.status).toBe(206); expect(await r.text()).toBe("%PDF-"); expect(r.headers.get("content-range")).toBe(`bytes 0-4/${data.length}`); expect(r.headers.get("x-content-type-options")).toBe("nosniff");
    expect((await call("bob", "GET", `/files/${up.id}`)).status).toBe(404);
  });
  it("refuses wrong types, disguised files and anything over 100 MB", async () => {
    for (const [filename, size, s] of [["a.svg", 10, 400], ["a.exe", 10, 400], ["a.pdf", 101 * 1024 * 1024, 413]] as const) expect((await call("ann", "POST", "/uploads", { filename, size })).status).toBe(s);
    const up = (await call("ann", "POST", "/uploads", { filename: "fake.pdf", size: 6 })).body; expect((await part("ann", up.id, 0, new TextEncoder().encode("<html>"))).status).toBe(400);
  });
  it("won't finalize a DWG without its PDF", async () => {
    const d = (await call("lead1", "POST", "/deliverables", { subteamId: "s1", title: "CAD", description: "", kind: "weekly", weekOf: "2026-01-05", dueAt: now - 30 * HOUR, points: 5, isMajor: true, uploadRequired: false, published: true })).body.id, up = (await call("ann", "POST", "/uploads", { filename: "site.dwg", size: 6 })).body;
    await part("ann", up.id, 0, new TextEncoder().encode("AC1032")); const send = (submit: boolean) => call("ann", "PUT", `/deliverables/${d}/submission`, { notes: "", attachments: [{ fileId: up.id }], submit });
    expect((await send(false)).status).toBe(200); const r = await send(true); expect(r.status).toBe(400); expect(r.body.error).toContain("PDF plot");
    const ok = await call("ann", "PUT", `/deliverables/${d}/submission`, { notes: "done", attachments: [], submit: true }); expect(ok.body.daysLate).toBe(2);
    expect((await call("lead1", "POST", `/submissions/${ok.body.id}/review`, { score: 5, feedback: "", lateOverride: 0 })).status).toBe(400); expect((await call("lead1", "POST", `/submissions/${ok.body.id}/review`, { score: 5, feedback: "", lateOverride: 0, overrideNote: "site visit" })).status).toBe(200);
  });
  it("talks to Google Drive correctly", async () => {
    const seen: { url: string; method: string; range?: string | null }[] = [];
    vi.stubGlobal("fetch", async (u: string, i: RequestInit = {}) => { const h = new Headers(i.headers); seen.push({ url: String(u), method: i.method ?? "GET", range: h.get("content-range") ?? h.get("range") }); if (String(u).includes("oauth2")) return Response.json({ access_token: "tok", expires_in: 3600 }); if (String(u).includes("uploadType")) return new Response(null, { headers: { location: "https://up.example/1" } }); if (String(u).startsWith("https://up.")) return h.get("content-range")!.startsWith("bytes 0-") ? new Response(null, { status: 308 }) : Response.json({ id: "drive1" }); return new Response("data", { status: 206, headers: { "content-range": "bytes 0-3/9" } }); });
    const s = storage({ ...env, STORAGE: "drive", DRIVE_CLIENT_ID: "a", DRIVE_CLIENT_SECRET: "b", DRIVE_REFRESH_TOKEN: "c" })!, size = PART_SIZE + 3, b = await s.begin("x.pdf", "application/pdf", size);
    const one = await s.part(b.key, b.state, 0, new ArrayBuffer(PART_SIZE), size, "application/pdf"), two = await s.part(one.key, one.state, 1, new ArrayBuffer(3), size, "application/pdf"); expect(two.key).toBe("drive1");
    expect(seen.filter((x) => x.method === "PUT").map((x) => x.range)).toEqual([`bytes 0-${PART_SIZE - 1}/${size}`, `bytes ${PART_SIZE}-${PART_SIZE + 2}/${size}`]); expect((await s.get("drive1", "bytes=0-3"))!.status).toBe(206);
  });
});

describe("Canvas files", () => {
  const imp = (rows: object[]) => call("root", "POST", "/canvas/imports", { hasSisUserId: true, columns: [{ header: "Attendance (101)", name: "Attendance", points: 36 }, { header: "Mystery (9)", name: "Mystery", points: 1 }], rows });
  it("confirms matches, reports the rest, and then exports attendance", async () => {
    await call("root", "POST", "/canvas/assignments", { name: "Attendance", dueAt: null, points: 36, url: "" }); expect((await call("root", "GET", "/exports/canvas-attendance")).status).toBe(400);
    const row = (login: string, score?: number) => ({ student: `${login}, X`, canvasId: "0077", sisUserId: "5", login, section: "LEC", scores: score == null ? {} : { "Attendance (101)": score } });
    const r = await imp([row("ann", 30), row("bob"), row("ann", 1), row("zzz", 2), row("")]); expect(r.body).toMatchObject({ matched: 2, confirmed: 1, unlinked: ["Mystery"] }); expect(r.body.unmatched.map((u: { why: string }) => u.why)).toEqual(["Appears twice in the file", "Not on this semester's roster", "No SIS Login ID in the file"]);
    expect((await call("ann", "GET", "/canvas")).body.assignments[0].mine).toMatchObject({ score: 30 }); expect((await call("bob", "GET", "/canvas")).body.assignments[0].mine).toBeNull();
    const csv = (await call("root", "GET", "/exports/canvas-attendance")).body as string; expect(csv.split("\r\n")[0]).toBe("Student,ID,SIS User ID,SIS Login ID,Section,Attendance (101)"); expect(csv).toContain('"ann, X",0077,5,ann,LEC,36');
  });
});

describe("onboarding", () => {
  it("opens for someone once an admin makes them a nEWB, and for nobody else", async () => {
    expect((await call("ann", "GET", "/onboarding/projects")).status).toBe(403); expect((await call("ann", "GET", "/me")).body.user.canOnboard).toBe(false);
    for (const w of ["ann", "bob", "cat"]) expect((await call("root", "PATCH", `/members/${w}`, { isNew: true })).status).toBe(200);
    expect((await call("ann", "GET", "/onboarding/projects")).status).toBe(200); expect((await call("ann", "GET", "/me")).body.user).toMatchObject({ isNew: true, canOnboard: true, runsOnboarding: false });
    const bad = await call("lead1", "PUT", "/onboarding/projects/new", { title: "Warm-up", brief: "", published: false, phases: [] }); expect(bad.status).toBe(200);
    expect((await call("lead1", "PUT", `/onboarding/projects/${bad.body.id}/groups`, { groups: [{ name: "G", memberIds: ["exec1"] }] })).body.error).toContain("isn't a nEWB");
  });
  it("puts someone on a second subteam, from the roster page or a file", async () => {
    expect((await call("bob", "GET", "/me")).body.user.subteamIds).toEqual(["s1"]); await call("root", "PATCH", "/members/bob", { alsoOn: ["s2"] });
    expect((await call("bob", "GET", "/me")).body.user.subteamIds).toEqual(["s1", "s2"]); expect((await call("root", "GET", "/roster")).body.find((m: { id: string }) => m.id === "bob").alsoOn).toEqual(["s2"]);
    expect((await call("lead2", "GET", "/grades/bob")).status).toBe(200); await call("root", "PATCH", "/members/bob", { alsoOn: [] }); expect((await call("lead2", "GET", "/grades/bob")).status).toBe(404);
    await call("root", "POST", "/roster/import", { apply: true, rows: [{ netid: "two1", name: "Two", subteam: "Business; Domestic", roles: "newb;member" }] });
    expect((await call("root", "GET", "/roster")).body.find((m: { netid: string }) => m.netid === "two1")).toMatchObject({ subteamId: "s2", alsoOn: ["s1"], isNew: true });
    const id = (await call("root", "GET", "/roster")).body.find((m: { netid: string }) => m.netid === "two1").id; expect((await call("root", "DELETE", `/members/${id}`)).status).toBe(200);
  });
  it("stops two people overwriting each other's group update", async () => {
    const id = (await call("board", "PUT", "/onboarding/projects/new", { title: "Dam", brief: "", published: true, phases: [{ title: "Design", brief: "", dueAt: now + DAY, attachments: [{ url: "https://example.org/x" }] }] })).body.id;
    expect((await call("board", "PUT", `/onboarding/projects/${id}/groups`, { groups: [{ name: "G1", memberIds: ["ann", "cat"] }, { name: "G2", memberIds: ["bob"] }] })).status).toBe(200);
    const p = (await call("ann", "GET", `/onboarding/projects/${id}`)).body, g = p.myGroup, week = (await call("ann", "GET", `/onboarding/groups/${g}/updates`)).body.week; expect(p.phases[0].attachments).toHaveLength(1);
    const save = (who: string, version: number) => call(who, "PUT", `/onboarding/groups/${g}/updates/${week}`, { progress: who, nextSteps: "", blockers: "", contributions: "", attachments: [], version, submit: true });
    expect((await save("ann", 0)).status).toBe(200); expect((await save("cat", 0)).status).toBe(409); expect((await save("cat", 1)).status).toBe(200); expect([403, 404]).toContain((await save("bob", 2)).status); expect((await call("bob", "GET", `/onboarding/groups/${g}/updates`)).status).toBe(404);
  });
});

describe("switches, semesters and demo mode", () => {
  it("closes the API when a module is off", async () => { await call("root", "PUT", "/flags/canvas", { enabled: false }); expect((await call("ann", "GET", "/canvas")).status).toBe(404); expect((await call("ann", "GET", "/meetings")).status).toBe(200); await call("root", "PUT", "/flags/canvas", { enabled: true }); });
  it("hides computed standing when E-Board turns it off", async () => { await call("root", "PUT", "/flags/member_grades", { enabled: false }); const r = (await call("ann", "GET", "/grades/me")).body; expect(r.row).toBeNull(); expect(r.visible).toBe(false); expect((await call("ann", "GET", "/grades/ann")).body).toBeNull(); await call("root", "PUT", "/flags/member_grades", { enabled: true }); });
  it("makes old semesters read-only and private", async () => {
    await call("ann", "POST", "/me/semester", { id: "old" }); const me = (await call("ann", "GET", "/me")).body; expect(me.semester.name).toBe("Old Term"); expect(me.readOnly).toBe(true);
    expect((await call("ann", "POST", "/excuses", { meetingId: "x", category: "illness", details: "d" })).status).toBe(409); expect((await call("bob", "POST", "/me/semester", { id: "old" })).status).toBe(404); await call("ann", "POST", "/me/semester", { id: "sem" });
  });
  it("keeps demo mode for E-Board, apart from real data", async () => {
    vi.stubGlobal("x", 1); env.DEV_LOGIN = "0";
    expect((await call("ann", "GET", "/demo/people")).status).toBe(403); expect((await call("ann", "POST", "/demo", { memberId: "dm" })).status).toBe(403);
    expect((await call("board", "POST", "/demo", { memberId: "bob" })).status).toBe(404); expect((await call("board", "POST", "/demo", { memberId: "dm" })).status).toBe(200);
    const me = (await call("board", "GET", "/me")).body; expect(me.user).toMatchObject({ name: "Demo Member", demo: true, isStaff: false }); expect(me.semester.isDemo).toBe(true); expect((await call("board", "GET", "/roster")).status).toBe(403); expect((await call("board", "GET", "/attendance/member/ann")).status).toBe(404);
    await call("board", "POST", "/demo", { memberId: null }); expect((await call("board", "GET", "/me")).body.user.name).toBe("board"); env.DEV_LOGIN = "1";
    for (const x of [0, now, now + 49 * MIN]) { const p = etParts(demoClock(x)); expect(p.date).toBe("2026-10-26"); expect(p.hour).toBe(17); }
  });
  it("won't go live with an empty roster, and archives with a saved standing", async () => {
    const id = (await call("root", "POST", "/semesters", { name: "Next", startsOn: "2100-01-01", endsOn: "2100-05-01" })).body.id; expect((await call("root", "POST", `/semesters/${id}/activate`)).status).toBe(409);
    await call("root", "POST", "/me/semester", { id }); const rows = [{ netid: "board", name: "board", subteam: "Domestic", roles: "member;eboard" }, { netid: "ann", name: "Ann New", subteam: "Business", roles: "lead" }];
    const pre = await call("root", "POST", "/roster/import", { apply: false, rows: [...rows, { netid: "bad netid", name: "", subteam: "Nope" }] }); expect(pre.body.errors).toBe(1); expect(pre.body.plan[2].errors).toHaveLength(3); expect((await call("root", "POST", "/roster/import", { apply: true, rows: [{ netid: "q1", name: "Q", subteam: "Nope" }] })).status).toBe(400);
    expect((await call("root", "POST", "/roster/import", { apply: true, rows })).status).toBe(200); expect((await call("root", "POST", `/semesters/${id}/activate`)).status).toBe(200);
    const r = (await call("root", "GET", "/roster")).body; expect(r.find((m: { netid: string }) => m.netid === "ann").roles[0]).toMatchObject({ role: "subteam_lead" }); expect((await db.select().from(t.gradeSnapshots)).length).toBeGreaterThan(5);
    expect((await call("bob", "GET", "/me")).status).toBe(401); await call("root", "POST", "/semesters/sem/activate"); expect((await call("bob", "GET", "/me")).status).toBe(200);
  });
});

describe("scheduled jobs", () => {
  it("reminds once, a day ahead, only people who haven't finished", async () => {
    await db.insert(t.deliverables).values({ id: "soon", semesterId: "sem", subteamId: "s1", title: "Soon", kind: "weekly", weekOf: "2026-01-05", dueAt: now + 20 * HOUR, points: 5 }); await db.insert(t.submissions).values({ id: "done", deliverableId: "soon", memberId: "ann", status: "submitted", submittedAt: now });
    await tick(env, now); await tick(env, now + HOUR); const n = (await db.select().from(t.notifications)).filter((x) => x.dedupeKey.startsWith("due:soon")); expect(n.map((x) => x.memberId).sort()).toEqual(["board", "bob", "lead1", "lead1b", "newbie"]);
  });
  it("sends portal admins one digest on Monday morning", async () => { await db.insert(t.adminGrants).values({ personId: "p_board2", at: 0 }); const mon = Date.parse("2027-02-01T14:00:00Z"); await tick(env, mon); await tick(env, mon + HOUR); const n = (await db.select().from(t.notifications)).filter((x) => x.kind === "digest"); expect(n.map((x) => x.memberId)).toEqual(["board2"]); });
  it("takes signed backup reports and warns when they stop", async () => {
    const send = async (data: object, key = env.OPS_KEY) => { const b = JSON.stringify(data), sig = [...(await hmac(key, b))].map((x) => x.toString(16).padStart(2, "0")).join(""); return (await raw("POST", "/ops/backup-report", { body: b, headers: { "x-signature": sig } })).status; }, at = Date.now() / 1000;
    expect(await send({ at, ok: true, driveUsedPercent: 85 })).toBe(200); expect(await send({ at, ok: true }, "the-wrong-key-but-long-enough")).toBe(403); expect(await send({ at: at - 5000, ok: true })).toBe(403);
    // The daily job waits until 3 AM in New York, so step past it if the tests run at night.
    let later = now + 12 * DAY; while (etParts(later).hour < 3) later += HOUR;
    await recordBackup(env, { ok: false }, now + 11 * DAY); await tick(env, later); const n = (await db.select().from(t.notifications)).filter((x) => x.kind === "ops" && x.at > now + 11 * DAY); expect(n.map((x) => x.title).join()).toMatch(/No backup has succeeded since/); expect(n.map((x) => x.title).join()).toMatch(/85% full/);
  });
});

describe("batched reads", () => {
  it("keeps columns that share a name apart, in order", async () => {
    const [rows] = await db.batch([db.select({ id: t.members.id, name: t.people.name, subteam: t.subteams.name, subId: t.subteams.id, credits: t.members.credits }).from(t.members).innerJoin(t.people, eq(t.people.id, t.members.personId)).innerJoin(t.subteams, eq(t.subteams.id, t.members.subteamId)).where(eq(t.members.semesterId, "sem")).orderBy(desc(t.people.name))]);
    expect(rows[0]).toEqual({ id: "newbie", name: "newbie", subteam: "Domestic", subId: "s1", credits: null }); expect(rows.map((r) => r.name)).toEqual([...rows.map((r) => r.name)].sort().reverse());
  });
  it("shows the right values on the pages built from them", async () => {
    for (const w of ["root", "cat", "lead2"]) forget(w); // the jobs tests moved the clock past their sessions
    const g = (await call("root", "GET", "/grades")).body.rows.find((r: { member: { id: string } }) => r.member.id === "cat"); expect(g.member).toMatchObject({ name: "cat", netid: "cat", subteam: "Business", subteamId: "s2", course: "3400", isLead: false, execTeamId: "x1" });
    const h = (await call("cat", "GET", "/attendance/me")).body.history.find((x: { meetingId: string }) => x.meetingId === "close"); expect(h).toMatchObject({ status: "absent", excuse: "denied" });
    expect((await call("lead2", "GET", "/surveys")).body.members.find((m: { id: string }) => m.id === "cat")).toEqual({ id: "cat", name: "cat", subteam: "Business" });
  });
});
