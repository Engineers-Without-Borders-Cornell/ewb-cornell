import { Hono } from "hono";
import { z } from "zod";
import * as H from "../access/handover.ts";
import { type App, body, zId, zText } from "../lib/http.ts";

const long = zText(5000), role = z.object({ role: z.enum(["eboard", "subteam_lead", "exec_lead"]), scopeId: z.string().max(40).default("") });
export const handoverRoutes = new Hono<App>()
  .get("/handover", async (c) => c.json(await H.handover(c.var.ctx)))
  .post("/handover/move", async (c) => { await H.moveRoles(c.var.ctx, await body(c, z.object({ from: zId.nullable(), to: zId, roles: z.array(role).min(1).max(12), keep: z.boolean(), title: zText(120).default(""), admin: z.boolean().default(false) }))); return c.json({ ok: true }); })
  .put("/handover/:key", async (c) => c.json(await H.saveHandover(c.var.ctx, c.req.param("key"), await body(c, z.object({ does: long, ongoing: long, contacts: long, places: long, advice: long, version: z.number().int().min(0) })))));
