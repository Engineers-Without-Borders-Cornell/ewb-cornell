import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { parseCsv } from "../shared/csv.ts";
import { BLANK_FORM, type FormAnswers, formProblems } from "../shared/forms.ts";
import { sameTeam, siteStatus, type SiteProfile } from "../shared/website.ts";
import * as t from "../worker/db/schema.ts";
import { cardFor, readCards } from "../worker/lib/website.ts";
import { build, call, db } from "./world.ts";

const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll("'", "&#39;");
const card = (d: object) => `<div class="member-card" data-member="${esc(JSON.stringify(d))}"><div class="member-name">x</div></div>`;
const ANN = { name: "Ann O'Test", role: "Member", major: "Civil & Environmental Engineering", year: "Class of 2028", subteam: "Domestic", email: "ann@cornell.edu", hometown: "Ithaca, NY", involvements: "Band \"first chair\"", interests: "Hiking", photo: "../assets/img/members/ann.webp" };
const LEAD = { name: "lead1", role: "Domestic Lead", major: "Math", year: "Class of 2027", subteam: "Domestic", email: "lead1@cornell.edu", hometown: "Rome", involvements: "Choir", interests: "Chess", experience: "Lab assistant", linkedin: "https://www.linkedin.com/in/lead-one/", photo: "../assets/img/members/l.webp" };
/** Puts a page on the pretend website, or takes it down. */
const site = (...people: object[]) => vi.stubGlobal("fetch", async (u: string) => (String(u) === "https://ewbcornell.org/members/" ? new Response(`<html>${people.map(card).join("")}</html>`) : new Response("", { status: 404 })));
const down = () => vi.stubGlobal("fetch", async () => new Response("", { status: 503 }));
const ACCOUNT = { cornellId: "5550199", phone: "607-555-0199", otherContact: "", major: ANN.major, gradYear: "2028", birthday: "" };
const REST = { enrollment: "volunteer", goals: "g", worked: "w", different: "d", resume: "yes", safety: true } as const;
const row = async (id: string) => (await call("board", "GET", "/member-info")).body.people.find((r: { id: string }) => r.id === id);
const send = (who: string, a: Partial<FormAnswers>) => call(who, "PUT", "/semester-form", { answers: { ...BLANK_FORM, ...REST, ...a }, submit: true });

describe("reading the Members page", () => {
  it("gets each profile out of the cards, with special characters intact", () => {
    const [a, l] = readCards([ANN, LEAD].map(card).join("\n"));
    expect(a).toEqual({ netid: "ann", name: "Ann O'Test", subteam: "Domestic", role: "Member", major: "Civil & Environmental Engineering", gradYear: "2028", hometown: "Ithaca, NY", involvements: 'Band "first chair"', experience: "", interests: "Hiking", linkedin: "", photo: "https://ewbcornell.org/assets/img/members/ann.webp" });
    expect(l!.linkedin).toBe("https://www.linkedin.com/in/lead-one/");
  });
  it("joins an officer's two cards, and skips anything broken or pointing elsewhere", () => {
    const l = readCards(card({ ...LEAD, role: "Talent Officer" }) + card({ ...LEAD, role: "Talent Officer · Engineer", hometown: "" }) + '<div data-member="{oops"></div>' + card({ ...ANN, photo: "https://evil.test/a.png", linkedin: "javascript:alert(1)" }));
    expect(l).toHaveLength(2); expect(l[0]).toMatchObject({ role: "Talent Officer · Engineer", hometown: "Rome" }); expect(l[1]).toMatchObject({ photo: "", linkedin: "" });
  });
  it("matches by NetID, and by name only when the card has no email", () => {
    const cards = readCards(card(ANN) + card({ ...LEAD, name: "Zoë Núñez", email: "" }));
    expect(cardFor(cards, { netid: "ANN", name: "Someone" })?.name).toBe("Ann O'Test"); expect(cardFor(cards, { netid: "zz9", name: "Zoe Nunez" })?.name).toBe("Zoë Núñez"); expect(cardFor(cards, { netid: "zz9", name: "Ann O'Test" })).toBeNull();
  });
  it("knows a subteam by either of its names", () => {
    expect(sameTeam("Software", "Software Development")).toBe(true); expect(sameTeam("Digital Agriculture/Internet of Things", "Digital Agriculture")).toBe(true); expect(sameTeam("Domestic", "Business")).toBe(false); expect(sameTeam("", "Business")).toBe(false);
  });
});

