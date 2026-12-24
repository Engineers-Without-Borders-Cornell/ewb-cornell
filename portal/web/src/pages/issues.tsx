import { IconArchive, IconArrowBackUp, IconBrandGithub, IconCopy, IconGitBranch, IconLayoutColumns, IconLayoutList, IconLink, IconPlus, IconSearch, IconX } from "@tabler/icons-react";
import { createContext, Fragment, type ReactNode, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Link, NavLink, useNavigate, useParams } from "react-router";
import { ESTIMATES, GROUPINGS, type Grouping, type IssueFilter, matches, ORDERINGS, type Ordering, PRIORITY, priorityRank, type ProjectStatus, type StateType } from "@shared/tickets.ts";
import { fmt, fmtDay } from "@shared/time.ts";
import { api, client, useApi, useSend } from "../lib/api.ts";
import { AttachEditor, AttachList, type Draft, toDrafts, toInput } from "../lib/attach.tsx";
import type { Attachment } from "../lib/types.ts";
import { Actions, Button, Card, Check, cx, Dialog, Empty, Field, Load, Notice, Page, Select, toast, useMe } from "../lib/ui.tsx";

/* ---------- Types ---------- */

export interface TeamSummary { id: string; name: string; slug: string; key: string | null; enabled: boolean; replacesDeliverables: boolean | null; open: number; canRun: boolean; canWork: boolean }
export interface Issue { id: string; subteamId: string; number: number; identifier: string; title: string; stateId: string; stateType: StateType; priority: number; assigneeMemberId: string | null; externalAssignee: string | null; estimate: number | null; dueDate: string | null; parentId: string | null; projectId: string | null; milestoneId: string | null; cycleId: string | null; sortOrder: number; createdAt: number; updatedAt: number; startedAt: number | null; completedAt: number | null; archivedAt: number | null; creatorName: string; labelIds: string[]; comments: number; assignee?: string | null }
export interface State { id: string; name: string; type: StateType; color: string; sort: number }
export interface Label { id: string; name: string; color: string }
export interface Milestone { id: string; name: string; targetDate: string | null; sort: number }
export interface Project { id: string; name: string; description: string; status: ProjectStatus; leadMemberId: string | null; startDate: string | null; targetDate: string | null; milestones: Milestone[] }
export interface Cycle { id: string; number: number; name: string | null; startsAt: number; endsAt: number; deliverableId: string | null; label: string; phase: "past" | "current" | "upcoming" }
export interface View { id: string; name: string; filters: IssueFilter; shared: boolean; canEdit: boolean }
export interface Template { id: string; name: string; title: string; description: string; priority: number; estimate: number | null; labelIds: string[] }
export interface Cfg { key: string; enabled: boolean; replacesDeliverables: boolean; cycleWeeks: number; cyclePoints: number; linearTeamId: string | null; linearWebhook: boolean; githubWebhook: boolean }
export interface Bundle { subteam: { id: string; name: string }; cfg: Cfg | null; states: State[]; labels: Label[]; members: { id: string; name: string }[]; projects: Project[]; cycles: Cycle[]; views: View[]; templates: Template[]; canRun: boolean; canWork: boolean; me: string | null }

/* ---------- Small pieces ---------- */

/** Linear's status glyphs, drawn so the type reads from shape as well as color. */
export function StateIcon({ type, color, size = 16 }: { type: StateType; color: string; size?: number }) {
  const r = 6, c = 8;
  return <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden className="shrink-0">
    {type === "triage" && <><circle cx={c} cy={c} r={r} fill="none" stroke={color} strokeWidth="1.6" strokeDasharray="2 1.6" /><circle cx={c} cy={c} r="2" fill={color} /></>}
    {type === "backlog" && <circle cx={c} cy={c} r={r} fill="none" stroke={color} strokeWidth="1.6" strokeDasharray="1.4 1.8" />}
    {type === "unstarted" && <circle cx={c} cy={c} r={r} fill="none" stroke={color} strokeWidth="1.6" />}
    {type === "started" && <><circle cx={c} cy={c} r={r} fill="none" stroke={color} strokeWidth="1.6" /><path d={`M${c} ${c} L${c} ${c - 3.6} A3.6 3.6 0 0 1 ${c} ${c + 3.6} Z`} fill={color} /></>}
    {type === "completed" && <><circle cx={c} cy={c} r={r + 1} fill={color} /><path d="M5 8.2l2 2 4-4.2" fill="none" stroke="white" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" /></>}
    {type === "canceled" && <><circle cx={c} cy={c} r={r + 1} fill={color} /><path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" stroke="white" strokeWidth="1.6" strokeLinecap="round" /></>}
  </svg>;
}
export function PriorityIcon({ p, size = 16 }: { p: number; size?: number }) {
  if (p === 1) return <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden className="shrink-0"><rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="#E0620B" /><path d="M8 4.5v4.5M8 11.2v.3" stroke="white" strokeWidth="1.8" strokeLinecap="round" /></svg>;
  if (p === 0) return <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden className="shrink-0">{[3, 7, 11].map((x) => <rect key={x} x={x} y="7.2" width="2.2" height="1.6" rx=".6" fill="#8492A8" />)}</svg>;
  const lit = 5 - p; // high 3 bars, medium 2, low 1
  return <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden className="shrink-0">{[0, 1, 2].map((i) => <rect key={i} x={2 + i * 4.5} y={10 - i * 3} width="3" height={4 + i * 3} rx=".8" fill={i < lit ? "#4B607A" : "#DDE4EF"} />)}</svg>;
}
export const Avatar = ({ name, size = 22 }: { name: string | null | undefined; size?: number }) => name
  ? <span title={name} aria-label={name} className="grid shrink-0 place-items-center rounded-full bg-brand-soft font-semibold text-brand-ink" style={{ width: size, height: size, fontSize: size * 0.42 }}>{name.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase()}</span>
  : <span title="No assignee" aria-label="No assignee" className="shrink-0 rounded-full border border-dashed border-line-strong" style={{ width: size, height: size }} />;
export const LabelChip = ({ l }: { l: Label }) => <span className="inline-flex items-center gap-1.5 rounded-full border border-line px-2 py-0.5 text-xs text-ink"><span className="size-2 rounded-full" style={{ background: l.color }} aria-hidden />{l.name}</span>;
export const Bar = ({ value, label }: { value: number; label: string }) => <span className="flex items-center gap-2"><span className="h-1.5 w-24 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} aria-label={label}><span className="block h-full rounded-full bg-brand" style={{ width: `${value}%` }} /></span><span className="text-xs tabular-nums text-muted">{value}%</span></span>;
const copy = async (text: string, what: string) => { try { await navigator.clipboard.writeText(text); toast(`${what} copied.`); } catch { toast(`Couldn't copy. ${text}`, true); } };
const safeStore = { get: <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) as T : d; } catch { return d; } }, set: (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } } };
export const stateColor = (t: StateType) => ({ triage: "#E0620B", backlog: "#8492A8", unstarted: "#4B607A", started: "#E2B203", completed: "#1D73C6", canceled: "#8492A8" })[t];
const today = () => new Date().toISOString().slice(0, 10);

/** Links and issue identifiers in plain text become links. Nothing else is interpreted, so pasted text can't inject markup. */
export function RichText({ text, keyName }: { text: string; keyName?: string }) {
  const parts = useMemo(() => {
    const re = new RegExp(`(https://[^\\s<>()]+)${keyName ? `|\\b(${keyName}-\\d+)\\b` : ""}`, "g"), out: ReactNode[] = [];
    let last = 0, i = 0;
    for (const m of text.matchAll(re)) {
      out.push(text.slice(last, m.index));
      out.push(m[1] ? <a key={i++} className="link break-all" href={m[1]} target="_blank" rel="noreferrer">{m[1]}</a> : <Link key={i++} className="link" to={`/issue/${m[2]}`}>{m[2]}</Link>);
      last = m.index! + m[0].length;
    }
    out.push(text.slice(last));
    return out;
  }, [text, keyName]);
  return <div className="max-w-prose whitespace-pre-wrap break-words">{parts}</div>;
}

/* ---------- Data ---------- */

export const useOverview = () => useApi<{ teams: TeamSummary[]; mine: (Issue & { key: string })[] }>("/tickets");
export const TeamContext = createContext<{ team: TeamSummary; b: Bundle; issues: Issue[] } | null>(null);
export const useTeam = () => useContext(TeamContext)!;
export const bulk = (ids: string[], patch: Record<string, unknown>) => api("/tickets/issues/bulk", { body: { ids, patch } }).then(() => client.invalidateQueries()).catch((e: Error) => toast(e.message, true));

