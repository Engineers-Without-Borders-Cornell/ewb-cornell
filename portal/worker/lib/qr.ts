import { hmac, b64url } from "./crypto.ts";

/** A code is valid in its own 20-second window and the next one. */
export const WINDOW_MS = 20_000;
export const windowOf = (now: number) => Math.floor(now / WINDOW_MS);
const LETTERS = "23456789ABCDEFGHJKMNPQRSTVWXYZ"; // nothing that looks like something else

export async function qrToken(key: string, sessionId: string, now: number): Promise<string> {
  const msg = `${sessionId}.${windowOf(now)}`;
  return `${msg}.${b64url((await hmac(key, `qr:${msg}`)).slice(0, 16))}`;
}
export async function shortCode(key: string, sessionId: string, window: number): Promise<string> {
  const h = await hmac(key, `code:${sessionId}.${window}`);
  return Array.from(h.slice(0, 6), (b) => LETTERS[b % LETTERS.length]).join("");
}
const same = (a: string, b: string) => {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};
/** The session ID if the token is genuine and current, else null. */
export async function readQr(key: string, token: string, now: number): Promise<string | null> {
  const [sid, w, mac] = token.split(".");
  if (!sid || !w || !mac || !/^\d+$/.test(w)) return null;
  const age = windowOf(now) - Number(w);
  if (age !== 0 && age !== 1) return null;
  return same(mac, b64url((await hmac(key, `qr:${sid}.${w}`)).slice(0, 16))) ? sid : null;
}
export async function matchCode(key: string, code: string, sessionIds: string[], now: number): Promise<string | null> {
  const c = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  for (const sid of sessionIds) for (const w of [windowOf(now), windowOf(now) - 1]) if (same(c, await shortCode(key, sid, w))) return sid;
  return null;
}
/** Distance in metres between two points. */
export function metres(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const r = Math.PI / 180, h = Math.sin(((bLat - aLat) * r) / 2) ** 2 + Math.cos(aLat * r) * Math.cos(bLat * r) * Math.sin(((bLng - aLng) * r) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.sqrt(h));
}