describe("what still has to go on the website", () => {
  const live: SiteProfile = { subteam: "Domestic", role: "Member", major: "Math", gradYear: "2028", hometown: "Rome", involvements: "Choir", experience: "", interests: "Chess", linkedin: "https://www.linkedin.com/in/a/", photo: "" };
  const a: FormAnswers = { ...BLANK_FORM, ...live, experience: "NA", linkedin: "https://linkedin.com/in/A", keepPhoto: true }, p = { ...ACCOUNT, major: "Math" };
  it("ignores spacing, NA and how a link is written", () => { expect(siteStatus({ ...a, interests: " Chess\n" }, p, live, live)).toEqual({ kind: null, changes: [] }); });
  it("finds a change, something added and something to take off", () => {
    const s = siteStatus({ ...a, hometown: "Paris", experience: "Intern", involvements: "NA", headshot: true }, { ...p, major: "Physics" }, live, live);
    expect(s.kind).toBe("updated"); expect(s.changes.map((c) => [c.key, c.was, c.now])).toEqual([["major", "Math", "Physics"], ["hometown", "Rome", "Paris"], ["involvements", "Choir", ""], ["experience", "", "Intern"], ["photo", "", "new"]]);
  });
  it("lets E-Board reword the website without flagging it again", () => { expect(siteStatus(a, p, { ...live, hometown: "Rome, Italy" }, live).kind).toBeNull(); });
  it("clears by itself once the website shows the change", () => { const b = { ...a, hometown: "Paris" }; expect(siteStatus(b, p, live, live).kind).toBe("updated"); expect(siteStatus(b, p, { ...live, hometown: "Paris" }, live).kind).toBeNull(); });
  it("calls someone new only when they really aren't on it", () => { expect(siteStatus(a, p, null, null).kind).toBe("new"); expect(siteStatus(a, p, undefined, live).kind).toBeNull(); expect(siteStatus(a, p, null, live).kind).toBeNull(); });
});