/** Every page of one subteam's tracker: the name, the tabs, the shortcuts and the command menu. */
export function TeamLayout({ children, tab }: { children: ReactNode; tab: string }) {
  const { key } = useParams(), o = useOverview(), team = o.data?.teams.find((x) => x.key === key || x.id === key);
  const b = useApi<Bundle>(team ? `/tickets/teams/${team.id}` : null), issues = useApi<Issue[]>(team?.enabled ? `/tickets/teams/${team.id}/issues` : null);
  return <Load q={o}>{() => !team ? <Page title="Issues"><Empty>That issue tracker doesn't exist, or you're not on that subteam. <Link className="link" to="/issues">See your subteams</Link></Empty></Page>
    : <Load q={b}>{(bundle) => {
      const triage = issues.data?.filter((i) => i.stateType === "triage").length ?? 0;
      const tabs: [string, string, boolean][] = [["", "Issues", team.enabled], ["/triage", `Triage${triage ? ` (${triage})` : ""}`, team.enabled], ["/cycles", "Cycles", team.enabled], ["/projects", "Projects", team.enabled], ["/roadmap", "Roadmap", team.enabled], ["/settings", "Settings", bundle.canRun]];
      const base = `/issues/${team.key ?? team.id}`;
      return <Page title={`${team.name} issues`} lead={team.enabled ? undefined : "The issue tracker is off for this subteam. A lead turns it on in Settings."}>
        <nav aria-label="Issue tracker" className="-mt-6 flex gap-6 overflow-x-auto border-b border-line [scrollbar-width:none]">{tabs.filter((t) => t[2]).map(([to, label]) => <NavLink key={to} end={to === ""} to={`${base}${to}`} className={({ isActive }) => cx("inline-flex min-h-11 shrink-0 items-center border-b-2 text-sm", isActive || tab === to ? "border-ink font-medium text-ink" : "border-transparent text-muted hover:text-ink")}>{label}</NavLink>)}</nav>
        <TeamContext value={{ team, b: bundle, issues: issues.data ?? [] }}><Palette team={team} />{team.enabled && !issues.data ? <Load q={issues}>{() => null}</Load> : children}</TeamContext></Page>;
    }}</Load>}</Load>;
}

/* ---------- My issues and the list of trackers ---------- */

export function IssuesHome() {
  const q = useOverview(), me = useMe();
  return <Page title="Issues" lead="A Linear-style tracker for subteams that use one. Press Ctrl K (or ⌘K) anywhere in Issues to search and jump." actions={<Palette />}>
    <Load q={q}>{(d) => <>
      <Card title="Assigned to you">{d.mine.length ? <ul>{d.mine.map((i) => <IssueLine key={i.id} i={i} />)}</ul> : <Empty>Nothing open is assigned to you.</Empty>}</Card>
      <Card title="Your subteams">{d.teams.length ? <ul>{d.teams.map((t) => <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 border-t border-line py-4">
        <div><Link to={`/issues/${t.key ?? t.id}${t.enabled ? "" : "/settings"}`} className="font-medium hover:underline">{t.name}</Link><p className="text-sm text-muted">{t.enabled ? `${t.key}, ${t.open} open${t.replacesDeliverables ? ". Cycles are graded as weekly deliverables" : ""}` : t.key ? "Turned off" : "Not set up yet"}</p></div>
        {t.canRun && !me.readOnly && <Link className="link text-sm" to={`/issues/${t.key ?? t.id}/settings`}>{t.enabled ? "Settings" : "Set up"}</Link>}</li>)}</ul> : <Empty>None of your subteams use the issue tracker.</Empty>}</Card></>}</Load></Page>;
}
export function IssueLine({ i }: { i: Issue }) {
  return <li className="border-t border-line"><Link to={`/issue/${i.identifier}`} className="flex min-h-12 items-center gap-3 py-2 hover:text-brand-ink"><PriorityIcon p={i.priority} /><span className="w-16 shrink-0 text-sm tabular-nums text-muted">{i.identifier}</span><StateIcon type={i.stateType} color={stateColor(i.stateType)} /><span className="min-w-0 flex-1 truncate">{i.title}</span>{i.dueDate && <span className="text-xs text-muted">{fmtDay(i.dueDate)}</span>}</Link></li>;
}

/* ---------- The team's issues: list and board ---------- */

const TABS = { active: { label: "Active", f: { stateTypes: ["unstarted", "started"] } }, backlog: { label: "Backlog", f: { stateTypes: ["backlog"] } }, all: { label: "All", f: { showClosed: true } } } as const satisfies Record<string, { label: string; f: IssueFilter }>;
type TabKey = keyof typeof TABS;
type Display = Pick<IssueFilter, "layout" | "group" | "order" | "showSubIssues">;

export function TeamIssues() { return <TeamLayout tab=""><IssuesBoard /></TeamLayout>; }
export function TeamTriage() { return <TeamLayout tab="/triage"><IssuesBoard triage /></TeamLayout>; }

