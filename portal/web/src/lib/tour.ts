import { useCallback, useSyncExternalStore } from "react";
import type { Stop } from "./walkthrough.ts";
import { useMe } from "./ui.tsx";

/** How far someone is through the walkthrough. Kept in this browser, separately for each person, so demo mode never changes your own. */
export interface Tour { done: Stop["to"][]; /** The stop they're on, or null when they aren't taking it. */ at: Stop["to"] | null; /** Home has offered it, and they started it or said no. */ offered: boolean }
const NEW: Tour = { done: [], at: null, offered: false }, held = new Map<string, Tour>(), watching = new Set<() => void>();
const read = (key: string): Tour => {
  if (!held.has(key)) { let t = NEW; try { t = { ...NEW, ...JSON.parse(localStorage.getItem(key) ?? "{}") as Partial<Tour> }; } catch { /* private mode, or not ours */ } held.set(key, t); }
  return held.get(key)!;
};
const watch = (f: () => void) => { watching.add(f); return () => { watching.delete(f); }; };
export function useTour() {
  const key = `ewb-tour-${useMe().user.netid}`, tour = useSyncExternalStore(watch, () => read(key));
  const set = useCallback((v: Partial<Tour>) => { const next = { ...read(key), ...v }; held.set(key, next); try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* private mode */ } for (const f of watching) f(); }, [key]);
  return [tour, set] as const;
}
