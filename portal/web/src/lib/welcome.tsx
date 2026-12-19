import { useEffect, useState } from "react";

/**
 * The greeting after someone signs in: the logo, a line drawing out beneath it, then their name rising in letter by letter.
 * Login and the portal share one page load, so a plain variable carries the "just signed in" moment across. A reload, a semester switch or demo mode never sets it.
 */
let pending = false;
export const greetNext = () => { pending = true; };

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
