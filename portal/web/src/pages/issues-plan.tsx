import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { cycleStats, DEFAULT_STATES, LABEL_COLORS, PRIORITY, PROJECT_STATUS, PROJECT_STATUS_LABEL, type ProjectStatus, STATE_TYPE_LABEL, STATE_TYPES, type StateType } from "@shared/tickets.ts";
import { addDays, etDate, fmt, fmtDay, weekOf } from "@shared/time.ts";
import { api, useApi, useSend } from "../lib/api.ts";
import { Actions, Badge, Button, Card, Check, cx, Dialog, Empty, Field, Load, Notice, Select, Table, toast, useMe, useNow } from "../lib/ui.tsx";
import { Avatar, Bar, type Cycle, type Issue, IssuesBoard, type Project, StateIcon, TeamLayout, type Template, useTeam } from "./issues.tsx";

const pct = (l: Issue[]) => cycleStats(l).percent;
const dates = (a: number, b: number) => `${fmt(a, { month: "short", day: "numeric" })} to ${fmt(b, { month: "short", day: "numeric" })}`;

/* ---------- Cycles ---------- */

export function CyclesPage() { return <TeamLayout tab="/cycles"><Cycles /></TeamLayout>; }
function Cycles() {
  const { team, b, issues } = useTeam(), me = useMe(), [make, setMake] = useState(false);
  const plan = useSend(() => api<{ made: number }>(`/tickets/teams/${team.id}/cycles/plan`), (r: { made: number }) => `${r.made} cycles planned to the end of the semester.`);
  const lead = b.canRun && !me.readOnly;
  return <div className="space-y-6">
    <p className="max-w-2xl text-muted">Cycles are {b.cfg?.cycleWeeks === 1 ? "one-week" : `${b.cfg?.cycleWeeks}-week`} sprints, Monday to Sunday. Unfinished issues move to the next cycle by themselves when one ends.{b.cfg?.replacesDeliverables ? " Each cycle is also this subteam's graded weekly deliverable: members submit their cycle before it ends, and leads review it." : ""}</p>
    {lead && <div className="flex flex-wrap gap-2"><Button busy={plan.isPending} onClick={() => plan.mutate()}>Plan cycles to the end of the semester</Button><Button kind="plain" onClick={() => setMake(true)}>New cycle</Button></div>}
    {b.cycles.length ? <ul>{[...b.cycles].sort((x, y) => (x.phase === "current" ? -1 : y.phase === "current" ? 1 : x.phase === y.phase ? (x.phase === "past" ? y.number - x.number : x.number - y.number) : x.phase === "upcoming" ? -1 : 1)).map((y) => {
      const l = issues.filter((i) => i.cycleId === y.id), s = cycleStats(l);
      return <li key={y.id} className={cx("flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line py-4", y.phase === "past" && "opacity-75")}><div className="min-w-56 flex-1"><Link to={`/issues/${team.key}/cycles/${y.id}`} className="font-medium hover:underline">{y.label}</Link><p className="text-sm text-muted">{dates(y.startsAt, y.endsAt)}. {l.length} issue{l.length === 1 ? "" : "s"}{s.unit === "points" ? `, ${s.scope} points` : ""}.</p></div>
        {y.phase === "current" ? <Badge tone="brand">Current</Badge> : <span className="text-sm capitalize text-muted">{y.phase}</span>}{y.deliverableId && <span className="text-sm text-muted">Graded</span>}<Bar value={s.percent} label={`${y.label} done`} /></li>;
    })}</ul> : <Empty>No cycles yet.{lead ? " Plan them to the end of the semester in one go." : " Your leads plan them."}</Empty>}
    {make && <CycleForm onClose={() => setMake(false)} />}</div>;
}
function CycleForm({ c, onClose }: { c?: Cycle; onClose: () => void }) {
  const { team, b } = useTeam(), now = useNow(), [v, set] = useState({ name: c?.name ?? "", startWeek: weekOf(etDate(c?.startsAt ?? now)), weeks: c ? Math.round((c.endsAt - c.startsAt) / (7 * 864e5)) || 1 : b.cfg?.cycleWeeks ?? 1 });
  const save = useSend(() => api(c ? `/tickets/teams/${team.id}/cycles/${c.id}` : `/tickets/teams/${team.id}/cycles`, { method: c ? "PUT" : "POST", body: { ...v, name: v.name || null } }), "Cycle saved.");
  return <Dialog title={c ? `Edit ${c.label}` : "New cycle"} onClose={onClose}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: onClose }); }}>
    <Field label="Name (optional)" hint="Like “Site survey week”.">{(p) => <input {...p} maxLength={80} className="input" value={v.name} onChange={(e) => set({ ...v, name: e.target.value })} />}</Field>
    <Field label="Starts the week of" hint="Any day works. Cycles start on the Monday.">{(p) => <input {...p} type="date" required className="input" value={v.startWeek} onChange={(e) => set({ ...v, startWeek: e.target.value })} />}</Field>
    <Field label="Length">{(p) => <Select {...p} value={String(v.weeks)} onChange={(x) => set({ ...v, weeks: Number(x) })} options={[1, 2, 3, 4].map((n) => [String(n), `${n} week${n === 1 ? "" : "s"}`] as const)} />}</Field>
    <Actions><Button kind="plain" onClick={onClose}>Cancel</Button><Button type="submit" busy={save.isPending}>Save</Button></Actions></form></Dialog>;
}