/** Also used inside a project or cycle page, with a fixed filter. */
export function IssuesBoard({ triage, fixed }: { triage?: boolean; fixed?: IssueFilter }) {
  const { team, b, issues } = useTeam(), store = `ewb.issues.${team.id}`;
  const [tab, setTab] = useState<string>(() => (triage || fixed ? "all" : safeStore.get(`${store}.tab`, "active")));
  const view = b.views.find((v) => v.id === tab);
  const [display, setDisplay] = useState<Display>(() => safeStore.get(`${store}.display`, { layout: "list", group: "state", order: "priority", showSubIssues: true }));
  const [f, setF] = useState<IssueFilter>({});
  useEffect(() => { if (!triage && !fixed) safeStore.set(`${store}.tab`, tab); }, [tab, store, triage, fixed]);
  useEffect(() => { safeStore.set(`${store}.display`, display); }, [display, store]);
  useEffect(() => { if (!view) return; const { layout, group, order: o, showSubIssues, ...rest } = view.filters; setF(rest); setDisplay((d) => ({ layout: layout ?? d.layout, group: group ?? d.group, order: o ?? d.order, showSubIssues: showSubIssues ?? d.showSubIssues })); }, [view]);
  const base: IssueFilter = triage ? { stateTypes: ["triage"] } : fixed ?? (view ? {} : TABS[tab as TabKey]?.f ?? {});
  const all: IssueFilter = { ...base, ...f }, showClosed = !!(all.showClosed || all.stateTypes?.some((x) => x === "completed" || x === "canceled") || all.states?.length);
  const list = useMemo(() => issues.filter((i) => matches(i, all) && (showClosed || !["completed", "canceled"].includes(i.stateType)) && (triage || i.stateType !== "triage" || !!fixed || tab === "all") && (display.showSubIssues !== false || !i.parentId)).sort(order(display.order ?? "priority")),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [issues, JSON.stringify(all), display.order, display.showSubIssues, showClosed, triage, tab]);
  const [saving, setSaving] = useState(false), [creating, setCreating] = useState(false);
  const pill = (on: boolean) => cx("min-h-9 rounded-lg px-3 text-sm", on ? "bg-ink font-medium text-white" : "text-muted hover:bg-alt hover:text-ink");
  return <div className="space-y-5">
    {!triage && <div className="flex flex-wrap items-center gap-x-2 gap-y-2" role="group" aria-label="Views">{!fixed && <>{(Object.keys(TABS) as TabKey[]).map((k) => <button key={k} aria-pressed={tab === k} onClick={() => { setTab(k); setF({}); }} className={pill(tab === k)}>{TABS[k].label}</button>)}
      {b.views.map((v) => <button key={v.id} aria-pressed={tab === v.id} onClick={() => setTab(v.id)} className={pill(tab === v.id)}>{v.name}{v.shared ? "" : " (yours)"}</button>)}</>}
      <span className="ml-auto">{b.canWork && <Button small onClick={() => setCreating(true)}><IconPlus size={16} aria-hidden />New issue<kbd className="ml-1 hidden rounded bg-white/20 px-1 text-xs sm:inline">C</kbd></Button>}</span></div>}
    {triage && <Notice>New issues from members land here. Accept one by giving it a status, or mark it a duplicate or canceled. Leads' own issues skip Triage.</Notice>}
    <FilterBar f={f} setF={setF} display={display} setDisplay={setDisplay} onSave={() => setSaving(true)} canSave={!triage && !fixed} count={list.length} />
    {display.layout === "board" ? <BoardView list={list} group={display.group ?? "state"} showClosed={showClosed} types={all.stateTypes} /> : <ListView list={list} group={triage ? "none" : display.group ?? "state"} onNew={() => setCreating(true)} />}
    {creating && <NewIssue onClose={() => setCreating(false)} preset={{ projectId: fixed?.projects?.[0] ?? null, cycleId: fixed?.cycles?.[0] ?? null }} />}
    {saving && <SaveView f={{ ...f, ...display }} existing={view} onClose={() => setSaving(false)} onSaved={setTab} />}
  </div>;
}
const order = (o: Ordering) => (a: Issue, b: Issue) => o === "priority" ? priorityRank(a.priority) - priorityRank(b.priority) || b.updatedAt - a.updatedAt : o === "updated" ? b.updatedAt - a.updatedAt : o === "created" ? b.createdAt - a.createdAt : o === "due" ? (a.dueDate ?? "9").localeCompare(b.dueDate ?? "9") : a.sortOrder - b.sortOrder;

interface Group { key: string; label: string; icon?: ReactNode; issues: Issue[]; set: Record<string, unknown> | null }
function useGroups(list: Issue[], g: Grouping, showClosed: boolean): Group[] {
  const { b } = useTeam();
  return useMemo(() => {
    const by = <K extends string | number | null>(get: (i: Issue) => K, k: K) => list.filter((i) => get(i) === k);
    if (g === "none") return [{ key: "all", label: "All issues", issues: list, set: null }];
    if (g === "state") return b.states.filter((s) => showClosed || !["completed", "canceled"].includes(s.type)).filter((s) => s.type !== "triage" || list.some((i) => i.stateId === s.id)).map((s) => ({ key: s.id, label: s.name, icon: <StateIcon type={s.type} color={s.color} />, issues: by((i) => i.stateId, s.id), set: { stateId: s.id } }));
    if (g === "assignee") return [...b.members.map((m) => ({ key: m.id, label: m.name, icon: <Avatar name={m.name} size={18} />, issues: by((i) => i.assigneeMemberId, m.id), set: { assigneeMemberId: m.id } })), { key: "none", label: "No assignee", icon: <Avatar name={null} size={18} />, issues: by((i) => i.assigneeMemberId, null), set: { assigneeMemberId: null } }];
    if (g === "priority") return [1, 2, 3, 4, 0].map((p) => ({ key: String(p), label: PRIORITY[p]!, icon: <PriorityIcon p={p} />, issues: by((i) => i.priority, p), set: { priority: p } }));
    if (g === "project") return [...b.projects.map((p) => ({ key: p.id, label: p.name, issues: by((i) => i.projectId, p.id), set: { projectId: p.id } as Record<string, unknown> })), { key: "none", label: "No project", issues: by((i) => i.projectId, null), set: { projectId: null } }];
    if (g === "cycle") return [...b.cycles.filter((y) => y.phase !== "past" || list.some((i) => i.cycleId === y.id)).map((y) => ({ key: y.id, label: `${y.label}${y.phase === "current" ? " (current)" : ""}`, issues: by((i) => i.cycleId, y.id), set: { cycleId: y.id } as Record<string, unknown> })), { key: "none", label: "No cycle", issues: by((i) => i.cycleId, null), set: { cycleId: null } }];
    return [...b.labels.map((l) => ({ key: l.id, label: l.name, icon: <span className="size-2.5 rounded-full" style={{ background: l.color }} />, issues: list.filter((i) => i.labelIds.includes(l.id)), set: null })), { key: "none", label: "No label", issues: list.filter((i) => !i.labelIds.length), set: null }];
  }, [list, g, b, showClosed]);
}

/** Linear's keys: j and k move, Enter opens, x selects, c creates, s p a l e i change, / filters, ? lists them all. */
function ListView({ list, group, onNew }: { list: Issue[]; group: Grouping; onNew: () => void }) {
  const { b } = useTeam(), groups = useGroups(list, group, true).filter((g) => g.issues.length), nav = useNavigate();
  const [at, setAt] = useState(0), [sel, setSel] = useState<Set<string>>(new Set()), [pick, setPick] = useState<PickKind | null>(null), [help, setHelp] = useState(false), [shut, setShut] = useState<Set<string>>(new Set());
  const flat = groups.filter((g) => !shut.has(g.key)).flatMap((g) => g.issues), focus = flat[Math.min(at, flat.length - 1)], targets = sel.size ? [...sel] : focus ? [focus.id] : [];
  const flip = (s: Set<string>, id: string) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; };
  useKeys((e) => {
    const k = e.key;
    if (k === "j" || k === "ArrowDown") { byKey.current = true; setAt((x) => Math.min(x + 1, flat.length - 1)); return true; }
    if (k === "k" || k === "ArrowUp") { byKey.current = true; setAt((x) => Math.max(x - 1, 0)); return true; }
    if ((k === "Enter" || k === "o") && focus) { nav(`/issue/${focus.identifier}`); return true; }
    if (k === "x" && focus) { setSel((s) => flip(s, focus.id)); return true; }
    if (k === "Escape" && sel.size) { setSel(new Set()); return true; }
    if (k === "c" && b.canWork) { onNew(); return true; }
    if (k === "?") { setHelp(true); return true; }
    if (k === "/") { document.getElementById("issue-search")?.focus(); return true; }
    if (!b.canWork || !targets.length) return false;
    if (k === "i" && b.me) { void bulk(targets, { assigneeMemberId: b.me }); return true; }
    const kind = KEY_PICK[k];
    if (kind) { setPick(kind); return true; }
    return false;
  });
  // Only follows the keyboard. Scrolling on load or on a tap would make the page jump.
  const byKey = useRef(false);
  useEffect(() => { if (byKey.current) document.querySelector(`[data-row="${focus?.id}"]`)?.scrollIntoView({ block: "nearest" }); byKey.current = false; }, [focus?.id]);
  if (!list.length) return <Empty>No issues match. {b.canWork && <button className="link" onClick={onNew}>Create one</button>}</Empty>;
  return <div>
    {sel.size > 0 && <div className="sticky top-20 z-10 mb-3 flex flex-wrap items-center gap-2 rounded-lg bg-ink px-4 py-2 text-sm text-white"><span className="mr-2">{sel.size} selected</span>{(["state", "priority", "assignee", "labels", "estimate"] as PickKind[]).map((k) => <button key={k} className="min-h-9 rounded px-2 hover:bg-white/15" onClick={() => setPick(k)}>{PICK_LABEL[k]}</button>)}<button className="min-h-9 rounded px-2 hover:bg-white/15" onClick={() => { void bulk([...sel], { archived: true }); setSel(new Set()); }}>Archive</button><button className="ml-auto min-h-9 rounded px-2 hover:bg-white/15" onClick={() => setSel(new Set())}>Clear</button></div>}
    {groups.map((g) => <section key={g.key} className="mb-2">{group !== "none" && <button onClick={() => setShut((s) => flip(s, g.key))} aria-expanded={!shut.has(g.key)} className="flex min-h-10 w-full items-center gap-2 rounded-lg bg-alt px-3 text-left text-sm font-medium"><span aria-hidden className={cx("transition-transform", !shut.has(g.key) && "rotate-90")}>&rsaquo;</span>{g.icon}{g.label}<span className="font-normal text-muted">{g.issues.length}</span></button>}
      {!shut.has(g.key) && <ul aria-label={g.label}>{g.issues.map((i) => <Row key={`${g.key}${i.id}`} i={i} on={focus?.id === i.id} selected={sel.has(i.id)} onSelect={() => setSel((s) => flip(s, i.id))} onFocus={() => setAt(flat.indexOf(i))} />)}</ul>}</section>)}
    <p className="mt-4 text-xs text-muted"><button className="link" onClick={() => setHelp(true)}>Keyboard shortcuts</button>. {list.length} issue{list.length === 1 ? "" : "s"}.</p>
    {pick && <QuickPick kind={pick} ids={targets} onClose={() => setPick(null)} />}{help && <Shortcuts onClose={() => setHelp(false)} />}</div>;
}
function Row({ i, on, selected, onSelect, onFocus }: { i: Issue; on: boolean; selected: boolean; onSelect: () => void; onFocus: () => void }) {
  const { b } = useTeam(), st = b.states.find((s) => s.id === i.stateId), who = b.members.find((m) => m.id === i.assigneeMemberId)?.name ?? i.externalAssignee, proj = b.projects.find((p) => p.id === i.projectId);
  const late = !!i.dueDate && i.dueDate < today() && !["completed", "canceled"].includes(i.stateType);
  return <li data-row={i.id} onPointerEnter={(e) => { if (e.pointerType === "mouse") onFocus(); }} className={cx("group flex min-h-11 items-center gap-2.5 border-b border-line px-2 text-sm sm:gap-3", on && "bg-alt", selected && "bg-brand-soft")}>
    {b.canWork && <input type="checkbox" aria-label={`Select ${i.identifier}`} className={cx("size-4 accent-brand-ink", !selected && "sm:opacity-0 sm:group-hover:opacity-100 sm:focus:opacity-100")} checked={selected} onChange={onSelect} />}
    <span title={PRIORITY[i.priority]}><PriorityIcon p={i.priority} /></span><span className="hidden w-16 shrink-0 tabular-nums text-muted sm:inline">{i.identifier}</span>
    {st && <span title={st.name}><StateIcon type={st.type} color={st.color} /></span>}
    <Link to={`/issue/${i.identifier}`} className="min-w-0 flex-1 truncate py-2 hover:underline">{i.title}{i.parentId && <span className="ml-2 text-xs text-muted">sub-issue</span>}</Link>
    <span className="hidden gap-1 lg:flex">{i.labelIds.slice(0, 2).map((id) => b.labels.find((l) => l.id === id)).filter((l): l is Label => !!l).map((l) => <LabelChip key={l.id} l={l} />)}</span>
    {proj && <span className="hidden max-w-32 truncate text-xs text-muted md:inline">{proj.name}</span>}
    {i.estimate != null && <span className="hidden rounded border border-line px-1.5 text-xs tabular-nums text-muted sm:inline" title="Estimate">{i.estimate}</span>}
    {i.dueDate && <span className={cx("hidden text-xs sm:inline", late ? "font-medium text-bad" : "text-muted")}>{late ? "Overdue " : ""}{fmtDay(i.dueDate)}</span>}
    {i.comments > 0 && <span className="hidden text-xs text-muted sm:inline" title="Comments">{i.comments} comment{i.comments === 1 ? "" : "s"}</span>}
    <Avatar name={who} /></li>;
}

