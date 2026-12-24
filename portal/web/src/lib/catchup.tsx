import { IconArrowLeft, IconArrowRight } from "@tabler/icons-react";
import { useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { ranges, seenPages } from "@shared/deck.ts";
import { api } from "./api.ts";
import { PdfSlide } from "./stage.tsx";
import type { Deck } from "./types.ts";
import { Button, cx } from "./ui.tsx";

export interface Slides { deck: Pick<Deck, "fileId" | "pages" | "ratio" | "titles"> | null; seconds: number[] }
export interface CatchUpRef { flush: () => Promise<void> }
/** Nobody touching the page for this long means nobody's reading it. */
const IDLE = 120_000;

/** The slides, one at a time, keeping count of how long each was really on screen. */
export function CatchUp({ meetingId, deck, seconds, onSeen, ref }: { meetingId: string; deck: NonNullable<Slides["deck"]>; seconds: number[]; onSeen: (pages: number[]) => void; ref: React.Ref<CatchUpRef> }) {
  const [page, setPage] = useState(1), [ready, setReady] = useState(0), [big, setBig] = useState(false), [had, setHad] = useState(seconds), box = useRef<HTMLDivElement>(null), full = useRef<HTMLDialogElement>(null), inView = useRef(false), touched = useRef(Date.now()), owed = useRef<Record<number, number>>({}), opened = useRef(false), line = useRef(Promise.resolve()), at = useRef({ page, ready, big }); at.current = { page, ready, big };
  const path = `/meetings/${meetingId}/slides/seen`, seen = seenPages(had, deck.pages), left = Array.from({ length: deck.pages }, (_, i) => i + 1).filter((p) => !seen.includes(p));
  const flush = useCallback(() => line.current = line.current.then(async () => { const send = owed.current; if (!Object.keys(send).length) return; owed.current = {}; try { await api(path, { body: { seconds: send } }); } catch { for (const [p, s] of Object.entries(send)) owed.current[Number(p)] = (owed.current[Number(p)] ?? 0) + s; } }), [path]);
  useImperativeHandle(ref, () => ({ flush }), [flush]);
  useEffect(() => { const o = new IntersectionObserver(([e]) => { inView.current = e!.intersectionRatio >= 0.5; }, { threshold: [0, 0.5, 1] }); o.observe(box.current!); return () => o.disconnect(); }, []);
  useEffect(() => {
    const here = () => { touched.current = Date.now(); }, kinds = ["pointerdown", "pointermove", "keydown", "scroll", "touchmove"]; for (const k of kinds) addEventListener(k, here, { passive: true });
    let n = 0; const t = setInterval(() => {
      const { page: p, ready: r, big: b } = at.current; if (document.visibilityState !== "visible" || r !== p || !(inView.current || b) || Date.now() - touched.current > IDLE) return;
      if (!opened.current) { opened.current = true; line.current = line.current.then(() => api(path, { body: { seconds: {} } }).then(() => {}, () => { opened.current = false; })); }
      owed.current[p] = (owed.current[p] ?? 0) + 1; setHad((x) => { const y = [...x]; y[p - 1] = (y[p - 1] ?? 0) + 1; return y; }); if (++n % 8 === 0) void flush();
    }, 1000);
    // Leaving the page can cancel an ordinary request, so the last few seconds go out in one that outlives it.
    const leave = () => { if (document.visibilityState === "visible" && !gone) return; const send = owed.current; if (!Object.keys(send).length) return; owed.current = {}; void fetch(`/api${path}`, { method: "POST", keepalive: true, headers: { "x-ewb": "1", "content-type": "application/json" }, body: JSON.stringify({ seconds: send }) }).catch(() => {}); };
    let gone = false; document.addEventListener("visibilitychange", leave);
    return () => { gone = true; clearInterval(t); leave(); document.removeEventListener("visibilitychange", leave); for (const k of kinds) removeEventListener(k, here); };
  }, [path, flush]);
  const count = seen.length; useEffect(() => onSeen(seen), [count]);
  const turn = useCallback((to: number) => setPage(Math.max(1, Math.min(deck.pages, to))), [deck.pages]);
  useEffect(() => { const d = full.current; if (!d) return; if (big && !d.open) d.showModal(); else if (!big && d.open) d.close(); }, [big]);
  const swipe = useRef<{ x: number; y: number } | null>(null), touch = { onTouchStart: (e: React.TouchEvent) => { swipe.current = e.touches.length === 1 && (visualViewport?.scale ?? 1) < 1.05 ? { x: e.touches[0]!.clientX, y: e.touches[0]!.clientY } : null; }, onTouchEnd: (e: React.TouchEvent) => { const s = swipe.current, t = e.changedTouches[0]; swipe.current = null; if (!s || !t) return; const dx = t.clientX - s.x; if (Math.abs(dx) > 45 && Math.abs(dx) > 2 * Math.abs(t.clientY - s.y)) turn(page + (dx < 0 ? 1 : -1)); } };
  const keys = (e: React.KeyboardEvent) => { if (e.key === "ArrowRight") { e.preventDefault(); turn(page + 1); } else if (e.key === "ArrowLeft") { e.preventDefault(); turn(page - 1); } };
  const slide = <PdfSlide id={deck.fileId} page={page} ratio={deck.ratio} title={deck.titles[page - 1]} links sharp={3} onReady={() => setReady(page)} />;
  const bar = (dark: boolean) => { const b = cx("inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm font-medium disabled:opacity-40", dark ? "text-white hover:bg-white/15 focus-visible:!outline-white" : "text-brand-ink hover:bg-alt"); return <div className="flex items-center justify-between gap-2 py-1"><button type="button" className={b} disabled={page === 1} onClick={() => turn(page - 1)}><IconArrowLeft size={18} aria-hidden />Back</button><p className="text-sm tabular-nums" aria-live="polite">Slide {page} of {deck.pages}</p><button type="button" className={b} disabled={page === deck.pages} onClick={() => turn(page + 1)}>Next<IconArrowRight size={18} aria-hidden /></button></div>; };
  return <div><div ref={box} tabIndex={0} role="group" aria-label="Slides. Arrow keys change slide." className="overflow-hidden rounded-lg border border-line" onKeyDown={keys} {...touch}>{big ? <div className="bg-alt" style={{ aspectRatio: deck.ratio }} /> : slide}</div>{bar(false)}
    <p className="mt-1 text-sm text-muted" role="status">{!left.length ? `You've looked at all ${deck.pages} slides.` : `You've looked at ${seen.length} of ${deck.pages}.${seen.length ? ` Still to see: ${left.length > 12 ? `${left.length} slides` : ranges(left)}.` : ""}`}</p>
    <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2"><Button small kind="plain" onClick={() => setBig(true)}>Make it bigger</Button>{seen.length > 0 && left.length > 0 && !left.includes(page) && <button type="button" className="min-h-11 text-sm font-medium text-brand-ink underline-offset-4 hover:underline" onClick={() => turn(left[0]!)}>Go to slide {left[0]}</button>}</div>
    <dialog ref={full} aria-label="Slides" onCancel={(e) => { e.preventDefault(); setBig(false); }} onKeyDown={keys} className="m-0 h-dvh max-h-none w-full max-w-none bg-ink p-0 text-white">{big && <div className="flex h-dvh flex-col"><div className="grid min-h-0 flex-1 place-items-center overflow-hidden" style={{ containerType: "size" }} {...touch}><div style={{ width: `min(100cqw, ${deck.ratio * 100}cqh)` }}>{slide}</div></div><div className="flex items-center gap-2 px-2 pb-[max(0.25rem,env(safe-area-inset-bottom))]"><div className="flex-1">{bar(true)}</div><button type="button" className="min-h-11 rounded-lg px-3 text-sm font-medium hover:bg-white/15 focus-visible:!outline-white" onClick={() => setBig(false)}>Close</button></div></div>}</dialog></div>;
}
