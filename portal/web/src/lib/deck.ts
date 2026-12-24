import { strToU8, zipSync } from "fflate";
import { BULLET, GAP, height, type Measure } from "./fit.ts";

/**
 * Builds the whole G-Body deck in the browser. `composeDeck` decides what goes on each slide, and the on-screen preview and the .pptx draw the
 * same boxes, so what E-Board sees is what they get. Positions are in 1/1080 of the slide's width, measured from E-Board's own past decks.
 * Colors and fonts live in the file's theme, so the whole deck can be restyled in one place in Google Slides or PowerPoint.
 */
export const W = 1080, H = 607.5;
export const HEAD = "Source Serif 4", BODY = "Montserrat";
export type Color = "ink" | "accent" | "page" | "sky" | "grey" | "link";
const SCHEME: Record<Color, string> = { ink: "tx1", accent: "accent1", page: "bg1", sky: "accent2", grey: "accent3", link: "hlink" };
export const STYLES = { red: { label: "Red, like past decks", accent: "D21117" }, blue: { label: "EWB blue", accent: "1A66B0" } } as const;
export type Style = keyof typeof STYLES;
export const hexOf = (c: Color, s: Style) => `#${{ ink: "353635", accent: STYLES[s].accent, page: "FBFAFA", sky: "E3F1FF", grey: "686868", link: "006CE9" }[c]}`;

export interface Pic { bytes: Uint8Array; type: "png" | "jpeg" | "gif"; w: number; h: number; /** For the preview. */ src: string; alt: string }
export interface Run { t: string; b?: boolean; i?: boolean; hot?: boolean; url?: string }
export interface Para { runs: Run[]; bullet?: boolean; /** No space above it. */ tight?: boolean }
export interface Box {
  name: string; x: number; y: number; w: number; h: number; shape?: "rect" | "ellipse"; fill?: Color; paras?: Para[]; size?: number; color?: Color; serif?: boolean; align?: "ctr"; mid?: boolean;
  /** Fills one of the layout's own placeholders, so the outline and screen readers know what it is. */ ph?: "title" | "body";
  pic?: Pic; /** Fill the box and crop the edges, instead of showing the whole picture. */ cover?: boolean; url?: string;
}
export interface DeckSlide { title: string; layout: "cover" | "content"; boxes: Box[]; /** Presented from the portal, everything under the title and its line gives way to the live check-in code. */ live?: boolean }

/* ---------- What E-Board fills in ---------- */

export type Kind = "text" | "photos" | "form" | "places" | "names";
export interface Extra { id: string; kind: Kind; where: "before" | "after"; title: string; text: string; link: string; minutes: number; pics: Pic[]; /** Made from the link. */ qr?: Pic | null }
export interface Item { id: string; name: string; on: boolean; text: string; pic: Pic | null; /** What was filled in for them, to tell it from their own words. */ auto?: string }
export interface Plan {
  style: Style; date: string; welcome: string; cover: Pic | null;
  question: { on: boolean; text: string; more: string; pic: Pic | null }; playlist: { url: string; qr?: Pic | null };
  attendance: { on: boolean; pic: Pic | null; link: string };
  announcements: { on: boolean; again: boolean; pic: Pic | null; groups: { id: string; title: string; text: string }[] };
  subteams: { on: boolean; minutes: number; items: Item[] }; exec: { on: boolean; minutes: number; items: Item[] };
  extras: Extra[];
}

/* ---------- Deciding what goes where ---------- */