/** Drag a card to another column to change that field, as on Linear's board. */
function BoardView({ list, group, showClosed, types }: { list: Issue[]; group: Grouping; showClosed: boolean; types?: readonly StateType[] }) {
  const { b } = useTeam(), cols = useGroups(list, group === "none" || group === "label" ? "state" : group, showClosed).filter((g) => !types?.length || !g.set || !("stateId" in g.set) || types.includes(b.states.find((s) => s.id === g.set!.stateId)?.type ?? "backlog")), [over, setOver] = useState<string | null>(null);
  return <div className="-mx-5 overflow-x-auto px-5 pb-3 sm:mx-0 sm:px-0"><div className="flex gap-3">{cols.map((g) => <section key={g.key} aria-label={g.label}
    onDragOver={(e) => { if (b.canWork && g.set) { e.preventDefault(); setOver(g.key); } }} onDragLeave={() => setOver(null)}
    onDrop={(e) => { e.preventDefault(); setOver(null); const id = e.dataTransfer.getData("text/issue"); if (id && g.set) void bulk([id], { ...g.set, sortOrder: -Date.now() / 1000 }); }}
    className={cx("flex w-72 shrink-0 flex-col rounded-xl bg-alt p-2", over === g.key && "ring-2 ring-brand")}>
    <h3 className="flex items-center gap-2 px-1.5 py-2 text-sm">{g.icon}{g.label}<span className="font-normal text-muted">{g.issues.length}</span></h3>
    <ul className="space-y-2">{g.issues.map((i) => { const who = b.members.find((m) => m.id === i.assigneeMemberId)?.name ?? i.externalAssignee; return <li key={i.id} draggable={b.canWork} onDragStart={(e) => e.dataTransfer.setData("text/issue", i.id)} className={cx("rounded-lg border border-line bg-white p-3 text-sm", b.canWork && "cursor-grab active:cursor-grabbing")}>
      <div className="mb-1 flex items-center justify-between text-xs text-muted"><span className="tabular-nums">{i.identifier}</span><Avatar name={who} size={20} /></div>
      <Link to={`/issue/${i.identifier}`} className="block font-medium hover:underline">{i.title}</Link>
      <div className="mt-2 flex flex-wrap items-center gap-1.5"><PriorityIcon p={i.priority} />{i.labelIds.map((id) => b.labels.find((l) => l.id === id)).filter((l): l is Label => !!l).map((l) => <LabelChip key={l.id} l={l} />)}{i.estimate != null && <span className="rounded border border-line px-1.5 text-xs text-muted">{i.estimate}</span>}{i.dueDate && <span className="text-xs text-muted">{fmtDay(i.dueDate)}</span>}</div></li>; })}</ul></section>)}</div>
    {b.canWork && <p className="mt-2 text-xs text-muted">Drag a card to another column to change it. Keyboard users can open an issue and press S, P or A instead.</p>}</div>;
}

type MultiKey = "states" | "assignees" | "priorities" | "labels" | "projects" | "cycles";
function FilterBar({ f, setF, display, setDisplay, onSave, canSave, count }: { f: IssueFilter; setF: (f: IssueFilter) => void; display: Display; setDisplay: (d: Display) => void; onSave: () => void; canSave: boolean; count: number }) {
  const { b } = useTeam(), active = Object.entries(f).filter(([k, v]) => k !== "q" && (Array.isArray(v) ? v.length : !!v)).length;
  const toggle = (k: MultiKey, v: string | number) => { const cur = (f[k] ?? []) as (string | number)[]; setF({ ...f, [k]: cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v] }); };
  const menus: [string, MultiKey, [string | number, string][]][] = [
    ["Status", "states", b.states.map((s) => [s.id, s.name])], ["Assignee", "assignees", [...b.members.map((m) => [m.id, m.name] as [string, string]), ["none", "No assignee"]]], ["Priority", "priorities", [1, 2, 3, 4, 0].map((p) => [p, PRIORITY[p]!])],
    ["Label", "labels", b.labels.map((l) => [l.id, l.name])], ["Project", "projects", [...b.projects.map((p) => [p.id, p.name] as [string, string]), ["none", "No project"]]], ["Cycle", "cycles", [...b.cycles.filter((y) => y.phase !== "past").map((y) => [y.id, y.label] as [string, string]), ["none", "No cycle"]]],
  ];
  // On a phone each menu opens across the whole bar, so none of them runs off the side of the screen.
  return <div className="relative flex flex-wrap items-center gap-2">
    <label className="relative min-w-48 flex-1 sm:max-w-xs"><span className="sr-only">Filter issues</span><IconSearch size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden /><input id="issue-search" className="input min-h-10 pl-9" placeholder="Filter by title or ID" value={f.q ?? ""} onChange={(e) => setF({ ...f, q: e.target.value })} onKeyDown={(e) => { if (e.key === "Escape") (e.target as HTMLInputElement).blur(); }} /></label>
    {menus.map(([label, k, opts]) => opts.length > 0 && <Menu key={k} label={label} count={(f[k] as unknown[] | undefined)?.length ?? 0}>{opts.map(([v, l]) => <Check key={String(v)} label={l} checked={((f[k] ?? []) as (string | number)[]).includes(v)} onChange={() => toggle(k, v)} />)}</Menu>)}
    {active > 0 && <Button small kind="quiet" onClick={() => setF({ q: f.q })}><IconX size={14} aria-hidden />Clear filters</Button>}
    <span className="ml-auto flex items-center gap-1">
      <Menu label="Display" count={0} right>
        <div className="mb-3 flex gap-1" role="group" aria-label="Layout">{([["list", IconLayoutList], ["board", IconLayoutColumns]] as const).map(([l, I]) => <button key={l} aria-pressed={(display.layout ?? "list") === l} onClick={() => setDisplay({ ...display, layout: l })} className={cx("flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-lg border text-sm capitalize", (display.layout ?? "list") === l ? "border-ink bg-ink text-white" : "border-line")}><I size={16} aria-hidden />{l}</button>)}</div>
        <Field label="Group by" className="mb-3">{(p) => <Select {...p} value={display.group ?? "state"} onChange={(v) => setDisplay({ ...display, group: v as Grouping })} options={GROUPINGS.map((g) => [g, g === "none" ? "No grouping" : g === "state" ? "Status" : g[0]!.toUpperCase() + g.slice(1)] as const)} />}</Field>
        <Field label="Order by" className="mb-2">{(p) => <Select {...p} value={display.order ?? "priority"} onChange={(v) => setDisplay({ ...display, order: v as Ordering })} options={ORDERINGS.map((o) => [o, { manual: "Manual", priority: "Priority", updated: "Last updated", created: "Created", due: "Due date" }[o]] as const)} />}</Field>
        <Check label="Show sub-issues" checked={display.showSubIssues !== false} onChange={(v) => setDisplay({ ...display, showSubIssues: v })} />
        <Check label="Show completed and canceled" checked={!!f.showClosed} onChange={(v) => setF({ ...f, showClosed: v })} />
      </Menu>
      {canSave && <Button small kind="plain" onClick={onSave}>Save view</Button>}<span className="sr-only" aria-live="polite">{count} issues shown</span></span></div>;
}
export function Menu({ label, count, children, right }: { label: string; count: number; children: ReactNode; right?: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => { const close = (e: MouseEvent) => { if (ref.current?.open && !ref.current.contains(e.target as Node)) ref.current.open = false; }; addEventListener("click", close); return () => removeEventListener("click", close); }, []);
  return <details ref={ref} className="sm:relative"><summary className={cx("flex min-h-10 list-none items-center gap-1.5 rounded-lg border px-3 text-sm [&::-webkit-details-marker]:hidden", count ? "border-brand bg-brand-soft text-brand-ink" : "border-line bg-white hover:border-line-strong")}>{label}{count > 0 && <span className="tabular-nums">{count}</span>}</summary>
    <div className={cx("absolute inset-x-0 z-30 mt-1 max-h-80 overflow-y-auto overscroll-contain rounded-xl border border-line bg-white p-3 shadow-lg sm:inset-x-auto sm:w-64", right ? "sm:right-0" : "sm:left-0")}>{children}</div></details>;
}
function SaveView({ f, existing, onClose, onSaved }: { f: IssueFilter; existing?: View; onClose: () => void; onSaved: (id: string) => void }) {
  const { b, team } = useTeam(), mine = !!existing?.canEdit, [name, setName] = useState(mine ? existing!.name : ""), [shared, setShared] = useState(false);
  const save = useSend((over: boolean) => api<{ id: string }>(over ? `/tickets/teams/${team.id}/views/${existing!.id}` : `/tickets/teams/${team.id}/views`, { method: over ? "PUT" : "POST", body: { name, filters: f, shared: over ? existing!.shared : shared } }).then((r) => onSaved(r.id)), "View saved.");
  const drop = useSend(() => api(`/tickets/views/${existing!.id}`, { method: "DELETE" }).then(() => onSaved("active")), "View deleted.");
  return <Dialog title={mine ? `Update ${existing!.name}` : "Save as a view"} onClose={onClose}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(false, { onSuccess: onClose }); }}>
    <Field label="Name">{(p) => <input {...p} required maxLength={60} className="input" value={name} onChange={(e) => setName(e.target.value)} />}</Field>
    {b.canRun && <Check label="Share with the whole subteam" hint="Otherwise only you see it." checked={shared} onChange={setShared} />}
    <Actions>{mine && <Button kind="quiet" onClick={() => drop.mutate(undefined, { onSuccess: onClose })}>Delete view</Button>}{mine && <Button kind="plain" busy={save.isPending} onClick={() => save.mutate(true, { onSuccess: onClose })}>Update this view</Button>}<Button type="submit" busy={save.isPending}>Save as new</Button></Actions></form></Dialog>;
}

