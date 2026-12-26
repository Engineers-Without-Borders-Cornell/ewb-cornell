import { IconBell, IconLayoutDashboard } from "@tabler/icons-react";
import { Component, lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link, Route, Routes, useLocation } from "react-router";
import { fmt } from "@shared/time.ts";
import { api, client, prefetch, useApi, useSend } from "./lib/api.ts";
import { manage, places, yours } from "./lib/nav.ts";
import { useMoment } from "./lib/tour.ts";
import type { Me } from "./lib/types.ts";
import { cx, Dialog, Field, Load, MeContext, Notice, Page, PlaceContext, Select, useMe } from "./lib/ui.tsx";
import { CheckIn } from "./pages/checkin.tsx";
import { Home } from "./pages/home.tsx";
import { Login } from "./pages/login.tsx";
import { Welcome } from "./lib/welcome.tsx";

const page = <K extends string>(load: () => Promise<Record<K, React.ComponentType>>, name: K) => lazy(async () => ({ default: (await load())[name] }));
const calendar = () => import("./pages/calendar.tsx"), attendance = () => import("./pages/attendance.tsx"), work = () => import("./pages/work.tsx"), onb = () => import("./pages/onboarding.tsx"), dev = () => import("./pages/development.tsx"), grades = () => import("./pages/grades.tsx"), admin = () => import("./pages/admin.tsx"), present = () => import("./pages/present.tsx"), progress = () => import("./pages/progress.tsx"), tasks = () => import("./pages/tasks.tsx"), issues = () => import("./pages/issues.tsx"), plan = () => import("./pages/issues-plan.tsx"), walk = () => import("./pages/walkthrough.tsx"), gbody = () => import("./pages/gbody.tsx"), slides = () => import("./pages/slides.tsx"), account = () => import("./pages/account.tsx"), info = () => import("./pages/info.tsx"), handover = () => import("./pages/handover.tsx"), coach = () => import("./lib/coach.tsx");
const R: [string, React.ComponentType][] = [
  ["/attendance", page(attendance, "MyAttendancePage")], ["/attendance/makeup/:id", page(attendance, "MakeupPage")], ["/lead/attendance", page(attendance, "LeadAttendance")], ["/lead/attendance/:id", page(attendance, "MeetingPage")], ["/admin/at-risk", page(attendance, "AtRisk")],
  ["/work", page(work, "WorkList")], ["/work/plan", page(work, "WeeklyPlan")], ["/work/:id", page(work, "WorkDetail")], ["/lead/review", page(work, "ReviewQueue")],
  ["/onboarding/team", page(onb, "TeamOnboarding")], ["/onboarding/subteam", page(onb, "SubteamOnboarding")],
  ["/development", page(dev, "MyDevelopment")], ["/lead/members", page(dev, "Members")], ["/lead/members/:id", page(dev, "MemberPage")],
  ["/canvas", page(grades, "CanvasPage")], ["/grades", page(grades, "MyGrades")], ["/lead/scores", page(grades, "Gradebook")], ["/lead/surveys", page(grades, "Surveys")],
  ["/tasks", page(tasks, "MyTasks")], ["/lead/tasks", page(tasks, "TeamTasks")], ["/lead/progress", page(progress, "Tracker")], ["/lead/slides", page(progress, "SlideGenerator")], ["/lead/gbody", page(gbody, "GBodyDeck")], ["/lead/present", page(slides, "GBodySlides")],
  ["/issues", page(issues, "IssuesHome")], ["/issues/cycle/:id", page(plan, "CycleRedirect")], ["/issues/:key", page(issues, "TeamIssues")], ["/issues/:key/triage", page(issues, "TeamTriage")], ["/issue/:ident", page(issues, "IssuePage")],
  ["/issues/:key/cycles", page(plan, "CyclesPage")], ["/issues/:key/cycles/:id", page(plan, "CyclePage")], ["/issues/:key/projects", page(plan, "ProjectsPage")], ["/issues/:key/projects/:pid", page(plan, "ProjectPage")], ["/issues/:key/roadmap", page(plan, "RoadmapPage")], ["/issues/:key/settings", page(plan, "SettingsPage")],
  ["/walkthrough", page(walk, "Walkthrough")], ["/account", page(account, "AccountPage")], ["/semester-form", page(account, "SemesterForm")], ["/calendar", page(calendar, "CalendarPage")], ["/lead/info", page(info, "MemberInfo")], ["/lead/handover", page(handover, "HandoverPage")],
  ["/admin/roster", page(admin, "Roster")], ["/admin/semester", page(admin, "SemesterPage")], ["/admin/operations", page(admin, "Operations")], ["/admin/audit", page(admin, "AuditLog")],
];
const PresentSession = page(present, "PresentSession"), PresentMeetingCode = page(present, "PresentMeetingCode"), PresentGBody = page(gbody, "PresentGBody"), PresentSlides = page(slides, "PresentSlides"), PresenterView = page(slides, "PresenterView"), PresentWeek = page(present, "PresentWeek"), PresentOnboarding = page(present, "PresentOnboarding");
const Setup = lazy(async () => ({ default: (await account()).Setup }));
const Coach = lazy(async () => ({ default: (await coach()).Coach })), HelpSheet = lazy(async () => ({ default: (await coach()).HelpSheet }));

