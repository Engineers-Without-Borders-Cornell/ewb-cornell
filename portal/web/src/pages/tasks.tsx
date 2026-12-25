import { IconAlertTriangle, IconCheck } from "@tabler/icons-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { etToMs, fmt } from "@shared/time.ts";
import { api, useApi, useSend } from "../lib/api.ts";
import { Actions, Badge, Button, Card, Check, Dialog, Empty, Field, Load, Page, Select, useMe, useNow } from "../lib/ui.tsx";

interface Task { id: string; memberId: string; title: string; details: string | null; dueAt: number | null; completedAt: number | null; assignedBy: string | null; canFinish: boolean }
export interface MyTask extends Task { kind: "subteam" | "exec"; team: string }
interface Person { id: string; name: string }
type TeamTask = Task & { name: string };
interface Team { team: Person; members: Person[]; tasks: TeamTask[] }

export const TaskState = ({ x }: { x: Pick<Task, "completedAt" | "dueAt"> }) => { const now = useNow(); return x.completedAt ? <Badge tone="good" icon={IconCheck}>Done</Badge> : x.dueAt && x.dueAt < now ? <Badge tone="bad" icon={IconAlertTriangle}>Past due</Badge> : <Badge>To do</Badge>; };
/** Notes often hold a folder or a doc, so links open. */
export const Details = ({ text }: { text: string }) => <>{text.split(/(https?:\/\/[^\s<>"]*[^\s<>".,;:!?)])/).map((x, i) => (i % 2 ? <a key={i} href={x} target="_blank" rel="noreferrer" className="link break-words">{x}</a> : x))}</>;
const due = (at: number | null) => (at ? `Due ${fmt(at)}` : "No due date");
const useFinish = () => useSend((v: { id: string; done: boolean }) => api(`/tasks/${v.id}`, { method: "PUT", body: { done: v.done } }));

/** What other people have asked you to do. */
export function MyTasks() {
  const q = useApi<MyTask[]>("/tasks");
  return <Page title="Tasks" lead="Work your subteam leads and E-Board have given you."><Load q={q}>{(all) => { const open = all.filter((x) => !x.completedAt), done = all.filter((x) => x.completedAt); return <>
    <Card title="To do">{open.length ? <TaskList list={open} /> : <Empty>{done.length ? "You're all caught up." : "Nothing yet. Tasks assigned to you will show up here."}</Empty>}</Card>
    {done.length > 0 && <Card title="Done"><TaskList list={done} /></Card>}</>; }}</Load></Page>;
}
function TaskList({ list }: { list: MyTask[] }) {
  const me = useMe(), finish = useFinish();
  return <ul>{list.map((x) => <li key={x.id} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-t border-line py-4"><div className="min-w-0 flex-1 basis-60"><p className="font-medium">{x.title}</p>{x.details && <p className="mt-1 max-w-prose whitespace-pre-wrap text-muted"><Details text={x.details} /></p>}<p className="mt-1 text-sm text-muted">{x.team}{x.assignedBy ? `, from ${x.assignedBy}` : ""}. {due(x.dueAt)}.</p>{!x.canFinish && !x.completedAt && <p className="mt-1 text-sm text-muted">Tell {x.assignedBy ?? "your team lead"} when it's finished. They mark it done.</p>}</div>
    <div className="flex items-center gap-3"><TaskState x={x} />{x.canFinish && !me.readOnly && <Button small kind={x.completedAt ? "quiet" : "plain"} aria-label={`${x.completedAt ? "Reopen" : "Mark done"}: ${x.title}`} busy={finish.isPending} onClick={() => finish.mutate({ id: x.id, done: !x.completedAt })}>{x.completedAt ? "Reopen" : "Mark done"}</Button>}</div></li>)}</ul>;
}

