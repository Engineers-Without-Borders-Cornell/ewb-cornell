import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { BLANK_FORM, BLANK_PROFILE, type FormAnswers, formProblems, gradYears, linkedInUrl, PARTS, type Profile, profileProblems, schoolYear } from "../shared/forms.ts";
import { parseCsv } from "../shared/csv.ts";
import * as t from "../worker/db/schema.ts";
import { build, call, db, login, ORIGIN, raw } from "./world.ts";

const ME: Profile = { cornellId: "5550199", phone: "+1 (607) 555-0199", otherContact: "", major: "Civil Engineering", gradYear: "2029", birthday: "" };
const DONE: FormAnswers = { ...BLANK_FORM, enrollment: "3400", enrolled: "yes", credits: 2, subteam: "Domestic", role: "Member", hometown: "Ithaca, NY", involvements: "NA", experience: "Example Co, Intern", interests: "Hiking", linkedin: "linkedin.com/in/example", headshot: true, goals: "secret goal", worked: "NA", different: "NA", resume: "soon", safety: true };
const setup = async (who: string) => (await call(who, "GET", "/me")).body.setup;

describe("what has to be filled in", () => {
  it("needs every account detail except other contact info and the birthday", () => {
    expect(profileProblems(ME)).toEqual({});
    expect(Object.keys(profileProblems(BLANK_PROFILE)).sort()).toEqual(["cornellId", "gradYear", "major", "phone"]);
    expect(profileProblems({ ...ME, cornellId: "123456" }).cornellId).toContain("7 digits"); expect(profileProblems({ ...ME, phone: "555-0199" }).phone).toContain("area code");
  });
  it("needs every form answer except ideas for socials", () => {
    expect(formProblems(DONE)).toEqual({});
    expect(Object.keys(formProblems(BLANK_FORM))).not.toContain("social");
    // Enrollment details are only for ENGRG 3400.
    expect(Object.keys(formProblems({ ...DONE, enrollment: "3400", enrolled: "", credits: null }))).toEqual(["enrolled", "credits"]);
    for (const enrollment of ["volunteer", "1400", "ineligible"] as const) expect(formProblems({ ...DONE, enrollment, enrolled: "", credits: null })).toEqual({});
    // Every answer is on one of the screens, or nobody could ever fix it.
    expect(PARTS.flatMap((p) => p.fields).sort()).toEqual(Object.keys(BLANK_FORM).sort());
  });
  it("takes a LinkedIn link or the box that says there isn't one yet, and nothing else", () => {
    expect(linkedInUrl("linkedin.com/in/example")).toBe("https://linkedin.com/in/example"); expect(linkedInUrl("http://www.linkedin.com/in/x")).toBe("https://www.linkedin.com/in/x");
    expect(formProblems({ ...DONE, linkedin: "https://www.linkedin.com/in/x" })).toEqual({}); expect(formProblems({ ...DONE, linkedin: "", linkedinSoon: true })).toEqual({});
    for (const bad of ["", "NA", "me", "https://evil.test/linkedin.com/in/x", "javascript:alert(1)//linkedin.com/x", "https://notlinkedin.com/in/x"]) expect(formProblems({ ...DONE, linkedin: bad }).linkedin, bad).toBeTruthy();
  });
  it("offers the right years", () => {
    expect(gradYears("2026-08-24")).toEqual(["2027", "2028", "2029", "2030"]); expect(gradYears("2027-01-25")).toEqual(["2027", "2028", "2029", "2030"]);
    expect(schoolYear("2026-08-24")).toBe("2026-27"); expect(schoolYear("2027-01-25")).toBe("2026-27");
  });
});

