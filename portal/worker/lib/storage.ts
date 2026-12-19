import { PART_SIZE } from "../../shared/files.ts";
import type { Env } from "../env.ts";

export interface Stored { status: number; body: ReadableStream | null; headers: Record<string, string> }
/** Files go through this, so changing where they live touches only this file. */
export interface Storage {
  name: "r2" | "drive";
  begin(filename: string, mime: string, size: number): Promise<{ key: string; state: unknown }>;
  /** n starts at 0. Returns the state to save, and the final key on the last part. */
  part(key: string, state: unknown, n: number, data: ArrayBuffer, size: number, mime: string): Promise<{ key: string; state: unknown }>;
  get(key: string, range: string | null): Promise<Stored | null>;
  remove(key: string): Promise<void>;
}
const lastPart = (n: number, size: number) => (n + 1) * PART_SIZE >= size;

/* ---------- R2: local development, or production if the club ever adds a card ---------- */

type R2State = { uploadId: string; parts: R2UploadedPart[] };
const r2 = (bucket: R2Bucket): Storage => ({
  name: "r2",
  async begin(_f, mime) {
    const key = `files/${crypto.randomUUID()}`;
    const up = await bucket.createMultipartUpload(key, { httpMetadata: { contentType: mime } });
    return { key, state: { uploadId: up.uploadId, parts: [] } satisfies R2State };
  },
  async part(key, state, n, data, size) {
    const s = state as R2State, up = bucket.resumeMultipartUpload(key, s.uploadId);
    const done = await up.uploadPart(n + 1, data);
    const parts = [...s.parts.filter((p) => p.partNumber !== n + 1), { partNumber: done.partNumber, etag: done.etag }];
    if (lastPart(n, size)) await up.complete(parts.sort((a, b) => a.partNumber - b.partNumber));
    return { key, state: { ...s, parts } };
  },
  async get(key, range): Promise<Stored | null> {
    const o = await bucket.get(key, range ? { range: new Headers({ range }) } : {});
    if (!o) return null;
    const r = o.range as { offset?: number; length?: number } | undefined;
    if (!range || !r) return { status: 200, body: o.body, headers: { "content-length": String(o.size) } };
    const from = r.offset ?? 0, len = r.length ?? o.size - from;
    return { status: 206, body: o.body, headers: { "content-length": String(len), "content-range": `bytes ${from}-${from + len - 1}/${o.size}` } };
  },
  remove: (key) => bucket.delete(key),
});

/* ---------- The club's Google Drive: free, with no payment method ---------- */

let cached: { token: string; until: number; for: string } | null = null;
async function driveToken(env: Env): Promise<string> {
  if (cached && cached.until > Date.now() && cached.for === env.DRIVE_REFRESH_TOKEN) return cached.token;
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ client_id: env.DRIVE_CLIENT_ID!, client_secret: env.DRIVE_CLIENT_SECRET!, refresh_token: env.DRIVE_REFRESH_TOKEN!, grant_type: "refresh_token" }) });
  if (!r.ok) throw new Error(`Google Drive sign-in failed (${r.status}). The refresh token may need renewing; see the README.`);
  const j = (await r.json()) as { access_token: string; expires_in: number };
  cached = { token: j.access_token, until: Date.now() + (j.expires_in - 120) * 1000, for: env.DRIVE_REFRESH_TOKEN! };
  return cached.token;
}
const FILES = "https://www.googleapis.com/drive/v3/files";
const drive = (env: Env): Storage => {
  const auth = async () => ({ authorization: `Bearer ${await driveToken(env)}` });
  return {
    name: "drive",
    async begin(filename, mime, size) {
      const r = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id", {
        method: "POST", headers: { ...(await auth()), "content-type": "application/json", "x-upload-content-type": mime, "x-upload-content-length": String(size) },
        body: JSON.stringify({ name: filename, mimeType: mime, parents: env.DRIVE_FOLDER_ID ? [env.DRIVE_FOLDER_ID] : undefined, copyRequiresWriterPermission: true }),
      });
      await r.body?.cancel();
      const url = r.headers.get("location");
      if (!r.ok || !url) throw new Error(`Google Drive refused the upload (${r.status}).`);
      return { key: "", state: { url } };
    },
    async part(_key, state, n, data, size) {
      const from = n * PART_SIZE;
      const r = await fetch((state as { url: string }).url, { method: "PUT", headers: { "content-range": `bytes ${from}-${from + data.byteLength - 1}/${size}` }, body: data, redirect: "manual" });
      if (r.status === 308) { await r.body?.cancel(); return { key: "", state }; }
      if (!r.ok) { await r.body?.cancel(); throw new Error(`Google Drive rejected part ${n + 1} (${r.status}).`); }
      return { key: ((await r.json()) as { id: string }).id, state: null };
    },
    async get(key, range) {
      const r = await fetch(`${FILES}/${encodeURIComponent(key)}?alt=media`, { headers: { ...(await auth()), ...(range ? { range } : {}) } });
      if (r.status === 404) { await r.body?.cancel(); return null; }
      if (!r.ok && r.status !== 416) { await r.body?.cancel(); throw new Error(`Google Drive returned ${r.status}.`); }
      const headers: Record<string, string> = {};
      for (const h of ["content-length", "content-range"]) { const v = r.headers.get(h); if (v) headers[h] = v; }
      return { status: r.status, body: r.body, headers };
    },
    async remove(key) {
      if (!key) return;
      // Trash, not delete: it stays recoverable in Drive for 30 days.
      const r = await fetch(`${FILES}/${encodeURIComponent(key)}`, { method: "PATCH", headers: { ...(await auth()), "content-type": "application/json" }, body: JSON.stringify({ trashed: true }) });
      await r.body?.cancel();
    },
  };
};
export function storage(env: Env, name: "r2" | "drive" = env.STORAGE): Storage | null {
  if (name === "r2") return env.BUCKET ? r2(env.BUCKET) : null;
  return env.DRIVE_REFRESH_TOKEN && env.DRIVE_CLIENT_ID && env.DRIVE_CLIENT_SECRET ? drive(env) : null;
}
