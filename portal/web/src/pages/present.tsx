import { IconArrowLeft, IconArrowRight, IconArrowUp, IconList, IconMaximize, IconNotes, IconX } from "@tabler/icons-react";
import qrcode from "qrcode-generator";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import type { PDFDocumentProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { addDays, fmt } from "@shared/time.ts";
import { api, ApiError, useApi } from "../lib/api.ts";
import type { Attachment, PresentItem } from "../lib/types.ts";
import { isDxf } from "../lib/attach.tsx";
import { DxfView } from "../lib/dxf.tsx";
import { cx, Load, toast, useNow } from "../lib/ui.tsx";

const full = () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => toast("This browser won't go full screen.", true)); };

/* ---------- Check-in code ---------- */

interface Live { meeting: { id: string; title: string; startsAt: number; endsAt: number; location: string | null }; checkedIn: number; flagged: number; expected: number; opensAt: number; state: "open" | "closed" | "early"; token?: string; code?: string; nextInMs?: number }
export function PresentSession() {
  const { id } = useParams(), go = useNavigate(), [d, setD] = useState<Live | null>(null), [err, setErr] = useState<ApiError | null>(null), last = useRef(0);
  // Asks for a new code the moment the old one rotates. The screen is projected, so it never shows who or how many have checked in: leads see that on the meeting page.
  useEffect(() => {
    let stop = false, timer = 0;
    const tick = async () => {
      let wait = 4000;
      try { const r = await api<Live>(`/sessions/${id}/live`); if (stop) return; setD(r); setErr(null); last.current = Date.now(); if (r.nextInMs) wait = Math.min(4000, r.nextInMs + 150); }
      catch (e) { if (stop) return; setErr(e as ApiError); wait = 3000; }
      timer = window.setTimeout(tick, wait);
    };
    tick(); let lock: WakeLockSentinel | undefined; const keep = () => { if (document.visibilityState === "visible") navigator.wakeLock?.request("screen").then((l) => { lock = l; }).catch(() => {}); }; keep(); document.addEventListener("visibilitychange", keep);
    return () => { stop = true; clearTimeout(timer); lock?.release(); document.removeEventListener("visibilitychange", keep); };
  }, [id]);
  const svg = useMemo(() => { if (!d?.token) return null; const q = qrcode(0, "M"); q.addData(`${location.origin}/checkin?t=${d.token}`); q.make(); return q.createSvgTag({ scalable: true, margin: 2 }); }, [d?.token]);
  const stale = err && Date.now() - last.current > 25_000;
  if (!d) return <div className="grid min-h-dvh place-items-center p-6"><Load q={{ error: err }}>{() => null}</Load></div>;
  return <div className="flex min-h-dvh flex-col bg-white p-4 sm:p-6"><header className="flex items-start justify-between gap-4"><div><h1 className="!text-2xl sm:!text-4xl">{d.meeting.title}</h1><p className="text-muted sm:text-xl">{fmt(d.meeting.startsAt)}{d.meeting.location ? `, ${d.meeting.location}` : ""}</p></div><div className="flex gap-1"><button className="rounded-lg p-2.5 hover:bg-page" aria-label="Full screen" onClick={full}><IconMaximize aria-hidden /></button><button className="rounded-lg p-2.5 hover:bg-page" aria-label="Close" onClick={() => go(`/lead/attendance/${d.meeting.id}`)}><IconX aria-hidden /></button></div></header>
    {err && <p role="alert" className="mt-3 rounded-lg bg-warn-soft px-4 py-2 font-medium text-warn">{stale ? "Lost the connection, so this code has expired. Trying again…" : "Connection hiccup. Trying again…"}</p>}
    <main className="grid flex-1 items-center gap-6 py-4 lg:grid-cols-[auto_1fr] lg:gap-14">{d.state === "open" && svg && !stale ? <div role="img" aria-label="QR code for check-in" className="mx-auto aspect-square w-[min(78dvh,90vw)] rounded-2xl border border-line p-2 lg:w-[min(76dvh,52vw)] [&>svg]:size-full" dangerouslySetInnerHTML={{ __html: svg }} /> : <div className="mx-auto grid aspect-square w-[min(60dvh,85vw)] place-items-center rounded-2xl border border-line bg-page p-8 text-center text-2xl font-semibold">{d.state === "early" ? `Check-in opens ${fmt(d.opensAt, { hour: "numeric", minute: "2-digit" })}` : d.state === "closed" ? "Check-in is closed" : "Reconnecting…"}</div>}
      <div className="text-center lg:text-left"><p className="text-xl sm:text-3xl">{d.state === "open" ? "Scan with your phone's camera" : d.state === "closed" ? "Check-in is over" : "Almost time"}</p>
        {d.state === "open" && d.code && !stale && <div className="mt-4 sm:mt-10"><p className="text-lg text-muted sm:text-2xl">Can't scan? Go to <b className="text-ink">{location.host}/checkin</b> and type</p><p className="mt-1 font-mono text-4xl font-semibold tracking-[0.2em] sm:text-6xl">{d.code}</p></div>}</div></main></div>;
}

/* ---------- Meeting mode ---------- */

const docs = new Map<string, Promise<PDFDocumentProxy>>();
/** Loads a PDF once and keeps it, so the next one is ready before it's needed. */
function pdf(fileId: string) {
  let p = docs.get(fileId);
  if (!p) { p = import("pdfjs-dist").then((m) => { m.GlobalWorkerOptions.workerSrc = workerUrl; return m.getDocument({ url: `/api/files/${fileId}` }).promise; }); p.catch(() => docs.delete(fileId)); docs.set(fileId, p); }
  return p;
}
const kindOf = (a: Attachment | null) => !a ? "notes" : isDxf(a) ? "dxf" : a.mime === "application/pdf" ? "pdf" : /^image\/(png|jpeg|gif|webp)/.test(a.mime ?? "") ? "image" : a.mime?.startsWith("video/") ? "video" : a.driveFileId ? "drive" : "other";
interface Slide { item: PresentItem; att: Attachment | null }

/** Opened from the weekly plan, closing goes back to it. */
export const PresentWeek = () => { const { subteam, week } = useParams(), [q] = useSearchParams(), back = q.get("from") === "plan" ? `/work/plan?subteam=${subteam}&week=${addDays(week!, 7)}` : "/work"; return <Presenter path={`/present/${subteam}/${week}`} order={`/present/${subteam}/order`} back={back} />; };
export const PresentOnboarding = () => { const { id } = useParams(); return <Presenter path={`/onboarding/projects/${id}/present`} back="/onboarding/team" />; };

function Presenter({ path, order, back }: { path: string; order?: string; back: string }) {
  const q = useApi<{ items: PresentItem[]; canOrder: boolean }>(path), go = useNavigate(), now = useNow(); void now;
  const [i, setI] = useState(0), [page, setPage] = useState(1), [pages, setPages] = useState(1), [panel, setPanel] = useState(false), [notes, setNotes] = useState(false), toEnd = useRef(false);
  const items = q.data?.items ?? [], slides = useMemo(() => items.flatMap((item): Slide[] => item.attachments.length ? item.attachments.map((att) => ({ item, att })) : [{ item, att: null }]), [items]), s = slides[Math.min(i, slides.length - 1)], kind = kindOf(s?.att ?? null);
  const jump = useCallback((n: number, end = false) => { if (n < 0 || n >= slides.length) return; toEnd.current = end; setI(n); setPage(1); setPages(1); }, [slides.length]);
  const next = useCallback(() => (kind === "pdf" && page < pages ? setPage(page + 1) : jump(i + 1)), [kind, page, pages, i, jump]), prev = useCallback(() => (kind === "pdf" && page > 1 ? setPage(page - 1) : jump(i - 1, true)), [kind, page, i, jump]);
  useEffect(() => {
    const on = (e: KeyboardEvent) => { if (e.target instanceof HTMLVideoElement || e.metaKey || e.ctrlKey || e.altKey) return; const k = e.key; if (["ArrowRight", "PageDown"].includes(k) || (k === " " && !(e.target instanceof HTMLButtonElement))) { e.preventDefault(); next(); } else if (["ArrowLeft", "PageUp"].includes(k)) { e.preventDefault(); prev(); } else if (k === "f") full(); else if (k === "n") setNotes((x) => !x); else if (k === "Escape" && !document.fullscreenElement) go(back); };
    addEventListener("keydown", on); return () => removeEventListener("keydown", on);
  }, [next, prev, go, back]);
  // Get the next slide ready.
  useEffect(() => { const a = slides[i + 1]?.att; if (!a?.fileId) return; const k = kindOf(a); if (k === "pdf") pdf(a.fileId).catch(() => {}); else if (k === "image") new Image().src = `/api/files/${a.fileId}`; }, [i, slides]);
  const gotPages = useCallback((n: number) => { setPages(n); if (toEnd.current) { toEnd.current = false; setPage(n); } }, []);
  async function up(k: number) { const ids = items.map((x) => x.id), [x] = ids.splice(k, 1); ids.splice(k - 1, 0, x!); try { await api(order!, { method: "PUT", body: { ids } }); await q.refetch(); jump(0); } catch (e) { toast((e as Error).message, true); } }
  if (!q.data || !s) return <div className="grid min-h-dvh place-items-center bg-ink p-6"><div className="rounded-xl bg-white p-6"><Load q={q}>{() => <><p className="font-medium">Nothing has been submitted for this week yet.</p><button className="mt-3 font-semibold text-brand-ink underline" onClick={() => go(back)}>Go back</button></>}</Load></div></div>;
  const tool = "rounded-lg p-2.5 hover:bg-white/15 disabled:opacity-35 focus-visible:!outline-white";
  return <div className="flex h-dvh flex-col bg-ink text-white"><header className="flex items-center gap-2 px-3 py-2"><div className="min-w-0 flex-1"><h1 className="truncate !text-lg">{s.item.title}</h1><p className="truncate text-sm text-white/80">{[s.item.name, s.att?.filename].filter(Boolean).join(", ")}</p></div><p className="text-sm tabular-nums" aria-live="polite">{i + 1} of {slides.length}{kind === "pdf" && pages > 1 && `, page ${page} of ${pages}`}</p><button className={tool} aria-label="Previous" disabled={i === 0 && page === 1} onClick={prev}><IconArrowLeft aria-hidden /></button><button className={tool} aria-label="Next" disabled={i === slides.length - 1 && (kind !== "pdf" || page === pages)} onClick={next}><IconArrowRight aria-hidden /></button>{s.item.notes && s.att && <button className={tool} aria-label="Notes" aria-pressed={notes} onClick={() => setNotes(!notes)}><IconNotes aria-hidden /></button>}<button className={tool} aria-label="All work" aria-pressed={panel} onClick={() => setPanel(!panel)}><IconList aria-hidden /></button><button className={tool} aria-label="Full screen" onClick={full}><IconMaximize aria-hidden /></button><button className={tool} aria-label="Close" onClick={() => go(back)}><IconX aria-hidden /></button></header>
    <div className="flex min-h-0 flex-1"><main className="relative min-w-0 flex-1 bg-black/30"><View key={s.att?.id ?? s.item.id} s={s} kind={kind} page={page} onPages={gotPages} />{notes && s.att && s.item.notes && <div className="absolute inset-x-0 bottom-0 max-h-[40%] overflow-auto whitespace-pre-wrap bg-ink/95 p-4">{s.item.notes}</div>}</main>
      {panel && <aside className="w-72 shrink-0 overflow-y-auto border-l border-white/20 p-2" aria-label="All work"><ol>{items.map((x, k) => <li key={x.id} className={cx("flex items-center gap-1 rounded-lg", x.id === s.item.id && "bg-white/15")}><button className="min-w-0 flex-1 p-2 text-left text-sm" onClick={() => jump(slides.findIndex((y) => y.item.id === x.id))}><span className="block truncate font-medium">{x.name || x.title}</span>{x.name && <span className="block truncate text-white/75">{x.title}</span>}</button>{q.data.canOrder && order && k > 0 && <button className={tool} aria-label={`Move ${x.name || x.title} earlier`} onClick={() => up(k)}><IconArrowUp size={16} aria-hidden /></button>}</li>)}</ol></aside>}</div></div>;
}
function View({ s, kind, page, onPages }: { s: Slide; kind: string; page: number; onPages: (n: number) => void }) {
  const a = s.att, src = a?.fileId ? `/api/files/${a.fileId}` : "";
  if (kind === "pdf") return <PdfPage id={a!.fileId!} page={page} onPages={onPages} />;
  if (kind === "dxf") return <DxfView fileId={a!.fileId!} size={a!.size} dark className="size-full" />;
  if (kind === "image") return <img src={src} alt={a!.filename ?? "Submitted image"} className="size-full object-contain" />;
  if (kind === "video") return <video src={src} controls className="size-full" />;
  const open = a && <a href={a.fileId ? `${src}?download=1` : a.url!} target="_blank" rel="noreferrer" className="font-semibold underline">{a.fileId ? "Download it" : "Open it in a new tab"}</a>;
  if (kind === "drive") return <div className="flex size-full flex-col"><iframe title={a!.label ?? "Google Drive preview"} src={`https://drive.google.com/file/d/${a!.driveFileId}/preview`} allow="autoplay; fullscreen" className="w-full flex-1 bg-white" /><p className="p-2 text-center text-sm">Not showing? It may not be shared with Cornell. {open}</p></div>;
  return <div className="grid size-full place-items-center overflow-auto p-8"><div className="max-w-3xl">{s.item.notes && <p className="whitespace-pre-wrap text-2xl">{s.item.notes}</p>}{a && <p className="mt-6 text-lg">{a.filename ?? a.url} can't be shown here. {open}</p>}{!a && !s.item.notes && <p>No files or notes.</p>}</div></div>;
}
function PdfPage({ id, page, onPages }: { id: string; page: number; onPages: (n: number) => void }) {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), [err, setErr] = useState(false), [size, setSize] = useState("");
  useEffect(() => { const o = new ResizeObserver(([e]) => setSize(`${Math.round(e!.contentRect.width)}x${Math.round(e!.contentRect.height)}`)); o.observe(box.current!); return () => o.disconnect(); }, []);
  useEffect(() => {
    if (!size) return;
    let stop = false, task: { cancel(): void; promise: Promise<unknown> } | undefined;
    (async () => {
      try {
        const doc = await pdf(id); if (stop) return; onPages(doc.numPages);
        const p = await doc.getPage(Math.min(page, doc.numPages)), el = canvas.current, [w = 1, h = 1] = size.split("x").map(Number); if (stop || !el) return;
        const base = p.getViewport({ scale: 1 }), fit = Math.min(w / base.width, h / base.height), view = p.getViewport({ scale: fit * Math.min(2, devicePixelRatio || 1) });
        el.width = view.width; el.height = view.height; el.style.width = `${base.width * fit}px`; el.style.height = `${base.height * fit}px`;
        task = p.render({ canvas: el, viewport: view }); await task.promise;
      } catch (e) { if (!stop && (e as Error).name !== "RenderingCancelledException") setErr(true); }
    })();
    return () => { stop = true; task?.cancel(); };
  }, [id, page, size, onPages]);
  return <div ref={box} className="absolute inset-0 grid place-items-center overflow-hidden">{err ? <p>This PDF couldn't be opened. <a className="font-semibold underline" href={`/api/files/${id}?download=1`}>Download it</a></p> : <canvas ref={canvas} role="img" aria-label={`Page ${page}`} />}</div>;
}
