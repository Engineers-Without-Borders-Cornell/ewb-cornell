import { unzip } from "fflate";
import { slidesId } from "@shared/deck.ts";
import { api, ApiError, upload } from "./api.ts";
import { askGoogle } from "./google.ts";
import { readDeck } from "./pdf.ts";
import type { Deck } from "./types.ts";

/** Speaker notes in slide order, from the PowerPoint copy of the deck. The PDF doesn't have them. */
export async function readNotes(pptx: Uint8Array, pages: number): Promise<string[]> {
  const files = await new Promise<Record<string, Uint8Array>>((done, fail) => unzip(pptx, { filter: (f) => /^ppt\/(presentation\.xml|_rels\/presentation\.xml\.rels|slides\/(_rels\/)?slide\d+\.xml(\.rels)?|notesSlides\/notesSlide\d+\.xml)$/.test(f.name) && f.originalSize < 20_000_000 }, (e, r) => (e ? fail(e) : done(r))));
  const xml = (p: string) => (files[p] ? new DOMParser().parseFromString(new TextDecoder().decode(files[p]), "application/xml") : null), tags = (d: Document | Element | null, n: string) => [...(d?.getElementsByTagName(n) ?? [])];
  const rels = tags(xml("ppt/_rels/presentation.xml.rels"), "Relationship"), order = tags(xml("ppt/presentation.xml"), "p:sldId").flatMap((s) => { const to = rels.find((r) => r.getAttribute("Id") === s.getAttribute("r:id"))?.getAttribute("Target"); return to ? [to.replace(/^\/?(ppt\/)?/, "ppt/")] : []; });
  const notes = order.map((path) => {
    const link = tags(xml(path.replace("slides/", "slides/_rels/") + ".rels"), "Relationship").find((r) => r.getAttribute("Type")?.endsWith("/notesSlide"))?.getAttribute("Target"), d = link ? xml(link.replace(/^(\.\.\/|\/?ppt\/)/, "ppt/")) : null;
    const box = tags(d, "p:sp").find((s) => tags(s, "p:ph").some((h) => h.getAttribute("type") === "body"));
    return { hidden: tags(xml(path), "p:sld")[0]?.getAttribute("show") === "0", text: tags(box ?? null, "a:p").map((p) => [...p.getElementsByTagName("*")].map((t) => (t.tagName === "a:t" ? (t.textContent ?? "").replace(/\v/g, "\n") : t.tagName === "a:br" ? "\n" : "")).join("")).join("\n").trim().slice(0, 5000) };
  });
  // The PDF may leave out skipped slides. If the two still don't line up, no notes is better than notes on the wrong slide.
  const shown = notes.filter((n) => !n.hidden), use = notes.length === pages ? notes : shown.length === pages ? shown : [];
  return use.map((n) => n.text);
}

const SCOPE = "https://www.googleapis.com/auth/drive.file", PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
export type From = { link: string; clientId?: string } | { file: File };
/** Google's copy of a deck as bytes. With a client id it asks Google for the person's own copy, which only works for decks the portal made. */
async function bring(id: string, token: string | null, type: "pdf" | "pptx"): Promise<ArrayBuffer> {
  let r: Response; const mime = type === "pdf" ? "application/pdf" : PPTX;
  try { r = await (token ? fetch(`https://www.googleapis.com/drive/v3/files/${id}/export?mimeType=${encodeURIComponent(mime)}`, { headers: { authorization: `Bearer ${token}` } }) : fetch(`/api/meetings/google/${id}/${type}`, { headers: { "x-ewb": "1" } })); } catch { throw new ApiError(0, "You seem to be offline. Check your connection and try again."); }
  if (r.ok) return r.arrayBuffer();
  const body = await r.json().catch(() => ({})) as Record<string, unknown>, why = JSON.stringify(body);
  throw new ApiError(r.status, !token ? (typeof body.error === "string" ? body.error : "Google couldn't make a copy of that deck. Try again.")
    : /accessNotConfigured|SERVICE_DISABLED/.test(why) ? "Google Slides isn't set up for the portal yet. A portal admin has to turn on the Google Drive API first." : /exportSizeLimitExceeded/.test(why) ? "That deck is too big for Google to hand over this way. Download it as a PDF and use that."
    : r.status === 404 || r.status === 403 ? "Google only lets the portal open decks it made. For this one, share the link or use a PDF." : "Google couldn't make a copy of that deck. Try again.");
}
const same = (a: ArrayBuffer, b: ArrayBuffer) => { if (a.byteLength !== b.byteLength) return false; const x = new Uint8Array(a), y = new Uint8Array(b); return x.every((v, i) => v === y[i]); };

/** Brings slides in, or refreshes them. Returns what to tell the person. */
export async function importDeck(meetingId: string, from: From, old: Deck | null, say: (doing: string) => void): Promise<{ changed: boolean; pages: number }> {
  let bytes: ArrayBuffer, notes: Promise<ArrayBuffer | null> = Promise.resolve(null), sourceUrl: string | null = null, name = "slides.pdf";
  if ("file" in from) { if (!/\.pdf$/i.test(from.file.name)) throw new Error("Choose a PDF. In Google Slides: File, Download, PDF Document."); name = from.file.name; bytes = await from.file.arrayBuffer(); }
  else {
    const id = slidesId(from.link); if (!id) throw new Error("Paste the link from the address bar in Google Slides. It starts with https://docs.google.com/presentation/d/");
    say("Getting your slides from Google…"); const token = from.clientId ? await askGoogle(from.clientId, SCOPE) : null; if (from.clientId && !token) throw new Error("Google's window was closed, so nothing was brought in.");
    sourceUrl = `https://docs.google.com/presentation/d/${id}/edit`; notes = bring(id, token, "pptx").catch(() => null); bytes = await bring(id, token, "pdf");
  }
  say("Reading the slides…");
  let read; try { read = await readDeck(bytes, old?.spot ?? null); } catch (e) { throw /500 slides/.test((e as Error).message) ? e : new Error("That PDF couldn't be read. Download it from Google Slides again, then try once more."); }
  const pptx = await notes, said = pptx ? await readNotes(new Uint8Array(pptx), read.titles.length).catch(() => []) : [];
  const unchanged = !!old && same(bytes, await fetch(`/api/files/${old.fileId}`).then((r) => (r.ok ? r.arrayBuffer() : new ArrayBuffer(0)), () => new ArrayBuffer(0)));
  if (unchanged && old.notes.every((n, i) => n === (said[i] ?? "")) && old.sourceUrl === sourceUrl) return { changed: false, pages: old.pages };
  say("Saving…"); const fileId = unchanged ? old.fileId : (await upload(new File([bytes], name, { type: "application/pdf" }), (p) => say(`Saving… ${Math.round(p * 100)}%`))).fileId;
  await api(`/meetings/${meetingId}/deck`, { method: "PUT", body: { fileId, sourceUrl, ratio: read.ratio, titles: read.titles, notes: said, spot: read.spot } });
  return { changed: true, pages: read.titles.length };
}