interface CycleDetail {
  cycle: Cycle; subteam: { id: string; name: string }; key: string; graded: boolean; deliverableId: string | null;
  stats: ReturnType<typeof cycleStats>; burnUp: { day: number; scope: number | null; completed: number | null }[];
  people: { memberId: string | null; name: string; issues: Issue[]; stats: ReturnType<typeof cycleStats> }[];
  mine: { status: string; submittedAt: number | null; score: number | null; feedback: string | null } | null; expected: boolean;
  review: { memberId: string; name: string; canReview: boolean; status: string | null; score: number | null; submittedAt: number | null }[]; canManage: boolean;
}
/** From a deliverable or the command menu, which know the cycle but not the subteam. */
export function CycleRedirect() {
  const { id } = useParams(), q = useApi<CycleDetail>(`/tickets/cycles/${id}`), nav = useNavigate();
  useEffect(() => { if (q.data) nav(`/issues/${q.data.key}/cycles/${id}`, { replace: true }); }, [q.data, id, nav]);
  return <Load q={q}>{() => null}</Load>;
}
export function CyclePage() { return <TeamLayout tab="/cycles"><OneCycle /></TeamLayout>; }
function OneCycle() {
  const { id } = useParams(), q = useApi<CycleDetail>(`/tickets/cycles/${id}`), me = useMe(), [edit, setEdit] = useState(false);
  return <Load q={q}>{(d) => { const y = d.cycle; return <div className="space-y-10">
    <header className="flex flex-wrap items-end justify-between gap-4"><div><h2>{y.label}</h2><p className="mt-1 text-muted">{dates(y.startsAt, y.endsAt)}. {y.phase === "current" ? "Running now." : y.phase === "past" ? "Finished." : "Not started."}</p></div>{d.canManage && !me.readOnly && <Button kind="plain" onClick={() => setEdit(true)}>Edit cycle</Button>}</header>
    <div className="grid gap-8 md:grid-cols-[1fr_16rem]"><BurnUp d={d} /><dl className="grid grid-cols-2 gap-4 text-sm md:grid-cols-1">{[["Scope", d.stats.scope], ["Started", d.stats.started], ["Completed", d.stats.completed]].map(([k, v]) => <div key={k}><dt className="text-muted">{k}</dt><dd className="font-display text-3xl">{v}<span className="ml-1 font-sans text-sm text-muted">{d.stats.unit}</span></dd></div>)}<div><dt className="text-muted">Done</dt><dd className="font-display text-3xl">{d.stats.percent}%</dd></div></dl></div>
    {d.graded && <Grading d={d} />}
    <Card title="By person"><Table label="Work by person" head={["Person", "Issues", "Done", "Progress"]}>{d.people.map((p) => <tr key={p.memberId ?? "none"}><td className="cell"><span className="flex items-center gap-2"><Avatar name={p.memberId ? p.name : null} size={20} />{p.name}</span></td><td className="cell tabular-nums">{p.issues.length}</td><td className="cell tabular-nums">{p.issues.filter((i) => i.stateType === "completed").length}</td><td className="cell"><Bar value={pct(p.issues)} label={`${p.name} done`} /></td></tr>)}</Table></Card>
    <Card title="Issues in this cycle"><IssuesBoard fixed={{ cycles: [y.id], showClosed: true }} /></Card>
    {edit && <CycleForm c={y} onClose={() => setEdit(false)} />}</div>; }}</Load>;
}
function BurnUp({ d }: { d: CycleDetail }) {
  const W = 560, H = 180, pts = d.burnUp, n = Math.max(1, pts.length - 1), top = Math.max(1, ...pts.map((p) => p.scope ?? 0));
  const line = (k: "scope" | "completed") => pts.filter((p) => p[k] != null).map((p, i) => `${i ? "L" : "M"}${(p.day / n) * W},${H - ((p[k] ?? 0) / top) * H}`).join(" ");
  return <figure><svg viewBox={`-8 -8 ${W + 16} ${H + 30}`} className="w-full" role="img" aria-label={`Burn-up: ${d.stats.completed} of ${d.stats.scope} ${d.stats.unit} done`}>
    {[0, 0.5, 1].map((f) => <line key={f} x1={0} x2={W} y1={H - f * H} y2={H - f * H} stroke="#DDE4EF" />)}
    <path d={line("scope")} fill="none" stroke="#8492A8" strokeWidth="2" strokeDasharray="5 4" /><path d={line("completed")} fill="none" stroke="#1D73C6" strokeWidth="2.5" />
    {pts.map((p) => <text key={p.day} x={(p.day / n) * W} y={H + 20} textAnchor="middle" fontSize="11" fill="#4B607A">{fmt(d.cycle.startsAt + p.day * 864e5, { weekday: "narrow" })}</text>)}</svg>
    <figcaption className="mt-1 flex gap-4 text-xs text-muted"><span><span className="mr-1 inline-block h-0.5 w-4 bg-line-strong align-middle" />Scope</span><span><span className="mr-1 inline-block h-0.5 w-4 bg-brand align-middle" />Completed</span></figcaption></figure>;
}
/** The cycle as this week's deliverable: hand it in, or for leads, who has and how they scored. */
function Grading({ d }: { d: CycleDetail }) {
  const me = useMe(), [note, setNote] = useState(""), send = useSend(() => api(`/tickets/cycles/${d.cycle.id}/submit`, { body: { note } }), "Cycle submitted. Your lead will review it."), m = d.mine;
  return <div className="space-y-8">
    {d.expected && <Card title="Your cycle, for grading">{m?.status === "reviewed" ? <div className="space-y-2"><p><b>Score:</b> {m.score ?? "No score"}</p>{m.feedback && <p className="whitespace-pre-wrap">{m.feedback}</p>}</div>
      : <div className="max-w-2xl space-y-3"><p className="text-muted">{m?.submittedAt ? `Submitted ${fmt(m.submittedAt)}. You can submit again before your lead reviews it, and it'll use your issues as they are then.` : `Due ${fmt(d.cycle.endsAt)}. Submitting sends your lead a snapshot of the issues assigned to you in this cycle, with what's done and what's still open.`}</p>
        {!me.readOnly && <><Field label="Anything your lead should know (optional)">{(p) => <textarea {...p} rows={3} maxLength={5000} className="input" value={note} onChange={(e) => setNote(e.target.value)} />}</Field><Button busy={send.isPending} onClick={() => send.mutate()}>{m?.submittedAt ? "Submit again" : "Submit cycle"}</Button></>}</div>}</Card>}
    {d.review.length > 0 && <Card title="Grading" actions={d.deliverableId && <Link className="link text-sm" to={`/work/${d.deliverableId}`}>Open the deliverable to review</Link>}><Table label="Cycle submissions" head={["Name", "Submitted", "Score"]}>{d.review.map((r) => <tr key={r.memberId}><td className="cell font-medium">{r.name}</td><td className="cell">{r.submittedAt ? fmt(r.submittedAt) : <span className={d.cycle.phase === "past" ? "font-medium text-bad" : "text-muted"}>{d.cycle.phase === "past" ? "Missing" : "Not yet"}</span>}</td><td className="cell tabular-nums">{r.status === "reviewed" ? r.score ?? "No score" : r.status === "submitted" ? <Badge tone="brand">Needs review</Badge> : ""}</td></tr>)}</Table></Card>}</div>;
}

