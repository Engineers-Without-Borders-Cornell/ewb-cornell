import { IconArrowLeft, IconArrowRight, IconMaximize, IconPlayerPause, IconPlayerPlay, IconQrcode, IconRefresh, IconScreenShare, IconSquare, IconX } from "@tabler/icons-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { describeViewing, runningOrder, slidesId, type Shown, type Spot, UNDER_TITLE, WHOLE } from "@shared/deck.ts";
import type { AttendanceStatus } from "@shared/enums.ts";
import { fmt } from "@shared/time.ts";
import { api, ApiError, client, useApi, useSend } from "../lib/api.ts";
import { loadGoogle } from "../lib/google.ts";
import { type From, importDeck } from "../lib/import.ts";
import { useAwake } from "../lib/live.tsx";
import { pdf, readDeck } from "../lib/pdf.ts";
import { colorAt, DeckSlide, useShow } from "../lib/stage.tsx";
import type { Deck, DeckInfo, Meeting } from "../lib/types.ts";
import { Button, Card, Check, cx, Empty, Field, Load, Notice, Page, Select, StatusBadge, toast, useMe, useNow } from "../lib/ui.tsx";

const day = (ms: number) => fmt(ms, { month: "short", day: "numeric" }), clock = (ms: number) => fmt(ms, { hour: "numeric", minute: "2-digit" });
const quiet = "inline-flex min-h-11 items-center text-sm font-medium text-brand-ink underline-offset-4 hover:underline disabled:text-muted disabled:no-underline has-focus-visible:outline-2";

/** Brings one slide into view in the strip, without moving the page. */
const center = (strip: HTMLElement | null, i: number) => { const x = strip?.children[i] as HTMLElement | undefined; if (strip && x) strip.scrollLeft = x.offsetLeft - strip.offsetLeft - (strip.clientWidth - x.clientWidth) / 2; };

/* ---------- Getting slides ready ---------- */

export function GBodySlides() {
  const q = useApi<Meeting[]>("/meetings"), [params, setParams] = useSearchParams(), now = useNow();
  return <Page title="Present GBody Slides" lead="Bring in your Google Slides and present them here, with the live check-in code on them.">
    <Load q={q}>{(all) => {
      const list = all.filter((m) => m.kind === "gbody" && !m.cancelled), m = list.find((x) => x.id === params.get("meeting")) ?? list.find((x) => x.endsAt > now) ?? list.at(-1);
      return !m ? <Empty>There are no G-Body meetings yet. Add one under Meetings first.</Empty> : <><Field label="Meeting" className="max-w-md">{(p) => <Select {...p} value={m.id} onChange={(meeting) => setParams({ meeting }, { replace: true })} options={list.map((x) => [x.id, `${x.title}, ${day(x.startsAt)}`] as const)} />}</Field><Prep key={m.id} id={m.id} /></>;
    }}</Load></Page>;
}

