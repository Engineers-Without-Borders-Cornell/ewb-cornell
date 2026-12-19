import { addDays, DAY, etDate, etToMs, weekOf } from "./time.ts";

export type StateType = "triage" | "backlog" | "unstarted" | "started" | "completed" | "canceled";
/** The workflow a subteam starts with. Leads can rename, recolor and add to it. */
export const DEFAULT_STATES: { name: string; type: StateType; color: string }[] = [
  { name: "Triage", type: "triage", color: "#E0620B" }, { name: "Backlog", type: "backlog", color: "#8492A8" }, { name: "Todo", type: "unstarted", color: "#4B607A" },
  { name: "In Progress", type: "started", color: "#E2B203" }, { name: "In Review", type: "started", color: "#1F7A52" },
  { name: "Done", type: "completed", color: "#1D73C6" }, { name: "Canceled", type: "canceled", color: "#8492A8" }, { name: "Duplicate", type: "canceled", color: "#8492A8" },
];
export const STATE_TYPES: StateType[] = ["triage", "backlog", "unstarted", "started", "completed", "canceled"];
export const STATE_TYPE_LABEL: Record<StateType, string> = { triage: "Triage", backlog: "Backlog", unstarted: "Unstarted", started: "Started", completed: "Completed", canceled: "Canceled" };
export const PRIORITY = ["No priority", "Urgent", "High", "Medium", "Low"] as const;
/** Linear sorts urgent first and "no priority" last. */
export const priorityRank = (p: number) => (p === 0 ? 5 : p);
export const ESTIMATES = [0, 1, 2, 3, 5, 8, 13] as const;
export const LABEL_COLORS = ["#1D73C6", "#1F7A52", "#E0620B", "#B3261E", "#7B4FC9", "#E2B203", "#0E8A8A", "#8492A8"];
export const PROJECT_STATUS = ["planned", "started", "paused", "completed", "canceled"] as const;
export type ProjectStatus = (typeof PROJECT_STATUS)[number];
export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = { planned: "Planned", started: "In progress", paused: "Paused", completed: "Completed", canceled: "Canceled" };

export const isClosed = (t: StateType) => t === "completed" || t === "canceled";
export const keyOk = (k: string) => /^[A-Z][A-Z0-9]{1,6}$/.test(k);
export const identifier = (key: string, n: number) => `${key}-${n}`;
/** "SWD-12" or "swd-12" into its parts. */
export function parseIdentifier(s: string): { key: string; number: number } | null {
  const m = /^([A-Za-z][A-Za-z0-9]{1,6})-(\d{1,7})$/.exec(s.trim());
  return m ? { key: m[1]!.toUpperCase(), number: Number(m[2]) } : null;
}
/** Every identifier with this key mentioned in a PR's title, body or branch. */
export function mentioned(key: string, ...texts: (string | null | undefined)[]): number[] {
  const re = new RegExp(`(?:^|[^A-Za-z0-9])${key}-(\\d{1,7})(?![A-Za-z0-9])`, "gi"), out = new Set<number>();
  for (const t of texts) for (const m of (t ?? "").matchAll(re)) out.add(Number(m[1]));
  return [...out];
}
/** Linear's branch format: key-number-title-in-kebab-case. */
export const branchName = (key: string, n: number, title: string) => `${key.toLowerCase()}-${n}-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40).replace(/-$/, "")}`;

/** Cycles run Monday 12:00 AM to the Sunday 11:59 PM at the end of their last week, New York time. */
export function cycleRange(startWeek: string, weeks: number) {
  const start = weekOf(startWeek);
  return { startsAt: etToMs(`${start}T00:00`), endsAt: etToMs(`${addDays(start, 7 * weeks)}T00:00`) - 60_000, weekOf: start };
}
/** Back-to-back cycles from this week to the semester's last day. */
export function planCycles(from: number, endsOn: string, weeks: number, startNumber: number) {
  const out: { number: number; startsAt: number; endsAt: number; weekOf: string }[] = [];
  for (let w = weekOf(etDate(from)), n = startNumber; w <= endsOn && out.length < 30; w = addDays(w, 7 * weeks), n++) out.push({ number: n, ...cycleRange(w, weeks) });
  return out;
}
export const cycleLabel = (c: { number: number; name: string | null }) => c.name ? `Cycle ${c.number}: ${c.name}` : `Cycle ${c.number}`;
export type CyclePhase = "past" | "current" | "upcoming";
export const cyclePhase = (c: { startsAt: number; endsAt: number }, now: number): CyclePhase => (now > c.endsAt ? "past" : now >= c.startsAt ? "current" : "upcoming");

