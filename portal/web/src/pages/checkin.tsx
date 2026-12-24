import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import type { AttendanceStatus, MeetingKind } from "@shared/enums.ts";
import { fmt } from "@shared/time.ts";
import { api, client } from "../lib/api.ts";
import { PRACTICE_CODE, setMoment, useMoment } from "../lib/tour.ts";
import { Button, Field, LinkButton, Notice, Page, STATUS, StatusBadge, useMe } from "../lib/ui.tsx";
import { Arrived, skipGreeting } from "../lib/welcome.tsx";
import { Login } from "./login.tsx";

interface Done { name: string; meeting: string; kind: MeetingKind; team: string | null; status: AttendanceStatus; already: boolean; at: number }
const locate = () => new Promise<{ lat: number; lng: number } | null>((ok) => { if (!navigator.geolocation) return ok(null); navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), () => ok(null), { enableHighAccuracy: true, timeout: 10_000 }); });

export function CheckIn() {
  const me = useMe(), { practice } = useMoment(), [q, setQ] = useSearchParams(), token = q.get("t"), held = q.get("held");
  const [done, setDone] = useState<Done | null>(null), [err, setErr] = useState<string | null>(null), [code, setCode] = useState(""), [busy, setBusy] = useState(false), ran = useRef("");
  async function confirm(typed?: string) {
    // The walkthrough's own code stops here. Anything else is a real check-in, even in the middle of practising.
    if (practice && typed && typed.replace(/\W/g, "").toUpperCase() === PRACTICE_CODE) { setErr(null); setCode(""); (document.activeElement as HTMLElement | null)?.blur(); setMoment({ practice: "done" }); return; }
    setBusy(true); setErr(null);
    try { setDone(await api<Done>("/checkin/confirm", { body: { ...(typed ? { code: typed } : {}), ...(me.flags.geofence ? { location: await locate() } : {}) } })); setQ({}, { replace: true }); client.invalidateQueries(); }
    catch (e) { setErr((e as Error).message); setQ({}, { replace: true }); } finally { setBusy(false); }
  }
  useEffect(() => { if (me) skipGreeting(); }, [!!me]);
  // The scan is claimed first, signed in or not. That holds the spot until the meeting ends.
  useEffect(() => {
    if (!token || ran.current === token) return;
    ran.current = token; setBusy(true);
    api<{ meeting: string }>("/checkin/claim", { body: { token } }).then((r) => setQ({ held: r.meeting }, { replace: true })).catch((e: Error) => { setErr(e.message); setQ({}, { replace: true }); }).finally(() => setBusy(false));
  }, [token]);
  useEffect(() => { if (held && me && ran.current !== `c:${held}`) { ran.current = `c:${held}`; confirm(); } }, [held, !!me]);

  if (!me) return token ? <p role="status" className="p-8 text-center text-muted">Reading the code…</p> : <><Login held={held ?? undefined} />{err && <div className="fixed inset-x-4 top-4 mx-auto max-w-sm"><Notice tone="bad">{err}</Notice></div>}</>;
  if (done) {
    const ok = done.status === "late" || done.status === "present";
    return <>{ok && !done.already && <Arrived {...done} />}<Page title={!ok ? `Marked ${STATUS[done.status].label.toLowerCase()}` : done.already ? "You're already checked in" : "You're checked in"}><div role="status" className="border-t border-line pt-5"><p className="text-lg font-medium">{done.meeting}</p><p className="text-muted">{done.name}, {fmt(done.at)}</p><p className="mt-2"><StatusBadge s={done.status} /></p></div><LinkButton to="/">Go to Home</LinkButton></Page></>;
  }
  return <>{practice === "done" && <Arrived practice name={me.user.name} kind="gbody" team={null} meeting="G-Body" at={me.now} />}<Page title="Check in" lead="Point your phone's camera at the code on the screen. Or type the six characters shown beside it.">
    {err && <Notice tone="bad" title="Not checked in">{err}</Notice>}
    <form data-guide="code" className="max-w-sm space-y-5" onSubmit={(e) => { e.preventDefault(); confirm(code); }}>
      {practice && <div className="rounded-2xl bg-ink p-5 text-center text-white">{practice === "done" ? <p role="status">Practice done. Nothing was recorded.</p> : <><p className="text-sm text-white/80">Practice code</p><p className="mt-1 font-mono text-[2rem] font-semibold leading-tight tracking-[0.2em]">{PRACTICE_CODE}</p></>}</div>}
      <Field label="Code on the screen" hint="It changes every 20 seconds.">{(p) => <input {...p} className="input !min-h-16 text-center font-mono !text-2xl uppercase tracking-[0.3em]" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} />}</Field>
      <Button type="submit" className="w-full" busy={busy} disabled={code.replace(/\W/g, "").length < 6}>Check in</Button>
      {me.flags.geofence && <p className="text-xs text-muted">Your browser will ask for your location. The portal only records whether you're near the meeting, never where you are.</p>}
    </form></Page></>;
}