/** Runs an import and holds on to what went wrong, so the way round it can sit right under the message. */
function useImport(id: string, old: Deck | null) {
  const [doing, setDoing] = useState<string | null>(null), [err, setErr] = useState<{ text: string; link?: string } | null>(null);
  const run = useCallback(async (from: From) => {
    setErr(null); setDoing("Starting…");
    try { const r = await importDeck(id, from, old, setDoing); await client.invalidateQueries(); toast(r.changed ? `${r.pages} slides are in.` : "Already up to date."); return r.changed; }
    catch (e) { setErr({ text: (e as Error).message, link: "link" in from && e instanceof ApiError && e.status === 409 ? from.link : undefined }); return false; } finally { setDoing(null); }
  }, [id, old]);
  return { doing, err, run };
}
type Importing = ReturnType<typeof useImport>;
function Trouble({ im }: { im: Importing }) {
  const config = useApi<{ clientId: string }>(im.err?.link ? "/auth/config" : null);
  useEffect(() => { if (im.err?.link) loadGoogle().catch(() => {}); }, [im.err?.link]); // Safari only opens Google's window if this has loaded before the tap.
  return <div aria-live="polite">{im.doing && <p role="status" className="text-sm text-muted">{im.doing}</p>}{im.err && <Notice tone="warn">{im.err.text}{im.err.link && config.data?.clientId && <><br /><button className={quiet} onClick={() => void im.run({ link: im.err!.link!, clientId: config.data!.clientId })}>Made it with the GBody generator? Bring it in with your Google account instead</button></>}</Notice>}</div>;
}
function Bring({ im, first, link, onDone }: { im: Importing; first: string; link: string; onDone?: () => void }) {
  const [url, setUrl] = useState(link || first);
  return <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); if (await im.run({ link: url })) onDone?.(); }}>
    <Field label="Google Slides link" hint="In Google Slides, press Share and set General access to Anyone with the link. Sharing with Cornell only isn't enough.">{(p) => <input {...p} type="url" required className="input" placeholder="https://docs.google.com/presentation/d/…" value={url} onChange={(e) => setUrl(e.target.value)} />}</Field>
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2"><Button type="submit" busy={!!im.doing}>Bring in the slides</Button>
      <label className={cx(quiet, "cursor-pointer")}>Use a PDF instead<input type="file" accept="application/pdf,.pdf" className="sr-only" disabled={!!im.doing} onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f && await im.run({ file: f })) onDone?.(); }} /></label></div>
    <p className="text-sm text-muted">Rather not share the link? In Google Slides, choose File, Download, PDF Document, and use that.</p><Trouble im={im} /></form>;
}

