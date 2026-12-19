import { IconLoader2 } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { api, type ApiError, client, useApi } from "../lib/api.ts";
import { Button, Load, Notice } from "../lib/ui.tsx";

type Config = { clientId: string; nonce: string; dev: { personId: string; name: string }[] | null };
declare global { interface Window { google?: { accounts: { id: { initialize(o: object): void; renderButton(el: HTMLElement, o: object): void } } } } }

/** `held` is set when someone scanned a check-in code before signing in. */
export function Login({ held }: { held?: string }) {
  const q = useApi<Config>("/auth/config"), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false), [off, setOff] = useState<string | null>(null);
  async function enter(path: string, body: object) {
    setBusy(true); setErr(null);
    try { await api(path, { body }); await client.resetQueries(); }
    catch (e) { const x = e as ApiError; if (x.message === "not_on_roster") setOff(String(x.body.email ?? "")); else setErr(x.message); } finally { setBusy(false); }
  }
  if (off !== null) return <Frame><NotOnRoster email={off} /></Frame>;
  return <Frame>
    <h1>Member Login</h1>
    {held && <div className="mt-6"><Notice title={`Your spot at ${held} is held`}>You aren't checked in yet. Sign in before the meeting ends to finish.</Notice></div>}
    <div className="mt-6 sm:mt-8"><Load q={q}>{(d) => d.dev
      ? <div className="space-y-2">{d.dev.map((p) => <Button key={p.personId} className="w-full" busy={busy} onClick={() => enter("/auth/dev", { personId: p.personId })}>Continue as {p.name}</Button>)}<p className="text-xs text-muted">Local development sign-in. The live site only offers Google.</p></div>
      : <GoogleButton config={d} onToken={(credential) => enter("/auth/google", { credential })} onError={setErr} />}</Load></div>
    {busy && <p role="status" className="mt-4 flex items-center gap-2 text-sm text-muted"><IconLoader2 size={18} className="animate-spin" aria-hidden />Signing you in…</p>}
    {err && <div className="mt-5"><Notice tone="bad">{err}</Notice></div>}
  </Frame>;
}

/**
 * Google's own button, which opens a popup. It needs only the portal's address under "Authorized JavaScript origins" in Google Cloud.
 * Sending people to Google and back instead would also need an "Authorized redirect URI", and fails with redirect_uri_mismatch without one.
 */
function GoogleButton({ config, onToken, onError }: { config: Config; onToken: (credential: string) => void; onError: (message: string) => void }) {
  const box = useRef<HTMLDivElement>(null), token = useRef(onToken); token.current = onToken;
  const { clientId, nonce } = config;
  useEffect(() => {
    const start = () => {
      const g = window.google!.accounts.id, el = box.current; if (!el) return;
      g.initialize({ client_id: clientId, nonce, hd: "cornell.edu", ux_mode: "popup", callback: (r: { credential: string }) => token.current(r.credential) });
      el.replaceChildren(); g.renderButton(el, { theme: "filled_blue", size: "large", text: "continue_with", shape: "rectangular", logo_alignment: "center", width: Math.min(400, Math.floor(el.clientWidth)) });
    };
    if (window.google) return start();
    const s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.async = true; s.onload = start;
    s.onerror = () => onError("Google sign-in didn't load. Check your connection, or turn off a blocker for this page."); document.head.append(s);
  }, [clientId, nonce]);
  return <div ref={box} className="min-h-11" />;
}

function NotOnRoster({ email }: { email: string }) {
  return <><h1 className="text-[2rem] sm:text-[2.25rem]">Ask your E-Board to add you</h1>
    <p className="mt-3 text-muted">{email ? <><b className="text-ink">{email}</b> isn't</> : "You aren't"} on this semester's roster yet. Message anyone on E-Board with your NetID, then sign in again.</p>
    <Button kind="plain" className="mt-6 w-full" onClick={() => location.replace("/")}>Try again</Button></>;
}

/** The form beside the whole chapter photo, or under it on a phone. The photo is never cropped, so nobody is cut out of it. */
function Frame({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto flex min-h-dvh w-full max-w-[80rem] flex-col px-5 py-6 sm:px-10 sm:py-8">
    <header><a href="https://ewbcornell.org/login/" aria-label="Back to ewbcornell.org" className="block w-fit"><img src="/logo.webp" alt="Engineers Without Borders, Cornell Chapter" width={360} height={216} className="h-14 w-auto sm:h-16" /></a></header>
    <main className="mx-auto grid w-full max-w-[34rem] flex-1 content-start gap-8 pt-8 pb-10 sm:content-center lg:max-w-none lg:grid-cols-[21rem_minmax(0,1fr)] lg:items-center lg:gap-20 lg:pt-0 lg:pb-16">
      <div className="order-2 w-full lg:order-1">{children}</div>
      <img src="/team.webp" alt="The EWB Cornell chapter together on the Duffield Hall stairs" width={1600} height={1067} fetchPriority="high" className="order-1 h-auto w-full rounded-xl bg-alt lg:order-2" />
    </main></div>;
}