/* ---------- Projects and the roadmap ---------- */

export function ProjectsPage() { return <TeamLayout tab="/projects"><Projects /></TeamLayout>; }
function Projects() {
  const { team, b, issues } = useTeam(), [make, setMake] = useState(false), lead = (id: string | null) => b.members.find((m) => m.id === id)?.name ?? null;
  return <div className="space-y-6">{b.canWork && <Button onClick={() => setMake(true)}>New project</Button>}
    {b.projects.length ? <ul>{b.projects.map((p) => { const l = issues.filter((i) => i.projectId === p.id); return <li key={p.id} className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-line py-4"><div className="min-w-56 flex-1"><Link to={`/issues/${team.key}/projects/${p.id}`} className="font-medium hover:underline">{p.name}</Link><p className="text-sm text-muted">{PROJECT_STATUS_LABEL[p.status]}{p.targetDate ? `, target ${fmtDay(p.targetDate)}` : ""}. {l.length} issue{l.length === 1 ? "" : "s"}.</p></div><Avatar name={lead(p.leadMemberId)} /><Bar value={pct(l)} label={`${p.name} done`} /></li>; })}</ul>
      : <Empty>No projects yet. A project groups issues toward one outcome, like “Leach field design”.</Empty>}
    {make && <ProjectForm onClose={() => setMake(false)} />}</div>;
}
function ProjectForm({ p, onClose }: { p?: Project; onClose: () => void }) {
  const { team, b } = useTeam(), nav = useNavigate();
  const [v, set] = useState({ name: p?.name ?? "", description: p?.description ?? "", status: p?.status ?? ("planned" as ProjectStatus), leadMemberId: p?.leadMemberId ?? null as string | null, startDate: p?.startDate ?? "", targetDate: p?.targetDate ?? "", milestones: (p?.milestones ?? []).map((m) => ({ id: m.id as string | undefined, name: m.name, targetDate: m.targetDate ?? "" })) });
  const save = useSend(() => api<{ id: string }>(p ? `/tickets/teams/${team.id}/projects/${p.id}` : `/tickets/teams/${team.id}/projects`, { method: p ? "PUT" : "POST", body: { ...v, startDate: v.startDate || null, targetDate: v.targetDate || null, milestones: v.milestones.map((m) => ({ ...m, targetDate: m.targetDate || null })) } }), "Project saved.");
  return <Dialog wide title={p ? `Edit ${p.name}` : "New project"} onClose={onClose}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: (r) => { onClose(); if (!p) nav(`/issues/${team.key}/projects/${(r as { id: string }).id}`); } }); }}>
    <Field label="Name">{(f) => <input {...f} required maxLength={120} className="input" value={v.name} onChange={(e) => set({ ...v, name: e.target.value })} />}</Field>
    <Field label="Description">{(f) => <textarea {...f} rows={4} maxLength={20000} className="input field-sizing-content min-h-24" value={v.description} onChange={(e) => set({ ...v, description: e.target.value })} />}</Field>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Status">{(f) => <Select {...f} value={v.status} onChange={(x) => set({ ...v, status: x as ProjectStatus })} options={PROJECT_STATUS.map((s) => [s, PROJECT_STATUS_LABEL[s]] as const)} />}</Field>
      <Field label="Lead">{(f) => <Select {...f} value={v.leadMemberId ?? ""} onChange={(x) => set({ ...v, leadMemberId: x || null })} options={[["", "No lead"], ...b.members.map((m) => [m.id, m.name] as const)]} />}</Field>
      <Field label="Start date">{(f) => <input {...f} type="date" className="input" value={v.startDate} onChange={(e) => set({ ...v, startDate: e.target.value })} />}</Field>
      <Field label="Target date">{(f) => <input {...f} type="date" className="input" value={v.targetDate} onChange={(e) => set({ ...v, targetDate: e.target.value })} />}</Field></div>
    <fieldset><legend className="mb-2 text-sm font-medium">Milestones</legend>{v.milestones.map((m, n) => <div key={n} className="mb-2 flex gap-2"><input aria-label={`Milestone ${n + 1} name`} required maxLength={120} className="input" value={m.name} onChange={(e) => set({ ...v, milestones: v.milestones.map((x, k) => (k === n ? { ...x, name: e.target.value } : x)) })} /><input aria-label={`Milestone ${n + 1} date`} type="date" className="input w-44" value={m.targetDate} onChange={(e) => set({ ...v, milestones: v.milestones.map((x, k) => (k === n ? { ...x, targetDate: e.target.value } : x)) })} /><Button kind="quiet" aria-label={`Remove milestone ${n + 1}`} onClick={() => set({ ...v, milestones: v.milestones.filter((_, k) => k !== n) })}>Remove</Button></div>)}
      <Button small kind="plain" onClick={() => set({ ...v, milestones: [...v.milestones, { id: undefined, name: "", targetDate: "" }] })}>Add milestone</Button></fieldset>
    <Actions><Button kind="plain" onClick={onClose}>Cancel</Button><Button type="submit" busy={save.isPending}>Save</Button></Actions></form></Dialog>;
}
export function ProjectPage() { return <TeamLayout tab="/projects"><OneProject /></TeamLayout>; }
function OneProject() {
  const { pid } = useParams(), { team, b, issues } = useTeam(), p = b.projects.find((x) => x.id === pid), nav = useNavigate(), [edit, setEdit] = useState(false), [drop, setDrop] = useState(false);
  const del = useSend(() => api(`/tickets/teams/${team.id}/projects/${pid}`, { method: "DELETE" }), "Project deleted. Its issues are kept.");
  if (!p) return <Empty>That project doesn't exist. <Link className="link" to={`/issues/${team.key}/projects`}>All projects</Link></Empty>;
  const l = issues.filter((i) => i.projectId === p.id), lead = b.members.find((m) => m.id === p.leadMemberId)?.name;
  return <div className="space-y-10">
    <header className="flex flex-wrap items-end justify-between gap-4"><div><h2>{p.name}</h2><p className="mt-1 text-muted">{PROJECT_STATUS_LABEL[p.status]}{lead ? `, led by ${lead}` : ""}{p.startDate ? `. ${fmtDay(p.startDate)}` : ""}{p.targetDate ? ` to ${fmtDay(p.targetDate)}` : ""}.</p></div><div className="flex items-center gap-3"><Bar value={pct(l)} label="Project done" />{b.canWork && <Button kind="plain" onClick={() => setEdit(true)}>Edit</Button>}{b.canRun && <Button kind="quiet" onClick={() => setDrop(true)}>Delete</Button>}</div></header>
    {p.description && <p className="max-w-prose whitespace-pre-wrap">{p.description}</p>}
    {p.milestones.length > 0 && <Card title="Milestones"><ul>{p.milestones.map((m) => { const ml = l.filter((i) => i.milestoneId === m.id); return <li key={m.id} className="flex flex-wrap items-center gap-x-6 gap-y-1 border-t border-line py-3"><span className="min-w-48 flex-1 font-medium">{m.name}</span><span className="text-sm text-muted">{m.targetDate ? fmtDay(m.targetDate) : "No date"}, {ml.length} issue{ml.length === 1 ? "" : "s"}</span><Bar value={pct(ml)} label={`${m.name} done`} /></li>; })}</ul></Card>}
    <Card title="Issues"><IssuesBoard fixed={{ projects: [p.id], showClosed: true }} /></Card>
    {edit && <ProjectForm p={p} onClose={() => setEdit(false)} />}
    {drop && <Dialog title={`Delete ${p.name}?`} onClose={() => setDrop(false)}><p>Its {l.length} issues stay, without a project.</p><Actions><Button kind="plain" onClick={() => setDrop(false)}>Keep</Button><Button kind="danger" busy={del.isPending} onClick={() => del.mutate(undefined, { onSuccess: () => nav(`/issues/${team.key}/projects`) })}>Delete</Button></Actions></Dialog>}</div>;
}

