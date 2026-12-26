import { useEffect, useRef, useState } from "react";
import { api, type ApiError, client, useApi } from "../lib/api.ts";
import { askGoogle, Blocked, loadGoogle, onIos } from "../lib/google.ts";
import { Button, Load, Notice } from "../lib/ui.tsx";
import { greetNext } from "../lib/welcome.tsx";

const APPLY = "https://ewbcornell.org/apply/";
type Config = { clientId: string; dev: { personId: string; name: string }[] | null };

/** `held` is set when someone scanned a check-in code before signing in. */
export function Login({ held }: { held?: string }) {
  const q = useApi<Config>("/auth/config"), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false), [off, setOff] = useState<string | null>(null);
  useEffect(() => { loadGoogle().catch(() => {}); }, []); // Now, not once the button shows, so it's ready to press sooner.
  async function enter(path: string, body: object) {
    setBusy(true); setErr(null);
    try { await api(path, { body }); greetNext(); await client.resetQueries(); }
    // Anyone who isn't on the roster is sent to the chapter's applications page.
    catch (e) { const x = e as ApiError; if (x.message === "not_on_roster") { setOff(String(x.body.email ?? "")); location.replace(APPLY); } else setErr(x.message); } finally { setBusy(false); }
  }
  if (off !== null) return <Frame><NotOnRoster email={off} /></Frame>;
  return <Frame>
    <h1>Member Login</h1>
    {held && <div className="mt-6 text-left"><Notice title={`Your spot at ${held} is held`}>You aren't checked in yet. Sign in before the meeting ends to finish.</Notice></div>}
    <div className="mt-6"><Load q={q}>{(d) => d.dev
      ? <div className="space-y-2">{d.dev.map((p) => <Button key={p.personId} kind="plain" className="w-full" busy={busy} onClick={() => enter("/auth/dev", { personId: p.personId })}>Continue as {p.name}</Button>)}<p className="text-xs text-muted">Local development sign-in. The live site only offers Google.</p></div>
      : <GoogleButton clientId={d.clientId} busy={busy} onToken={(token) => enter("/auth/google", { token })} onError={setErr} />}</Load></div>
    {err && <div className="mt-5 text-left"><Notice tone="bad">{err}</Notice></div>}
  </Frame>;
}

/**
 * Our own button, so it never changes. Google's ready-made one swaps in the person's name and email, and Google refuses clicks on it when it's hidden under another.
 * This opens Google's account popup, which needs only the portal's address under "Authorized JavaScript origins" in Google Cloud.
 * Sending people to Google and back instead would also need an "Authorized redirect URI", and fails with redirect_uri_mismatch without one.
 */
function GoogleButton({ clientId, busy, onToken, onError }: { clientId: string; busy: boolean; onToken: (token: string) => void; onError: (message: string | null) => void }) {
  // Pressed any earlier, the window would open too long after the tap and Safari would block it. If the script fails, pressing tries again and says why.
  const [ready, setReady] = useState(!!window.google), missed = useRef(false);
  useEffect(() => { const on = () => setReady(true); loadGoogle().then(on, on); }, []);
  async function open() { onError(null); try { const token = await askGoogle(clientId, "openid email profile", "select_account"); if (token) onToken(token); }
    // An iPhone that blocks it once opens it on the next tap, so it only hears about it the second time.
    catch (e) { if (e instanceof Blocked && onIos() && !missed.current) missed.current = true; else onError((e as Error).message); } }
  return <Button kind="plain" className="w-full gap-3 text-base" busy={busy} disabled={!ready} onClick={open}>{!busy && <GoogleLogo />}{busy ? "Signing you in" : "Continue with Google"}</Button>;
}

const GoogleLogo = () => <svg aria-hidden viewBox="0 0 48 48" width={20} height={20}><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" /><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" /><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" /><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" /></svg>;

/** Shown for the moment before the redirect, or if it's blocked. */
function NotOnRoster({ email }: { email: string }) {
  return <><h1 className="text-[2rem] sm:text-[2.25rem]">You're not a member yet</h1>
    <p className="mt-3 text-muted">{email ? <><b className="text-ink">{email}</b> isn't</> : "You aren't"} on this semester's roster. Taking you to the applications page…</p>
    <a className="link mt-6 inline-block" href={APPLY}>Go to applications</a></>;
}

/** One centered column: logo, the whole chapter photo, then the form. The photo shrinks on short screens so the button is always in view. */
function Frame({ children }: { children: React.ReactNode }) {
  return <main className="flex min-h-dvh flex-col items-center justify-center gap-8 px-5 py-8 sm:gap-10">
    <a href="https://ewbcornell.org/login/" aria-label="Back to ewbcornell.org"><img src="/logo.webp" alt="Engineers Without Borders, Cornell Chapter" width={360} height={216} className="h-16 w-auto" /></a>
    <img src="/team.webp" alt="The EWB Cornell chapter together on the Duffield Hall stairs" width={1600} height={1067} fetchPriority="high" className="h-auto w-[min(100%,36rem,66dvh)] min-w-60 rounded-xl bg-alt" />
    <div className="w-full max-w-96 text-center sm:max-w-80">{children}</div>
  </main>;
}
