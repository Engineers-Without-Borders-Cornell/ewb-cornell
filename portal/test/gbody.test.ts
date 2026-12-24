import { strFromU8, unzipSync } from "fflate";
import { beforeAll, describe, expect, it } from "vitest";
import { composeDeck, type Extra, flow, freshen, linesOf, type Pic, type Plan, runsOf, writeDeck } from "../web/src/lib/deck.ts";
import { height } from "../web/src/lib/fit.ts";
import { build, call } from "./world.ts";

const m = (t: string, size: number) => t.length * size * 0.56;
const pic = (alt: string, w = 400, h = 300): Pic => ({ bytes: new Uint8Array([1, 2, 3]), type: "png", w, h, src: "blob:x", alt });
const extra = (v: Partial<Extra>): Extra => ({ id: "e", kind: "text", where: "before", title: "T", text: "", link: "", minutes: 0, pics: [], ...v });
const plan = (v: Partial<Plan> = {}): Plan => ({
  style: "red", date: "November 16, 2026", welcome: "Say hi", cover: null, question: { on: true, text: "Best place to eat?", more: "", pic: null }, playlist: { url: "" }, attendance: { on: true, pic: null, link: "https://portal.test/lead/attendance/g1" },
  announcements: { on: true, again: true, pic: null, groups: [{ id: "a", title: "Assignments", text: "Check-in due <soon> & sign up https://docs.google.com/forms/d/1?x=1&y=2" }, { id: "b", title: "Empty", text: " \n" }] },
  subteams: { on: true, minutes: 5, items: [{ id: "s1", name: "Domestic", on: true, text: "One\nTwo", pic: null }, { id: "s2", name: "Business", on: true, text: "", pic: null }, { id: "s3", name: "Hidden", on: false, text: "No", pic: null }] },
  exec: { on: true, minutes: 0, items: [{ id: "x1", name: "Talent", on: true, text: "", pic: null }] }, extras: [], ...v,
});
const titles = (p: Plan) => composeDeck(p, m).map((s) => s.title), wordsOn = (p: Plan) => composeDeck(p, m).flatMap((s) => s.boxes.flatMap((b) => b.paras?.flatMap((x) => x.runs.map((r) => r.t)) ?? [])).join("|");

beforeAll(build);