/** Nobody can be asked why they skipped slides that weren't there yet. */
const early = (p: DeckInfo["missed"][number]) => p.sentAt !== null && p.atSend === null;
function Prep({ id }: { id: string }) {
  const q = useApi<DeckInfo>(`/meetings/${id}/deck`);
  return <Load q={q}>{(d) => <Ready d={d} />}</Load>;
}
function Ready({ d }: { d: DeckInfo }) {
  const { deck, meeting: m } = d, me = useMe(), [params] = useSearchParams(), go = useNavigate(), im = useImport(m.id, deck), [swap, setSwap] = useState(false), given = params.get("link") ?? "", first = slidesId(given) ? given : m.slidesUrl && slidesId(m.slidesUrl) ? m.slidesUrl : "";
  const drop = useSend(() => api(`/meetings/${m.id}/deck`, { method: "DELETE" }), "Slides removed."), share = useSend((shared: boolean) => api(`/meetings/${m.id}/deck`, { method: "PATCH", body: { shared } })), over = me.now >= m.endsAt;
  if (!deck) return <Card title={`Slides for ${m.title}`}><div className="border-t border-line pt-5">{me.readOnly ? <p className="text-muted">No slides were brought in for this meeting.</p> : <Bring im={im} first={first} link="" />}</div></Card>;
  const present = () => { if (!openScreen(m.id)) toast("Your browser blocked the slides window. Press Open the slides window, or allow pop-ups for this page.", true); go(`/present/slides/${m.id}/presenter`); };
  return <div className="space-y-12">
    <Card title={`Slides for ${m.title}`}><div className="border-t border-line pt-5">
      <div className="flex flex-wrap items-center gap-3"><Button onClick={present}><IconScreenShare size={18} aria-hidden />Present</Button><Button kind="plain" onClick={() => go(`/present/slides/${m.id}`)}>Present on this screen only</Button>{deck.sourceUrl && !me.readOnly && <Button kind="plain" busy={!!im.doing} onClick={() => void im.run({ link: deck.sourceUrl! })}><IconRefresh size={18} aria-hidden />Get the latest</Button>}</div>
      <p className="mt-3 max-w-[70ch] text-sm text-muted">{deck.pages} slides, saved {fmt(deck.updatedAt)} by {deck.updatedBy}. {deck.sourceUrl ? <>Edit them in <a className="link" href={deck.sourceUrl} target="_blank" rel="noreferrer">Google Slides</a>, then press <b>Get the latest</b>.</> : "They came from a PDF, so bring in a new one after any change."} <b>Present</b> opens the slides in a second window for the big screen and keeps your notes on this one.</p>
      {!me.readOnly && <button className={quiet} aria-expanded={swap} onClick={() => setSwap(!swap)}>Use different slides</button>}{!swap && <Trouble im={im} />}
      {swap && <div className="mt-3 max-w-2xl space-y-4"><Bring im={im} first={first} link={deck.sourceUrl ?? ""} onDone={() => setSwap(false)} /><button className="inline-flex min-h-11 items-center text-sm font-medium text-bad underline-offset-4 hover:underline" onClick={() => { if (confirm(`Remove the slides from ${m.title}? The deck in Google Slides isn't touched.`)) drop.mutate(); }}>Remove these slides</button></div>}</div></Card>
    <Placing key={deck.updatedAt} id={m.id} title={m.title} deck={deck} />
    <Card title="For people who missed it"><div className="border-t border-line pt-3"><Check label="Give them these slides with the make-up form" hint="They can open them once the meeting is over, and they get a notification." checked={deck.shared} disabled={me.readOnly || share.isPending} onChange={(v) => share.mutate(v)} />
      {over && deck.shared && (d.missed.length ? <ul className="mt-4">{d.missed.map((p) => <li key={p.memberId} className="grid gap-x-6 gap-y-1 border-t border-line py-3 text-sm sm:grid-cols-[14rem_1fr]"><div><p className="font-medium">{p.name}</p><p className="text-muted">{p.subteam}</p></div><div className="space-y-1"><p className="flex flex-wrap gap-x-4"><StatusBadge s={p.status as AttendanceStatus} /><span className="text-muted">{p.sentAt ? `Form sent ${fmt(p.sentAt)}` : "No form yet"}</span></p>
        {p.now && <p className={cx(p.now.openedAt === null && (early(p) ? "text-muted" : "font-medium text-warn"))}>{p.now.openedAt === null && early(p) ? "Sent their form before the slides were here" : describeViewing(p.now)}{p.lastAt ? `. Last looked ${fmt(p.lastAt)}` : ""}</p>}{p.atSend && p.now && p.atSend.seen < p.now.seen && <p className="text-muted">When they sent the form: {describeViewing(p.atSend).replace(/^./, (x) => x.toLowerCase())}</p>}</div></li>)}</ul> : <p className="mt-4 border-t border-line pt-4 text-muted">Nobody missed it.</p>)}
      <p className="mt-4 max-w-[70ch] text-sm text-muted">A slide counts once it's been on their screen for 3 seconds. It shows they had it open, not that they read it.</p></div></Card></div>;
}

