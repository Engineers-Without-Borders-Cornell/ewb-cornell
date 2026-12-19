// Makes a D1 export loadable, in place:   node scripts/order-dump.ts dump.sql
import { readFileSync, writeFileSync } from "node:fs";
import { orderDump, statements } from "../shared/dump.ts";
const file = process.argv[2]!, sql = orderDump(readFileSync(file, "utf8"));
if (!/CREATE TABLE.{0,20}\bpeople\b/.test(sql)) throw new Error("The export has no people table, so it looks incomplete.");
writeFileSync(file, sql);
console.log(`${statements(sql).length} statements, ready to load.`);
