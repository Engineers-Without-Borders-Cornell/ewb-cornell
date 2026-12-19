import "@fontsource-variable/eb-garamond/wght.css";
import { IconAlertTriangle, IconCheck, IconDownload, IconPresentation } from "@tabler/icons-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { SECTIONS, type SectionKey, SNAPSHOT, type SnapshotKey, weekName, weekRange } from "@shared/progress.ts";
import { addDays, etDate, fmt, weekOf } from "@shared/time.ts";
import { download, useApi, useSend, api } from "../lib/api.ts";
import { build, compose, type Content, fillTokens, fontOf, type Ink, layoutOf, type Look, measurer, readTemplate, type Slide, type Template, WIDTH } from "../lib/slide.ts";
import { Badge, Button, Card, Check, cx, Empty, Field, LinkButton, Load, Notice, Page, Select, toast, useMe, useNow } from "../lib/ui.tsx";

interface Overview { week: string; dueAt: number; subteams: { id: string; name: string; submittedAt: number | null; writtenBy: string | null; canEdit: boolean }[] }
type Saved = { version: number; updatedBy: string | null; updatedAt: number };
type Snapshot = Record<SnapshotKey, string> & Saved;
type Entry = Record<SectionKey, string> & Saved & { id: string; weekOf: string; writtenBy: string; submittedAt: number | null; dueAt: number };
interface Progress { subteam: { id: string; name: string }; snapshot: Snapshot | null; entries: Entry[]; canEdit: boolean }

/** The subteam and week live in the address, so a lead can share or bookmark exactly what they see. */
function usePick(o: Overview | undefined) {
  const me = useMe(), [q, set] = useSearchParams(), team = o?.subteams.find((s) => s.id === q.get("subteam")) ?? o?.subteams.find((s) => me.user.leadOf.includes(s.id)) ?? o?.subteams.find((s) => s.id === me.user.subteamId) ?? o?.subteams[0];
  const week = q.get("week") ?? o?.week ?? "";
  return { team, week, chosen: q.get("week"), pick: (v: { subteam?: string; week?: string }) => set((p) => { const n = new URLSearchParams(p); for (const [k, x] of Object.entries(v)) n.set(k, x); return n; }, { replace: true }) };
}
const weeksUpTo = (now: string, start: string) => { const out = [now]; for (let w = addDays(now, -7); w >= weekOf(start); w = addDays(w, -7)) out.push(w); return out; };
const when = (week: string, start: string) => `${weekName(week, start)}, ${weekRange(week)}`;
const Pickers = ({ o, team, week, weeks, pick }: { o: Overview; team: string; week: string; weeks: string[]; pick: (v: { subteam?: string; week?: string }) => void }) => {
  const me = useMe();
  return <div className="grid gap-4 sm:grid-cols-2"><Field label="Subteam">{(p) => <Select {...p} value={team} onChange={(subteam) => pick({ subteam })} options={o.subteams.map((s) => [s.id, s.name] as const)} />}</Field>
    <Field label="Week">{(p) => <Select {...p} value={week} onChange={(w) => pick({ week: w })} options={[...new Set([...weeks, week])].sort().reverse().map((w) => [w, when(w, me.semester.startsOn)] as const)} />}</Field></div>;
};

/* ---------- Project tracker ---------- */