/* ---------- Quick changes from the keyboard ---------- */

type PickKind = "state" | "priority" | "assignee" | "labels" | "estimate";
const PICK_LABEL: Record<PickKind, string> = { state: "Status", priority: "Priority", assignee: "Assignee", labels: "Labels", estimate: "Estimate" };
const KEY_PICK: Record<string, PickKind> = { s: "state", p: "priority", a: "assignee", l: "labels", e: "estimate" };
function QuickPick({ kind, ids, onClose }: { kind: PickKind; ids: string[]; onClose: () => void }) {
  const { b, issues } = useTeam(), [q, setQ] = useState(""), [at, setAt] = useState(0), first = issues.find((i) => i.id === ids[0]);
  const opts: { v: unknown; label: string; icon?: ReactNode; on?: boolean }[] = kind === "state" ? b.states.map((s) => ({ v: s.id, label: s.name, icon: <StateIcon type={s.type} color={s.color} /> }))
    : kind === "priority" ? [0, 1, 2, 3, 4].map((p) => ({ v: p, label: PRIORITY[p]!, icon: <PriorityIcon p={p} /> }))
    : kind === "assignee" ? [{ v: null, label: "No assignee", icon: <Avatar name={null} size={18} /> }, ...b.members.map((m) => ({ v: m.id, label: m.name, icon: <Avatar name={m.name} size={18} /> }))]
    : kind === "estimate" ? [{ v: null, label: "No estimate" }, ...ESTIMATES.map((e) => ({ v: e, label: `${e} point${e === 1 ? "" : "s"}` }))]
    : b.labels.map((l) => ({ v: l.id, label: l.name, icon: <span className="size-2.5 rounded-full" style={{ background: l.color }} />, on: first?.labelIds.includes(l.id) }));
  const shown = opts.filter((o) => o.label.toLowerCase().includes(q.toLowerCase()));
  const choose = (o: (typeof opts)[number]) => {
    const field = { state: "stateId", priority: "priority", assignee: "assigneeMemberId", estimate: "estimate", labels: "labelIds" }[kind];
    const v = kind === "labels" ? (o.on ? (first?.labelIds ?? []).filter((x) => x !== o.v) : [...(first?.labelIds ?? []), o.v]) : o.v;
    void bulk(ids, { [field]: v }); onClose();
  };
  return <Dialog title={`${PICK_LABEL[kind]}${ids.length > 1 ? ` for ${ids.length} issues` : first ? ` for ${first.identifier}` : ""}`} onClose={onClose}>
    <input data-autofocus className="input mb-2" aria-label="Filter options" placeholder="Type to filter, Enter to choose" value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }} onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setAt((x) => Math.min(x + 1, shown.length - 1)); } if (e.key === "ArrowUp") { e.preventDefault(); setAt((x) => Math.max(x - 1, 0)); } if (e.key === "Enter" && shown[at]) { e.preventDefault(); choose(shown[at]!); } }} />
    <ul className="max-h-72 overflow-y-auto">{shown.map((o, n) => <li key={String(o.v)}><button onMouseEnter={() => setAt(n)} onClick={() => choose(o)} className={cx("flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm", n === at && "bg-alt")}>{o.icon}{o.label}{o.on && <span className="ml-auto text-xs text-muted">on</span>}</button></li>)}</ul></Dialog>;
}

