import { Hono } from "hono";
import { z } from "zod";
import { FormInput, FormLinks, ProfileInput } from "../../shared/forms.ts";
import * as P from "../access/profile.ts";
import { type App, body } from "../lib/http.ts";

export const profileRoutes = new Hono<App>()
  .get("/account", async (c) => c.json(await P.myAccount(c.var.ctx)))
  .put("/account", async (c) => { await P.saveAccount(c.var.ctx, await body(c, ProfileInput)); return c.json({ ok: true }); })
  .get("/semester-form", async (c) => c.json(await P.myForm(c.var.ctx)))
  .put("/semester-form", async (c) => { const v = await body(c, z.object({ answers: FormInput, submit: z.boolean() })); await P.saveForm(c.var.ctx, v.answers, v.submit); return c.json({ ok: true }); })
  .get("/member-info", async (c) => c.json(await P.memberInfo(c.var.ctx)))
  // The mark at the start is how Excel knows the file has accented letters.
  .get("/member-info/export", async (c) => { const f = await P.exportMemberInfo(c.var.ctx); return new Response(`\uFEFF${f.csv}`, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${f.filename}"`, "cache-control": "no-store" } }); })
  .post("/member-info/remind", async (c) => c.json(await P.remindMissing(c.var.ctx)))
  .put("/member-info/links", async (c) => { await P.saveFormLinks(c.var.ctx, await body(c, FormLinks)); return c.json({ ok: true }); })
  .get("/member-info/:id", async (c) => c.json(await P.memberInfoFor(c.var.ctx, c.req.param("id"))));
