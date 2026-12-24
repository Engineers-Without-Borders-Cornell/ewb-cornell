/** Works out how tall text will be on a slide. Shared by both slide generators. */
/** Width of some text in units, at a size in units. */
export type Measure = (text: string, size: number, bold: boolean) => number;
interface Line { runs: { t: string; b?: boolean }[]; bullet?: boolean }
export const LEAD = 1.2, GAP = 0.32, BULLET = 0.95;
function wrap(p: Line, size: number, width: number, m: Measure): number {
  const room = width - (p.bullet ? size * BULLET : 0); let lines = 1, x = 0;
  for (const r of p.runs) for (const word of r.t.match(/\S+\s*|\s+/g) ?? []) {
    const full = m(word, size, !!r.b), bare = m(word.trimEnd(), size, !!r.b);
    if (x && x + bare > room) { lines++; x = 0; }
    if (bare > room) { lines += Math.floor(bare / room); x = bare % room; } else x += full;
  }
  return lines;
}
export const height = (ps: Line[], size: number, width: number, m: Measure) => ps.reduce((n, p, i) => n + wrap(p, size, width, m) * size * LEAD + (i ? size * GAP : 0), 0);
