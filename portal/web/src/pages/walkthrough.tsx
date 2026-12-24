import { IconCheck } from "@tabler/icons-react";
import { Link, useNavigate } from "react-router";
import { tours } from "../lib/cards.ts";
import { Marked } from "../lib/coach.tsx";
import { useTour } from "../lib/tour.ts";
import { Badge, Button, Card, Page, useMe } from "../lib/ui.tsx";
import { chapters, pageOf, roleOf } from "../lib/walkthrough.ts";

/** The walkthroughs someone can take, then the same help as the Help button for every page they can open. */
export function Walkthrough() {
  const me = useMe(), go = useNavigate(), [t, set] = useTour(), all = tours(me), next = all.find((x) => !t.finished.includes(x.name));
  return <Page title="Walkthrough" lead={`Try each part of the portal, one step at a time. This is set up for you as ${roleOf(me)}.`}>
    <ul className="border-b border-line">{all.map((x) => { const at = Math.min(t.at[x.name] ?? 0, x.cards.length - 1), done = t.finished.includes(x.name);
      return <li key={x.name} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-line py-5"><div className="min-w-0 flex-1 basis-56"><h2>{x.title}</h2><p className="mt-1 text-muted">{x.about}</p><p className="mt-1 text-sm text-muted">{done && !at ? <Badge tone="good" icon={IconCheck}>Finished</Badge> : at ? `Step ${at + 1} of ${x.cards.length}` : `${x.cards.length} short steps, about ${x.minutes} minute${x.minutes === 1 ? "" : "s"}`}</p></div>
        <Button kind={x === next ? "main" : "plain"} className="max-sm:min-h-12 max-sm:w-full" aria-label={`${at ? "Continue" : done ? "Take it again" : "Start"}: ${x.title}`} onClick={() => { set({ on: x.name, offered: true }); go(x.cards[at]!.page); }}>{at ? "Continue" : done ? "Take it again" : "Start"}</Button></li>; })}</ul>
    <Card title="How each page works"><p className="mb-4 max-w-prose text-muted">You can also press <b>Help</b> at the top of any page to see this for the page you're on.</p>
      {chapters(me).map((c) => <section key={c.title} className="mt-8 first-of-type:mt-0"><h3 className="mb-3">{c.title}</h3><ul className="border-b border-line">{c.stops.map((s) => <li key={s.to} className="border-t border-line"><details className="group"><summary className="flex list-none items-center justify-between gap-x-6 py-3.5 hover:text-brand-ink [&::-webkit-details-marker]:hidden"><span className="min-w-0"><span className="block font-medium">{s.title}</span><span className="block text-sm text-muted">{s.why}</span></span><span aria-hidden className="shrink-0 text-muted transition-transform group-open:rotate-90">&rsaquo;</span></summary>
        <ul className="max-w-prose list-disc space-y-2 pl-5 marker:text-line-strong">{s.steps.map((x) => <li key={x}><Marked text={x} /></li>)}</ul><p className="pb-4 pt-2"><Link className="link inline-flex min-h-11 items-center" to={pageOf(s.to)}>Open {s.title}</Link></p></details></li>)}</ul></section>)}</Card></Page>;
}