describe("the form, from start to finish", () => {
  beforeAll(build);
  it("starts the account and the form from the website, and asks them to look it over", async () => {
    site(ANN, LEAD);
    expect((await call("ann", "GET", "/account")).body).toMatchObject({ fromSite: true, profile: { major: ANN.major, gradYear: "2028", phone: "" } }); expect((await call("bob", "GET", "/account")).body).toMatchObject({ fromSite: false, profile: { major: "" } });
    await call("ann", "PUT", "/account", ACCOUNT);
    const f = (await call("ann", "GET", "/semester-form")).body; expect(f).toMatchObject({ site: { hometown: "Ithaca, NY", experience: "" }, answers: { subteam: "Domestic", hometown: "Ithaca, NY", involvements: 'Band "first chair"', website: "", experience: "" } });
    // They have to say yes or no, and only the gaps are left to fill in.
    expect(Object.keys(formProblems({ ...f.answers, ...REST }, true)).sort()).toEqual(["experience", "headshot", "linkedin", "website"]); expect(Object.keys(formProblems({ ...f.answers, ...REST, website: "same", keepPhoto: true }, true)).sort()).toEqual(["experience", "linkedin"]);
    expect((await call("bob", "GET", "/semester-form")).body).toMatchObject({ site: null, answers: { hometown: "", subteam: "Domestic" } });
  });
  it("keeps a draft's own words, but refreshes one that said it's all right", async () => {
    const f = (await call("ann", "GET", "/semester-form")).body.answers;
    await call("ann", "PUT", "/semester-form", { answers: { ...f, website: "edit", hometown: "Paris" }, submit: false }); expect((await call("ann", "GET", "/semester-form")).body.answers.hometown).toBe("Paris");
    await call("ann", "PUT", "/semester-form", { answers: { ...f, website: "same", keepPhoto: true }, submit: false }); site({ ...ANN, hometown: "Ithaca, New York" }, LEAD); expect((await call("ann", "GET", "/semester-form")).body.answers).toMatchObject({ hometown: "Ithaca, New York", keepPhoto: true });
    site(ANN, LEAD);
  });
  it("flags what was filled in, and nobody who only confirmed", async () => {
    const lead = (await call("lead1", "GET", "/semester-form")).body.answers; await call("lead1", "PUT", "/account", { ...ACCOUNT, major: "Math", gradYear: "2027" });
    expect((await send("lead1", { ...lead, ...REST, website: "same", keepPhoto: true })).status).toBe(200); expect(await row("lead1")).toMatchObject({ website: null, changed: [] });
    expect((await call("board", "GET", "/notifications")).body.items.filter((n: { link: string }) => n.link?.includes("show=website"))).toHaveLength(0);
    const ann = (await call("ann", "GET", "/semester-form")).body.answers;
    expect((await send("ann", { ...ann, ...REST, website: "same", keepPhoto: true, experience: "Summer intern", linkedinSoon: true })).status).toBe(200); expect(await row("ann")).toMatchObject({ website: "updated", changed: ["experience"] });
    await call("bob", "PUT", "/account", ACCOUNT); expect((await send("bob", { subteam: "Domestic", role: "Member", hometown: "Oslo", involvements: "NA", experience: "NA", interests: "Skiing", linkedin: "linkedin.com/in/bob", headshot: true })).status).toBe(200); expect(await row("bob")).toMatchObject({ website: "new" });
    // E-Board hears once a day, and leads don't.
    for (const [who, count] of [["board", 1], ["board2", 1], ["lead1", 0], ["ann", 0]] as const) expect((await call(who, "GET", "/notifications")).body.items.filter((n: { link: string }) => n.link?.includes("show=website")), who).toHaveLength(count);
  });
  it("downloads only new and changed people", async () => {
    const r = await call("board", "GET", "/member-info/website/export"), [head, ...rows] = parseCsv(r.body), at = (n: string, h: string) => rows.find((x) => x[1] === n)?.[head!.indexOf(h)];
    expect(r.res.headers.get("content-disposition")).toContain("website-updates-"); expect(rows.map((x) => x[1]).sort()).toEqual(["ann", "bob"]);
    expect([at("ann", "Status"), at("ann", "What changed"), at("ann", "Professional experience"), at("ann", "Hometown"), at("ann", "LinkedIn"), at("ann", "Headshot")]).toEqual(["Updated", "Professional experience", "Summer intern", "Ithaca, NY", "Making one", "Keep the one on the website"]);
    expect([at("bob", "Status"), at("bob", "Other campus involvements"), at("bob", "LinkedIn"), at("bob", "Headshot")]).toEqual(["New", "", "https://linkedin.com/in/bob", "New one uploaded"]);
    // It's for the website, so nothing private is in it.
    for (const secret of ["5550199", "555-0199"]) expect(r.body).not.toContain(secret);
    const all = parseCsv((await call("board", "GET", "/member-info/export")).body); expect(all.find((x) => x[1] === "lead1")![all[0]!.indexOf("Website")]).toBe("Up to date");
  });
  it("shows before and after, and clears when E-Board marks it done", async () => {
    const one = (await call("board", "GET", "/member-info/ann")).body; expect(one.website.changes).toEqual([{ key: "experience", was: "", now: "Summer intern" }]);
    const ann = await row("ann"), bob = await row("bob");
    // An answer that changed after the list was opened isn't marked done.
    expect((await call("board", "POST", "/member-info/website/done", { people: [{ id: "ann", at: ann.at - 1 }, { id: "bob", at: bob.at }] })).body).toEqual({ people: 1 });
    expect((await row("ann")).website).toBe("updated"); expect((await row("bob")).website).toBeNull();
    const [kept] = await db.select().from(t.semesterForms).where(eq(t.semesterForms.memberId, "bob")); expect(kept!.answers).toMatchObject({ headshot: false, keepPhoto: true, hometown: "Oslo" }); expect(kept!.posted).toMatchObject({ hometown: "Oslo", subteam: "Domestic" });
    expect((await call("board", "POST", "/member-info/website/done", { people: [{ id: "ann", at: ann.at }] })).body).toEqual({ people: 1 }); expect((await row("ann")).website).toBeNull();
  });
  it("flags it again if they change something later, on the form or in their account", async () => {
    const f = (await call("bob", "GET", "/semester-form")).body.answers; await send("bob", { ...f, hometown: "Bergen" }); expect(await row("bob")).toMatchObject({ website: "updated", changed: ["hometown"] });
    await call("ann", "PUT", "/account", { ...ACCOUNT, major: "Physics" }); expect(await row("ann")).toMatchObject({ website: "updated", changed: ["major"] });
  });
  it("still works when the website is down, and says so", async () => {
    down(); expect((await call("cat", "GET", "/semester-form")).body).toMatchObject({ site: null, answers: { subteam: "Business" } });
    const list = (await call("board", "GET", "/member-info")).body; expect(list.siteDown).toBe(true); expect(list.people.find((r: { id: string }) => r.id === "lead1").website).toBeNull();
    vi.unstubAllGlobals();
  });
});
