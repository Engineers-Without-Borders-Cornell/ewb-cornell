import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll } from "vitest";
// Tests never reach the real website. One that needs it puts its own page here.
const real = globalThis.fetch;
globalThis.fetch = (async (u: RequestInfo | URL, i?: RequestInit) => (String(u).startsWith("https://ewbcornell.org/") ? new Response("", { status: 503 }) : real(u, i))) as typeof fetch;
beforeAll(async () => { const e = env as unknown as { DB: D1Database; MIGRATIONS: Parameters<typeof applyD1Migrations>[1] }; await applyD1Migrations(e.DB, e.MIGRATIONS); });