/** Single-key shortcuts, ignored while typing in a field or when a dialog is open. */
export function useKeys(fn: (e: KeyboardEvent) => boolean) {
  const ref = useRef(fn);
  useEffect(() => { ref.current = fn; });
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || el.closest?.("input, textarea, select, [contenteditable]") || document.querySelector("dialog[open]")) return;
      if (ref.current(e)) e.preventDefault();
    };
    addEventListener("keydown", on); return () => removeEventListener("keydown", on);
  }, []);
}
function Shortcuts({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [["Ctrl K or ⌘K", "Search and commands"], ["C", "New issue"], ["J / K or arrows", "Move down and up"], ["Enter or O", "Open issue"], ["X", "Select"], ["S", "Change status"], ["P", "Change priority"], ["A", "Assign"], ["I", "Assign to me"], ["L", "Labels"], ["E", "Estimate"], ["/", "Filter"], ["Esc", "Clear selection, or leave an issue"]];
  return <Dialog title="Keyboard shortcuts" onClose={onClose}><dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">{rows.map(([k, v]) => <Fragment key={k}><dt><kbd className="rounded border border-line bg-alt px-1.5 py-0.5 text-xs">{k}</kbd></dt><dd>{v}</dd></Fragment>)}</dl></Dialog>;
}

/* ---------- New issue ---------- */

type PropVals = { stateId: string; priority: number; assigneeMemberId: string | null; estimate: number | null; dueDate: string | null; projectId: string | null; milestoneId: string | null; cycleId: string | null; labelIds: string[] };
export function NewIssue({ onClose, preset = {} }: { onClose: () => void; preset?: Partial<Issue> }) {
  const { b, team } = useTeam(), nav = useNavigate();
  const blank = { title: "", description: "", stateId: preset.stateId ?? "", priority: 0, assigneeMemberId: preset.assigneeMemberId ?? null, estimate: null as number | null, dueDate: null as string | null, projectId: preset.projectId ?? null, milestoneId: null as string | null, cycleId: preset.cycleId ?? null, labelIds: [] as string[], parentId: preset.parentId ?? null };
  const [v, set] = useState(blank), [more, setMore] = useState(false);
  const save = useSend(() => api<{ identifier: string }>(`/tickets/teams/${team.id}/issues`, { body: { ...v, stateId: v.stateId || null } }), (r: { identifier: string }) => `${r.identifier} created.`);
  const submit = () => { if (!v.title.trim()) return; save.mutate(undefined, { onSuccess: (r) => { if (more) set({ ...blank, projectId: v.projectId, cycleId: v.cycleId, stateId: v.stateId }); else { onClose(); if (!preset.parentId) nav(`/issue/${(r as { identifier: string }).identifier}`); } } }); };
  const tpl = (id: string) => { const x = b.templates.find((t) => t.id === id); if (x) set({ ...v, title: v.title || x.title, description: v.description || x.description, priority: x.priority, estimate: x.estimate, labelIds: x.labelIds }); };
  return <Dialog wide title={preset.parentId ? "New sub-issue" : `New ${team.key} issue`} onClose={onClose}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); submit(); }} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); submit(); } }}>
    {b.templates.length > 0 && <Field label="Template">{(p) => <Select {...p} value="" onChange={tpl} options={[["", "No template"], ...b.templates.map((t) => [t.id, t.name] as const)]} />}</Field>}
    <Field label="Title">{(p) => <input {...p} data-autofocus required maxLength={300} className="input text-lg" placeholder="Issue title" value={v.title} onChange={(e) => set({ ...v, title: e.target.value })} />}</Field>
    <Field label="Description" hint="Links and issue IDs become links.">{(p) => <textarea {...p} rows={5} maxLength={50000} className="input field-sizing-content min-h-28" value={v.description} onChange={(e) => set({ ...v, description: e.target.value })} />}</Field>
    <Props v={v} set={(x) => set({ ...v, ...x })} />
    {!b.canRun && !v.stateId && <p className="text-sm text-muted">It goes to Triage until a lead accepts it.</p>}
    <div className="flex flex-wrap items-center gap-3 border-t border-line pt-4"><Check label="Create more" checked={more} onChange={setMore} /><span className="ml-auto hidden text-xs text-muted sm:inline">Ctrl Enter to create</span><Button kind="plain" onClick={onClose}>Cancel</Button><Button type="submit" busy={save.isPending}>Create issue</Button></div></form></Dialog>;
}
/** The same property controls in the new-issue form and the issue's sidebar. */
function Props({ v, set, stacked, disabled }: { v: PropVals; set: (p: Partial<PropVals>) => void; stacked?: boolean; disabled?: boolean }) {
  const { b } = useTeam(), proj = b.projects.find((p) => p.id === v.projectId);
  const sel = (label: string, value: string, opts: (readonly [string, string])[], on: (x: string) => void) => <Field label={label}>{(p) => <Select {...p} disabled={disabled} value={value} onChange={on} options={opts} />}</Field>;
  return <div className={cx("grid gap-3", !stacked && "sm:grid-cols-3")}>
    {sel("Status", v.stateId, [...(stacked ? [] : [["", "Default (Triage or Todo)"] as const]), ...b.states.map((s) => [s.id, s.name] as const)], (x) => set({ stateId: x }))}
    {sel("Priority", String(v.priority), [0, 1, 2, 3, 4].map((p) => [String(p), PRIORITY[p]!] as const), (x) => set({ priority: Number(x) }))}
    {sel("Assignee", v.assigneeMemberId ?? "", [["", "No assignee"], ...b.members.map((m) => [m.id, m.name] as const)], (x) => set({ assigneeMemberId: x || null }))}
    {sel("Estimate", v.estimate == null ? "" : String(v.estimate), [["", "No estimate"], ...ESTIMATES.map((e) => [String(e), `${e} pt${e === 1 ? "" : "s"}`] as const)], (x) => set({ estimate: x === "" ? null : Number(x) }))}
    <Field label="Due date">{(p) => <input {...p} disabled={disabled} type="date" className="input" value={v.dueDate ?? ""} onChange={(e) => set({ dueDate: e.target.value || null })} />}</Field>
    {sel("Cycle", v.cycleId ?? "", [["", "No cycle"], ...b.cycles.filter((y) => y.phase !== "past" || y.id === v.cycleId).map((y) => [y.id, `${y.label}${y.phase === "current" ? " (current)" : ""}`] as const)], (x) => set({ cycleId: x || null }))}
    {sel("Project", v.projectId ?? "", [["", "No project"], ...b.projects.map((p) => [p.id, p.name] as const)], (x) => set({ projectId: x || null, milestoneId: null }))}
    {proj && proj.milestones.length > 0 && sel("Milestone", v.milestoneId ?? "", [["", "No milestone"], ...proj.milestones.map((m) => [m.id, m.name] as const)], (x) => set({ milestoneId: x || null }))}
    {b.labels.length > 0 && <fieldset className={stacked ? "" : "sm:col-span-3"} disabled={disabled}><legend className="mb-1.5 text-sm font-medium">Labels</legend><div className="flex flex-wrap gap-1.5">{b.labels.map((l) => { const on = v.labelIds.includes(l.id); return <button type="button" key={l.id} aria-pressed={on} onClick={() => set({ labelIds: on ? v.labelIds.filter((x) => x !== l.id) : [...v.labelIds, l.id] })} className={cx("inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm", on ? "border-ink bg-alt font-medium" : "border-line")}><span className="size-2 rounded-full" style={{ background: l.color }} aria-hidden />{l.name}</button>; })}</div></fieldset>}
  </div>;
}

/* ---------- One issue ---------- */