export function RoadmapPage() { return <TeamLayout tab="/roadmap"><Roadmap /></TeamLayout>; }
function Roadmap() {
  const { team, b, issues } = useTeam(), me = useMe(), now = useNow();
  const dated = b.projects.filter((p) => p.startDate || p.targetDate), undated = b.projects.filter((p) => !p.startDate && !p.targetDate);
  const from = [me.semester.startsOn, ...dated.map((p) => p.startDate ?? p.targetDate!)].sort()[0]!, to = [me.semester.endsOn, ...dated.map((p) => p.targetDate ?? p.startDate!)].sort().at(-1)!;
  const span = Math.max(1, Date.parse(to) - Date.parse(from)), x = (d: string) => ((Date.parse(d) - Date.parse(from)) / span) * 100;
  const months = useMemo(() => { const out: string[] = []; for (let d = `${from.slice(0, 7)}-01`; d <= to; d = addDays(d, 32).slice(0, 7) + "-01") if (d >= from) out.push(d); return out; }, [from, to]);
  const todayX = x(etDate(now));
  if (!b.projects.length) return <Empty>The roadmap shows projects on a timeline. <Link className="link" to={`/issues/${team.key}/projects`}>Make a project</Link> with a start and target date.</Empty>;
  return <div className="space-y-6"><div className="overflow-x-auto"><div className="relative min-w-[40rem] pb-2">
    <div className="relative mb-2 h-6 border-b border-line text-xs text-muted">{months.map((m) => <span key={m} className="absolute top-0 -translate-x-1/2" style={{ left: `${x(m)}%` }}>{new Date(`${m}T12:00:00Z`).toLocaleString("en-US", { month: "short", timeZone: "UTC" })}</span>)}</div>
    {todayX >= 0 && todayX <= 100 && <div className="absolute bottom-0 top-6 w-px bg-bad" style={{ left: `${todayX}%` }} aria-hidden><span className="absolute -top-5 -translate-x-1/2 text-[11px] font-medium text-bad">Today</span></div>}
    <ul className="space-y-2">{dated.map((p) => { const a = x(p.startDate ?? p.targetDate!), z = x(p.targetDate ?? p.startDate!), l = issues.filter((i) => i.projectId === p.id); return <li key={p.id} className="relative h-10"><Link to={`/issues/${team.key}/projects/${p.id}`} className="absolute flex h-10 items-center overflow-hidden rounded-lg bg-brand-soft px-3 text-sm font-medium text-brand-ink ring-1 ring-brand/30 hover:ring-brand" style={{ left: `${a}%`, width: `max(${z - a}%, 9rem)` }} title={`${p.name}: ${pct(l)}% done`}><span className="absolute inset-y-0 left-0 bg-brand/15" style={{ width: `${pct(l)}%` }} aria-hidden /><span className="relative truncate">{p.name} · {pct(l)}%</span></Link></li>; })}</ul></div></div>
    {undated.length > 0 && <p className="text-sm text-muted">Without dates, so not shown: {undated.map((p, n) => <span key={p.id}>{n ? ", " : ""}<Link className="link" to={`/issues/${team.key}/projects/${p.id}`}>{p.name}</Link></span>)}.</p>}</div>;
}

