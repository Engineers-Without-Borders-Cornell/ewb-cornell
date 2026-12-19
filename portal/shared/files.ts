import { ext } from "./rules.ts";
export const PART_SIZE = 10 * 1024 * 1024; // a multiple of 256 KB, which Google Drive requires
export const MAX_FILE = 100 * 1024 * 1024;
const office = "application/vnd.openxmlformats-officedocument.";
/** Allowed types. SVG and HTML are left out on purpose: they can run scripts. */
export const TYPES: Record<string, { mime: string; sig: "pdf" | "png" | "jpg" | "gif" | "webp" | "heic" | "mp4" | "webm" | "ole" | "zip" | "dwg" | "dxf" | "text" | "any" }> = {
  pdf: { mime: "application/pdf", sig: "pdf" }, png: { mime: "image/png", sig: "png" }, jpg: { mime: "image/jpeg", sig: "jpg" }, jpeg: { mime: "image/jpeg", sig: "jpg" },
  gif: { mime: "image/gif", sig: "gif" }, webp: { mime: "image/webp", sig: "webp" }, heic: { mime: "image/heic", sig: "heic" },
  mp4: { mime: "video/mp4", sig: "mp4" }, mov: { mime: "video/quicktime", sig: "mp4" }, webm: { mime: "video/webm", sig: "webm" },
  docx: { mime: `${office}wordprocessingml.document`, sig: "zip" }, xlsx: { mime: `${office}spreadsheetml.sheet`, sig: "zip" }, pptx: { mime: `${office}presentationml.presentation`, sig: "zip" },
  doc: { mime: "application/msword", sig: "ole" }, xls: { mime: "application/vnd.ms-excel", sig: "ole" }, ppt: { mime: "application/vnd.ms-powerpoint", sig: "ole" },
  dwg: { mime: "application/acad", sig: "dwg" }, dxf: { mime: "application/dxf", sig: "dxf" }, zip: { mime: "application/zip", sig: "zip" },
  // EPANET models and reports, site data, and Google Earth maps. Always downloaded, never shown inline.
  inp: { mime: "text/plain", sig: "text" }, rpt: { mime: "text/plain", sig: "text" }, net: { mime: "application/octet-stream", sig: "any" },
  csv: { mime: "text/csv", sig: "text" }, txt: { mime: "text/plain", sig: "text" }, kml: { mime: "application/vnd.google-earth.kml+xml", sig: "text" }, kmz: { mime: "application/vnd.google-earth.kmz", sig: "zip" },
};
export const ACCEPT = Object.keys(TYPES).map((e) => `.${e}`).join(",");

/** Compares the first bytes with what the extension claims. */
export function signatureMatches(filename: string, b: Uint8Array): boolean {
  const type = TYPES[ext(filename)];
  if (!type) return false;
  const s = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  switch (type.sig) {
    case "pdf": return String.fromCharCode(...b.slice(0, 1024)).includes("%PDF-");
    case "png": return s(1, 4) === "PNG";
    case "jpg": return b[0] === 0xff && b[1] === 0xd8;
    case "gif": return s(0, 4) === "GIF8";
    case "webp": return s(0, 4) === "RIFF" && s(8, 12) === "WEBP";
    case "heic": case "mp4": return ["ftyp", "moov", "mdat", "wide", "free"].includes(s(4, 8));
    case "webm": return b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3;
    case "zip": return s(0, 2) === "PK";
    case "ole": return b[0] === 0xd0 && b[1] === 0xcf;
    case "dwg": return /^AC10\d\d/.test(s(0, 6));
    case "dxf": { const head = s(0, 400); return head.startsWith("AutoCAD Binary DXF") || /^\s*(0\s+SECTION|999)/.test(head); }
    // Plain text has no zero bytes. Program files nearly always do.
    case "text": return !b.slice(0, 1024).includes(0);
    // EPANET's binary .net has no fixed header. It's only ever downloaded, as an attachment, in a sandbox.
    case "any": return true;
  }
}
