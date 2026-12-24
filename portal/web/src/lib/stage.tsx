import { IconQrcode } from "@tabler/icons-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { runningOrder, type Shown, type Spot, UNDER_TITLE } from "@shared/deck.ts";
import { codeNote, useMeetingCode } from "./live.tsx";
import { colorAround, pdf, textOf } from "./pdf.ts";
import type { Deck } from "./types.ts";
import { cx } from "./ui.tsx";

const pct = (n: number) => `${n * 100}%`;
interface Go { url: string; x: number; y: number; w: number; h: number }
/** One slide from the PDF, as wide as the box it's in. `links` makes the links on it work. */
export function PdfSlide({ id, page, ratio, title, links, lazy, sharp = 2, onReady }: { id: string; page: number; ratio: number; title?: string; links?: boolean; lazy?: boolean; sharp?: number; onReady?: () => void }) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), [width, setWidth] = useState(0), [near, setNear] = useState(!lazy), [err, setErr] = useState(false), [text, setText] = useState(""), [go, setGo] = useState<Go[]>([]);
  useEffect(() => { const o = new ResizeObserver(([e]) => setWidth(Math.round(e!.contentRect.width))); o.observe(box.current!); return () => o.disconnect(); }, []);
  // Starts the download now, without waiting to know how big to draw it.
  useEffect(() => { if (!lazy) pdf(id).catch(() => {}); }, [id, lazy]);
  useEffect(() => { if (near) return; const o = new IntersectionObserver(([e]) => { if (e!.isIntersecting) setNear(true); }, { rootMargin: "300px" }); o.observe(box.current!); return () => o.disconnect(); }, [near]);
  useEffect(() => {
    if (!width || !near) return;
    let stop = false, task: { cancel(): void; promise: Promise<unknown> } | undefined;
    (async () => {
      try {
        const doc = await pdf(id), p = await doc.getPage(Math.min(page, doc.numPages)); if (stop) return;
        // Drawn out of sight first, so changing size never flashes an empty slide.
        const base = p.getViewport({ scale: 1 }), view = p.getViewport({ scale: (width / base.width) * Math.min(sharp, devicePixelRatio || 1) }), draft = document.createElement("canvas"); draft.width = Math.round(view.width); draft.height = Math.round(view.height);
        task = p.render({ canvas: draft, viewport: view }); await task.promise; const el = canvas.current; if (stop || !el) return;
        el.width = draft.width; el.height = draft.height; el.getContext("2d")!.drawImage(draft, 0, 0); setErr(false); onReady?.();
        if (!links) return;
        const [said, notes] = await Promise.all([textOf(p), p.getAnnotations()]); if (stop) return; setText(said);
        setGo(notes.flatMap((a: { subtype?: string; url?: string; rect: number[] }) => { if (a.subtype !== "Link" || !/^https?:\/\//.test(a.url ?? "")) return []; const [x1, y1] = base.convertToViewportPoint(a.rect[0]!, a.rect[1]!) as [number, number], [x2, y2] = base.convertToViewportPoint(a.rect[2]!, a.rect[3]!) as [number, number]; return [{ url: a.url!, x: Math.min(x1, x2) / base.width, y: Math.min(y1, y2) / base.height, w: Math.abs(x2 - x1) / base.width, h: Math.abs(y2 - y1) / base.height }]; }));
      } catch (e) { if (!stop && (e as Error).name !== "RenderingCancelledException") setErr(true); }
    })();
    return () => { stop = true; task?.cancel(); };
  }, [id, page, width, near, links, sharp]);
  return <div ref={box} className="relative w-full overflow-hidden bg-white" style={{ aspectRatio: ratio }}>
    <canvas ref={canvas} role="img" aria-label={`Slide ${page}${title ? `: ${title}` : ""}`} className="absolute inset-0 size-full" />{links && text && <p className="sr-only">{text}</p>}
    {go.map((g, i) => <a key={i} href={g.url} target="_blank" rel="noreferrer" aria-label={`Open ${new URL(g.url).host}`} className="absolute rounded-sm focus-visible:outline-2" style={{ left: pct(g.x), top: pct(g.y), width: pct(g.w), height: pct(g.h) }} />)}
    {err && <p role="alert" className="absolute inset-0 grid place-items-center p-4 text-center text-ink">This slide couldn't be opened. Check your connection.</p>}</div>;
}

/* ---------- The code on a slide ---------- */

const dark = (hex: string) => { const [r = 255, g = 255, b = 255] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)); return r * 0.299 + g * 0.587 + b * 0.114 < 140; };
interface Say { heading: string; where?: string; code?: string }
/** Fits a box of any shape: beside the words when it's wide, above them when it isn't. Sizes are in hundredths of the box's height. */
function CodeBox({ spot, ratio, qr, say }: { spot: Pick<Spot, "x" | "y" | "w" | "h" | "bg">; ratio: number; qr: React.ReactNode; say: Say }) {
  const a = (spot.w * ratio) / spot.h, wide = a >= 1.45, size = wide ? Math.min(90, 46 * a) : Math.min(say.code ? 72 : 80, 100 * a - 6), room = wide ? 100 * a - size - 16 : 100 * a - 6, h = (n: number) => `${n}cqh`, fit = (most: number, letters: number, each = 0.6) => h(Math.min(most, room / Math.max(1, letters * each)));
  return <div className="absolute" style={{ left: pct(spot.x), top: pct(spot.y), width: pct(spot.w), height: pct(spot.h), containerType: "size", background: spot.bg, color: dark(spot.bg) ? "#fff" : "var(--color-ink)" }}>
    <div className={cx("flex size-full items-center justify-center", !wide && "flex-col text-center")} style={{ gap: h(wide ? 6 : 1.5), paddingInline: h(wide ? 4 : 2), lineHeight: 1.2 }}>
      <div className="grid shrink-0 place-items-center bg-white text-center font-semibold text-ink [&>svg]:size-full" style={{ width: h(size), height: h(size), fontSize: h(size / 13), padding: typeof qr === "string" ? h(size / 12) : 0 }}>{qr}</div>
      <div style={{ width: wide ? h(room) : undefined }}>{wide && <p className="font-semibold" style={{ fontSize: fit(8.5, say.heading.length > 24 ? 17 : say.heading.length, 0.55) }}>{say.heading}</p>}
        {say.where && <p style={{ fontSize: h(wide ? Math.min(5, room / 14) : 4), marginTop: h(wide ? 7 : 0) }}>Can't scan? Go to<b className={cx("whitespace-nowrap", wide ? "block" : "ml-[0.3em]")} style={{ fontSize: fit(wide ? 6 : 4, say.where.length + (wide ? 0 : 20), 0.58) }}>{say.where}</b>{wide && " and type"}</p>}
        {say.code && <p className="font-mono font-semibold tracking-[0.14em]" style={{ fontSize: fit(wide ? 14 : 11, say.code.length, 0.76) }}>{say.code}</p>}</div></div></div>;
}
/** The real thing. Mounting this is what opens check-in, once it's time, so only the projected screen uses it. */
function LiveSpot({ meetingId, spot, ratio }: { meetingId: string; spot: Spot; ratio: number }) {
  const c = useMeetingCode(meetingId, true), open = c.state === "open" && !!c.svg && !c.stale;
  return <CodeBox spot={spot} ratio={ratio} qr={open ? <div role="img" aria-label="QR code for check-in" className="size-full [&>svg]:size-full" dangerouslySetInnerHTML={{ __html: c.svg! }} /> : !c.canRun ? "Only the people who run this meeting can show its code." : c.stale || (c.err && !c.sid) ? "No connection. Trying again…" : codeNote(c.state, c.opensAt)}
    say={{ heading: c.state === "closed" ? "Check-in is over" : c.state === "early" ? "Get your phone ready." : "Take out your phone and scan to check in.", ...(open ? { where: `${location.host}/checkin`, code: c.d!.code } : {}) }} />;
}
const SampleSpot = ({ spot, ratio }: { spot: Spot; ratio: number }) => <CodeBox spot={spot} ratio={ratio} qr={<IconQrcode aria-label="The live code goes here" strokeWidth={1.25} className="size-full" />} say={{ heading: "The live code goes here" }} />;

/** One slide as it will look, with the code on it if that's where it goes. Page 0 is the code on a slide of its own. */
export function DeckSlide({ deck, shown, live, title, ...p }: { deck: Pick<Deck, "fileId" | "ratio" | "titles" | "spot">; shown: Shown; live?: { meetingId: string }; title: string; links?: boolean; lazy?: boolean }) {
  const own: Spot = { ...deck.spot, ...UNDER_TITLE, bg: "#ffffff" }, spot = shown.page ? deck.spot : own;
  return <div className="relative w-full">{shown.page ? <PdfSlide id={deck.fileId} page={shown.page} ratio={deck.ratio} title={deck.titles[shown.page - 1]} {...p} /> : <div className="relative w-full bg-white text-ink" style={{ aspectRatio: deck.ratio, containerType: "size" }}><p className="absolute font-display" style={{ left: "4cqh", top: "6cqh", fontSize: "11cqh", lineHeight: 1.1 }}>{title}</p></div>}
    {shown.code && (live ? <LiveSpot meetingId={live.meetingId} spot={spot} ratio={deck.ratio} /> : <SampleSpot spot={spot} ratio={deck.ratio} />)}</div>;
}
/** The color behind a box on a slide that's already saved. */
export async function colorAt(fileId: string, spot: Spot) {
  const p = await (await pdf(fileId)).getPage(spot.page), el = document.createElement("canvas"), v = p.getViewport({ scale: 640 / p.getViewport({ scale: 1 }).width }); el.width = Math.round(v.width); el.height = Math.round(v.height); await p.render({ canvas: el, viewport: v }).promise; return colorAround(el, spot);
}

/* ---------- Two windows, one show ---------- */

export interface Show { i: number; code: boolean; black: boolean }
type Msg = { t: "hello" } | { t: "state"; s: Show } | { t: "ping" } | { t: "screen" } | { t: "fresh" };
/** Keeps the projected window and the presenter's in step. Either can drive, and one opened late catches up. */
export function useShow(meetingId: string, deck: Deck | null, role: "screen" | "presenter", onFresh: () => void) {
  const order = useMemo(() => (deck ? runningOrder(deck.pages, deck.spot) : []), [deck]), [s, setS] = useState<Show>({ i: 0, code: false, black: false }), now = useRef(s), ch = useRef<BroadcastChannel | null>(null), [seen, setSeen] = useState(0), fresh = useRef(onFresh); fresh.current = onFresh;
  const put = useCallback((f: (x: Show) => Show, tell = true) => { const n = f(now.current); now.current = n; setS(n); if (tell) ch.current?.postMessage({ t: "state", s: n } satisfies Msg); }, []);
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const c = ch.current = new BroadcastChannel(`ewb-slides-${meetingId}`), say = (m: Msg) => c.postMessage(m);
    c.onmessage = (e: MessageEvent<Msg>) => { const m = e.data; if (m.t === "state") put(() => m.s, false); else if (m.t === "hello") say({ t: "state", s: now.current }); else if (m.t === "ping" && role === "screen") say({ t: "screen" }); else if (m.t === "screen") setSeen(Date.now()); else if (m.t === "fresh") fresh.current(); };
    say({ t: "hello" }); if (role === "screen") say({ t: "screen" });
    // The projected window answers rather than reporting in, because browsers slow the timers of a window that's behind another.
    const t = role === "presenter" ? setInterval(() => say({ t: "ping" }), 1500) : undefined; if (t) say({ t: "ping" });
    return () => { clearInterval(t); c.close(); ch.current = null; };
  }, [meetingId, role, put]);
  const last = order.length - 1, jump = useCallback((i: number) => put(() => ({ i: Math.max(0, Math.min(last, i)), code: false, black: false })), [put, last]);
  // Moving on from a black screen or the code goes back to the slide underneath.
  const step = useCallback((by: number) => put((x) => (x.black || x.code ? { ...x, black: false, code: false } : { ...x, i: Math.max(0, Math.min(last, x.i + by)) })), [put, last]);
  const code = useCallback(() => put((x) => ({ ...x, black: false, code: !x.code && !order[x.i]?.code })), [put, order]), black = useCallback(() => put((x) => ({ ...x, black: !x.black })), [put]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open]")) return; const k = e.key, press = e.target instanceof HTMLButtonElement || e.target instanceof HTMLAnchorElement;
      if (["ArrowRight", "ArrowDown", "PageDown"].includes(k) || (k === " " && !press)) { e.preventDefault(); step(1); } else if (["ArrowLeft", "ArrowUp", "PageUp"].includes(k)) { e.preventDefault(); step(-1); }
      else if (k === "Home") { e.preventDefault(); jump(0); } else if (k === "End") { e.preventDefault(); jump(last); } else if (k === "c") code(); else if (k === "b" || k === ".") black();
    };
    addEventListener("keydown", on); return () => removeEventListener("keydown", on);
  }, [step, jump, code, black, last]);
  const i = Math.min(s.i, Math.max(0, last));
  return { order, i, last, shown: (s.code ? { page: 0, code: true } : order[i]) as Shown | undefined, over: s.code, black: s.black, step, jump, toggleCode: code, toggleBlack: black, screenAt: seen, tellFresh: () => ch.current?.postMessage({ t: "fresh" } satisfies Msg) };
}
