import { Hono } from "hono";
import { z } from "zod";
import { ESTIMATES, PROJECT_STATUS, STATE_TYPES } from "../../shared/tickets.ts";
import * as K from "../access/tickets.ts";
import * as Lin from "../access/linear.ts";
import { type App, body, zDay, zId, zReq, zText, zUrl } from "../lib/http.ts";
import { zAttach } from "./work.ts";

const zColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "use a color like #1D73C6");
const zDate = zDay.nullable();
const issue = z.object({
  title: zReq(300), description: zText(50_000), stateId: zId.nullable().default(null), priority: z.number().int().min(0).max(4).default(0), assigneeMemberId: zId.nullable().default(null),
  estimate: z.number().int().min(0).max(100).nullable().default(null), dueDate: zDate.default(null), parentId: zId.nullable().default(null), projectId: zId.nullable().default(null),
  milestoneId: zId.nullable().default(null), cycleId: zId.nullable().default(null), labelIds: z.array(zId).max(20).default([]),
});
const patch = z.object({
  title: zReq(300), description: zText(50_000), stateId: zId, priority: z.number().int().min(0).max(4), assigneeMemberId: zId.nullable(), estimate: z.number().int().min(0).max(100).nullable(),
  dueDate: zDate, parentId: zId.nullable(), projectId: zId.nullable(), milestoneId: zId.nullable(), cycleId: zId.nullable(), labelIds: z.array(zId).max(20), sortOrder: z.number(),
}).partial();
const filters = z.record(z.string(), z.unknown()).refine((f) => JSON.stringify(f).length < 4000, "that view is too big");
void ESTIMATES;