export function Tracker() {
  const me = useMe(), o = useApi<Overview>("/progress"), { team, week, pick } = usePick(o.data), q = useApi<Progress>(team ? `/progress/${team.id}` : null);
  return <Page title="Project tracker" lead="A short weekly snapshot of each subteam's project, due every Saturday at 11:59 PM." actions={team && <LinkButton plain to={`/lead/slides?subteam=${team.id}&week=${week}`}><IconPresentation size={18} aria-hidden />Make a slide</LinkButton>}>
    <Load q={o}>{(d) => !team ? <Empty>There are no subteams this semester.</Empty> : <>
      {me.user.seesAll && <Card title="This week"><ul>{d.subteams.map((s) => <li key={s.id} className="flex flex-wrap items-center justify-between gap-x-4 border-t border-line"><button className="min-h-12 text-left font-medium hover:text-brand-ink" onClick={() => pick({ subteam: s.id, week: d.week })}>{s.name}</button>{s.submittedAt ? <Badge tone="good" icon={IconCheck}>Sent {fmt(s.submittedAt, { weekday: "short", hour: "numeric", minute: "2-digit" })}</Badge> : <Badge>Not sent yet</Badge>}</li>)}</ul></Card>}
      <Pickers o={d} team={team.id} week={week} weeks={weeksUpTo(d.week, me.semester.startsOn)} pick={pick} />
      <Load q={q}>{(p) => <><SnapshotCard key={`s${p.subteam.id}${p.snapshot?.version}`} p={p} /><EntryCard key={`${p.subteam.id}${week}${p.entries.find((e) => e.weekOf === week)?.version}`} p={p} week={week} />
        {p.entries.length > 0 && <Card title="Every week"><ul>{p.entries.map((e) => <li key={e.id} className="border-t border-line"><button className="block w-full py-3.5 text-left hover:text-brand-ink" aria-current={e.weekOf === week ? "true" : undefined} onClick={() => { pick({ week: e.weekOf }); document.getElementById("week")?.scrollIntoView(); }}><span className="font-medium">{when(e.weekOf, me.semester.startsOn)}</span>{!e.submittedAt && <span className="ml-2 text-sm text-muted">Draft</span>}<span className="line-clamp-2 text-sm text-muted">{e.summary || e.did}</span></button></li>)}</ul></Card>}</>}</Load></>}</Load></Page>;
}

const Text = ({ children }: { children: string }) => <p className="max-w-prose whitespace-pre-wrap">{children}</p>;
function SnapshotCard({ p }: { p: Progress }) {
  const me = useMe(), can = p.canEdit && !me.readOnly, s = p.snapshot, empty = !s || SNAPSHOT.every(([k]) => !s[k]), [edit, setEdit] = useState(false), [v, setV] = useState(() => Object.fromEntries(SNAPSHOT.map(([k]) => [k, s?.[k] ?? ""])) as Record<SnapshotKey, string>);
  const save = useSend(() => api(`/progress/${p.subteam.id}/snapshot`, { method: "PUT", body: { ...v, version: s?.version ?? 0 } }), "Project details saved.");
  return <Card title="Project" actions={can && !edit && <Button kind="plain" onClick={() => setEdit(true)}>{empty ? "Add project details" : "Edit"}</Button>}>
    {edit ? <form className="space-y-4 border-t border-line pt-5" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}><div className="grid gap-4 sm:grid-cols-2">{SNAPSHOT.map(([k, label]) => <Field key={k} label={label} className={k === "goal" ? "sm:col-span-2" : undefined}>{(f) => k === "goal" ? <textarea {...f} className="input" rows={2} maxLength={1000} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} /> : <input {...f} className="input" maxLength={300} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />}</Field>)}</div>
      <div className="flex justify-end gap-2"><Button kind="quiet" onClick={() => setEdit(false)}>Cancel</Button><Button type="submit" busy={save.isPending}>Save</Button></div></form>
      : empty ? <Empty>{can ? "Add the project's name, partners and goal once. They stay here all semester." : "No project details yet."}</Empty>
      : <dl className="grid gap-x-10 border-t border-line sm:grid-cols-2">{SNAPSHOT.filter(([k]) => s[k]).map(([k, label]) => <div key={k} className={cx("pt-4", k === "goal" && "sm:col-span-2")}><dt className="text-sm text-muted">{label}</dt><dd className="whitespace-pre-wrap">{s[k]}</dd></div>)}</dl>}</Card>;
}

