import { beforeAll, describe, expect, it } from "vitest";
import { manage, places, yours } from "../web/src/lib/nav.ts";
import type { Me } from "../web/src/lib/types.ts";
import { tours } from "../web/src/lib/cards.ts";
import { chapters, guideFor, pageOf, roleOf, type Stop } from "../web/src/lib/walkthrough.ts";
import { build, call } from "./world.ts";

const WHO = ["ann", "newbie", "lead1", "exec1", "board", "advisor", "root"] as const;
/** What each page asks for first. A page someone is sent to must never answer "you can't see this". */
const FIRST: Record<Stop["to"], (me: Me) => string | null> = {
  "/": () => "/dashboard", "/checkin": () => null, "/attendance": () => "/attendance/me", "/work": () => "/deliverables", "/tasks": () => "/tasks", "/issues": () => "/tickets", "/canvas": () => "/canvas",
  "/onboarding/team": () => "/onboarding/projects", "/onboarding/subteam": (me) => `/checklists?subteamId=${me.user.subteamId ?? me.subteams[0]!.id}`, "/grades": () => "/grades/me", "/development": () => "/development/me",
  "/lead/progress": () => "/progress", "/lead/slides": () => "/progress", "/lead/gbody": () => "/gbody", "/lead/present": () => "/meetings", "/lead/attendance": () => "/meetings", "/lead/review": () => "/review", "/lead/members": () => "/development", "/lead/scores": () => "/grades", "/lead/surveys": () => "/surveys",
  "/lead/tasks": (me) => (me.user.isLead || me.user.isStaff ? `/tasks/team/subteam/${me.user.leadOf[0] ?? me.subteams[0]!.id}` : `/tasks/team/exec/${me.user.execAssign[0]}`),
  "/work?assign=1": (me) => (me.user.isLead || me.user.isStaff ? `/deliverables/people/${me.user.leadOf[0] ?? me.subteams[0]!.id}` : `/tasks/team/exec/${me.user.execAssign[0]}`), "/account": () => "/account", "/calendar": () => "/account/calendar", "/semester-form": () => "/semester-form", "/lead/info": () => "/member-info", "/lead/handover": () => "/handover", "/work/plan": (me) => `/deliverables/plan/${me.user.readOf[0] ?? me.subteams[0]!.id}/2026-01-05`,
  "/admin/at-risk": () => "/attendance/at-risk", "/admin/roster": () => "/roster", "/admin/semester": () => "/me", "/admin/operations": () => "/operations", "/admin/audit": () => "/audit",
};
const meOf = async (who: string) => (await call(who, "GET", "/me")).body as Me, stops = (me: Me) => chapters(me).flatMap((c) => c.stops), words = (me: Me) => stops(me).flatMap((s) => s.steps).join("\n");