interface Detail {
  issue: Issue & { key: string; subteam: string; description: string; state: State; labels: Label[]; assignee: string | null; branch: string; linearUrl: string | null };
  parent: { id: string; identifier: string; title: string } | null; children: Issue[];
  relations: { id: string; kind: string; label: string; identifier: string; title: string; stateType: StateType }[];
  comments: { id: string; authorName: string; body: string; at: number; editedAt: number | null; canEdit: boolean; canDelete: boolean }[];
  activity: { id: string; actorName: string; field: string; fromText: string | null; toText: string | null; at: number }[];
  links: { id: string; kind: "github_pr" | "link"; url: string; title: string; state: string | null }[]; attachments: Attachment[]; canWork: boolean; canRun: boolean;
}
export function IssuePage() {
  const { ident } = useParams(), q = useApi<Detail>(`/tickets/issues/${ident}`), o = useOverview();
  const team = o.data?.teams.find((t) => t.id === q.data?.issue.subteamId), b = useApi<Bundle>(team ? `/tickets/teams/${team.id}` : null), issues = useApi<Issue[]>(team ? `/tickets/teams/${team.id}/issues` : null);
  return <Load q={q}>{(d) => <Load q={b}>{(bundle) => team ? <TeamContext value={{ team, b: bundle, issues: issues.data ?? [] }}><Palette team={team} /><IssueBody d={d} /></TeamContext> : null}</Load>}</Load>;
}
function IssueBody({ d }: { d: Detail }) {
  const { b } = useTeam(), i = d.issue, nav = useNavigate(), [title, setTitle] = useState(i.title), [desc, setDesc] = useState<string | null>(null), [sub, setSub] = useState(false), [pick, setPick] = useState<PickKind | null>(null);
  const patch = useSend((p: Record<string, unknown>) => api(`/tickets/issues/${i.id}`, { method: "PATCH", body: p }));
  const archive = useSend((a: boolean) => api(`/tickets/issues/${i.id}/archive`, { body: { archived: a } }), i.archivedAt ? "Restored." : "Archived.");
  useEffect(() => setTitle(i.title), [i.title]);
  useEffect(() => { document.title = `${i.identifier} ${i.title} · EWB Portal`; }, [i.identifier, i.title]);
  useKeys((e) => { if (e.key === "Escape") { nav(`/issues/${i.key}`); return true; } if (!d.canWork) return false; const k = KEY_PICK[e.key]; if (k) { setPick(k); return true; } if (e.key === "i" && b.me) { patch.mutate({ assigneeMemberId: b.me }); return true; } return false; });
  const vals: PropVals = { stateId: i.stateId, priority: i.priority, assigneeMemberId: i.assigneeMemberId, estimate: i.estimate, dueDate: i.dueDate, projectId: i.projectId, milestoneId: i.milestoneId, cycleId: i.cycleId, labelIds: i.labelIds };
  const saveDesc = () => patch.mutate({ description: desc }, { onSuccess: () => setDesc(null) });
  return <div className="space-y-6">
    <nav aria-label="Breadcrumb" className="-mt-4 flex flex-wrap items-center gap-2 text-sm text-muted"><Link className="hover:text-ink" to="/issues">Issues</Link>/<Link className="hover:text-ink" to={`/issues/${i.key}`}>{i.subteam}</Link>/{d.parent && <><Link className="hover:text-ink" to={`/issue/${d.parent.identifier}`}>{d.parent.identifier}</Link>/</>}<span className="text-ink">{i.identifier}</span>{i.archivedAt && <span className="font-medium text-warn">Archived</span>}</nav>
    <div className="grid gap-10 lg:grid-cols-[1fr_17rem]">
      <div className="min-w-0 space-y-8">
        {d.canWork ? <textarea aria-label="Title" rows={1} maxLength={300} className="field-sizing-content w-full resize-none rounded-lg bg-transparent font-display text-[2rem] leading-tight outline-none focus-visible:bg-white" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => { if (title.trim() && title !== i.title) patch.mutate({ title: title.trim() }); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLTextAreaElement).blur(); } }} />
          : <h1 className="text-[2rem]">{i.title}</h1>}
        {desc === null ? <div>{i.description ? <RichText text={i.description} keyName={i.key} /> : <p className="text-muted">No description.</p>}{d.canWork && <Button small kind="quiet" className="mt-2" onClick={() => setDesc(i.description)}>Edit description</Button>}</div>
          : <div><textarea data-autofocus aria-label="Description" rows={8} maxLength={50000} className="input field-sizing-content min-h-40" value={desc} onChange={(e) => setDesc(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) saveDesc(); }} /><Actions><Button kind="plain" onClick={() => setDesc(null)}>Cancel</Button><Button busy={patch.isPending} onClick={saveDesc}>Save</Button></Actions></div>}
        <Card title="Sub-issues" actions={d.canWork && <Button small kind="plain" onClick={() => setSub(true)}><IconPlus size={16} aria-hidden />Add sub-issue</Button>}>{d.children.length ? <><Bar value={Math.round((d.children.filter((c) => c.stateType === "completed").length / d.children.length) * 100)} label="Sub-issues done" /><ul className="mt-2">{d.children.map((c) => <IssueLine key={c.id} i={c} />)}</ul></> : <p className="text-sm text-muted">None yet. Break bigger work into sub-issues.</p>}</Card>
        <Relations d={d} />
        <Card title="Pull requests and links"><Links d={d} /></Card>
        <Files d={d} />
        <Timeline d={d} />
      </div>
      <aside className="space-y-5 lg:sticky lg:top-24 lg:self-start" aria-label="Properties">
        <Props stacked disabled={!d.canWork || patch.isPending} v={vals} set={(p) => patch.mutate(p)} />
        <Field label="Parent issue">{(p) => <ParentPicker {...p} current={d.parent?.identifier ?? ""} disabled={!d.canWork} onSet={(id) => patch.mutate({ parentId: id })} self={i.id} />}</Field>
        <div className="flex flex-col items-start border-t border-line pt-4">
          <Button small kind="quiet" onClick={() => copy(`${location.origin}/issue/${i.identifier}`, "Link")}><IconLink size={16} aria-hidden />Copy link</Button>
          <Button small kind="quiet" onClick={() => copy(i.branch, "Branch name")}><IconGitBranch size={16} aria-hidden />Copy git branch name</Button>
          <Button small kind="quiet" onClick={() => copy(i.identifier, "ID")}><IconCopy size={16} aria-hidden />Copy ID</Button>
          {i.linearUrl && <a className="link inline-flex min-h-9 items-center px-3 text-sm" href={i.linearUrl} target="_blank" rel="noreferrer">Open in Linear</a>}
          {d.canRun && d.canWork && <Button small kind="quiet" busy={archive.isPending} onClick={() => archive.mutate(!i.archivedAt)}>{i.archivedAt ? <><IconArrowBackUp size={16} aria-hidden />Restore</> : <><IconArchive size={16} aria-hidden />Archive</>}</Button>}
        </div>
        <p className="text-xs text-muted">Created by {i.creatorName} {fmt(i.createdAt)}. Updated {fmt(i.updatedAt)}.{i.completedAt ? ` Done ${fmt(i.completedAt)}.` : ""}</p>
        {d.canWork && <p className="text-xs text-muted">Press S, P, A, L or E to change status, priority, assignee, labels or estimate. I assigns it to you. Esc goes back.</p>}
      </aside></div>
    {sub && <NewIssue preset={{ parentId: i.id, projectId: i.projectId, cycleId: i.cycleId }} onClose={() => setSub(false)} />}
    {pick && <QuickPick kind={pick} ids={[i.id]} onClose={() => setPick(null)} />}</div>;
}
function ParentPicker({ current, onSet, disabled, self, id }: { id: string; current: string; onSet: (id: string | null) => void; disabled: boolean; self: string }) {
  const { issues } = useTeam(), [v, setV] = useState(current), list = `${id}-list`;
  useEffect(() => setV(current), [current]);
  const commit = () => { if (v === current) return; if (!v.trim()) return onSet(null); const hit = issues.find((x) => x.identifier.toLowerCase() === v.trim().toLowerCase()); if (!hit || hit.id === self) { toast("Type an issue ID from this subteam, like SWD-4.", true); setV(current); } else onSet(hit.id); };
  return <><input id={id} list={list} disabled={disabled} className="input" placeholder="None" value={v} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); }} /><datalist id={list}>{issues.filter((x) => x.id !== self).slice(0, 200).map((x) => <option key={x.id} value={x.identifier}>{x.title}</option>)}</datalist></>;
}
function Relations({ d }: { d: Detail }) {
  const [kind, setKind] = useState("blocks"), [to, setTo] = useState("");
  const add = useSend(() => api(`/tickets/issues/${d.issue.id}/relations`, { body: { to, kind } }), "Linked."), drop = useSend((id: string) => api(`/tickets/relations/${id}`, { method: "DELETE" }));
  if (!d.relations.length && !d.canWork) return null;
  return <Card title="Related issues">{d.relations.length > 0 && <ul className="mb-3">{d.relations.map((r) => <li key={r.id} className="flex min-h-11 items-center gap-3 border-t border-line text-sm"><span className="w-28 shrink-0 text-muted">{r.label}</span><StateIcon type={r.stateType} color={stateColor(r.stateType)} /><Link className="min-w-0 flex-1 truncate hover:underline" to={`/issue/${r.identifier}`}>{r.identifier} {r.title}</Link>{d.canWork && <button aria-label={`Remove link to ${r.identifier}`} className="grid size-9 place-items-center rounded text-muted hover:bg-alt" onClick={() => drop.mutate(r.id)}><IconX size={16} aria-hidden /></button>}</li>)}</ul>}
    {d.canWork && <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined, { onSuccess: () => setTo("") }); }}><Select aria-label="Relation" className="w-auto" value={kind} onChange={setKind} options={[["blocks", "Blocks"], ["blocked_by", "Blocked by"], ["related", "Related to"], ["duplicate", "Duplicate of"]]} /><input aria-label="Issue ID" className="input w-36" placeholder={`${d.issue.key}-1`} value={to} onChange={(e) => setTo(e.target.value)} required /><Button type="submit" kind="plain" busy={add.isPending}>Link</Button></form>}</Card>;
}
function Links({ d }: { d: Detail }) {
  const [url, setUrl] = useState(""), add = useSend(() => api(`/tickets/issues/${d.issue.id}/links`, { body: { url, title: "" } }), "Added."), drop = useSend((id: string) => api(`/tickets/links/${id}`, { method: "DELETE" }));
  return <>{d.links.length > 0 ? <ul className="mb-3">{d.links.map((l) => <li key={l.id} className="flex min-h-11 items-center gap-3 border-t border-line text-sm">{l.kind === "github_pr" ? <IconBrandGithub size={18} aria-hidden /> : <IconLink size={18} aria-hidden />}<a className="link min-w-0 flex-1 truncate" href={l.url} target="_blank" rel="noreferrer">{l.title}</a>{l.state && <span className={cx("text-xs font-medium capitalize", l.state === "merged" ? "text-good" : l.state === "closed" ? "text-bad" : "text-muted")}>{l.state}</span>}{d.canWork && <button aria-label={`Remove ${l.title}`} className="grid size-9 place-items-center rounded text-muted hover:bg-alt" onClick={() => drop.mutate(l.id)}><IconX size={16} aria-hidden /></button>}</li>)}</ul>
    : <p className="mb-3 text-sm text-muted">Put {d.issue.identifier} in a pull request's title or branch and it links here by itself, once a lead sets up the GitHub webhook.</p>}
    {d.canWork && <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined, { onSuccess: () => setUrl("") }); }}><input aria-label="Link" type="url" pattern="https://.*" required className="input" placeholder="https://github.com/…/pull/12" value={url} onChange={(e) => setUrl(e.target.value)} /><Button type="submit" kind="plain" busy={add.isPending}>Add</Button></form>}</>;
}
function Files({ d }: { d: Detail }) {
  const [edit, setEdit] = useState<Draft[] | null>(null), [busy, setBusy] = useState(false), save = useSend(() => api(`/tickets/issues/${d.issue.id}/attachments`, { method: "PUT", body: { attachments: toInput(edit ?? []) } }), "Saved.");
  if (!d.attachments.length && !d.canWork) return null;
  return <Card title="Files" actions={d.canWork && edit === null && <Button small kind="plain" onClick={() => setEdit(toDrafts(d.attachments))}>Edit files</Button>}>{edit === null ? (d.attachments.length ? <AttachList items={d.attachments} /> : <p className="text-sm text-muted">No files yet. Drawings, PDFs, photos and Drive links all work.</p>)
    : <><AttachEditor value={edit} onChange={setEdit} onBusy={setBusy} /><Actions><Button kind="plain" onClick={() => setEdit(null)}>Cancel</Button><Button disabled={busy} busy={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => setEdit(null) })}>Save files</Button></Actions></>}</Card>;
}
function Timeline({ d }: { d: Detail }) {
  const [text, setText] = useState(""), [edit, setEdit] = useState<{ id: string; body: string } | null>(null);
  const add = useSend(() => api(`/tickets/issues/${d.issue.id}/comments`, { body: { body: text } })), put = useSend(() => api(`/tickets/comments/${edit!.id}`, { method: "PUT", body: { body: edit!.body } })), drop = useSend((id: string) => api(`/tickets/comments/${id}`, { method: "DELETE" }));
  type C = Detail["comments"][number]; type A = Detail["activity"][number];
  const items: ({ at: number; c: C } | { at: number; a: A })[] = [...d.comments.map((c) => ({ at: c.at, c })), ...d.activity.map((a) => ({ at: a.at, a }))].sort((x, y) => x.at - y.at);
  const say = (a: A) => a.field === "created" ? `created the issue${a.toText ? ` in ${a.toText}` : ""}` : a.field === "archived" || a.field === "restored" ? `${a.field} the issue` : a.field === "description" ? "edited the description" : a.field === "relation" ? `linked: ${a.toText}` : a.field === "link" ? `added a link: ${a.toText}` : a.field === "priority" ? `set priority to ${PRIORITY[Number(a.toText)] ?? a.toText}` : a.toText == null ? `removed the ${a.field}` : `set ${a.field} to ${a.toText}`;
  const send = () => { if (text.trim()) add.mutate(undefined, { onSuccess: () => setText("") }); };
  return <Card title="Activity"><ol className="space-y-3">{items.map((x) => "c" in x ? <li key={x.c.id} className="rounded-xl border border-line bg-white p-4"><div className="mb-2 flex flex-wrap items-center gap-2 text-sm"><Avatar name={x.c.authorName} size={20} /><b>{x.c.authorName}</b><span className="text-muted">{fmt(x.c.at)}{x.c.editedAt ? " (edited)" : ""}</span><span className="ml-auto flex">{x.c.canEdit && <Button small kind="quiet" onClick={() => setEdit({ id: x.c.id, body: x.c.body })}>Edit</Button>}{x.c.canDelete && <Button small kind="quiet" onClick={() => drop.mutate(x.c.id)}>Delete</Button>}</span></div>
      {edit?.id === x.c.id ? <><textarea aria-label="Edit comment" className="input field-sizing-content min-h-20" value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} /><Actions><Button kind="plain" onClick={() => setEdit(null)}>Cancel</Button><Button busy={put.isPending} onClick={() => put.mutate(undefined, { onSuccess: () => setEdit(null) })}>Save</Button></Actions></> : <RichText text={x.c.body} keyName={d.issue.key} />}</li>
      : <li key={x.a.id} className="flex flex-wrap gap-x-1.5 pl-4 text-sm text-muted"><b className="font-medium text-ink">{x.a.actorName}</b>{say(x.a)}<span>· {fmt(x.a.at)}</span></li>)}</ol>
    {d.canWork && <form className="mt-4" onSubmit={(e) => { e.preventDefault(); send(); }}><label htmlFor="comment" className="sr-only">Leave a comment</label><textarea id="comment" rows={3} maxLength={20000} className="input field-sizing-content min-h-24" placeholder="Leave a comment. Ctrl Enter sends." value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); send(); } }} /><Actions><Button type="submit" busy={add.isPending} disabled={!text.trim()}>Comment</Button></Actions></form>}</Card>;
}

