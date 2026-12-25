import { useState } from "react";
import { Link } from "react-router";
import { HANDOVER, type Handover, type HandoverKey, type HandoverNote, type LeaderRole } from "@shared/handover.ts";
import { fmt, fmtDay } from "@shared/time.ts";
import { api, useApi, useSend } from "../lib/api.ts";
import type { RosterMember } from "../lib/types.ts";
import { Actions, Button, Card, Check, Dialog, Empty, Field, Load, Notice, Page, Select, useMe } from "../lib/ui.tsx";
import { Details } from "./tasks.tsx";

const names = (l: string[]) => new Intl.ListFormat("en-US").format(l);
const written = (n: HandoverNote | null) => !!n && HANDOVER.some(([k]) => n[k]);
const day = (ms: number) => fmt(ms, { month: "short", day: "numeric", year: "numeric" });

/** What each leader leaves for the next one, and where admins move roles from one person to another. */
export function HandoverPage() {
  const me = useMe(), q = useApi<Handover>("/handover"), admin = me.user.isStaff, [open, setOpen] = useState<string | null>(null), [move, setMove] = useState<LeaderRole | null>(null);
  return <Page title="Handover" lead="Notes for whoever has your role next. They stay with the role when it changes hands."><Load q={q}>{(d) => {
    // An admin's own roles come first, then everyone's.
    const mine = d.roles.filter((r) => r.mine), shown = d.roles.find((r) => r.key === open), old = d.old.find((o) => o.key === open);
    return <>
      {admin && <Gaps roles={d.roles} />}
      {mine.map((r) => <Mine key={r.key} r={r} onEdit={() => setOpen(r.key)} />)}
      {admin && <><Everyone roles={d.roles} onOpen={setOpen} onMove={setMove} /><Accounts /></>}
      {d.old.length > 0 && <Card title="Roles that no longer exist"><ul>{d.old.map((o) => <li key={o.key} className="flex flex-wrap items-center justify-between gap-x-4 border-t border-line py-2.5"><span className="font-medium">{o.name}</span><Button small kind="quiet" aria-label={`Read the ${o.name} notes`} onClick={() => setOpen(o.key)}>Read notes</Button></li>)}</ul></Card>}
      {shown && <NotesForm r={shown} onClose={() => setOpen(null)} />}
      {old && <Dialog wide title={old.name} onClose={() => setOpen(null)}><Notes n={old.note} /></Dialog>}
      {move && <MoveForm r={move} roles={d.roles} onClose={() => setMove(null)} />}</>; }}</Load></Page>;
}

const Notes = ({ n }: { n: HandoverNote }) => <div className="space-y-6"><p className="text-sm text-muted">Last changed by {n.updatedBy}, {day(n.updatedAt)}.</p>{HANDOVER.filter(([k]) => n[k]).map(([k, label]) => <section key={k}><h3 className="mb-1">{label}</h3><p className="max-w-prose whitespace-pre-wrap break-words"><Details text={n[k]} /></p></section>)}</div>;

function Mine({ r, onEdit }: { r: LeaderRole; onEdit: () => void }) {
  const me = useMe(), others = r.holders.filter((h) => h.memberId !== me.user.memberId && h.name !== me.user.name).map((h) => h.name);
  return <Card title={r.name} actions={!me.readOnly && <Button kind={written(r.note) ? "plain" : "main"} aria-label={`${written(r.note) ? "Edit" : "Write"} the ${r.name} notes`} onClick={onEdit}>{written(r.note) ? "Edit notes" : "Write notes"}</Button>}>
    <div className="space-y-6 border-t border-line pt-4">{others.length > 0 && <p className="text-sm text-muted">You share this role and its notes with {names(others)}.</p>}
      {written(r.note) ? <Notes n={r.note!} /> : <p className="text-muted">No notes yet. Start with what you wish someone had told you.</p>}
      {r.past.length > 0 && <details><summary className="min-h-11 cursor-pointer py-2.5 font-medium text-brand-ink">How {r.past[0]!.semester} ended</summary><div className="space-y-5 pt-2">{r.past.filter((p) => p.semester === r.past[0]!.semester).map((p) => <section key={p.weekOf}><h3>Week of {fmtDay(p.weekOf)}</h3><dl>{([["What we did", p.did], ["Action items", p.nextActions], ["Looking ahead", p.lookingAhead]] as const).filter(([, x]) => x).map(([label, x]) => <div key={label} className="mt-2"><dt className="text-sm text-muted">{label}</dt><dd className="max-w-prose whitespace-pre-wrap break-words">{x}</dd></div>)}</dl></section>)}</div></details>}</div></Card>;
}

