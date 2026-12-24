import { useEffect, useState } from "react";
import type { MeetingKind } from "@shared/enums.ts";
import { fmt } from "@shared/time.ts";

/**
 * The greeting after someone signs in: the logo, a line drawing out beneath it, then their name rising in letter by letter.
 * Login and the portal share one page load, so a plain variable carries the "just signed in" moment across. A reload, a semester switch or demo mode never sets it.
 */
let pending = false;
export const greetNext = () => { pending = true; };
/** Checking in has its own welcome, so someone who signed in to check in sees that one only. */
export const skipGreeting = () => { pending = false; };

const HOLD = 1900, STILL = 900;

/** `greeting` replaces the first name for the few people who have one. */
export function Welcome({ name, greeting, isNew }: { name: string; greeting: string | null; isNew: boolean }) {
  const [stage, setStage] = useState<"in" | "out" | "gone">(() => (pending ? "in" : "gone"));
  useEffect(() => { pending = false; }, []);
  useEffect(() => {
    if (stage !== "in") return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches, skip = () => setStage("out");
    const t = setTimeout(skip, still ? STILL : HOLD);
    addEventListener("keydown", skip);
    return () => { clearTimeout(t); removeEventListener("keydown", skip); };
  }, [stage]);
  if (stage === "gone") return null;
  const first = greeting ?? name.trim().split(/\s+/)[0] ?? name, chars = [...first], step = Math.min(38, 420 / chars.length);
  return <div className="welcome" data-out={stage === "out" ? "" : undefined} onClick={() => setStage("out")} onTransitionEnd={(e) => { if (e.target === e.currentTarget && stage === "out") setStage("gone"); }}>
    <div className="welcome-inner flex flex-col items-center px-6 text-center">
      <img src="/logo.webp" alt="" width={360} height={216} className="welcome-logo h-20 w-auto sm:h-24" />
      <span aria-hidden className="welcome-rule mt-7 h-px w-40 bg-brand/60" />
      <p className="welcome-line mt-7 text-sm uppercase tracking-[0.18em] text-muted"><span style={{ animationDelay: "420ms" }}>{isNew ? "Welcome to the chapter" : "Welcome back"}</span></p>
      <p aria-hidden className="welcome-line mt-2 pb-2 font-display text-[3rem] leading-[1.05] tracking-[-0.02em] text-ink sm:text-[4.25rem]">{chars.map((c, i) => <span key={i} style={{ animationDelay: `${560 + i * step}ms` }}>{c}</span>)}</p>
      <p role="status" className="sr-only">{isNew ? "Welcome to the chapter" : "Welcome back"}, {first}</p>
    </div>
  </div>;
}

/** Shown once, right after a check-in goes through: blue fills the screen, a check draws itself, and the meeting's name and theirs rise in. Tap or press a key to skip. */
export function Arrived({ name, kind, team, meeting, at, practice }: { name: string; kind: MeetingKind; team: string | null; meeting: string; at: number; /** From the walkthrough, so it says nothing was recorded. */ practice?: boolean }) {
  const [stage, setStage] = useState<"in" | "out" | "gone">("in");
  useEffect(() => {
    if (stage !== "in") return;
    const skip = () => setStage("out"), t = setTimeout(skip, matchMedia("(prefers-reduced-motion: reduce)").matches ? 1500 : 2700);
    addEventListener("keydown", skip);
    return () => { clearTimeout(t); removeEventListener("keydown", skip); };
  }, [stage]);
  if (stage === "gone") return null;
  const [big, small] = kind === "gbody" ? ["G-Body", null] : kind === "lead" ? ["Lead Meeting", null] : kind === "exec" ? [team ?? meeting, "Exec team meeting"] : [team ?? meeting, "Subteam meeting"];
  return <div aria-hidden className="arrive" data-out={stage === "out" ? "" : undefined} onClick={() => setStage("out")} onTransitionEnd={(e) => { if (e.target === e.currentTarget && stage === "out") setStage("gone"); }}>
    <div className="welcome-inner flex flex-col items-center px-6 text-center">
      <svg viewBox="0 0 64 64" className="arrive-check size-18" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="32" cy="32" r="29" pathLength="1" /><path d="M20 33.5 28.5 42 45 24.5" pathLength="1" /></svg>
      <p className="welcome-line mt-8 text-lg text-white/85"><span style={{ animationDelay: "480ms" }}>Welcome to</span></p>
      <p className="mt-1 flex max-w-[16ch] flex-wrap justify-center gap-x-[0.25em] font-display text-[3.25rem] leading-[1.05] tracking-[-0.02em] sm:text-[4.75rem]">{[...`${big},`.split(" "), name.split(" ")[0]!].map((w, i) => <span key={i} className="welcome-line max-w-full pb-2"><span className="!whitespace-normal [overflow-wrap:anywhere]" style={{ animationDelay: `${580 + i * 90}ms` }}>{w}</span></span>)}</p>
      {small && <p className="welcome-line mt-1 text-lg text-white/85"><span style={{ animationDelay: "800ms" }}>{small}</span></p>}
      <p className="welcome-line mt-8 text-white/85"><span style={{ animationDelay: "1000ms" }}>{practice ? "This was practice. Nothing was recorded." : `You're checked in at ${fmt(at, { hour: "numeric", minute: "2-digit" })}`}</span></p>
    </div>
  </div>;
}