/* ---------- Command menu (Ctrl K / ⌘K) ---------- */

export function Palette({ team }: { team?: TeamSummary }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { const on = (e: KeyboardEvent) => { if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setOpen((x) => !x); } }; addEventListener("keydown", on); return () => removeEventListener("keydown", on); }, []);
  return <>{!team && <Button kind="plain" onClick={() => setOpen(true)}><IconSearch size={16} aria-hidden />Search<kbd className="ml-1 rounded border border-line px-1 text-xs">Ctrl K</kbd></Button>}{open && <PaletteDialog team={team} onClose={() => setOpen(false)} />}</>;
}
function PaletteDialog({ team, onClose }: { team?: TeamSummary; onClose: () => void }) {
  const nav = useNavigate(), o = useOverview(), ctx = useContext(TeamContext), [q, setQ] = useState(""), [dq, setDq] = useState(""), [at, setAt] = useState(0), [creating, setCreating] = useState(false);
  useEffect(() => { const t = setTimeout(() => setDq(q.trim()), 180); return () => clearTimeout(t); }, [q]);
  const found = useApi<(Issue & { key: string })[]>(dq.length >= 2 ? `/tickets/search?q=${encodeURIComponent(dq)}` : null);
  const base = team ? `/issues/${team.key ?? team.id}` : null;
  const cmds: { label: string; go: () => void; stay?: boolean }[] = [
    ...(ctx?.b.canWork ? [{ label: "Create new issue", go: () => setCreating(true), stay: true }] : []),
    { label: "Go to my issues", go: () => nav("/issues") },
    ...(base ? [["Issues", ""], ["Triage", "/triage"], ["Cycles", "/cycles"], ["Projects", "/projects"], ["Roadmap", "/roadmap"]].map(([l, p]) => ({ label: `Go to ${team!.name}: ${l}`, go: () => nav(`${base}${p}`) })) : []),
    ...(ctx?.b.cycles.filter((y) => y.phase === "current").map((y) => ({ label: `Go to the current cycle, ${y.label}`, go: () => nav(`/issues/cycle/${y.id}`) })) ?? []),
    ...(o.data?.teams.filter((t) => t.enabled && t.id !== team?.id).map((t) => ({ label: `Go to ${t.name} issues`, go: () => nav(`/issues/${t.key}`) })) ?? []),
  ].filter((c) => c.label.toLowerCase().includes(q.toLowerCase()));
  const local = ctx && dq ? ctx.issues.filter((i) => `${i.identifier} ${i.title}`.toLowerCase().includes(dq.toLowerCase())).slice(0, 8) : [];
  const hits = [...local, ...(found.data ?? []).filter((x) => !local.some((l) => l.id === x.id))].slice(0, 12);
  const rows = [...hits.map((i) => ({ label: `${i.identifier} ${i.title}`, go: () => nav(`/issue/${i.identifier}`), i, stay: false })), ...cmds.map((c) => ({ ...c, i: null as Issue | null }))];
  const run = (n: number) => { const r = rows[n]; if (!r) return; r.go(); if (!r.stay) onClose(); };
  if (creating && ctx) return <NewIssue onClose={onClose} />;
  return <Dialog title="Search and commands" onClose={onClose}><input data-autofocus className="input mb-2" role="combobox" aria-expanded aria-controls="palette-list" aria-activedescendant={rows.length ? `pal-${at}` : undefined} aria-label="Search issues or type a command" placeholder="Search issues or type a command" value={q} onChange={(e) => { setQ(e.target.value); setAt(0); }}
    onKeyDown={(e) => { if (e.key === "ArrowDown") { e.preventDefault(); setAt((x) => Math.min(x + 1, rows.length - 1)); } else if (e.key === "ArrowUp") { e.preventDefault(); setAt((x) => Math.max(x - 1, 0)); } else if (e.key === "Enter") { e.preventDefault(); run(at); } }} />
    <ul id="palette-list" role="listbox" aria-label="Results" className="max-h-96 overflow-y-auto">{rows.map((r, n) => <li key={r.label + n} id={`pal-${n}`} role="option" aria-selected={n === at}><button tabIndex={-1} onMouseEnter={() => setAt(n)} onClick={() => run(n)} className={cx("flex min-h-11 w-full items-center gap-2.5 rounded-lg px-3 text-left text-sm", n === at && "bg-alt")}>{r.i ? <StateIcon type={r.i.stateType} color={stateColor(r.i.stateType)} /> : <span aria-hidden className="w-4 text-center text-muted">›</span>}<span className="truncate">{r.label}</span></button></li>)}
      {!rows.length && <li className="px-3 py-4 text-sm text-muted">{dq.length < 2 ? "Type at least two letters." : "Nothing matches."}</li>}</ul></Dialog>;
}
