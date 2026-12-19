import { IconCircleCheckFilled, IconClock } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { AttendanceStatus } from "@shared/enums.ts";
import { fmt } from "@shared/time.ts";
import { api, client } from "../lib/api.ts";
import { Button, cx, Field, Notice, Page, useMe } from "../lib/ui.tsx";
import { Login } from "./login.tsx";

interface Done { name: string; meeting: string; status: AttendanceStatus; already: boolean; at: number }
const locate = () => new Promise<{ lat: number; lng: number } | null>((ok) => { if (!navigator.geolocation) return ok(null); navigator.geolocation.getCurrentPosition((p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude }), () => ok(null), { enableHighAccuracy: true, timeout: 10_000 }); });

export function CheckIn() {
  const me = useMe(), [q, setQ] = useSearchParams(), token = q.get("t"), held = q.get("held");
  const [done, setDone] = useState<Done | null>(null), [err, setErr] = useState<string | null>(null), [code, setCode] = useState(""), [busy, setBusy] = useState(false), ran = useRef("");
  async function confirm(typed?: string) {
    setBusy(true); setErr(null);
    try { setDone(await api<Done>("/checkin/confirm", { body: { ...(typed ? { code: typed } : {}), ...(me.flags.geofence ? { location: await locate() } : {}) } })); setQ({}, { replace: true }); client.invalidateQueries(); }
    catch (e) { setErr((e as Error).message); setQ({}, { replace: true }); } finally { setBusy(false); }
  }
  // The scan is claimed first, signed in or not. That holds the spot until the meeting ends.
  useEffect(() => {
    if (!token || ran.current === token) return;
    ran.current = token; setBusy(true);
    api<{ meeting: string }>("/checkin/claim", { body: { token } }).then((r) => setQ({ held: r.meeting }, { replace: true })).catch((e: Error) => { setErr(e.message); setQ({}, { replace: true }); }).finally(() => setBusy(false));
  }, [token]);
  useEffect(() => { if (held && me && ran.current !== `c:${held}`) { ran.current = `c:${held}`; confirm(); } }, [held, !!me]);

  if (!me) return token ? <p role="status" className="p-8 text-center text-muted">Reading the code…</p> : <><Login held={held ?? undefined} />{err && <div className="fixed inset-x-4 top-4 mx-auto max-w-sm"><Notice tone="bad">{err}</Notice></div>}</>;
  if (done) {
    const late = done.status === "late", ok = late || done.status === "present";
    return <div role="status" className={cx("mx-auto max-w-md rounded-2xl p-8 text-center text-white", !ok ? "bg-muted" : late ? "bg-warn" : "bg-good")}>{late ? <IconClock size={96} className="mx-auto" aria-hidden /> : <IconCircleCheckFilled size={96} className="mx-auto" aria-hidden />}
      <p className="mt-4 font-display text-4xl leading-tight">{!ok ? `Marked ${done.status}` : done.already ? "You're already checked in" : late ? "Checked in, late" : "You're checked in"}</p><p className="mt-3 text-xl">{done.name}</p><p className="text-lg">{done.meeting}</p><p className="mt-1">{fmt(done.at)}</p>{late && <p className="mt-3 text-sm">Arriving late doesn't count as an absence.</p>}<Link to="/" className="mt-6 inline-block font-semibold underline">Go to Home</Link></div>;
  }
  return <Page title="Check in" lead="Point your phone's camera at the code on the screen. Or type the six characters shown beside it.">
    {err && <Notice tone="bad" title="Not checked in">{err}</Notice>}
    <form className="max-w-sm space-y-5" onSubmit={(e) => { e.preventDefault(); confirm(code); }}>
      <Field label="Code on the screen" hint="It changes every 20 seconds.">{(p) => <input {...p} className="input !min-h-16 text-center font-mono !text-2xl uppercase tracking-[0.3em]" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={7} value={code} onChange={(e) => setCode(e.target.value)} />}</Field>
      <Button type="submit" className="w-full" busy={busy} disabled={code.replace(/\W/g, "").length < 6}>Check in</Button>
      {me.flags.geofence && <p className="text-xs text-muted">Your browser will ask for your location. The portal only records whether you're near the meeting, never where you are.</p>}
    </form></Page>;
}
