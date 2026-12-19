import type { AttendanceStatus, Course, MeetingKind } from "./enums.ts";
import type { Settings } from "./settings.ts";
import { DAY, HOUR } from "./time.ts";

/* ---------- Attendance ---------- */

export type Counts = Record<AttendanceStatus, number>;
export const emptyCounts = (): Counts => ({ present: 0, late: 0, absent: 0, pending: 0, excused: 0 });

export type LimitState = "ok" | "warn" | "limit" | "over";
/** Only unexcused absences use up the allowance. Late counts as attended; pending and excused don't count. */
export function limitState(absent: number, limit: number): { used: number; limit: number; left: number; state: LimitState } {
  const left = limit - absent;
  return { used: absent, limit, left, state: left < 0 ? "over" : left === 0 ? "limit" : left === 1 ? "warn" : "ok" };
}
export const atRisk = (s: LimitState) => s !== "ok";

export function checkInStatus(now: number, m: { startsAt: number; endsAt: number }, a: Settings["attendance"]): "early" | "closed" | "present" | "late" {
  if (now < m.startsAt - a.opensBeforeMin * 60_000) return "early";
  if (now >= m.endsAt) return "closed";
  return now > m.startsAt + a.lateAfterMin * 60_000 ? "late" : "present";
}

/* ---------- Excuses ---------- */

export const isLateNotice = (submittedAt: number, startsAt: number) => submittedAt > startsAt - DAY;

export interface Approver { memberId: string | null; isAdmin: boolean; isEboard: boolean; leadOf: string[]; execLeadOf: string[] }
/** Who may decide an excuse (or override attendance) for a meeting. Nobody may act on their own record. */
export function canDecide(a: Approver, m: { kind: MeetingKind; subteamId: string | null; execTeamId: string | null }, subjectMemberId: string): boolean {
  if (a.memberId === subjectMemberId) return false;
  if (a.isAdmin) return true;
  if (m.kind === "subteam") return !!m.subteamId && a.leadOf.includes(m.subteamId);
  if (m.kind === "exec") return !!m.execTeamId && a.execLeadOf.includes(m.execTeamId);
  return a.isEboard;
}

/* ---------- Deliverables ---------- */

export const daysLate = (submittedAt: number, dueAt: number) => submittedAt <= dueAt ? 0 : Math.ceil((submittedAt - dueAt) / DAY);

export const ext = (name: string) => name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
export function finalizeProblem(files: { filename: string }[], links: number, hasNotes: boolean, uploadRequired: boolean): string | null {
  const exts = files.map((f) => ext(f.filename));
  // Browsers can't draw a DWG, so it needs something that can be shown: a PDF plot, or a DXF export, which the portal draws.
  if (exts.includes("dwg") && !exts.includes("pdf") && !exts.includes("dxf")) return "Add a PDF plot or a DXF export alongside your DWG file, so it can be shown.";
  if (uploadRequired && files.length === 0) return "This deliverable needs an uploaded file. A link alone isn't enough.";
  if (files.length + links === 0 && !hasNotes) return "Add a file, a link or a note first.";
  return null;
}

/** Google Drive file ID from any common share link. */
export function driveFileId(url: string): string | null {
  try {
    const u = new URL(url);
    if (!["drive.google.com", "docs.google.com"].includes(u.hostname)) return null;
    const id = u.pathname.match(/\/d\/([\w-]{10,})/)?.[1] ?? u.searchParams.get("id");
    return id && /^[\w-]{10,}$/.test(id) ? id : null;
  } catch { return null; }
}
export function classifyLink(url: string): { kind: "drive" | "linear" | "github" | "link"; driveFileId: string | null } | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  if (u.protocol !== "https:") return null;
  const id = driveFileId(url);
  if (id) return { kind: "drive", driveFileId: id };
  if (u.hostname === "linear.app") return { kind: "linear", driveFileId: null };
  if (u.hostname === "github.com") return { kind: "github", driveFileId: null };
  return { kind: "link", driveFileId: null };
}

/* ---------- Groups ---------- */

/** Spreads each subteam evenly, keeping group sizes within one of each other. */
export function balanceGroups<T extends { subteamId: string | null }>(members: T[], groupCount: number): T[][] {
  const groups: T[][] = Array.from({ length: groupCount }, () => []);
  const bySub = new Map<string, T[]>();
  for (const m of members) bySub.set(m.subteamId ?? "", [...(bySub.get(m.subteamId ?? "") ?? []), m]);
  let i = 0;
  for (const list of [...bySub.values()].sort((a, b) => b.length - a.length)) for (const m of list) groups[i++ % groupCount]!.push(m);
  return groups;
}

