import { IconAlertTriangle, IconArrowLeft, IconArrowRight, IconCheck, IconMaximize, IconPlus, IconTrash, IconUsers, IconX } from "@tabler/icons-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { DELIVERABLE_KINDS } from "@shared/enums.ts";
import { addDays, etDate, etToMs, fmt, fmtDay, msToEtInput, weekOf } from "@shared/time.ts";
import { api, useApi, useSend } from "../lib/api.ts";
import { AttachEditor, AttachList, type Draft, toDrafts, toInput } from "../lib/attach.tsx";
import type { Deliverable, DeliverableDetail, Submission } from "../lib/types.ts";
import { Actions, Badge, Button, Card, Check, cx, Dialog, Empty, Field, LinkButton, Load, Notice, Page, Select, Table, Tabs, toast, useMe, useNow } from "../lib/ui.tsx";

const KIND = { weekly: "Weekly", midterm: "Mid-semester", final: "Final", presentation: "Presentation", other: "One-off" } as Record<string, string>;
const lateBy = (s: { daysLate: number | null; lateOverride: number | null }) => s.lateOverride ?? s.daysLate ?? 0;
const days = (n: number) => `${n} day${n === 1 ? "" : "s"} late`;
const sunday = (week: string) => `${addDays(week, 6)}T23:59`;
function MyState({ d, now }: { d: Deliverable; now: number }) {
  const s = d.mine;
  if (!s?.status || s.status === "draft") return d.dueAt < now ? <Badge tone="bad" icon={IconAlertTriangle}>Past due</Badge> : <Badge tone={s?.status ? "brand" : "plain"}>{s?.status ? "In progress" : "To do"}</Badge>;
  return <span className="inline-flex flex-wrap gap-1.5"><Badge tone="good" icon={IconCheck}>{s.status === "reviewed" ? (s.score == null || !d.points ? "Reviewed" : `${s.score} of ${d.points}`) : "Handed in"}</Badge>{lateBy(s) > 0 && <Badge tone="warn">{days(lateBy(s))}</Badge>}</span>;
}
/** Subteams this person assigns work to. */
const useRunTeams = () => { const me = useMe(), u = me.user; return me.subteams.filter((s) => s.active !== false && (u.isStaff || u.leadOf.includes(s.id))); };

/** Exec teams this person gives work to, their own first. That work is saved as exec team tasks, which count toward participation instead of a subteam's grades. */
const useExecTeams = () => { const me = useMe(), u = me.user; return me.flags.development ? me.execTeams.filter((x) => u.execAssign.includes(x.id)).sort((a, b) => Number(b.id === u.execTeamId) - Number(a.id === u.execTeamId)) : []; };

