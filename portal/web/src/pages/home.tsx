import { Link, useNavigate } from "react-router";
import { KIND_LABEL } from "@shared/enums.ts";
import { fmt } from "@shared/time.ts";
import { useApi } from "../lib/api.ts";
import { useTour } from "../lib/tour.ts";
import type { Limit, Meeting } from "../lib/types.ts";
import { Badge, Button, Card, cx, Empty, LIMIT, Load, Notice, Page, useMe, useNow } from "../lib/ui.tsx";

/** One line per kind of meeting: what's left is the number people want, the rest explains it. */
export function LimitCards({ limits }: { limits: Limit[] }) {
  return <ul data-guide="limits">{limits.map((l) => { const s = LIMIT[l.state], c = l.counts; return <li key={l.kind} className="flex items-baseline justify-between gap-4 border-t border-line py-4">
    <div><p className="font-medium">{KIND_LABEL[l.kind]}</p><p className="text-sm text-muted">{c.present + c.late} attended{c.late ? ` (${c.late} late)` : ""}{c.excused ? `, ${c.excused} excused` : ""}{c.pending ? `, ${c.pending} pending` : ""}</p>{l.state !== "ok" && l.state !== "warn" && <Badge tone={s.tone} icon={s.icon}>{s.text}</Badge>}</div>
    <div className="shrink-0 text-right"><p className={cx("font-display text-[1.625rem] leading-none", l.state === "ok" ? "text-ink" : l.state === "warn" ? "text-warn" : "text-bad")}>{Math.max(0, l.limit - l.used)} left</p><p className="mt-1.5 text-sm text-muted">{l.used} of {l.limit} absences used</p></div></li>; })}</ul>;
}
interface Dash { limits: Limit[]; meetings: Meeting[]; due: { title: string; dueAt: number | null; link: string; kind: string }[]; lead: { risk: { id: string; name: string; subteam: string | null; limits: Limit[] }[]; riskCount: number; excuses: number; review: number; makeups: number; flagged: number } | null }

export function Home() {
  const me = useMe(), now = useNow(), q = useApi<Dash>("/dashboard"), own = !!me.user.memberId && !me.user.isAdvisor, first = me.user.name.split(" ")[0], [tour, setTour] = useTour(), go = useNavigate();
  return <Page title={`Hi, ${first}`}><Load q={q}>{(d) => {
    const live = d.meetings.find((m) => now >= m.startsAt - me.semester.settings.attendance.opensBeforeMin * 60_000 && now < m.endsAt), next = d.meetings.filter((m) => m !== live), all = me.user.seesAll, board = me.user.isBoard;
    const todo = d.lead ? ([[d.lead.excuses, "excuse to decide", "excuses to decide", "/lead/attendance?tab=excuses", true], [d.lead.review, "submission to review", "submissions to review", "/lead/review", me.user.isLead || all], [d.lead.makeups, "make-up form to read", "make-up forms to read", "/lead/attendance?tab=makeups", board], [d.lead.riskCount, "person close to an absence limit", "people close to an absence limit", "/admin/at-risk", all]] as const).filter((x) => x[4] && x[0] > 0) : [];
    return <>
      {!me.user.memberId && <Notice>You're signed in as a portal admin. {me.semester.name} has no roster yet, or you aren't on it. {me.user.isStaff && <Link className="underline underline-offset-4" to="/admin/roster">Import the roster</Link>}</Notice>}
      {live && own && <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 rounded-2xl bg-brand-ink p-6 text-white"><div><p className="font-display text-[1.75rem] leading-tight">{live.title} is on now</p><p className="mt-1">{live.location ? `${live.location}, ` : ""}until {fmt(live.endsAt, { hour: "numeric", minute: "2-digit" })}</p></div><Link to={live.canRun ? `/lead/attendance/${live.id}` : "/checkin"} className="inline-flex min-h-12 w-full items-center justify-center rounded-lg bg-white px-6 font-medium text-brand-deep transition-[scale] duration-150 ease-out active:scale-[.97] sm:w-auto">{live.canRun ? "Run attendance" : "Check in"}</Link></div>}
      {me.setup && !me.setup.form && <section aria-label="Beginning-of-semester form" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 rounded-2xl bg-brand-soft p-5 sm:p-6"><div className="min-w-0 flex-1 basis-64"><h2>Your beginning-of-semester form</h2><p className="mt-1">E-Board needs this from everyone each semester. It takes about ten minutes, and it saves as you go.</p></div><Link to="/semester-form" className="inline-flex min-h-12 items-center justify-center rounded-lg bg-brand-ink px-5 text-sm font-medium text-white hover:bg-brand-deep max-sm:w-full">Fill it in</Link></section>}
      {!tour.offered && <section aria-label="Walkthrough" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 rounded-2xl bg-brand-soft p-5 sm:p-6"><div className="min-w-0 flex-1 basis-64"><h2>New to the portal?</h2><p className="mt-1">Try the basics yourself, one step at a time. It takes a few minutes.</p></div><div className="flex gap-2 max-sm:w-full"><Button className="max-sm:min-h-12 max-sm:flex-1" onClick={() => { setTour({ on: "basics", offered: true }); go("/"); scrollTo(0, 0); }}>Start the walkthrough</Button><Button kind="quiet" className="max-sm:min-h-12" onClick={() => setTour({ offered: true })}>Not now</Button></div></section>}
      {todo.length > 0 && <Card title="Waiting on you"><ul>{todo.map(([n, one, many, to]) => <li key={to} className="border-t border-line"><Link to={to} className="flex min-h-13 items-center gap-2 hover:text-brand-ink"><b className="tabular-nums">{n}</b> {n === 1 ? one : many}<span aria-hidden className="ml-auto text-muted">&rarr;</span></Link></li>)}</ul></Card>}
      <div className="grid gap-x-14 gap-y-10 md:grid-cols-2">
        {own && <Card title="Due soon">{d.due.length ? <ul>{d.due.map((x) => { const late = !!x.dueAt && x.dueAt < now; return <li key={x.link + x.title} className="border-t border-line"><Link to={x.link} className="block py-3.5 hover:text-brand-ink"><p className="font-medium">{x.title}</p><p className={cx("text-sm", late ? "font-medium text-bad" : "text-muted")}>{x.kind.endsWith(" task") ? `${x.kind}. ` : ""}{x.dueAt ? `${late ? "Was due" : "Due"} ${fmt(x.dueAt)}` : "No due date"}</p></Link></li>; })}</ul> : <Empty>Nothing due in the next two weeks.</Empty>}</Card>}
        <Card title="Coming up">{next.length ? <ul>{next.map((m) => <li key={m.id} className="border-t border-line py-3.5"><p className="font-medium">{m.title}</p><p className="text-sm text-muted">{fmt(m.startsAt)}{m.location ? `, ${m.location}` : ""}</p></li>)}</ul> : <Empty>No other meetings in the next week.</Empty>}</Card>
      </div>
      {d.limits.length > 0 && <Card title="Your attendance"><LimitCards limits={d.limits} /></Card>}
      {!all && d.lead && d.lead.risk.length > 0 && <Card title="Close to an absence limit"><ul>{d.lead.risk.map((r) => <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-line py-3.5"><Link to={`/lead/members/${r.id}`} className="font-medium hover:text-brand-ink">{r.name}</Link><span className="flex flex-wrap gap-x-4">{r.limits.map((l) => <Badge key={l.kind} tone={LIMIT[l.state].tone}>{KIND_LABEL[l.kind]}: {l.used} of {l.limit}</Badge>)}</span></li>)}</ul></Card>}
    </>; }}</Load></Page>;
}