/** A pasted web address becomes a link that shows only the site's name. */
export function runsOf(line: string): Run[] {
  const out: Run[] = []; let at = 0;
  for (const m of line.matchAll(/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]]/g)) {
    if (m.index > at) out.push({ t: line.slice(at, m.index) });
    let host = m[0]; try { host = new URL(m[0]).hostname.replace(/^www\./, ""); } catch { /* show it as typed */ }
    out.push({ t: host, url: m[0] }); at = m.index + m[0].length;
  }
  if (at < line.length) out.push({ t: line.slice(at) });
  return out;
}
export const linesOf = (text: string) => text.split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-*•–]|\d+[.)])\s+/, "").trim()).filter(Boolean);
const bullets = (text: string): Para[] => linesOf(text).map((l) => ({ runs: runsOf(l), bullet: true }));
/** The biggest size that fits. Text that's still too long at the smallest size carries on to another slide, so nothing is ever cut off. */
export function flow(ps: Para[], w: number, h: number, max: number, min: number, m: Measure): { size: number; pages: Para[][] } {
  let size = max; while (size > min && height(ps, size, w, m) > h) size -= 0.5;
  const pages: Para[][] = [[]];
  for (const p of ps) { const page = pages.at(-1)!; if (page.length && height([...page, p], size, w, m) > h) pages.push([p]); else page.push(p); }
  // A heading never sits alone at the bottom of a slide.
  pages.forEach((page, i) => { const last = page.at(-1); if (pages[i + 1] && page.length > 1 && last && !last.bullet) { page.pop(); pages[i + 1]!.unshift(last); } });
  return { size, pages };
}
const RULE: Box = { name: "Line", x: 0, y: 118, w: W, h: 1.2, shape: "rect", fill: "accent" };
const heading = (t: string): Box => ({ name: "Title", ph: "title", x: 30, y: 34, w: 1020, h: 66, paras: [{ runs: [{ t, i: true }] }], size: 48, serif: true, color: "accent", mid: true });
/** Fits a whole picture inside a space, in the middle of it. */
const whole = (pic: Pic, x: number, y: number, w: number, h: number): Box => { const k = Math.min(w / pic.w, h / pic.h), pw = pic.w * k, ph = pic.h * k; return { name: "Picture", x: x + (w - pw) / 2, y: y + (h - ph) / 2, w: pw, h: ph, pic }; };
const timer = (minutes: number): Box[] => minutes > 0 ? [{ name: "Timer", x: 918, y: 445, w: 132, h: 132, shape: "ellipse", fill: "sky" }, { name: "Minutes", x: 918, y: 463, w: 132, h: 60, paras: [{ runs: [{ t: String(minutes), i: true }] }], size: 44, serif: true, color: "accent", align: "ctr", mid: true }, { name: "Minutes label", x: 918, y: 521, w: 132, h: 24, paras: [{ runs: [{ t: minutes === 1 ? "MIN" : "MINS" }] }], size: 15, color: "ink", align: "ctr", mid: true }] : [];