describe("the first sign-in", () => {
  beforeAll(build);
  it("asks members on the live roster, and nobody else", async () => {
    expect(await setup("ann")).toEqual({ account: false, form: false });
    expect(await setup("advisor")).toBeNull(); expect(await setup("root")).toBeNull();
    await call("root", "PUT", "/flags/semester_form", { enabled: false }); expect(await setup("ann")).toBeNull(); expect((await call("ann", "GET", "/semester-form")).status).toBe(404);
    await call("root", "PUT", "/flags/semester_form", { enabled: true });
  });
  it("won't save account details with something missing", async () => {
    expect((await call("ann", "PUT", "/account", { ...ME, major: " " })).status).toBe(400); expect((await call("ann", "PUT", "/account", { ...ME, birthday: "2999-01-01" })).status).toBe(400);
    expect(await setup("ann")).toEqual({ account: false, form: false });
    expect((await call("ann", "PUT", "/account", ME)).status).toBe(200);
    expect((await call("ann", "GET", "/account")).body).toMatchObject({ netid: "ann", email: "ann@cornell.edu", profile: ME }); expect(await setup("ann")).toEqual({ account: true, form: false });
  });
  it("says what changed in the audit log, never the details", async () => {
    await call("ann", "PUT", "/account", { ...ME, phone: "607-555-0142" });
    const rows = await db.select().from(t.auditLog).where(eq(t.auditLog.action, "account.update")), all = JSON.stringify(rows);
    expect(rows.at(-1)!.after).toEqual({ changed: ["phone"] }); expect(all).not.toContain("5550199"); expect(all).not.toContain("555-0142"); expect(all).not.toContain("Civil");
  });
  it("saves a half-finished form, and sends it only when it's complete", async () => {
    const blank = (await call("lead1", "GET", "/semester-form")).body.answers; expect([blank.subteam, blank.role]).toEqual(["Domestic", "Subteam Lead"]);
    expect((await call("ann", "PUT", "/semester-form", { answers: { ...DONE, goals: "", safety: false }, submit: true })).status).toBe(400);
    expect((await call("ann", "PUT", "/semester-form", { answers: { ...DONE, safety: false }, submit: false })).status).toBe(200);
    expect((await call("ann", "GET", "/semester-form")).body).toMatchObject({ submittedAt: null, answers: { hometown: "Ithaca, NY", safety: false } }); expect((await setup("ann")).form).toBe(false);
    // E-Board can't read a draft.
    expect((await call("board", "GET", "/member-info/ann")).body.answers).toBeNull(); expect((await call("board", "GET", "/member-info/export")).body).not.toContain("secret goal");
    expect((await call("ann", "PUT", "/semester-form", { answers: DONE, submit: true })).status).toBe(200); expect(await setup("ann")).toEqual({ account: true, form: true });
    expect((await call("ann", "PUT", "/semester-form", { answers: BLANK_FORM, submit: false })).status).toBe(409);
    expect((await call("ann", "PUT", "/semester-form", { answers: { ...DONE, enrollment: "volunteer" }, submit: true })).status).toBe(200);
    expect((await call("ann", "GET", "/semester-form")).body.answers).toMatchObject({ enrollment: "volunteer", credits: null, enrolled: "" });
  });
  it("shows E-Board the answers, and leaves the roster alone", async () => {
    const row = (await call("board", "GET", "/member-info")).body.people.find((r: { id: string }) => r.id === "ann"); expect(row).toMatchObject({ account: true, enrollment: "volunteer", course: "3400" }); expect(JSON.stringify(row)).not.toContain("5550199");
    expect((await call("board", "GET", "/member-info/ann")).body).toMatchObject({ profile: { cornellId: "5550199" }, answers: { goals: "secret goal", linkedin: "https://linkedin.com/in/example" } });
    for (const who of ["bob", "lead1", "exec1", "advisor"]) expect((await call(who, "GET", "/member-info/ann")).status, who).toBe(403);
    expect((await call("board", "GET", "/member-info")).body.people.map((r: { id: string }) => r.id)).not.toContain("advisor");
  });
  it("downloads everyone, in a file Excel reads properly", async () => {
    await db.update(t.people).set({ name: "Zoë Núñez" }).where(eq(t.people.id, "p_ann")); await call("ann", "PUT", "/account", ME);
    const r = await raw("GET", "/member-info/export", { headers: { cookie: await login("board"), origin: ORIGIN, "x-ewb": "1" } }), bytes = new Uint8Array(await r.arrayBuffer()), rows = parseCsv(new TextDecoder().decode(bytes));
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); expect(r.headers.get("content-disposition")).toMatch(/member-info-.*\.csv/);
    const at = (h: string, n: string) => rows.find((x) => x[1] === n)?.[rows[0]!.indexOf(h)];
    expect([at("Name", "ann"), at("Cornell ID", "ann"), at("Phone", "ann"), at("Major", "ann"), at("Goals", "ann")]).toEqual(["Zoë Núñez", "5550199", "(607) 555-0199", "Civil Engineering", "secret goal"]);
    // People who haven't started are listed too, with the rest left empty.
    expect(at("Cornell ID", "bob")).toBe(""); expect(at("NetID", "advisor")).toBeUndefined();
  });
  it("reminds only the people who aren't finished, once a day", async () => {
    const got = async (who: string) => (await call(who, "GET", "/notifications")).body.items.filter((n: { kind: string }) => n.kind === "form").length;
    await call("board", "POST", "/member-info/remind"); await call("board", "POST", "/member-info/remind");
    expect(await got("ann")).toBe(0); expect(await got("bob")).toBe(1); expect(await got("advisor")).toBe(0);
  });
  it("keeps the semester's other settings when the links change", async () => {
    const before = (await call("board", "GET", "/me")).body.semester.settings, links = { pastHeadshots: [{ label: "Spring", url: "https://example.com/a?b=1&c='2'" }], headshots: "https://example.com/h", resumes: "", safety: "" };
    expect((await call("board", "PUT", "/member-info/links", { ...links, headshots: "javascript:alert(1)" })).status).toBe(400);
    expect((await call("board", "PUT", "/member-info/links", links)).status).toBe(200);
    expect((await call("ann", "GET", "/me")).body.semester.settings).toEqual({ ...before, formLinks: links });
  });
});