// The app's own source, to check that a button the help names is really there. Vite fills this in.
// @ts-expect-error import.meta.glob comes from Vite, and these types are the Worker's.
const SOURCE = import.meta.glob(["../web/src/**/*.tsx", "../web/src/lib/{nav,tour}.ts", "../shared/**/*.ts", "../worker/lib/qr.ts"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const app = Object.entries(SOURCE).filter(([f]) => !/(pages\/walkthrough|lib\/coach)\.tsx$/.test(f)).map(([, t]) => t).join("\n").replace(/&rsquo;|&#39;|’/g, "'"), routes = [...SOURCE["../web/src/App.tsx"]!.matchAll(/\["(\/[^"]*)", page\(/g)].map((m) => m[1]!);
const bold = (t: string) => t.split("**").filter((_, i) => i % 2);

beforeAll(build);

describe("the walkthrough", () => {
  it.each(WHO)("gives %s every page in their menu, once, with something to do on it", async (who) => {
    const me = await meOf(who), all = stops(me), menu = [...[...places(me), yours(me)].flatMap((p) => p.tabs), ...manage(me).flatMap(([, l]) => l)].map(([to]) => to as string);
    expect(all.map((s) => s.to as string).filter((x) => x !== "/checkin")).toEqual(menu);
    expect(new Set(all.map((s) => s.to)).size).toBe(all.length);
    for (const s of all) { expect(s.steps.length, s.to).toBeGreaterThan(0); expect([s.why, ...s.steps].join(" ")).not.toMatch(/undefined|NaN|\*\*\*|—/); }
  });
  it.each(WHO)("never sends %s somewhere they can't open", async (who) => {
    const me = await meOf(who);
    for (const s of stops(me)) { const path = FIRST[s.to](me); if (path) expect((await call(who, "GET", path)).status, `${s.to} asks for ${path}`).toBe(200); }
  });
  it("changes with the role", async () => {
    const [ann, newbie, lead, board, advisor, root] = await Promise.all(["ann", "newbie", "lead1", "board", "advisor", "root"].map(meOf)) as [Me, Me, Me, Me, Me, Me];
    const has = (me: Me, to: string) => stops(me).some((s) => s.to === to);
    expect(stops(ann).filter((s) => /^\/(lead|admin|onboarding)/.test(s.to))).toEqual([]);
    expect(has(newbie, "/onboarding/team")).toBe(true);
    expect(words(newbie)).toContain("Write this week's update");
    expect(has(lead, "/lead/progress") && !has(lead, "/admin/roster")).toBe(true);
    expect(words(lead)).not.toContain("Make-up forms**");
    expect(words(board)).toContain("Make-up forms**");
    expect(words(advisor)).not.toContain("Carry over");
    expect(has(root, "/admin/roster")).toBe(true);
    expect(roleOf(ann)).toBe("a member on Domestic and the Talent exec team");
    expect(roleOf(lead)).toBe("a subteam lead on Domestic and the Talent exec team");
  });
  it("leaves out what's switched off, and uses this semester's rules", async () => {
    const me = await meOf("ann"), off = { ...me, flags: { ...me.flags, attendance: false, canvas: false } };
    expect(stops(off).map((s) => s.to)).not.toContain("/checkin");
    expect(stops(off).map((s) => s.to)).not.toContain("/canvas");
    const strict = structuredClone(me); strict.semester.settings.attendance.limits.gbody = 1;
    expect(words(strict)).toContain("1 G-Body,");
  });
});

describe("the walkthrough cards", () => {
  it.each(WHO)("only take %s to their own pages, a little at a time", async (who) => {
    const me = await meOf(who), open = new Set([...stops(me).map((s) => pageOf(s.to)), "/manage"]), sets = tours(me);
    expect(sets.length).toBe(1 + manage(me).length);
    for (const t of sets) for (const c of t.cards) {
      expect(open, `${c.title}: ${c.page}`).toContain(c.page); if (c.go) expect(open).toContain(c.go);
      expect(c.title).not.toBe("");
      const text = c.quiz ? c.quiz.ask : c.text; expect(text, c.page).not.toBe(""); expect(text).not.toMatch(/undefined|NaN|\*\*\*|—/);
      expect(text.split(/\s+/).length, `Too long for a phone: ${text}`).toBeLessThanOrEqual(26);
      if (c.quiz) expect(c.quiz.options.filter((o) => o.right).length).toBe(1);
    }
  });
  it("practise with a code that can never be real", () => {
    const code = /PRACTICE_CODE = "(\w+)"/.exec(SOURCE["../web/src/lib/tour.ts"]!)![1]!, letters = /"(23456789[A-Z]+)"/.exec(SOURCE["../worker/lib/qr.ts"]!)![1]!;
    expect([...code].some((x) => !letters.includes(x))).toBe(true);
  });
});

describe("help", () => {
  it.each(WHO)("explains every page to %s", async (who) => {
    const me = await meOf(who); expect(routes.length).toBeGreaterThan(30);
    for (const r of [...routes, "/checkin"]) {
      const g = guideFor(me, r.replace(/:\w+/g, "x1")), all = [g.why, ...g.steps, ...(g.also?.steps ?? []), ...g.questions.flatMap((q) => [q.q, q.a])].join(" ");
      expect(g.why, `${r} has no help. Add it to DETAIL in walkthrough.ts.`).not.toContain("isn't in the guide"); expect(g.title, r).not.toBe("Help");
      expect(g.steps.length, r).toBeGreaterThan(0); expect(all, r).not.toMatch(/undefined|NaN|\*\*\*|—/);
    }
  });
  it("only names things that are in the app", async () => {
    const missing = new Set<string>();
    for (const who of WHO) {
      const me = await meOf(who), g = [...routes, "/checkin"].map((r) => guideFor(me, r.replace(/:\w+/g, "x1"))), cards = tours(me).flatMap((t) => t.cards);
      for (const n of [...g.flatMap((x) => [...x.steps, ...(x.also?.steps ?? []), ...x.questions.map((q) => q.a)].flatMap(bold)), ...cards.flatMap((c) => bold(c.text))]) if (!app.includes(n)) missing.add(n);
      for (const f of cards.flatMap((c) => c.find?.split("|") ?? [])) if (f.startsWith("#") ? !app.includes(`data-guide="${f.slice(1)}"`) : !app.includes(f)) missing.add(f);
    }
    expect([...missing]).toEqual([]);
  });
});