describe("the G-Body deck", () => {
  it("follows the order of past decks", () => {
    expect(titles(plan({ extras: [extra({ title: "Recap", where: "before" }), extra({ title: "Leaderboard", where: "after" })] })))
      .toEqual(["General Body Meeting", "Question of the day", "Attendance", "Announcements", "Recap", "Subteam Updates", "Domestic", "Exec Team Updates", "Leaderboard", "Announcements"]);
  });
  it("leaves room for the live code, unless they brought their own", () => {
    const of = (p: Plan) => composeDeck(p, m).filter((s) => s.title === "Attendance");
    expect(of(plan())).toMatchObject([{ live: true }]); expect(of(plan())[0]!.boxes[0]).toMatchObject({ ph: "title" }); expect(of(plan())[0]!.boxes.some((b) => b.url === "https://portal.test/lead/attendance/g1")).toBe(true);
    expect(of(plan({ attendance: { on: true, pic: pic("own"), link: "" } }))[0]!.live).toBe(false);
    expect(composeDeck(plan(), m).filter((s) => s.live)).toHaveLength(1);
  });
  it("leaves out what's off or empty", () => {
    const p = plan({ question: { on: true, text: " ", more: "", pic: null }, attendance: { on: false, pic: null, link: "" } });
    expect(titles(p)).not.toContain("Question of the day"); expect(titles(p)).not.toContain("Attendance");
    expect(wordsOn(p)).not.toContain("Hidden"); expect(wordsOn(p)).not.toContain("Empty"); expect(wordsOn(p)).toContain("Business");
  });
  it("carries long text on to another slide and never drops any", () => {
    const text = Array.from({ length: 60 }, (_, i) => `Point number ${i} about the garden and what comes next for it`).join("\n"), p = plan({ extras: [extra({ title: "Long", text })] }), deck = composeDeck(p, m).filter((s) => s.title === "Long");
    expect(deck.length).toBeGreaterThan(1);
    for (let i = 0; i < 60; i++) expect(wordsOn(p)).toContain(`Point number ${i} `);
    expect(flow([{ runs: [{ t: "short" }] }], 500, 400, 30, 12, m)).toMatchObject({ size: 30, pages: [[{}]] });
  });
  it("keeps everything on the slide", () => {
    for (const n of [1, 2, 3, 4, 5, 6]) for (const kind of ["photos", "form", "places", "names", "text"] as const) {
      const p = plan({ cover: pic("us"), playlist: { url: "https://a.co", qr: pic("qr", 300, 300) }, extras: [extra({ kind, link: "https://a.co/f", qr: pic("qr", 300, 300), minutes: 5, text: Array.from({ length: n * 6 }, (_, i) => `${i}th: Name ${i}`).join("\n"), pics: Array.from({ length: n }, (_, i) => pic(`p${i}`, 300 + i * 200, 500)) })] });
      for (const s of composeDeck(p, m)) for (const b of s.boxes) { expect(b.x, `${s.title}: ${b.name}`).toBeGreaterThanOrEqual(0); expect(b.y).toBeGreaterThanOrEqual(0); expect(b.x + b.w).toBeLessThanOrEqual(1080.01); expect(b.y + b.h).toBeLessThanOrEqual(607.51); }
    }
    // Text that doesn't flow on to another slide has to fit where it is.
    const cover = composeDeck(plan({ extras: Array.from({ length: 9 }, (_, i) => extra({ title: `A fairly long title number ${i}` })) }), m)[0]!;
    for (const b of cover.boxes) if (b.paras) expect(height(b.paras.filter((x) => !x.tight), b.size!, b.w, m) + (b.paras.some((x) => x.tight) ? b.size! * 1.2 : 0), b.name).toBeLessThanOrEqual(b.h);
  });
  it("adds what subteams send later to a saved draft, and keeps what someone wrote", () => {
    const it0 = (id: string, text: string, auto?: string) => ({ id, name: id, on: true, text, auto, pic: null }), now = ["same", "edited", "cleared", "empty", "new"].map((id) => ({ id, name: id, text: "Newer" }));
    expect(freshen([it0("same", "Old", "Old"), it0("edited", "Mine", "Old"), it0("cleared", "", "Old"), it0("empty", "")], now).map((x) => x.text)).toEqual(["Newer", "Mine", "", "Newer", "Newer"]);
  });
  it("turns pasted addresses into links and tidies typed bullets", () => {
    expect(runsOf("Sign up (https://www.x.org/a_b).")).toEqual([{ t: "Sign up (" }, { t: "x.org", url: "https://www.x.org/a_b" }, { t: ")." }]);
    expect(linesOf("- a\n\n2. b\n• c")).toEqual(["a", "b", "c"]);
  });
  it("writes a file where every part and link is there", () => {
    const us = pic('The "team" & friends'), f = unzipSync(writeDeck(composeDeck(plan({ cover: us, announcements: { ...plan().announcements, pic: us } }), m), "blue", "G <Body>")), names = Object.keys(f), types = strFromU8(f["[Content_Types].xml"]!);
    expect(names.filter((n) => n.startsWith("ppt/media/"))).toHaveLength(1);
    for (const n of names.filter((x) => x.endsWith(".xml") && !x.startsWith("["))) expect(types, n).toContain(`PartName="/${n}"`);
    for (const n of names.filter((x) => x.endsWith(".rels"))) {
      const base = n.replace(/_rels\/[^/]+$/, ""), ids = [...strFromU8(f[n]!).matchAll(/<Relationship Id="(\w+)" Type="[^"]+" Target="([^"]+)"( TargetMode="External")?/g)];
      for (const [, , to, ext] of ids) if (!ext) expect(names, `${n} points at ${to}`).toContain(new URL(to!, `http://x/${base}`).pathname.slice(1));
      const part = f[n.replace("_rels/", "").replace(/\.rels$/, "")]; if (part) for (const [, id] of strFromU8(part).matchAll(/r:(?:id|embed)="(\w+)"/g)) expect(ids.map((x) => x[1]), n).toContain(id);
    }
    const all = names.filter((n) => n.startsWith("ppt/slides/slide")).map((n) => strFromU8(f[n]!)).join("");
    expect(all).toContain("Check-in due &lt;soon&gt; &amp; sign up "); expect(all).toContain("The &quot;team&quot; &amp; friends"); expect(all).not.toMatch(/undefined|NaN/);
    expect(strFromU8(f["docProps/core.xml"]!)).toContain("G &lt;Body&gt;");
  });
});

describe("what the G-Body deck starts from", () => {
  const entry = { writtenBy: "lead1", summary: "s", wentWell: "", decisions: "", lookingAhead: "", version: 0 };
  it("shows E-Board only what a subteam has sent, and not what it found hard", async () => {
    const week = (await call("root", "GET", "/progress")).body.week as string, get = async () => (await call("board", "GET", "/gbody")).body as { meetings: { id: string }[]; subteams: { id: string; update: { did: string; nextActions: string } | null }[]; exec: unknown[] };
    await call("lead1", "PUT", `/progress/s1/weeks/${week}`, { ...entry, did: "Drew the plans", nextActions: "Price parts", difficult: "SECRET", submit: false });
    expect((await get()).subteams.find((s) => s.id === "s1")!.update).toBeNull();
    await call("lead1", "PUT", `/progress/s1/weeks/${week}`, { ...entry, version: 1, did: "Drew the plans", nextActions: "Price parts", difficult: "SECRET", submit: true });
    const got = await get(); expect(got.subteams.find((s) => s.id === "s1")!.update).toEqual({ weekOf: week, did: "Drew the plans", nextActions: "Price parts" });
    expect(JSON.stringify(got)).not.toContain("SECRET"); expect(got.exec.length).toBeGreaterThan(0);
  });
  it("fills in every subteam for all of E-Board, without opening the other trackers", async () => {
    const week = (await call("root", "GET", "/progress")).body.week as string, of = async (who: string) => ((await call(who, "GET", "/gbody")).body.subteams as { id: string; update: unknown }[]).find((s) => s.id === "s2")!;
    expect((await call("root", "PUT", `/progress/s2/weeks/${week}`, { ...entry, writtenBy: "lead2", did: "Other team", nextActions: "", difficult: "HARD", submit: true })).status).toBe(200);
    for (const who of ["board", "root"]) expect((await of(who)).update).toEqual({ weekOf: week, did: "Other team", nextActions: "" });
    expect((await call("board", "GET", "/progress/s2")).status).toBe(404);
  });
});
