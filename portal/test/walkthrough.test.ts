import { beforeAll, describe, expect, it } from "vitest";
import { manage, places } from "../web/src/lib/nav.ts";
import type { Me } from "../web/src/lib/types.ts";
import { chapters, roleOf, type Stop } from "../web/src/lib/walkthrough.ts";
import { build, call } from "./world.ts";

const WHO = ["ann", "newbie", "lead1", "exec1", "board", "advisor", "root"] as const;
/** What each page asks for first. A page someone is sent to must never answer "you can't see this". */
const FIRST: Record<Stop["to"], (me: Me) => string | null> = {
  "/": () => "/dashboard", "/checkin": () => null, "/attendance": () => "/attendance/me", "/work": () => "/deliverables", "/tasks": () => "/tasks", "/issues": () => "/tickets", "/canvas": () => "/canvas",
  "/onboarding/team": () => "/onboarding/projects", "/onboarding/subteam": (me) => `/checklists?subteamId=${me.user.subteamId ?? me.subteams[0]!.id}`, "/grades": () => "/grades/me", "/development": () => "/development/me",
  "/lead/progress": () => "/progress", "/lead/slides": () => "/progress", "/lead/attendance": () => "/meetings", "/lead/review": () => "/review", "/lead/members": () => "/development", "/lead/scores": () => "/grades", "/lead/surveys": () => "/surveys",
  "/lead/tasks": (me) => (me.user.isLead || me.user.isStaff ? `/tasks/team/subteam/${me.user.leadOf[0] ?? me.subteams[0]!.id}` : `/tasks/team/exec/${me.user.execAssign[0]}`),
  "/work?assign=1": (me) => `/deliverables/people/${me.user.leadOf[0] ?? me.subteams[0]!.id}`, "/work/plan": (me) => `/deliverables/plan/${me.user.readOf[0] ?? me.subteams[0]!.id}/2026-01-05`,
  "/admin/at-risk": () => "/attendance/at-risk", "/admin/roster": () => "/roster", "/admin/semester": () => "/me", "/admin/operations": () => "/operations", "/admin/audit": () => "/audit",
};
const meOf = async (who: string) => (await call(who, "GET", "/me")).body as Me, stops = (me: Me) => chapters(me).flatMap((c) => c.stops), words = (me: Me) => stops(me).flatMap((s) => s.steps).join("\n");

beforeAll(build);

describe("the walkthrough", () => {
  it.each(WHO)("gives %s every page in their menu, once, with something to do on it", async (who) => {
    const me = await meOf(who), all = stops(me), menu = [...places(me).flatMap((p) => p.tabs), ...manage(me).flatMap(([, l]) => l)].map(([to]) => to as string);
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