function NotesForm({ r, onClose }: { r: LeaderRole; onClose: () => void }) {
  const me = useMe(), [v, set] = useState(() => Object.fromEntries(HANDOVER.map(([k]) => [k, r.note?.[k] ?? ""])) as Record<HandoverKey, string>), [version] = useState(r.note?.version ?? 0), [edit, setEdit] = useState(!me.readOnly && (r.mine || !written(r.note)));
  const save = useSend(() => api(`/handover/${encodeURIComponent(r.key)}`, { method: "PUT", body: { ...v, version } }), "Notes saved.");
  return <Dialog wide title={r.name} onClose={onClose}>{!edit ? <>{r.note ? <Notes n={r.note} /> : <Empty>No notes yet.</Empty>}{!me.readOnly && <Actions><Button kind="plain" onClick={() => setEdit(true)}>Edit notes</Button></Actions>}</>
    : <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: onClose }); }}><p className="text-sm text-muted">Only people with this role and portal admins can read these. Answer what you can and add to it over time.</p>
      {HANDOVER.map(([k, label, hint]) => <Field key={k} label={label} hint={hint}>{(p) => <textarea {...p} className="input field-sizing-content min-h-24" rows={3} maxLength={5000} value={v[k]} onChange={(e) => set({ ...v, [k]: e.target.value })} />}</Field>)}
      <Actions><Button kind="plain" onClick={onClose}>Cancel</Button><Button type="submit" busy={save.isPending}>Save notes</Button></Actions></form>}</Dialog>;
}

/* ---------- Portal admins ---------- */

/** What would go wrong if someone left today. */
function Gaps({ roles }: { roles: LeaderRole[] }) {
  const me = useMe(), admins = roles.find((r) => r.kind === "admin")!.holders, away = admins.filter((h) => !h.onRoster).map((h) => h.name), empty = roles.filter((r) => r.kind !== "admin" && !r.holders.length).map((r) => r.name), quiet = roles.filter((r) => r.holders.length && !written(r.note)).length;
  const list = [
    admins.length < 2 && "There's only one portal admin. If they leave, nobody can change roles. Add a second one on Roster.",
    away.length > 0 && `${names(away)} ${away.length === 1 ? "is a portal admin but isn't" : "are portal admins but aren't"} on the ${me.semester.name} roster, so they miss the portal's warnings. If they've left, remove their admin access on Roster.`,
    !roles.some((r) => r.kind === "eboard" && r.holders.length) && "Nobody is on E-Board.",
    empty.length > 0 && `Nobody has ${empty.length === 1 ? "this role" : "these roles"}: ${names(empty)}.`,
    quiet > 0 && `${quiet} ${quiet === 1 ? "role has" : "roles have"} no handover notes yet.`,
  ].filter((x): x is string => !!x);
  return list.length ? <Notice tone="warn" title="Sort these out before anyone leaves"><ul className="mt-1 list-disc space-y-1 pl-4">{list.map((x) => <li key={x}>{x}</li>)}</ul></Notice> : <Notice tone="good">Every role has someone in it and notes to pass on.</Notice>;
}