/* ---------- Settings ---------- */

export function SettingsPage() { return <TeamLayout tab="/settings"><Settings /></TeamLayout>; }
function Settings() {
  const { b } = useTeam();
  if (!b.canRun) return <Empty>Only this subteam's leads change its settings.</Empty>;
  return <div className="space-y-12"><General />{b.cfg && <><States /><Labels /><Templates /><LinearImport /><Webhooks /></>}</div>;
}
function General() {
  const { team, b } = useTeam(), c = b.cfg, guess = team.name.split(/\s+/).map((w) => w[0]).join("").toUpperCase().padEnd(3, team.name.replace(/\W/g, "").toUpperCase().slice(1, 3)).slice(0, 3);
  const [v, set] = useState({ key: c?.key ?? guess, enabled: c?.enabled ?? true, replacesDeliverables: c?.replacesDeliverables ?? false, cycleWeeks: c?.cycleWeeks ?? 1, cyclePoints: c?.cyclePoints ?? 10 }), nav = useNavigate();
  const save = useSend(() => api(`/tickets/teams/${team.id}/settings`, { method: "PUT", body: v }), "Settings saved.");
  return <Card title="Issue tracker"><form className="max-w-2xl space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: () => { if (v.key !== team.key) nav(`/issues/${v.key}/settings`, { replace: true }); } }); }}>
    <Check label="Turn on the issue tracker for this subteam" hint="Everyone on the subteam can create and work on issues. Advisors can read them." checked={v.enabled} onChange={(x) => set({ ...v, enabled: x })} />
    <Field label="Issue key" hint="2 to 7 capital letters or digits. Issues are numbered KEY-1, KEY-2, and so on.">{(p) => <input {...p} required pattern="[A-Z][A-Z0-9]{1,6}" maxLength={7} className="input w-40 uppercase" value={v.key} onChange={(e) => set({ ...v, key: e.target.value.toUpperCase() })} />}</Field>
    <Field label="Cycle length">{(p) => <Select {...p} className="w-48" value={String(v.cycleWeeks)} onChange={(x) => set({ ...v, cycleWeeks: Number(x) })} options={[1, 2, 3, 4].map((n) => [String(n), `${n} week${n === 1 ? "" : "s"}`] as const)} />}</Field>
    <Check label="Cycles replace weekly deliverables" hint="Each current and upcoming cycle gets a weekly deliverable. Members submit their cycle instead of uploading work, and you review and score it on the Review page, so grades work as before. Past deliverables are never changed." checked={v.replacesDeliverables} onChange={(x) => set({ ...v, replacesDeliverables: x })} />
    {v.replacesDeliverables && <Field label="Points for each cycle" hint="Matches what your weekly deliverables were worth.">{(p) => <input {...p} type="number" min={0} max={1000} step={0.5} className="input w-32" value={v.cyclePoints} onChange={(e) => set({ ...v, cyclePoints: Number(e.target.value) })} />}</Field>}
    {c && c.replacesDeliverables && !v.replacesDeliverables && <Notice tone="warn">Upcoming cycle deliverables that nobody has submitted will be hidden. Anything already submitted stays, with its score.</Notice>}
    <Actions><Button type="submit" busy={save.isPending}>{c ? "Save" : "Set up the tracker"}</Button></Actions></form></Card>;
}
function States() {
  const { team, b } = useTeam(), [list, setList] = useState(b.states.map(({ id, name, type, color }) => ({ id: id as string | undefined, name, type, color })));
  const save = useSend(() => api(`/tickets/teams/${team.id}/states`, { method: "PUT", body: { states: list } }), "Statuses saved.");
  const move = (n: number, d: number) => { const l = [...list], [x] = l.splice(n, 1); l.splice(n + d, 0, x!); setList(l); };
  return <Card title="Statuses"><p className="mb-4 max-w-2xl text-sm text-muted">The workflow issues move through. Each status has a type, which decides what counts as started or done. Keep at least one of each type except Triage.</p>
    <ul className="max-w-3xl">{list.map((s, n) => <li key={s.id ?? n} className="flex flex-wrap items-center gap-2 border-t border-line py-2"><StateIcon type={s.type} color={s.color} /><input aria-label="Status name" required maxLength={40} className="input min-h-10 w-44" value={s.name} onChange={(e) => setList(list.map((x, k) => (k === n ? { ...x, name: e.target.value } : x)))} /><Select aria-label="Type" className="min-h-10 w-36" value={s.type} onChange={(t) => setList(list.map((x, k) => (k === n ? { ...x, type: t as StateType } : x)))} options={STATE_TYPES.map((t) => [t, STATE_TYPE_LABEL[t]] as const)} /><input aria-label="Color" type="color" className="h-10 w-12 rounded border border-line" value={s.color} onChange={(e) => setList(list.map((x, k) => (k === n ? { ...x, color: e.target.value } : x)))} />
      <Button small kind="quiet" aria-label="Move up" disabled={!n} onClick={() => move(n, -1)}>↑</Button><Button small kind="quiet" aria-label="Move down" disabled={n === list.length - 1} onClick={() => move(n, 1)}>↓</Button><Button small kind="quiet" onClick={() => setList(list.filter((_, k) => k !== n))}>Remove</Button></li>)}</ul>
    <div className="mt-3 flex flex-wrap gap-2"><Button small kind="plain" onClick={() => setList([...list, { id: undefined, name: "New status", type: "started", color: DEFAULT_STATES[3]!.color }])}>Add status</Button><Button small busy={save.isPending} onClick={() => save.mutate()}>Save statuses</Button></div></Card>;
}
function Labels() {
  const { team, b } = useTeam(), [name, setName] = useState(""), [color, setColor] = useState(LABEL_COLORS[0]!);
  const add = useSend(() => api(`/tickets/teams/${team.id}/labels`, { body: { name, color } }), "Label added."), put = useSend((l: { id: string; name: string; color: string }) => api(`/tickets/teams/${team.id}/labels/${l.id}`, { method: "PUT", body: { name: l.name, color: l.color } }), "Saved."), drop = useSend((id: string) => api(`/tickets/teams/${team.id}/labels/${id}`, { method: "DELETE" }), "Label removed.");
  return <Card title="Labels"><ul className="mb-3 max-w-2xl">{b.labels.map((l) => <li key={l.id} className="flex items-center gap-2 border-t border-line py-2"><input aria-label={`${l.name} color`} type="color" className="h-9 w-10 rounded border border-line" defaultValue={l.color} onBlur={(e) => e.target.value !== l.color && put.mutate({ ...l, color: e.target.value })} /><input aria-label="Label name" className="input min-h-9 flex-1" defaultValue={l.name} onBlur={(e) => e.target.value.trim() && e.target.value !== l.name && put.mutate({ ...l, name: e.target.value.trim() })} /><Button small kind="quiet" onClick={() => drop.mutate(l.id)}>Remove</Button></li>)}</ul>
    <form className="flex max-w-2xl gap-2" onSubmit={(e) => { e.preventDefault(); add.mutate(undefined, { onSuccess: () => setName("") }); }}><input aria-label="New label color" type="color" className="h-11 w-12 rounded border border-line" value={color} onChange={(e) => setColor(e.target.value)} /><input aria-label="New label name" required maxLength={40} className="input" placeholder="Like “Hydraulics” or “Bug”" value={name} onChange={(e) => setName(e.target.value)} /><Button type="submit" kind="plain" busy={add.isPending}>Add</Button></form></Card>;
}
function Templates() {
  const { team, b } = useTeam(), [edit, setEdit] = useState<Partial<Template> | null>(null), drop = useSend((id: string) => api(`/tickets/teams/${team.id}/templates/${id}`, { method: "DELETE" }), "Template removed.");
  const save = useSend(() => api(edit?.id ? `/tickets/teams/${team.id}/templates/${edit.id}` : `/tickets/teams/${team.id}/templates`, { method: edit?.id ? "PUT" : "POST", body: { name: edit?.name ?? "", title: edit?.title ?? "", description: edit?.description ?? "", priority: edit?.priority ?? 0, estimate: edit?.estimate ?? null, labelIds: edit?.labelIds ?? [] } }), "Template saved.");
  return <Card title="Issue templates" actions={<Button small kind="plain" onClick={() => setEdit({})}>New template</Button>}>{b.templates.length ? <ul className="max-w-2xl">{b.templates.map((t) => <li key={t.id} className="flex items-center gap-2 border-t border-line py-2"><span className="flex-1 font-medium">{t.name}</span><Button small kind="quiet" onClick={() => setEdit(t)}>Edit</Button><Button small kind="quiet" onClick={() => drop.mutate(t.id)}>Remove</Button></li>)}</ul> : <p className="text-sm text-muted">Templates fill in a new issue, like a bug report or a design review checklist.</p>}
    {edit && <Dialog wide title={edit.id ? `Edit ${edit.name}` : "New template"} onClose={() => setEdit(null)}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: () => setEdit(null) }); }}>
      <Field label="Template name">{(p) => <input {...p} required maxLength={80} className="input" value={edit.name ?? ""} onChange={(e) => setEdit({ ...edit, name: e.target.value })} />}</Field>
      <Field label="Issue title">{(p) => <input {...p} maxLength={300} className="input" value={edit.title ?? ""} onChange={(e) => setEdit({ ...edit, title: e.target.value })} />}</Field>
      <Field label="Description">{(p) => <textarea {...p} rows={6} maxLength={20000} className="input" value={edit.description ?? ""} onChange={(e) => setEdit({ ...edit, description: e.target.value })} />}</Field>
      <Field label="Priority">{(p) => <Select {...p} value={String(edit.priority ?? 0)} onChange={(x) => setEdit({ ...edit, priority: Number(x) })} options={[0, 1, 2, 3, 4].map((n) => [String(n), PRIORITY[n]!] as const)} />}</Field>
      {b.labels.length > 0 && <fieldset><legend className="mb-1 text-sm font-medium">Labels</legend>{b.labels.map((l) => <Check key={l.id} label={l.name} checked={(edit.labelIds ?? []).includes(l.id)} onChange={(on) => setEdit({ ...edit, labelIds: on ? [...(edit.labelIds ?? []), l.id] : (edit.labelIds ?? []).filter((x) => x !== l.id) })} />)}</fieldset>}
      <Actions><Button kind="plain" onClick={() => setEdit(null)}>Cancel</Button><Button type="submit" busy={save.isPending}>Save</Button></Actions></form></Dialog>}</Card>;
}

