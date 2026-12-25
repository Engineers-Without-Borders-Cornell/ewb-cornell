import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie, setCookie } from "hono/cookie";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { PART_SIZE } from "../shared/files.ts";
import { DAY } from "../shared/time.ts";
import type { Flag } from "../shared/enums.ts";
import { readSession } from "./access/auth.ts";
import { requireFlag, requireOnboarding } from "./access/context.ts";
import { recordBackup, tick } from "./access/jobs.ts";
import type { Env } from "./env.ts";
import { hmac } from "./lib/crypto.ts";
import { type App, conflict, forbidden, tooBig, unauthorized } from "./lib/http.ts";
import { adminRoutes } from "./routes/admin.ts";
import { handoverRoutes } from "./routes/handover.ts";
import { attendanceRoutes } from "./routes/attendance.ts";
import { cookieOpts, isLocal, publicRoutes, SESSION, sessionRoutes } from "./routes/auth.ts";
import { developmentRoutes, onboardingRoutes } from "./routes/development.ts";
import { canvasRoutes, gradeRoutes } from "./routes/grades.ts";
import { profileRoutes } from "./routes/profile.ts";
import { progressRoutes } from "./routes/progress.ts";
import { hookRoutes, ticketRoutes } from "./routes/tickets.ts";
import { fileRoutes, workRoutes } from "./routes/work.ts";

const app = new Hono<App>().basePath("/api");

app.onError((e, c) => {
  if (e instanceof HTTPException) return c.json({ error: e.message }, e.status);
  if (e instanceof z.ZodError) return c.json({ error: e.issues[0]?.message ?? "That input isn't valid." }, 400);
  console.error(e);
  return c.json({ error: "Something went wrong on our side. Try again in a minute." }, 500);
});
app.notFound((c) => c.json({ error: "There's nothing at that address." }, 404));

app.use(async (c, next) => {
  await next();
  const h = c.res.headers;
  if (!h.has("cache-control")) h.set("cache-control", "no-store");
  h.set("x-content-type-options", "nosniff"); h.set("x-frame-options", "DENY"); h.set("referrer-policy", "same-origin"); h.set("strict-transport-security", "max-age=31536000");
});

/** The live site only speaks https, so a session can't be read off a shared network. */
app.use(async (c, next) => {
  const url = new URL(c.req.url);
  if (url.protocol === "http:" && !isLocal(c) && c.env.DEV_LOGIN !== "1") {
    if (!["GET", "HEAD"].includes(c.req.method)) throw forbidden("Use the https address.");
    url.protocol = "https:";
    return c.redirect(url.toString(), 308);
  }
  await next();
});

/** Stops oversized requests before they're read into memory. Only file parts may be big. */
const TOO_BIG = { onError: () => { throw tooBig("That's too much to send at once."); } };
const limitPart = bodyLimit({ maxSize: PART_SIZE, ...TOO_BIG }), limitBody = bodyLimit({ maxSize: 2 * 1024 * 1024, ...TOO_BIG });
app.use((c, next) => (/^\/api\/uploads\/[^/]+\/parts\/\d+$/.test(new URL(c.req.url).pathname) ? limitPart : limitBody)(c, next));

/** Signed by the backup workflow, not by a person, so it sits outside the session and CSRF checks. */
app.post("/ops/backup-report", async (c) => {
  const raw = await c.req.text(), want = [...(await hmac(c.env.OPS_KEY, raw))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const got = c.req.header("x-signature") ?? "";
  let diff = got.length ^ want.length;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ (got.charCodeAt(i) || 0);
  if (diff) throw forbidden("Bad signature.");
  const v = z.object({ at: z.number(), ok: z.boolean(), driveUsedPercent: z.number().optional(), driveUsedGb: z.number().optional(), dumpBytes: z.number().optional(), message: z.string().max(500).optional(), everyDays: z.number().int().min(1).max(60).optional() }).parse(JSON.parse(raw));
  if (Math.abs(Date.now() / 1000 - v.at) > 900) throw forbidden("That report is too old.");
  await recordBackup(c.env, v, Date.now());
  return c.json({ ok: true });
});

/** Linear and GitHub webhooks: signed by them, so like the backup report they sit outside the session and CSRF checks. */
app.route("/", hookRoutes);

/** CSRF: every change must come from our own page. Browsers won't let another site set this header or fake the origin. */
app.use(async (c, next) => {
  if (!["GET", "HEAD"].includes(c.req.method) && (c.req.header("origin") !== new URL(c.req.url).origin || c.req.header("x-ewb") !== "1")) throw forbidden("That request didn't come from the portal.");
  await next();
});

app.route("/", publicRoutes);

const ALLOWED_IN_ARCHIVE = /^\/api\/(auth|me|account|demo|notifications|semesters\/[^/]+\/activate)(\/|$)/;
app.use(async (c, next) => {
  const cookie = getCookie(c, SESSION), s = await readSession(c.env, cookie, Date.now());
  if (!s) throw unauthorized("Please sign in.");
  if (s.refreshed) setCookie(c, SESSION, cookie!, cookieOpts(c, (14 * DAY) / 1000));
  if (s.ctx.readOnly && !["GET", "HEAD"].includes(c.req.method) && !ALLOWED_IN_ARCHIVE.test(new URL(c.req.url).pathname)) throw conflict(`${s.ctx.semester.name} is archived, so it's read-only.`);
  c.set("ctx", s.ctx);
  await next();
});

/** A switched-off module is closed in the API too, not just hidden in the menu. */
const MODULES: [Flag, string[]][] = [
  ["attendance", ["meetings", "sessions", "checkin", "attendance", "excuses", "makeups"]],
  ["deliverables", ["deliverables", "submissions", "review", "present", "exports/week-manifest"]],
  ["onboarding", ["onboarding", "checklists", "checklist-items"]],
  ["development", ["development", "reflections", "notes", "tasks"]],
  ["canvas", ["canvas"]],
  ["tickets", ["tickets"]],
  ["semester_form", ["semester-form", "member-info"]],
];
for (const [flag, paths] of MODULES) for (const p of paths) app.use(`/${p}/*`, async (c, next) => { requireFlag(c.var.ctx, flag); await next(); });
/** Onboarding is closed to everyone but nEWBs, leads, E-Board, advisors and admins. */
for (const p of MODULES.find(([f]) => f === "onboarding")![1]) app.use(`/${p}/*`, async (c, next) => { requireOnboarding(c.var.ctx); await next(); });
for (const r of [sessionRoutes, adminRoutes, fileRoutes, attendanceRoutes, workRoutes, onboardingRoutes, developmentRoutes, gradeRoutes, canvasRoutes, progressRoutes, ticketRoutes, profileRoutes, handoverRoutes]) app.route("/", r);

export { app };
export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext) { ctx.waitUntil(tick(env, event.scheduledTime)); },
} satisfies ExportedHandler<Env>;
