import "@fontsource-variable/montserrat/wght.css";
import "@fontsource-variable/source-serif-4/wght.css";
import "@fontsource-variable/source-serif-4/wght-italic.css";
import { IconArrowLeft, IconArrowRight, IconDownload, IconExternalLink, IconMaximize, IconPresentation, IconQrcode, IconX } from "@tabler/icons-react";
import qrcode from "qrcode-generator";
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { weekRange } from "@shared/progress.ts";
import { fmt } from "@shared/time.ts";
import { download, useApi } from "../lib/api.ts";
import { type Box, composeDeck, type DeckSlide, type Extra, freshen, H, hexOf, type Item, type Kind, linesOf, type Pic, type Plan, type Style, STYLES, W, writeDeck } from "../lib/deck.ts";
import { askGoogle, loadGoogle, toGoogleSlides } from "../lib/google.ts";
import { keep, kept } from "../lib/keep.ts";
import { codeNote, useAwake, useMeetingCode } from "../lib/live.tsx";
import { measurer } from "../lib/slide.ts";
import { Button, Card, Check, cx, Empty, Field, Load, Notice, Page, Select, toast, useMe } from "../lib/ui.tsx";

interface Start { meetings: { id: string; title: string; startsAt: number }[]; subteams: { id: string; name: string; update: { weekOf: string; did: string; nextActions: string } | null }[]; exec: { id: string; name: string }[]; due: { title: string; dueAt: number }[] }
type Meeting = Start["meetings"][number];
const newId = () => crypto.randomUUID(), codeLink = (id: string) => `${location.origin}/present/attendance/${id}`, keyOf = (netid: string, meetingId: string) => `gbody:${netid}:${meetingId}`;

/* ---------- Pictures ---------- */

/** Reads a picture. Big ones are made smaller, so the file stays quick to upload. GIFs are kept as they are, so they still move. */
async function toPic(file: Blob, alt: string): Promise<Pic> {
  if (file.type === "image/gif" && file.size > 15_000_000) throw new Error("That GIF is over 15 MB. Choose a smaller one.");
  const img = new Image(), url = URL.createObjectURL(file); img.src = url;
  try { await img.decode(); } catch { URL.revokeObjectURL(url); throw new Error("That picture couldn't be opened. Use a JPG, PNG, WebP or GIF."); }
  const w = img.naturalWidth, h = img.naturalHeight, raw = file.type === "image/gif" ? "gif" : file.type === "image/png" && file.size < 1_500_000 ? "png" : null;
  if (raw) return { bytes: new Uint8Array(await file.arrayBuffer()), type: raw, w, h, src: url, alt };
  const k = Math.min(1, 1800 / Math.max(w, h)), c = document.createElement("canvas"); c.width = Math.round(w * k); c.height = Math.round(h * k);
  const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
  const out = await new Promise<Blob>((done, fail) => c.toBlob((b) => (b ? done(b) : fail(new Error("That picture couldn't be read."))), "image/jpeg", 0.86));
  return { bytes: new Uint8Array(await out.arrayBuffer()), type: "jpeg", w: c.width, h: c.height, src: URL.createObjectURL(out), alt };
}
/** A code to scan for a web address, or null if it isn't one. */
async function toQr(link: string): Promise<Pic | null> {
  if (!/^https?:\/\/[^\s]+\.[^\s]+$/.test(link.trim())) return null;
  try {
    const q = qrcode(0, "M"); q.addData(link.trim()); q.make();
    const n = q.getModuleCount(), cell = 12, edge = 3, size = (n + edge * 2) * cell, c = document.createElement("canvas"); c.width = c.height = size;
    const g = c.getContext("2d")!; g.fillStyle = "#fff"; g.fillRect(0, 0, size, size); g.fillStyle = "#000";
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) g.fillRect((x + edge) * cell, (y + edge) * cell, cell, cell);
    const b = await new Promise<Blob | null>((done) => c.toBlob(done, "image/png")); return b && { bytes: new Uint8Array(await b.arrayBuffer()), type: "png", w: size, h: size, src: URL.createObjectURL(b), alt: `Code to scan for ${link.trim()}` };
  } catch { return null; } // too long for a code
}
/** Kept pictures come back without their preview address, which only lasts as long as the page. */
const revive = <T,>(v: T): T => {
  if (Array.isArray(v)) return v.map(revive) as T;
  if (!v || typeof v !== "object" || v instanceof Uint8Array) return v;
  const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, revive(x)])) as Record<string, unknown>;
  if (o.bytes instanceof Uint8Array) o.src = URL.createObjectURL(new Blob([o.bytes as Uint8Array<ArrayBuffer>], { type: `image/${o.type as string}` }));
  return o as T;
};

