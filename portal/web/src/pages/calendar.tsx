import { IconBrandApple, IconBrandGoogle, IconCopy } from "@tabler/icons-react";
import { type ReactNode, useState } from "react";
import { api, client, useApi, useSend } from "../lib/api.ts";
import { Actions, Button, Card, Dialog, Field, Load, Notice, Page, toast, useMe } from "../lib/ui.tsx";

interface Link { file: string | null }
const big = "flex min-h-14 items-center justify-center gap-2.5 rounded-lg bg-brand-ink px-5 font-medium text-white transition-[background-color,scale] duration-150 ease-out hover:bg-brand-deep active:scale-[.97]";
const Row = ({ name, children }: { name: string; children: ReactNode }) => <div className="border-t border-line py-3.5 sm:grid sm:grid-cols-[11rem_1fr] sm:gap-6"><dt className="font-medium">{name}</dt><dd className="text-muted">{children}</dd></div>;

/** One button for each app. Both add the same private link, which the app then reads by itself. */
export function CalendarPage() {
  const me = useMe(), q = useApi<Link>("/account/calendar"), [ask, setAsk] = useState(false), lead = me.user.isLead;
  return <Page title="Calendar" lead="Your EWB meetings, due dates and everyone's birthdays, in the calendar you already use. Add it once and it keeps itself up to date.">
    <Load q={q}>{({ file }) => {
      const at = `${location.host}/api/calendar/${file}`;
      return <div className="max-w-2xl space-y-10">
        {file ? <section aria-label="Add your calendar"><div className="grid gap-3 sm:grid-cols-2">
          <a className={big} href={`webcal://${at}`}><IconBrandApple size={22} aria-hidden />Add to Apple Calendar</a>
          <a className={big} href={`https://calendar.google.com/calendar/render?cid=${encodeURIComponent(`webcal://${at}`)}`} target="_blank" rel="noreferrer"><IconBrandGoogle size={22} aria-hidden />Add to Google Calendar</a></div>
          <p className="mt-4"><b className="font-medium">Using Google Calendar?</b> Press its button on a computer. Google&rsquo;s phone app can&rsquo;t add a calendar from a link, but once it&rsquo;s added, it shows up on your phone too.</p>
          <Field className="mt-6" label="Or copy your link" hint="For Outlook, or to paste into Google Calendar yourself, under Other calendars, From URL.">{(id) => <div className="flex gap-2">
            <input {...id} className="input min-w-0 flex-1 truncate" readOnly value={`https://${at}`} onFocus={(e) => e.currentTarget.select()} />
            <Button kind="plain" onClick={() => navigator.clipboard.writeText(`https://${at}`).then(() => toast("Link copied."), () => toast("Your browser wouldn't copy it. Press and hold the link to copy it.", true))}><IconCopy size={16} aria-hidden />Copy link</Button></div>}</Field></section>
          : <Notice title="There's no calendar in demo mode">Everyone here is invented. Leave demo mode to add your own.</Notice>}
        <Card title="What's on it"><dl className="border-b border-line">
          <Row name="Meetings">G-Body, and the meetings for your own teams, with the time and place.</Row>
          <Row name="Due dates">Deliverables, tasks, surveys and anything else you have to hand in{lead ? ", plus the weekly project tracker" : ""}. Each one comes off once you&rsquo;ve done it.</Row>
          <Row name="EWBirthdays">Everyone who added a birthday to their account. Only the day shows, never the year.</Row></dl></Card>
        <Card title="How soon changes show"><p>Your calendar app decides when to check for changes. Google Calendar can take up to a day. Apple Calendar is usually quicker, and you can choose how often in its settings. For something last minute, check Home here.</p></Card>
        {file && <Card title="Keep your link private"><p>Anyone with this link can see your calendar, so don&rsquo;t share it. It never shows grades, absences or excuses. If someone else has it, reset it.</p>
          <div className="mt-4"><Button kind="plain" onClick={() => setAsk(true)}>Reset link</Button></div></Card>}
      </div>; }}</Load>
    {ask && <Reset onClose={() => setAsk(false)} />}</Page>;
}

function Reset({ onClose }: { onClose: () => void }) {
  const go = useSend(async () => { client.setQueryData<Link>(["/account/calendar"], await api<Link>("/account/calendar/reset", { method: "POST" })); }, "You have a new link. Add it to your calendar app again.");
  return <Dialog title="Reset your link?" onClose={onClose}><p>Do this if someone else has your link. The old one stops working right away, so remove the old EWB calendar from your app and add the new one.</p>
    <Actions><Button kind="plain" onClick={onClose}>Cancel</Button><Button busy={go.isPending} onClick={() => go.mutate(undefined, { onSuccess: onClose })}>Reset link</Button></Actions></Dialog>;
}
