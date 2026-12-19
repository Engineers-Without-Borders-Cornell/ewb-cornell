// Gives someone portal admin access. Needed once, for the first admin; after that, admins add others in the app.
//   npm run admin -- abc123 "Full Name" [--remote]
import { insert, isRemote, run } from "./d1.ts";
const [netid, name] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!netid || !name || !/^[a-z]{2,4}\d{1,5}$/.test(netid)) { console.error('Usage: npm run admin -- <netid> "<full name>" [--remote]'); process.exit(1); }
const id = `p${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;
run(insert("people", [{ id, netid, loginEmail: `${netid}@cornell.edu`, name }], " ON CONFLICT (netid) DO NOTHING")
  + `INSERT INTO admin_grants (person_id, granted_by, at) SELECT id, 'setup script', ${Date.now()} FROM people WHERE netid = '${netid}' ON CONFLICT DO NOTHING;`);
console.log(`${name} (${netid}) is now an admin on the ${isRemote ? "live" : "local"} portal.`);