/** One broken page shows a message. The menu and everything else keep working. */
class Catch extends Component<{ children: React.ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() { return this.state.failed ? <Notice tone="bad" title="This page hit a problem">Nothing you saved was lost. <button className="font-semibold underline" onClick={() => location.reload()}>Reload the page</button></Notice> : this.props.children; }
}

export function App() {
  const q = useApi<Me>("/me"), { pathname } = useLocation(), [skipped, setSkipped] = useState(false);
  const me = useMemo(() => (q.data ? { ...q.data, skew: q.data.now - Date.now() } : null), [q.data]);
  // Remembers only that someone was signed in here, so the page can draw its frame while their details load.
  useEffect(() => { if (me) localStorage.setItem("ewb-in", "1"); else if (q.error?.status === 401) localStorage.removeItem("ewb-in"); }, [!!me, q.error]);
  // Once the first page is up, fetch the code for the everyday ones so they open at once.
  useEffect(() => { if (me) { const t = setTimeout(() => { for (const f of [coach, attendance, work, tasks, grades]) f().catch(() => {}); }, 1200); return () => clearTimeout(t); } }, [!!me]);
  const greet = me && <Welcome name={me.user.realName || me.user.name} greeting={me.user.greeting} isNew={me.user.isNew} />;
  if (pathname === "/checkin") return <MeContext value={me}>{me ? <Shell><CheckIn /></Shell> : q.error?.status === 401 ? <CheckIn /> : <Load q={q}>{() => null}</Load>}</MeContext>;
  if (q.error?.status === 401) return <Login />;
  if (!me) return q.error || localStorage.getItem("ewb-in") ? <Frame><Load q={q}>{() => null}</Load></Frame> : null;
  // Account details come first on someone's first visit. Checking in and presenting never wait for them.
  if (me.setup && !me.setup.account && !skipped && !pathname.startsWith("/present/")) return <MeContext value={me}>{greet}<Suspense fallback={null}><Setup onSkip={me.user.demo ? () => setSkipped(true) : undefined} /></Suspense></MeContext>;
  return <MeContext value={me}>{greet}<Suspense fallback={<div className="p-6"><Load q={{ error: null }}>{() => null}</Load></div>}><Routes>
    <Route path="/present/session/:id" element={<PresentSession />} /><Route path="/present/attendance/:id" element={<PresentMeetingCode />} /><Route path="/present/gbody/:id" element={<PresentGBody />} /><Route path="/present/slides/:id" element={<PresentSlides />} /><Route path="/present/slides/:id/presenter" element={<PresenterView />} /><Route path="/present/meeting/:subteam/:week" element={<PresentWeek />} /><Route path="/present/onboarding/:id" element={<PresentOnboarding />} />
    <Route path="*" element={<Shell><Catch key={pathname}><Suspense fallback={<Load q={{ error: null }}>{() => null}</Load>}><Routes><Route path="/" element={<Home />} /><Route path="/manage" element={<Manage />} />{R.map(([p, C]) => <Route key={p} path={p} element={<C />} />)}<Route path="*" element={<Page title="Page not found" lead="That link doesn't go anywhere."><Link className="link" to="/">Go to Home</Link></Page>} /></Routes></Suspense></Catch></Shell>} />
  </Routes></Suspense></MeContext>;
}

