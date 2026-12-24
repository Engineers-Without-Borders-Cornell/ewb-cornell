import { IconCheck } from "@tabler/icons-react";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { type Quiz, tours } from "./cards.ts";
import { setMoment, useMoment, useTour } from "./tour.ts";
import { Button, cx, Dialog, toast, useMe } from "./ui.tsx";
import { guideFor } from "./walkthrough.ts";

export const Marked = ({ text }: { text: string }) => <>{text.split("**").map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x))}</>;
const names = (text: string) => text.split("**").filter((_, i) => i % 2);

/* ---------- Pointing at things ---------- */

const plain = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const seen = (e: Element) => e.checkVisibility({ visibilityProperty: true }) && e.getBoundingClientRect().width > 0;
/** Finds a button, tab or heading by the words on it, or a `data-guide` by `#name`. The first choice that's on the page wins. */
export function locate(find: string): HTMLElement | null {
  for (const want of find.split("|")) {
    if (want.startsWith("#")) { const e = [...document.querySelectorAll<HTMLElement>(`[data-guide="${want.slice(1)}"]`)].find(seen); if (e) return e; continue; }
    const w = plain(want), all = [...document.querySelectorAll<HTMLElement>("#main :is(button, a, summary, h2, h3, label, legend, th, dt), #top nav a, #top a")].filter((e) => plain(e.textContent ?? "").startsWith(w) && seen(e));
    const e = all.find((x) => plain(x.textContent ?? "") === w) ?? all[0];
    if (!e) continue;
    // A heading stands for its section, unless that would fill the screen.
    const s = e.tagName === "H2" ? e.closest("section") : null;
    return s && s.offsetHeight < innerHeight * 0.4 ? s : e;
  }
  return null;
}
/** Outlines something on the page and brings it into the space above the card. Waits for it if the page is still loading, and keeps it in view as more loads, until they scroll or touch the page themselves. */
function useSpotlight(find: string | undefined) {
  const { pathname } = useLocation();
  useEffect(() => {
    if (!find) return;
    let on: HTMLElement | null = null, free = false, first = true, t = 0, again = 0;
    const look = () => {
      t = 0; const e = locate(find);
      if (e !== on) { on?.removeAttribute("data-spot"); on = e; e?.setAttribute("data-spot", ""); }
      if (!e || free || e.closest("#top")) return;
      const r = e.getBoundingClientRect(), top = (document.getElementById("top")?.getBoundingClientRect().bottom ?? 0) + 20, card = document.getElementById("coach")?.getBoundingClientRect(), low = (card && r.right > card.left ? card.top : innerHeight) - 20;
      if (r.top >= top && r.bottom <= low) return;
      scrollBy({ top: r.top - top - Math.max(0, (low - top - r.height) / 2), behavior: !first || matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      if (first) { first = false; again = window.setTimeout(look, 900); }
    };
    // After the page's own jump to the top, and again whenever something loads in.
    const soon = () => { t ||= window.setTimeout(look, first ? 60 : 900); }, theirs = () => { free = true; }, o = new MutationObserver(soon), main = document.getElementById("main");
    if (main) o.observe(main, { childList: true, subtree: true }); soon();
    const by = ["wheel", "touchmove", "keydown", "pointerdown"] as const; by.forEach((k) => addEventListener(k, theirs, { passive: true }));
    return () => { clearTimeout(t); clearTimeout(again); by.forEach((k) => removeEventListener(k, theirs)); o.disconnect(); on?.removeAttribute("data-spot"); };
  }, [find, pathname]);
}

/* ---------- The card ---------- */

/** Along the bottom on a phone, where a thumb reaches, and in the corner on a computer. The page gets the same room at its end, so nothing stays hidden behind it. */
function Sheet({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const e = ref.current!, root = document.documentElement, fit = () => root.style.setProperty("--coach", `${e.offsetHeight}px`), o = new ResizeObserver(fit);
    o.observe(e); fit();
    return () => { o.disconnect(); root.style.removeProperty("--coach"); };
  }, []);
  return <section ref={ref} id="coach" aria-label={label} className="coach fixed inset-x-0 bottom-0 z-30 overflow-hidden rounded-t-2xl bg-white pb-[env(safe-area-inset-bottom)] sm:inset-x-auto sm:bottom-6 sm:right-6 sm:w-96 sm:rounded-2xl sm:pb-0">{children}</section>;
}
const Exit = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => <button className="-mr-2 min-h-11 shrink-0 px-2 text-sm text-muted underline-offset-4 hover:text-ink hover:underline" onClick={onClick}>{children}</button>;

export function Coach({ onHelp }: { onHelp: () => void }) {
  const { peek } = useMoment(), [t] = useTour(), { pathname } = useLocation();
  if (peek) return <Peek key={peek.find} {...peek} onHelp={onHelp} />;
  return t.on && pathname !== "/walkthrough" ? <Taking key={t.on} /> : null;
}
/** One thing from a page's help, pointed out on the page. */
function Peek({ text, find, onHelp }: { text: string; find: string; onHelp: () => void }) {
  const { pathname } = useLocation(), [from] = useState(pathname);
  useSpotlight(find);
  useEffect(() => { if (pathname !== from) setMoment({ peek: null }); }, [pathname]);
  return <Sheet label="Help"><div className="px-5 pb-4 pt-5"><p role="status" className="text-[1.0625rem] leading-relaxed"><Marked text={text} /></p>
    <div className="mt-4 flex gap-2"><Button kind="plain" className="min-h-12 flex-1" onClick={() => { setMoment({ peek: null }); onHelp(); }}>Back to help</Button><Button className="min-h-12 flex-1" onClick={() => setMoment({ peek: null })}>Got it</Button></div></div></Sheet>;
}
function Taking() {
  const me = useMe(), go = useNavigate(), [t, set] = useTour(), { pathname } = useLocation(), { practice } = useMoment(), all = useMemo(() => tours(me), [me]);
  const tour = all.find((x) => x.name === t.on), cards = tour?.cards ?? [], i = Math.min(t.at[t.on!] ?? 0, Math.max(0, cards.length - 1)), c = cards[i], [answer, setAnswer] = useState<number | null>(null);
  const here = c?.page === pathname, right = !!c?.quiz && answer != null && !!c.quiz.options[answer]!.right;
  useSpotlight(here && c && !(c.quiz && !right) ? c.find ?? names(c.text)[0] : undefined);
  const to = (n: number) => { const x = cards[n]!; setAnswer(null); set({ at: { ...t.at, [t.on!]: n } }); if (x.page !== pathname) go(x.page); };
  // They did it themselves, so move on without another press.
  useEffect(() => { if (c?.go && pathname === c.go) to(i + 1); }, [pathname, c]);
  useEffect(() => { setMoment({ aim: here && c?.go ? c.go : null, practice: here && c?.practice ? "on" : null }); return () => setMoment({ aim: null, practice: null }); }, [here, c]);
  // A role that changed can leave someone on a walkthrough they no longer have.
  useEffect(() => { if (!tour) set({ on: null }); }, [!tour]);
  if (!tour || !c) return null;
  const leave = () => { set({ on: null }); toast("You can pick it up again from your account."); };
  if (!here && pathname !== c.go) return <Sheet label="Walkthrough"><div className="flex items-center gap-3 py-2.5 pl-5 pr-5"><p className="min-w-0 flex-1 truncate text-sm">Walkthrough: {c.title}</p><Exit onClick={leave}>Exit</Exit><Button onClick={() => go(c.page)}>Continue</Button></div></Sheet>;
  const last = i === cards.length - 1, waiting = (c.quiz && !right) || (c.practice && practice !== "done");
  const finish = () => {
    const more = all.some((x) => x.name !== tour.name && !t.finished.includes(x.name));
    set({ on: null, at: { ...t.at, [tour.name]: 0 }, finished: [...new Set([...t.finished, tour.name])] });
    if (more) go("/walkthrough"); else { go("/"); toast("That's everything. Press Help on any page if you need it."); }
  };
  return <Sheet label="Walkthrough">
    <div className="px-5 pb-4 pt-4"><div className="h-1 overflow-hidden rounded-full bg-line" aria-hidden><div className="h-full origin-left bg-brand transition-transform duration-300 ease-out" style={{ transform: `scaleX(${(i + 1) / cards.length})` }} /></div>
      <div className="mt-1 flex items-center justify-between gap-4"><p className="min-w-0 truncate text-sm"><span className="font-medium text-brand-ink">{c.title}</span><span className="text-muted">, {i + 1} of {cards.length}</span></p><Exit onClick={leave}>Exit</Exit></div>
      <div aria-live="polite" key={i} className="coach-step">{c.practice && practice === "done" ? <p className="text-[1.0625rem] leading-relaxed">That blue screen means you're in. If you don't see it at a meeting, tell whoever is running it before you leave.</p>
        : c.quiz ? <Ask quiz={c.quiz} answer={answer} onAnswer={setAnswer} />
        : c.wide ? <p className="text-[1.0625rem] leading-relaxed"><span className="lg:hidden"><Marked text={c.text} /></span><span className="max-lg:hidden"><Marked text={c.wide} /></span></p> : <p className="text-[1.0625rem] leading-relaxed"><Marked text={c.text} /></p>}</div>
      <div className="mt-4 flex gap-2">{i > 0 && <Button kind="quiet" className="min-h-12 px-4" onClick={() => { let n = i - 1; while (n > 0 && cards[n]!.go) n--; to(n); }}>Back</Button>}
        {c.go ? <Button kind="plain" className="min-h-12 flex-1" onClick={() => go(c.go!)}>Do it for me</Button> : <Button kind={waiting ? "plain" : "main"} className="min-h-12 flex-1" onClick={() => (last ? finish() : to(i + 1))}>{last ? "Finish" : waiting ? "Skip" : "Next"}</Button>}</div></div></Sheet>;
}
/** A question with two answers. A wrong one says why and lets them try again. */
function Ask({ quiz, answer, onAnswer }: { quiz: Quiz; answer: number | null; onAnswer: (n: number) => void }) {
  const picked = answer == null ? null : quiz.options[answer]!;
  return <><p className="text-[1.0625rem] leading-relaxed">{quiz.ask}</p>
    <div className="mt-3 grid grid-cols-2 gap-2">{quiz.options.map((o, n) => { const on = n === answer; return <button key={o.label} aria-pressed={on} disabled={!!picked?.right} onClick={() => onAnswer(n)} className={cx("inline-flex min-h-12 items-center justify-center gap-1.5 rounded-lg border px-2 text-sm font-medium transition-colors", on ? (o.right ? "border-good bg-good-soft text-good" : "border-warn bg-warn-soft text-warn") : cx("border-line-strong bg-white", picked?.right ? "opacity-50" : "hover:border-ink"))}>{on && o.right && <IconCheck size={16} className="shrink-0" aria-hidden />}{o.label}</button>; })}</div>
    {picked && <p className="mt-3 text-sm text-muted">{picked.reply}</p>}</>;
}

/* ---------- Help for the page that's open ---------- */

export function HelpSheet({ onClose }: { onClose: () => void }) {
  const me = useMe(), { pathname } = useLocation(), g = guideFor(me, pathname), [t, set] = useTour();
  // Looked up once, when the sheet opens. A step gets "Show me" only if what it names is on the page right now.
  const [spots] = useState(() => new Map([...g.steps, ...(g.also?.steps ?? [])].map((s) => [s, names(s).find((n) => locate(n))])));
  const steps = (l: string[]) => <ul>{l.map((s) => { const find = spots.get(s); return <li key={s} className="flex items-start justify-between gap-4 border-t border-line py-3"><p className="min-w-0 flex-1"><Marked text={s} /></p>{find && <button className="-my-2 -mr-2 min-h-11 shrink-0 px-2 text-sm font-medium text-brand-ink underline-offset-4 hover:underline" onClick={() => { setMoment({ peek: { text: s, find } }); onClose(); }}>Show me</button>}</li>; })}</ul>;
  return <Dialog title={g.title} onClose={onClose}><p className="-mt-2 mb-5 text-muted">{g.why}</p>
    {steps(g.steps)}
    {g.also && <><h3 className="mb-3 mt-6">{g.also.title}</h3>{steps(g.also.steps)}</>}
    {g.questions.length > 0 && <><h3 className="mb-3 mt-6">Common questions</h3><ul className="border-b border-line">{g.questions.map((x) => <li key={x.q} className="border-t border-line"><details className="group"><summary className="flex min-h-12 list-none items-center justify-between gap-4 py-2.5 [&::-webkit-details-marker]:hidden">{x.q}<span aria-hidden className="shrink-0 text-muted transition-transform group-open:rotate-90">&rsaquo;</span></summary><p className="pb-4 pr-6 text-muted"><Marked text={x.a} /></p></details></li>)}</ul></>}
    <p className="mt-6 text-sm text-muted">{me.user.isStaff ? "" : me.user.isLead || me.user.isBoard || me.user.isAdvisor ? "Still stuck? Ask a portal admin. " : "Still stuck? Ask your subteam lead. "}{!t.on && pathname !== "/walkthrough" && <Link className="link inline-flex min-h-11 items-center" to="/walkthrough" onClick={() => { set({ offered: true }); onClose(); }}>See the walkthrough</Link>}</p></Dialog>;
}
