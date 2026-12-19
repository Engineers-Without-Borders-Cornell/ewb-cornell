import { useEffect, useRef, useState } from "react";
import { api, ApiError, client, useApi } from "../lib/api.ts";
import { Button, Load, Notice } from "../lib/ui.tsx";

declare global { interface Window { google?: { accounts: { id: { initialize(o: object): void; renderButton(el: HTMLElement, o: object): void } } } } }

/** `held` is set when someone scanned a check-in code before signing in. */
export function Login({ held }: { held?: string }) {
  const q = useApi<{ clientId: string; nonce: string; dev: { personId: string; name: string }[] | null }>("/auth/config"), box = useRef<HTMLDivElement>(null), [err, setErr] = useState<string | null>(null), [off, setOff] = useState<string | null>(null), [busy, setBusy] = useState(false);
  async function enter(path: string, body: object) {
    setBusy(true); setErr(null);
    try { await api(path, { body }); await client.resetQueries(); }
    catch (e) { const x = e as ApiError; if (x.message === "not_on_roster") setOff(String(x.body.email ?? "")); else setErr(x.message); } finally { setBusy(false); }
  }
  const id = q.data?.clientId, nonce = q.data?.nonce;
  useEffect(() => {
    if (!id || !nonce || q.data?.dev) return;
    const start = () => { window.google!.accounts.id.initialize({ client_id: id, nonce, hd: "cornell.edu", ux_mode: "popup", callback: (r: { credential: string }) => enter("/auth/google", { credential: r.credential }) }); if (box.current) window.google!.accounts.id.renderButton(box.current, { theme: "filled_blue", size: "large", text: "signin_with", width: 280 }); };
    if (window.google) return start();
    const s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.async = true; s.onload = start; s.onerror = () => setErr("Google sign-in didn't load. Check your connection, or turn off a blocker for this page."); document.head.append(s);
  }, [id, nonce]);
  return <main className="flex min-h-dvh flex-col px-5 py-8"><div className="m-auto w-full max-w-sm space-y-7">
    <img src="/logo.png" alt="Engineers Without Borders Cornell" className="h-16 w-auto" />
    {off !== null ? <div className="space-y-4"><h1>Ask your E-Board to add you</h1><p className="text-muted">{off ? <><b className="text-ink">{off}</b> isn't</> : "You aren't"} on this semester's roster yet. Message anyone on E-Board with your NetID, then sign in again.</p><Button kind="plain" onClick={() => { setOff(null); q.refetch(); }}>Try again</Button></div>
      : <><div><h1>Member Portal</h1><p className="mt-3 text-muted">{held ? "Sign in to finish checking in." : "Sign in with your Cornell Google account."}</p></div>
        {held && <div><Notice title={`Your spot at ${held} is held`}>You aren't checked in yet. Sign in before the meeting ends to finish.</Notice></div>}
        <Load q={q}>{(d) => d.dev ? <div className="space-y-2">{d.dev.map((p) => <Button key={p.personId} className="w-full" busy={busy} onClick={() => enter("/auth/dev", { personId: p.personId })}>Continue as {p.name}</Button>)}<p className="text-xs text-muted">Local development sign-in. The live site only offers Google.</p></div> : <div ref={box} className="min-h-11" />}</Load>
        {err && <Notice tone="bad">{err}</Notice>}</>}
    <p className="border-t border-line pt-5 text-sm text-muted">Not a member yet? <a className="link" href="https://ewbcornell.org/apply/">Apply to join</a>, or go back to <a className="link" href="https://ewbcornell.org">ewbcornell.org</a>.</p>
  </div></main>;
}