/* ---------- Grades ---------- */

export interface GradeInput {
  course: Course; isLead: boolean; hasExecTeam: boolean;
  attendance: Record<MeetingKind, Counts>;
  tasks: { done: number; total: number };
  surveys: { dueAt: number; completedAt: number | null }[];
  evaluation: number | null;
  reflections: { dueAt: number; submittedAt: number | null }[];
  deliverables: { points: number; score: number | null; isMajor: boolean; dueAt: number; daysLate: number; submitted: boolean }[];
  presentations: (number | null)[];
  weekly: number[];
}
export interface GradeLine { key: string; label: string; weight: number; earned: number | null; detail: string }
export interface GradeResult {
  lines: GradeLine[]; parts: GradeLine[]; earned: number; possible: number; percent: number | null;
  status: "S" | "U" | "on_track" | "at_risk"; reasons: string[];
}
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Share of countable meetings attended. Excused and pending meetings leave the count. Null when there is nothing to count. */
function share(c: Counts, lateEarns: boolean): number | null {
  const total = c.present + c.late + c.absent;
  return total ? (c.present + (lateEarns ? c.late : 0)) / total : null;
}
/** Weighted mean of the shares that exist. */
function blend(a: number | null, b: number | null, wa: number): number | null {
  if (a == null) return b;
  if (b == null) return a;
  return a * wa + b * (1 - wa);
}
/** Syllabus: "not an average". Full credit is about a 4 average with at least one 5. */
export function effortShare(scores: number[], e: Settings["grading"]["effort"]): number | null {
  if (!scores.length) return null;
  const avg = scores.reduce((a, b) => a + b, 0) / scores.length;
  const base = Math.min(1, avg / e.fullAverage);
  return e.requireFive && !scores.includes(5) ? Math.min(base, e.capWithoutFive) : base;
}

/**
 * A member's standing. Work that isn't due or graded yet is left out of both sides,
 * unless `final` is true, when missing work counts as zero.
 * ENGRG 1400 members are graded on attendance and deliverables only, scaled to 100%.
 */
