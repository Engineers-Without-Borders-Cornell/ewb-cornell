import { IconCheck, IconExternalLink } from "@tabler/icons-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { ENROLLMENT, ENROLLMENTS, type FormAnswers, formProblems, gradYears, NO_LINKS, PARTS, type Problems, type Profile, profileProblems, schoolYear } from "@shared/forms.ts";
import { fmt } from "@shared/time.ts";
import { SITE_ANSWERS, SITE_KEYS, SITE_LABELS, type SiteProfile } from "@shared/website.ts";
import { api, client, useApi, useSend } from "../lib/api.ts";
import { Badge, Button, Check, cx, Field, Load, Notice, Page, Select, toast, useMe } from "../lib/ui.tsx";

/* ---------- Small form parts ---------- */

const Say = ({ err, hint }: { err?: string; hint?: ReactNode }) => (err ? <span className="font-medium text-bad" data-problem>{err}</span> : hint);
/** A text answer. The problem replaces the hint, so the page doesn't jump. */
function Line({ label, value, onChange, err, hint, rows, className, ...p }: { label: string; value: string; onChange: (v: string) => void; err?: string; hint?: ReactNode; rows?: number } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "onChange" | "value">) {
  return <Field label={label} className={className} hint={err || hint ? <Say err={err} hint={hint} /> : undefined}>{(id) => rows
    ? <textarea {...id} rows={rows} maxLength={p.maxLength ?? 3000} aria-invalid={!!err} className={cx("input field-sizing-content", err && "!border-bad")} style={{ minHeight: `${rows * 1.5 + 1.25}rem` }} value={value} onChange={(e) => onChange(e.target.value)} />
    : <input {...p} {...id} aria-invalid={!!err} className={cx("input", err && "!border-bad")} value={value} onChange={(e) => onChange(e.target.value)} />}</Field>;
}
/** One answer from a short list, as buttons big enough for a thumb. */
function Pick<T extends string>({ label, value, options, onChange, err, hint, stacked }: { label: string; value: T | ""; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; err?: string; hint?: ReactNode; stacked?: boolean }) {
  const id = useId();
  return <fieldset aria-describedby={err || hint ? `${id}-h` : undefined}><legend className="mb-2 text-sm font-medium">{label}</legend>
    <div className={stacked ? "grid gap-2" : "flex flex-wrap gap-2"}>{options.map(([v, l]) => { const on = v === value; return <label key={v} className={cx("relative inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg border px-4 text-sm transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-brand", on ? "border-brand-ink bg-brand-soft font-medium text-brand-ink" : cx("bg-white hover:border-ink", err ? "border-bad" : "border-line-strong"))}>
      <input type="radio" name={id} className="absolute inset-0 size-full cursor-pointer opacity-0" checked={on} onChange={() => onChange(v)} />{on && <IconCheck size={16} className="shrink-0" aria-hidden />}{l}</label>; })}</div>
    {(err || hint) && <p id={`${id}-h`} className="mt-1.5 text-xs text-muted"><Say err={err} hint={hint} /></p>}</fieldset>;
}
const OTHER = "other";
/** A short list with room for an answer that isn't on it. */
function PickOther({ label, value, options, onChange, err, hint, ask }: { label: string; value: string; options: string[]; onChange: (v: string) => void; err?: string; hint?: ReactNode; ask: string }) {
  const known = options.includes(value), [other, setOther] = useState(!!value && !known), id = useId();
  return <div className="space-y-2"><Pick label={label} value={other ? OTHER : value} options={[...options.map((o) => [o, o] as const), [OTHER, "Other"] as const]} onChange={(v) => { setOther(v === OTHER); onChange(v === OTHER ? "" : v); }} err={other ? undefined : err} hint={other ? undefined : hint} />
    {other && <><label htmlFor={id} className="sr-only">{ask}</label><input id={id} autoFocus maxLength={options.length > 3 ? 40 : 120} placeholder={ask} className={cx("input", err && "!border-bad")} value={value} onChange={(e) => onChange(e.target.value)} />{(err || hint) && <p className="text-xs text-muted"><Say err={err} hint={hint} /></p>}</>}</div>;
}
const Out = ({ to, children }: { to: string; children: ReactNode }) => <a href={to} target="_blank" rel="noreferrer" className="link inline-flex min-h-11 items-center gap-1">{children}<IconExternalLink size={15} className="shrink-0" aria-hidden /></a>;
/** Takes them to the first thing that still needs an answer. */
const toProblem = (el: HTMLElement | null) => requestAnimationFrame(() => { const p = el?.querySelector("[data-problem]"), box = p?.closest("fieldset, div"); box?.scrollIntoView({ block: "center" }); box?.querySelector<HTMLElement>("input, textarea, select")?.focus({ preventScroll: true }); });