function words(title: string, ps: Para[], pic: Pic | null, m: Measure, more: Box[] = [], room = 440, max = 34): DeckSlide[] {
  const w = pic ? 640 : 1000, { size, pages } = flow(ps, w, room, max, 17.5, m);
  return pages.map((p, i) => ({ title, layout: "content", boxes: [heading(i ? `${title}, continued` : title), RULE, { name: "Text", ph: "body", x: 30, y: 142, w, h: room, paras: p, size, color: "ink" }, ...(pic ? [whole(pic, 700, 142, 350, 430)] : []), ...(i ? [] : more)] }));
}
function divider(title: string, names: string[], minutes: number, m: Measure): DeckSlide {
  const gap = Math.min(74, 430 / Math.max(names.length, 1)), size = Math.min(30, gap * 0.5), wide = Math.max(...names.map((n) => m(n, size, false)), 0) + 80, x = Math.min(330, Math.max(60, (W - wide) / 2));
  return { title, layout: "content", boxes: [heading(title), RULE, ...names.flatMap((n, i): Box[] => [{ name: `Number ${i + 1}`, x, y: 146 + i * gap, w: 64, h: gap, paras: [{ runs: [{ t: String(i + 1).padStart(2, "0"), i: true }] }], size, serif: true, color: "accent", mid: true }, { name: n, x: x + 70, y: 146 + i * gap, w: 560, h: gap, paras: [{ runs: [{ t: n }] }], size, color: "ink", mid: true }]), ...timer(minutes)] };
}
function extra(e: Extra, m: Measure): DeckSlide[] {
  const title = e.title.trim() || "Untitled", body = linesOf(e.text), note = (y: number): Box[] => (body.length ? [{ name: "Text", ph: "body", x: 30, y, w: 1000, h: 36, paras: [{ runs: runsOf(body.join("  ")) }], size: 20, color: "ink", align: "ctr", mid: true }] : []);
  if (e.kind === "text") return words(title, bullets(e.text), e.pics[0] ?? null, m, timer(e.minutes));
  if (e.kind === "photos") {
    const n = e.pics.length; if (!n) return [{ title, layout: "content", boxes: [heading(title), RULE, ...note(142)] }];
    const cols = n <= 3 ? n : Math.ceil(n / 2), rows = Math.ceil(n / cols), top = 136, bottom = body.length ? 542 : 588, gap = 16, w = (1020 - gap * (cols - 1)) / cols, h = (bottom - top - gap * (rows - 1)) / rows;
    return [{ title, layout: "content", boxes: [heading(title), RULE, ...e.pics.map((p, i) => { const r = Math.floor(i / cols), k = r === rows - 1 ? n - r * cols : cols, x0 = (W - k * w - gap * (k - 1)) / 2; return whole(p, x0 + (i % cols) * (w + gap), top + r * (h + gap), w, h); }), ...note(556)] }];
  }
  if (e.kind === "form") {
    const { size, pages } = flow(bullets(e.text).map((p) => ({ ...p, bullet: body.length > 1 })), 400, 250, 28, 16, m), link = e.link.trim();
    return [{ title, layout: "content", boxes: [heading(title), RULE, ...(e.qr ? [{ ...whole(e.qr, 110, 146, 420, 420), name: "Code to scan", url: link || undefined }] : []), { name: "Text", ph: "body", x: 580, y: 160, w: 440, h: 260, paras: pages[0]!, size, color: "ink" }, ...(link ? [{ name: "Link", x: 580, y: 440, w: 320, h: 44, paras: [{ runs: [{ t: "Open the form", url: link }] }], size: 22, color: "link" as const, mid: true }] : []), ...timer(e.minutes)] }];
  }
  if (e.kind === "names") {
    const cols = body.length > 8 ? 3 : body.length > 4 ? 2 : 1, per = Math.ceil(body.length / cols) || 1, colsOf = Array.from({ length: cols }, (_, i) => body.slice(i * per, (i + 1) * per).map((t): Para => ({ runs: [{ t }] }))), w = 1000 / cols;
    const size = Math.min(...colsOf.map((c) => flow(c, w - 20, 440, 30, 13, m).size));
    return [{ title, layout: "content", boxes: [heading(title), RULE, ...colsOf.map((paras, i): Box => ({ name: `Names ${i + 1}`, x: 40 + i * w, y: 142, w, h: 440, paras, size, color: "ink", align: "ctr" }))] }];
  }
  // Places: what's before the colon is the place, and what's after it is who.
  const ps = body.flatMap((l): Para[] => { const at = l.indexOf(":"); return at < 0 ? [{ runs: [{ t: l }] }] : [{ runs: [{ t: l.slice(0, at).trim(), b: true, hot: true }] }, { runs: [{ t: l.slice(at + 1).trim() }] }]; }), pic = e.pics[0], w = pic ? 580 : 1000, size = flow(ps, w, 430, 34, 14, m).size;
  return [{ title, layout: "content", boxes: [heading(title), RULE, { name: "Places", ph: "body", x: pic ? 470 : 40, y: 142, w, h: 440, paras: ps, size, color: "ink", align: "ctr", mid: true }, ...(pic ? [whole(pic, 30, 146, 420, 430)] : [])] }];
}

