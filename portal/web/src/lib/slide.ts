import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

/**
 * Builds one PowerPoint slide in the browser. `compose` decides where everything goes, and both the on-screen preview and the .pptx
 * draw the same list of shapes, so what a lead sees is what they download. Positions are in units of 1/1080 of the slide's width.
 */
export const WIDTH = 1080;
const A = "http://schemas.openxmlformats.org/drawingml/2006/main", P = "http://schemas.openxmlformats.org/presentationml/2006/main", REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", PKG = "http://schemas.openxmlformats.org/package/2006/relationships";

/** `scheme` ties a color to the template's own theme, so it changes when the theme does. */
export interface Ink { hex: string; scheme?: string; alpha?: number }
export interface Run { t: string; b?: boolean; c?: Ink }
export interface Para { runs: Run[]; bullet?: boolean }
export interface Shape { name: string; x: number; y: number; w: number; h: number; fill?: Ink; stroke?: Ink; dash?: boolean; paras?: Para[]; size?: number; color?: Ink; align?: "ctr"; middle?: boolean; pad?: [number, number] }

export interface Layout { path: string; name: string; title: { type: string; idx: string | null } | null; box: { x: number; y: number; w: number; h: number } | null; titleSize: number; number: string | null }
export interface Template { files: Record<string, Uint8Array>; w: number; h: number; layouts: Layout[]; colors: { accent: string; text: string; page: string }; fonts: { head: string; body: string }; tokens: string[]; tokenSlides: string[]; builtIn: boolean }
export interface Look { layout: "cards" | "headline" | "list"; accent: string | null; font: string | null; footer: boolean; details: boolean; layoutPath?: string }
export interface Content { title: string; lead: string; blocks: { label: string; text: string }[]; details: [string, string][]; footer: { name: string; on: boolean }[] }

/* ---------- Reading a template ---------- */

const parse = (s: string) => { const d = new DOMParser().parseFromString(s, "application/xml"); if (d.getElementsByTagName("parsererror").length) throw new Error("This file is damaged. Open it in PowerPoint, save a new copy, and try that one."); return d; };
const xml = (f: Record<string, Uint8Array>, p: string) => parse(strFromU8(f[p]!));
const els = (n: Document | Element, ns: string, tag: string) => [...n.getElementsByTagNameNS(ns, tag)];
const dir = (p: string) => p.slice(0, p.lastIndexOf("/") + 1);
const relsOf = (p: string) => `${dir(p)}_rels/${p.slice(dir(p).length)}.rels`;
const resolve = (from: string, target: string) => { if (target.startsWith("/")) return target.slice(1); const out: string[] = dir(from).split("/").filter(Boolean); for (const s of target.split("/")) if (s === "..") out.pop(); else if (s !== "." && s) out.push(s); return out.join("/"); };
const links = (f: Record<string, Uint8Array>, p: string) => f[relsOf(p)] ? els(xml(f, relsOf(p)), PKG, "Relationship").filter((r) => r.getAttribute("TargetMode") !== "External").map((r) => ({ id: r.getAttribute("Id")!, type: r.getAttribute("Type")!.split("/").pop()!, path: resolve(p, r.getAttribute("Target")!) })) : [];

const TOKEN = /\{\{\s*([a-z_]+)\s*\}\}/gi;
const paraText = (p: Element) => els(p, A, "t").map((t) => t.textContent ?? "").join("");