/* ---------- Account details ---------- */

interface Account { name: string; netid: string; email: string; profile: Profile; updatedAt: number | null; /** Major and graduation year came from the website. */ fromSite: boolean }

function AccountForm({ a, button, onSave }: { a: Account; button: string; onSave: (v: Profile) => Promise<void> }) {
  const me = useMe(), [v, set] = useState(a.profile), [tried, setTried] = useState(false), ref = useRef<HTMLFormElement>(null), errs: Problems<Profile> = tried ? profileProblems(v) : {}, save = useSend(() => onSave(v));
  const on = (k: keyof Profile) => (x: string) => set({ ...v, [k]: x });
  return <form ref={ref} noValidate className="max-w-2xl space-y-7" onSubmit={(e) => { e.preventDefault(); setTried(true); if (Object.keys(profileProblems(v)).length) return void toProblem(ref.current); save.mutate(); }}>
    <div><dl className="grid gap-x-8 border-b border-line sm:grid-cols-3">{([["Name", a.name], ["NetID", a.netid], ["Email", a.email]] as const).map(([k, x]) => <div key={k} className="min-w-0 border-t border-line py-3"><dt className="text-sm text-muted">{k}</dt><dd className="break-words font-medium">{x}</dd></div>)}</dl><p className="mt-2 text-xs text-muted">These come from the roster. If one is wrong, tell a portal admin.</p></div>
    <div className="grid gap-x-5 gap-y-6 sm:grid-cols-2">
      <Line label="Cornell ID number" inputMode="numeric" autoComplete="off" maxLength={7} hint="The 7 digits on your Cornell ID card." value={v.cornellId} onChange={(x) => on("cornellId")(x.replace(/\D/g, ""))} err={errs.cornellId} />
      <Line label="Phone number" type="tel" autoComplete="tel" maxLength={40} value={v.phone} onChange={on("phone")} err={errs.phone} />
      <Line label="Major" maxLength={120} value={v.major} onChange={on("major")} err={errs.major} />
      <Line label="Other contact info (optional)" maxLength={300} hint="Like another email or a messaging app." value={v.otherContact} onChange={on("otherContact")} />
    </div>
    <PickOther label="Graduation year" ask="Your graduation year" value={v.gradYear} options={gradYears(me.semester.startsOn)} onChange={on("gradYear")} err={errs.gradYear} hint={a.fromSite ? "Your major and graduation year came from the EWB website. Check they're right." : undefined} />
    <Line label="Birthday (optional)" type="date" autoComplete="bday" className="sm:max-w-xs" hint="For the EWBirthday calendar, which all members can see. Only the day shows, never the year." value={v.birthday} onChange={on("birthday")} />
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-line pt-6"><Button type="submit" className="max-sm:min-h-12 max-sm:w-full" busy={save.isPending}>{button}</Button><p className="min-w-0 flex-1 basis-52 text-sm text-muted">Only you, E-Board and portal admins can see this, except your birthday, which is for all members.</p></div></form>;
}

export function AccountPage() {
  const q = useApi<Account>("/account");
  return <Page title="Manage account" lead="Your details carry over every semester. Change them here whenever they do."><Load q={q}>{(a) => <AccountForm key={a.updatedAt ?? 0} a={a} button="Save changes" onSave={async (v) => { await api("/account", { method: "PUT", body: v }); toast("Saved."); }} />}</Load></Page>;
}

