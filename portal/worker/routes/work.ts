import { Hono } from "hono";
import { z } from "zod";
import { DELIVERABLE_KINDS } from "../../shared/enums.ts";
import { PART_SIZE } from "../../shared/files.ts";
import * as F from "../access/files.ts";
import * as W from "../access/work.ts";
import { type App, body, query, tooBig, zDay, zId, zMs, zReq, zText, zUrl } from "../lib/http.ts";

export const zAttach = z.array(z.object({ fileId: zId.optional(), url: zUrl.optional(), label: zText(200).optional() }).refine((a) => !!a.fileId !== !!a.url, "send a file or a link")).max(20).default([]);

export const fileRoutes = new Hono<App>()
  .post("/uploads", async (c) => c.json(await F.beginUpload(c.var.ctx, await body(c, z.object({ filename: zReq(200), size: z.number().int().min(1) })))))
  .put("/uploads/:id/parts/:n", async (c) => {
    if (Number(c.req.header("content-length") ?? 0) > PART_SIZE) throw tooBig("That part is too large.");
    return c.json(await F.uploadPart(c.var.ctx, c.req.param("id"), z.coerce.number().int().min(0).max(20).parse(c.req.param("n")), await c.req.arrayBuffer()));
  })
  .get("/files/:id", async (c) => {
    const r = await F.readFile(c.var.ctx, c.req.param("id"), c.req.header("range") ?? null);
    const inline = /^(image\/(png|jpeg|gif|webp)|video\/|application\/pdf)/.test(r.file.mime) && c.req.query("download") !== "1";
    return new Response(r.body, { status: r.status, headers: {
      ...r.headers, "content-type": r.file.mime, "accept-ranges": "bytes", "cache-control": "private, max-age=3600", "x-content-type-options": "nosniff",
      "content-disposition": `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(r.file.filename)}`,
      
      // Browsers' built-in PDF and video viewers don't work inside a sandbox. These types can't run scripts, and anything else is a download.
      "content-security-policy": inline ? "frame-ancestors 'self'" : "default-src 'none'; sandbox", "cross-origin-resource-policy": "same-origin",
    } });
  });

const deliverable = z.object({ subteamId: zId.nullable(), title: zReq(160), description: zText(5000), kind: z.enum(DELIVERABLE_KINDS), weekOf: zDay, dueAt: zMs, points: z.number().min(0).max(1000), isMajor: z.boolean(), uploadRequired: z.boolean(), published: z.boolean(),
  assignees: z.array(zId).max(100).nullish(), checklist: z.array(zText(300)).max(30).optional(), allowDone: z.boolean().optional(), groupWork: z.boolean().optional(), resources: zAttach.optional() });

export const workRoutes = new Hono<App>()
  .get("/deliverables", async (c) => c.json(await W.listDeliverables(c.var.ctx)))
  .post("/deliverables", async (c) => c.json(await W.saveDeliverable(c.var.ctx, null, await body(c, deliverable))))
  .post("/deliverables/many", async (c) => c.json(await W.saveMany(c.var.ctx, (await body(c, z.object({ items: z.array(deliverable).min(1).max(40) }))).items)))
  .get("/deliverables/people/:subteamId", async (c) => c.json(await W.assignable(c.var.ctx, c.req.param("subteamId"))))
  .get("/deliverables/plan/:subteamId/:week", async (c) => c.json(await W.weekPlan(c.var.ctx, c.req.param("subteamId"), zDay.parse(c.req.param("week")))))
  .post("/deliverables/:id/carry", async (c) => c.json(await W.carryOver(c.var.ctx, c.req.param("id"), await body(c, z.object({ weekOf: zDay, dueAt: zMs, memberIds: z.array(zId).max(100).optional() })))))
  .delete("/deliverables/:id", async (c) => { await W.deleteDeliverable(c.var.ctx, c.req.param("id")); return c.json({ ok: true }); })
  .get("/deliverables/:id", async (c) => c.json(await W.deliverableDetail(c.var.ctx, c.req.param("id"))))
  .put("/deliverables/:id", async (c) => c.json(await W.saveDeliverable(c.var.ctx, c.req.param("id"), await body(c, deliverable))))
  .put("/deliverables/:id/submission", async (c) => c.json(await W.saveSubmission(c.var.ctx, c.req.param("id"), await body(c, z.object({ notes: zText(10000), attachments: zAttach, submit: z.boolean(), checked: z.array(z.number().int().min(0).max(29)).max(30).optional(), done: z.boolean().optional() })))))
  .post("/submissions/:id/review", async (c) => { await W.reviewSubmission(c.var.ctx, c.req.param("id"), await body(c, z.object({ score: z.number().min(0).max(1000).nullable(), feedback: zText(10000), lateOverride: z.number().int().min(0).max(365).nullish(), overrideNote: zText(500).nullish(), reopen: z.boolean().optional() }))); return c.json({ ok: true }); })
  .get("/review", async (c) => c.json(await W.reviewQueue(c.var.ctx)))
  .get("/present/:subteamId/:week", async (c) => c.json(await W.presentWeek(c.var.ctx, c.req.param("subteamId"), zDay.parse(c.req.param("week")))))
  .put("/present/:subteamId/order", async (c) => { await W.setPresentOrder(c.var.ctx, c.req.param("subteamId"), (await body(c, z.object({ ids: z.array(zId).max(100) }))).ids); return c.json({ ok: true }); })
  .get("/exports/week-manifest", async (c) => { const q = query(c, z.object({ week: zDay, subteamId: zId.optional() })); return c.json(await W.weekManifest(c.var.ctx, q.week, q.subteamId ?? null)); });