/* ---------- Starting a deck ---------- */

const day = (at: number) => fmt(at, { weekday: "short", month: "short", day: "numeric" });
const updateOf = (u: { did: string; nextActions: string } | null) => (u ? [...linesOf(u.did), ...linesOf(u.nextActions).map((l) => `Next: ${l}`)].join("\n") : "");
function begin(d: Start, m: Meeting, last: Plan | undefined, cover: Pic | null): Plan {
  const had = (x: { items: Item[] } | undefined, id: string) => x?.items.find((i) => i.id === id)?.on ?? true;
  return {
    style: last?.style ?? "red", date: fmt(m.startsAt, { month: "long", day: "numeric", year: "numeric" }), welcome: last?.welcome ?? "Sit next to someone who isn't on your subteam and get to know them :)", cover: last ? last.cover : cover,
    question: { on: true, text: "", more: "", pic: null }, playlist: { url: last?.playlist.url ?? "", qr: last?.playlist.qr ?? null }, attendance: { on: true, pic: null, link: codeLink(m.id) },
    announcements: { on: true, again: last?.announcements.again ?? true, pic: null, groups: [{ id: newId(), title: "Assignments", text: d.due.map((x) => `${x.title}: due ${day(x.dueAt)}`).join("\n") }, { id: newId(), title: "nEWBs", text: "" }, { id: newId(), title: "Miscellaneous", text: "" }] },
    subteams: { on: last?.subteams.on ?? true, minutes: last?.subteams.minutes ?? 5, items: d.subteams.map((s) => ({ id: s.id, name: s.name, on: had(last?.subteams, s.id), text: updateOf(s.update), auto: updateOf(s.update), pic: null })) },
    exec: { on: last?.exec.on ?? true, minutes: last?.exec.minutes ?? 5, items: d.exec.map((s) => ({ id: s.id, name: s.name, on: had(last?.exec, s.id), text: "", pic: null })) },
    extras: [],
  };
}

export function GBodyDeck() {
  const me = useMe(), q = useApi<Start>("/gbody"), [params, setParams] = useSearchParams();
  return <Page title="GBody Slide Generator" lead="Fill in what's new this week and get the whole G-Body deck, ready to edit in Google Slides.">
    <Load q={q}>{(d) => {
      const next = d.meetings.find((m) => m.startsAt > me.now - 3 * 3_600_000) ?? d.meetings.at(-1), m = d.meetings.find((x) => x.id === params.get("meeting")) ?? next;
      return !m ? <Empty>There are no G-Body meetings coming up. Add one under Meetings first.</Empty> : <><Field label="Meeting" className="max-w-md">{(p) => <Select {...p} value={m.id} onChange={(meeting) => setParams({ meeting }, { replace: true })} options={d.meetings.map((x) => [x.id, `${x.title}, ${day(x.startsAt)}`] as const)} />}</Field><Draft key={m.id} d={d} m={m} /></>;
    }}</Load></Page>;
}

/** Picks up where they left off, or starts from the last deck they made. */
function Draft({ d, m }: { d: Start; m: Meeting }) {
  const me = useMe(), key = keyOf(me.user.netid, m.id), lastKey = `gbody:${me.user.netid}:last`, [plan, setPlan] = useState<Plan | null>(null), [kepts, setKept] = useState(true), fresh = async () => begin(d, m, revive(await kept<Plan>(lastKey)), await fetch("/team.webp").then((r) => r.blob()).then((b) => toPic(b, "The EWB Cornell chapter")).catch(() => null));
  useEffect(() => { let on = true; void (async () => { const p = revive(await kept<Plan>(key)); const next = p ? { ...p, attendance: { ...p.attendance, link: codeLink(m.id) }, subteams: { ...p.subteams, items: freshen(p.subteams.items, d.subteams.map((s) => ({ ...s, text: updateOf(s.update) }))) } } : await fresh(); if (on) setPlan(next); })(); return () => { on = false; }; }, [key]);
  useEffect(() => { if (!plan) return; const t = setTimeout(() => { void keep(key, plan).then(setKept); void keep(lastKey, plan); }, 600); return () => clearTimeout(t); }, [plan]);
  if (!plan) return <p role="status" className="text-muted">Getting your slides ready…</p>;
  return <Editor d={d} m={m} p={plan} kept={kepts} set={(f) => setPlan((x) => ({ ...x!, ...f(x!) }))} onReset={async () => { if (confirm("Clear everything you've filled in for this meeting and start again?")) setPlan(await fresh()); }} />;
}

