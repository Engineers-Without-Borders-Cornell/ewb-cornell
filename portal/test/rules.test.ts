import { describe, expect, it } from "vitest";
import { buildCanvasAttendance, parseCanvasGradebook, parseCsv, toCsv } from "../shared/csv.ts";
import { signatureMatches } from "../shared/files.ts";
import { balanceGroups, canDecide, checkInStatus, classifyLink, computeGrade, daysLate, effortShare, emptyCounts, finalizeProblem, type GradeInput, isLateNotice, limitState } from "../shared/rules.ts";
import { DEFAULT_SETTINGS as S } from "../shared/settings.ts";
import { DAY, etParts, etPlusDays, etToMs, HOUR, MIN, msToEtInput, weekOf } from "../shared/time.ts";

describe("absence limits", () => {
  it("moves from ok to warning, limit and over", () => { expect([0, 2, 3, 4, 5].map((n) => limitState(n, 4).state)).toEqual(["ok", "ok", "warn", "limit", "over"]); });
  it("marks late after 15 minutes and closes at the end", () => {
    const m = { startsAt: 100 * HOUR, endsAt: 101 * HOUR }, at = (min: number) => checkInStatus(m.startsAt + min * MIN, m, S.attendance);
    expect([-11, -10, 0, 15, 15.1, 59.9, 60].map(at)).toEqual(["early", "present", "present", "present", "late", "late", "closed"]);
  });
});
describe("excuses", () => {
  const lead = { memberId: "l", isAdmin: false, isEboard: false, leadOf: ["s1"], execLeadOf: [] }, board = { memberId: "b", isAdmin: false, isEboard: true, leadOf: [], execLeadOf: [] }, ex = { memberId: "x", isAdmin: false, isEboard: false, leadOf: [], execLeadOf: ["x1"] };
  const m = (kind: "gbody" | "subteam" | "lead" | "exec", s: string | null = null, x: string | null = null) => ({ kind, subteamId: s, execTeamId: x });
  it("routes each meeting type to the right approver", () => {
    expect(canDecide(lead, m("subteam", "s1"), "a")).toBe(true); expect(canDecide(lead, m("subteam", "s2"), "a")).toBe(false); expect(canDecide(lead, m("gbody"), "a")).toBe(false); expect(canDecide(lead, m("lead"), "a")).toBe(false);
    expect(canDecide(ex, m("exec", null, "x1"), "a")).toBe(true); expect(canDecide(ex, m("exec", null, "x2"), "a")).toBe(false); expect(canDecide(board, m("gbody"), "a")).toBe(true);
  });
  it("never lets anyone decide their own", () => { expect(canDecide(lead, m("subteam", "s1"), "l")).toBe(false); expect(canDecide(board, m("gbody"), "b")).toBe(false); });
  it("asks for 24 hours' notice", () => { expect(isLateNotice(0, DAY)).toBe(false); expect(isLateNotice(1, DAY)).toBe(true); });
});
describe("New York time", () => {
  it("handles both sides of daylight saving", () => {
    expect(new Date(etToMs("2027-01-25T17:00")).toISOString()).toBe("2027-01-25T22:00:00.000Z"); expect(new Date(etToMs("2027-04-26T17:00")).toISOString()).toBe("2027-04-26T21:00:00.000Z");
    for (const s of ["2027-03-14T12:00", "2026-11-01T12:00", "2027-07-04T00:00"]) expect(msToEtInput(etToMs(s))).toBe(s);
  });
  it("keeps 6 PM at 6 PM when the clocks change", () => { expect(msToEtInput(etPlusDays(etToMs("2026-10-31T18:00"), 1))).toBe("2026-11-01T18:00"); expect(msToEtInput(etPlusDays(etToMs("2027-03-13T18:00"), 1))).toBe("2027-03-14T18:00"); });
  it("starts weeks on Monday", () => { expect(["2026-10-25", "2026-10-26", "2026-11-01"].map(weekOf)).toEqual(["2026-10-19", "2026-10-26", "2026-10-26"]); expect(etParts(etToMs("2026-10-26T17:00")).weekday).toBe("Mon"); });
});
describe("deliverables", () => {
  it("counts part days late as whole days", () => { expect([0, 1, DAY, DAY + 1].map((x) => daysLate(x, 0))).toEqual([0, 1, 1, 2]); });
  it("wants a PDF with CAD files", () => {
    const f = (...n: string[]) => n.map((filename) => ({ filename }));
    expect(finalizeProblem(f("a.DWG"), 0, false, false)).toContain("PDF"); expect(finalizeProblem(f("a.dxf", "a.pdf"), 0, false, false)).toBeNull(); expect(finalizeProblem([], 1, true, true)).toContain("uploaded"); expect(finalizeProblem([], 0, false, false)).not.toBeNull(); expect(finalizeProblem([], 0, true, false)).toBeNull();
  });
  it("recognizes links and refuses unsafe ones", () => {
    expect(classifyLink("https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view?usp=sharing")).toEqual({ kind: "drive", driveFileId: "1AbCdEfGhIjKlMn" }); expect(classifyLink("https://drive.google.com/open?id=1AbCdEfGhIjKlMn")?.driveFileId).toBe("1AbCdEfGhIjKlMn");
    expect(classifyLink("https://github.com/a/b/pull/1")?.kind).toBe("github"); expect(classifyLink("https://linear.app/x/issue/1")?.kind).toBe("linear"); expect(classifyLink("https://drive.google.com.evil.com/file/d/1AbCdEfGhIjKlMn")?.kind).toBe("link");
    expect(classifyLink("javascript:alert(1)")).toBeNull(); expect(classifyLink("http://x.com")).toBeNull();
  });
  it("lets a DXF be shown on its own, and a DWG with a PDF or a DXF", () => {
    const f = (...n: string[]) => n.map((filename) => ({ filename }));
    expect(finalizeProblem(f("site.dxf"), 0, false, false)).toBeNull(); expect(finalizeProblem(f("site.dwg", "site.dxf"), 0, false, false)).toBeNull(); expect(finalizeProblem(f("site.dwg"), 0, false, false)).toContain("DXF");
    const b = (s: string) => new TextEncoder().encode(s);
    expect(signatureMatches("net.inp", b("[TITLE]\nBSC water network"))).toBe(true); expect(signatureMatches("net.inp", new Uint8Array([77, 90, 0, 3]))).toBe(false); expect(signatureMatches("map.kmz", b("PK\u0003\u0004"))).toBe(true);
  });
  it("checks what a file really is", () => { const b = (s: string) => new TextEncoder().encode(s); expect(signatureMatches("a.pdf", b("%PDF-1.7"))).toBe(true); expect(signatureMatches("a.pdf", b("<html>"))).toBe(false); expect(signatureMatches("a.dwg", b("AC1032"))).toBe(true); expect(signatureMatches("a.svg", b("<svg"))).toBe(false); });
});
it("balances groups by subteam and size", () => {
  const people = ([["b", 5], ["s", 7], ["i", 5], ["n", 5], ["d", 3]] as const).flatMap(([subteamId, n]) => Array.from({ length: n }, () => ({ subteamId }))), g = balanceGroups(people, 4);
  expect(g.map((x) => x.length).sort()).toEqual([6, 6, 6, 7]);
  for (const sub of ["b", "s", "i", "n", "d"]) { const n = g.map((x) => x.filter((m) => m.subteamId === sub).length); expect(Math.max(...n) - Math.min(...n)).toBeLessThanOrEqual(1); }
});
describe("grades", () => {
  const c = (o: object) => ({ ...emptyCounts(), ...o });
  const perfect: GradeInput = { course: "3400", isLead: false, hasExecTeam: true, attendance: { gbody: c({ present: 12 }), subteam: c({ present: 11, late: 1 }), lead: c({}), exec: c({ present: 5 }) }, tasks: { done: 3, total: 3 }, surveys: [{ dueAt: 5, completedAt: 4 }], evaluation: 5, reflections: [{ dueAt: 5, submittedAt: 4 }],
    deliverables: [{ points: 10, score: 10, isMajor: true, dueAt: 5, daysLate: 0, submitted: true }], presentations: [5], weekly: [4, 5, 3, 4] };
  const go = (o: Partial<GradeInput>, final = true) => computeGrade({ ...perfect, ...o }, S, 100, final);
  it("gives full marks, scaling deliverables from 55 to 50", () => { const r = go({}); expect(r.percent).toBe(100); expect(r.possible).toBe(100); expect(r.status).toBe("S"); expect(r.parts.reduce((t, p) => t + p.earned!, 0)).toBe(55); expect(r.lines.find((l) => l.key === "deliverables")!.earned).toBe(50); });
  it("doesn't average effort: a 4 average with a 5 is full credit", () => { const e = S.grading.effort; expect(effortShare([4, 5, 3, 4], e)).toBe(1); expect(effortShare([4, 4, 4], e)).toBe(0.9); expect(effortShare([2, 2], e)).toBe(0.5); expect(effortShare([], e)).toBeNull(); });
  it("fails anyone over a limit, whatever the score", () => { const r = go({ attendance: { ...perfect.attendance, gbody: c({ present: 100, absent: 5 }) } }); expect(r.percent).toBeGreaterThan(90); expect(r.status).toBe("U"); expect(r.reasons[0]).toContain("G-Body"); expect(go({ attendance: { ...perfect.attendance, gbody: c({ present: 100, absent: 4, excused: 9 }) } }).status).toBe("S"); });
  it("needs an executive team and 90%", () => { expect(go({ hasExecTeam: false }).reasons.join()).toContain("executive team"); expect(go({ deliverables: [{ points: 100, score: 50, isMajor: true, dueAt: 5, daysLate: 0, submitted: true }] }).status).toBe("U"); });
  it("sits exactly on the 90% line", () => {
    const at = (score: number) => computeGrade({ ...perfect, deliverables: [{ points: 100, score, isMajor: false, dueAt: 5, daysLate: 0, submitted: true }] }, { ...S, grading: { ...S.grading, deliverableParts: { quality: 50, responsiveness: 0, presentations: 0, effort: 0 } } }, 100, true);
    expect(at(80).percent).toBe(90); expect(at(80).status).toBe("S"); expect(at(79.8).percent).toBe(89.9); expect(at(79.8).status).toBe("U");
  });
  it("takes a point a day off responsiveness for late major work", () => { const r = go({ deliverables: [{ points: 10, score: 10, isMajor: true, dueAt: 5, daysLate: 3, submitted: true }] }); expect(r.parts.find((p) => p.key === "responsiveness")!.earned).toBe(12); });
  it("gives half credit for surveys under 48 hours late", () => { const f = (h: number) => go({ surveys: [{ dueAt: 0, completedAt: h * HOUR }] }).lines.find((l) => l.key === "surveys")!.earned; expect([0, 47, 48].map(f)).toEqual([4, 2, 0]); });
  it("costs leads their points when late, and only leads", () => { const a = { ...perfect.attendance, lead: c({ present: 5 }), subteam: c({ present: 5, late: 5 }) }; expect(go({ attendance: a, isLead: true }).lines.find((l) => l.key === "subteam")!.earned).toBe(11.25); expect(go({ attendance: a }).lines.find((l) => l.key === "subteam")!.earned).toBe(15); });
  it("grades ENGRG 1400 on attendance and deliverables only", () => { const r = go({ course: "1400", hasExecTeam: false, evaluation: null, reflections: [], surveys: [] }); expect(r.lines.map((l) => l.key)).toEqual(["gbody", "subteam", "deliverables"]); expect(r.percent).toBe(100); expect(r.status).toBe("S"); });
  it("leaves out work that isn't graded yet until the end", () => { const r = go({ evaluation: null, presentations: [], deliverables: [{ points: 10, score: null, isMajor: false, dueAt: 5, daysLate: 0, submitted: true }] }, false); expect(r.percent).toBe(100); expect(r.status).toBe("on_track"); expect(r.possible).toBe(95); });
});
describe("CSV", () => {
  it("reads quotes, commas, line breaks and a BOM", () => { expect(parseCsv('\uFEFFa,"b, ""c"""\r\n"d\ne",f\r\n\r\n')).toEqual([["a", 'b, "c"'], ["d\ne", "f"]]); });
  it("defuses spreadsheet formulas in exports", () => { expect(toCsv([["=1+1", -5]])).toBe("'=1+1,-5\r\n"); });
  const file = 'Student,ID,SIS User ID,SIS Login ID,Section,Attendance (101),Final Reflection (102),Current Score\r\n    Points Possible,,,,,36,3,(read only)\r\n"Doe, Ann",9,555,ann,"ENGRG 3400, LEC 001",30,,91\r\n"Student, Test",8,,,LEC,1,1,\r\n"Roe, Zed",7,556,ZZ9@cornell.edu,LEC,,0,\r\n';
  it("reads a Canvas export", () => { const r = parseCanvasGradebook(file); if ("error" in r) throw new Error(r.error); expect(r.columns).toEqual([{ header: "Attendance (101)", name: "Attendance", canvasId: "101", points: 36 }, { header: "Final Reflection (102)", name: "Final Reflection", canvasId: "102", points: 3 }]); expect(r.rows.map((x) => [x.login, x.scores])).toEqual([["ann", { "Attendance (101)": 30 }], ["zz9", { "Final Reflection (102)": 0 }]]); });
  it("writes a file Canvas can match back up", () => { const r = parseCanvasGradebook(buildCanvasAttendance([{ student: "Doe, Ann", canvasId: "9", sisUserId: "555", login: "ann", section: "LEC, 1", score: 33.5 }], "Attendance (101)", 36, true)); if ("error" in r) throw new Error(r.error); expect(r.columns[0]!.points).toBe(36); expect(r.rows[0]).toEqual({ student: "Doe, Ann", canvasId: "9", sisUserId: "555", login: "ann", section: "LEC, 1", scores: { "Attendance (101)": 33.5 } }); });
  it("explains a wrong file", () => { expect(parseCanvasGradebook("a,b\n1,2")).toHaveProperty("error"); });
});