/** The header and an outline of the page, shown while the first request is on its way. */
const Frame = ({ children }: { children: React.ReactNode }) => <><div className="border-b border-line"><div className="mx-auto flex h-16 max-w-5xl items-center px-5 sm:px-8 md:h-20"><img src="/logo.webp" alt="" width={360} height={216} className="h-11 w-auto md:h-14" /></div></div><div className="mx-auto max-w-5xl px-5 pt-12 sm:px-8 sm:pt-16">{children}</div></>;

const at = (path: string, to: string) => (to === "/" ? path === "/" : path === to || path.startsWith(`${to}/`));
const UP: [RegExp, string, string][] = [[/^\/work\/./, "/work", "Deliverables"], [/^\/(issues\/.|issue\/)/, "/issues", "Issues"], [/^\/lead\/members\/./, "/lead/members", "Members"], [/^\/lead\/attendance\/./, "/lead/attendance", "Meetings"], [/^\/attendance\/makeup/, "/attendance", "Attendance"], [/^\/checkin/, "/attendance", "Attendance"], [/^\/(lead|admin)/, "/manage", "Manage"]];

function Manage() {
  const me = useMe();
  return <Page title="Manage">{manage(me).map(([title, list]) => <section key={title}><h2 className="mb-4">{title}</h2><ul>{list.map(([to, label, about]) => <li key={to} className="border-t border-line"><Link to={to} className="group block py-4 sm:grid sm:grid-cols-[14rem_1fr] sm:items-baseline"><span className="font-medium text-brand-ink group-hover:underline">{label}</span><span className="block text-sm text-muted">{about}</span></Link></li>)}</ul></section>)}</Page>;
}

