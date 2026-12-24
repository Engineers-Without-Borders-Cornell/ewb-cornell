/** Keeps a draft in this browser, pictures included. Browsers that don't allow it, such as in private mode, simply don't keep one. */
const open = () => new Promise<IDBDatabase>((done, fail) => { const r = indexedDB.open("ewb-drafts", 1); r.onupgradeneeded = () => r.result.createObjectStore("drafts"); r.onsuccess = () => done(r.result); r.onerror = () => fail(r.error); });
const run = async <T,>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>) => { const db = await open(); try { return await new Promise<T>((done, fail) => { const r = f(db.transaction("drafts", mode).objectStore("drafts")); r.onsuccess = () => done(r.result); r.onerror = () => fail(r.error); }); } finally { db.close(); } };
export const keep = (key: string, value: unknown) => run("readwrite", (s) => s.put(value, key)).then(() => true, () => false);
export const kept = <T,>(key: string) => run<T | undefined>("readonly", (s) => s.get(key) as IDBRequest<T | undefined>).catch(() => undefined);