/* ---------- Filling it in ---------- */

type Set = (f: (p: Plan) => Partial<Plan>) => void;
const KINDS: { kind: Kind; label: string; text: string; hint: string }[] = [
  { kind: "text", label: "Text", text: "Points", hint: "One on each line." },
  { kind: "form", label: "Form to sign up", text: "What it's for", hint: "One point on each line." },
  { kind: "photos", label: "Photos", text: "Caption", hint: "Optional." },
  { kind: "places", label: "Leaderboard", text: "Places", hint: "One on each line, such as: 1st place, 22 points: Sam and Jo" },
  { kind: "names", label: "List of names", text: "Names", hint: "One on each line. They're set in columns." },
];
const Lines = ({ label, hint, value, onChange, rows = 3, placeholder }: { label: string; hint?: string; value: string; onChange: (v: string) => void; rows?: number; placeholder?: string }) => <Field label={label} hint={hint}>{(f) => <textarea {...f} className="input field-sizing-content" rows={rows} maxLength={4000} placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)} />}</Field>;
const Line = ({ label, hint, value, onChange, type = "text" }: { label: string; hint?: string; value: string; onChange: (v: string) => void; type?: string }) => <Field label={label} hint={hint}>{(f) => <input {...f} type={type} className="input" maxLength={type === "url" ? 1000 : 200} value={value} onChange={(e) => onChange(e.target.value)} />}</Field>;
const Minutes = ({ value, onChange }: { value: number; onChange: (v: number) => void }) => <Field label="Minutes to show on the slide" hint="0 leaves it off.">{(f) => <input {...f} type="number" inputMode="numeric" min={0} max={60} className="input !w-24" value={value} onChange={(e) => onChange(Math.max(0, Math.min(60, Math.round(Number(e.target.value)) || 0)))} />}</Field>;
const quiet = "inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-brand-ink underline-offset-4 hover:underline has-focus-visible:outline-2";

