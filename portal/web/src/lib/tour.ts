import { useCallback, useSyncExternalStore } from "react";
import type { SetName } from "./cards.ts";
import { useMe } from "./ui.tsx";

const watching = new Set<() => void>(), tell = () => { for (const f of watching) f(); };
const watch = (f: () => void) => { watching.add(f); return () => { watching.delete(f); }; };

/** How far someone is through each walkthrough. Kept in this browser, separately for each person, so demo mode never changes your own. */
export interface Progress { /** The one they're taking now. */ on: SetName | null; /** The card they reached in each. */ at: Partial<Record<SetName, number>>; finished: SetName[]; /** Home has offered it, and they started it or said no. */ offered: boolean }
const NEW: Progress = { on: null, at: {}, finished: [], offered: false }, held = new Map<string, Progress>();
/** Takes only what it knows, because an earlier version kept other things under the same name. */
const tidy = (v: Partial<Progress> | null): Progress => ({ on: v?.on ?? null, at: typeof v?.at === "object" && v.at ? v.at : {}, finished: Array.isArray(v?.finished) ? v.finished : [], offered: !!v?.offered });
const read = (key: string): Progress => {
  if (!held.has(key)) { let t = NEW; try { t = tidy(JSON.parse(localStorage.getItem(key) ?? "null") as Partial<Progress> | null); } catch { /* private mode, or not ours */ } held.set(key, t); }
  return held.get(key)!;
};
export function useTour() {
  const key = `ewb-tour-${useMe().user.netid}`, tour = useSyncExternalStore(watch, () => read(key));
  const set = useCallback((v: Partial<Progress>) => { const next = { ...read(key), ...v }; held.set(key, next); try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode */ } tell(); }, [key]);
  return [tour, set] as const;
}

/** What's happening right now. Forgotten on reload. */
interface Moment { /** "Show me" from a page's help. */ peek: { text: string; find: string } | null; /** Check-in is waiting for the practice code. */ practice: "on" | "done" | null; /** The page they've been asked to open, so the phone menu can mark it. */ aim: string | null }
let moment: Moment = { peek: null, practice: null, aim: null };
export const setMoment = (v: Partial<Moment>) => { moment = { ...moment, ...v }; tell(); };
export const useMoment = () => useSyncExternalStore(watch, () => moment);

/** What the walkthrough asks people to type on the check-in page. Real codes never use the letters L and O, so it can't be mistaken for one. */
export const PRACTICE_CODE = "HELLO2";