/** The first thing someone sees after signing in for the first time. It has no menu, so there's one thing to do. */
export function Setup({ onSkip }: { /** Only in demo mode, where the person is invented. */ onSkip?: () => void }) {
  const me = useMe(), go = useNavigate(), q = useApi<Account>("/account"), first = me.user.name.split(" ")[0];
  useEffect(() => { scrollTo(0, 0); }, []);
  return <><header className="border-b border-line"><div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-5 sm:px-8 lg:h-20"><img src="/logo.webp" alt="EWB Cornell" width={360} height={216} className="h-11 w-auto lg:h-14" />
    {onSkip ? <button className="-mr-3 min-h-11 px-3 text-sm text-muted hover:text-ink" onClick={onSkip}>Skip in demo mode</button> : <button className="-mr-3 min-h-11 px-3 text-sm text-muted hover:text-ink" onClick={async () => { await api("/auth/logout", { method: "POST" }).catch(() => {}); client.clear(); location.href = "/"; }}>Sign out</button>}</div></header>
    <main className="mx-auto max-w-5xl px-5 pb-24 pt-8 sm:px-8 sm:pt-12"><Page title={`Welcome, ${first}`} lead={<>Set up your account first. You only do this once, because it carries over every semester.{!me.setup?.form && " Next is a short form about this semester, and you can finish that one later."}</>}>
      <Load q={q}>{(a) => <AccountForm a={a} button={me.setup?.form ? "Save and continue" : "Save and go to the form"} onSave={async (v) => { await api("/account", { method: "PUT", body: v }); if (!me.setup?.form) go("/semester-form"); }} />}</Load></Page></main></>;
}

/* ---------- Beginning-of-semester form ---------- */

interface Form { answers: FormAnswers; submittedAt: number | null; updatedAt: number | null; carried: boolean; /** Their profile on ewbcornell.org, if they have one. */ site: SiteProfile | null }

/** What visitors see on the website today. */
function OnTheSite({ site, name }: { site: SiteProfile; name: string }) {
  const names = name.trim().split(/\s+/), initials = [names[0], names.length > 1 ? names.at(-1) : ""].map((x) => x?.[0] ?? "").join("").toUpperCase();
  return <section aria-label="Your profile on the website"><div className="mb-4 flex items-center gap-4">{site.photo ? <img src={site.photo} alt="Your headshot on the website" width={80} height={80} className="size-20 shrink-0 rounded-xl bg-line object-cover" />
    : <span aria-hidden className="grid size-20 shrink-0 place-items-center rounded-xl border border-dashed border-line-strong bg-alt font-display text-2xl text-muted">{initials}</span>}
    <div className="min-w-0"><h3>On the website now</h3><Out to="https://ewbcornell.org/members/">See the Members page</Out></div></div>
    <dl className="border-b border-line">{SITE_KEYS.filter((k) => k !== "photo" && site[k]).map((k) => <div key={k} className="border-t border-line py-3 sm:grid sm:grid-cols-[13rem_1fr] sm:gap-6"><dt className="text-sm text-muted">{SITE_LABELS[k]}</dt><dd className="min-w-0 whitespace-pre-wrap break-words">{site[k]}</dd></div>)}</dl></section>;
}