describe("next semester", () => {
  it("carries over the account, and starts the form with what rarely changes", async () => {
    await db.insert(t.members).values({ id: "bob_old", semesterId: "old", personId: "p_bob", joinedOn: "2019-01-01" });
    await db.insert(t.semesterForms).values({ memberId: "bob_old", answers: { ...DONE, hometown: "Austin, TX" }, submittedAt: 1, updatedAt: 1 });
    const f = (await call("bob", "GET", "/semester-form")).body; expect(f).toMatchObject({ carried: true, submittedAt: null, answers: { hometown: "Austin, TX", enrollment: "", goals: "", headshot: false, safety: false } });
    // Looking back at an archived semester, only the account can change.
    await call("ann", "POST", "/me/semester", { id: "old" });
    expect(await setup("ann")).toBeNull(); expect((await call("ann", "PUT", "/semester-form", { answers: DONE, submit: true })).status).toBe(409); expect((await call("ann", "PUT", "/account", ME)).status).toBe(200);
    await call("ann", "POST", "/me/semester", { id: "sem" });
  });
  it("closes every other kind of change in an archived semester", async () => {
    await call("root", "POST", "/me/semester", { id: "old" });
    expect((await call("root", "PATCH", "/members/ann_old", { credits: 1 })).status).toBe(409); expect((await call("root", "POST", "/meetings", {})).status).toBe(409);
    await call("root", "POST", "/me/semester", { id: "sem" });
  });
  it("lets an admin remove someone added by mistake, details and all", async () => {
    await db.insert(t.people).values({ id: "p_oops", netid: "oops", loginEmail: "oops@cornell.edu", name: "Oops" }); await db.insert(t.members).values({ id: "oops", semesterId: "sem", personId: "p_oops", joinedOn: "2020-01-01" });
    expect((await call("oops", "PUT", "/account", ME)).status).toBe(200); expect((await call("root", "DELETE", "/members/oops")).status).toBe(200);
    expect(await db.select().from(t.profiles).where(eq(t.profiles.personId, "p_oops"))).toEqual([]);
  });
});

describe("giving work to an exec team", () => {
  it("lets the team's lead assign several tasks at once, all or nothing", async () => {
    const mine = async (who: string) => (await call(who, "GET", "/tasks")).body as { title: string; kind: string }[];
    expect((await call("exec1", "GET", "/me")).body.user.execAssign).toEqual(["x1"]);
    expect((await call("exec1", "POST", "/tasks/team/exec/x1/many", { items: [{ memberIds: ["ann", "cat"], title: "Draft the newsletter", details: "", dueAt: null }, { memberIds: ["bob"], title: "Not on the team", details: "", dueAt: null }] })).status).toBe(400); expect(await mine("ann")).toEqual([]);
    expect((await call("exec1", "POST", "/tasks/team/exec/x1/many", { items: [{ memberIds: ["ann", "cat"], title: "Draft the newsletter", details: "", dueAt: null }, { memberIds: ["ann"], title: "Email sponsors", details: "", dueAt: null }] })).status).toBe(200);
    expect((await mine("ann")).map((x) => x.title).sort()).toEqual(["Draft the newsletter", "Email sponsors"]); expect(await mine("cat")).toMatchObject([{ title: "Draft the newsletter", kind: "exec" }]); expect(await mine("bob")).toEqual([]);
    expect((await call("exec1", "POST", "/tasks/team/exec/x2/many", { items: [{ memberIds: ["bob"], title: "x", details: "", dueAt: null }] })).status).toBe(403);
  });
});
