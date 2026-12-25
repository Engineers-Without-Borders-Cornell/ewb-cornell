// Sets up the weekly backup on GitHub. Safe to run again: it only fills in what's missing, and it never prints a key.
//   node scripts/backup-setup.ts <link to the shared drive>
// Needs the GitHub CLI and age (brew install gh age), and private/drive-secrets.json from `npm run drive:setup`.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";

const REPO = "Engineers-Without-Borders-Cornell/ewb-cornell", PORTAL = "https://ewb-portal.ewbcornell.workers.dev";
const KEY = "private/ewb-backup-key.txt", DRIVE = "private/drive-secrets.json";
const stop = (m: string): never => { console.error(`\n${m}`); process.exit(1); };
/** Runs a command quietly. `input` goes in through stdin, so a key never shows up in the list of running programs. */
const run = (cmd: string, args: string[], input?: string) => { const r = spawnSync(cmd, args, { encoding: "utf8", input }); return { ok: r.status === 0, out: (r.stdout ?? "").trim(), err: (r.stderr ?? "").trim() }; };
const must = (cmd: string, args: string[], input?: string) => { const r = run(cmd, args, input); return r.ok ? r.out : stop(`"${cmd} ${args.slice(0, 3).join(" ")}" failed: ${r.err}`); };
/** Lets the person answer the command's own questions. */
const ask = (cmd: string, args: string[]) => spawnSync(cmd, args, { stdio: "inherit" }).status === 0;

const driveId = process.argv[2]?.match(/0A[\w-]{17}/)?.[0] ?? stop("Usage: node scripts/backup-setup.ts <link to the shared drive>");
for (const [cmd, flag] of [["gh", "--version"], ["age-keygen", "--version"]] as const) if (!run(cmd, [flag]).ok) stop(`${cmd} isn't installed. Run: brew install gh age`);
if (!run("gh", ["auth", "status", "--hostname", "github.com"]).ok && !ask("gh", ["auth", "login", "--hostname", "github.com", "--web"])) stop("GitHub sign-in didn't finish. Run this again.");
if (must("gh", ["api", `repos/${REPO}`, "--jq", ".permissions.admin"]) !== "true") stop(`This GitHub account isn't an admin of ${REPO}. Run "gh auth login" with one that is.`);

const names = (what: "secret" | "variable") => new Set(must("gh", [what, "list", "--repo", REPO, "--json", "name", "--jq", ".[].name"]).split("\n").filter(Boolean));
const secrets = names("secret"), variables = names("variable");
const said = (name: string, was: boolean) => console.log(`${was ? "Already set" : "Set        "}  ${name}`);
const secret = (name: string, value: () => string) => { const was = secrets.has(name); if (!was) must("gh", ["secret", "set", name, "--repo", REPO], value()); said(name, was); };
const variable = (name: string, value: () => string) => { const was = variables.has(name); if (!was) must("gh", ["variable", "set", name, "--repo", REPO, "--body", value()]); said(name, was); };

for (const name of ["DRIVE_CLIENT_ID", "DRIVE_CLIENT_SECRET", "DRIVE_REFRESH_TOKEN"]) secret(name, () => {
  if (!existsSync(DRIVE)) stop(`${DRIVE} is missing. Run "npm run drive:setup" first; the README explains how.`);
  return (JSON.parse(readFileSync(DRIVE, "utf8")) as Record<string, string>)[name] || stop(`${DRIVE} has no ${name}.`);
});
secret("CLOUDFLARE_ACCOUNT_ID", () => {
  const ids = [...new Set(must("npx", ["wrangler", "whoami"]).match(/\b[0-9a-f]{32}\b/g) ?? [])];
  return ids.length === 1 ? ids[0]! : stop(ids.length ? "Wrangler can see more than one Cloudflare account. Sign in to only the club's (npx wrangler login), then run this again." : 'Run "npx wrangler login" with the club\'s account, then run this again.');
});
if (secrets.has("CLOUDFLARE_API_TOKEN")) said("CLOUDFLARE_API_TOKEN", true);
else {
  console.log("\nMake a Cloudflare token at https://dash.cloudflare.com/profile/api-tokens\n  Create Token > Create Custom Token > Permissions: Account, D1, Edit. Choose the club's account.\nPaste it below. It won't show as you paste.\n");
  if (!ask("gh", ["secret", "set", "CLOUDFLARE_API_TOKEN", "--repo", REPO])) stop("The Cloudflare token wasn't saved. Run this again.");
  said("CLOUDFLARE_API_TOKEN", false);
}
// The portal and GitHub need the same key. GitHub can't show the old one, so both get a new one. Nothing else uses it.
secret("OPS_KEY", () => { const k = randomBytes(32).toString("hex"); must("npx", ["wrangler", "secret", "put", "OPS_KEY", "--env", "production"], k); return k; });
variable("PORTAL_URL", () => PORTAL);
variable("SHARED_DRIVE_ID", () => driveId);
// Last, because this is what switches the backup on.
variable("BACKUP_PUBLIC_KEY", () => {
  if (!existsSync(KEY)) must("age-keygen", ["-o", KEY]);
  return readFileSync(KEY, "utf8").match(/age1[0-9a-z]+/)?.[0] ?? stop(`${KEY} doesn't look like an age key.`);
});

must("gh", ["workflow", "run", "portal-backup.yml", "--repo", REPO]);
console.log(`\nThe first backup is running: https://github.com/${REPO}/actions/workflows/portal-backup.yml`);
if (existsSync(KEY)) console.log(`\nIMPORTANT: put portal/${KEY} in E-Board's password manager now, then delete it from this computer. Without it, no backup can ever be opened.`);
if (existsSync(DRIVE)) console.log(`Once the backup shows a green tick, delete portal/${DRIVE} too.`);