/** The three steps, then a tick once it's in the folder. */
function HeadshotSteps({ done, onDone, err }: { done: boolean; onDone: (x: boolean) => void; err?: string }) {
  const me = useMe(), links = me.semester.settings.formLinks ?? NO_LINKS, past = links.pastHeadshots;
  return <div><ol className="mb-4 list-decimal space-y-2 pl-5 text-sm marker:text-muted">
    <li>{past.length > 0 ? "Choose one in the EWB quarter zip if you have it. If not, pick the most professional one you have." : "Pick the most professional one you have, in the EWB quarter zip if you can."}{past.length > 0 && <> If we took yours in a past semester, choose your favorite from {past.map((x, i) => <span key={x.url}>{i > 0 && " or "}<Out to={x.url}>{x.label}</Out></span>)}.</>}</li>
    <li>Name the file with your full name, like {me.user.name.trim().replace(/\s+/g, "_")}.jpg. It has to be a .jpg or .png.</li>
    <li>{links.headshots ? "Upload it to the headshots folder, then come back and tick the box." : "Upload it to this semester's headshots folder. E-Board has the link."}</li></ol>
    {links.headshots && <a href={links.headshots} target="_blank" rel="noreferrer" className="mb-3 inline-flex min-h-12 items-center justify-center gap-1.5 rounded-lg bg-brand-ink px-5 text-sm font-medium text-white hover:bg-brand-deep max-sm:w-full">Open headshots folder<IconExternalLink size={16} className="shrink-0" aria-hidden /></a>}
    <Check label="I uploaded my headshot, named it with my full name, and it's a .jpg or .png" checked={done} onChange={onDone} />{err && <p className="mt-1 text-xs"><Say err={err} /></p>}</div>;
}
/** For anyone whose profile has no photo. `onSite` is false for someone new, and when the website couldn't be read, so it doesn't claim to know. */
function HeadshotPrompt({ onSite, ...p }: { onSite: boolean; done: boolean; onDone: (x: boolean) => void; err?: string }) {
  return <section aria-label="Headshot" className="rounded-2xl bg-brand-soft p-5 sm:p-6"><h3>{onSite ? "You don't have a headshot on the website yet" : "Upload a headshot for the website"}</h3>
    <p className="mb-4 mt-1">{onSite ? "Visitors only see your initials for now. Please upload one." : "It goes beside your name on the Members page."} No photo handy? Press <b className="font-medium">Finish later</b> and come back.</p><HeadshotSteps {...p} /></section>;
}

export function SemesterForm() {
  const me = useMe(), q = useApi<Form>("/semester-form"), [edit, setEdit] = useState(false);
  if (!me.user.memberId || me.user.isAdvisor) return <Page title="Beginning-of-semester form"><Notice>This form is for members on this semester's roster.</Notice></Page>;
  return <Load q={q}>{(f) => f.submittedAt && !edit
    ? <Page title="Beginning-of-semester form" lead={`${me.semester.name}. Sent ${fmt(f.submittedAt)}.`} actions={!me.readOnly && <Button kind="plain" onClick={() => setEdit(true)}>Change my answers</Button>}><Badge tone="good" icon={IconCheck}>You're all set for this semester</Badge><Answers a={f.answers} /></Page>
    : <Questions key={f.submittedAt ?? 0} f={f} onDone={() => setEdit(false)} />}</Load>;
}

