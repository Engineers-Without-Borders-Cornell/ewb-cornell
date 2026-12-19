import { Hono } from "hono";
import { z } from "zod";
import * as K from "../access/canvas.ts";
import { requireFlag } from "../access/context.ts";
import * as G from "../access/grades.ts";
import { type App, body, zDay, zId, zMs, zReq, zText, zUrlOpt } from "../lib/http.ts";
import { zAttach } from "./work.ts";

const csv = (f: { filename: string; csv: string }) => new Response(f.csv, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${f.filename}"`, "cache-control": "no-store" } });

export const gradeRoutes = new Hono<App>()
  .get("/grades/me", async (c) => c.json(await G.myGrade(c.var.ctx)))
  .get("/grades", async (c) => c.json(await G.gradebook(c.var.ctx)))
  .get("/grades/:id", async (c) => c.json(await G.memberGrade(c.var.ctx, c.req.param("id"))))
  .put("/weekly-scores", async (c) => { await G.setWeekly(c.var.ctx, await body(c, z.object({ memberId: zId, weekOf: zDay, score: z.number().int().min(1).max(5).nullable(), note: zText(500).nullish() }))); return c.json({ ok: true }); })
  .put("/evaluations/:memberId", async (c) => { await G.setEvaluation(c.var.ctx, c.req.param("memberId"), await body(c, z.object({ score: z.number().min(0).max(5), note: zText(2000).nullish() }))); return c.json({ ok: true }); })
  .get("/surveys", async (c) => c.json(await G.surveyBoard(c.var.ctx)))
  .post("/surveys", async (c) => { await G.saveSurvey(c.var.ctx, null, await body(c, z.object({ title: zReq(200), url: zUrlOpt, dueAt: zMs }))); return c.json({ ok: true }); })
  .put("/surveys/:id", async (c) => { await G.saveSurvey(c.var.ctx, c.req.param("id"), await body(c, z.object({ title: zReq(200), url: zUrlOpt, dueAt: zMs }))); return c.json({ ok: true }); })
  .put("/surveys/:id/marks", async (c) => { const v = await body(c, z.object({ memberIds: z.array(zId).min(1).max(150), completedAt: zMs.nullable() })); await G.markSurvey(c.var.ctx, c.req.param("id"), v.memberIds, v.completedAt); return c.json({ ok: true }); })
  .get("/exports/gradebook", async (c) => { requireFlag(c.var.ctx, "gradebook"); return csv(await K.exportGradebook(c.var.ctx)); })
  .get("/exports/canvas-attendance", async (c) => { const r = await K.csvAdapter.exportAttendance(c.var.ctx); return c.req.query("check") === "1" ? c.json({ missing: r.missing }) : csv(r); });

export const canvasRoutes = new Hono<App>()
  .get("/canvas", async (c) => c.json(await K.canvasList(c.var.ctx)))
  .post("/canvas/assignments", async (c) => { await K.saveCanvasAssignment(c.var.ctx, null, await body(c, assignment)); return c.json({ ok: true }); })
  .put("/canvas/assignments/:id", async (c) => { await K.saveCanvasAssignment(c.var.ctx, c.req.param("id"), await body(c, assignment)); return c.json({ ok: true }); })
  .put("/canvas/assignments/:id/self-report", async (c) => { await K.selfReport(c.var.ctx, c.req.param("id"), await body(c, z.object({ done: z.boolean(), attachments: zAttach }))); return c.json({ ok: true }); })
  .post("/canvas/imports", async (c) => c.json(await K.csvAdapter.importScores(c.var.ctx, await body(c, z.object({
    hasSisUserId: z.boolean(), columns: z.array(z.object({ header: z.string().max(300), name: z.string().max(300), points: z.number().nullable() })).max(100),
    rows: z.array(z.object({ student: z.string().max(200), canvasId: z.string().max(40), sisUserId: z.string().max(40), login: z.string().max(80), section: z.string().max(300), scores: z.record(z.string(), z.number()) })).max(500),
  })))));
const assignment = z.object({ name: zReq(200), dueAt: zMs.nullable(), points: z.number().min(0).max(1000), url: zUrlOpt });
