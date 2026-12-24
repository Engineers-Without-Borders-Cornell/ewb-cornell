import { IconCheck } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { useTour } from "../lib/tour.ts";
import { Badge, Button, Card, Notice, Page, toast, useMe } from "../lib/ui.tsx";
import { chapters, pageOf, roleOf, type Stop } from "../lib/walkthrough.ts";

const Marked = ({ text }: { text: string }) => <>{text.split("**").map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x))}</>;
const Steps = ({ stop }: { stop: Stop }) => <ul className="max-w-prose list-disc space-y-2 pl-5 marker:text-line-strong">{stop.steps.map((s) => <li key={s}><Marked text={s} /></li>)}</ul>;

/** Every page this person can open, what it's for and how to use it. Taking it opens each page in turn, with TourBar at the top. */
export function Walkthrough() {
  const me = useMe(), go = useNavigate(), [t, set] = useTour(), all = chapters(me), stops = all.flatMap((c) => c.stops);
  const isDone = (s: Stop) => t.done.includes(s.to), n = stops.filter(isDone).length, next = stops.find((s) => !isDone(s));
  const open = (s: Stop) => { set({ at: s.to, offered: true }); go(pageOf(s.to)); };
  return <Page title="Your walkthrough" lead={`Every page you can open as ${roleOf(me)}. Go through them one at a time, or open any line below for its steps.`}
    actions={next ? <Button onClick={() => open(next)}>{n ? "Continue" : "Start the walkthrough"}</Button> : <Button kind="plain" onClick={() => set({ done: [], at: null })}>Start over</Button>}>
    {next ? n > 0 && <p className="text-muted">{n} of {stops.length} done. Next is {next.title}.</p> : <Notice tone="good" title="You've been through everything">Come back whenever you need a reminder. If your role changes, your new pages will show up here.</Notice>}
    {all.map((c) => <Card key={c.title} title={c.title}><ul className="border-b border-line">{c.stops.map((s) => <li key={s.to} className="border-t border-line"><details className="group"><summary className="flex list-none items-baseline justify-between gap-x-6 py-4 hover:text-brand-ink [&::-webkit-details-marker]:hidden"><span className="min-w-0"><span className="block font-medium">{s.title}</span><span className="block text-sm text-muted">{s.why}</span></span><span className="flex shrink-0 items-center gap-3">{isDone(s) && <Badge tone="good" icon={IconCheck}>Done</Badge>}<span aria-hidden className="text-muted transition-transform group-open:rotate-90">&rsaquo;</span></span></summary>
      <Steps stop={s} /><div className="flex flex-wrap gap-2 pb-6 pt-4"><Button small kind="plain" aria-label={`Show me: ${s.title}`} onClick={() => open(s)}>Show me</Button><Button small kind="quiet" aria-label={`${isDone(s) ? "Mark not done" : "Mark done"}: ${s.title}`} onClick={() => set({ done: isDone(s) ? t.done.filter((x) => x !== s.to) : [...t.done, s.to] })}>{isDone(s) ? "Mark not done" : "Mark done"}</Button></div></details></li>)}</ul></Card>)}</Page>;
}

/** Sits at the top of each page while someone takes the walkthrough. In the page rather than floating, so it never covers a button. */
export function TourBar() {
  const me = useMe(), [t] = useTour(), { pathname } = useLocation(), stops = chapters(me).flatMap((c) => c.stops), i = stops.findIndex((s) => s.to === t.at);
  if (i < 0 || pathname === "/walkthrough") return null;
  const here = pathname === pageOf(stops[i]!.to);
  return <Bar key={`${t.at}${here}`} stops={stops} i={i} here={here} />;
}
/** Open on the stop's own page. Following a link from there folds it to one line, so the steps are still a press away. */
function Bar({ stops, i, here }: { stops: Stop[]; i: number; here: boolean }) {
  const go = useNavigate(), [t, set] = useTour(), [open, setOpen] = useState(here), title = useRef<HTMLHeadingElement>(null), s = stops[i]!, last = i === stops.length - 1;
  // The button someone just pressed is gone with the last page, so a screen reader or keyboard picks up from here.
  useEffect(() => { if (here) title.current?.focus({ preventScroll: true }); }, []);
  const to = (x: Stop) => { set({ at: x.to }); go(pageOf(x.to)); };
  const forward = () => { set({ done: [...new Set([...t.done, s.to])], at: last ? null : stops[i + 1]!.to }); go(last ? "/walkthrough" : pageOf(stops[i + 1]!.to)); };
  return <section aria-label="Walkthrough" className="mb-10 rounded-2xl bg-brand-soft p-5 sm:p-6">
    <div className="flex items-start justify-between gap-4"><div className="min-w-0"><p className="text-sm text-muted">Walkthrough, {i + 1} of {stops.length}</p><h2 ref={title} tabIndex={-1} className="mt-1 outline-none">{s.title}</h2></div><button className="-mr-2 -mt-2 min-h-11 shrink-0 px-2 text-sm text-brand-ink underline-offset-4 hover:underline" onClick={() => { set({ at: null }); toast("You can pick it up again from your account."); }}>Exit</button></div>
    {open && <div className="mt-2 space-y-4"><p className="max-w-prose">{s.why}</p><Steps stop={s} /></div>}
    <div className="mt-5 flex flex-wrap gap-2">{here ? <><Button onClick={forward}>{last ? "Finish" : `Next: ${stops[i + 1]!.title}`}</Button>{i > 0 && <Button kind="quiet" onClick={() => to(stops[i - 1]!)}>Back</Button>}</> : <Button onClick={() => go(pageOf(s.to))}>Back to {s.title}</Button>}<Button kind="quiet" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide steps" : "Show steps"}</Button></div></section>;
}
