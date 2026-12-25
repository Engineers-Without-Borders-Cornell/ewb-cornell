import { Hono } from "hono";
import { deleteCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { FLAGS } from "../../shared/enums.ts";
import { DAY } from "../../shared/time.ts";
import { demoPeople, listSemesters, listTeams } from "../access/admin.ts";
import { calendarFeed } from "../access/calendar.ts";
import { claimScan } from "../access/attendance.ts";
import { devPeople, endSession, rateLimit, setSessionView, startSession, verifyGoogle } from "../access/auth.ts";
import { canOnboard, execAssign, isBoard, isLead, isStaff, oversees, readOf, runsOnboarding, seesAll } from "../access/context.ts";
import { setupOf } from "../access/profile.ts";
import { type App, body, type C, forbidden, notFound, zId } from "../lib/http.ts";

export const SESSION = "ewb_session", PASS = "ewb_pass", DEVICE = "ewb_device";
export const isLocal = (c: C) => ["localhost", "127.0.0.1"].includes(new URL(c.req.url).hostname);
/** Needs the local-only config value and a local address, so it can't be switched on by accident on the live site. */
const devAllowed = (c: C) => c.env.DEV_LOGIN === "1" && isLocal(c);
export const cookieOpts = (c: C, maxAge: number) => ({ httpOnly: true, secure: !isLocal(c) || new URL(c.req.url).protocol === "https:", sameSite: "Lax" as const, path: "/", maxAge });
const client = (c: C) => c.req.header("cf-connecting-ip") ?? "local";

/** Routes that work before sign-in. */
export const publicRoutes = new Hono<App>()
  .get("/auth/config", async (c) => {
    return c.json({ clientId: c.env.GOOGLE_CLIENT_ID, dev: devAllowed(c) ? await devPeople(c.env) : null });
  })
  .post("/auth/google", async (c) => {
    const { token } = await body(c, z.object({ token: z.string().min(1).max(5000) }));
    await rateLimit(c.env, `login:${client(c)}`, 60, 5 * 60_000, Date.now()); // a whole room may share one campus address
    const email = await verifyGoogle(token, c.env.GOOGLE_CLIENT_ID);
    return finishLogin(c, await startSession(c.env, { email }, Date.now()), email);
  })
  .post("/auth/dev", async (c) => {
    if (!devAllowed(c)) throw notFound("That page");
    const { personId } = await body(c, z.object({ personId: zId }));
    return finishLogin(c, await startSession(c.env, { personId }, Date.now()), "");
  })
  /** A calendar app fetches this by itself, so the signed address stands in for signing in. */
  .get("/calendar/:file", async (c) => {
    const ics = await calendarFeed(c.env, c.req.param("file"), new URL(c.req.url).origin.replace(/^http:(?!\/\/(localhost|127\.0\.0\.1)(:|$))/, "https:"), Date.now());
    if (!ics) throw notFound("That calendar");
    return c.body(ics, 200, { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'inline; filename="ewb-cornell.ics"', "x-robots-tag": "noindex" });
  })
  .post("/checkin/claim", async (c) => {
    const { token } = await body(c, z.object({ token: z.string().max(200) }));
    const r = await claimScan(c.env, token, Date.now());
    setCookie(c, PASS, r.pass, cookieOpts(c, Math.max(60, Math.floor((r.until - Date.now()) / 1000))));
    return c.json({ meeting: r.meeting });
  });

function finishLogin(c: C, cookie: string | null, email: string) {
  if (!cookie) return c.json({ error: "not_on_roster", email }, 403);
  setCookie(c, SESSION, cookie, cookieOpts(c, (14 * DAY) / 1000));
  return c.json({ ok: true });
}

/** The signed-in person's own welcome name from the GREETINGS secret, or null. Never anyone else's. */
function greeting(env: C["env"], netid: string): string | null {
  if (!env.GREETINGS) return null;
  try { const v = (JSON.parse(env.GREETINGS) as Record<string, unknown>)[netid.toLowerCase()]; return typeof v === "string" && v.trim() ? v.trim().slice(0, 40) : null; } catch { return null; }
}

export const sessionRoutes = new Hono<App>()
  .get("/me", async (c) => {
    const x = c.var.ctx, u = x.user;
    const [semesters, teams, setup] = await Promise.all([listSemesters(x), listTeams(x), setupOf(x)]);
    return c.json({
      user: { name: u.name, netid: u.netid, memberId: u.memberId, subteamId: u.subteamId, subteamIds: u.subteamIds, execTeamId: u.execTeamId, title: u.title, isAdmin: u.isAdmin, isStaff: isStaff(u), isBoard: isBoard(u), oversees: oversees(u), isNew: u.isNew, canOnboard: canOnboard(u), runsOnboarding: runsOnboarding(u), execAssign: isBoard(u) ? teams.execTeams.map((x) => x.id) : execAssign(u), readOf: readOf(u), isAdvisor: u.isAdvisor, seesAll: seesAll(u), isLead: isLead(u), leadOf: u.leadOf, execLeadOf: u.execLeadOf, demo: u.demo, canDemo: u.canDemo, realName: u.realName, greeting: greeting(c.env, u.realNetid) },
      semester: { id: x.semester.id, name: x.semester.name, startsOn: x.semester.startsOn, endsOn: x.semester.endsOn, status: x.semester.status, isDemo: x.semester.isDemo, settings: x.semester.settings },
      readOnly: x.readOnly, flags: x.flags, flagLabels: FLAGS, setup, semesters, ...teams, now: x.now,
    });
  })
  .post("/auth/logout", async (c) => { await endSession(c.var.ctx); deleteCookie(c, SESSION, { path: "/" }); return c.json({ ok: true }); })
  .post("/me/semester", async (c) => {
    const { id } = await body(c, z.object({ id: zId }));
    if (!(await listSemesters(c.var.ctx)).some((s) => s.id === id && !s.isDemo)) throw notFound("That semester");
    await setSessionView(c.var.ctx, { viewSemesterId: id, demoMemberId: null });
    return c.json({ ok: true });
  })
  .get("/demo/people", async (c) => c.json(await demoPeople(c.var.ctx)))
  .post("/demo", async (c) => {
    const { memberId } = await body(c, z.object({ memberId: zId.nullable() }));
    if (!c.var.ctx.user.canDemo) throw forbidden("Demo mode is for E-Board and admins.");
    if (memberId && !(await demoPeople(c.var.ctx)).some((p) => p.id === memberId)) throw notFound("That demo person");
    await setSessionView(c.var.ctx, { demoMemberId: memberId });
    return c.json({ ok: true });
  });
