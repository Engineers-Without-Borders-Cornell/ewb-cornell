/** Slides for a G-Body: where the live check-in code goes, and what counts as having looked at one. */

/** Fractions of the slide, so it works at any size. */
export interface Spot { at: "on" | "after"; page: number; x: number; y: number; w: number; h: number; by: "auto" | "hand"; title: string; bg: string }
export interface PageInfo { title: string; text: string; /** Roughly square pictures, as fractions of the slide. An old QR code is usually one of these. */ squares: { x: number; y: number; w: number; h: number }[] }
export type Shown = { page: number; code: boolean };

/** Everything under a normal title. */
export const UNDER_TITLE = { x: 0, y: 0.235, w: 1, h: 0.765 }, WHOLE = { x: 0, y: 0, w: 1, h: 1 };
/** On screen for this long, with the page in view, counts as looked at. */
export const SEEN_SECONDS = 3;
export const seenPages = (seconds: number[], pages: number) => Array.from({ length: pages }, (_, i) => i + 1).filter((p) => (seconds[p - 1] ?? 0) >= SEEN_SECONDS);

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
/** How much a slide looks like the attendance one. An agenda that lists attendance, or a "mid-semester check-ins" line, isn't it. */
function score({ title, text }: PageInfo) {
  if (/\battendance\b/i.test(title)) return 10;
  if (/\bcheck[ -]?in\b(?!s)/i.test(title) && !/mid|semester|assignment/i.test(title)) return 8;
  if (text.length > 220) return 0;
  return (/\battendance\b/i.test(text) ? 4 : 0) + (/\bqr\b|\bscan\b|live code|take out your phone/i.test(text) ? 3 : 0) + (/\bcheck[ -]?in\b(?!s)/i.test(text) ? 2 : 0);
}
/** Finds the attendance slide, and an old code on it to cover. With no such slide, the code gets one of its own after the opening question, as in past decks. */
export function findSpot(pages: PageInfo[]): Spot {
  let best = -1, top = 4;
  pages.forEach((p, i) => { const s = score(p); if (s > top) { best = i; top = s; } });
  if (best < 0) return { at: "after", page: Math.min(2, pages.length), ...WHOLE, by: "auto", title: "", bg: "#ffffff" };
  const p = pages[best]!, old = p.squares.filter((s) => s.h >= 0.15).sort((a, b) => b.w * b.h - a.w * a.h)[0];
  // Grow a small code so the back row can scan it, and leave room under it for the code people type.
  const box = old && !/live code/i.test(p.text) ? (() => { const h = clamp(old.h * 1.25, 0.55, 0.76), w = clamp(old.w * 1.06, 0.3, 0.5), cx = old.x + old.w / 2, cy = old.y + old.h / 2; return { x: clamp(cx - w / 2, 0, 1 - w), y: clamp(cy - h / 2, 0.02, 0.99 - h), w, h }; })() : UNDER_TITLE;
  return { at: "on", page: best + 1, ...box, by: "auto", title: p.title, bg: "#ffffff" };
}
/** After a refresh, a spot someone chose follows its slide by title, in case slides were added before it. */
export function carrySpot(old: Spot | null, pages: PageInfo[]): Spot {
  if (!old || old.by === "auto") return findSpot(pages);
  const same = old.title ? pages.flatMap((p, i) => (p.title === old.title ? [i + 1] : [])).sort((a, b) => Math.abs(a - old.page) - Math.abs(b - old.page))[0] : undefined;
  return { ...old, page: same ?? clamp(old.page, 1, pages.length) };
}
/** What's shown, in order. `code` marks the slide with the live code on it. */
export function runningOrder(pages: number, spot: Spot | null): Shown[] {
  const list: Shown[] = Array.from({ length: pages }, (_, i) => ({ page: i + 1, code: spot?.at === "on" && spot.page === i + 1 }));
  if (spot?.at === "after") list.splice(clamp(spot.page, 0, pages), 0, { page: 0, code: true });
  return list;
}
/** The id in a Google Slides link, or null. Published links (/d/e/…) can't be exported. */
export const slidesId = (url: string) => /^https:\/\/docs\.google\.com\/(?:a\/[^/]+\/)?presentation\/(?:u\/\d+\/)?d\/([\w-]{20,100})(?:[/?#]|$)/.exec(url.trim())?.[1] ?? null;
/** What a make-up form remembers about the slides at the moment it was sent. */
export interface SlidesRecord { total: number; seen: number; seconds: number; openedAt: number | null; missed: number[] }
export function slidesRecord(pages: number, view: { openedAt: number; seconds: number[] } | null): SlidesRecord {
  const seen = seenPages(view?.seconds ?? [], pages);
  return { total: pages, seen: seen.length, seconds: Math.round((view?.seconds ?? []).slice(0, pages).reduce((a, b) => a + (b ?? 0), 0)), openedAt: view?.openedAt ?? null, missed: Array.from({ length: pages }, (_, i) => i + 1).filter((p) => !seen.includes(p)) };
}
/** "3, 5 and 7 to 9" */
export function ranges(pages: number[]) {
  const runs: [number, number][] = []; for (const p of pages) { const last = runs.at(-1); if (last && last[1] === p - 1) last[1] = p; else runs.push([p, p]); }
  const say = runs.flatMap(([a, b]) => (a === b ? [`${a}`] : b === a + 1 ? [`${a}`, `${b}`] : [`${a} to ${b}`])); return say.length < 2 ? say.join("") : `${say.slice(0, -1).join(", ")} and ${say.at(-1)}`;
}
export function describeViewing(r: SlidesRecord) {
  if (r.openedAt === null) return "Never opened the slides";
  const time = r.seconds < 60 ? "under a minute" : `${Math.round(r.seconds / 60)} min`;
  return r.seen >= r.total ? `Looked at all ${r.total} slides, ${time}` : `Looked at ${r.seen} of ${r.total} slides, ${time}. Missed ${r.missed.length === 1 ? "slide" : "slides"} ${ranges(r.missed)}`;
}