export const ticketRoutes = new Hono<App>()
  .get("/tickets", async (c) => c.json(await K.overview(c.var.ctx)))
  .get("/tickets/search", async (c) => c.json(await K.search(c.var.ctx, zText(100).parse(c.req.query("q") ?? ""))))
  .get("/tickets/teams/:sid", async (c) => c.json(await K.teamBundle(c.var.ctx, c.req.param("sid"))))
  .get("/tickets/teams/:sid/issues", async (c) => c.json(await K.teamIssues(c.var.ctx, c.req.param("sid"), c.req.query("archived") === "1")))
  .post("/tickets/teams/:sid/issues", async (c) => c.json(await K.createIssue(c.var.ctx, c.req.param("sid"), await body(c, issue))))
  .put("/tickets/teams/:sid/settings", async (c) => { await K.saveSettings(c.var.ctx, c.req.param("sid"), await body(c, z.object({ key: zReq(7), enabled: z.boolean(), replacesDeliverables: z.boolean(), cycleWeeks: z.number().int().min(1).max(4), cyclePoints: z.number().min(0).max(1000) }))); return c.json({ ok: true }); })
  .put("/tickets/teams/:sid/webhooks/:kind", async (c) => { const v = await body(c, z.object({ secret: zText(200).nullable(), linearTeamId: zText(100).nullable().default(null) })); return c.json(await K.setWebhook(c.var.ctx, c.req.param("sid"), z.enum(["linear", "github"]).parse(c.req.param("kind")), v.secret, v.linearTeamId)); })
  .put("/tickets/teams/:sid/states", async (c) => { await K.saveStates(c.var.ctx, c.req.param("sid"), (await body(c, z.object({ states: z.array(z.object({ id: zId.optional(), name: zReq(40), type: z.enum(STATE_TYPES as [string, ...string[]]) as z.ZodType<(typeof STATE_TYPES)[number]>, color: zColor })).min(5).max(20) }))).states); return c.json({ ok: true }); })
  .post("/tickets/teams/:sid/labels", async (c) => c.json(await K.saveLabel(c.var.ctx, c.req.param("sid"), null, await body(c, z.object({ name: zReq(40), color: zColor })))))
  .put("/tickets/teams/:sid/labels/:id", async (c) => c.json(await K.saveLabel(c.var.ctx, c.req.param("sid"), c.req.param("id"), await body(c, z.object({ name: zReq(40), color: zColor })))))
  .delete("/tickets/teams/:sid/labels/:id", async (c) => { await K.deleteLabel(c.var.ctx, c.req.param("sid"), c.req.param("id")); return c.json({ ok: true }); })
  .post("/tickets/teams/:sid/templates", async (c) => c.json(await K.saveTemplate(c.var.ctx, c.req.param("sid"), null, await body(c, template))))
  .put("/tickets/teams/:sid/templates/:id", async (c) => c.json(await K.saveTemplate(c.var.ctx, c.req.param("sid"), c.req.param("id"), await body(c, template))))
  .delete("/tickets/teams/:sid/templates/:id", async (c) => { await K.deleteTemplate(c.var.ctx, c.req.param("sid"), c.req.param("id")); return c.json({ ok: true }); })
  .post("/tickets/teams/:sid/views", async (c) => c.json(await K.saveView(c.var.ctx, c.req.param("sid"), null, await body(c, view))))
  .put("/tickets/teams/:sid/views/:id", async (c) => c.json(await K.saveView(c.var.ctx, c.req.param("sid"), c.req.param("id"), await body(c, view))))
  .delete("/tickets/views/:id", async (c) => { await K.deleteView(c.var.ctx, c.req.param("id")); return c.json({ ok: true }); })
  .post("/tickets/teams/:sid/projects", async (c) => c.json(await K.saveProject(c.var.ctx, c.req.param("sid"), null, await body(c, project))))
  .put("/tickets/teams/:sid/projects/:id", async (c) => c.json(await K.saveProject(c.var.ctx, c.req.param("sid"), c.req.param("id"), await body(c, project))))
  .delete("/tickets/teams/:sid/projects/:id", async (c) => { await K.deleteProject(c.var.ctx, c.req.param("sid"), c.req.param("id")); return c.json({ ok: true }); })
  .post("/tickets/teams/:sid/cycles/plan", async (c) => c.json(await K.planTeamCycles(c.var.ctx, c.req.param("sid"))))
  .post("/tickets/teams/:sid/cycles", async (c) => { await K.saveCycle(c.var.ctx, c.req.param("sid"), null, await body(c, cycle)); return c.json({ ok: true }); })
  .put("/tickets/teams/:sid/cycles/:id", async (c) => { await K.saveCycle(c.var.ctx, c.req.param("sid"), c.req.param("id"), await body(c, cycle)); return c.json({ ok: true }); })
  .get("/tickets/teams/:sid/tracker-draft", async (c) => c.json(await K.trackerFromIssues(c.var.ctx, c.req.param("sid"), zDay.parse(c.req.query("week")))))
  .post("/tickets/teams/:sid/import/linear", async (c) => c.json(await Lin.importLinear(c.var.ctx, c.req.param("sid"), await body(c, z.object({ apiKey: zReq(200), linearTeamId: zText(100).nullable().default(null), cursor: zText(500).nullable().default(null) })))))
  .get("/tickets/cycles/:id", async (c) => c.json(await K.cycleDetail(c.var.ctx, c.req.param("id"))))
  .post("/tickets/cycles/:id/submit", async (c) => c.json(await K.submitCycle(c.var.ctx, c.req.param("id"), (await body(c, z.object({ note: zText(5000).default("") }))).note)))
  .post("/tickets/issues/bulk", async (c) => { const v = await body(c, z.object({ ids: z.array(zId).min(1).max(100), patch: patch.extend({ archived: z.boolean().optional() }) })); await K.bulkUpdate(c.var.ctx, v.ids, v.patch); return c.json({ ok: true }); })
  .get("/tickets/issues/:ref", async (c) => c.json(await K.issueDetail(c.var.ctx, c.req.param("ref"))))
  .patch("/tickets/issues/:ref", async (c) => { await K.updateIssue(c.var.ctx, c.req.param("ref"), await body(c, patch)); return c.json({ ok: true }); })
  .post("/tickets/issues/:ref/archive", async (c) => { await K.archiveIssue(c.var.ctx, c.req.param("ref"), (await body(c, z.object({ archived: z.boolean() }))).archived); return c.json({ ok: true }); })
  .post("/tickets/issues/:ref/comments", async (c) => c.json(await K.addComment(c.var.ctx, c.req.param("ref"), (await body(c, z.object({ body: zReq(20_000) }))).body)))
  .put("/tickets/comments/:id", async (c) => { await K.editComment(c.var.ctx, c.req.param("id"), (await body(c, z.object({ body: zReq(20_000) }))).body); return c.json({ ok: true }); })
  .delete("/tickets/comments/:id", async (c) => { await K.deleteComment(c.var.ctx, c.req.param("id")); return c.json({ ok: true }); })
  .post("/tickets/issues/:ref/relations", async (c) => { await K.addRelation(c.var.ctx, c.req.param("ref"), await body(c, z.object({ to: zReq(40), kind: z.enum(["blocks", "blocked_by", "related", "duplicate"]) }))); return c.json({ ok: true }); })
  .delete("/tickets/relations/:id", async (c) => { await K.removeRelation(c.var.ctx, c.req.param("id")); return c.json({ ok: true }); })
  .post("/tickets/issues/:ref/links", async (c) => { await K.addLink(c.var.ctx, c.req.param("ref"), await body(c, z.object({ url: zUrl, title: zText(300).default("") }))); return c.json({ ok: true }); })
  .delete("/tickets/links/:id", async (c) => { await K.removeLink(c.var.ctx, c.req.param("id")); return c.json({ ok: true }); })
  .put("/tickets/issues/:ref/attachments", async (c) => { await K.setAttachments(c.var.ctx, c.req.param("ref"), (await body(c, z.object({ attachments: zAttach }))).attachments); return c.json({ ok: true }); });

const template = z.object({ name: zReq(80), title: zText(300), description: zText(20_000), priority: z.number().int().min(0).max(4), estimate: z.number().int().min(0).max(100).nullable(), labelIds: z.array(zId).max(20) });
const view = z.object({ name: zReq(60), filters, shared: z.boolean() });
const project = z.object({ name: zReq(120), description: zText(20_000), status: z.enum(PROJECT_STATUS), leadMemberId: zId.nullable(), startDate: zDate, targetDate: zDate, milestones: z.array(z.object({ id: zId.optional(), name: zReq(120), targetDate: zDate })).max(30).optional() });
const cycle = z.object({ name: zText(80).nullable().transform((v) => v || null), startWeek: zDay, weeks: z.number().int().min(1).max(4) });

/** Called by Linear and GitHub, not a person: outside the session and CSRF checks, and the signature is the proof. */
export const hookRoutes = new Hono<App>()
  .post("/hooks/linear/:sid", async (c) => c.json(await Lin.linearHook(c.env, c.req.param("sid"), await c.req.text(), c.req.header("linear-signature") ?? "", Date.now())))
  .post("/hooks/github/:sid", async (c) => c.json(await Lin.githubHook(c.env, c.req.param("sid"), await c.req.text(), c.req.header("x-hub-signature-256") ?? "", c.req.header("x-github-event") ?? "", Date.now())));