/* ---------- Where the code goes ---------- */

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
function Placing({ id, title, deck }: { id: string; title: string; deck: Deck }) {
  const me = useMe(), [spot, setSpot] = useState(deck.spot), order = runningOrder(deck.pages, spot), at = order.findIndex((s) => s.code), [i, setI] = useState(Math.max(0, at)), [busy, setBusy] = useState(false), shown = order[Math.min(i, order.length - 1)]!, strip = useRef<HTMLOListElement>(null), last = useRef(deck.spot);
  const save = async (next: Spot) => {
    const was = last.current; setSpot(next); last.current = next; if (next.page !== was.page || next.at !== was.at) setI(Math.max(0, runningOrder(deck.pages, next).findIndex((s) => s.code)));
    try { const full = next.at === "on" ? { ...next, title: deck.titles[next.page - 1] ?? "", bg: await colorAt(deck.fileId, next) } : next; if (last.current !== next) return; last.current = full; setSpot(full); await api(`/meetings/${id}/deck`, { method: "PATCH", body: { spot: full } }); client.setQueryData<DeckInfo>([`/meetings/${id}/deck`], (x) => x && x.deck ? { ...x, deck: { ...x.deck, spot: full } } : x); }
    catch (e) { last.current = was; setSpot(was); toast((e as Error).message, true); }
  };
  const find = async () => { setBusy(true); try { await save((await readDeck((await (await pdf(deck.fileId)).getData()).slice().buffer as ArrayBuffer, null)).spot); } catch { toast("The slides couldn't be read. Try again.", true); } finally { setBusy(false); } };
  const page = shown.page || spot.page, name = (n: number) => `slide ${n}${deck.titles[n - 1] ? `, "${deck.titles[n - 1]}"` : ""}`;
  const said = spot.at === "after" ? `${spot.by === "auto" ? "There's no attendance slide, so the code gets one of its own" : "The code is on a slide of its own"}${spot.page ? `, after slide ${spot.page}` : ", before slide 1"}.` : `${spot.by === "auto" ? "Found your attendance slide. The code goes on" : "The code is on"} ${name(spot.page)}.`;
  useEffect(() => center(strip.current, i), [i]);
  return <Card title="Where the check-in code goes"><div className="border-t border-line pt-4"><p role="status">{said}</p>
    <div className="mt-4 overflow-hidden rounded-lg border border-line"><div className="relative"><DeckSlide deck={{ ...deck, spot }} shown={shown} title={title} />{shown.code && shown.page > 0 && !me.readOnly && <Handle spot={spot} onMove={setSpot} onDone={(s) => void save({ ...s, by: "hand" })} />}</div></div>
    {shown.code && shown.page > 0 && !me.readOnly && <p className="mt-2 text-sm text-muted">Drag the box to move it, or its corner to resize it. With a keyboard, use the arrow keys, and hold Shift to resize.</p>}
    {!me.readOnly && <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1">
      <button className={quiet} disabled={spot.at === "on" && spot.page === page} onClick={() => void save({ at: "on", page, ...UNDER_TITLE, by: "hand", title: "", bg: "#ffffff" })}>Put the code on slide {page}</button>
      <button className={quiet} disabled={spot.at === "after" && spot.page === page} onClick={() => void save({ at: "after", page, ...WHOLE, by: "hand", title: "", bg: "#ffffff" })}>Give it its own slide after slide {page}</button>
      {spot.by === "hand" && <button className={quiet} disabled={busy} onClick={() => void find()}>{busy ? "Looking…" : "Find the spot for me"}</button>}</div>}
    <ol ref={strip} aria-label="Slides" className="-mx-1 mt-4 flex gap-3 overflow-x-auto px-1 pb-3 pt-1">{order.map((s, k) => <li key={`${s.page}-${k}`} className="w-32 shrink-0 sm:w-40"><button className={cx("block w-full rounded text-left", k === i ? "outline-2 outline-offset-2 outline-brand-ink" : "opacity-90 hover:opacity-100")} aria-current={k === i} aria-label={s.page ? `Slide ${s.page}${deck.titles[s.page - 1] ? `: ${deck.titles[s.page - 1]}` : ""}${s.code ? ", with the code" : ""}` : "The code's own slide"} onClick={() => setI(k)}><span aria-hidden className="block overflow-hidden rounded border border-line"><DeckSlide deck={{ ...deck, spot }} shown={s} title={title} lazy /></span><span aria-hidden className={cx("mt-1 block text-xs", s.code ? "font-medium text-brand-ink" : "text-muted")}>{s.page || "Code"}{s.page > 0 && s.code && ", code"}</span></button></li>)}</ol></div></Card>;
}
/** The box you drag. Sizes are fractions of the slide, so what you see here is what the big screen shows. */
function Handle({ spot, onMove, onDone }: { spot: Spot; onMove: (s: Spot) => void; onDone: (s: Spot) => void }) {
  const from = useRef<{ x: number; y: number; w: number; h: number; s: Spot; grow: boolean } | null>(null), now = useRef(spot); now.current = spot;
  const change = (dx: number, dy: number, s: Spot, grow: boolean): Spot => grow ? { ...s, w: clamp(s.w + dx, 0.15, 1 - s.x), h: clamp(s.h + dy, 0.2, 1 - s.y) } : { ...s, x: clamp(s.x + dx, 0, 1 - s.w), y: clamp(s.y + dy, 0, 1 - s.h) };
  const down = (grow: boolean) => (e: React.PointerEvent) => { e.stopPropagation(); const r = (e.currentTarget.closest("[data-box]")!.parentElement as HTMLElement).getBoundingClientRect(); from.current = { x: e.clientX, y: e.clientY, w: r.width, h: r.height, s: spot, grow }; e.currentTarget.setPointerCapture(e.pointerId); };
  const move = (e: React.PointerEvent) => { const f = from.current; if (f) onMove(change((e.clientX - f.x) / f.w, (e.clientY - f.y) / f.h, f.s, f.grow)); }, up = () => { const f = from.current; from.current = null; const s = now.current; if (f && (s.x !== f.s.x || s.y !== f.s.y || s.w !== f.s.w || s.h !== f.s.h)) onDone(s); };
  const key = (e: React.KeyboardEvent) => { const d = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] }[e.key]; if (!d) return; e.preventDefault(); onMove(change(d[0]!, d[1]!, spot, e.shiftKey)); }, keyUp = (e: React.KeyboardEvent) => { if (e.key.startsWith("Arrow")) onDone(now.current); };
  return <div data-box tabIndex={0} role="group" aria-label="Check-in code. Arrow keys move it, Shift and arrow keys resize it." className="absolute cursor-move touch-none outline-2 -outline-offset-2 outline-dashed outline-brand-ink focus-visible:outline-4" style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%`, width: `${spot.w * 100}%`, height: `${spot.h * 100}%` }} onPointerDown={down(false)} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key} onKeyUp={keyUp}>
    <span aria-hidden className="absolute bottom-0 right-0 grid size-11 cursor-nwse-resize touch-none place-items-end p-1" onPointerDown={down(true)} onPointerMove={(e) => { e.stopPropagation(); move(e); }} onPointerUp={(e) => { e.stopPropagation(); up(); }}><span className="size-4 rounded-sm border-2 border-white bg-brand-ink" /></span></div>;
}

/* ---------- Presenting ---------- */

const openScreen = (id: string) => window.open(`/present/slides/${id}?screen=1`, `ewb-slides-${id}`, "popup,width=1120,height=680");
const full = () => { if (document.fullscreenElement) void document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => toast("This browser won't go full screen.", true)); };
const tool = "inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg px-2.5 text-sm font-medium hover:bg-white/15 disabled:opacity-35 focus-visible:!outline-white";
/** Keeps a slide as large as its space allows, whatever shape either one is. */
const Fit = ({ ratio, children, className }: { ratio: number; children: React.ReactNode; className?: string }) => <div className={cx("grid min-h-0 min-w-0 place-items-center overflow-hidden", className)} style={{ containerType: "size" }}><div style={{ width: `min(100cqw, ${ratio * 100}cqh)` }}>{children}</div></div>;
const NoDeck = ({ id, q }: { id: string; q: { data?: DeckInfo; error: ApiError | null } }) => <div className="grid min-h-dvh place-items-center p-6"><div className="max-w-md"><Load q={q}>{() => <><h1>No slides yet</h1><p className="mt-3">Nobody has brought in slides for this meeting.</p><Link className="link mt-4 inline-flex min-h-11 items-center" to={`/lead/present?meeting=${id}`}>Bring in the slides</Link></>}</Load></div></div>;
const useDeck = (id: string) => { const path = `/meetings/${id}/deck`; return { q: useApi<DeckInfo>(path), again: useCallback(() => void client.invalidateQueries({ queryKey: [path] }), [path]) }; };

/** What the room sees. Never who, or how many, have checked in. */
export function PresentSlides() {
  const { id } = useParams(), { q, again } = useDeck(id!), d = q.data, deck = d?.deck ?? null, s = useShow(id!, deck, "screen", again), go = useNavigate(), [params] = useSearchParams(), second = params.has("screen"), [awake, setAwake] = useState(true), rest = useRef<ReturnType<typeof setTimeout>>(undefined), [big, setBig] = useState(false);
  useAwake();
  const wake = useCallback(() => { setAwake(true); clearTimeout(rest.current); rest.current = setTimeout(() => setAwake(false), 3000); }, []), close = useCallback(() => { if (second) window.close(); else go(`/lead/present?meeting=${id}`); }, [second, go, id]);
  useEffect(() => { wake(); return () => clearTimeout(rest.current); }, [wake]);
  useEffect(() => { const on = () => setBig(!!document.fullscreenElement); document.addEventListener("fullscreenchange", on); return () => document.removeEventListener("fullscreenchange", on); }, []);
  useEffect(() => { const on = (e: KeyboardEvent) => { if (e.metaKey || e.ctrlKey || e.altKey) return; if (e.key === "f") full(); else if (e.key === "Escape" && !document.fullscreenElement) close(); }; addEventListener("keydown", on); return () => removeEventListener("keydown", on); }, [close]);
  if (!d || !deck || !s.shown) return <NoDeck id={id!} q={q} />;
  // The slides either side are drawn ahead of time, so changing slide is instant. They never carry the live code: only the one on screen may open check-in.
  const near = [s.i - 1, s.i, s.i + 1].flatMap((k) => (s.order[k]?.page ? [{ k, page: s.order[k]!.page }] : []));
  return <div className={cx("relative grid h-dvh overflow-hidden bg-black", !awake && "cursor-none")} onPointerMove={wake} onPointerDown={wake} onFocus={wake}><h1 className="sr-only">{d.meeting.title} slides</h1>
    <Fit ratio={deck.ratio} className="h-dvh"><div className="relative" style={{ aspectRatio: deck.ratio }} onClick={(e) => { if (!(e.target as Element).closest("a")) s.step(1); }}>
      {near.map(({ k, page }) => <div key={page} className="absolute inset-0" style={{ visibility: k === s.i && !s.over ? "visible" : "hidden" }}><DeckSlide deck={deck} shown={{ page, code: k === s.i && !s.over && !!s.order[k]!.code }} live={{ meetingId: id! }} title={d.meeting.title} links={k === s.i} /></div>)}
      {s.shown.page === 0 && <div className="absolute inset-0"><DeckSlide deck={deck} shown={s.shown} live={{ meetingId: id! }} title={d.meeting.title} /></div>}</div></Fit>
    {s.black && <div className="absolute inset-0 bg-black" onClick={() => s.step(1)} />}
    <div role="toolbar" aria-label="Slides" className={cx("absolute bottom-3 right-3 flex max-w-[calc(100vw-1.5rem)] flex-wrap items-center justify-end rounded-xl bg-ink p-1 text-white transition-opacity duration-200 focus-within:opacity-100 motion-reduce:transition-none", !awake && "opacity-0")}>
      {second && !big && <p className="px-3 text-sm">Move this window to the big screen, then make it full screen.</p>}
      <button className={tool} aria-label="Previous" disabled={s.i === 0 && !s.over && !s.black} onClick={() => s.step(-1)}><IconArrowLeft aria-hidden /></button><p className="px-1 text-sm tabular-nums" aria-live="polite">{s.i + 1} of {s.order.length}</p><button className={tool} aria-label="Next" disabled={s.i === s.last && !s.over && !s.black} onClick={() => s.step(1)}><IconArrowRight aria-hidden /></button>
      <button className={cx(tool, s.over && "bg-white/15")} aria-label="Check-in code" aria-pressed={s.over} disabled={!!s.order[s.i]?.code} onClick={s.toggleCode}><IconQrcode aria-hidden /><span className="hidden sm:inline">Code</span></button>
      <button className={tool} aria-label="Full screen" onClick={full}><IconMaximize aria-hidden /></button><button className={tool} aria-label="Close" onClick={close}><IconX aria-hidden /></button></div></div>;
}

const span = (ms: number) => { const s = Math.max(0, Math.floor(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, z = (n: number) => String(n).padStart(2, "0"); return `${h ? `${h}:${z(m)}` : m}:${z(s % 60)}`; };
interface Count { session: { id: string } | null; rows: { status: AttendanceStatus | null }[] }
/** What the person presenting sees: this slide, the next one, notes, the time, and who's in. */
export function PresenterView() {
  const { id } = useParams(), { q, again } = useDeck(id!), d = q.data, deck = d?.deck ?? null, s = useShow(id!, deck, "presenter", again), go = useNavigate(), me = useMe(), now = useNow(), im = useImport(id!, deck), room = useApi<Count>(`/meetings/${id}/roster`, 5000), [, tick] = useState(0), [timer, setTimer] = useState({ had: 0, since: Date.now() as number | null }), strip = useRef<HTMLOListElement>(null);
  useAwake();
  useEffect(() => { const t = setInterval(() => tick((x) => x + 1), 500); return () => clearInterval(t); }, []);
  useEffect(() => center(strip.current, s.i), [s.i, !!deck]);
  if (!d || !deck || !s.shown) return <NoDeck id={id!} q={q} />;
  const m = d.meeting, next = s.order[s.over ? s.i : s.i + 1] as Shown | undefined, note = s.shown.page ? deck.notes[s.shown.page - 1] : "", on = Date.now() - s.screenAt < 4000, ran = timer.had + (timer.since ? Date.now() - timer.since : 0), came = room.data?.rows.filter((r) => r.status === "present" || r.status === "late").length ?? 0, opens = m.startsAt - me.semester.settings.attendance.opensBeforeMin * 60_000;
  const door = now >= m.endsAt ? "Check-in is over" : room.data?.session ? `${came} of ${room.data.rows.length} checked in` : now < opens ? `Check-in opens ${clock(opens)}` : "Check-in opens when the code is on the big screen";
  return <div className="flex min-h-dvh flex-col bg-ink text-white lg:h-dvh"><header className="flex flex-wrap items-center gap-x-6 gap-y-1 px-4 pt-2"><h1 className="min-w-0 truncate !text-lg">{m.title}</h1><p className="text-sm">{door}</p>
      <div className="ml-auto flex items-center gap-1"><p className="px-1 text-lg tabular-nums" aria-label={`Time presenting: ${span(ran)}`}>{span(ran)}</p><button className={tool} aria-label={timer.since ? "Pause the timer" : "Start the timer"} onClick={() => setTimer(timer.since ? { had: ran, since: null } : { had: timer.had, since: Date.now() })}>{timer.since ? <IconPlayerPause size={18} aria-hidden /> : <IconPlayerPlay size={18} aria-hidden />}</button><button className={tool} onClick={() => setTimer({ had: 0, since: timer.since && Date.now() })}>Reset</button><p className="px-2 text-lg tabular-nums">{clock(now)}</p><button className={tool} aria-label="Close" onClick={() => go(`/lead/present?meeting=${id}`)}><IconX aria-hidden /></button></div></header>
    {!on && <div role="status" className="mx-4 mt-2 flex flex-wrap items-center gap-x-4 rounded-lg bg-white px-4 py-1 text-ink"><p className="py-2">The slides window isn't open.</p><button className="link min-h-11 font-medium" onClick={() => { if (!openScreen(id!)) toast("Your browser blocked the window. Allow pop-ups for this page, then try again.", true); }}>Open the slides window</button></div>}
    {(im.doing || im.err) && <p role="status" className="mx-4 mt-2 rounded-lg bg-white px-4 py-2 text-ink">{im.doing ?? im.err?.text}</p>}
    <main className="grid min-h-0 flex-1 gap-4 p-4 lg:grid-cols-[minmax(0,1.9fr)_minmax(0,1fr)]">
      <section aria-label="On the big screen" className="flex min-h-0 flex-col"><p className="mb-1.5 text-sm text-white/80" aria-live="polite">{s.black ? "The big screen is black" : s.over ? "The check-in code is up" : s.shown.page ? `Slide ${s.i + 1} of ${s.order.length}` : `Slide ${s.i + 1} of ${s.order.length}, the check-in code`}</p>
        <Fit ratio={deck.ratio} className="aspect-video lg:aspect-auto lg:flex-1"><div className={cx("relative overflow-hidden rounded", s.black && "opacity-30")}><DeckSlide key={s.shown.page} deck={deck} shown={s.shown} title={m.title} /></div></Fit></section>
      <div className="flex min-h-0 flex-col gap-4"><section aria-label="Next" className="shrink-0"><p className="mb-1.5 text-sm text-white/80">Next</p>{next ? <div className="max-w-xs overflow-hidden rounded lg:max-w-none"><DeckSlide key={next.page} deck={deck} shown={next} title={m.title} /></div> : <p>That's the last slide.</p>}</section>
        <section aria-label="Notes" tabIndex={0} className="min-h-24 flex-1 overflow-y-auto border-t border-white/25 pt-3"><p className="mb-1.5 text-sm text-white/80">Notes</p><p className="whitespace-pre-wrap text-lg leading-relaxed">{note || <span className="text-base text-white/80">{deck.notes.some(Boolean) ? "None on this slide." : deck.sourceUrl ? "This deck has no speaker notes." : "A PDF doesn't carry speaker notes. Bring the slides in from a Google Slides link to see them here."}</span>}</p></section></div></main>
    <footer className="sticky bottom-0 border-t border-white/20 bg-ink pb-[max(0.5rem,env(safe-area-inset-bottom))]"><div role="toolbar" aria-label="Controls" className="flex flex-wrap items-center gap-1 px-3 pt-2">
      <button className={cx(tool, "border border-white/40")} disabled={s.i === 0 && !s.over && !s.black} onClick={() => s.step(-1)}><IconArrowLeft aria-hidden />Back</button><button className={cx(tool, "bg-white !text-ink hover:!bg-white/90")} disabled={s.i === s.last && !s.over && !s.black} onClick={() => s.step(1)}>Next<IconArrowRight aria-hidden /></button>
      <button className={cx(tool, "sm:ml-3", s.over && "bg-white/20")} aria-pressed={s.over} disabled={!!s.order[s.i]?.code} onClick={s.toggleCode}><IconQrcode aria-hidden />{s.over ? "Hide the code" : "Show the code"}</button><button className={cx(tool, s.black && "bg-white/20")} aria-pressed={s.black} onClick={s.toggleBlack}><IconSquare aria-hidden />{s.black ? "Show the slides" : "Black screen"}</button>
      {deck.sourceUrl && !me.readOnly && <button className={tool} disabled={!!im.doing} onClick={() => void im.run({ link: deck.sourceUrl! }).then((c) => { if (c) s.tellFresh(); })}><IconRefresh aria-hidden />Get the latest</button>}<p className="ml-auto hidden px-2 text-sm text-white/80 xl:block">Arrow keys or a clicker change slides. C shows the code, B goes black.</p></div>
      <ol ref={strip} aria-label="All slides" className="flex gap-2 overflow-x-auto px-3 pb-1 pt-2">{s.order.map((x, k) => <li key={`${x.page}-${k}`} className="w-24 shrink-0"><button className={cx("block w-full overflow-hidden rounded focus-visible:!outline-white", k === s.i ? "outline-2 outline-offset-1 outline-white" : "opacity-60 hover:opacity-100")} aria-current={k === s.i} aria-label={x.page ? `Go to slide ${k + 1}${deck.titles[x.page - 1] ? `: ${deck.titles[x.page - 1]}` : ""}` : `Go to slide ${k + 1}: the check-in code`} onClick={() => s.jump(k)}><span aria-hidden><DeckSlide deck={deck} shown={x} title={m.title} lazy /></span></button></li>)}</ol></footer></div>;
}