/** What the cover lists. It follows whatever is switched on. */
export function agendaOf(p: Plan): string[] {
  const titled = (w: Extra["where"]) => p.extras.filter((e) => e.where === w && e.title.trim()).map((e) => e.title.trim());
  return [...(p.announcements.on ? ["Announcements"] : []), ...titled("before"), ...(p.subteams.on ? ["Subteam updates"] : []), ...(p.exec.on ? ["Exec team updates"] : []), ...titled("after")];
}
export function composeDeck(p: Plan, m: Measure): DeckSlide[] {
  const out: DeckSlide[] = [], agenda = agendaOf(p), shown = agenda.length > 8 ? [...agenda.slice(0, 7), "And more"] : agenda, list: Para[] = [{ runs: [{ t: "Agenda", b: true }] }, ...shown.map((t): Para => ({ runs: [{ t }], bullet: true }))];
  out.push({ title: "General Body Meeting", layout: "cover", boxes: [
    { name: "Title", ph: "title", x: 30, y: 30, w: 760, h: 180, paras: [{ runs: [{ t: "General Body" }] }, { runs: [{ t: "Meeting", i: true }], tight: true }], size: 74, serif: true, color: "accent" },
    { name: "Date", x: 790, y: 34, w: 260, h: 30, paras: [{ runs: [{ t: p.date }] }], size: 18, color: "ink" },
    ...(p.welcome.trim() ? [{ name: "Welcome", x: 30, y: 232, w: 350, h: 108, paras: [{ runs: [{ t: p.welcome.trim() }] }], size: flow([{ runs: [{ t: p.welcome.trim() }] }], 350, 106, 27, 13, m).size, serif: true, color: "accent" as const }] : []),
    ...(p.cover ? [{ name: "Picture", x: 410, y: 232, w: W - 410, h: H - 232, pic: p.cover, cover: true }] : []),
    { name: "Chapter", x: 30, y: 350, w: 350, h: 26, paras: [{ runs: [{ t: "Engineers Without Borders" }] }], size: 18, color: "ink" }, { ...RULE, y: 382, w: p.cover ? 410 : W },
    { name: "Agenda", ph: "body", x: 30, y: 394, w: 350, h: 204, paras: list, size: flow(list, 350, 200, 19, 11, m).size, color: "ink" }] });
  if (p.question.on && p.question.text.trim()) {
    const pic = p.question.pic, qr = p.playlist.url.trim() ? p.playlist.qr : null, x = pic ? 540 : 90, w = pic ? 500 : 900, room = qr ? 250 : 400;
    const ps: Para[] = [{ runs: [{ t: p.question.text.trim(), b: true }] }, ...(p.question.more.trim() ? [{ runs: [{ t: p.question.more.trim(), i: true }] }] : [])];
    out.push({ title: "Question of the day", layout: "content", boxes: [heading("Question of the Day"), RULE, ...(pic ? [whole(pic, 40, 142, 460, 440)] : []), { name: "Question", ph: "body", x, y: 142, w, h: room, paras: ps, size: flow(ps, w, room, 38, 18, m).size, color: "ink", align: "ctr", mid: true },
      ...(qr ? [{ ...whole(qr, 900, 430, 150, 150), name: "Playlist code", url: p.playlist.url.trim() }, { name: "Playlist", x: 640, y: 480, w: 250, h: 50, paras: [{ runs: [{ t: "Add a song to our playlist", url: p.playlist.url.trim() }] }], size: 19, color: "link" as const, align: "ctr" as const, mid: true }] : [])] });
  }
  if (p.attendance.on) out.push({ title: "Attendance", layout: "content", live: !p.attendance.pic, boxes: [heading("Attendance"), RULE, ...(p.attendance.pic ? [whole(p.attendance.pic, 300, 142, 480, 440)] : [
    { name: "Text", ph: "body" as const, x: 90, y: 200, w: 900, h: 150, paras: [{ runs: [{ t: "Take out your phone to check in.", b: true }] }, { runs: [{ t: "Scan the code when it comes up." }] }], size: 34, color: "ink" as const, align: "ctr" as const, mid: true },
    { name: "Open the code", x: 390, y: 400, w: 300, h: 66, shape: "rect" as const, fill: "sky" as const, paras: [{ runs: [{ t: "Show the live code", url: p.attendance.link }] }], size: 24, color: "link" as const, align: "ctr" as const, mid: true, url: p.attendance.link }])] });
  const news = p.announcements.groups.flatMap((g): Para[] => { const l = bullets(g.text); return l.length ? [...(g.title.trim() ? [{ runs: [{ t: g.title.trim(), b: true, hot: true }] }] : []), ...l] : []; });
  const announce = () => (p.announcements.on && news.length ? words("Announcements", news, p.announcements.pic, m, [], 440, 30) : []);
  out.push(...announce(), ...p.extras.filter((e) => e.where === "before").flatMap((e) => extra(e, m)));
  for (const [title, s] of [["Subteam Updates", p.subteams], ["Exec Team Updates", p.exec]] as const) {
    const on = s.items.filter((x) => x.on); if (!s.on || !on.length) continue;
    // A team with nothing written still gets its place on the list, and talks without a slide.
    out.push(divider(title, on.map((x) => x.name), s.minutes, m), ...on.filter((x) => x.text.trim() || x.pic).flatMap((x) => words(x.name, bullets(x.text), x.pic, m)));
  }
  out.push(...p.extras.filter((e) => e.where === "after").flatMap((e) => extra(e, m)));
  if (p.announcements.again) out.push(...announce());
  return out;
}