function EntryCard({ p, week }: { p: Progress; week: string }) {
  const me = useMe(), now = useNow(), e = p.entries.find((x) => x.weekOf === week), can = p.canEdit && !me.readOnly && week <= weekOf(etDate(now)), [open, setOpen] = useState(!e?.submittedAt);
  const was = useMemo(() => ({ writtenBy: e?.writtenBy || (can ? me.user.name : ""), ...Object.fromEntries(SECTIONS.map(([k]) => [k, e?.[k] ?? ""])) }) as Record<SectionKey | "writtenBy", string>, []), [v, setV] = useState(was), dirty = Object.keys(was).some((k) => v[k as SectionKey] !== was[k as SectionKey]);
  const save = useSend((submit: boolean) => api(`/progress/${p.subteam.id}/weeks/${week}`, { method: "PUT", body: { ...v, version: e?.version ?? 0, submit } }), undefined);
  useEffect(() => { if (!dirty) return; const stop = (x: BeforeUnloadEvent) => x.preventDefault(); addEventListener("beforeunload", stop); return () => removeEventListener("beforeunload", stop); }, [dirty]);
  const late = e?.submittedAt && e.submittedAt > e.dueAt, title = <span id="week" className="scroll-mt-28">{when(week, me.semester.startsOn)}</span>;
  if (!can || !open) return <Card title={title} actions={can && <Button kind="plain" onClick={() => setOpen(true)}>Edit</Button>}>{e && (e.submittedAt || p.canEdit) ? <div className="space-y-5 border-t border-line pt-4"><p className="text-sm text-muted">{e.writtenBy && `Written by ${e.writtenBy}. `}{e.submittedAt ? `Sent ${fmt(e.submittedAt)}${late ? ", after the deadline" : ""}.` : "Still a draft."}</p>{SECTIONS.filter(([k]) => e[k]).map(([k, label]) => <section key={k}><h3>{label}</h3><Text>{e[k]}</Text></section>)}</div> : <Empty>No entry for this week.</Empty>}</Card>;
  return <Card title={title}><form className="space-y-6 border-t border-line pt-5" onSubmit={(x) => { x.preventDefault(); save.mutate(true, { onSuccess: () => toast(e?.submittedAt ? "Changes saved." : "Sent to E-Board.") }); }}>
    <Field label="Written by">{(f) => <input {...f} className="input sm:max-w-md" maxLength={300} value={v.writtenBy} onChange={(x) => setV({ ...v, writtenBy: x.target.value })} />}</Field>
    {me.flags.tickets && <FromIssues subteamId={p.subteam.id} week={week} onDraft={(d) => setV((cur) => ({ ...cur, did: cur.did || d.did, difficult: cur.difficult || d.difficult, nextActions: cur.nextActions || d.nextActions }))} />}
    {SECTIONS.map(([k, label, hint]) => <Field key={k} label={label} hint={hint || undefined}>{(f) => <textarea {...f} className="input field-sizing-content min-h-24" rows={3} maxLength={5000} value={v[k]} onChange={(x) => setV({ ...v, [k]: x.target.value })} />}</Field>)}
    <div className="flex flex-wrap items-center justify-end gap-2">{dirty && <span className="mr-auto text-sm text-muted">Not saved yet</span>}{e?.submittedAt ? <Button kind="quiet" onClick={() => { setV(was); setOpen(false); }}>Cancel</Button> : <Button kind="plain" busy={save.isPending} onClick={() => save.mutate(false, { onSuccess: () => toast("Draft saved.") })}>Save draft</Button>}<Button type="submit" busy={save.isPending}>{e?.submittedAt ? "Save changes" : "Submit week"}</Button></div></form></Card>;
}

/** Fills empty sections from the subteam's issue tracker, when it has one. Nothing already written is replaced. */
function FromIssues({ subteamId, week, onDraft }: { subteamId: string; week: string; onDraft: (d: { did: string; difficult: string; nextActions: string }) => void }) {
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try { const d = await api<{ did: string; difficult: string; nextActions: string }>(`/tickets/teams/${subteamId}/tracker-draft?week=${week}`); if (!d.did && !d.difficult && !d.nextActions) toast("No issue activity to draft from this week."); else { onDraft(d); toast("Filled the empty sections from your issues. Edit before you submit."); } }
    catch (e) { toast((e as Error).message.includes("tracker") || (e as Error).message.includes("exist") ? "This subteam doesn't use the issue tracker." : (e as Error).message, true); } finally { setBusy(false); }
  };
  return <p className="text-sm text-muted"><Button small kind="plain" busy={busy} onClick={go}>Draft from issues</Button> <span className="ml-2">Fills empty sections from what was done, in progress, blocked and planned in the issue tracker.</span></p>;
}

