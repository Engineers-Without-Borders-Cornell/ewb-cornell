// Local development: rebuilds the web app on save and runs the Worker at http://localhost:8787.
import { spawn, spawnSync } from "node:child_process";
const run = (cmd: string, args: string[]) => { if (spawnSync(cmd, args, { stdio: "inherit" }).status) process.exit(1); };
run("npx", ["vite", "build"]);
run("npm", ["run", "db:migrate"]);
const kids = [spawn("npx", ["vite", "build", "--watch"], { stdio: ["ignore", "ignore", "inherit"] }), spawn("npx", ["wrangler", "dev", "--port", "8787", "--test-scheduled"], { stdio: "inherit" })];
const stop = () => { for (const k of kids) k.kill(); process.exit(); };
process.on("SIGINT", stop).on("SIGTERM", stop);
kids[1]!.on("exit", stop);