/* ---------- Writing the file ---------- */

const NS = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"', REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", MAIN = "application/vnd.openxmlformats-officedocument.presentationml", XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "");
const EMU = 9144000 / W, emu = (u: number) => Math.round(u * EMU), pt = (u: number) => Math.round((u * EMU) / 127);
const paint = (c: Color) => `<a:solidFill><a:schemeClr val="${SCHEME[c]}"/></a:solidFill>`;
const frame = (b: { x: number; y: number; w: number; h: number }, tag = "a") => `<${tag}:xfrm><a:off x="${emu(b.x)}" y="${emu(b.y)}"/><a:ext cx="${emu(b.w)}" cy="${emu(b.h)}"/></${tag}:xfrm>`;
const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const rels = (list: [id: string, type: string, target: string, external?: boolean][]) => `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, to, ext]) => `<Relationship Id="${id}" Type="${type.startsWith("http") ? type : `${REL}/${type}`}" Target="${esc(to)}"${ext ? ' TargetMode="External"' : ""}/>`).join("")}</Relationships>`;
const holder = (id: number, name: string, type: string, b: { x: number; y: number; w: number; h: number }, prompt: string) => `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${name}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${type}"${type === "body" ? ' idx="1"' : ""}/></p:nvPr></p:nvSpPr><p:spPr>${frame(b)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr><p:txBody><a:bodyPr lIns="0" tIns="0" rIns="0" bIns="0"><a:normAutofit/></a:bodyPr><a:lstStyle/><a:p><a:r><a:rPr lang="en-US"/><a:t>${prompt}</a:t></a:r></a:p></p:txBody></p:sp>`;
const HOLDERS = { cover: [{ x: 30, y: 30, w: 760, h: 180 }, { x: 30, y: 394, w: 350, h: 204 }], content: [{ x: 30, y: 34, w: 1020, h: 66 }, { x: 30, y: 142, w: 1000, h: 440 }] } as const;

