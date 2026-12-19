// Fails if anything outside worker/access reads the database tables directly. That folder is where permissions are enforced.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
const walk = (d) => readdirSync(d).flatMap((f) => { const p = join(d, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith(".ts") && !p.endsWith(".d.ts") ? [p] : []; });
const allowed = /^worker\/(access|db)\/|^worker\/lib\/notify\.ts$/;
const bad = walk("worker").filter((p) => !allowed.test(p) && /db\/(schema|index)|\.prepare\(|drizzle/.test(readFileSync(p, "utf8")));
if (bad.length) { console.error(`These files touch the database outside worker/access:\n  ${bad.join("\n  ")}`); process.exit(1); }
console.log("Access check passed.");