export function WorkList() {
  const me = useMe(), now = useNow(), q = useApi<Deliverable[]>("/deliverables"), runs = useRunTeams(), execs = useExecTeams(), manage = !me.readOnly && runs.length + execs.length > 0, hasOwn = !!me.user.memberId && !me.user.isAdvisor;
  const [params] = useSearchParams(), [tab, setTab] = useState(hasOwn ? "mine" : "all"), [assign, setAssign] = useState(params.get("assign") === "1" && manage), week = weekOf(etDate(now)), subs = me.subteams.filter((s) => me.user.seesAll || me.user.readOf.includes(s.id)), sub = (subs.find((s) => s.id === me.user.subteamId) ?? subs[0])?.id;
  const [present, setPresent] = useState(sub ?? "");
  return <Page title="Deliverables" lead="What you owe your subteam, week by week." actions={<>{me.user.oversees && <LinkButton plain to="/work/plan">Weekly plan</LinkButton>}{manage && <Button onClick={() => setAssign(true)}><IconPlus size={18} aria-hidden />Assign work</Button>}</>}>
    {me.user.oversees && hasOwn && <Tabs value={tab} onChange={setTab} tabs={[["mine", "Mine"], ["all", "All I oversee"]]} />}
    <Load q={q}>{(all) => {
      const list = all.filter((d) => (tab === "mine" ? d.isMine && d.published : d.toReview !== undefined));
      if (!list.length) return <Empty>{tab === "mine" ? "Nothing assigned to you yet." : "No work assigned yet."}{manage && tab !== "mine" && <> <button className="link" onClick={() => setAssign(true)}>Assign some</button></>}</Empty>;
      const open = tab === "mine" ? list.filter((d) => !d.mine?.status || d.mine.status === "draft") : list, done = tab === "mine" ? list.filter((d) => d.mine?.status && d.mine.status !== "draft") : [];
      const rows = (l: Deliverable[]) => <ul className="border-b border-line">{l.map((d) => <li key={d.id} className="border-t border-line"><Link to={`/work/${d.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3.5 hover:text-brand-ink">
        <span className="min-w-0 flex-1 basis-56"><span className="block font-medium">{d.title}</span><span className="mt-0.5 block text-sm text-muted">{tab === "all" && `${d.audience === "people" ? d.who : `Everyone${d.subteam ? ` on ${d.subteam}` : ""}`}. `}Due {fmt(d.dueAt)}{d.points ? `, ${d.points} pts` : ""}{d.checklist.length ? `, ${d.checklist.length} steps` : ""}{!d.published ? ". Hidden" : ""}</span></span>
        <span className="shrink-0">{tab === "mine" ? <MyState d={d} now={now} /> : d.toReview ? <Badge tone="brand">{d.toReview} to review</Badge> : null}</span></Link></li>)}</ul>;
      return <>{open.length > 0 && <Card title={tab === "mine" ? "To do" : undefined}>{rows(open)}</Card>}{done.length > 0 && <Card title="Handed in">{rows(done)}</Card>}</>;
    }}</Load>
    {me.user.oversees && <Card title="Meeting mode"><div className="flex flex-wrap items-end gap-3"><p className="min-w-56 flex-1 text-sm text-muted">Step through what your subteam handed in this week, full screen, with the arrow keys.</p>{subs.length > 1 && <Select aria-label="Subteam" className="sm:!w-56" value={present} onChange={setPresent} options={subs.map((s) => [s.id, s.name] as const)} />}<LinkButton plain to={`/present/meeting/${present}/${week}`}>Present this week</LinkButton></div></Card>}
    {assign && <AssignWork onClose={() => setAssign(false)} />}</Page>;
}

/* ---------- Assigning work ---------- */

interface Person { id: string; name: string; isNew: boolean; lead: boolean; course: string }
interface Task { title: string; who: string[] | "all"; steps: string; notes: string; together: boolean }
const blankTask = (): Task => ({ title: "", who: "all", steps: "", notes: "", together: true });
const whoText = (who: Task["who"], people: Person[]) => who === "all" ? "Everyone" : who.length ? who.map((id) => people.find((p) => p.id === id)?.name.split(" ")[0] ?? "?").join(" & ") : "Nobody yet";

/**
 * One form for a whole week's slide: each task goes to everyone, one person, a pair or a group, with its own steps.
 * Shared settings (when it's due, how it's handed in, whether it's graded) apply to every task in it.
 */
export function AssignWork({ onClose, edit, subteamId: start, week: startWeek }: { onClose: () => void; edit?: DeliverableDetail; subteamId?: string; week?: string }) {
  const me = useMe(), nav = useNavigate(), runs = useRunTeams(), execs = useExecTeams(), d = edit?.deliverable;
  const [sub, setSub] = useState(d?.subteamId ?? start ?? (runs.find((s) => s.id === me.user.subteamId) ?? runs[0])?.id ?? (execs[0] ? `exec/${execs[0].id}` : ""));
  // On an exec team, "Everyone else" leaves you out, since you're the one giving out the work.
  const exec = sub.startsWith("exec/"), subPeople = useApi<Person[]>(sub && !exec ? `/deliverables/people/${sub}` : null).data, team = useApi<{ members: { id: string; name: string }[] }>(exec ? `/tasks/team/${sub}` : null).data;
  const people: Person[] = exec ? (team?.members ?? []).map((p) => ({ ...p, isNew: false, lead: false, course: "" })) : subPeople ?? [], others = people.filter((p) => p.id !== me.user.memberId), onIt = others.length < people.length;
  const [week, setWeek] = useState(d?.weekOf ?? startWeek ?? weekOf(etDate(me.now)));
  const [due, setDue] = useState(d ? msToEtInput(d.dueAt) : sunday(startWeek ?? weekOf(etDate(me.now)))), [dueMode, setDueMode] = useState<"sun" | "next" | "custom">(d ? "custom" : "sun");
  const [tasks, setTasks] = useState<Task[]>(() => d ? [{ title: d.title, who: edit!.assignees ? edit!.assignees.map((a) => a.memberId) : "all", steps: d.checklist.join("\n"), notes: d.description, together: d.groupWork }] : [blankTask()]);
  const [o, setO] = useState({ graded: d ? d.points > 0 : false, points: d?.points || 5, isMajor: d?.isMajor ?? false, kind: d?.kind ?? "weekly", allowDone: d?.allowDone ?? false, uploadRequired: d?.uploadRequired ?? false, published: d?.published ?? true });
  const [links, setLinks] = useState<Draft[]>(() => toDrafts(d?.resources ?? [])), [busy, setBusy] = useState(false), [more, setMore] = useState(!!d && (d.points > 0 || d.allowDone || d.uploadRequired || (d.resources?.length ?? 0) > 0));
  useEffect(() => { if (dueMode === "sun") setDue(sunday(week)); if (dueMode === "next") setDue(sunday(addDays(week, 7))); }, [week, dueMode]);
  const newbies = people.filter((p) => p.isNew).map((p) => p.id), set = (i: number, t: Partial<Task>) => setTasks(tasks.map((x, k) => (k === i ? { ...x, ...t } : x)));
  const body = (t: Task) => ({ subteamId: sub, title: t.title.trim(), description: t.notes, kind: o.kind, weekOf: week, dueAt: etToMs(due), points: o.graded ? o.points : 0, isMajor: o.graded && o.isMajor, uploadRequired: o.uploadRequired, published: o.published,
    assignees: t.who === "all" ? null : t.who, checklist: t.steps.split("\n").map((x) => x.replace(/^\s*[-*•]\s*/, "").trim()).filter(Boolean), allowDone: o.allowDone, groupWork: t.who !== "all" && t.who.length > 1 && t.together, resources: toInput(links) });
  const ready = tasks.filter((t) => t.title.trim() && (t.who === "all" || t.who.length)), bad = tasks.some((t) => t.title.trim() && t.who !== "all" && !t.who.length);
  const asTask = (t: Task) => ({ title: t.title.trim(), dueAt: etToMs(due), memberIds: t.who === "all" ? others.map((p) => p.id) : t.who, details: [t.notes.trim(), ...t.steps.split("\n").map((x) => x.replace(/^\s*[-*•]\s*/, "").trim()).filter(Boolean).map((x) => `• ${x}`)].filter(Boolean).join("\n") });
  // Exec team work opens on Assign tasks, because that's where the lead marks it done.
  const save = useSend(async () => { if (exec) { await api(`/tasks/team/${sub}/many`, { body: { items: ready.map(asTask) } }); nav(`/lead/tasks?team=${sub}`); } else await (d ? api(`/deliverables/${d.id}`, { method: "PUT", body: body(tasks[0]!) }) : api("/deliverables/many", { body: { items: ready.map(body) } })); }, d ? "Saved." : `Assigned ${ready.length} task${ready.length === 1 ? "" : "s"}. They've been notified.`);
  const copyLast = async () => {
    const p = await api<Plan>(`/deliverables/plan/${sub}/${week}`).catch(() => null), last = p?.weeks[0]?.items ?? [];
    if (!last.length) return toast("Nothing was assigned the week before.", true);
    setTasks([...tasks.filter((t) => t.title.trim()), ...last.map((x) => ({ title: x.title, who: x.audience === "people" ? x.status.map((s) => s.memberId) : "all" as const, steps: x.checklist.join("\n"), notes: x.description, together: x.groupWork }))]);
    toast(`Copied ${last.length} tasks from last week. Change or remove any before you assign.`);
  };
  const dues: [typeof dueMode, string][] = [["sun", `This Sunday, ${fmtDay(addDays(week, 6))}`], ["next", `Next Sunday, ${fmtDay(addDays(week, 13))}`], ["custom", "Pick a time"]];
  return <Dialog wide title={d ? "Edit work" : "Assign work"} onClose={onClose}><form className="space-y-7" onSubmit={(e) => { e.preventDefault(); if (bad) return toast("Pick who each task is for.", true); save.mutate(undefined, { onSuccess: onClose }); }}>
    <div className="grid gap-4 sm:grid-cols-2">
      {runs.length + execs.length > 1 && !d && <Field label="Team" hint={exec ? "They'll see it under Tasks. It counts toward participation, so you or the team's lead mark it done." : undefined}>{(p) => <Select {...p} value={sub} onChange={(v) => { setSub(v); setTasks(tasks.map((t) => ({ ...t, who: "all" }))); }} options={[...(me.user.isStaff ? [["", "Everyone in EWB"] as const] : []), ...runs.map((s) => [s.id, s.name] as const), ...execs.map((s) => [`exec/${s.id}`, `${s.name} (exec team)`] as const)]} />}</Field>}
      {exec && runs.length + execs.length === 1 && <p className="text-muted">For {execs[0]!.name}. They'll see it under Tasks. It counts toward participation, so you or the team's lead mark it done.</p>}
      {!exec && <Field label="For the week of" hint="Any day works. It counts as that Monday's week.">{(p) => <input {...p} type="date" required className="input" value={week} onChange={(e) => e.target.value && setWeek(weekOf(e.target.value))} />}</Field>}
    </div>
    <fieldset><legend className="mb-2 text-sm font-medium">Due</legend><div className="flex flex-wrap gap-2">{dues.map(([k, l]) => <button key={k} type="button" aria-pressed={dueMode === k} onClick={() => setDueMode(k)} className={cx("min-h-10 rounded-full border px-3.5 text-sm", dueMode === k ? "border-ink bg-ink text-white" : "border-line-strong/60 bg-white")}>{l}</button>)}</div>
      {dueMode === "custom" ? <input aria-label="Due date and time" type="datetime-local" required className="input mt-2 sm:max-w-xs" value={due} onChange={(e) => setDue(e.target.value)} /> : <p className="mt-1.5 text-xs text-muted">11:59 PM, New York time.</p>}</fieldset>

    <section aria-label="Tasks" className="space-y-3"><div className="flex flex-wrap items-center justify-between gap-2"><h3>{d ? "Task" : "Tasks"}</h3>{!d && sub && !exec && <Button small kind="quiet" onClick={copyLast}>Copy last week's tasks</Button>}</div>
      {tasks.map((t, i) => <div key={i} className="space-y-3 rounded-xl border border-line bg-white p-4">
        <div className="flex items-start justify-between gap-2"><p className="text-sm font-medium text-muted">{tasks.length > 1 ? `${i + 1}. ` : ""}{t.who === "all" && exec && onIt ? "Everyone else" : whoText(t.who, people)}</p>{tasks.length > 1 && <button type="button" aria-label={`Remove task ${i + 1}`} className="-m-2 grid size-10 place-items-center rounded-lg text-muted hover:bg-alt" onClick={() => setTasks(tasks.filter((_, k) => k !== i))}><IconTrash size={18} aria-hidden /></button>}</div>
        <Who value={t.who} people={people} newbies={newbies} everyone={exec && onIt ? "Everyone else" : "Everyone"} onChange={(who) => set(i, { who })} disabled={!sub} />
        <Field label="Task">{(p) => <input {...p} required={i === 0} maxLength={160} className="input" placeholder="Like “Finalize drawings for the AA”" value={t.title} onChange={(e) => set(i, { title: e.target.value })} />}</Field>
        <Field label="Steps (optional)" hint={exec ? "One per line." : "One per line. They tick them off as they go."}>{(p) => <textarea {...p} rows={2} className="input field-sizing-content min-h-16" placeholder={"Finish section 2\nUpload drawings to the folder"} value={t.steps} onChange={(e) => set(i, { steps: e.target.value })} />}</Field>
        <Field label="Notes (optional)">{(p) => <textarea {...p} rows={1} className="input field-sizing-content min-h-11" value={t.notes} onChange={(e) => set(i, { notes: e.target.value })} />}</Field>
        {!exec && t.who !== "all" && t.who.length > 1 && <Check label="They hand it in together" hint="One person submits for everyone. You can still score each person." checked={t.together} onChange={(together) => set(i, { together })} />}
      </div>)}
      {!d && <Button kind="plain" className="w-full" onClick={() => setTasks([...tasks, blankTask()])}><IconPlus size={18} aria-hidden />Add a task for someone else</Button>}</section>

    {!exec && <section className="rounded-xl bg-alt px-4 py-1"><button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="flex min-h-12 w-full items-center justify-between text-left text-sm font-medium">More options: grading, how it's handed in, shared links<span aria-hidden className={cx("transition-transform", more && "rotate-90")}>&rsaquo;</span></button>
      {more && <div className="space-y-4 pb-4">
        <div><h4 className="mb-1 text-sm font-medium">How they hand it in</h4><p className="mb-1 text-xs text-muted">Notes, files and links are always allowed.</p>
          <Check label="Ticking it done is enough" hint="For tasks with nothing to upload, like reaching out to a mentor." checked={o.allowDone} onChange={(allowDone) => setO({ ...o, allowDone })} />
          <Check label="A file upload is required" hint="A link alone won't be accepted." checked={o.uploadRequired} onChange={(uploadRequired) => setO({ ...o, uploadRequired })} /></div>
        <div><h4 className="mb-1 text-sm font-medium">Grading</h4><Check label="Counts toward their grade" hint="Off means it's tracked but not scored." checked={o.graded} onChange={(graded) => setO({ ...o, graded })} />
          {o.graded && <div className="mt-2 grid gap-3 sm:grid-cols-2"><Field label="Points">{(p) => <input {...p} type="number" min={0.5} step="0.5" required className="input" value={o.points} onChange={(e) => setO({ ...o, points: Number(e.target.value) })} />}</Field><Field label="Kind">{(p) => <Select {...p} value={o.kind} onChange={(kind) => setO({ ...o, kind, isMajor: ["midterm", "final"].includes(kind) || o.isMajor })} options={DELIVERABLE_KINDS.map((k) => [k, KIND[k]!] as const)} />}</Field>
            <div className="sm:col-span-2"><Check label="Major deliverable" hint="Each day late takes a point off Responsiveness, unless you override it." checked={o.isMajor} onChange={(isMajor) => setO({ ...o, isMajor })} /></div></div>}</div>
        <div><h4 className="mb-1 text-sm font-medium">Shared links and files</h4><p className="mb-2 text-xs text-muted">Like the Drive folder to put drawings in. Everyone on these tasks sees them.</p><AttachEditor value={links} onChange={setLinks} onBusy={setBusy} /></div>
        <Check label="Visible now" hint="Untick to save it without telling anyone yet." checked={o.published} onChange={(published) => setO({ ...o, published })} />
      </div>}</section>}
    <div className="sticky -bottom-5 -mx-5 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-white px-5 py-3 sm:-bottom-7 sm:-mx-7 sm:px-7"><Button kind="plain" onClick={onClose}>Cancel</Button><Button type="submit" busy={save.isPending} disabled={busy || (!d && !ready.length) || (exec && !others.length && ready.some((t) => t.who === "all"))}>{d ? "Save" : `Assign ${ready.length || ""} task${ready.length === 1 ? "" : "s"}`}</Button></div></form></Dialog>;
}
/** Everyone, a group, or any mix of people, as big tappable chips. */
function Who({ value, people, newbies, everyone, onChange, disabled }: { value: Task["who"]; people: Person[]; newbies: string[]; everyone: string; onChange: (v: Task["who"]) => void; disabled: boolean }) {
  const picked = value === "all" ? [] : value, chip = (on: boolean) => cx("inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3.5 text-sm", on ? "border-brand-ink bg-brand-soft font-medium text-brand-ink" : "border-line bg-white hover:border-line-strong");
  const flip = (id: string) => onChange(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const groups: [string, string[]][] = [["nEWBs", newbies], ["Leads", people.filter((p) => p.lead).map((p) => p.id)]].filter(([, l]) => (l as string[]).length > 0) as [string, string[]][];
  return <fieldset disabled={disabled}><legend className="mb-2 text-sm font-medium">Who</legend><div className="flex flex-wrap gap-2">
    <button type="button" aria-pressed={value === "all"} className={chip(value === "all")} onClick={() => onChange("all")}><IconUsers size={16} aria-hidden />{everyone}</button>
    {groups.map(([label, ids]) => { const on = value !== "all" && ids.every((id) => picked.includes(id)) && picked.length === ids.length; return <button key={label} type="button" aria-pressed={on} className={chip(on)} onClick={() => onChange(on ? [] : ids)}>All {label}</button>; })}
    {people.map((p) => <button key={p.id} type="button" aria-pressed={picked.includes(p.id)} className={chip(picked.includes(p.id))} onClick={() => flip(p.id)}>{picked.includes(p.id) && <IconCheck size={15} aria-hidden />}{p.name}{p.isNew ? " (nEWB)" : ""}</button>)}
    {!people.length && <p className="text-sm text-muted">{disabled ? "Pick a team to see its people." : "No one is on this team yet. A portal admin sets teams on the roster."}</p>}</div></fieldset>;
}

/* ---------- One piece of work ---------- */

export function WorkDetail() {
  const { id } = useParams(), me = useMe(), now = useNow(), nav = useNavigate(), q = useApi<DeliverableDetail>(`/deliverables/${id}`), [edit, setEdit] = useState(false), [rev, setRev] = useState<DeliverableDetail["review"][number] | null>(null), [drop, setDrop] = useState(false), [carry, setCarry] = useState(false);
  const del = useSend(() => api(`/deliverables/${id}`, { method: "DELETE" }), "Deleted.");
  return <Load q={q}>{(x) => { const d = x.deliverable, lead = x.canManage && !me.readOnly; return <Page title={d.title} lead={<>{x.assignees ? `For ${x.assignees.map((a) => a.name).join(", ")}. ` : ""}Due {fmt(d.dueAt)}.{d.points ? ` Worth ${d.points} points.` : " Not graded."}</>}
    actions={lead && <><Button kind="plain" onClick={() => setEdit(true)}>Edit</Button><Button kind="plain" onClick={() => setCarry(true)}>Carry over</Button><Button kind="quiet" onClick={() => setDrop(true)}>Delete</Button></>}>
    {d.description && <p className="max-w-2xl whitespace-pre-wrap">{d.description}</p>}
    <div className="flex flex-wrap gap-1.5">{d.isMajor && <Badge tone="brand">Major: a point off per day late</Badge>}{d.uploadRequired && <Badge tone="brand">Upload required</Badge>}{d.groupWork && <Badge tone="brand">Handed in together</Badge>}{d.allowDone && <Badge>Ticking it done is enough</Badge>}</div>
    {(d.resources?.length ?? 0) > 0 && <Card title="Links and files for this"><AttachList items={d.resources!} /></Card>}
    {d.checklist.length > 0 && !x.expected && <Card title="Steps"><ol className="list-decimal space-y-1 pl-5">{d.checklist.map((c, i) => <li key={i}>{c}</li>)}</ol></Card>}
    {x.cycleId && <Notice title="Graded from the issue tracker">This is a cycle. {x.expected && !x.mine ? "Hand it in from the cycle's page, which sends your lead a snapshot of your issues." : "Members hand it in from the cycle's page."} <Link className="font-semibold underline" to={`/issues/cycle/${x.cycleId}`}>Open the cycle</Link></Notice>}
    {x.expected && (!x.cycleId || x.mine) && <MyWork key={`${x.mine?.status ?? "new"}${x.mine?.submittedAt ?? ""}`} x={x} now={now} />}
    {x.review.length > 0 && <Card title="Everyone's work"><Table label="Submissions" head={["Name", "Handed in", "Score", ""]}>{x.review.map((r) => <tr key={r.memberId}><td className="cell font-medium">{r.name}</td><td className="cell">{r.submission ? <>{fmt(r.submission.submittedAt)}{r.submission.submittedBy && r.submission.submittedBy !== r.name ? <span className="text-muted"> by {r.submission.submittedBy}</span> : null} {lateBy(r.submission) > 0 && <Badge tone="warn">{days(lateBy(r.submission))}</Badge>}</> : <span className={d.dueAt < now ? "font-medium text-bad" : "text-muted"}>{d.dueAt < now ? "Missing" : "Not yet"}</span>}</td><td className="cell tabular-nums">{r.submission?.status === "reviewed" ? r.submission.score ?? "Reviewed" : r.submission ? <Badge tone="brand">Needs review</Badge> : ""}</td><td className="cell text-right">{r.submission && <Button small kind="plain" onClick={() => setRev(r)}>{r.canReview && !me.readOnly ? "Review" : "Open"}</Button>}</td></tr>)}</Table></Card>}
    {!x.review.length && x.shared.length > 0 && <Card title="Your subteam's work"><ul className="divide-y divide-line border-t border-line">{x.shared.map((s, i) => <li key={i} className="space-y-2 py-3"><p className="font-medium">{s.name}</p>{s.notes && <p className="whitespace-pre-wrap text-sm">{s.notes}</p>}<AttachList items={s.attachments} /></li>)}</ul></Card>}
    {edit && <AssignWork edit={x} onClose={() => setEdit(false)} />}{carry && <CarryOver d={d} onClose={() => setCarry(false)} />}
    {drop && <Dialog title="Delete this?" onClose={() => setDrop(false)}><p>It disappears for everyone. If anyone has already handed it in, edit it and untick "Visible now" instead, so their work is kept.</p><Actions><Button kind="plain" onClick={() => setDrop(false)}>Keep</Button><Button kind="danger" busy={del.isPending} onClick={() => del.mutate(undefined, { onSuccess: () => nav("/work") })}>Delete</Button></Actions></Dialog>}
    {rev?.submission && <ReviewForm d={d} name={rev.name} s={rev.submission} can={rev.canReview && !me.readOnly} onClose={() => setRev(null)} />}</Page>; }}</Load>;
}
function CarryOver({ d, onClose }: { d: Deliverable; onClose: () => void }) {
  const next = addDays(d.weekOf, 7), [due, setDue] = useState(sunday(next));
  const go = useSend(() => api(`/deliverables/${d.id}/carry`, { body: { weekOf: weekOf(due.slice(0, 10)), dueAt: etToMs(due) } }), "Carried over to next week for whoever hadn't finished.");
  return <Dialog title="Carry over to next week" onClose={onClose}><p className="mb-4 text-muted">Makes a copy for only the people who haven't handed it in yet. Their missed one stays as it is.</p><Field label="New due date">{(p) => <input {...p} type="datetime-local" className="input" value={due} onChange={(e) => setDue(e.target.value)} />}</Field><Actions><Button kind="plain" onClick={onClose}>Cancel</Button><Button busy={go.isPending} onClick={() => go.mutate(undefined, { onSuccess: onClose })}>Carry over</Button></Actions></Dialog>;
}
/** Hand in however suits the work: tick steps, write a note, add files or links, or just mark it done. Progress saves without handing in. */
function MyWork({ x, now }: { x: DeliverableDetail; now: number }) {
  const me = useMe(), s = x.mine, d = x.deliverable, [notes, setNotes] = useState(s?.notes ?? ""), [files, setFiles] = useState(() => toDrafts(s?.attachments ?? [])), [checked, setChecked] = useState<number[]>(s?.checked ?? []), [busy, setBusy] = useState(false), [again, setAgain] = useState(false);
  const save = useSend((v: { submit: boolean; checked?: number[] }) => api(`/deliverables/${d.id}/submission`, { method: "PUT", body: { notes, attachments: toInput(files), checked: v.checked ?? checked, submit: v.submit } }));
  const late = now > d.dueAt, done = s && s.status !== "draft" && !again, others = d.groupWork && x.assignees ? x.assignees.filter((a) => a.memberId !== me.user.memberId).map((a) => a.name) : [];
  const tick = (i: number, on: boolean) => { const next = on ? [...checked, i].sort((a, b) => a - b) : checked.filter((y) => y !== i); setChecked(next); if (!s || s.status === "draft") save.mutate({ submit: false, checked: next }); };
  if (me.readOnly && !done) return null;
  const steps = d.checklist.length > 0 && <fieldset className="space-y-0.5" disabled={!!done || me.readOnly}><legend className="mb-1 text-sm font-medium">Steps ({checked.length} of {d.checklist.length})</legend>{d.checklist.map((c, i) => <Check key={i} label={c} checked={checked.includes(i)} onChange={(on) => tick(i, on)} />)}</fieldset>;
  if (done) return <Card title="Your work" actions={<Badge tone="good" icon={IconCheck}>{s.status === "reviewed" ? "Reviewed" : `Handed in ${fmt(s.submittedAt)}`}</Badge>}><div className="space-y-3">{s.submittedBy && s.submittedBy !== me.user.name && <p className="text-sm text-muted">{s.submittedBy} handed this in for your group.</p>}{steps}{s.notes && <p className="whitespace-pre-wrap text-sm">{s.notes}</p>}<AttachList items={s.attachments} />{lateBy(s) > 0 && <Notice tone="warn">{days(lateBy(s))}.</Notice>}{s.lateOverride != null && <p className="text-sm text-muted">Lateness changed by your lead: {s.overrideNote}</p>}
    {s.status === "reviewed" && <div className="border-t border-line pt-4"><p className="font-display text-[1.625rem]">{s.score == null || !d.points ? "Feedback" : `${s.score} of ${d.points} points`}</p>{s.feedback && <p className="mt-1 whitespace-pre-wrap text-sm">{s.feedback}</p>}<p className="mt-1 text-xs text-muted">From {s.reviewedBy}</p></div>}{s.status === "submitted" && !me.readOnly && <Button kind="plain" onClick={() => setAgain(true)}>Change what I handed in</Button>}</div></Card>;
  const allTicked = d.checklist.length > 0 && checked.length === d.checklist.length;
  return <Card title="Your work"><form className="space-y-5" onSubmit={(e) => { e.preventDefault(); save.mutate({ submit: true }, { onSuccess: () => { setAgain(false); toast(others.length ? `Handed in for you and ${others.join(", ")}.` : "Handed in."); } }); }}>{late && <Notice tone="warn">This was due {fmt(d.dueAt)}. You can still hand it in; it will be marked late.</Notice>}
    {others.length > 0 && <Notice>You're doing this with {others.join(", ")}. Whoever hands it in does it for everyone.</Notice>}
    {steps}
    <Field label="Notes (optional)">{(p) => <textarea {...p} rows={3} className="input field-sizing-content min-h-24" placeholder="What you did, and anything you're stuck on" value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field><AttachEditor value={files} onChange={setFiles} onBusy={setBusy} />
    <p className="text-xs text-muted">{d.allowDone || allTicked ? "You can hand this in as it is." : d.uploadRequired ? "Needs an uploaded file." : "Hand in with a note, a file or a link."} Saving progress doesn't hand it in.</p>
    <div className="flex flex-wrap justify-end gap-2">{again ? <Button kind="plain" onClick={() => setAgain(false)}>Cancel</Button> : <Button kind="plain" busy={save.isPending} disabled={busy} onClick={() => save.mutate({ submit: false }, { onSuccess: () => toast("Progress saved.") })}>Save progress</Button>}<Button type="submit" busy={save.isPending} disabled={busy}>{d.allowDone && !notes && !files.length ? "Mark done" : "Hand in"}</Button></div></form></Card>;
}

/* ---------- The weekly plan: what International's slides show ---------- */

interface PlanItem extends Deliverable { status: { memberId: string; name: string; status: string | null; steps: number }[]; done: number; total: number }
interface Plan { week: string; weeks: { weekOf: string; items: PlanItem[] }[]; canManage: boolean }
export function WeeklyPlan() {
  const me = useMe(), now = useNow(), [params, setParams] = useSearchParams(), subs = me.subteams.filter((s) => s.active !== false && (me.user.seesAll || me.user.readOf.includes(s.id)));
  const sub = params.get("subteam") ?? (subs.find((s) => s.id === me.user.subteamId) ?? subs[0])?.id ?? "", week = weekOf(params.get("week") ?? etDate(now));
  const q = useApi<Plan>(sub ? `/deliverables/plan/${sub}/${week}` : null), [assign, setAssign] = useState<string | null>(null), [show, setShow] = useState(false);
  const go = (p: Record<string, string>) => setParams({ subteam: sub, week, ...p }, { replace: true });
  const label = ["Last week", "This week", "Next week"];
  return <Page title="Weekly plan" lead="Who's doing what, week by week, like the Last Week and Next Week slides. Carry over what isn't finished, and present it at the meeting." actions={<Button kind="plain" onClick={() => setShow(true)} disabled={!q.data}><IconMaximize size={18} aria-hidden />Present</Button>}>
    <div className="flex flex-wrap items-end gap-3">{subs.length > 1 && <Field label="Subteam" className="w-full sm:w-56">{(p) => <Select {...p} value={sub} onChange={(subteam) => go({ subteam })} options={subs.map((s) => [s.id, s.name] as const)} />}</Field>}
      <div className="flex items-center gap-1" role="group" aria-label="Week"><Button kind="plain" aria-label="Earlier week" onClick={() => go({ week: addDays(week, -7) })}><IconArrowLeft size={18} aria-hidden /></Button><span className="min-w-40 px-2 text-center text-sm font-medium">Week of {fmtDay(week)}</span><Button kind="plain" aria-label="Later week" onClick={() => go({ week: addDays(week, 7) })}><IconArrowRight size={18} aria-hidden /></Button>{week !== weekOf(etDate(now)) && <Button kind="quiet" onClick={() => go({ week: weekOf(etDate(now)) })}>This week</Button>}</div></div>
    <Load q={q}>{(p) => <div className="grid gap-8 lg:grid-cols-3">{p.weeks.map((w, n) => <section key={w.weekOf} aria-label={label[n]}><div className="mb-3 flex items-baseline justify-between gap-2 border-b border-line pb-2"><h2 className="!text-xl">{label[n]}</h2><span className="text-xs text-muted">{fmtDay(w.weekOf)}</span></div>
      {w.items.length ? <ul className="space-y-3">{w.items.map((x) => <PlanCard key={x.id} x={x} manage={p.canManage && !me.readOnly} past={x.dueAt < now} />)}</ul> : <p className="text-sm text-muted">Nothing assigned.</p>}
      {p.canManage && !me.readOnly && <Button small kind="quiet" className="mt-2" onClick={() => setAssign(w.weekOf)}><IconPlus size={16} aria-hidden />Assign for this week</Button>}</section>)}</div>}</Load>
    {assign && <AssignWork subteamId={sub} week={assign} onClose={() => setAssign(null)} />}
    {show && q.data && <PresentPlan plan={q.data} sub={sub} name={subs.find((s) => s.id === sub)?.name ?? ""} onClose={() => setShow(false)} />}</Page>;
}
function PlanCard({ x, manage, past }: { x: PlanItem; manage: boolean; past: boolean }) {
  const [carry, setCarry] = useState(false), left = x.total - x.done;
  return <li className="rounded-xl border border-line bg-white p-4"><p className="text-sm font-semibold text-brand-ink">{x.who}</p><Link to={`/work/${x.id}`} className="mt-0.5 block font-medium hover:underline">{x.title}</Link>
    {x.checklist.length > 0 && <ul className="mt-1.5 list-disc space-y-0.5 pl-5 text-sm text-muted">{x.checklist.map((c, i) => <li key={i}>{c}</li>)}</ul>}
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">{x.done === x.total ? <Badge tone="good" icon={IconCheck}>All handed in</Badge> : <span className={past ? "font-medium text-bad" : "text-muted"}>{x.done} of {x.total} handed in</span>}{manage && left > 0 && <button className="link" onClick={() => setCarry(true)}>Carry over</button>}</div>
    {x.total <= 8 && <ul className="mt-2 flex flex-wrap gap-1.5">{x.status.map((s) => { const ok = !!s.status && s.status !== "draft"; return <li key={s.memberId} className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs", ok ? "bg-good-soft text-good" : "bg-alt text-muted")}>{ok ? <IconCheck size={12} aria-label="Handed in" /> : <span className="sr-only">Not yet: </span>}{s.name.split(" ")[0]}</li>; })}</ul>}
    {carry && <CarryOver d={x} onClose={() => setCarry(false)} />}</li>;
}
/** Full screen, big type, arrow keys: last week and this week, with no names of who's behind. From Last Week, one button opens meeting mode on everyone's drawings and files. */
function PresentPlan({ plan, name, sub, onClose }: { plan: Plan; name: string; sub: string; onClose: () => void }) {
  const slides = useMemo(() => [{ title: "Last Week", items: plan.weeks[0]!.items }, { title: "This Week", items: plan.weeks[1]!.items }], [plan]), [i, setI] = useState(0);
  useEffect(() => { const on = (e: KeyboardEvent) => { if (e.key === "ArrowRight" || e.key === " ") setI((x) => Math.min(x + 1, 1)); if (e.key === "ArrowLeft") setI((x) => Math.max(x - 1, 0)); if (e.key === "Escape") onClose(); }; addEventListener("keydown", on); document.documentElement.requestFullscreen?.().catch(() => {}); return () => { removeEventListener("keydown", on); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }; }, [onClose]);
  const s = slides[i]!;
  return <div className="fixed inset-0 z-50 flex flex-col overflow-auto bg-white p-6 sm:p-12" role="dialog" aria-label={`${s.title}, ${name}`}>
    <header className="flex items-start justify-between gap-4"><div><p className="text-muted sm:text-xl">{name}, week of {fmtDay(plan.week)}</p><h1 className="!text-5xl sm:!text-7xl">{s.title}</h1></div><div className="flex gap-1"><button className="grid size-12 place-items-center rounded-lg hover:bg-alt disabled:opacity-30" aria-label="Previous" disabled={!i} onClick={() => setI(0)}><IconArrowLeft aria-hidden /></button><button className="grid size-12 place-items-center rounded-lg hover:bg-alt disabled:opacity-30" aria-label="Next" disabled={i === 1} onClick={() => setI(1)}><IconArrowRight aria-hidden /></button><button className="grid size-12 place-items-center rounded-lg hover:bg-alt" aria-label="Close" onClick={onClose}><IconX aria-hidden /></button></div></header>
    {i === 0 && sub && s.items.length > 0 && <Link to={`/present/meeting/${sub}/${plan.weeks[0]!.weekOf}?from=plan`} className="mt-6 inline-flex min-h-12 w-fit items-center gap-2 rounded-lg bg-brand-ink px-5 text-lg font-medium text-white hover:bg-brand-deep">Show what everyone handed in<IconArrowRight size={20} aria-hidden /></Link>}
    {s.items.length ? <ul className="mt-8 grid gap-x-12 gap-y-6 text-xl sm:mt-12 sm:text-3xl lg:grid-cols-2">{s.items.map((x) => <li key={x.id}><p className="font-semibold text-brand-ink">{x.who}:</p><p>{x.title}</p>{x.checklist.length > 0 && <ul className="mt-1 list-disc pl-8 text-lg text-muted sm:text-2xl">{x.checklist.map((c, k) => <li key={k}>{c}</li>)}</ul>}</li>)}</ul> : <p className="mt-12 text-2xl text-muted">Nothing assigned.</p>}</div>;
}

function ReviewForm({ d, name, s, can, onClose }: { d: Deliverable; name: string; s: Submission; can: boolean; onClose: () => void }) {
  const [v, set] = useState({ score: s.score == null ? "" : String(s.score), feedback: s.feedback ?? "", late: String(s.lateOverride ?? s.daysLate), note: s.overrideNote ?? "" }), changed = Number(v.late) !== s.daysLate;
  const save = useSend((reopen: boolean) => api(`/submissions/${s.id}/review`, { body: { score: v.score === "" ? null : Number(v.score), feedback: v.feedback, lateOverride: changed ? Number(v.late) : null, overrideNote: changed ? v.note : null, reopen } }), "Saved.");
  return <Dialog wide title={`${name}: ${d.title}`} onClose={onClose}><div className="space-y-4"><p className="text-sm text-muted">Submitted {fmt(s.submittedAt)}</p>{s.notes && <p className="whitespace-pre-wrap">{s.notes}</p>}<AttachList items={s.attachments} />
    {can ? <form className="space-y-4 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); save.mutate(false, { onSuccess: onClose }); }}><Field label="Feedback">{(p) => <textarea {...p} rows={4} className="input" value={v.feedback} onChange={(e) => set({ ...v, feedback: e.target.value })} />}</Field><div className="grid gap-4 sm:grid-cols-2"><Field label={`Score out of ${d.points}`}>{(p) => <input {...p} type="number" min={0} max={d.points} step="0.5" className="input" value={v.score} onChange={(e) => set({ ...v, score: e.target.value })} />}</Field><Field label="Days late">{(p) => <input {...p} type="number" min={0} className="input" value={v.late} onChange={(e) => set({ ...v, late: e.target.value })} />}</Field></div>
      {changed && <Field label="Why did the lateness change?">{(p) => <input {...p} required className="input" value={v.note} onChange={(e) => set({ ...v, note: e.target.value })} />}</Field>}<Actions>{s.status === "reviewed" && <Button kind="quiet" className="mr-auto" onClick={() => save.mutate(true, { onSuccess: onClose })}>Reopen for changes</Button>}<Button kind="plain" onClick={onClose}>Cancel</Button><Button type="submit" busy={save.isPending}>Save review</Button></Actions></form>
      : s.status === "reviewed" && <p>{s.score ?? "No"} points. {s.feedback}</p>}</div></Dialog>;
}
export function ReviewQueue() {
  const q = useApi<{ id: string; deliverableId: string; title: string; name: string; subteam: string | null; submittedAt: number; daysLate: number; isMajor: boolean }[]>("/review");
  return <Page title="Review work" lead="Submissions waiting for feedback, oldest first."><Card><Load q={q}>{(list) => list.length ? <Table label="Review queue" head={["Work", "From", "Submitted", ""]}>{list.map((r) => <tr key={r.id}><td className="cell font-medium">{r.title}</td><td className="cell">{r.name}<p className="text-xs text-muted">{r.subteam}</p></td><td className="cell">{fmt(r.submittedAt)} {r.daysLate > 0 && <Badge tone="warn">{days(r.daysLate)}</Badge>}</td><td className="cell text-right"><Link className="font-medium text-brand-ink underline-offset-4 hover:underline" to={`/work/${r.deliverableId}`}>Open</Link></td></tr>)}</Table> : <Empty>All caught up.</Empty>}</Load></Card></Page>;
}
