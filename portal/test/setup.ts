import { applyD1Migrations, env } from "cloudflare:test";
import { beforeAll } from "vitest";
beforeAll(async () => { const e = env as unknown as { DB: D1Database; MIGRATIONS: Parameters<typeof applyD1Migrations>[1] }; await applyD1Migrations(e.DB, e.MIGRATIONS); });
