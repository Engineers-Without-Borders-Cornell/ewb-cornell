import { drizzle } from "drizzle-orm/d1";
import type { BatchItem } from "drizzle-orm/batch";
import type { SQL } from "drizzle-orm";
import * as schema from "./schema.ts";

const open = (d1: D1Database) => drizzle(d1, { schema, casing: "snake_case" });
export type Db = ReturnType<typeof open>;
type Prepared = { stmt: D1PreparedStatement; fields?: unknown[]; getQuery(): { sql: string; params: unknown[] }; mapResult(r: unknown, batch?: boolean): unknown };

/**
 * D1 returns batched rows as objects, so two columns with the same name (a person's `name` and a subteam's `name`)
 * collapse into one and Drizzle then reads every later column from the wrong place. Numbering the columns of each
 * batched select prevents that. Single queries aren't affected.
 */
function numbered(d1: D1Database, q: { _prepare(): Prepared }): { _prepare(): Prepared } {
  return { _prepare() {
    const p = q._prepare(), { sql, params } = p.getQuery();
    if (!p.fields || !/^\s*select/i.test(sql)) return p;
    const wrapped = { sql: `with r(${p.fields.map((_, i) => `c${i}`).join()}) as (${sql}) select * from r`, params };
    return { stmt: d1.prepare(wrapped.sql), getQuery: () => wrapped, mapResult: (r, b) => p.mapResult(r, b) };
  } };
}
export function openDb(d1: D1Database): Db {
  const db = open(d1), batch = db.batch.bind(db) as (q: unknown) => Promise<unknown>;
  db.batch = ((qs: { _prepare(): Prepared }[]) => batch(qs.map((q) => numbered(d1, q)))) as unknown as Db["batch"];
  return db;
}
export type Stmt = BatchItem<"sqlite">;

/** One round trip and one transaction, and it counts as one query against the 50-per-request limit. */
export async function runAll(db: Db, stmts: (Stmt | null | undefined | false)[]) {
  const s = stmts.filter(Boolean) as Stmt[];
  if (s.length) await db.batch(s as [Stmt, ...Stmt[]]);
}

/** Raw SQL as a batch statement. Drizzle's own `db.run()` can't be batched when it has parameters. */
export function rawStmt(db: Db, query: SQL): Stmt {
  const q = (db as unknown as { dialect: { sqlToQuery(s: SQL): { sql: string; params: unknown[] } } }).dialect.sqlToQuery(query);
  const prepared = { stmt: db.$client.prepare(q.sql), getQuery: () => q, mapResult: (r: unknown) => r };
  return { _prepare: () => prepared } as unknown as Stmt;
}