export function readTemplate(bytes: Uint8Array, builtIn = false): Template {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes); } catch { throw new Error("That isn't a PowerPoint file. Choose a .pptx or .potx."); }
  const main = files["_rels/.rels"] ? links(files, "").find((r) => r.type === "officeDocument")?.path : null;
  if (main !== "ppt/presentation.xml" || !files[main]) throw new Error("That isn't a PowerPoint file. Choose a .pptx or .potx.");
  const pres = xml(files, main), rel = links(files, main), size = els(pres, P, "sldSz")[0], w = Number(size?.getAttribute("cx") ?? 12192000), h = Number(size?.getAttribute("cy") ?? 6858000), unit = w / WIDTH;
  const master = rel.find((r) => r.type === "slideMaster")?.path; if (!master) throw new Error("That file has no slide master, so it can't be used as a template.");
  const mx = xml(files, master), theme = xml(files, links(files, master).find((r) => r.type === "theme")!.path);
  const map = els(mx, P, "clrMap")[0], color = (slot: string, or: string) => { const el = els(theme, A, map?.getAttribute(slot) ?? slot)[0]?.firstElementChild; return `#${(el?.getAttribute("lastClr") ?? (el?.localName === "srgbClr" ? el.getAttribute("val") : null) ?? or).toUpperCase()}`; };
  const face = (tag: string) => els(theme, A, tag)[0]?.getElementsByTagNameNS(A, "latin")[0]?.getAttribute("typeface") || "Calibri";
  const boxOf = (sp: Element | undefined) => { const off = sp && els(sp, A, "off")[0], ext = sp && els(sp, A, "ext").find((e) => e.hasAttribute("cx")); return off && ext ? { x: Number(off.getAttribute("x")) / unit, y: Number(off.getAttribute("y")) / unit, w: Number(ext.getAttribute("cx")) / unit, h: Number(ext.getAttribute("cy")) / unit } : null; };
  const holder = (d: Document, types: string[]) => els(d, P, "sp").find((s) => types.includes(els(s, P, "ph")[0]?.getAttribute("type") ?? ""));
  const masterTitle = boxOf(holder(mx, ["title"]));
  const layouts = links(files, master).filter((r) => r.type === "slideLayout").map(({ path }): Layout => {
    const d = xml(files, path), sp = holder(d, ["title", "ctrTitle"]), ph = sp && els(sp, P, "ph")[0], n = holder(d, ["sldNum"]);
    return { path, name: els(d, P, "cSld")[0]?.getAttribute("name") || "Untitled layout", title: ph ? { type: ph.getAttribute("type")!, idx: ph.getAttribute("idx") } : null, box: sp ? boxOf(sp) ?? masterTitle : null,
      titleSize: Number((sp && els(sp, A, "defRPr")[0]?.getAttribute("sz")) || 0) / 100, number: n ? els(n, P, "ph")[0]!.getAttribute("idx") ?? "" : null };
  });
  const slides = els(pres, P, "sldId").map((s) => rel.find((r) => r.id === s.getAttributeNS(REL, "id"))?.path).filter((p): p is string => !!p && !!files[p]);
  const found = new Map(slides.map((p) => [p, els(xml(files, p), A, "p").flatMap((x) => [...paraText(x).matchAll(TOKEN)].map((m) => m[1]!.toLowerCase()))]));
  const rank = (l: Layout) => (/title only/i.test(l.name) ? 0 : /blank/i.test(l.name) ? 2 : l.title?.type === "title" ? 1 : 3);
  return { files, w, h, layouts: layouts.sort((a, b) => rank(a) - rank(b)), colors: { accent: color("accent1", "3971BB"), text: color("tx1", "2B2B2D"), page: color("bg1", "FFFFFF") }, fonts: { head: face("majorFont"), body: face("minorFont") }, tokens: [...new Set([...found.values()].flat())], tokenSlides: slides.filter((p) => found.get(p)!.length), builtIn };
}

/* ---------- Deciding where things go ---------- */

