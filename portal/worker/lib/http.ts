import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import type { Ctx } from "../access/context.ts";
import type { Env } from "../env.ts";

export type App = { Bindings: Env; Variables: { ctx: Ctx } };
export type C = Context<App>;

const err = (status: 400 | 401 | 403 | 404 | 409 | 413 | 429 | 503) => (message: string) => new HTTPException(status, { message });
export const bad = err(400), unauthorized = err(401), forbidden = err(403), conflict = err(409), tooBig = err(413), tooMany = err(429), unavailable = err(503);
/** Also used for records outside your scope, so the API never confirms that they exist. */
export const notFound = (what = "That") => err(404)(`${what} doesn't exist, or you don't have access to it.`);

export async function body<T extends z.ZodType>(c: C, schema: T): Promise<z.infer<T>> {
  let raw: unknown;
  try { raw = await c.req.json(); } catch { throw bad("The request wasn't valid JSON."); }
  return check(schema, raw);
}
export const query = <T extends z.ZodType>(c: C, schema: T): z.infer<T> => check(schema, c.req.query());
function check<T extends z.ZodType>(schema: T, raw: unknown): z.infer<T> {
  const r = schema.safeParse(raw);
  if (!r.success) throw bad(r.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "));
  return r.data;
}

export const zId = z.string().min(1).max(40);
export const zText = (max = 5000) => z.string().trim().max(max);
export const zReq = (max = 200) => z.string().trim().min(1).max(max);
export const zDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "use YYYY-MM-DD");
export const zMs = z.number().int().min(1_500_000_000_000).max(4_000_000_000_000);
export const zUrl = z.string().trim().max(1000).regex(/^https:\/\/\S+$/, "must start with https://");
export const zUrlOpt = z.union([zUrl, z.literal("")]).nullish().transform((v) => v || null);