/* ---------- Subteam Slide Generator for GBody ---------- */

const ACCENTS = [["#3971BB", "EWB blue"], ["#1F4E8C", "Navy"], ["#1F7A52", "Green"], ["#B31B1B", "Cornell red"], ["#4A5568", "Slate"]] as const;
const LAYOUTS: (readonly [string, string])[] = [["cards", "Cards"], ["headline", "Headline and cards"], ["list", "Simple list"]];
const FONTS: (readonly [string, string])[] = [["", "Template's font"], ["Georgia", "Georgia"], ["Arial", "Arial"], ["Calibri", "Calibri"]];
const LOOK: Look = { layout: "cards", accent: null, font: null, footer: true, details: true };
/** The candid section starts off the slide, since everyone at G-Body will see it. */
const ON: Record<SectionKey, boolean> = { summary: true, did: true, wentWell: true, difficult: false, decisions: false, nextActions: true, lookingAhead: false };
const remembered = (): Look => { try { return { ...LOOK, ...JSON.parse(localStorage.getItem("ewb-slide-look") ?? "{}") as Partial<Look> }; } catch { return LOOK; } };
const getBytes = async (b: Blob | Response) => new Uint8Array(await b.arrayBuffer());

export function SlideGenerator() {
  const me = useMe(), o = useApi<Overview>("/progress"), { team, week: current, chosen, pick } = usePick(o.data), q = useApi<Progress>(team ? `/progress/${team.id}` : null);
  // Entries are due Saturday and G-Body is the next Monday, so start with the latest one written, not the week that just began.
  const week = chosen ?? q.data?.entries[0]?.weekOf ?? current;
  return <Page title="Subteam Slide Generator for GBody" lead="Turns a week of the project tracker into one editable PowerPoint slide.">
    <Load q={o}>{(d) => !team ? <Empty>There are no subteams this semester.</Empty> : <><Pickers o={d} team={team.id} week={week} weeks={weeksUpTo(d.week, me.semester.startsOn)} pick={pick} />
      <Load q={q}>{(p) => { const e = p.entries.find((x) => x.weekOf === week && (x.submittedAt || p.canEdit)); return e ? <Maker key={e.id + e.version} p={p} e={e} teams={d.subteams.map((s) => s.name)} /> : <div className="border-t border-line pt-5"><p className="text-muted">{p.subteam.name} has no tracker entry for {weekRange(week)}.</p>{p.canEdit && <p className="mt-4"><LinkButton to={`/lead/progress?subteam=${p.subteam.id}&week=${week}`}>Write this week's entry</LinkButton></p>}</div>; }}</Load></>}</Load></Page>;
}

function Maker({ p, e, teams }: { p: Progress; e: Entry; teams: string[] }) {
  const me = useMe(), [ewb, setEwb] = useState<Template | null>(null), [mine, setMine] = useState<{ name: string; t: Template } | null>(null), [look, setLook] = useState(remembered), [err, setErr] = useState<string | null>(null), [fonts, setFonts] = useState(0);
  const [title, setTitle] = useState(`${p.subteam.name} Weekly Update`), [on, setOn] = useState(ON), [words, setWords] = useState(() => Object.fromEntries(SECTIONS.map(([k]) => [k, e[k]])) as Record<SectionKey, string>);
  useEffect(() => { fetch("/ewb-template.pptx").then(getBytes).then((b) => setEwb(readTemplate(b, true))).catch(() => setErr("The EWB Cornell template didn't load. Reload the page to try again.")); }, []);
  // Text is measured to fit it, so measure again once the slide font has arrived.
  useEffect(() => { Promise.all([400, 700].map((w) => document.fonts.load(`${w} 20px "EB Garamond Variable"`))).then(() => setFonts(1)); }, []);
  const set = (v: Partial<Look>) => setLook((l) => { const n = { ...l, ...v }; localStorage.setItem("ewb-slide-look", JSON.stringify({ ...n, layoutPath: undefined })); return n; });
  const t = mine?.t ?? ewb, tokens = !!mine?.t.tokens.length, face = t ? fontOf(t, look) : "", css = face === "EB Garamond" ? "EB Garamond Variable" : face;
  const content: Content = { title, lead: on.summary ? words.summary : "", blocks: SECTIONS.filter(([k]) => k !== "summary" && on[k]).map(([k, label]) => ({ label, text: words[k] })), details: p.snapshot ? [["Project", p.snapshot.project], ["Phase", p.snapshot.phase], ["Next milestone", p.snapshot.milestone]] : [], footer: teams.map((name) => ({ name: name === "Digital Agriculture" ? "Digital Ag" : name === "Software Development" ? "Software" : name, on: name === p.subteam.name })) };
  const slide = useMemo(() => (t && !tokens ? compose(content, look, t, measurer(css)) : null), [t, tokens, look, JSON.stringify(content), fonts]);
  async function choose(f: File | undefined) {
    if (!f) return; setErr(null);
    try { if (f.size > 60_000_000) throw new Error("That file is over 60 MB. Delete some of its slides and try again."); const got = readTemplate(await getBytes(f)); setMine({ name: f.name, t: got }); setLook((l) => ({ ...l, accent: null, font: null, layoutPath: undefined })); }
    catch (x) { setErr(x instanceof Error ? x.message : "That file couldn't be read."); }
  }
  function make() {
    if (!t) return; setErr(null);
    const dates = weekRange(e.weekOf), file = `${p.subteam.name} ${e.weekOf} GBody slide.pptx`;
    try {
      const s = p.snapshot;
      download(file, tokens ? fillTokens(t, { title, subteam: p.subteam.name, week: weekName(e.weekOf, me.semester.startsOn), dates, summary: words.summary, what_we_did: words.did, what_went_well: words.wentWell, what_was_difficult: words.difficult, decisions: words.decisions, next_actions: words.nextActions, looking_ahead: words.lookingAhead, project: s?.project ?? "", partners: s?.partners ?? "", goal: s?.goal ?? "", phase: s?.phase ?? "", mentor: s?.mentor ?? "", milestone: s?.milestone ?? "", written_by: e.writtenBy }) : build(slide!, look, t)); toast("Slide downloaded.");
    } catch (x) { setErr(x instanceof Error ? x.message : "The slide couldn't be made."); }
  }
  const unknown = mine?.t.tokens.filter((x) => !KNOWN.includes(x)) ?? [], ready = tokens || (!!slide && (slide.shapes.some((s) => s.paras) || !!title));
  return <div className="grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_19rem]">
    <div className="min-w-0 space-y-5 lg:col-start-1 lg:row-start-1">
      {err && <Notice tone="bad">{err}</Notice>}
      {!e.submittedAt && <Notice tone="warn">This week's entry is still a draft.</Notice>}
      {tokens ? <Notice tone="good" title={`${mine!.name} has markers to fill in`}>{mine!.t.tokens.map((x) => `{{${x}}}`).join(", ")}. The slide keeps your design, so open the download to see it.{unknown.length > 0 && ` These don't match anything in the tracker and will be blank: ${unknown.join(", ")}.`}</Notice>
        : slide && t ? <Preview s={slide} t={t} face={css} /> : !err && <div role="status" className="aspect-video w-full animate-pulse rounded-lg bg-line"><span className="sr-only">Loading the preview…</span></div>}
      {mine && !tokens && <p className="text-sm text-muted">This preview shows where your text goes. Your template's own background and logo appear in the download.</p>}
      {slide && slide.cut.length > 0 && <Notice tone="warn" title="Some text is too long for the slide">{slide.cut.join(", ")} {slide.cut.length === 1 ? "ends" : "end"} with "…". Shorten {slide.cut.length === 1 ? "it" : "them"} below, or turn off a section.</Notice>}
      {slide && !slide.cut.length && slide.size < 15 && <p className="flex items-start gap-2 text-sm text-warn"><IconAlertTriangle size={17} className="mt-0.5 shrink-0" aria-hidden />The text is getting small to read from the back of the room. Fewer words or sections will make it bigger.</p>}
      <Button className="w-full sm:w-auto" disabled={!ready} onClick={make}><IconDownload size={18} aria-hidden />Download slide (.pptx)</Button>
    </div>
    <aside className="space-y-8 lg:col-start-2 lg:row-span-2 lg:row-start-1">
      <Card title="Template"><fieldset className="space-y-1"><legend className="sr-only">Template</legend>
        <label className="flex min-h-11 cursor-pointer items-center gap-3"><input type="radio" name="template" className="size-5 accent-brand-ink" checked={!mine} onChange={() => { setMine(null); setErr(null); }} />EWB Cornell Template</label>
        <label className="flex min-h-11 cursor-pointer items-center gap-3 has-focus-visible:outline-2"><input type="radio" name="template" className="pointer-events-none size-5 accent-brand-ink" tabIndex={-1} checked={!!mine} readOnly /><span className="min-w-0 flex-1 truncate">{mine ? mine.name : "Your own PowerPoint file"}</span><span className="text-sm text-brand-ink underline underline-offset-4">{mine ? "Change" : "Choose"}</span><input type="file" aria-label="Choose your own PowerPoint template" className="sr-only" accept=".pptx,.potx" onChange={(x) => { void choose(x.target.files?.[0]); x.target.value = ""; }} /></label></fieldset>
        <details className="mt-2 text-sm"><summary className="min-h-9 text-muted">How your own template works</summary><p className="mt-1 text-muted">Your file's fonts, colors and background are used for a new slide. To control every position yourself, type markers such as {"{{summary}}"} in your slide and they'll be replaced.</p><p className="mt-2 break-words text-muted">{KNOWN.map((x) => `{{${x}}}`).join(" ")}</p><p className="mt-2 text-muted">The file stays on your computer.</p></details></Card>
      {!tokens && <Card title="Format"><div className="space-y-5">
        <Field label="Layout">{(f) => <Select {...f} value={look.layout} onChange={(v) => set({ layout: v as Look["layout"] })} options={LAYOUTS} />}</Field>
        {mine && mine.t.layouts.length > 1 && <Field label="Background layout in your file">{(f) => <Select {...f} value={layoutOf(mine.t, look).path} onChange={(v) => set({ layoutPath: v })} options={mine.t.layouts.map((l) => [l.path, l.name] as const)} />}</Field>}
        <fieldset><legend className="mb-1.5 text-sm font-medium">Accent color</legend><div className="flex flex-wrap items-center gap-2">
          {mine && <button aria-pressed={!look.accent} onClick={() => set({ accent: null })} className={cx("min-h-9 rounded-lg border px-3 text-sm", !look.accent ? "border-ink font-medium" : "border-line-strong")}>Template's</button>}
          {ACCENTS.map(([c, name]) => { const sel = look.accent === c || (!look.accent && !mine && c === ACCENTS[0][0]); return <button key={c} title={name} aria-label={name} aria-pressed={sel} onClick={() => set({ accent: c })} className={cx("grid size-9 place-items-center rounded-full text-white ring-offset-2 ring-offset-page", sel && "ring-2 ring-ink")} style={{ background: c }}>{sel && <IconCheck size={18} aria-hidden />}</button>; })}
          <label className="flex min-h-9 cursor-pointer items-center gap-2 text-sm"><input type="color" aria-label="Your own accent color" className="size-9 cursor-pointer rounded-lg border border-line-strong bg-white p-1" value={look.accent ?? t?.colors.accent ?? "#3971BB"} onChange={(x) => set({ accent: x.target.value.toUpperCase() })} />Other</label></div></fieldset>
        <Field label="Font">{(f) => <Select {...f} value={look.font ?? ""} onChange={(v) => set({ font: v || null })} options={FONTS} />}</Field>
        <div><Check label="Project details" hint={p.snapshot ? "Name, phase and next milestone" : "Add them in the project tracker first"} disabled={!p.snapshot} checked={look.details && !!p.snapshot} onChange={(details) => set({ details })} /><Check label="Subteam tabs along the bottom" checked={look.footer} onChange={(footer) => set({ footer })} /></div></div></Card>}
    </aside>
    <div className="min-w-0 lg:col-start-1 lg:row-start-2"><Card title="Words on the slide"><p className="mb-5 text-sm text-muted">Edits here change only the slide, not the tracker. Put each point on its own line.</p>
      <div className="space-y-5"><Field label="Title">{(f) => <input {...f} className="input" maxLength={120} value={title} onChange={(x) => setTitle(x.target.value)} />}</Field>
        {SECTIONS.map(([k, label]) => <div key={k} className="border-t border-line pt-3">{tokens ? <p className="py-1.5 text-sm font-medium">{label}</p> : <Check label={label} checked={on[k]} onChange={(v) => setOn({ ...on, [k]: v })} hint={k === "difficult" ? "Everyone at G-Body will see this, so it starts off" : !words[k] && on[k] ? "Empty in the tracker, so it won't show" : undefined} />}{(tokens || on[k]) && <textarea aria-label={`${label} on the slide`} className="input field-sizing-content mt-1.5 min-h-20" rows={2} value={words[k]} onChange={(x) => setWords({ ...words, [k]: x.target.value })} />}</div>)}</div></Card></div>
  </div>;
}
const KNOWN = ["title", "subteam", "week", "dates", "summary", "what_we_did", "what_went_well", "what_was_difficult", "decisions", "next_actions", "looking_ahead", "project", "partners", "goal", "phase", "mentor", "milestone", "written_by"];

/** Draws the same shapes the .pptx gets, scaled to whatever width the page gives it. */
function Preview({ s, t, face }: { s: Slide; t: Template; face: string }) {
  const u = (n: number) => `${(n * 100) / WIDTH}cqw`, css = (i?: Ink) => i && (i.alpha ? `color-mix(in srgb, ${i.hex} ${i.alpha * 100}%, transparent)` : i.hex), b = s.title.box;
  return <div role="img" aria-label={`Preview: ${s.title.text}`} className="@container w-full border border-line shadow-sm"><div className="relative overflow-hidden leading-none" style={{ height: u(s.height), background: t.colors.page, fontFamily: `"${face}", ${/garamond|georgia|times/i.test(face) ? "Georgia, serif" : "Arial, sans-serif"}` }}>
    {t.builtIn && <img src="/logo.webp" alt="" className="absolute" style={{ left: u(902.9), top: u(21.6), width: u(96), height: u(57.6) }} />}
    <div className="absolute whitespace-nowrap" style={{ left: u(b.x + 2), top: u(b.y + 2), width: u(b.w), height: u(b.h), fontSize: u(s.title.size), color: s.title.ink.hex, fontWeight: t.builtIn ? 700 : 400 }}>{s.title.text}</div>
    {s.shapes.map((x, i) => <div key={i} className="absolute flex flex-col" style={{ left: u(x.x), top: u(x.y), width: u(x.w), height: u(x.h), background: css(x.fill), outline: x.stroke && `max(1px, ${u(1.2)}) ${x.dash ? "dashed" : "solid"} ${css(x.stroke)}`, color: css(x.color), justifyContent: x.middle ? "center" : "flex-start", textAlign: x.align ? "center" : "left", padding: `${u(x.pad?.[1] ?? 0)} ${u(x.pad?.[0] ?? 0)}`, fontSize: u(x.size ?? 16), lineHeight: 1.2 }}>
      {x.paras?.map((p, j) => <div key={j} style={{ marginTop: j ? "0.32em" : 0, paddingLeft: p.bullet ? "0.95em" : 0, textIndent: p.bullet ? "-0.95em" : 0 }}>{p.bullet && <span className="inline-block" style={{ width: "0.95em", textIndent: 0 }}>&bull;</span>}{p.runs.map((r, k) => <span key={k} style={{ fontWeight: r.b ? 700 : 400, color: css(r.c), whiteSpace: "pre-wrap" }}>{r.t}</span>)}</div>)}</div>)}
  </div></div>;
}