/** Width of some text in units, at a size in units. */
export type Measure = (text: string, size: number, bold: boolean) => number;
export const measurer = (font: string): Measure => {
  const g = document.createElement("canvas").getContext("2d")!;
  // The slide may open on a computer without this font, and the stand-in is usually wider, so leave some room.
  return (text, size, bold) => { g.font = `${bold ? 700 : 400} 100px "${font}", ${/garamond|georgia|times/i.test(font) ? "Georgia, serif" : "Arial, sans-serif"}`; return (g.measureText(text).width * size * 1.07) / 100; };
};
const LEAD = 1.2, GAP = 0.32, BULLET = 0.95;
function wrap(p: Para, size: number, width: number, m: Measure): number {
  const room = width - (p.bullet ? size * BULLET : 0); let lines = 1, x = 0;
  for (const r of p.runs) for (const word of r.t.match(/\S+\s*|\s+/g) ?? []) {
    const full = m(word, size, !!r.b), bare = m(word.trimEnd(), size, !!r.b);
    if (x && x + bare > room) { lines++; x = 0; }
    if (bare > room) { lines += Math.floor(bare / room); x = bare % room; } else x += full;
  }
  return lines;
}
const height = (ps: Para[], size: number, width: number, m: Measure) => ps.reduce((n, p, i) => n + wrap(p, size, width, m) * size * LEAD + (i ? size * GAP : 0), 0);
/** Each line the lead typed becomes a bullet. A single line stays a sentence. */
export function toParas(text: string): Para[] {
  const lines = text.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•–]|\d+[.)])\s+/, "").trim()).filter(Boolean);
  return lines.map((t) => ({ runs: [{ t }], bullet: lines.length > 1 }));
}
/** Shortens text to a height, at a word. Returns null when it already fits. */
function shorten(ps: Para[], size: number, width: number, max: number, m: Measure): Para[] | null {
  if (height(ps, size, width, m) <= max) return null;
  const out: Para[] = [];
  for (const p of ps) {
    if (height([...out, p], size, width, m) <= max) { out.push(p); continue; }
    const words = p.runs.map((r) => r.t).join("").split(" ");
    while (words.length > 1 && height([...out, { ...p, runs: [{ t: `${words.join(" ")}…` }] }], size, width, m) > max) words.pop();
    if (height([...out, { ...p, runs: [{ t: `${words.join(" ")}…` }] }], size, width, m) <= max) out.push({ ...p, runs: [{ t: `${words.join(" ")}…` }] });
    break;
  }
  return out;
}
/** The tallest any row may be so they all fit. Short rows keep their full height, and only the long ones give way. */
function fairCap(need: number[], room: number) { let left = room, n = need.length; for (const h of need.toSorted((a, b) => a - b)) { if (h * n >= left) return left / n; left -= h; n--; } return room; }
const mix = (hex: string, toward: string, share: number) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * (1 - share) + parseInt(toward.slice(i, i + 2), 16) * share).toString(16).padStart(2, "0")).join("").toUpperCase()}`;

export const fontOf = (t: Template, l: Look) => l.font ?? t.fonts.body;
export const layoutOf = (t: Template, l: Look) => t.layouts.find((x) => x.path === l.layoutPath) ?? t.layouts[0]!;
const EWB = "#3971BB";

export interface Slide { title: { text: string; box: { x: number; y: number; w: number; h: number }; size: number; ink: Ink }; shapes: Shape[]; cut: string[]; size: number; height: number }
export function compose(c: Content, look: Look, t: Template, m: Measure): Slide {
  const H = (t.h / t.w) * WIDTH, lay = layoutOf(t, look), L = 81, W = WIDTH - 2 * L, hex = look.accent ?? (t.builtIn ? EWB : t.colors.accent), own = !look.accent && !t.builtIn;
  const accent: Ink = { hex, ...(own ? { scheme: "accent1" } : {}) }, head: Ink = own ? accent : { hex: hex === EWB ? "#6E97D3" : mix(hex, "#FFFFFF", 0.12) }, white: Ink = { hex: "#FFFFFF" };
  const ink: Ink = { hex: t.colors.text, ...(t.builtIn ? {} : { scheme: "tx1" }) }, soft: Ink = t.builtIn ? { hex: "#EFEFEF" } : { ...accent, alpha: 0.12 };
  // Below a title at the top of the slide. A layout that puts its title anywhere else gets one at the top instead.
  const top = lay.box && lay.box.y < H * 0.3 ? lay.box : { x: L, y: 27, w: 756, h: 54 }, start = Math.max(top.y + Math.min(top.h, 110) + 24, 100), shapes: Shape[] = [], cut: string[] = [];
  let y = start, end = H - (look.footer ? 64 : 50);

  if (look.footer && c.footer.length) {
    const n = c.footer.length, gap = 3, w = Math.min(148, (WIDTH - 260 - gap * (n - 1)) / n), x0 = (WIDTH - n * w - gap * (n - 1)) / 2;
    c.footer.forEach((f, i) => shapes.push({ name: `Section ${i + 1}`, x: x0 + i * (w + gap), y: H - 45, w, h: 26.3, fill: f.on ? accent : soft, paras: [{ runs: [{ t: f.name, b: f.on }] }], size: 13, color: f.on ? white : ink, align: "ctr", middle: true, pad: [2, 0] }));
  }
  const details = look.details ? c.details.filter(([, v]) => v) : [];
  if (details.length) {
    const size = 15, make = (d: [string, string][]): Para[] => [{ runs: d.flatMap(([k, v], i) => [{ t: `${i ? "      " : ""}${k}: `, b: true, c: accent }, { t: v }]) }], ps = make(details), h = Math.min(height(ps, size, W - 36, m), size * LEAD * 3) + 20;
    const short = height(ps, size, W - 36, m) > size * LEAD * 3 ? make(details.map(([k, v]) => [k, v.length > 90 ? `${v.slice(0, 88).replace(/\s+\S*$/, "")}…` : v])) : ps;
    if (short !== ps) cut.push("Project details");
    end -= h; shapes.push({ name: "Project details", x: L, y: end, w: W, h, stroke: accent, dash: true, paras: short, size, color: ink, middle: true, pad: [18, 6] }); end -= 14;
  }
  if (c.lead.trim()) {
    const side = look.layout === "headline" ? 206 : 0, size = side ? 19 : 17.5, x = L + side + (side ? 6 : 0), w = W - (x - L), raw: Para[] = [{ runs: [{ t: c.lead.trim().replace(/\s+/g, " "), b: !!side }] }], max = (end - y) * (c.blocks.length ? 0.34 : 1) - 24;
    const fit = shorten(raw, size, w - 40, max, m), ps = fit ?? raw; if (fit) cut.push("Summary");
    const h = Math.max(height(ps, size, w - 40, m) + 24, side ? 78 : 44);
    if (side) shapes.push({ name: "Summary label", x: L, y, w: side, h, fill: head, paras: [{ runs: [{ t: "This week", b: true }] }], size: 21, color: white, middle: true, pad: [18, 8] });
    shapes.push({ name: "Summary", x, y, w, h, ...(side ? { fill: soft } : { stroke: accent, dash: true }), paras: ps, size, color: ink, middle: true, pad: [20, 8] });
    y += h + 16;
  }
  const blocks = c.blocks.filter((b) => b.text.trim()).map((b) => ({ ...b, paras: toParas(b.text) })), n = blocks.length; let size = 25; const MIN = 12.5;
  if (n && look.layout === "list") {
    const label = 206, tw = W - label - 20, need = (s: number) => blocks.reduce((k, b) => k + height(b.paras, s, tw, m) + 22, 0);
    while (size > MIN && need(size) > end - y) size -= 0.5;
    const each = blocks.map((b) => height(b.paras, size, tw, m) + 22), total = each.reduce((a, b) => a + b, 0), over = total > end - y, cap = over ? fairCap(each, end - y) : 0, spare = over ? 0 : Math.min(26, (end - y - total) / n);
    blocks.forEach((b, i) => {
      const h = over ? Math.min(each[i]!, cap) : each[i]! + spare, fit = over ? shorten(b.paras, size, tw, h - 20, m) : null; if (fit) cut.push(b.label);
      shapes.push({ name: `${b.label} line`, x: L, y, w: W, h: 1.2, fill: accent }, { name: `${b.label} label`, x: L, y: y + 4, w: label, h: h - 6, paras: [{ runs: [{ t: b.label, b: true }] }], size: Math.min(size + 1, 19), color: accent, pad: [0, 6] }, { name: b.label, x: L + label + 20, y: y + 4, w: tw, h: h - 6, paras: fit ?? b.paras, size, color: ink, pad: [0, 6] });
      y += h;
    });
  } else if (n) {
    const cols = n === 4 ? 2 : Math.min(n, 3), rows = Math.ceil(n / cols), gap = 18, w = (W - gap * (cols - 1)) / cols, h = (end - y - gap * (rows - 1)) / rows, bar = rows > 1 ? 30 : 36, pad = rows > 1 ? 10 : 14;
    // The last row stretches when it has fewer cards, so there is never a hole.
    const place = blocks.map((_, i) => { const r = Math.floor(i / cols), k = r === rows - 1 ? n - r * cols : cols, cw = (W - gap * (k - 1)) / k; return { x: L + (i % cols) * (cw + gap), y: y + r * (h + gap), w: k === cols ? w : cw }; });
    const room = h - bar - pad * 2; while (size > MIN && blocks.some((b, i) => height(b.paras, size, place[i]!.w - 36, m) > room)) size -= 0.5;
    blocks.forEach((b, i) => {
      const p = place[i]!, fit = shorten(b.paras, size, p.w - 36, room, m); if (fit) cut.push(b.label);
      shapes.push({ name: `${b.label} card`, ...p, h, ...(t.builtIn ? { fill: white } : {}), stroke: head }, { name: `${b.label} header`, ...p, h: bar, fill: head, paras: [{ runs: [{ t: b.label, b: true }] }], size: rows > 1 ? 17 : 19, color: white, middle: true, pad: [16, 2] }, { name: b.label, x: p.x, y: p.y + bar, w: p.w, h: h - bar, paras: fit ?? b.paras, size, color: ink, pad: [18, pad] });
    });
  }
  let ts = lay.titleSize ? (lay.titleSize * 12700 * WIDTH) / t.w : 36; const heavy = t.builtIn; while (ts > 22 && m(c.title, ts, heavy) > top.w - 8) ts -= 1;
  return { title: { text: c.title, box: top, size: ts, ink: t.builtIn || look.accent ? accent : ink }, shapes, cut, size, height: H };
}

/* ---------- Writing the file ---------- */

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
const fill = (i: Ink) => { const a = i.alpha ? `<a:alpha val="${Math.round(i.alpha * 100000)}"/>` : ""; return `<a:solidFill>${i.scheme ? `<a:schemeClr val="${i.scheme}">${a}</a:schemeClr>` : `<a:srgbClr val="${i.hex.slice(1)}">${a}</a:srgbClr>`}</a:solidFill>`; };
function write(files: Record<string, Uint8Array>): Blob {
  // Follow every link from the top, and leave out whatever nothing uses any more: old slides, their notes and media, and stale file details.
  const keep = new Set(["[Content_Types].xml"]), rels = xml(files, "_rels/.rels");
  for (const r of els(rels, PKG, "Relationship")) if (/(thumbnail|extended-properties)$/.test(r.getAttribute("Type")!)) r.remove();
  files["_rels/.rels"] = text(rels);
  const visit = (p: string) => { if (files[relsOf(p)]) keep.add(relsOf(p)); for (const l of links(files, p)) if (!keep.has(l.path) && files[l.path]) { keep.add(l.path); visit(l.path); } };
  visit("");
  const types = xml(files, "[Content_Types].xml");
  for (const o of [...types.documentElement.children]) if (o.localName === "Override" && !keep.has(o.getAttribute("PartName")!.slice(1))) o.remove();
  files["[Content_Types].xml"] = text(types);
  const out = zipSync(Object.fromEntries([...keep].map((p) => [p, files[p]!])));
  return new Blob([out as Uint8Array<ArrayBuffer>], { type: "application/vnd.openxmlformats-officedocument.presentationml.presentation" });
}
const text = (d: Document) => { const s = new XMLSerializer().serializeToString(d); return strToU8(s.startsWith("<?xml") ? s : `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${s}`); };
/** Keeps these slides and drops the rest, along with the named sections and custom shows that point at them. */
function keepSlides(files: Record<string, Uint8Array>, want: string[]) {
  const main = "ppt/presentation.xml", pres = xml(files, main), rx = xml(files, relsOf(main)), gone = new Set<string>();
  for (const r of links(files, main)) if (r.type === "slide" && !want.includes(r.path)) gone.add(r.id);
  for (const s of els(pres, P, "sldId")) if (gone.has(s.getAttributeNS(REL, "id") ?? "")) s.remove();
  for (const r of els(rx, PKG, "Relationship")) if (gone.has(r.getAttribute("Id")!)) r.remove();
  for (const e of [...pres.getElementsByTagName("*")]) if (e.localName === "custShowLst") e.remove(); else if (e.localName === "sectionLst") e.parentElement?.remove();
  for (const e of els(pres, P, "extLst")) if (!e.children.length) e.remove();
  const types = xml(files, "[Content_Types].xml"), o = [...types.documentElement.children].find((x) => x.getAttribute("PartName") === `/${main}`);
  if (o && /macroEnabled/i.test(o.getAttribute("ContentType")!)) throw new Error("Files with macros can't be used. Save it as a .pptx first.");
  o?.setAttribute("ContentType", "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml");
  return { pres, rx, types, save: () => { files[main] = text(pres); files[relsOf(main)] = text(rx); files["[Content_Types].xml"] = text(types); } };
}

export function build(s: Slide, look: Look, t: Template): Blob {
  const files = { ...t.files }, lay = layoutOf(t, look), e = t.w / WIDTH, pt = (u: number) => Math.round((u * e) / 127), emu = (u: number) => Math.round(u * e), face = look.font ?? (t.builtIn ? t.fonts.body : null);
  const font = face ? `<a:latin typeface="${esc(face)}"/><a:ea typeface="${esc(face)}"/><a:cs typeface="${esc(face)}"/>` : "";
  const run = (r: Run, size: number | null, color: Ink | undefined) => `<a:r><a:rPr lang="en-US"${size ? ` sz="${pt(size)}"` : ""}${r.b == null ? "" : ` b="${r.b ? 1 : 0}"`} dirty="0">${r.c ?? color ? fill((r.c ?? color)!) : ""}${font}</a:rPr><a:t>${esc(r.t)}</a:t></a:r>`;
  const frame = (b: { x: number; y: number; w: number; h: number }) => `<a:xfrm><a:off x="${emu(b.x)}" y="${emu(b.y)}"/><a:ext cx="${emu(b.w)}" cy="${emu(b.h)}"/></a:xfrm>`;
  const shape = (x: Shape, id: number) => {
    const size = x.size ?? 16, [px, py] = x.pad ?? [0, 0], para = (p: Para, i: number) => `<a:p><a:pPr marL="${p.bullet ? emu(size * BULLET) : 0}" indent="${p.bullet ? -emu(size * BULLET) : 0}"${x.align ? ` algn="${x.align}"` : ' algn="l"'}><a:lnSpc><a:spcPts val="${pt(size * LEAD)}"/></a:lnSpc><a:spcBef><a:spcPts val="${i ? pt(size * GAP) : 0}"/></a:spcBef>${p.bullet ? '<a:buFont typeface="Arial"/><a:buChar char="&#8226;"/>' : "<a:buNone/>"}</a:pPr>${p.runs.map((r) => run({ ...r, b: !!r.b }, size, x.color)).join("")}</a:p>`;
    return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(x.name)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${frame(x)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>${x.fill ? fill(x.fill) : "<a:noFill/>"}<a:ln${x.stroke ? ` w="${emu(1.2)}"` : ""}>${x.stroke ? `${fill({ hex: x.stroke.hex })}${x.dash ? '<a:prstDash val="sysDash"/>' : ""}` : "<a:noFill/>"}</a:ln></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="${emu(px)}" rIns="${emu(px)}" tIns="${emu(py)}" bIns="${emu(py)}" anchor="${x.middle ? "ctr" : "t"}" rtlCol="0"><a:noAutofit/></a:bodyPr><a:lstStyle/>${x.paras?.length ? x.paras.map(para).join("") : '<a:p><a:endParaRPr lang="en-US"/></a:p>'}</p:txBody></p:sp>`;
  };
  const ph = lay.title, custom = t.builtIn || !!look.accent;
  const title = `<p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr>${ph ? '<a:spLocks noGrp="1"/>' : ""}</p:cNvSpPr><p:nvPr>${ph ? `<p:ph type="${ph.type}"${ph.idx ? ` idx="${ph.idx}"` : ""}/>` : ""}</p:nvPr></p:nvSpPr><p:spPr>${ph && s.title.box === lay.box ? "" : `${frame(s.title.box)}${ph ? "" : '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/>'}`}</p:spPr><p:txBody><a:bodyPr>${t.builtIn ? "" : "<a:normAutofit/>"}</a:bodyPr><a:lstStyle/><a:p>${run({ t: s.title.text, ...(t.builtIn || !ph ? { b: true } : {}) }, s.title.size, custom || !ph ? s.title.ink : undefined)}</a:p></p:txBody></p:sp>`;
  const num = lay.number == null ? "" : `<p:sp><p:nvSpPr><p:cNvPr id="3" name="Slide Number"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="sldNum" sz="quarter"${lay.number ? ` idx="${lay.number}"` : ""}/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:fld id="{F7021451-1387-4CA6-816F-3879F97B5CBC}" type="slidenum"><a:rPr lang="en-US"/><a:t>1</a:t></a:fld><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`;
  const path = "ppt/slides/ewbWeeklySlide.xml";
  files[path] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sld xmlns:a="${A}" xmlns:r="${REL}" xmlns:p="${P}"><p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>${title}${s.shapes.map((x, i) => shape(x, i + 4)).join("")}${num}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`);
  files[relsOf(path)] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="${PKG}"><Relationship Id="rId1" Type="${REL}/slideLayout" Target="/${lay.path}"/></Relationships>`);
  const { pres, rx, types, save } = keepSlides(files, []), id = "rIdEwbSlide";
  let list = els(pres, P, "sldIdLst")[0]; if (!list) { list = pres.createElementNS(P, "p:sldIdLst"); const before = els(pres, P, "sldSz")[0]!; before.parentNode!.insertBefore(list, before); }
  const sld = pres.createElementNS(P, "p:sldId"); sld.setAttribute("id", "256"); sld.setAttributeNS(REL, "r:id", id); list.append(sld);
  const r = rx.createElementNS(PKG, "Relationship"); r.setAttribute("Id", id); r.setAttribute("Type", `${REL}/slide`); r.setAttribute("Target", "slides/ewbWeeklySlide.xml"); rx.documentElement.append(r);
  const o = types.createElementNS(types.documentElement.namespaceURI, "Override"); o.setAttribute("PartName", `/${path}`); o.setAttribute("ContentType", "application/vnd.openxmlformats-officedocument.presentationml.slide+xml"); types.documentElement.append(o);
  save(); return write(files);
}