/** Brings a team's work across from Linear, a page at a time so no request runs long. The key goes to the server for this import only and isn't saved. */
function LinearImport() {
  const { team } = useTeam(), [key, setKey] = useState(""), [teams, setTeams] = useState<{ id: string; key: string; name: string }[] | null>(null), [pick, setPick] = useState(""), [busy, setBusy] = useState(false), [done, setDone] = useState<number | null>(null), [err, setErr] = useState("");
  const find = async () => { setErr(""); setBusy(true); try { const r = await api<{ teams: { id: string; key: string; name: string }[] }>(`/tickets/teams/${team.id}/import/linear`, { body: { apiKey: key, linearTeamId: null } }); setTeams(r.teams); setPick(r.teams[0]?.id ?? ""); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); } };
  const run = async () => {
    setErr(""); setBusy(true); setDone(0);
    let cursor: string | null = null, n = 0;
    try { do { const r: { imported: number; cursor: string | null } = await api(`/tickets/teams/${team.id}/import/linear`, { body: { apiKey: key, linearTeamId: pick, cursor } }); n += r.imported; setDone(n); cursor = r.cursor; } while (cursor);
      setKey(""); toast(`Imported ${n} issues from Linear.`); const { client } = await import("../lib/api.ts"); await client.invalidateQueries(); }
    catch (e) { setErr(`${(e as Error).message} ${n} issues came across before it stopped. Running the import again picks up where it left off, without making duplicates.`); } finally { setBusy(false); }
  };
  return <Card title="Import from Linear"><div className="max-w-2xl space-y-4"><p className="text-sm text-muted">Brings this subteam's Linear issues here with their statuses, labels, projects, cycles, sub-issues and comments. People are matched by their Cornell email. Running it again updates what's here instead of duplicating it.</p>
    <Field label="Linear personal API key" hint="In Linear: Settings, then Security & access, then Personal API keys. Read access is enough. The portal uses it for this import and doesn't keep it.">{(p) => <input {...p} type="password" autoComplete="off" className="input" value={key} onChange={(e) => { setKey(e.target.value); setTeams(null); }} />}</Field>
    {!teams ? <Button kind="plain" disabled={!key} busy={busy} onClick={find}>Find my Linear teams</Button> : <><Field label="Linear team">{(p) => <Select {...p} value={pick} onChange={setPick} options={teams.map((t) => [t.id, `${t.name} (${t.key})`] as const)} />}</Field><Button disabled={!pick} busy={busy} onClick={run}>Import</Button></>}
    {done != null && <p role="status" className="text-sm">{busy ? `Importing… ${done} issues so far.` : `${done} issues imported.`}</p>}{err && <Notice tone="bad">{err}</Notice>}</div></Card>;
}
function Webhooks() {
  const { team, b } = useTeam(), [lin, setLin] = useState(""), [shown, setShown] = useState<{ secret: string; path: string } | null>(null);
  const setLinear = useSend((secret: string | null) => api(`/tickets/teams/${team.id}/webhooks/linear`, { method: "PUT", body: { secret, linearTeamId: null } }), "Saved."), gh = useSend((on: boolean) => api<{ secret: string | null; path: string }>(`/tickets/teams/${team.id}/webhooks/github`, { method: "PUT", body: { secret: on ? "" : null } }).then((r) => { if (r.secret) setShown({ secret: r.secret, path: r.path }); }), "Saved.");
  const url = (k: string) => `${location.origin}/api/hooks/${k}/${team.id}`;
  return <Card title="Keep in sync"><div className="max-w-2xl space-y-8">
    <section className="space-y-3"><h3>Linear, live</h3><p className="text-sm text-muted">If the subteam keeps working in Linear, a webhook copies every issue and comment change here as it happens. In Linear, open Settings, then API, then Webhooks, and add one with this URL for Issues and Comments. Then paste its signing secret below.{b.cfg?.linearTeamId ? "" : " Run the import above first, so the portal knows which Linear team to follow."}</p>
      <p className="rounded-lg bg-alt px-3 py-2 font-mono text-xs break-all">{url("linear")}</p>
      {b.cfg?.linearWebhook ? <div className="flex items-center gap-3"><Badge tone="good">On</Badge><Button small kind="quiet" onClick={() => setLinear.mutate(null)}>Turn off</Button></div>
        : <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setLinear.mutate(lin, { onSuccess: () => setLin("") }); }}><input aria-label="Linear signing secret" type="password" autoComplete="off" required className="input" placeholder="Linear's signing secret" value={lin} onChange={(e) => setLin(e.target.value)} /><Button type="submit" kind="plain" busy={setLinear.isPending}>Save</Button></form>}</section>
    <section className="space-y-3"><h3>GitHub pull requests</h3><p className="text-sm text-muted">A pull request with an issue ID ({team.key}-12) in its title, description or branch links to that issue, moves it to In Review when it opens, and to Done when it merges. In the GitHub repo, open Settings, then Webhooks, add this URL with content type application/json, the secret below, and only the Pull requests event.</p>
      <p className="rounded-lg bg-alt px-3 py-2 font-mono text-xs break-all">{url("github")}</p>
      {shown && <Notice tone="warn" title="Copy this secret now. It won't be shown again."><span className="font-mono break-all">{shown.secret}</span></Notice>}
      {b.cfg?.githubWebhook ? <div className="flex items-center gap-3"><Badge tone="good">On</Badge><Button small kind="quiet" onClick={() => gh.mutate(true)}>Make a new secret</Button><Button small kind="quiet" onClick={() => { setShown(null); gh.mutate(false); }}>Turn off</Button></div> : <Button kind="plain" busy={gh.isPending} onClick={() => gh.mutate(true)}>Make a secret and turn on</Button>}</section></div></Card>;
}
