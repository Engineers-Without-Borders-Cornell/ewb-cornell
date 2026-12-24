import qrcode from "qrcode-generator";
import { useEffect, useMemo, useRef, useState } from "react";
import { fmt } from "@shared/time.ts";
import { api, ApiError, useApi } from "./api.ts";
import { useMe, useNow } from "./ui.tsx";

/** The live check-in code, shared by the full-screen page and the G-Body slides. */
export interface Live { meeting: { id: string; title: string; startsAt: number; endsAt: number; location: string | null }; opensAt: number; state: "open" | "closed" | "early"; token?: string; code?: string; nextInMs?: number }

/** Asks for a new code the moment the old one rotates, and keeps the screen awake. */
export function useLive(id: string | null) {
  const [d, setD] = useState<Live | null>(null), [err, setErr] = useState<ApiError | null>(null), last = useRef(0);
  useEffect(() => {
    if (!id) return;
    let stop = false, timer = 0;
    const tick = async () => {
      let wait = 4000;
      try { const r = await api<Live>(`/sessions/${id}/live`); if (stop) return; setD(r); setErr(null); last.current = Date.now(); if (r.nextInMs) wait = Math.min(4000, r.nextInMs + 150); }
      catch (e) { if (stop) return; setErr(e as ApiError); wait = 3000; }
      timer = window.setTimeout(tick, wait);
    };
    tick(); return () => { stop = true; clearTimeout(timer); };
  }, [id]);
  const svg = useMemo(() => { if (!d?.token) return null; const q = qrcode(0, "M"); q.addData(`${location.origin}/checkin?t=${d.token}`); q.make(); return q.createSvgTag({ scalable: true, margin: 2 }); }, [d?.token]);
  return { d, err, svg, stale: !!err && Date.now() - last.current > 25_000 };
}
export function useAwake() {
  useEffect(() => {
    let lock: WakeLockSentinel | undefined, off = false; const keep = () => { if (document.visibilityState === "visible") navigator.wakeLock?.request("screen").then((l) => { if (off) void l.release(); else lock = l; }).catch(() => {}); };
    keep(); document.addEventListener("visibilitychange", keep); return () => { off = true; lock?.release(); document.removeEventListener("visibilitychange", keep); };
  }, []);
}

interface Started { meeting: Live["meeting"] & { cancelled: boolean }; session: { id: string } | null; canRun: boolean }
/**
 * The code for a meeting, opening check-in if nobody has. Only while `on`, and only once it's time: an open check-in marks everyone
 * who didn't scan absent when the meeting ends, so looking through slides the day before must never start one.
 */
export function useMeetingCode(meetingId: string, on: boolean) {
  const me = useMe(), now = useNow(), q = useApi<Started>(`/meetings/${meetingId}/roster`), [mine, setMine] = useState<string | null>(null), [fail, setFail] = useState<ApiError | null>(null), busy = useRef(false);
  const m = q.data?.meeting, opensAt = m ? m.startsAt - me.semester.settings.attendance.opensBeforeMin * 60_000 : 0, sid = mine ?? q.data?.session?.id ?? null, time = !!m && !m.cancelled && now >= opensAt && now < m.endsAt;
  // Look at the clock again every few seconds, so a screen opened early turns into the code by itself.
  const [, look] = useState(0); useEffect(() => { if (!on || sid) return; const t = setInterval(() => look((x) => x + 1), 3000); return () => clearInterval(t); }, [on, sid]);
  useEffect(() => {
    if (!on || !time || sid || busy.current || !q.data?.canRun || me.readOnly) return;
    busy.current = true; api<{ sessionId: string }>(`/meetings/${meetingId}/session`, { method: "POST" }).then((r) => { setMine(r.sessionId); setFail(null); }, (e) => setFail(e as ApiError)).finally(() => { busy.current = false; });
  }, [on, time, sid, now, q.data]);
  const live = useLive(on ? sid : null), state = live.d?.state ?? (!m || time ? null : now < opensAt && !m.cancelled ? "early" : "closed");
  return { ...live, err: live.err ?? fail ?? (q.data ? null : q.error as ApiError | null), meeting: m ?? null, sid, state, opensAt, canRun: q.data?.canRun ?? true };
}
/** What to say where the code would be. */
export const codeNote = (state: Live["state"] | null, opensAt: number) => state === "early" ? `Check-in opens ${fmt(opensAt, { hour: "numeric", minute: "2-digit" })}` : state === "closed" ? "Check-in is closed" : "Getting the code…";
