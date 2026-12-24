import { QueryClient, useMutation, useQuery } from "@tanstack/react-query";
import { MAX_FILE } from "@shared/files.ts";
import { toast } from "./ui.tsx";

export class ApiError extends Error { constructor(public status: number, message: string, public body: Record<string, unknown> = {}) { super(message); } }
export async function api<T = unknown>(path: string, init: { method?: string; body?: unknown; raw?: Blob } = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api${path}`, { method: init.method ?? (init.body !== undefined ? "POST" : "GET"), headers: { "x-ewb": "1", ...(init.body !== undefined ? { "content-type": "application/json" } : {}) }, body: init.raw ?? (init.body === undefined ? undefined : JSON.stringify(init.body)) });
  } catch { throw new ApiError(0, "You seem to be offline. Check your connection and try again."); }
  const data = await r.json().catch(() => ({})) as Record<string, unknown>;
  if (!r.ok) throw new ApiError(r.status, typeof data.error === "string" ? data.error : "Something went wrong. Try again.", data);
  return data as T;
}
export const client = new QueryClient({ defaultOptions: { queries: { staleTime: 15_000, gcTime: 30 * 60_000, retry: (n, e) => n < 2 && !(e instanceof ApiError && e.status >= 400 && e.status < 500), refetchOnWindowFocus: true } } });
export const useApi = <T>(path: string | null, every?: number) => useQuery<T, ApiError>({ queryKey: [path], queryFn: () => api<T>(path!), enabled: !!path, refetchInterval: every });
/** Starts loading something before the page that needs it opens. */
export const prefetch = (path: string) => void client.prefetchQuery({ queryKey: [path], queryFn: () => api(path) });
/** Sends a change, refreshes what's on screen, and says what happened. */
export function useSend<V = void>(fn: (v: V) => Promise<unknown>, done?: string | ((r: never) => string | void)) {
  return useMutation<unknown, ApiError, V>({
    mutationFn: fn,
    onSuccess: async (r) => { await client.invalidateQueries(); const m = typeof done === "function" ? done(r as never) : done; if (m) toast(m); },
    onError: (e) => toast(e.message, true),
  });
}

export interface Uploaded { fileId: string; filename: string; mime: string; size: number }
/** Sends a file in 10 MB parts. A dropped connection retries the part, not the whole file. */
export async function upload(file: File, progress: (share: number) => void): Promise<Uploaded> {
  if (file.size > MAX_FILE) throw new ApiError(413, "Files can be up to 100 MB. Share a Google Drive link for anything bigger.");
  const u = await api<{ id: string; partSize: number; parts: number }>("/uploads", { body: { filename: file.name, size: file.size } });
  for (let n = 0; n < u.parts; n++) {
    for (let tries = 0; ; tries++) {
      try { await api(`/uploads/${u.id}/parts/${n}`, { method: "PUT", raw: file.slice(n * u.partSize, (n + 1) * u.partSize) }); break; }
      catch (e) { if (tries >= 4 || (e instanceof ApiError && e.status >= 400 && e.status < 500)) throw e; await new Promise((r) => setTimeout(r, 1000 * 2 ** tries)); }
    }
    progress((n + 1) / u.parts);
  }
  return { fileId: u.id, filename: file.name, mime: file.type, size: file.size };
}
export function download(name: string, data: Blob | string) {
  const url = URL.createObjectURL(typeof data === "string" ? new Blob([data], { type: "text/csv" }) : data), a = document.createElement("a");
  a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