export function computeGrade(i: GradeInput, s: Settings, now: number, final = false): GradeResult {
  const g = s.grading, w = g.weights, full = i.course !== "1400";
  const a = i.attendance;
  const lines: GradeLine[] = [], parts: GradeLine[] = [];
  const add = (to: GradeLine[], key: string, label: string, weight: number, sh: number | null, detail: string) => {
    const v = sh ?? (final ? 0 : null);
    to.push({ key, label, weight, earned: v == null ? null : r2(v * weight), detail });
    return v;
  };
  const heldText = (c: Counts) => `${c.present + c.late} of ${c.present + c.late + c.absent} attended${c.excused ? `, ${c.excused} excused` : ""}${c.pending ? `, ${c.pending} pending` : ""}`;

  add(lines, "gbody", "G-Body attendance", w.gbody, share(a.gbody, true), heldText(a.gbody));
  const sub = share(a.subteam, !(i.isLead && s.attendance.leadsLosePointsWhenLate));
  add(lines, "subteam", "Subteam attendance", w.subteam,
    i.isLead ? blend(share(a.lead, true), sub, g.leadMeetingShare) : sub,
    i.isLead ? `Lead meetings ${heldText(a.lead)}; subteam ${heldText(a.subteam)}` : heldText(a.subteam));

  if (full) {
    const tasks = i.tasks.total ? i.tasks.done / i.tasks.total : null;
    add(lines, "participation", "Participation and outreach", w.participation, blend(share(a.exec, true), tasks, g.execAttendanceShare),
      `Exec meetings ${heldText(a.exec)}; ${i.tasks.done} of ${i.tasks.total} tasks done`);

    const dueSurveys = i.surveys.filter((x) => final || x.completedAt != null || x.dueAt < now);
    const credit = (x: { dueAt: number; completedAt: number | null }) =>
      x.completedAt == null ? 0 : x.completedAt <= x.dueAt ? 1 : x.completedAt - x.dueAt < g.surveyLateHours * HOUR ? g.surveyLateCredit : 0;
    add(lines, "surveys", "Surveys and feedback", w.surveys,
      dueSurveys.length ? dueSurveys.reduce((t, x) => t + credit(x), 0) / dueSurveys.length : null,
      `${i.surveys.filter((x) => x.completedAt != null).length} of ${i.surveys.length} done`);

    add(lines, "evaluations", "Subteam evaluations", w.evaluations, i.evaluation == null ? null : Math.min(1, i.evaluation / 5), i.evaluation == null ? "Not entered yet" : `${i.evaluation} of 5`);

    const dueRefl = i.reflections.filter((x) => final || x.submittedAt != null || x.dueAt < now);
    add(lines, "reflections", "Reflections", w.reflections, dueRefl.length ? dueRefl.filter((x) => x.submittedAt != null).length / dueRefl.length : null,
      `${i.reflections.filter((x) => x.submittedAt != null).length} of ${i.reflections.length} submitted`);
  }

  const p = g.deliverableParts;
  // Past due and never submitted counts as zero; submitted but ungraded waits for a score.
  const graded = i.deliverables.filter((d) => d.points > 0 && (d.score != null || (!d.submitted && (final || d.dueAt < now))));
  const poss = graded.reduce((t, d) => t + d.points, 0);
  const q = add(parts, "quality", "Quality", p.quality, poss ? Math.min(1, graded.reduce((t, d) => t + (d.score ?? 0), 0) / poss) : null,
    `${r2(graded.reduce((t, d) => t + (d.score ?? 0), 0))} of ${poss} points`);
  const majors = i.deliverables.filter((d) => d.isMajor && (d.submitted || d.dueAt < now));
  const lateDays = majors.reduce((t, d) => t + (d.submitted ? d.daysLate : daysLate(now, d.dueAt)), 0);
  const resp = add(parts, "responsiveness", "Responsiveness and deadlines", p.responsiveness,
    majors.length && p.responsiveness ? Math.max(0, p.responsiveness - lateDays * g.latePerDay) / p.responsiveness : null,
    majors.length ? `${lateDays} day${lateDays === 1 ? "" : "s"} late on major deliverables` : "No major deliverable due yet");
  const pres = i.presentations.filter((x): x is number => x != null);
  const pr = add(parts, "presentations", "Presentations and workshops", p.presentations, pres.length ? Math.min(1, Math.max(...pres) / 5) : null,
    i.presentations.length ? `${i.presentations.length} logged` : "None logged yet");
  const eff = add(parts, "effort", "Weekly effort", p.effort, effortShare(i.weekly, g.effort),
    i.weekly.length ? `Average ${r2(i.weekly.reduce((x, y) => x + y, 0) / i.weekly.length)} over ${i.weekly.length} weeks${i.weekly.includes(5) ? ", with a 5" : ", no 5 yet"}` : "No scores yet");
  const known = ([[q, p.quality], [resp, p.responsiveness], [pr, p.presentations], [eff, p.effort]] as const).filter(([v]) => v != null);
  const kw = known.reduce((t, [, x]) => t + x, 0);
  add(lines, "deliverables", "Deliverables", w.deliverables, kw ? known.reduce((t, [v, x]) => t + v! * x, 0) / kw : null,
    `Parts total ${p.quality + p.responsiveness + p.presentations + p.effort}, scaled to ${w.deliverables}`);

  const counted = lines.filter((l) => l.earned != null);
  const earned = counted.reduce((t, l) => t + l.earned!, 0), possible = counted.reduce((t, l) => t + l.weight, 0);
  const percent = possible ? r2((earned / possible) * 100) : null;

  const hard: string[] = [], soft: string[] = [];
  const lim = s.attendance.limits;
  const check = (kind: MeetingKind, label: string) => {
    if (a[kind].absent > lim[kind]) hard.push(`Over the ${label} limit: ${a[kind].absent} unexcused absences, ${lim[kind]} allowed.`);
  };
  check("gbody", "G-Body"); check("subteam", "subteam meeting");
  if (i.isLead) check("lead", "lead meeting");
  if (full && i.hasExecTeam) check("exec", "executive team meeting");
  if (full && g.requireExecTeam && !i.hasExecTeam) soft.push("Not on an executive team.");
  if (percent != null && percent < g.passPercent) soft.push(`At ${percent}%, below the ${g.passPercent}% needed.`);
  const bad = hard.length + soft.length > 0;
  return { lines, parts, earned: r2(earned), possible, percent, reasons: [...hard, ...soft],
    status: final ? (bad || percent == null ? "U" : "S") : hard.length ? "U" : bad ? "at_risk" : "on_track" };
}
