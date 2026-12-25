import { Hono } from "hono";
import { z } from "zod";
import { FormInput, FormLinks, ProfileInput } from "../../shared/forms.ts";
import { myCalendar, resetCalendar } from "../access/calendar.ts";
import * as P from "../access/profile.ts";
import { type App, body } from "../lib/http.ts";

/** The mark at the start is how Excel knows the file has accented letters. */
const csv = (f: { filename: string; csv: string }) => new Response(`\uFEFF${f.csv}`, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${f.filename}"`, "cache-control": "no-store" } });

export const profileRoutes = new Hono<App>()
  .get("/account", async (c) => c.json(await P.myAccount(c.var.ctx)))
  .put("/account", async (c) => { await P.saveAccount(c.var.ctx, await body(c, ProfileInput)); return c.json({ ok: true }); })
  .get("/account/calendar", async (c) => c.json(await myCalendar(c.var.ctx)))
  .post("/account/calendar/reset", async (c) => c.json(await resetCalendar(c.var.ctx)))
  .get("/semester-form", async (c) => c.json(await P.myForm(c.var.ctx)))
  .put("/semester-form", async (c) => { const v = await body(c, z.object({ answers: FormInput, submit: z.boolean() })); await P.saveForm(c.var.ctx, v.answers, v.submit); return c.json({ ok: true }); })
  .get("/member-info", async (c) => c.json(await P.memberInfo(c.var.ctx)))
  .get("/member-info/export", async (c) => csv(await P.exportMemberInfo(c.var.ctx)))
  .get("/member-info/website/export", async (c) => csv(await P.exportWebsiteUpdates(c.var.ctx)))
  .post("/member-info/website/done", async (c) => c.json(await P.websiteDone(c.var.ctx, (await body(c, z.object({ people: z.array(z.object({ id: z.string().max(60), at: z.number().int() })).max(500) }))).people)))
  .post("/member-info/remind", async (c) => c.json(await P.remindMissing(c.var.ctx)))
  .put("/member-info/links", async (c) => { await P.saveFormLinks(c.var.ctx, await body(c, FormLinks)); return c.json({ ok: true }); })
  .get("/member-info/:id", async (c) => c.json(await P.memberInfoFor(c.var.ctx, c.req.param("id"))));
