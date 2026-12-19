import { Hono } from "hono";
import { z } from "zod";
import { COURSES, FLAGS, type Flag, ROLES } from "../../shared/enums.ts";
import { Settings } from "../../shared/settings.ts";
import * as A from "../access/admin.ts";
import { requireSeesAll } from "../access/context.ts";
import { dashboard, markRead, myNotifications, recentJobs } from "../access/dashboard.ts";
import { storageUse } from "../access/files.ts";
import { type App, body, query, zDay, zId, zReq, zText } from "../lib/http.ts";
import { providers } from "../lib/notify.ts";

const role = z.object({ role: z.enum(ROLES), scopeId: z.string().max(40).default("") });
const cell = z.string().max(200).optional();

export const adminRoutes = new Hono<App>()
  .get("/dashboard", async (c) => c.json(await dashboard(c.var.ctx)))
  .get("/notifications", async (c) => c.json(await myNotifications(c.var.ctx)))
  .post("/notifications/read", async (c) => { await markRead(c.var.ctx, (await body(c, z.object({ ids: z.array(zId).max(100).nullable() }))).ids); return c.json({ ok: true }); })
  .post("/semesters", async (c) => c.json(await A.createSemester(c.var.ctx, await body(c, z.object({ name: zReq(60), startsOn: zDay, endsOn: zDay })))))
  .patch("/semesters/:id", async (c) => { await A.updateSemester(c.var.ctx, c.req.param("id"), await body(c, z.object({ name: zReq(60).optional(), startsOn: zDay.optional(), endsOn: zDay.optional(), settings: Settings.optional() }))); return c.json({ ok: true }); })
  .post("/semesters/:id/activate", async (c) => { await A.activateSemester(c.var.ctx, c.req.param("id")); return c.json({ ok: true }); })
  .post("/subteams", async (c) => { await A.saveSubteam(c.var.ctx, null, await body(c, z.object({ name: zReq(80) }))); return c.json({ ok: true }); })
  .put("/subteams/:id", async (c) => { await A.saveSubteam(c.var.ctx, c.req.param("id"), await body(c, z.object({ name: zReq(80), active: z.boolean().optional(), sort: z.number().int().optional() }))); return c.json({ ok: true }); })
  .get("/roster", async (c) => c.json(await A.roster(c.var.ctx)))
  .post("/roster/import", async (c) => { const v = await body(c, z.object({ apply: z.boolean(), rows: z.array(z.object({ netid: z.string().max(80), name: z.string().max(200), subteam: cell, roles: cell, credits: cell, exec_team: cell, login_email: cell, course: cell, is_new: cell, joined_on: cell, title: cell })).min(1).max(300) })); return c.json(await A.importRoster(c.var.ctx, v.rows, v.apply)); })
  .patch("/members/:id", async (c) => {
    await A.updateMember(c.var.ctx, c.req.param("id"), await body(c, z.object({ subteamId: zId.nullable().optional(), alsoOn: z.array(zId).max(10).optional(), execTeamId: zId.nullable().optional(), course: z.enum(COURSES).optional(), credits: z.number().int().min(0).max(6).nullable().optional(), title: zText(120).nullable().optional(), isNew: z.boolean().optional(), joinedOn: zDay.optional(), active: z.boolean().optional(), loginEmail: z.string().trim().toLowerCase().regex(/^[^@\s]+@cornell\.edu$/, "must end in @cornell.edu").optional(), roles: z.array(role).min(1).max(12).optional() })));
    return c.json({ ok: true });
  })
  .delete("/members/:id", async (c) => { await A.removeMember(c.var.ctx, c.req.param("id")); return c.json({ ok: true }); })
  .put("/flags/:key", async (c) => { await A.setFlag(c.var.ctx, z.enum(Object.keys(FLAGS) as [Flag, ...Flag[]]).parse(c.req.param("key")), (await body(c, z.object({ enabled: z.boolean() }))).enabled); return c.json({ ok: true }); })
  .get("/admins", async (c) => c.json(await A.listAdmins(c.var.ctx)))
  .put("/admins/:netid", async (c) => { await A.setAdmin(c.var.ctx, c.req.param("netid"), (await body(c, z.object({ grant: z.boolean() }))).grant); return c.json({ ok: true }); })
  .get("/audit", async (c) => c.json(await A.readAudit(c.var.ctx, query(c, z.object({ before: z.coerce.number().optional(), action: z.string().max(40).optional(), subject: zId.optional() })))))
  .get("/operations", async (c) => { requireSeesAll(c.var.ctx); return c.json({ storage: await storageUse(c.var.ctx), backups: await recentJobs(c.var.ctx), providers: providers.map((p) => ({ name: p.name, ready: p.ready(c.env), enabled: p.enabled(c.var.ctx.semester.settings) })) }); });