/** Scope, started and completed, counted in estimate points when the team uses them and in issues otherwise. */
export interface CycleIssue { stateType: StateType; estimate: number | null; completedAt: number | null; createdAt: number; assigneeMemberId: string | null }
export function cycleStats(issues: CycleIssue[]) {
  const live = issues.filter((i) => i.stateType !== "canceled"), points = live.some((i) => i.estimate != null), w = (i: CycleIssue) => (points ? i.estimate ?? 0 : 1);
  const sum = (l: CycleIssue[]) => l.reduce((a, i) => a + w(i), 0);
  const scope = sum(live), completed = sum(live.filter((i) => i.stateType === "completed")), started = sum(live.filter((i) => i.stateType === "started"));
  return { unit: points ? "points" as const : "issues" as const, scope, started, completed, percent: scope ? Math.round((completed / scope) * 100) : 0 };
}
/** One point per day: total scope and what was done by the end of that day. Drives the burn-up chart. */
export function burnUp(c: { startsAt: number; endsAt: number }, issues: CycleIssue[], now: number) {
  const days = Math.max(1, Math.round((c.endsAt - c.startsAt) / DAY)), stats = cycleStats(issues), w = (i: CycleIssue) => (stats.unit === "points" ? i.estimate ?? 0 : 1);
  const live = issues.filter((i) => i.stateType !== "canceled");
  return Array.from({ length: days + 1 }, (_, d) => {
    const at = Math.min(c.startsAt + d * DAY, c.endsAt);
    if (at > now + DAY) return { day: d, scope: null, completed: null };
    return { day: d, scope: live.filter((i) => i.createdAt <= at || i.createdAt < c.startsAt).reduce((a, i) => a + w(i), 0), completed: live.filter((i) => i.completedAt != null && i.completedAt <= at).reduce((a, i) => a + w(i), 0) };
  });
}

/** Filters a view can save. Every key is optional; an empty filter shows everything that isn't archived. */
export interface IssueFilter { q?: string; states?: string[]; stateTypes?: StateType[]; assignees?: string[]; priorities?: number[]; labels?: string[]; projects?: string[]; cycles?: string[]; layout?: "list" | "board"; group?: Grouping; order?: Ordering; showSubIssues?: boolean; showClosed?: boolean }
export const GROUPINGS = ["state", "assignee", "priority", "project", "cycle", "label", "none"] as const;
export type Grouping = (typeof GROUPINGS)[number];
export const ORDERINGS = ["manual", "priority", "updated", "created", "due"] as const;
export type Ordering = (typeof ORDERINGS)[number];
export interface FilterableIssue { title: string; identifier: string; stateId: string; stateType: StateType; assigneeMemberId: string | null; priority: number; labelIds: string[]; projectId: string | null; cycleId: string | null; parentId: string | null; description?: string }
export function matches(i: FilterableIssue, f: IssueFilter): boolean {
  const q = f.q?.trim().toLowerCase();
  if (q && !`${i.identifier} ${i.title} ${i.description ?? ""}`.toLowerCase().includes(q)) return false;
  if (f.states?.length && !f.states.includes(i.stateId)) return false;
  if (f.stateTypes?.length && !f.stateTypes.includes(i.stateType)) return false;
  if (f.assignees?.length && !f.assignees.includes(i.assigneeMemberId ?? "none")) return false;
  if (f.priorities?.length && !f.priorities.includes(i.priority)) return false;
  if (f.labels?.length && !f.labels.some((l) => i.labelIds.includes(l))) return false;
  if (f.projects?.length && !f.projects.includes(i.projectId ?? "none")) return false;
  if (f.cycles?.length && !f.cycles.includes(i.cycleId ?? "none")) return false;
  return true;
}

/** Drafts the weekly project tracker from a week of issue work. Leads edit it before they send it. */
export function trackerDraft(done: { identifier: string; title: string }[], doing: { identifier: string; title: string }[], blocked: { identifier: string; title: string }[], next: { identifier: string; title: string }[]) {
  const line = (l: { identifier: string; title: string }[]) => l.map((i) => `- ${i.title} (${i.identifier})`).join("\n");
  return {
    did: done.length ? line(done) : "",
    difficult: blocked.length ? `Blocked:\n${line(blocked)}` : "",
    nextActions: [doing.length ? `Still in progress:\n${line(doing)}` : "", next.length ? `Planned next:\n${line(next)}` : ""].filter(Boolean).join("\n\n"),
  };
}