/** For a template with markers such as {{summary}}: fills them in and keeps the slide's own design. */
export function fillTokens(t: Template, values: Record<string, string>): Blob {
  const files = { ...t.files };
  for (const path of t.tokenSlides) {
    const d = xml(files, path);
    for (const p of els(d, A, "p")) {
      const all = paraText(p); TOKEN.lastIndex = 0; if (!TOKEN.test(all)) continue;
      const alone = /^\s*\{\{\s*([a-z_]+)\s*\}\}\s*$/i.exec(all), lines = alone ? toParas(values[alone[1]!.toLowerCase()] ?? "").map((x) => x.runs[0]!.t) : [all.replace(TOKEN, (_, k: string) => (values[k.toLowerCase()] ?? "").replace(/\s*\n\s*/g, "; "))];
      // PowerPoint often splits a marker across several runs. The first run's style wins.
      const put = (el: Element, s: string) => els(el, A, "t").forEach((x, i) => { x.textContent = i ? "" : s; });
      for (const s of (lines.length ? lines : [""]).slice(0, -1)) { const copy = p.cloneNode(true) as Element; put(copy, s); p.parentNode!.insertBefore(copy, p); }
      put(p, lines.at(-1) ?? "");
    }
    files[path] = text(d);
  }
  keepSlides(files, t.tokenSlides).save();
  return write(files);
}
