import { IconLoader2 } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { api, ApiError, client, useApi } from "../lib/api.ts";
import { Button, Load, Notice } from "../lib/ui.tsx";

type Config = { clientId: string; nonce: string; dev: { personId: string; name: string }[] | null };
const RETURN = "ewb_return", STATE = "ewb_state";

/** Google sends people back to "/" with the ID token, or an error, after the # in the address. */
const fromGoogle = () => { const h = new URLSearchParams(location.hash.slice(1)); return h.has("id_token") || h.has("error") ? h : null; };

/** `held` is set when someone scanned a check-in code before signing in. */
export function Login({ held }: { held?: string }) {
  const [back] = useState(fromGoogle);
  return back ? <Returning params={back} /> : <SignIn held={held} />;
}

function SignIn({ held }: { held?: string }) {
  const q = useApi<Config>("/auth/config"), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false), [leaving, setLeaving] = useState(false), [off, setOff] = useState<string | null>(null);
  /** Same server check as before: Google signs an ID token carrying our nonce, and the Worker verifies it. */
  function google(d: Config) {
    setLeaving(true);
    const state = crypto.randomUUID();
    sessionStorage.setItem(STATE, state);
    sessionStorage.setItem(RETURN, location.pathname + location.search);
    const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    u.search = new URLSearchParams({ client_id: d.clientId, redirect_uri: `${location.origin}/`, response_type: "id_token", scope: "openid email profile", nonce: d.nonce, state, hd: "cornell.edu", prompt: "select_account" }).toString();
    location.assign(u.toString());
  }
  async function dev(personId: string) {
    setBusy(true); setErr(null);
    try { await api("/auth/dev", { body: { personId } }); await client.resetQueries(); }
    catch (e) { const x = e as ApiError; if (x.message === "not_on_roster") setOff(""); else setErr(x.message); } finally { setBusy(false); }
  }
  if (off !== null) return <Frame><NotOnRoster email={off} /></Frame>;
  return <Frame>
    <h1 className="text-[2.25rem] sm:text-[2.5rem]">Member Portal</h1>
    <p className="mt-2 text-muted">{held ? "Sign in to finish checking in." : "Check in to meetings, hand in work and see where you stand."}</p>
    {held && <div className="mt-5"><Notice title={`Your spot at ${held} is held`}>You aren't checked in yet. Sign in before the meeting ends to finish.</Notice></div>}
    <div className="mt-7"><Load q={q}>{(d) => d.dev
      ? <div className="space-y-2">{d.dev.map((p) => <Button key={p.personId} className="w-full" busy={busy} onClick={() => dev(p.personId)}>Continue as {p.name}</Button>)}<p className="text-xs text-muted">Local development sign-in. The live site only offers Google.</p></div>
      : <><GoogleButton busy={leaving} onClick={() => google(d)} /><p className="mt-3 text-center text-xs text-muted">Use your NetID@cornell.edu Google account.</p></>}</Load></div>
    {err && <div className="mt-4"><Notice tone="bad">{err}</Notice></div>}
  </Frame>;
}

/** Finishes the sign-in Google redirected back with, then returns to where the person started (check-in included). */
function Returning({ params }: { params: URLSearchParams }) {
  const ran = useRef(false), [err, setErr] = useState<string | null>(null), [off, setOff] = useState<string | null>(null);
  useEffect(() => {
    if (ran.current) return; ran.current = true;
    history.replaceState(null, "", location.pathname + location.search); // keep the token out of the address bar and history
    const expected = sessionStorage.getItem(STATE), to = sessionStorage.getItem(RETURN) || "/";
    sessionStorage.removeItem(STATE);
    if (params.get("error")) return setErr(params.get("error") === "access_denied" ? "Sign-in was cancelled." : "Google couldn't sign you in. Please try again.");
    if (!expected || params.get("state") !== expected) return setErr("That sign-in expired. Please try again.");
    api("/auth/google", { body: { credential: params.get("id_token") } })
      .then(() => { sessionStorage.removeItem(RETURN); location.replace(to); })
      .catch((e: ApiError) => { if (e.message === "not_on_roster") setOff(String(e.body?.email ?? "")); else setErr(e.message); });
  }, []);
  return <Frame>{off !== null ? <NotOnRoster email={off} />
    : err ? <><h1 className="text-[2.25rem] sm:text-[2.5rem]">Member Portal</h1><div className="mt-5"><Notice tone="bad">{err}</Notice></div><Button className="mt-5 w-full" onClick={() => location.replace(sessionStorage.getItem(RETURN) || "/")}>Try again</Button></>
    : <p role="status" className="flex items-center justify-center gap-3 py-6 text-muted"><IconLoader2 size={20} className="animate-spin" aria-hidden />Signing you in…</p>}</Frame>;
}

function NotOnRoster({ email }: { email: string }) {
  return <><h1 className="text-[2rem] sm:text-[2.25rem]">Ask your E-Board to add you</h1>
    <p className="mt-3 text-muted">{email ? <><b className="text-ink">{email}</b> isn't</> : "You aren't"} on this semester's roster yet. Message anyone on E-Board with your NetID, then sign in again.</p>
    <Button kind="plain" className="mt-6 w-full" onClick={() => location.replace("/")}>Try again</Button></>;
}

function Frame({ children }: { children: React.ReactNode }) {
  return <main className="flex min-h-dvh flex-col bg-alt px-5 py-10 sm:py-16"><div className="m-auto w-full max-w-[25rem]">
    <a href="https://ewbcornell.org" aria-label="Go to ewbcornell.org" className="mx-auto block w-fit"><img src="/logo.webp" alt="Engineers Without Borders, Cornell Chapter" width={360} height={216} className="h-24 w-auto sm:h-28" /></a>
    <div className="mt-8 rounded-2xl border border-line bg-white p-7 shadow-[0_1px_2px_rgb(20_37_59/0.05),0_16px_40px_-20px_rgb(20_37_59/0.22)] sm:p-9">{children}</div>
    <p className="mt-6 text-center text-sm text-muted">Not a member yet? <a className="link" href="https://ewbcornell.org/apply/">Apply to join</a><span aria-hidden className="mx-2">·</span><a className="link" href="https://ewbcornell.org/privacy/">Privacy</a></p>
  </div></main>;
}

/** Follows Google's sign-in button guidelines: white, the four-colour G, #747775 border, #1F1F1F label. */
function GoogleButton({ onClick, busy }: { onClick: () => void; busy: boolean }) {
  return <button type="button" onClick={onClick} disabled={busy} className="flex h-12 w-full items-center justify-center gap-3 rounded-[10px] border border-[#747775] bg-white px-4 text-[15px] font-medium text-[#1F1F1F] transition-[background-color,box-shadow] duration-150 hover:bg-[#F8F9FA] hover:shadow-[0_1px_2px_rgb(60_64_67/0.3),0_1px_3px_1px_rgb(60_64_67/0.15)] active:bg-[#EEF0F1] disabled:cursor-wait disabled:opacity-75">
    {busy ? <IconLoader2 size={20} className="animate-spin text-[#5f6368]" aria-hidden /> : <GoogleG />}<span>{busy ? "Opening Google…" : "Continue with Google"}</span>
  </button>;
}

function GoogleG() {
  return <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" /><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" /><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" /><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" /></svg>;
}
