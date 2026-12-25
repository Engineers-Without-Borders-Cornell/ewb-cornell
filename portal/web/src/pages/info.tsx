import { IconCheck, IconWorldUp } from "@tabler/icons-react";
import { useState } from "react";
import { useSearchParams } from "react-router";
import { courseFor, ENROLLMENT, ENROLLMENTS, type Enrollment, type FormAnswers, type FormLinks, NO_LINKS, type Profile } from "@shared/forms.ts";
import type { Course } from "@shared/enums.ts";
import { fmt, fmtDay } from "@shared/time.ts";
import { SITE_LABELS, type SiteKey, type SiteStatus } from "@shared/website.ts";
import { api, useApi, useSend } from "../lib/api.ts";
import { Actions, Badge, Button, Card, Dialog, Empty, Field, Load, Notice, Page, Select, Table, toast, useMe } from "../lib/ui.tsx";
import { Answers } from "./account.tsx";

interface Row { id: string; name: string; netid: string; subteam: string | null; course: Course; credits: number | null; account: boolean; submittedAt: number | null; enrollment: Enrollment | ""; enrolled: "yes" | "soon" | ""; formCredits: number | null; /** What E-Board still has to put on the website. */ website: SiteStatus["kind"]; changed: SiteKey[]; at: number }
interface List { siteDown: boolean; people: Row[] }
const n = (x: number, one: string, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;
const csvLink = "inline-flex min-h-11 items-center rounded-lg border border-line-strong bg-white px-4.5 text-sm font-medium hover:border-ink";
const COURSE: Record<Course, string> = { "3400": "ENGRG 3400", "1400": "ENGRG 1400", none: "no course" };
const differs = (r: Row) => { const c = courseFor(r.enrollment); return r.enrollment !== "" && (c ? c !== r.course || (c === "3400" && r.formCredits !== r.credits) : r.course !== "none"); };
const missing = (r: Row) => !r.account || !r.submittedAt;

/** Who has filled in what, and their answers. */
export function MemberInfo() {
  const me = useMe(), q = useApi<List>("/member-info"), [params] = useSearchParams(), [find, setFind] = useState(""), [show, setShow] = useState(params.get("show") === "website" ? "website" : "all"), [allDone, setAllDone] = useState<Row[] | null>(null), [open, setOpen] = useState<Row | null>(null), [links, setLinks] = useState(false);
  const remind = useSend(() => api<{ people: number }>("/member-info/remind", { method: "POST" }), (r: { people: number }) => `Reminded ${r.people} ${r.people === 1 ? "person" : "people"}. Nobody gets more than one a day.`);
  const l = me.semester.settings.formLinks, unset = !l || !l.headshots || !l.resumes || !l.safety;
  return <Page title="Member info" lead="Account details and beginning-of-semester forms, and who still has to fill them in." actions={<><a href="/api/member-info/export" download className={csvLink}>Download CSV</a>{!me.readOnly && <Button kind="plain" onClick={() => setLinks(true)}>Form links</Button>}</>}>
    {unset && !me.readOnly && <Notice tone="warn" title="Some links on the form are missing">Members can't tell where to upload until you add the folders. <button className="font-semibold underline" onClick={() => setLinks(true)}>Add them</button></Notice>}
    <Load q={q}>{({ people: all, siteDown }) => {
      const site = all.filter((r) => r.website), fresh = site.filter((r) => r.website === "new").length, left = all.filter(missing), done = all.length - left.length, count = (e: Enrollment) => all.filter((r) => r.enrollment === e).length;
      const list = all.filter((r) => (show === "all" || (show === "missing" ? missing(r) : show === "website" ? !!r.website : show === "differs" ? differs(r) : r.enrollment === show)) && `${r.name} ${r.netid} ${r.subteam}`.toLowerCase().includes(find.toLowerCase()));
      return <>
        <section className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4"><div><p className="font-display text-[1.625rem] leading-tight">{done} of {all.length} finished</p><p className="mt-1 text-sm text-muted">{ENROLLMENTS.map((e) => `${count(e)} ${{ volunteer: "volunteering", "3400": "in 3400", "1400": "in 1400", ineligible: "ineligible for 1400" }[e]}`).join(", ")}.</p></div>
          {left.length > 0 && !me.readOnly && <Button busy={remind.isPending} onClick={() => remind.mutate()}>Remind {left.length} {left.length === 1 ? "person" : "people"}</Button>}</section>
        {siteDown && <Notice tone="warn" title="We couldn't read the website just now">Website updates below may be incomplete. Try again in a few minutes.</Notice>}
        {site.length > 0 && <section aria-label="Website updates" className="rounded-2xl bg-brand-soft p-5 sm:p-6"><h2>{n(site.length, "website update")}</h2><p className="mt-1">{[fresh && n(fresh, "new profile"), site.length - fresh && n(site.length - fresh, "changed profile")].filter(Boolean).join(" and ")} to put on ewbcornell.org. Once they're up, mark them done.</p>
          <div className="mt-4 flex flex-wrap gap-2"><a href="/api/member-info/website/export" download className={csvLink}>Download updates only</a>{show !== "website" && <Button kind="plain" onClick={() => setShow("website")}>Show them</Button>}{!me.readOnly && <Button kind="plain" onClick={() => setAllDone(site)}>Mark all done</Button>}</div></section>}
        <Card><div className="mb-5 grid gap-3 sm:grid-cols-2"><input className="input" aria-label="Find someone" placeholder="Find by name, NetID or subteam" value={find} onChange={(e) => setFind(e.target.value)} />
          <Select aria-label="Show" value={show} onChange={setShow} options={[["all", "Everyone"], ["missing", "Still to finish"], ["website", "Website updates"], ["differs", "Enrollment differs from the roster"], ...ENROLLMENTS.map((e) => [e, ENROLLMENT[e]] as const)]} /></div>
          {list.length ? <Table label="Member info" head={["Name", "Account", "Form", "Website", "Enrollment", ""]}>{list.map((r) => <tr key={r.id}><td className="cell"><p className="font-medium">{r.name}</p><p className="text-xs text-muted">{r.netid}{r.subteam ? `, ${r.subteam}` : ""}</p></td>
            <td className="cell">{r.account ? <Badge tone="good" icon={IconCheck}>Done</Badge> : <Badge>Not yet</Badge>}</td><td className="cell">{r.submittedAt ? <Badge tone="good" icon={IconCheck}>Sent</Badge> : <Badge>Not yet</Badge>}</td>
            <td className="cell">{r.website ? <><Badge tone="brand" icon={IconWorldUp}>{r.website === "new" ? "New" : "Updated"}</Badge>{r.website === "updated" && <span className="block text-xs text-muted">{r.changed.map((k) => SITE_LABELS[k]).join(", ")}</span>}</> : r.submittedAt ? <Badge>Up to date</Badge> : null}</td>
            <td className="cell">{r.enrollment ? <>{ENROLLMENT[r.enrollment]}{r.formCredits ? `, ${r.formCredits} credit${r.formCredits === 1 ? "" : "s"}` : ""}{r.enrolled === "soon" && <span className="block text-xs text-warn">Hasn't enrolled yet</span>}{differs(r) && <span className="block text-xs text-warn">Roster: {COURSE[r.course]}{r.course !== "none" && r.credits ? `, ${r.credits} credit${r.credits === 1 ? "" : "s"}` : ""}</span>}</> : null}</td>
            <td className="cell text-right">{(r.account || r.submittedAt) && <Button small kind="plain" aria-label={`Open ${r.name}`} onClick={() => setOpen(r)}>Open</Button>}</td></tr>)}</Table> : <Empty>{show === "website" && !find ? "Nothing to update. The website matches everyone's answers." : "No one matches that."}</Empty>}</Card></>; }}</Load>
    {open && <One r={open} onClose={() => setOpen(null)} />}{links && <Links onClose={() => setLinks(false)} />}{allDone && <AllDone list={allDone} onClose={() => setAllDone(null)} />}</Page>;
}

const markDone = (l: { id: string; at: number }[]) => api<{ people: number }>("/member-info/website/done", { method: "POST", body: { people: l.map(({ id, at }) => ({ id, at })) } });
const saidDone = (asked: number) => (r: { people: number }) => (r.people < asked ? `${n(r.people, "person", "people")} marked done. ${n(asked - r.people, "person", "people")} changed something just now, so check again.` : "Marked done.");
function AllDone({ list, onClose }: { list: Row[]; onClose: () => void }) {
  const go = useSend(() => markDone(list), saidDone(list.length));
  return <Dialog title="Mark all done?" onClose={onClose}><p>Do this once all {n(list.length, "profile")} on ewbcornell.org match the updates. They'll be flagged again only if they change something.</p>
    <Actions><Button kind="plain" onClick={onClose}>Cancel</Button><Button busy={go.isPending} onClick={() => go.mutate(undefined, { onSettled: onClose })}>Mark {list.length} done</Button></Actions></Dialog>;
}

function One({ r, onClose }: { r: Row; onClose: () => void }) {
  const me = useMe(), q = useApi<{ email: string; profile: Profile | null; answers: FormAnswers | null; submittedAt: number | null; website: SiteStatus; at: number }>(`/member-info/${r.id}`), course = courseFor(r.enrollment);
  const fix = useSend(() => api(`/members/${r.id}`, { method: "PATCH", body: { course, credits: course === "3400" ? r.formCredits : r.credits } }), "Roster updated.");
  const done = useSend((at: number) => markDone([{ id: r.id, at }]), saidDone(1));
  return <Dialog wide title={r.name} onClose={onClose}><Load q={q}>{(d) => <div className="space-y-8">
    {differs(r) && <Notice tone="warn" title="This doesn't match the roster">The roster says {COURSE[r.course]}{r.course !== "none" && r.credits ? ` for ${r.credits} credit${r.credits === 1 ? "" : "s"}` : ""}. The roster decides how they're graded.{course && me.user.isStaff && !me.readOnly ? <> <button className="font-semibold underline" disabled={fix.isPending} onClick={() => fix.mutate(undefined, { onSuccess: onClose })}>Update the roster to {COURSE[course]}</button></> : !me.user.isStaff ? " A portal admin can change it." : " Change it there if you need to."}</Notice>}
    {d.website.kind && <section aria-label="Website updates" className="rounded-2xl bg-brand-soft p-5"><h3>{d.website.kind === "new" ? "Not on the website yet" : "To update on the website"}</h3>
      {d.website.kind === "new" ? <p className="mt-1">Add a profile for them, using the answers below.</p> : <dl className="mt-3 space-y-3">{d.website.changes.map((x) => <div key={x.key}><dt className="text-sm text-muted">{SITE_LABELS[x.key]}</dt><dd className="min-w-0 break-words">{x.key === "photo" ? "New photo, in the headshots folder" : <><span className="whitespace-pre-wrap font-medium">{x.now || "Take it off the website"}</span>{x.was && <span className="mt-0.5 block whitespace-pre-wrap text-sm text-muted">Now: {x.was}</span>}</>}</dd></div>)}</dl>}
      {!me.readOnly && <Button className="mt-4" kind="plain" busy={done.isPending} onClick={() => done.mutate(d.at, { onSuccess: onClose })}>Mark as done</Button>}</section>}
    <section><h3 className="mb-3">Account</h3>{d.profile ? <dl className="grid gap-x-8 border-b border-line sm:grid-cols-2">{([["Email", <a className="link" href={`mailto:${d.email}`}>{d.email}</a>], ["Phone", <a className="link" href={`tel:${d.profile.phone.replace(/[^\d+]/g, "")}`}>{d.profile.phone}</a>], ["Cornell ID number", d.profile.cornellId], ["Other contact info", d.profile.otherContact], ["Major", d.profile.major], ["Graduation year", d.profile.gradYear], ["Birthday", d.profile.birthday && fmtDay(d.profile.birthday)]] as const).filter(([, x]) => x).map(([k, x]) => <div key={k} className="min-w-0 border-t border-line py-3"><dt className="text-sm text-muted">{k}</dt><dd className="break-words">{x}</dd></div>)}</dl> : <Empty>Not filled in yet.</Empty>}</section>
    {d.answers ? <><p className="text-sm text-muted">Form sent {fmt(d.submittedAt!)}.</p><Answers a={d.answers} /></> : <section><h3 className="mb-3">Semester form</h3><Empty>Not sent yet.</Empty></section>}</div>}</Load></Dialog>;
}

/** The folders and pages the form points to. They change each semester, and a new semester starts with a copy of these. */
function Links({ onClose }: { onClose: () => void }) {
  const me = useMe(), was = me.semester.settings.formLinks ?? NO_LINKS, [v, set] = useState({ ...was, past: was.pastHeadshots.map((x) => `${x.label} ${x.url}`).join("\n") });
  const save = useSend((links: FormLinks) => api("/member-info/links", { method: "PUT", body: links }), "Saved.");
  const send = () => {
    const past = v.past.split("\n").map((x) => x.trim()).filter(Boolean).map((x) => { const at = x.indexOf("https://"); return at < 0 ? null : { label: x.slice(0, at).replace(/[\s:,-]+$/, "").trim() || "last semester's folder", url: x.slice(at).trim() }; });
    if (past.some((x) => !x)) return toast("Each past folder needs a link that starts with https://", true);
    save.mutate({ pastHeadshots: past as FormLinks["pastHeadshots"], headshots: v.headshots.trim(), resumes: v.resumes.trim(), safety: v.safety.trim() }, { onSuccess: onClose });
  };
  const url = (k: "headshots" | "resumes" | "safety", label: string, hint: string) => <Field label={label} hint={hint}>{(p) => <input {...p} type="url" pattern="https://.*" title="A link that starts with https://" className="input" placeholder="https://" value={v[k]} onChange={(e) => set({ ...v, [k]: e.target.value })} />}</Field>;
  return <Dialog title="Form links" onClose={onClose}><form className="space-y-5" onSubmit={(e) => { e.preventDefault(); send(); }}>
    {url("headshots", "Headshots folder", "Where members upload this semester's photo.")}
    <Field label="Past headshot folders (optional)" hint="One per line, with the semester first, like “Spring 2026 https://…”.">{(p) => <textarea {...p} rows={2} className="input field-sizing-content min-h-16" value={v.past} onChange={(e) => set({ ...v, past: e.target.value })} />}</Field>
    {url("resumes", "Resume folder", "For the EWB Resume Book.")}{url("safety", "Safety course on Canvas", "The self-enroll link.")}
    <p className="text-sm text-muted">Check that members can open each folder. New semesters start with a copy of these links.</p>
    <Actions><Button kind="plain" onClick={onClose}>Cancel</Button><Button type="submit" busy={save.isPending}>Save</Button></Actions></form></Dialog>;
}