const GROUPS = [["eboard", "E-Board"], ["subteam", "Subteam leads"], ["exec", "Exec team leads"], ["admin", "Portal admins"]] as const;
function Everyone({ roles, onOpen, onMove }: { roles: LeaderRole[]; onOpen: (key: string) => void; onMove: (r: LeaderRole) => void }) {
  const me = useMe();
  return <Card title="Every role"><div className="space-y-8">{GROUPS.map(([kind, title]) => { const list = roles.filter((r) => r.kind === kind); return list.length > 0 && <section key={kind}><h3 className="mb-2">{title}</h3><ul>{list.map((r) => <li key={r.key} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t border-line py-3">
    <div className="min-w-0"><p className="font-medium">{r.name}</p><p className="text-sm text-muted">{r.holders.length ? names(r.holders.map((h) => h.name)) : <span className="text-warn">Nobody</span>}. {written(r.note) ? `Notes from ${day(r.note!.updatedAt)}` : "No notes yet"}.</p></div>
    <div className="-ml-3 flex flex-wrap sm:ml-0"><Button small kind="quiet" aria-label={`Notes for ${r.name}`} onClick={() => onOpen(r.key)}>Notes</Button>{!me.readOnly && (kind === "admin" ? <Link to="/admin/roster" className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-brand-ink hover:bg-brand-soft sm:min-h-9">Change on Roster</Link> : <Button small kind="quiet" aria-label={`${r.holders.length ? "Hand over" : "Choose someone for"} ${r.name}`} onClick={() => onMove(r)}>{r.holders.length ? "Hand over" : "Choose someone"}</Button>)}</div></li>)}</ul></section>; })}</div></Card>;
}

const ROLE = { eboard: "eboard", subteam: "subteam_lead", exec: "exec_lead" } as const;
function MoveForm({ r, roles, onClose }: { r: LeaderRole; roles: LeaderRole[]; onClose: () => void }) {
  const me = useMe(), q = useApi<RosterMember[]>("/roster"), [from, setFrom] = useState(r.holders[0]?.memberId ?? ""), [to, setTo] = useState(""), [keep, setKeep] = useState(false), [too, setToo] = useState<string[]>([]), [admin, setAdmin] = useState(false), [title, setTitle] = useState(r.kind === "eboard" && r.name !== "E-Board member" ? r.name : "");
  const out = r.holders.find((h) => h.memberId === from), has = (x: LeaderRole) => !!from && x.holders.some((h) => h.memberId === from), others = roles.filter((x) => x.key !== r.key && x.kind !== "admin" && has(x)), adminToo = roles.some((x) => x.kind === "admin" && has(x)) && me.user.isAdmin;
  const moving = [r, ...others.filter((x) => too.includes(x.key))], board = moving.some((x) => x.kind === "eboard"), silent = moving.filter((x) => !written(x.note)).map((x) => x.name);
  const pick = (id: string) => { setFrom(id); setToo([]); setAdmin(false); setKeep(false); };
  const send = useSend(() => api("/handover/move", { body: { from: from || null, to, keep, title: board ? title.trim() : "", admin, roles: moving.map((x) => ({ role: ROLE[x.kind as keyof typeof ROLE], scopeId: x.scopeId })) } }), keep || !out ? "Done. They've been told." : "Handed over. They've been told.");
  return <Dialog title={r.holders.length ? `Hand over ${r.name}` : `Choose the ${r.name}`} onClose={onClose}><Load q={q}>{(l) => { const next = l.find((m) => m.id === to); return <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); send.mutate(undefined, { onSuccess: onClose }); }}>
    {r.holders.length > 0 && <Field label="From">{(p) => <Select {...p} value={from} onChange={pick} options={[...r.holders.map((h) => [h.memberId!, h.name] as const), ["", "Nobody, add another person"]]} />}</Field>}
    <Field label="To" hint={`Anyone active on the ${me.semester.name} roster.`}>{(p) => <Select {...p} required value={to} onChange={setTo} options={[["", "Choose a person"], ...l.filter((m) => m.active && m.id !== from && m.id !== me.user.memberId).map((m) => [m.id, `${m.name} (${m.netid})`] as const)]} />}</Field>
    {others.length + (adminToo ? 1 : 0) > 0 && <fieldset><legend className="text-sm font-medium">{out!.name} also has</legend><p className="text-xs text-muted">Tick anything that should go with it.</p>{others.map((x) => <Check key={x.key} label={x.name} checked={too.includes(x.key)} onChange={(on) => setToo(on ? [...too, x.key] : too.filter((k) => k !== x.key))} />)}
      {adminToo && <Check label="Portal admin" hint={`${out!.name} stays an admin too. Once the new admin has signed in, they can remove the old one on Roster.`} checked={admin} onChange={setAdmin} />}</fieldset>}
    {board && <Field label="E-Board position" hint={next?.title && title.trim() && next.title !== title.trim() ? `They're ${next.title} now, and this replaces it. If that's an E-Board position too, hand it over first.` : "Such as President. The notes follow this name."}>{(p) => <input {...p} required maxLength={120} className="input" value={title} onChange={(e) => setTitle(e.target.value)} />}</Field>}
    {out && <Check label={`Keep ${out.name} in ${moving.length > 1 ? "these roles" : "this role"} too, for now`} hint="Good for training. When you're ready, remove the role on Roster." checked={keep} onChange={setKeep} />}
    {out && !keep && silent.length > 0 && <Notice tone="warn">There are no notes yet for {names(silent)}. {out.name} can't write them after this, so keep them in the role until they have.</Notice>}
    <Actions><Button kind="plain" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!to} busy={send.isPending}>{keep || !out ? "Give the role" : "Hand over"}</Button></Actions></form>; }}</Load></Dialog>;
}

/** The things no button here can move. The full steps are in the README's handover checklist. */
const ACCOUNTS: [string, string][] = [
  ["The club's Google account", "It owns the portal, file storage and backups. Change the password, two-factor method, recovery phone and recovery email. Then sign it out everywhere else."],
  ["The password manager", "Give the next E-Board access, and check that the backup key is in it. Without that key, no backup can be opened."],
  ["The GitHub organization", "The website and the portal's code live there. Make the next maintainer an owner before anyone leaves, and keep at least two."],
  ["Uploads and backups", "A new Google password can disconnect them. Check Exports and backups the week after."],
  ["One practice run", "Have the next maintainer publish a small change and restore a backup while you're still around."],
];
const Accounts = () => <Card title="Accounts to pass on"><p className="mb-4 max-w-prose text-sm text-muted">The portal can't move these for you. The README in the portal's code has the full steps.</p><dl>{ACCOUNTS.map(([k, x]) => <div key={k} className="border-t border-line py-3 sm:grid sm:grid-cols-[14rem_1fr]"><dt className="font-medium">{k}</dt><dd className="text-sm text-muted">{x}</dd></div>)}</dl></Card>;
