import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { carrySpot, type PageInfo, type Spot } from "@shared/deck.ts";

const lib = () => import("pdfjs-dist").then((m) => { m.GlobalWorkerOptions.workerSrc = workerUrl; return m; });
const docs = new Map<string, Promise<PDFDocumentProxy>>();
/** Loads a PDF once and keeps it, so the next page is ready before it's needed. */
export function pdf(fileId: string) {
  let p = docs.get(fileId);
  if (!p) { p = lib().then((m) => m.getDocument({ url: `/api/files/${fileId}` }).promise); p.catch(() => docs.delete(fileId)); docs.set(fileId, p); }
  return p;
}

interface Words { str: string; transform: number[]; height: number; hasEOL: boolean }
const words = async (p: PDFPageProxy) => (await p.getTextContent()).items.filter((i): i is typeof i & Words => "str" in i);
const tidy = (s: string) => s.replace(/\s+/g, " ").trim();
export const textOf = async (p: PDFPageProxy) => tidy((await words(p)).map((w) => w.str + (w.hasEOL ? " " : "")).join(" ")).replace(/ ([.,:;!?])/g, "$1");
/** The biggest words in the top half, which is where a slide's title is. */
async function titleOf(p: PDFPageProxy) {
  const { height } = p.getViewport({ scale: 1 }), all = (await words(p)).filter((w) => w.str.trim()), size = (w: Words) => Math.hypot(w.transform[2]!, w.transform[3]!), high = all.filter((w) => w.transform[5]! > height * 0.5), from = high.length ? high : all, top = Math.max(0, ...from.map(size));
  return tidy(from.filter((w) => size(w) > top * 0.88).map((w) => w.str).join(" ")).slice(0, 120);
}
type M = [number, number, number, number, number, number];
const by = (a: M, b: M): M => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
/** Roughly square pictures on a page, from the drawing steps. An old QR code pasted onto the slide is one of these. */
async function squaresOf(p: PDFPageProxy) {
  const { OPS } = await lib(), { fnArray, argsArray } = await p.getOperatorList(), v = p.getViewport({ scale: 1 }), out: PageInfo["squares"] = [], stack: M[] = [], images = [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject];
  let m: M = v.transform as M;
  fnArray.forEach((f, i) => {
    const a = argsArray[i] as unknown[];
    if (f === OPS.save) stack.push(m); else if (f === OPS.restore) m = stack.pop() ?? m;
    else if (f === OPS.transform) m = by(m, a as unknown as M);
    else if (f === OPS.paintFormXObjectBegin) { stack.push(m); if (a[0]) m = by(m, a[0] as M); } else if (f === OPS.paintFormXObjectEnd) m = stack.pop() ?? m;
    else if (images.includes(f)) {
      // A picture fills the unit square, so its corners are wherever that lands.
      const xs = [m[4], m[4] + m[0], m[4] + m[2], m[4] + m[0] + m[2]], ys = [m[5], m[5] + m[1], m[5] + m[3], m[5] + m[1] + m[3]], x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
      if (w / h > 0.85 && w / h < 1.18) out.push({ x: x / v.width, y: y / v.height, w: w / v.width, h: h / v.height });
    }
  });
  return out;
}

/** The slide's own color around a box, so the code can cover what was there without leaving a white patch. */
export function colorAround(el: HTMLCanvasElement, s: Pick<Spot, "x" | "y" | "w" | "h">): string {
  const g = el.getContext("2d", { willReadFrequently: true }), W = el.width, H = el.height; if (!g || !W || !H) return "#ffffff";
  const ring = (d: number) => { const l = s.x - d, r = s.x + s.w + d, t = s.y - d, b = s.y + s.h + d, pts: [number, number][] = []; for (let k = 0; k <= 40; k++) { const u = l + ((r - l) * k) / 40, v = t + ((b - t) * k) / 40; pts.push([u, t], [u, b], [l, v], [r, v]); } return pts.filter(([u, v]) => u > 0.004 && u < 0.996 && v > 0.004 && v < 0.996); };
  const out = ring(0.012), px = g.getImageData(0, 0, W, H).data, seen = new Map<number, number[]>();
  for (const [u, v] of out.length > 30 ? out : ring(-0.012)) { const i = (Math.floor(v * H) * W + Math.floor(u * W)) * 4, c = [px[i]!, px[i + 1]!, px[i + 2]!] as const, k = (c[0] >> 4) * 256 + (c[1] >> 4) * 16 + (c[2] >> 4), e = seen.get(k) ?? [0, 0, 0, 0]; seen.set(k, [e[0]! + 1, e[1]! + c[0], e[2]! + c[1], e[3]! + c[2]]); }
  const best = [...seen.values()].sort((a, b) => b[0]! - a[0]!)[0]; if (!best) return "#ffffff";
  return `#${[1, 2, 3].map((k) => Math.round(best[k]! / best[0]!).toString(16).padStart(2, "0")).join("")}`;
}
/** Draws a page at a width in pixels, on a canvas nobody sees. */
async function draw(p: PDFPageProxy, width: number) { const el = document.createElement("canvas"), v = p.getViewport({ scale: width / p.getViewport({ scale: 1 }).width }); el.width = Math.round(v.width); el.height = Math.round(v.height); await p.render({ canvas: el, viewport: v }).promise; return el; }

export interface ReadDeck { titles: string[]; ratio: number; spot: Spot }
/** Goes through a PDF once: each slide's title, its shape, and where the check-in code belongs. A spot someone chose before is kept. */
export async function readDeck(bytes: ArrayBuffer, before: Spot | null): Promise<ReadDeck> {
  // pdf.js takes the bytes for itself, so it gets a copy.
  const doc = await (await lib()).getDocument({ data: bytes.slice(0) }).promise;
  try {
    if (doc.numPages > 500) throw new Error("That deck has more than 500 slides.");
    const all: PageInfo[] = [], first = (await doc.getPage(1)).getViewport({ scale: 1 });
    for (let n = 1; n <= doc.numPages; n++) { const p = await doc.getPage(n); all.push({ title: await titleOf(p), text: await textOf(p), squares: [] }); }
    let spot = carrySpot(before, all);
    if (spot.at === "on") {
      const p = await doc.getPage(spot.page); if (spot.by === "auto") { all[spot.page - 1]!.squares = await squaresOf(p); spot = carrySpot(before, all); }
      spot = { ...spot, title: all[spot.page - 1]!.title, bg: colorAround(await draw(p, 640), spot) };
    }
    return { titles: all.map((p) => p.title), ratio: Math.round((first.width / first.height) * 10_000) / 10_000, spot };
  } finally { void doc.loadingTask.destroy(); }
}