/** Giving work to a subteam or an exec team. */
export function TeamTasks() {
  const me = useMe(), u = me.user;
  const teams = [...me.subteams.filter((s) => s.active !== false && (u.isStaff || u.leadOf.includes(s.id))).map((s) => [`subteam/${s.id}`, s.name] as const), ...me.execTeams.filter((s) => u.execAssign.includes(s.id)).map((s) => [`exec/${s.id}`, `${s.name} (exec team)`] as const)];
  const [params] = useSearchParams(), asked = params.get("team"), [pick, setPick] = useState(teams.find(([k]) => k === asked)?.[0] ?? teams.find(([k]) => k === `subteam/${u.subteamId}`)?.[0] ?? teams[0]?.[0] ?? ""), q = useApi<Team>(pick ? `/tasks/team/${pick}` : null), [add, setAdd] = useState(false), [drop, setDrop] = useState<TeamTask | null>(null);
  const remove = useSend((id: string) => api(`/tasks/${id}`, { method: "DELETE" }), "Task removed."), exec = pick.startsWith("exec");
  return <Page title="Assign tasks" lead="Give work to people on your teams. They're notified, and it shows up under Tasks." actions={pick && !me.readOnly && <Button onClick={() => setAdd(true)}>New task</Button>}>
    {!pick ? <Empty>You don't run a team yet. A portal admin sets that on the roster.</Empty> : <>
      <Field label="Team" className="max-w-sm">{(p) => <Select {...p} value={pick} onChange={setPick} options={teams} />}</Field>
      <Load q={q}>{(d) => { const groups = grouped(d.tasks), open = groups.filter((g) => g.some((x) => !x.completedAt)), done = groups.filter((g) => g.every((x) => x.completedAt)), list = (l: TeamTask[][]) => <ul>{l.map((g) => <TaskGroup key={g[0]!.id} g={g} onDrop={setDrop} />)}</ul>; return <>
        <Card title="To do">{open.length ? list(open) : <Empty>{done.length ? "Everything is done." : `No tasks for ${d.team.name} yet.`}</Empty>}</Card>{done.length > 0 && <Card title="Done">{list(done)}</Card>}
        {exec && <p className="text-sm text-muted">Exec team tasks count toward participation, so only the person who assigned one, or the team's lead, can mark it done.</p>}
        {add && <TaskForm path={pick} d={d} onClose={() => setAdd(false)} />}</>; }}</Load></>}
    {drop && <Dialog title="Remove this task?" onClose={() => setDrop(null)}><p>{drop.name} will no longer see "{drop.title}".</p><Actions><Button kind="plain" onClick={() => setDrop(null)}>Keep</Button><Button kind="danger" busy={remove.isPending} onClick={() => remove.mutate(drop.id, { onSuccess: () => setDrop(null) })}>Remove</Button></Actions></Dialog>}</Page>;
}
/** The same task given to several people is one line that opens to show who's finished. */
const grouped = (l: TeamTask[]) => { const m = new Map<string, TeamTask[]>(); for (const x of l) { const k = JSON.stringify([x.title, x.details, x.dueAt]); m.set(k, [...(m.get(k) ?? []), x]); } return [...m.values()]; };
function TaskGroup({ g, onDrop }: { g: TeamTask[]; onDrop: (x: TeamTask) => void }) {
  const me = useMe(), finish = useFinish(), x = g[0]!, left = g.filter((y) => !y.completedAt), late = left.length > 0 && !!x.dueAt && x.dueAt < useNow();
  return <li className="border-t border-line"><details className="group"><summary className="flex cursor-pointer list-none flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 py-4 hover:text-brand-ink [&::-webkit-details-marker]:hidden"><span className="min-w-0 flex-1 basis-60"><span className="block font-medium">{x.title}</span><span className={late ? "text-sm font-medium text-bad" : "text-sm text-muted"}>{late ? "Was due " : "Due "}{x.dueAt ? fmt(x.dueAt) : "any time"}</span></span><span className="text-sm text-muted">{g.length === 1 ? `${x.name}${left.length ? "" : ", done"}` : `${g.length - left.length} of ${g.length} done`}<span aria-hidden className="ml-3 inline-block transition-transform group-open:rotate-90">&rsaquo;</span></span></summary>
    {x.details && <p className="max-w-prose whitespace-pre-wrap pb-3 text-muted"><Details text={x.details} /></p>}<ul className="pb-4">{[...left, ...g.filter((y) => y.completedAt)].map((y) => <li key={y.id} className="flex flex-wrap items-center gap-x-4 py-1"><span className="min-w-40 flex-1">{y.name}</span><TaskState x={y} />{!me.readOnly && <span className="flex">{y.canFinish && <Button small kind="quiet" aria-label={`${y.completedAt ? "Reopen" : "Mark done"}: ${y.title}, ${y.name}`} onClick={() => finish.mutate({ id: y.id, done: !y.completedAt })}>{y.completedAt ? "Reopen" : "Mark done"}</Button>}<Button small kind="quiet" aria-label={`Remove: ${y.title}, ${y.name}`} onClick={() => onDrop(y)}>Remove</Button></span>}</li>)}</ul></details></li>;
}
function TaskForm({ path, d, onClose }: { path: string; d: Team; onClose: () => void }) {
  const [v, set] = useState({ title: "", details: "", due: "" }), [who, setWho] = useState<string[]>([]), save = useSend(() => api(`/tasks/team/${path}`, { body: { title: v.title, details: v.details, memberIds: who, dueAt: v.due ? etToMs(v.due) : null } }), "Assigned. They've been notified.");
  return <Dialog title={`New task for ${d.team.name}`} onClose={onClose}><form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: onClose }); }}>
    <Field label="Task">{(p) => <input {...p} required maxLength={300} className="input" value={v.title} onChange={(e) => set({ ...v, title: e.target.value })} />}</Field>
    <Field label="Details (optional)">{(p) => <textarea {...p} rows={3} maxLength={3000} className="input" value={v.details} onChange={(e) => set({ ...v, details: e.target.value })} />}</Field>
    <Field label="Due (optional)">{(p) => <input {...p} type="datetime-local" className="input" value={v.due} onChange={(e) => set({ ...v, due: e.target.value })} />}</Field>
    <fieldset><legend className="mb-2 text-sm font-medium">Who</legend>{d.members.length ? <><Check label="Everyone" checked={who.length === d.members.length} onChange={(x) => setWho(x ? d.members.map((m) => m.id) : [])} /><div className="mt-1 grid max-h-52 gap-x-4 overflow-y-auto border-t border-line pt-1 sm:grid-cols-2">{d.members.map((m) => <Check key={m.id} label={m.name} checked={who.includes(m.id)} onChange={(x) => setWho(x ? [...who, m.id] : who.filter((y) => y !== m.id))} />)}</div></> : <Empty>No one is on this team yet. A portal admin sets teams on the roster.</Empty>}</fieldset>
    <Actions><Button kind="plain" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!who.length} busy={save.isPending}>Assign</Button></Actions></form></Dialog>;
}