function Shell({ children }: { children: React.ReactNode }) {
  const me = useMe(), u = me.user, [account, setAccount] = useState(false), [demo, setDemo] = useState(false), [menu, setMenu] = useState(false), [help, setHelp] = useState(false), { pathname } = useLocation();
  const all = places(me), runs = manage(me).length > 0, up = UP.find(([re]) => re.test(pathname)), managing = pathname === "/manage" || up?.[1] === "/manage" || pathname.startsWith("/lead/"), here = managing ? undefined : all.find((p) => p.tabs.some((t) => at(pathname, t[0])) || (p.label === "Attendance" && pathname === "/checkin")) ?? [yours(me)].find((p) => p.tabs.some((t) => at(pathname, t[0])));
  const leave = useSend(() => api("/demo", { body: { memberId: null } }), "You're back in the live portal.");
  useEffect(() => { scrollTo(0, 0); }, [pathname]);
  const top = (on: boolean) => cx("inline-flex min-h-11 items-center border-b-2 text-sm", on ? "border-brand font-medium text-ink" : "border-transparent text-muted hover:text-ink"), wrap = "mx-auto w-full max-w-5xl px-5 sm:px-8";
  return <div className="flex min-h-dvh flex-col">
    <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-white focus:px-4 focus:py-2">Skip to content</a>
    {u.demo && <div className="bg-ink text-sm text-white"><div className={cx(wrap, "flex items-center gap-4")}><p className="min-w-0 flex-1 truncate"><b>Demo</b> as {u.name}<span className="hidden sm:inline">{u.title ? `, ${u.title}` : ""}. It's {fmt(me.now, { weekday: "long", month: "long", day: "numeric" })}, and everyone here is invented.</span></p><button className="min-h-11 shrink-0 underline underline-offset-4" onClick={() => setDemo(true)}>Switch</button><button className="min-h-11 shrink-0 underline underline-offset-4" onClick={() => leave.mutate()}>Leave</button></div></div>}
    <header id="top" className="sticky top-0 z-20 border-b border-line bg-page"><div className={cx(wrap, "flex h-16 items-center gap-8 lg:h-20")}>
      <Link to="/" aria-label="Member Portal home" className="flex shrink-0 items-center gap-3.5"><img src="/logo.webp" alt="" width={360} height={216} className="h-11 w-auto lg:h-14" /><span aria-hidden className="hidden h-8 w-px bg-line xl:block" /><span className="hidden font-display text-[1.3rem] leading-none text-ink xl:block">Member Portal</span></Link>
      <nav aria-label="Main" className="hidden self-stretch lg:flex lg:gap-7">{all.map((p) => <Link key={p.label} to={p.tabs[0]![0]} onPointerEnter={() => p.data && prefetch(p.data)} aria-current={p === here ? "page" : undefined} className={cx("inline-flex items-center border-b-2 pt-0.5 text-[0.9375rem] transition-colors", p === here ? "border-brand font-medium text-ink" : "border-transparent text-muted hover:text-ink")}>{p.label}</Link>)}</nav>
      <div className="ml-auto flex items-center gap-1">{runs && <Link to="/manage" aria-current={managing ? "page" : undefined} aria-label="Manage" className={cx("mr-2 hidden h-10 items-center gap-2 rounded-lg border px-3.5 text-sm font-medium transition-colors lg:inline-flex", managing ? "border-brand-ink bg-brand-soft text-brand-ink" : "border-line-strong/50 bg-white text-ink hover:border-brand-ink hover:text-brand-ink")}><IconLayoutDashboard size={18} stroke={1.75} aria-hidden />Manage</Link>}<Bell /><button data-guide="help" className="min-h-11 rounded-lg px-3 text-[0.9375rem] font-medium lg:text-sm lg:font-normal lg:text-muted lg:hover:text-ink" aria-haspopup="dialog" onClick={() => setHelp(true)}>Help</button><button data-guide="menu" className="-mr-3 min-h-11 rounded-lg px-3 text-[0.9375rem] font-medium lg:hidden" aria-haspopup="dialog" onClick={() => setMenu(true)}>Menu</button><button className="hidden size-11 place-items-center rounded-full lg:grid" aria-label="Your account" onClick={() => setAccount(true)}><span className="grid size-9 place-items-center rounded-full bg-brand-ink text-xs font-semibold tracking-wide text-white ring-brand/35 ring-offset-2 ring-offset-page transition-shadow hover:ring-2" aria-hidden>{u.name.split(" ").map((x) => x[0]).slice(0, 2).join("")}</span></button></div></div></header>
    {me.readOnly && <p className="bg-warn-soft py-2 text-sm text-warn"><span className={cx(wrap, "block")}>{me.semester.name} is archived, so nothing here can be changed.</span></p>}
    <main id="main" className={cx(wrap, "flex-1 pb-[calc(6rem+var(--coach,0px))] pt-8 sm:pt-12")}>
      {up ? <Link to={up[1]} className="-mt-3 mb-5 inline-flex min-h-11 items-center text-sm text-muted hover:text-ink"><span aria-hidden className="mr-1.5">&larr;</span>{up[2]}</Link>
        : null}
      <PlaceContext value={!up && here && here.tabs.length > 1 ? { label: here.label, tabs: <nav aria-label={here.label} className="mt-4 flex gap-4 sm:gap-6">{here.tabs.map(([to, label]) => <Link key={to} to={to} aria-current={at(pathname, to) ? "page" : undefined} className={top(at(pathname, to))}>{label}</Link>)}</nav> } : null}>{children}</PlaceContext></main>
    <Suspense fallback={null}><Coach onHelp={() => setHelp(true)} />{help && <HelpSheet onClose={() => setHelp(false)} />}</Suspense>
    {menu && <Menu all={all} here={here?.label} runs={runs} managing={managing} onClose={() => setMenu(false)} onAccount={() => { setMenu(false); setAccount(true); }} />}
    {account && <Account onClose={() => setAccount(false)} onDemo={() => { setAccount(false); setDemo(true); }} />}{demo && <DemoPicker onClose={() => setDemo(false)} />}</div>;
}

/** The phone menu: a full page of words, so it reads like the rest of the portal and leaves the screen clear the rest of the time. It takes focus itself, or Safari draws a box around Close. */
function Menu({ all, here, runs, managing, onClose, onAccount }: { all: ReturnType<typeof places>; here?: string; runs: boolean; managing: boolean; onClose: () => void; onAccount: () => void }) {
  const me = useMe(), ref = useRef<HTMLDialogElement>(null), { aim } = useMoment();
  useEffect(() => { const d = ref.current!, wide = matchMedia("(width >= 64rem)"); if (!d.open) d.showModal(); d.focus(); wide.addEventListener("change", onClose); return () => { wide.removeEventListener("change", onClose); d.close(); }; }, []);
  const rows = [...all.map((p) => ({ label: p.label, to: p.tabs[0]![0], on: p.label === here, data: p.data, aim: !!aim && p.tabs.some((t) => t[0] === aim) })), ...(runs ? [{ label: "Manage", to: "/manage", on: managing, data: undefined, aim: false }] : [])];
  return <dialog ref={ref} tabIndex={-1} aria-label="Menu" onCancel={(e) => { e.preventDefault(); onClose(); }} className="menu m-0 h-dvh outline-none! max-h-none w-full max-w-none overflow-x-hidden overscroll-none bg-page p-0 text-ink"><div className="flex min-h-full flex-col px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
    <div className="flex h-16 shrink-0 items-center justify-between"><img src="/logo.webp" alt="" width={360} height={216} className="h-11 w-auto" /><button className="-mr-3 min-h-11 px-3 text-[0.9375rem] font-medium" onClick={onClose}>Close</button></div>
    <nav aria-label="Main" className="my-auto py-8"><ul>{rows.map((r, i) => <li key={r.label} className="menu-row" style={{ animationDelay: `${i * 28}ms` }}><Link to={r.to} data-spot={r.aim ? "" : undefined} onClick={onClose} onPointerDown={() => r.data && prefetch(r.data)} aria-current={r.on ? "page" : undefined} className={cx("flex min-h-15 items-center font-display text-[2.5rem] leading-none tracking-[-0.018em] active:text-brand-ink", r.on && "text-brand-ink")}>{r.label}</Link></li>)}</ul></nav>
    <button className="flex min-h-14 items-center justify-between gap-4 border-t border-line pt-3 text-left" onClick={onAccount}><span className="min-w-0 truncate font-medium">{me.user.name}</span><span className="shrink-0 text-sm text-muted">Account</span></button></div></dialog>;
}

function Account({ onClose, onDemo }: { onClose: () => void; onDemo: () => void }) {
  const me = useMe(), u = me.user, real = me.semesters.filter((s) => !s.isDemo), swap = useSend((id: string) => api("/me/semester", { body: { id } }));
  const row = "flex min-h-12 w-full items-center border-t border-line text-left hover:text-brand-ink";
  return <Dialog title={u.name} onClose={onClose}><p className="-mt-3 mb-5 text-sm text-muted">{u.title ?? (u.isAdmin ? "Portal admin" : u.isAdvisor ? "Advisor" : u.isNew ? "nEWB" : me.subteams.filter((s) => u.subteamIds.includes(s.id)).map((s) => s.name).join(" and ") || "Member")}, {me.semester.name}</p>
    {!u.demo && real.length > 1 && <div className="mb-5"><Field label="Semester">{(p) => <Select {...p} value={me.semester.id} onChange={(v) => swap.mutate(v)} options={real.map((s) => [s.id, `${s.name}${s.status === "active" ? "" : ` (${s.status})`}`] as const)} />}</Field></div>}
    {yours(me).tabs.map(([to, label]) => <Link key={to} className={row} to={to} onClick={onClose}>{label}{to === "/semester-form" && me.setup && !me.setup.form && <span className="ml-auto text-sm text-warn">Not finished</span>}</Link>)}
    <Link className={row} to="/walkthrough" onClick={onClose}>Walkthrough of the portal</Link>
    {u.canDemo && <button className={row} onClick={onDemo}>{u.demo ? "Switch demo person" : "Open demo mode"}</button>}
    <a className={row} href="https://ewbcornell.org">Go to ewbcornell.org</a>
    <a className={row} href="https://ewbcornell.org/privacy/">How the portal uses your information</a>
    <button className={row} onClick={async () => { await api("/auth/logout", { method: "POST" }).catch(() => {}); client.clear(); localStorage.removeItem("ewb-in"); location.href = u.demo || import.meta.env.DEV ? "/" : "https://ewbcornell.org/login/"; }}>Sign out</button></Dialog>;
}

function Bell() {
  const q = useApi<{ items: { id: string; title: string; link: string | null; at: number; readAt: number | null }[]; unread: number }>("/notifications"), [open, setOpen] = useState(false), read = useSend(() => api("/notifications/read", { body: { ids: null } })), n = q.data?.unread ?? 0;
  return <><button data-guide="bell" className="relative grid size-11 place-items-center rounded-full text-ink/80 transition-colors hover:bg-alt hover:text-ink" aria-label={`Notifications, ${n} unread`} onClick={() => setOpen(true)}><IconBell size={22} stroke={1.6} aria-hidden />{n > 0 && <span className="absolute right-0.5 top-0.5 min-w-4.5 rounded-full bg-brand-ink px-1 text-center text-[12px] leading-4.5 text-white" aria-hidden>{n}</span>}</button>
    {open && <Dialog title="Notifications" onClose={() => { setOpen(false); if (n) read.mutate(); }}>{q.data?.items.length ? <ul>{q.data.items.map((x) => <li key={x.id} className="border-t border-line py-3.5"><Link to={x.link ?? "/"} onClick={() => { setOpen(false); if (n) read.mutate(); }} className={cx("block hover:underline", !x.readAt && "font-semibold")}>{!x.readAt && <span className="sr-only">Unread: </span>}{x.title}</Link><span className="text-xs text-muted">{fmt(x.at)}</span></li>)}</ul> : <p className="text-sm text-muted">Nothing yet. Excuse decisions, feedback and deadlines will show up here.</p>}</Dialog>}</>;
}

function DemoPicker({ onClose }: { onClose: () => void }) {
  const q = useApi<{ id: string; name: string; title: string | null; subteam: string | null; roles: string; course: string; isNew: boolean; isAdmin: boolean }[]>("/demo/people"), [find, setFind] = useState("");
  const go = useSend((memberId: string) => api("/demo", { body: { memberId } }));
  const role = (p: { title: string | null; isNew: boolean; isAdmin: boolean }) => `${p.title ?? (p.isNew ? "nEWB" : "Member")}${p.isAdmin ? ", portal admin" : ""}`;
  return <Dialog title="Demo mode" onClose={onClose}><Notice>See the portal as anyone in an invented Fall 2026 semester. It's always partway through a Monday G-Body, and nothing you do touches real members.</Notice>
    <input className="input my-3" aria-label="Find a person" placeholder="Find by name, role or subteam" value={find} onChange={(e) => setFind(e.target.value)} />
    <Load q={q}>{(list) => { const rank = (p: { roles: string; isAdmin: boolean; isNew: boolean }) => (p.isAdmin ? -1 : p.roles.includes("eboard") ? 0 : p.roles.includes("subteam_lead") ? 1 : p.roles.includes("advisor") ? 2 : p.isNew ? 3 : 4);
      return <ul className="max-h-80 divide-y divide-line overflow-y-auto">{list.filter((p) => `${p.name} ${role(p)} ${p.subteam}`.toLowerCase().includes(find.toLowerCase())).sort((a, b) => rank(a) - rank(b)).map((p) => <li key={p.id}><button className="block min-h-12 w-full py-3 text-left hover:text-brand-ink" onClick={() => go.mutate(p.id, { onSuccess: onClose })}><span className="font-medium">{p.name}</span><span className="block text-sm text-muted">{role(p)}{p.subteam ? `, ${p.subteam}` : ""}</span></button></li>)}</ul>; }}</Load></Dialog>;
}