function slideXml(s: DeckSlide, link: (url: string) => string, media: (pic: Pic) => string): string {
  const run = (r: Run, b: Box) => `<a:r><a:rPr lang="en-US" sz="${pt(b.size ?? 20)}" b="${r.b ? 1 : 0}" i="${r.i ? 1 : 0}" dirty="0">${paint(r.url ? "link" : r.hot ? "accent" : b.color ?? "ink")}<a:latin typeface="${b.serif ? "+mj-lt" : "+mn-lt"}"/>${r.url ? `<a:hlinkClick r:id="${link(r.url)}"/>` : ""}</a:rPr><a:t>${esc(r.t)}</a:t></a:r>`;
  const para = (p: Para, i: number, b: Box) => { const z = b.size ?? 20, ind = p.bullet ? emu(z * BULLET) : 0; return `<a:p><a:pPr marL="${ind}" indent="${-ind}" algn="${b.align ?? "l"}"><a:lnSpc><a:spcPct val="100000"/></a:lnSpc><a:spcBef><a:spcPts val="${i && !p.tight ? pt(z * GAP) : 0}"/></a:spcBef>${p.bullet ? '<a:buFont typeface="Arial"/><a:buChar char="&#8226;"/>' : "<a:buNone/>"}</a:pPr>${p.runs.map((r) => run(r, b)).join("")}</a:p>`; };
  const shape = (b: Box, id: number) => {
    const click = b.url ? `<a:hlinkClick r:id="${link(b.url)}"/>` : "";
    if (b.pic) {
      // Cropping is a share of the picture, in thousandths of a percent.
      const k = b.w / b.h, own = b.pic.w / b.pic.h, side = b.cover && own > k ? Math.round((1 - k / own) * 50000) : 0, edge = b.cover && own < k ? Math.round((1 - own / k) * 50000) : 0;
      return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${esc(b.name)}" descr="${esc(b.pic.alt)}">${click}</p:cNvPr><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${media(b.pic)}"/>${side || edge ? `<a:srcRect l="${side}" t="${edge}" r="${side}" b="${edge}"/>` : ""}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${frame(b)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
    }
    const ph = b.ph ? `<p:ph type="${b.ph}"${b.ph === "body" ? ' idx="1"' : ""}/>` : "";
    return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(b.name)}">${click}</p:cNvPr><p:cNvSpPr${b.paras && !b.shape && !ph ? ' txBox="1"' : ""}>${ph ? '<a:spLocks noGrp="1"/>' : ""}</p:cNvSpPr><p:nvPr>${ph}</p:nvPr></p:nvSpPr><p:spPr>${frame(b)}<a:prstGeom prst="${b.shape ?? "rect"}"><a:avLst/></a:prstGeom>${b.fill ? paint(b.fill) : "<a:noFill/>"}<a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="${b.mid ? "ctr" : "t"}"><a:noAutofit/></a:bodyPr><a:lstStyle/>${b.paras?.length ? b.paras.map((p, i) => para(p, i, b)).join("") : '<a:p><a:endParaRPr lang="en-US"/></a:p>'}</p:txBody></p:sp>`;
  };
  return `${XML}<p:sld ${NS}><p:cSld><p:spTree>${GROUP}${s.boxes.map((b, i) => shape(b, i + 2)).join("")}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
}

export function writeDeck(slides: DeckSlide[], style: Style, name: string): Uint8Array<ArrayBuffer> {
  const f: Record<string, Uint8Array> = {}, put = (p: string, s: string) => { f[p] = strToU8(s); }, known = new Map<Uint8Array, string>(), types = new Set<string>();
  const accent = STYLES[style].accent, srgb = (tag: string, v: string) => `<a:${tag}><a:srgbClr val="${v}"/></a:${tag}>`, face = (tag: string, v: string) => `<a:${tag}><a:latin typeface="${v}"/><a:ea typeface=""/><a:cs typeface=""/></a:${tag}>`, line = '<a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln>', flat = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>', none = "<a:effectStyle><a:effectLst/></a:effectStyle>";
  put("ppt/theme/theme1.xml", `${XML}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="EWB G-Body"><a:themeElements><a:clrScheme name="EWB G-Body">${srgb("dk1", "353635")}${srgb("lt1", "FBFAFA")}${srgb("dk2", accent)}${srgb("lt2", "E3F1FF")}${srgb("accent1", accent)}${srgb("accent2", "E3F1FF")}${srgb("accent3", "686868")}${srgb("accent4", "1A66B0")}${srgb("accent5", "C5C5C5")}${srgb("accent6", "FFC1C3")}${srgb("hlink", "006CE9")}${srgb("folHlink", "006CE9")}</a:clrScheme><a:fontScheme name="EWB G-Body">${face("majorFont", HEAD)}${face("minorFont", BODY)}</a:fontScheme><a:fmtScheme name="Flat"><a:fillStyleLst>${flat.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line.repeat(3)}</a:lnStyleLst><a:effectStyleLst>${none.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${flat.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`);
  const level = (size: number, color: Color, font: string) => `<a:lvl1pPr algn="l"><a:buNone/><a:defRPr sz="${size}">${paint(color)}<a:latin typeface="${font}"/></a:defRPr></a:lvl1pPr>`, both = (k: keyof typeof HOLDERS) => `${holder(2, "Title", "title", HOLDERS[k][0], "Title")}${holder(3, "Text", "body", HOLDERS[k][1], "Text")}`;
  put("ppt/slideMasters/slideMaster1.xml", `${XML}<p:sldMaster ${NS}><p:cSld><p:bg><p:bgPr>${paint("page")}<a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP}${both("content")}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/><p:sldLayoutId id="2147483650" r:id="rId2"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle>${level(3200, "accent", "+mj-lt")}</p:titleStyle><p:bodyStyle>${level(1800, "ink", "+mn-lt")}</p:bodyStyle><p:otherStyle>${level(1400, "ink", "+mn-lt")}</p:otherStyle></p:txStyles></p:sldMaster>`);
  put("ppt/slideMasters/_rels/slideMaster1.xml.rels", rels([["rId1", "slideLayout", "../slideLayouts/slideLayout1.xml"], ["rId2", "slideLayout", "../slideLayouts/slideLayout2.xml"], ["rId3", "theme", "../theme/theme1.xml"]]));
  for (const [i, k, label] of [[1, "cover", "Cover"], [2, "content", "Title and text"]] as const) {
    put(`ppt/slideLayouts/slideLayout${i}.xml`, `${XML}<p:sldLayout ${NS} preserve="1"><p:cSld name="${label}"><p:spTree>${GROUP}${both(k)}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`);
    put(`ppt/slideLayouts/_rels/slideLayout${i}.xml.rels`, rels([["rId1", "slideMaster", "../slideMasters/slideMaster1.xml"]]));
  }
  slides.forEach((s, i) => {
    const list: [string, string, string, boolean?][] = [["rId1", "slideLayout", `../slideLayouts/slideLayout${s.layout === "cover" ? 1 : 2}.xml`]], once = new Map<string, string>();
    const add = (type: string, to: string, ext?: boolean) => { const had = once.get(to); if (had) return had; const id = `rId${list.length + 1}`; list.push([id, type, to, ext]); once.set(to, id); return id; };
    // A picture used twice, such as the one beside the announcements, is stored once.
    const media = (p: Pic) => { let path = known.get(p.bytes); if (!path) { path = `image${known.size + 1}.${p.type}`; known.set(p.bytes, path); types.add(p.type); f[`ppt/media/${path}`] = p.bytes; } return add("image", `../media/${path}`); };
    put(`ppt/slides/slide${i + 1}.xml`, slideXml(s, (u) => add("hyperlink", u, true), media)); put(`ppt/slides/_rels/slide${i + 1}.xml.rels`, rels(list));
  });
  put("ppt/presentation.xml", `${XML}<p:presentation ${NS}><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 3}"/>`).join("")}</p:sldIdLst><p:sldSz cx="9144000" cy="5143500"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`);
  put("ppt/_rels/presentation.xml.rels", rels([["rId1", "slideMaster", "slideMasters/slideMaster1.xml"], ["rId2", "theme", "theme/theme1.xml"], ...slides.map((_, i): [string, string, string] => [`rId${i + 3}`, "slide", `slides/slide${i + 1}.xml`])]));
  put("docProps/core.xml", `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(name)}</dc:title><dc:creator>EWB Cornell</dc:creator></cp:coreProperties>`);
  put("_rels/.rels", rels([["rId1", "officeDocument", "ppt/presentation.xml"], ["rId2", "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties", "docProps/core.xml"]]));
  const part = (p: string, t: string) => `<Override PartName="/${p}" ContentType="${t}"/>`;
  put("[Content_Types].xml", `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${[...types].map((t) => `<Default Extension="${t}" ContentType="image/${t}"/>`).join("")}${part("ppt/presentation.xml", `${MAIN}.presentation.main+xml`)}${part("ppt/theme/theme1.xml", "application/vnd.openxmlformats-officedocument.theme+xml")}${part("ppt/slideMasters/slideMaster1.xml", `${MAIN}.slideMaster+xml`)}${[1, 2].map((i) => part(`ppt/slideLayouts/slideLayout${i}.xml`, `${MAIN}.slideLayout+xml`)).join("")}${slides.map((_, i) => part(`ppt/slides/slide${i + 1}.xml`, `${MAIN}.slide+xml`)).join("")}${part("docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml")}</Types>`);
  // Pictures are already compressed.
  return zipSync(Object.fromEntries(Object.entries(f).map(([p, b]) => [p, [b, { level: p.startsWith("ppt/media/") ? 0 : 6 }] as const])) as never) as Uint8Array<ArrayBuffer>;
}

/** Brings a saved draft up to date with what subteams have sent since. Text someone has changed, or cleared, is left alone. */
export const freshen = (items: Item[], now: { id: string; name: string; text: string }[]): Item[] =>
  now.map(({ id, name, text }) => { const i = items.find((x) => x.id === id); return !i ? { id, name, on: true, text, auto: text, pic: null } : i.text === (i.auto ?? "") ? { ...i, name, text, auto: text } : { ...i, name }; });
