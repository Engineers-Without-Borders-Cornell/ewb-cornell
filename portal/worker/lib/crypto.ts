const enc = new TextEncoder();
const keys = new Map<string, Promise<CryptoKey>>();
const key = (secret: string) => {
  // A missing key must stop everything, not quietly sign with an empty one.
  if (!secret || secret.length < 24) throw new Error("A signing key is missing or too short. See \"Secrets\" in the README.");
  let k = keys.get(secret);
  if (!k) keys.set(secret, (k = crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"])));
  return k;
};
export const b64url = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b as ArrayBuffer))).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
const unb64 = (s: string) => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

export const hmac = async (secret: string, msg: string) => new Uint8Array(await crypto.subtle.sign("HMAC", await key(secret), enc.encode(msg)));
export const sign = async (secret: string, msg: string) => `${msg}.${b64url(await hmac(secret, msg))}`;
/** Constant-time check. Returns the message, or null. */
export async function unsign(secret: string, signed: string | undefined): Promise<string | null> {
  const i = signed?.lastIndexOf(".") ?? -1;
  if (!signed || i < 1) return null;
  const msg = signed.slice(0, i);
  try { return (await crypto.subtle.verify("HMAC", await key(secret), unb64(signed.slice(i + 1)), enc.encode(msg))) ? msg : null; } catch { return null; }
}
export const sha256 = async (s: string) => b64url(await crypto.subtle.digest("SHA-256", enc.encode(s)));
export const randomToken = (bytes = 32) => b64url(crypto.getRandomValues(new Uint8Array(bytes)));

const A = "0123456789abcdefghjkmnpqrstvwxyz";
/** Sortable random ID: 9 characters of time, 12 random. */
export function newId(now = Date.now()): string {
  let t = "";
  for (let i = 0, n = now; i < 9; i++, n = Math.floor(n / 32)) t = A[n % 32] + t;
  return t + Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => A[b % 32]).join("");
}
