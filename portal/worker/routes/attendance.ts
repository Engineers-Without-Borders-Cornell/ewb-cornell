import { Hono } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import { z } from "zod";
import { ATTENDANCE, EXCUSE_CATEGORIES, MEETING_KINDS } from "../../shared/enums.ts";
import { slidesId } from "../../shared/deck.ts";
import { DAY } from "../../shared/time.ts";
import * as A from "../access/attendance.ts";
import { rateLimit } from "../access/auth.ts";
import * as K from "../access/deck.ts";
import { requireSeesAll } from "../access/context.ts";
import { turnout } from "../access/dashboard.ts";
import { randomToken } from "../lib/crypto.ts";
import { type App, body, query, zDay, zId, zMs, zReq, zText, zUrlOpt } from "../lib/http.ts";
import { cookieOpts, DEVICE, PASS } from "./auth.ts";

const meeting = z.object({
  kind: z.enum(MEETING_KINDS), subteamId: zId.nullish(), execTeamId: zId.nullish(), title: zReq(120), startsAt: zMs, endsAt: zMs, location: zText(200).nullish(), slidesUrl: zUrlOpt, breakoutTopic: zText(500).nullish(),
  geoLat: z.number().min(-90).max(90).nullish(), geoLng: z.number().min(-180).max(180).nullish(), geoRadiusM: z.number().int().min(20).max(5000).nullish(),
});
const frac = z.number().min(0).max(1), spot = z.object({ at: z.enum(["on", "after"]), page: z.number().int().min(0).max(500), x: frac, y: frac, w: frac.min(0.1), h: frac.min(0.1), by: z.enum(["auto", "hand"]), title: zText(200), bg: z.string().regex(/^#[0-9a-f]{6}$/) });
const slidesLink = z.string().max(1000).refine((s) => !!slidesId(s), "must be a Google Slides link");
const decision = z.object({ note: zText(1000).nullish() });

export const attendanceRoutes = new Hono<App>()
  .get("/meetings", async (c) => c.json(await A.listMeetings(c.var.ctx, query(c, z.object({ from: z.coerce.number().optional(), to: z.coerce.number().optional() })))))
  .post("/meetings", async (c) => { const { repeat, ...v } = await body(c, meeting.extend({ repeat: z.object({ until: zDay, everyWeeks: z.number().int().min(1).max(4), skip: z.array(zDay).max(40) }).optional() })); return c.json(await A.createMeetings(c.var.ctx, v, repeat)); })
  .patch("/meetings/:id", async (c) => { await A.updateMeeting(c.var.ctx, c.req.param("id"), await body(c, meeting.omit({ kind: true, subteamId: true, execTeamId: true }).partial())); return c.json({ ok: true }); })
  .post("/meetings/:id/cancel", async (c) => { await A.setCancelled(c.var.ctx, c.req.param("id"), (await body(c, z.object({ cancelled: z.boolean() }))).cancelled); return c.json({ ok: true }); })
  .post("/meetings/:id/session", async (c) => c.json(await A.openSession(c.var.ctx, c.req.param("id"))))
  .get("/meetings/:id/roster", async (c) => c.json(await A.meetingRoster(c.var.ctx, c.req.param("id"))))
  .put("/meetings/:id/attendance/:memberId", async (c) => { await A.markAttendance(c.var.ctx, c.req.param("id"), c.req.param("memberId"), await body(c, z.object({ status: z.enum(ATTENDANCE).exclude(["pending"]), note: zReq(500) }))); return c.json({ ok: true }); })
  .put("/meetings/:id/attendance", async (c) => c.json(await A.saveAttendance(c.var.ctx, c.req.param("id"), await body(c, z.object({ marks: z.array(z.object({ memberId: zId, status: z.enum(ATTENDANCE).exclude(["pending"]) })).max(300), note: zReq(500) })))))
  .put("/meetings/:id/makeup", async (c) => c.json(await A.submitMakeup(c.var.ctx, c.req.param("id"), await body(c, z.object({ reason: zReq(2000), breakoutResponse: zReq(5000), questions: zText(2000).nullish() })))))
  .get("/meetings/:id/deck", async (c) => c.json(await K.deckFor(c.var.ctx, c.req.param("id"))))
  .put("/meetings/:id/deck", async (c) => { await K.saveDeck(c.var.ctx, c.req.param("id"), await body(c, z.object({ fileId: zId, sourceUrl: slidesLink.nullable(), ratio: z.number().min(0.3).max(4), titles: z.array(zText(200)).min(1).max(500), notes: z.array(zText(5000)).max(500), spot }))); return c.json({ ok: true }); })
  .patch("/meetings/:id/deck", async (c) => { await K.changeDeck(c.var.ctx, c.req.param("id"), await body(c, z.object({ spot: spot.optional(), shared: z.boolean().optional() }))); return c.json({ ok: true }); })
  .delete("/meetings/:id/deck", async (c) => { await K.removeDeck(c.var.ctx, c.req.param("id")); return c.json({ ok: true }); })
  .get("/meetings/:id/slides", async (c) => c.json(await K.slidesToCatchUp(c.var.ctx, c.req.param("id"))))
  .post("/meetings/:id/slides/seen", async (c) => c.json(await K.addViewing(c.var.ctx, c.req.param("id"), (await body(c, z.object({ seconds: z.record(z.string().regex(/^\d{1,3}$/), z.number().min(0).max(3600)) }))).seconds)))
  // Sent as a plain download, never shown as a page of the portal.
  .get("/meetings/google/:doc/:type", async (c) => new Response(await K.exportSlides(c.var.ctx, c.req.param("doc"), z.enum(["pdf", "pptx"]).parse(c.req.param("type"))), { headers: { "content-type": "application/octet-stream", "content-disposition": "attachment", "x-content-type-options": "nosniff", "cache-control": "no-store" } }))
  .get("/sessions/:id/live", async (c) => c.json(await A.liveSession(c.var.ctx, c.req.param("id"), true)))
  .post("/checkin/confirm", async (c) => {
    const v = await body(c, z.object({ code: zText(12).optional(), location: z.object({ lat: z.number(), lng: z.number() }).nullish() }));
    if (v.code) await rateLimit(c.env, `code:${c.var.ctx.user.personId}`, 10, 5 * 60_000, c.var.ctx.now);
    const device = getCookie(c, DEVICE) ?? randomToken(16);
    setCookie(c, DEVICE, device, cookieOpts(c, (400 * DAY) / 1000));
    return c.json(await A.checkIn(c.var.ctx, { code: v.code, pass: v.code ? undefined : getCookie(c, PASS), device, location: v.location }));
  })
  .get("/attendance/me", async (c) => { const x = c.var.ctx; return c.json(x.user.memberId ? { ...(await A.attendanceOf(x, x.user.memberId)), excuses: await A.myExcuses(x) } : { limits: [], history: [], excuses: [] }); })
  .get("/attendance/member/:id", async (c) => c.json(await A.attendanceOf(c.var.ctx, c.req.param("id"))))
  .get("/attendance/grid", async (c) => c.json(await A.grid(c.var.ctx, query(c, z.object({ kind: z.enum(MEETING_KINDS), teamId: zId.optional() })))))
  .get("/attendance/at-risk", async (c) => c.json(await A.atRiskList(c.var.ctx)))
  .get("/attendance/turnout", async (c) => { requireSeesAll(c.var.ctx); return c.json(await turnout(c.var.ctx)); })
  .get("/excuses", async (c) => c.json(await A.excuseQueue(c.var.ctx, c.req.query("all") === "1")))
  .post("/excuses", async (c) => c.json(await A.submitExcuse(c.var.ctx, await body(c, z.object({ meetingId: zId, category: z.enum(EXCUSE_CATEGORIES), details: zReq(2000) })))))
  .post("/excuses/:id/withdraw", async (c) => { await A.withdrawExcuse(c.var.ctx, c.req.param("id")); return c.json({ ok: true }); })
  .post("/excuses/:id/decision", async (c) => { await A.decideExcuse(c.var.ctx, c.req.param("id"), await body(c, decision.extend({ approve: z.boolean() }))); return c.json({ ok: true }); })
  .get("/makeups", async (c) => c.json(await A.makeupQueue(c.var.ctx, c.req.query("all") === "1")))
  .post("/makeups/:id/decision", async (c) => { await A.decideMakeup(c.var.ctx, c.req.param("id"), await body(c, decision.extend({ restore: z.boolean() }))); return c.json({ ok: true }); });
