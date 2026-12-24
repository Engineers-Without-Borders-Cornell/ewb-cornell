import { Hono } from "hono";
import { z } from "zod";
import * as D from "../access/development.ts";
import * as O from "../access/onboarding.ts";
import * as T from "../access/tasks.ts";
import { type App, body, notFound, zDay, zId, zMs, zReq, zText } from "../lib/http.ts";
import { zAttach } from "./work.ts";

const zKind = z.enum(["subteam", "exec"]);
const zTask = z.object({ memberIds: z.array(zId).min(1).max(100), title: zReq(300), details: zText(3000), dueAt: zMs.nullable() });

export const onboardingRoutes = new Hono<App>()
  .get("/onboarding/projects", async (c) => c.json(await O.listProjects(c.var.ctx)))
  .get("/onboarding/projects/:id", async (c) => c.json(await O.projectDetail(c.var.ctx, c.req.param("id"))))
  .put("/onboarding/projects/:id", async (c) => { const id = c.req.param("id"); return c.json(await O.saveProject(c.var.ctx, id === "new" ? null : id, await body(c, z.object({ title: zReq(160), brief: zText(20000), published: z.boolean(), phases: z.array(z.object({ id: zId.optional(), title: zReq(160), brief: zText(20000), dueAt: zMs, attachments: zAttach })).max(20) })))); })
  .get("/onboarding/candidates", async (c) => c.json(await O.onboardingCandidates(c.var.ctx)))
  .post("/onboarding/balance", async (c) => { const v = await body(c, z.object({ count: z.number().int().min(1).max(20) })); return c.json(await O.suggestGroups(c.var.ctx, v.count)); })
  .put("/onboarding/projects/:id/groups", async (c) => { await O.saveGroups(c.var.ctx, c.req.param("id"), (await body(c, z.object({ groups: z.array(z.object({ id: zId.optional(), name: zReq(80), presentationAt: zMs.nullish(), memberIds: z.array(zId).max(100) })).max(20) }))).groups); return c.json({ ok: true }); })
  .get("/onboarding/projects/:id/present", async (c) => c.json(await O.presentProject(c.var.ctx, c.req.param("id"))))
  .get("/onboarding/groups/:id/updates", async (c) => c.json(await O.groupUpdatesFor(c.var.ctx, c.req.param("id"))))
  .put("/onboarding/groups/:id/updates/:week", async (c) => c.json(await O.saveGroupUpdate(c.var.ctx, c.req.param("id"), zDay.parse(c.req.param("week")), await body(c, z.object({ progress: zText(10000), nextSteps: zText(5000), blockers: zText(5000), contributions: zText(5000), attachments: zAttach, version: z.number().int().min(0), submit: z.boolean() })))))
  .post("/onboarding/updates/:id/comments", async (c) => { await O.commentOnUpdate(c.var.ctx, c.req.param("id"), (await body(c, z.object({ body: zReq(5000) }))).body); return c.json({ ok: true }); })
  .get("/checklists", async (c) => c.json(await O.checklist(c.var.ctx, c.req.query("subteamId") || null)))
  .put("/checklists/:subteamId", async (c) => { await O.saveChecklist(c.var.ctx, c.req.param("subteamId"), (await body(c, z.object({ items: z.array(z.object({ id: zId.optional(), title: zReq(200), description: zText(3000), kind: z.enum(["done", "proof", "signoff"]), dueAt: zMs.nullish() })).max(50) }))).items); return c.json({ ok: true }); })
  .put("/checklist-items/:id", async (c) => { await O.doChecklistItem(c.var.ctx, c.req.param("id"), await body(c, z.object({ done: z.boolean(), proofText: zText(5000), attachments: zAttach }))); return c.json({ ok: true }); })
  .put("/checklist-items/:id/signoff/:memberId", async (c) => { await O.signOff(c.var.ctx, c.req.param("id"), c.req.param("memberId"), (await body(c, z.object({ done: z.boolean() }))).done); return c.json({ ok: true }); });

export const developmentRoutes = new Hono<App>()
  .get("/development", async (c) => c.json(await D.developmentOverview(c.var.ctx)))
  .get("/development/:id", async (c) => { const id = c.req.param("id") === "me" ? c.var.ctx.user.memberId : c.req.param("id"); if (!id) throw notFound("That member"); return c.json(await D.development(c.var.ctx, id)); })
  .put("/reflections/:id/form", async (c) => { await D.saveReflectionForm(c.var.ctx, c.req.param("id"), await body(c, z.object({ title: zReq(160), prompts: z.array(zReq(500)).min(1).max(15), dueAt: zMs }))); return c.json({ ok: true }); })
  .put("/reflections/:id/response", async (c) => { await D.submitReflection(c.var.ctx, c.req.param("id"), (await body(c, z.object({ answers: z.array(zText(10000)).max(15) }))).answers); return c.json({ ok: true }); })
  .post("/development/:id/presentations", async (c) => { await D.logPresentation(c.var.ctx, c.req.param("id"), await body(c, z.object({ title: zReq(200), kind: z.enum(["presentation", "workshop"]), givenOn: zDay, score: z.number().min(0).max(5).nullable() }))); return c.json({ ok: true }); })
  .post("/development/:id/notes", async (c) => { await D.addNote(c.var.ctx, c.req.param("id"), await body(c, z.object({ body: zReq(10000), metOn: zDay, share: z.boolean() }))); return c.json({ ok: true }); })
  .put("/notes/:id/share", async (c) => { await D.shareNote(c.var.ctx, c.req.param("id"), (await body(c, z.object({ share: z.boolean() }))).share); return c.json({ ok: true }); })
  .get("/tasks", async (c) => c.json(await T.myTasks(c.var.ctx)))
  .get("/tasks/team/:kind/:teamId", async (c) => c.json(await T.teamTasks(c.var.ctx, zKind.parse(c.req.param("kind")), c.req.param("teamId"))))
  .post("/tasks/team/:kind/:teamId", async (c) => { await T.assignTasks(c.var.ctx, zKind.parse(c.req.param("kind")), c.req.param("teamId"), [await body(c, zTask)]); return c.json({ ok: true }); })
  .post("/tasks/team/:kind/:teamId/many", async (c) => { await T.assignTasks(c.var.ctx, zKind.parse(c.req.param("kind")), c.req.param("teamId"), (await body(c, z.object({ items: z.array(zTask).min(1).max(20) }))).items); return c.json({ ok: true }); })
  .put("/tasks/:id", async (c) => { await T.finishTask(c.var.ctx, c.req.param("id"), (await body(c, z.object({ done: z.boolean() }))).done); return c.json({ ok: true }); })
  .delete("/tasks/:id", async (c) => { await T.removeTask(c.var.ctx, c.req.param("id")); return c.json({ ok: true }); });
