import { Hono } from "hono";
import { z } from "zod";
import { gbodyStart } from "../access/gbody.ts";
import * as P from "../access/progress.ts";
import { type App, body, zDay, zText } from "../lib/http.ts";

const version = z.number().int().min(0), short = zText(300), long = zText(5000);
export const progressRoutes = new Hono<App>()
  .get("/gbody", async (c) => c.json(await gbodyStart(c.var.ctx)))
  .get("/progress", async (c) => c.json(await P.progressOverview(c.var.ctx)))
  .get("/progress/:subteamId", async (c) => c.json(await P.progressFor(c.var.ctx, c.req.param("subteamId"))))
  .put("/progress/:subteamId/snapshot", async (c) => c.json(await P.saveSnapshot(c.var.ctx, c.req.param("subteamId"), await body(c, z.object({ project: short, partners: short, goal: zText(1000), phase: short, mentor: short, milestone: short, version })))))
  .put("/progress/:subteamId/weeks/:week", async (c) => c.json(await P.saveEntry(c.var.ctx, c.req.param("subteamId"), zDay.parse(c.req.param("week")), await body(c, z.object({ writtenBy: short, summary: long, did: long, wentWell: long, difficult: long, decisions: long, nextActions: long, lookingAhead: long, version, submit: z.boolean() })))));
