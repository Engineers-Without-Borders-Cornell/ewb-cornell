// Connects the club's Google Drive. Run it signed in as the club's Google account:   npm run drive:setup -- <downloaded client JSON>
// It creates two folders ("EWB Portal Files" and "EWB Portal Backups") and saves the keys to private/drive-secrets.json, which git ignores.
// It asks for drive.file only, so the portal can never see anything else in the club's Drive.
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";

const path = process.argv[2];
if (!path) { console.error("Usage: npm run drive:setup -- <client JSON downloaded from Google Cloud, type Desktop app>"); process.exit(1); }
const client = JSON.parse(readFileSync(path, "utf8")).installed as { client_id: string; client_secret: string } | undefined;
if (!client) { console.error("That file isn't for a Desktop app client. Create one of that type in Google Cloud."); process.exit(1); }

const b64 = (b: Buffer) => b.toString("base64url"), state = b64(randomBytes(24)), verifier = b64(randomBytes(48));
const fail = (m: string): never => { console.error(m); process.exit(1); };
let redirect = "";
const server = createServer(async (req, res) => {
  const q = new URL(req.url!, redirect).searchParams;
  if (q.get("state") !== state) { res.writeHead(404).end(); return; }
  const code = q.get("code");
  res.writeHead(200, { "content-type": "text/plain" }).end(code ? "Done. You can close this tab and go back to the terminal." : "Google didn't grant access. Run the command again.");
  server.close();
  if (!code) fail("Google didn't grant access.");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ code: code!, client_id: client.client_id, client_secret: client.client_secret, redirect_uri: redirect, grant_type: "authorization_code", code_verifier: verifier }) });
  const t = (await r.json()) as { access_token?: string; refresh_token?: string; scope?: string; error_description?: string };
  if (!t.access_token || !t.refresh_token) fail(`Google refused: ${t.error_description ?? r.status}`);
  if (!t.scope?.includes("drive.file")) fail("The Drive box on Google's page wasn't ticked. Run the command again and tick it.");
  const folder = async (name: string) => {
    const f = await fetch("https://www.googleapis.com/drive/v3/files?fields=id", { method: "POST", headers: { authorization: `Bearer ${t.access_token}`, "content-type": "application/json" }, body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder" }) });
    if (!f.ok) fail(`Couldn't create the "${name}" folder (${f.status}). Is the Google Drive API turned on for this project?`);
    return ((await f.json()) as { id: string }).id;
  };
  const files = await folder("EWB Portal Files"); await folder("EWB Portal Backups");
  mkdirSync("private", { recursive: true });
  writeFileSync("private/drive-secrets.json", JSON.stringify({ DRIVE_CLIENT_ID: client.client_id, DRIVE_CLIENT_SECRET: client.client_secret, DRIVE_REFRESH_TOKEN: t.refresh_token, DRIVE_FOLDER_ID: files }, null, 2), { mode: 0o600 });
  console.log("\nConnected. Keys saved to private/drive-secrets.json. The README says where they go next. Delete the file afterward.");
  process.exit(0);
}).listen(0, "127.0.0.1", () => {
  redirect = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  console.log("Open this link in a browser signed in as the club's Google account (not your own):\n\n" + "https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({ client_id: client.client_id, redirect_uri: redirect, response_type: "code", scope: "https://www.googleapis.com/auth/drive.file", access_type: "offline", prompt: "consent", state, code_challenge: b64(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256" }));
});