function Questions({ f, onDone }: { f: Form; onDone: () => void }) {
  const me = useMe(), go = useNavigate(), ref = useRef<HTMLFormElement>(null), [v, set] = useState(f.answers), [tried, setTried] = useState<number[]>([]), [photo, setPhoto] = useState(f.answers.headshot);
  // Come back to the first part that isn't finished.
  const [at, setAt] = useState(() => { const p = formProblems(f.answers, !!f.site), i = f.updatedAt && !f.submittedAt ? PARTS.findIndex((x) => x.fields.some((k) => p[k])) : 0; return i < 0 ? PARTS.length - 1 : i; });
  const part = PARTS[at]!, last = at === PARTS.length - 1, sent = !!f.submittedAt, links = me.semester.settings.formLinks ?? NO_LINKS, year = schoolYear(me.semester.startsOn);
  const site = f.site, problems = formProblems(v, !!site && !sent), errs: Problems<FormAnswers> = tried.includes(at) ? problems : {}, on = <K extends keyof FormAnswers>(k: K) => (x: FormAnswers[K]) => set((o) => ({ ...o, [k]: x }));
  const move = (n: number) => { setAt(n); scrollTo(0, 0); };
  /** Each part saves as they leave it, so they can close the page and pick it up on another phone or computer. */
  const keep = async () => { if (sent) return; await api("/semester-form", { method: "PUT", body: { answers: v, submit: false } }); client.setQueryData<Form>(["/semester-form"], (o) => (o ? { ...o, answers: v, updatedAt: Date.now() } : o)); };
  const next = useSend(async (to: number | "later") => { await keep(); if (to === "later") go("/"); else move(to); });
  const send = useSend(() => api("/semester-form", { method: "PUT", body: { answers: v, submit: true } }), sent ? "Saved." : "Thanks! Your form is in.");
  const press = () => {
    setTried([...new Set([...tried, at])]);
    if (part.fields.some((k) => problems[k])) return void toProblem(ref.current);
    if (!last) return next.mutate(at + 1);
    const back = PARTS.findIndex((x) => x.fields.some((k) => problems[k]));
    if (back >= 0) { setTried(PARTS.map((_, i) => i)); move(back); return toast("This part still needs an answer.", true); }
    send.mutate(undefined, { onSuccess: () => { onDone(); scrollTo(0, 0); } });
  };
  const line = (k: "hometown" | "involvements" | "experience" | "interests" | "linkedin" | "goals" | "worked" | "different" | "social", label: string, hint?: ReactNode, rows?: number) => <Line label={label} hint={hint} rows={rows} maxLength={k === "hometown" ? 200 : k === "linkedin" ? 500 : k === "interests" ? 2000 : 3000} value={v[k]} onChange={on(k)} err={errs[k]} />;
  /** Saying it's all right means the website's own words go in, whatever they had typed before. */
  const check = (x: "same" | "edit") => set((o) => ({ ...o, website: x, ...(x === "same" && site ? { ...Object.fromEntries(SITE_ANSWERS.filter((k) => site[k]).map((k) => [k, site[k]])), ...(site.linkedin ? { linkedinSoon: false } : {}), keepPhoto: !!site.photo, headshot: !site.photo && o.headshot } : {}) }));
  /** Everything for someone new or editing. After "it's all right", only what the website doesn't have. */
  const asks = (k: keyof SiteProfile) => !site || sent || v.website === "edit" || (v.website === "same" && !site[k]);
  const gaps = v.website === "same" && !!site && !sent && SITE_KEYS.some((k) => k !== "major" && k !== "gradYear" && k !== "photo" && !site[k]);
  const headshot = { done: v.headshot, onDone: on("headshot"), err: errs.headshot }, askFirst = !!site && !sent && !site.photo;
  const teams = me.subteams.filter((s) => s.active !== false).map((s) => s.name), title = <h2 id="part" className="mb-6">{part.title}</h2>;

  return <Page title="Beginning-of-semester form" lead={sent ? "Change what you need, then save it on the last part." : `${me.semester.name}. It takes about ten minutes, and each part saves as you go.`} actions={<Button kind="plain" busy={next.isPending && next.variables === "later"} onClick={() => (sent ? onDone() : next.mutate("later"))}>{sent ? "Cancel" : "Finish later"}</Button>}>
    <form ref={ref} noValidate aria-labelledby="part" className="max-w-2xl" onSubmit={(e) => { e.preventDefault(); press(); }}>
      <div className="mb-8"><div className="h-1 overflow-hidden rounded-full bg-line" aria-hidden><div className="h-full origin-left bg-brand transition-transform duration-300 ease-out" style={{ transform: `scaleX(${(at + 1) / PARTS.length})` }} /></div><p className="mt-2 text-sm text-muted">Part {at + 1} of {PARTS.length}</p></div>
      {title}
      <div key={at} className="space-y-8">
        {at === 0 && <>
          <p className="text-muted">Every project team member registers for at least one Project Teams credit. That's ENGRG 1400 in your first semester, ENGRG 3400 for 1 to 3 credits after that, and ENGRG 4400 for some leads and experienced members.</p>
          <Pick stacked label="How are you taking part this semester?" value={v.enrollment} options={ENROLLMENTS.map((e) => [e, ENROLLMENT[e]] as const)} onChange={on("enrollment")} err={errs.enrollment} />
          {v.enrollment === "3400" && <><Pick label="Have you enrolled in ENGRG 3400 yet?" value={v.enrolled} options={[["yes", "Yes"], ["soon", "No, but I will ASAP"]]} onChange={on("enrolled")} err={errs.enrolled} />
            <Pick label="How many credits?" value={v.credits ? String(v.credits) as "1" | "2" | "3" : ""} options={[["1", "1"], ["2", "2"], ["3", "3"]]} onChange={(x) => on("credits")(Number(x))} err={errs.credits} /></>}</>}
        {at === 1 && <>
          <p className="text-muted">We use this to feature our members on the EWB Cornell website, so write it for anyone to read.{!site && f.carried && " We filled in what you wrote last time. Check that it's still right."}</p>
          {askFirst && <HeadshotPrompt onSite {...headshot} />}
          {site && !sent && <><OnTheSite site={site} name={me.user.name} />
            <Pick stacked label="Is all of this still right?" value={v.website} options={[["same", "Yes, I confirm it's all up to date"], ["edit", "No, I need to change something"]]} onChange={check} err={errs.website} /></>}
          {gaps && <div><h3>Not on the website yet</h3><p className="mt-1 text-muted">Fill these in to complete your profile.</p></div>}
          {(sent || v.website === "edit") && <p className="text-sm text-muted">To change your major or graduation year, use Manage account. We'll update the website to match.</p>}
          {asks("subteam") && <Field label="Subteam" hint={errs.subteam ? <Say err={errs.subteam} /> : undefined}>{(p) => <Select {...p} value={v.subteam} onChange={on("subteam")} options={[...(teams.includes(v.subteam) ? [] : [["", "Choose your subteam"] as const]), ...teams.map((s) => [s, s] as const)]} />}</Field>}
          {asks("role") && <PickOther key={v.website} label="Role" ask="Your role" value={v.role} options={["Member", "Subteam Lead"]} onChange={on("role")} err={errs.role} hint="Digital Agriculture: choose Other and say Hardware, Software or ML Team Member." />}
          {asks("hometown") && line("hometown", "Hometown")}
          {asks("involvements") && line("involvements", "Other campus involvements", "Clubs other than EWB, with any officer roles, like Club Name (President). TA roles count too.", 3)}
          {asks("experience") && line("experience", "Professional experience", "Research, internships or other work, ideally from the last 2 years. Put each company and job title on its own line.", 3)}
          {asks("interests") && line("interests", "Interests", undefined, 2)}
          {asks("linkedin") && <div className="space-y-3">{!v.linkedinSoon && line("linkedin", "LinkedIn profile", "Paste the link to your profile.")}{v.linkedinSoon && <p className="text-sm font-medium">LinkedIn profile</p>}
            <Check label="I don't have one yet, but I'll make one ASAP" checked={v.linkedinSoon} onChange={(x) => set((o) => ({ ...o, linkedinSoon: x, linkedin: x ? "" : o.linkedin }))} /></div>}
          {!site?.photo ? !askFirst && <HeadshotPrompt onSite={!!site} {...headshot} /> : asks("photo") && <section aria-label="Headshot"><Pick stacked label="Headshot" value={v.keepPhoto ? "keep" : photo ? "new" : ""} options={[["keep", "Keep the one on the website"], ["new", "I have a new one"]]} onChange={(x) => { setPhoto(x === "new"); set((o) => ({ ...o, keepPhoto: x === "keep", headshot: false })); }} err={photo ? undefined : errs.headshot && "Choose one."} />
            {photo && <div className="mt-4"><HeadshotSteps {...headshot} /></div>}</section>}</>}
        {at === 2 && <>
          <p className="text-muted">Tell us what you want from EWB. E-Board reads every answer.</p>
          {line("goals", "What do you want to get out of EWB, and what experience do you want to gain?", "Technical skills, professional skills, anything else.", 3)}
          {line("worked", "What has helped you reach these goals so far?", undefined, 3)}
          {line("different", "What would you like to be different, to help you reach them?", "Any ideas count, like more professional opportunities, corporate sponsors or social events.", 3)}
          <Pick label="Is your resume in the EWB Drive?" value={v.resume} options={[["yes", "Yes"], ["soon", "Not yet, but I'll do it now"]]} onChange={on("resume")} err={errs.resume} hint={<>It goes in the EWB Resume Book for recruiters and sponsors.{links.resumes && <> <Out to={links.resumes}>Open the resume folder</Out></>}</>} /></>}
        {at === 3 && <>
          <section aria-label="Safety modules"><h3 className="mb-2">Access to the ELL</h3><p className="text-muted">You need this to use EWB's space in the Experimental Learning Lab. {links.safety ? <><Out to={links.safety}>Enroll in the Canvas course</Out>, then finish</> : "In the Project Teams Canvas course, finish"} two modules: General Safety Info, and Experimental Learning Lab (ELL) Info & Access. The rest is optional.</p>
            <div className="mt-3"><Check label={`I finished the required ${year} safety modules on Canvas`} checked={v.safety} onChange={on("safety")} />{errs.safety && <p className="mt-1 text-xs"><Say err={errs.safety} /></p>}</div></section>
          {line("social", "Ideas for EWB socials (optional)", "We'll try to make as many of these happen as we can.", 3)}</>}
      </div>
      <div className="mt-10 flex gap-2 border-t border-line pt-6">{at > 0 && <Button kind="plain" className="max-sm:min-h-12" disabled={next.isPending} onClick={() => next.mutate(at - 1)}>Back</Button>}<Button type="submit" className="max-sm:min-h-12 max-sm:flex-1" busy={send.isPending || next.isPending}>{!last ? "Next" : sent ? "Save changes" : "Send form"}</Button></div>
    </form></Page>;
}

/** The answers, read back. E-Board sees the same thing for each member. */
export function Answers({ a }: { a: FormAnswers }) {
  const when = (v: string) => (v === "yes" ? "Yes" : "Not yet, but soon");
  const rows: Record<string, [string, ReactNode][]> = {
    "Course enrollment": [["Taking part", a.enrollment ? ENROLLMENT[a.enrollment] : ""], ...(a.enrollment === "3400" ? [["Enrolled already", when(a.enrolled)], ["Credits", a.credits]] as [string, ReactNode][] : [])],
    "EWB website": [["Website profile", a.website === "same" ? "Confirmed as still up to date" : a.website === "edit" ? "Edited" : ""], ["Subteam", a.subteam], ["Role", a.role], ["Hometown", a.hometown], ["Campus involvements", a.involvements], ["Professional experience", a.experience], ["Interests", a.interests], ["LinkedIn", /^https:/.test(a.linkedin) ? <a href={a.linkedin} target="_blank" rel="noreferrer" className="link">{a.linkedin.replace(/^https:\/\/(www\.)?/, "")}</a> : a.linkedinSoon ? "No profile yet, will make one" : a.linkedin], ["Headshot", a.headshot ? "Uploaded a new one" : a.keepPhoto ? "Keep the one on the website" : ""]],
    "Feedback": [["Goals", a.goals], ["What has helped", a.worked], ["What should be different", a.different], ["Resume in the Drive", when(a.resume)], ["Ideas for socials", a.social]],
  };
  return <div className="space-y-8">{Object.entries(rows).map(([t, l]) => <section key={t}><h3 className="mb-3">{t}</h3><dl className="border-b border-line">{l.filter(([, x]) => x !== "" && x != null).map(([k, x]) => <div key={k} className="border-t border-line py-3 sm:grid sm:grid-cols-[13rem_1fr] sm:gap-6"><dt className="text-sm text-muted">{k}</dt><dd className="min-w-0 whitespace-pre-wrap break-words">{x}</dd></div>)}</dl></section>)}</div>;
}