function Pictures({ label, pics, onChange, max = 1 }: { label: string; pics: Pic[]; onChange: (p: Pic[]) => void; max?: number }) {
  const [busy, setBusy] = useState(false);
  async function add(files: FileList | null) {
    if (!files?.length) return; setBusy(true);
    try { const got: Pic[] = []; for (const f of [...files].slice(0, Math.max(1, max - pics.length))) got.push(await toPic(f, f.name.replace(/\.\w+$/, ""))); onChange(max === 1 ? got : [...pics, ...got]); if (max > 1 && files.length > max - pics.length) toast(`Only ${max} pictures fit on a slide.`, true); }
    catch (e) { toast((e as Error).message, true); } finally { setBusy(false); }
  }
  return <div role="group" aria-label={label} className="flex flex-wrap items-center gap-x-4 gap-y-2">
    {pics.map((p, i) => <span key={p.src} className="inline-flex items-center gap-2"><img src={p.src} alt={p.alt} className="h-14 w-auto max-w-24 rounded object-cover" /><button type="button" className="min-h-11 text-sm text-muted underline-offset-4 hover:text-ink hover:underline" aria-label={`Remove ${p.alt || "picture"}`} onClick={() => onChange(pics.filter((_, k) => k !== i))}>Remove</button></span>)}
    {(max === 1 || pics.length < max) && <label className={quiet}>{busy ? "Adding…" : max > 1 ? "Add pictures" : pics.length ? `Change ${label}` : `Add ${/^your/.test(label) ? "" : "a "}${label}`}<input type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple={max > 1} className="sr-only" disabled={busy} onChange={(e) => { void add(e.target.files); e.target.value = ""; }} /></label>}</div>;
}
const One = ({ label = "picture", pic, onChange }: { label?: string; pic: Pic | null; onChange: (p: Pic | null) => void }) => <Pictures label={label} pics={pic ? [pic] : []} onChange={(l) => onChange(l[0] ?? null)} />;
const Part = ({ title, on, onChange, children }: { title: string; on: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) => <Card title={title}><div className="border-t border-line pt-2"><Check label={`Include ${title.toLowerCase()}`} checked={on} onChange={onChange} />{on && <div className="mt-3 space-y-5">{children}</div>}</div></Card>;

function Teams({ title, k, p, set, note }: { title: string; k: "subteams" | "exec"; p: Plan; set: Set; note: (id: string) => string | null }) {
  const s = p[k], put = (v: Partial<Plan["exec"]>) => set((x) => ({ [k]: { ...x[k], ...v } })), item = (id: string, v: Partial<Item>) => set((x) => ({ [k]: { ...x[k], items: x[k].items.map((i) => (i.id === id ? { ...i, ...v } : i)) } }));
  return <Part title={title} on={s.on} onChange={(on) => put({ on })}><Minutes value={s.minutes} onChange={(minutes) => put({ minutes })} />
    {s.items.map((i) => <div key={i.id} className="border-t border-line pt-2"><Check label={i.name} hint={note(i.id) ?? undefined} checked={i.on} onChange={(on) => item(i.id, { on })} />
      {i.on && <div className="mt-1 space-y-1"><textarea aria-label={`${i.name}'s update`} className="input field-sizing-content" rows={2} maxLength={4000} placeholder={k === "exec" ? "Optional. Leave it empty and they just talk." : "One point on each line"} value={i.text} onChange={(e) => item(i.id, { text: e.target.value })} /><One pic={i.pic} onChange={(pic) => item(i.id, { pic })} /></div>}</div>)}</Part>;
}
function Own({ e, i, set }: { e: Extra; i: number; set: Set }) {
  const k = KINDS.find((x) => x.kind === e.kind)!, put = (v: Partial<Extra>) => set((p) => ({ extras: p.extras.map((x) => (x.id === e.id ? { ...x, ...v } : x)) }));
  useEffect(() => { if (e.kind !== "form") return; let on = true; const t = setTimeout(() => { void toQr(e.link).then((qr) => { if (on) put({ qr }); }); }, 300); return () => { on = false; clearTimeout(t); }; }, [e.link]);
  return <fieldset className="space-y-4 border-t border-line pt-4"><legend className="sr-only">{k.label} slide</legend>
    <div className="flex items-center justify-between gap-4"><h3>{k.label}</h3><span className="flex gap-4">{i > 0 && <button type="button" className={quiet} onClick={() => set((p) => { const l = [...p.extras]; [l[i - 1], l[i]] = [l[i]!, l[i - 1]!]; return { extras: l }; })}>Move up</button>}<button type="button" className={quiet} onClick={() => set((p) => ({ extras: p.extras.filter((x) => x.id !== e.id) }))}>Remove slide</button></span></div>
    <Line label="Title" value={e.title} onChange={(title) => put({ title })} />
    {e.kind === "form" && <Line type="url" label="Link to the form" hint="Makes the code to scan." value={e.link} onChange={(link) => put({ link })} />}
    <Lines label={k.text} hint={k.hint} value={e.text} onChange={(text) => put({ text })} />
    {e.kind === "photos" ? <Pictures label="Pictures" max={6} pics={e.pics} onChange={(pics) => put({ pics })} /> : (e.kind === "text" || e.kind === "places") && <Pictures label="picture" pics={e.pics} onChange={(pics) => put({ pics })} />}
    <Field label="Where it goes">{(f) => <Select {...f} value={e.where} onChange={(where) => put({ where: where as Extra["where"] })} options={[["before", "After announcements"], ["after", "After the updates"]]} />}</Field>
    {(e.kind === "text" || e.kind === "form") && <Minutes value={e.minutes} onChange={(minutes) => put({ minutes })} />}</fieldset>;
}

/** Text is measured to fit it, so this changes once the slide font has arrived. */
function useMeasure() {
  const [fonts, setFonts] = useState(0); useEffect(() => { void Promise.all([400, 700].map((w) => document.fonts.load(`${w} 20px "Montserrat Variable"`))).then(() => setFonts(1)); }, []);
  return useMemo(() => measurer("Montserrat Variable"), [fonts]);
}
/** What was on screen when they pressed Present, so the last few words typed are there too. */
let handoff: { key: string; plan: Plan } | null = null;

function Editor({ d, m, p, set, kept: saved, onReset }: { d: Start; m: Meeting; p: Plan; set: Set; kept: boolean; onReset: () => void }) {
  const me = useMe(), go = useNavigate(), config = useApi<{ clientId: string }>("/auth/config"), measure = useMeasure(), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [made, setMade] = useState<string | null>(null), later = useDeferredValue(p), name = `GBody ${fmt(m.startsAt, { month: "2-digit", day: "2-digit", year: "2-digit" }).replaceAll("/", "_")}`;
  useEffect(() => { loadGoogle().catch(() => {}); }, []);
  const slides = useMemo(() => composeDeck(later, measure), [later, measure]);
  const file = () => new Blob([writeDeck(composeDeck(p, measure), p.style, name)], { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" });
  const wait = useRef<ReturnType<typeof setTimeout>>(undefined), song = (url: string) => { set((x) => ({ playlist: { ...x.playlist, url } })); clearTimeout(wait.current); wait.current = setTimeout(() => { void toQr(url).then((qr) => set((x) => ({ playlist: { ...x.playlist, qr } }))); }, 300); };
  async function send() {
    if (!config.data) return; setErr(null); setMade(null); setBusy(true);
    try { const token = await askGoogle(config.data.clientId, "https://www.googleapis.com/auth/drive.file"); if (token) { setMade(await toGoogleSlides(token, file(), name)); toast("Your slides are in Google Drive."); } } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  const group = (id: string, v: { title?: string; text?: string }) => set((x) => ({ announcements: { ...x.announcements, groups: x.announcements.groups.map((g) => (g.id === id ? { ...g, ...v } : g)) } })), a = p.announcements;
  return <div className="grid gap-x-12 gap-y-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,25rem)]">
    <div className="min-w-0 space-y-12">
      <Card title="Cover"><div className="space-y-5 border-t border-line pt-4"><Line label="Date" value={p.date} onChange={(date) => set(() => ({ date }))} /><Lines label="Line under the title" rows={2} value={p.welcome} onChange={(welcome) => set(() => ({ welcome }))} /><One label="cover picture" pic={p.cover} onChange={(cover) => set(() => ({ cover }))} /><p className="text-sm text-muted">The agenda is written for you from what you include below.</p></div></Card>
      <Part title="Question of the day" on={p.question.on} onChange={(on) => set((x) => ({ question: { ...x.question, on } }))}><Lines label="Question" rows={2} hint="The slide appears once there's a question." value={p.question.text} onChange={(text) => set((x) => ({ question: { ...x.question, text } }))} /><Line label="Follow-up" hint="Optional, such as: and your go-to order" value={p.question.more} onChange={(more) => set((x) => ({ question: { ...x.question, more } }))} /><One pic={p.question.pic} onChange={(pic) => set((x) => ({ question: { ...x.question, pic } }))} /><Line type="url" label="Playlist link" hint="Optional. Adds a code to scan, and it's remembered for next time." value={p.playlist.url} onChange={song} /></Part>
      <Part title="Attendance" on={p.attendance.on} onChange={(on) => set((x) => ({ attendance: { ...x.attendance, on } }))}><p className="text-sm text-muted">Press <b>Present with the live code</b> and the live check-in code is on this slide, changing every 20 seconds like it does on the website. Google Slides and PowerPoint can't show a live code, so there the slide has a button that opens it. To use your own code instead, add a picture of it.</p><One label="your own code" pic={p.attendance.pic} onChange={(pic) => set((x) => ({ attendance: { ...x.attendance, pic } }))} /></Part>
      <Part title="Announcements" on={a.on} onChange={(on) => set((x) => ({ announcements: { ...x.announcements, on } }))}><p className="text-sm text-muted">One announcement on each line. Empty groups are left out, and a long list carries on to another slide.</p>
        {a.groups.map((g) => <div key={g.id} className="space-y-2"><div className="flex items-center gap-4"><input aria-label="Group name" className="input font-medium" maxLength={60} placeholder="Group name" value={g.title} onChange={(e) => group(g.id, { title: e.target.value })} /><button type="button" className={cx(quiet, "shrink-0")} aria-label={`Remove ${g.title || "this group"}`} onClick={() => set((x) => ({ announcements: { ...x.announcements, groups: x.announcements.groups.filter((y) => y.id !== g.id) } }))}>Remove</button></div><textarea aria-label={`${g.title || "Group"} announcements`} className="input field-sizing-content" rows={2} maxLength={4000} value={g.text} onChange={(e) => group(g.id, { text: e.target.value })} /></div>)}
        <Button kind="plain" onClick={() => set((x) => ({ announcements: { ...x.announcements, groups: [...x.announcements.groups, { id: newId(), title: "", text: "" }] } }))}>Add a group</Button><One pic={a.pic} onChange={(pic) => set((x) => ({ announcements: { ...x.announcements, pic } }))} /><Check label="Show them again at the end" checked={a.again} onChange={(again) => set((x) => ({ announcements: { ...x.announcements, again } }))} /></Part>
      <Teams title="Subteam updates" k="subteams" p={p} set={set} note={(id) => { const u = d.subteams.find((s) => s.id === id)?.update; return u ? `From their tracker, ${weekRange(u.weekOf)}` : "Nothing sent in their tracker lately"; }} />
      <Teams title="Exec team updates" k="exec" p={p} set={set} note={() => null} />
      <Card title="Your own slides"><div className="space-y-6">{p.extras.map((e, i) => <Own key={e.id} e={e} i={i} set={set} />)}<div className="border-t border-line pt-4"><p className="mb-3 text-sm text-muted">Add a slide</p><div className="flex flex-wrap gap-2">{KINDS.map((k) => <Button key={k.kind} kind="plain" onClick={() => set((x) => ({ extras: [...x.extras, { id: newId(), kind: k.kind, where: k.kind === "places" || k.kind === "names" ? "after" : "before", title: "", text: "", link: "", minutes: k.kind === "form" ? 5 : 0, pics: [] }] }))}>{k.label}</Button>)}</div></div></div></Card>
    </div>
    <div className="min-w-0"><div className="space-y-5 lg:sticky lg:top-28">
      <div className="space-y-3">{err && <Notice tone="bad">{err}</Notice>}
        {made && <Notice tone="good" title="Your slides are ready"><p>They're in your Google Drive and only you can see them. Share them from Google Slides so others can edit.</p><a className="link mt-1 inline-flex min-h-11 items-center gap-1.5" href={made} target="_blank" rel="noreferrer">Open in Google Slides<IconExternalLink size={16} aria-hidden /></a><p>Once it's edited, <Link className="link" to={`/lead/present?meeting=${m.id}&link=${encodeURIComponent(made)}`}>bring it back to present it</Link> with your changes and the live code.</p></Notice>}
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1"><Button className="min-h-12" busy={busy} disabled={!config.data} onClick={send}>Send to Google Slides</Button><Button kind="plain" className="min-h-12" onClick={() => { setErr(null); try { download(`${name}.pptx`, file()); toast("Downloaded. Upload it to Google Drive, then open it with Google Slides."); } catch { setErr("The slides couldn't be made. Remove the last picture you added and try again."); } }}><IconDownload size={18} aria-hidden />Download PowerPoint</Button><Button kind="plain" className="min-h-12 sm:col-span-2 lg:col-span-1" onClick={() => { handoff = { key: keyOf(me.user.netid, m.id), plan: p }; go(`/present/gbody/${m.id}`); }}><IconPresentation size={18} aria-hidden />Present with the live code</Button></div></div>
      <section aria-label="Preview"><p className="mb-3 text-sm text-muted">{slides.length} slides</p><ol className="grid gap-4 sm:grid-cols-2 lg:max-h-[calc(100dvh-27.5rem)] lg:min-h-80 lg:grid-cols-1 lg:overflow-y-auto lg:pr-3" tabIndex={0}>{slides.map((s, i) => <li key={i}><Slide s={s} n={i + 1} style={p.style} /></li>)}</ol></section>
      <Field label="Color">{(f) => <Select {...f} value={p.style} onChange={(style) => set(() => ({ style: style as Style }))} options={Object.entries(STYLES).map(([k, s]) => [k, s.label] as const)} />}</Field>
      <p className="text-sm text-muted">{saved ? "Kept in this browser as you type. " : "This browser isn't keeping your work, so finish before you close the page. "}<button type="button" className="link min-h-11" onClick={onReset}>Start again</button></p>
    </div></div>
  </div>;
}

/* ---------- The preview ---------- */

const u = (n: number) => `${(n * 100) / W}cqw`;
/** Draws the same boxes the file gets, scaled to whatever width the page gives it. */
const Slide = memo(function Slide({ s, n, style, big }: { s: DeckSlide; n: number; style: Style; /** Presented: links work, and there is no frame. */ big?: boolean }) {
  const text = (b: Box) => b.paras?.map((p, j) => <div key={j} style={{ marginTop: j && !p.tight ? "0.32em" : 0, paddingLeft: p.bullet ? "0.95em" : 0, textIndent: p.bullet ? "-0.95em" : 0 }}>{p.bullet && <span className="inline-block" style={{ width: "0.95em", textIndent: 0 }}>&bull;</span>}{p.runs.map((r, k) => { const T = big && r.url ? "a" : "span"; return <T key={k} {...(T === "a" ? { href: r.url, target: "_blank", rel: "noreferrer" } : {})} style={{ fontWeight: r.b ? 700 : 400, fontStyle: r.i ? "italic" : undefined, color: r.url ? hexOf("link", style) : r.hot ? hexOf("accent", style) : undefined, textDecoration: r.url ? "underline" : undefined, whiteSpace: "pre-wrap" }}>{r.t}</T>; })}</div>);
  return <div role={big ? "group" : "img"} aria-label={`Slide ${n}: ${s.title}`} className={cx("@container w-full overflow-hidden", !big && "rounded border border-line")}><div className="relative overflow-hidden leading-none" style={{ height: u(H), background: hexOf("page", style) }}>
    {s.boxes.map((b, i) => <div key={i} className="absolute flex flex-col" style={{ left: u(b.x), top: u(b.y), width: u(b.w), height: u(b.h), background: b.fill && hexOf(b.fill, style), borderRadius: b.shape === "ellipse" ? "50%" : undefined, color: hexOf(b.color ?? "ink", style), justifyContent: b.mid ? "center" : "flex-start", textAlign: b.align ? "center" : "left", fontFamily: b.serif ? '"Source Serif 4 Variable", Georgia, serif' : '"Montserrat Variable", Arial, sans-serif', fontSize: u(b.size ?? 20), lineHeight: 1.2 }}>
      {b.pic ? <img src={b.pic.src} alt="" className="size-full" style={{ objectFit: b.cover ? "cover" : "fill" }} /> : text(b)}</div>)}</div></div>;
});

/* ---------- Presenting ---------- */

/** The deck, full size, with the real check-in code on its Attendance slide. Everything but the code works without a connection once it's open. */
export function PresentGBody() {
  const { id } = useParams(), me = useMe(), go = useNavigate(), key = keyOf(me.user.netid, id!), measure = useMeasure(), [plan, setPlan] = useState<Plan | null | undefined>(handoff?.key === key ? handoff.plan : undefined), [i, setI] = useState(0), [code, setCode] = useState(false), [awake, setAwake] = useState(true), rest = useRef<ReturnType<typeof setTimeout>>(undefined);
  useAwake();
  useEffect(() => { if (plan === undefined) void kept<Plan>(key).then((p) => setPlan(p ? revive(p) : null)); }, [key]);
  const slides = useMemo(() => (plan ? composeDeck(plan, measure) : []), [plan, measure]), at = slides.findIndex((s) => s.live), n = code && at >= 0 ? at : Math.min(i, slides.length - 1), s = slides[n], back = useCallback(() => go(`/lead/gbody?meeting=${id}`), [go, id]);
  // Moving on from the code goes back to the slide it was opened over.
  const step = useCallback((by: number) => { if (code) setCode(false); else setI((x) => Math.max(0, Math.min(slides.length - 1, x + by))); }, [code, slides.length]), show = useCallback(() => { if (at >= 0 && i !== at) setCode((x) => !x); }, [at, i]);
  const full = () => { if (document.fullscreenElement) void document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => toast("This browser won't go full screen.", true)); };
  const wake = useCallback(() => { setAwake(true); clearTimeout(rest.current); rest.current = setTimeout(() => setAwake(false), 3000); }, []);
  useEffect(() => { wake(); return () => clearTimeout(rest.current); }, [wake]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.metaKey || e.ctrlKey || e.altKey) return; const k = e.key, onControl = e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement; if (["ArrowRight", "ArrowDown", "PageDown"].includes(k) || (k === " " && !onControl)) { e.preventDefault(); step(1); } else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(k)) { e.preventDefault(); step(-1); } else if (k === "f") full(); else if (k === "c") show(); else if (k === "Escape" && !document.fullscreenElement) back(); };
    addEventListener("keydown", on); return () => removeEventListener("keydown", on);
  }, [step, show, back]);
  if (plan === undefined) return <p role="status" className="p-6">Getting your slides ready…</p>;
  if (!plan || !s) return <div className="grid min-h-dvh place-items-center p-6"><div className="max-w-md"><h1>These slides aren't in this browser</h1><p className="mt-3">They're kept in the browser they were made in. Open the generator there, or make them here.</p><button className="link mt-4 min-h-11" onClick={back}>Go to the generator</button></div></div>;
  const tool = "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg px-2.5 hover:bg-white/15 disabled:opacity-35 focus-visible:!outline-white";
  return <div className={cx("relative grid h-dvh place-items-center overflow-hidden bg-ink", !awake && "cursor-none")} onPointerMove={wake} onPointerDown={wake} onFocus={wake}><h1 className="sr-only">G-Body slides</h1>
    <div className="@container relative" style={{ width: `min(100vw, ${(100 * W) / H}dvh)` }} onClick={(e) => { if (!(e.target as Element).closest("a")) step(1); }}><Slide s={s.live ? { ...s, boxes: s.boxes.slice(0, 2) } : s} n={n + 1} style={plan.style} big />{s.live && <LiveCode id={id!} />}</div>
    <div role="toolbar" aria-label="Slides" className={cx("absolute bottom-3 right-3 flex items-center rounded-xl bg-ink p-1 text-white transition-opacity duration-200 focus-within:opacity-100 motion-reduce:transition-none", !awake && "opacity-0")}>
      <button className={tool} aria-label="Previous" disabled={n === 0 && !code} onClick={() => step(-1)}><IconArrowLeft aria-hidden /></button><p className="px-1 text-sm tabular-nums" aria-live="polite">{n + 1} of {slides.length}</p><button className={tool} aria-label="Next" disabled={n === slides.length - 1 && !code} onClick={() => step(1)}><IconArrowRight aria-hidden /></button>
      {at >= 0 && <button className={cx(tool, "text-sm font-medium", code && "bg-white/15")} aria-label="Check-in code" aria-pressed={code} disabled={i === at} onClick={show}><IconQrcode aria-hidden /><span className="hidden sm:inline">Code</span></button>}
      <button className={tool} aria-label="Full screen" onClick={full}><IconMaximize aria-hidden /></button><button className={tool} aria-label="Close" onClick={back}><IconX aria-hidden /></button></div></div>;
}
/** Sits over the Attendance slide, sized with it. Like the full-screen code, it never shows who or how many have checked in. */
function LiveCode({ id }: { id: string }) {
  const c = useMeetingCode(id, true), where = `${location.host}/checkin`, open = c.state === "open" && c.svg && !c.stale;
  return <div className="absolute flex items-center text-ink" style={{ left: u(40), top: u(136), width: u(1000), height: u(452), gap: u(56), fontFamily: '"Montserrat Variable", Arial, sans-serif', lineHeight: 1.25 }}>
    {open ? <div role="img" aria-label="QR code for check-in" className="shrink-0 bg-white [&>svg]:size-full" style={{ width: u(452), height: u(452) }} dangerouslySetInnerHTML={{ __html: c.svg! }} />
      : <p role="status" className="grid shrink-0 place-items-center bg-white text-center font-semibold" style={{ width: u(452), height: u(452), padding: u(40), fontSize: u(34) }}>{!c.canRun ? "Only the people who run this meeting can show its code." : c.stale || (c.err && !c.sid) ? "No connection. Trying again…" : codeNote(c.state, c.opensAt)}</p>}
    <div><p className="font-bold" style={{ fontSize: u(38) }}>{c.state === "closed" ? "Check-in is over" : c.state === "early" ? "Get your phone ready." : "Take out your phone to check in."}</p>
      {open && <><p style={{ fontSize: u(26), marginTop: u(14) }}>Scan with your phone's camera.</p><p style={{ fontSize: u(22), marginTop: u(44) }}>Can't scan? Go to<b className="block whitespace-nowrap" style={{ fontSize: u(Math.min(24, 480 / (where.length * 0.64))) }}>{where}</b>and type</p><p className="font-mono font-semibold tracking-[0.16em]" style={{ fontSize: u(60) }}>{c.d!.code}</p></>}</div></div>;
}
