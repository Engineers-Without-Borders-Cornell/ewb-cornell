// Puts the folders the beginning-of-semester form points to into the active semester, the same as Member info > Form links.
//   npm run form-links -- private/form-links.json [--remote]
// Keep the file in private/, which git ignores: this repository is public and those folders aren't.
import { readFileSync } from "node:fs";
import { FormLinks } from "../shared/forms.ts";
import { isRemote, run } from "./d1.ts";

const file = process.argv.slice(2).find((a) => !a.startsWith("--"));
if (!file) { console.error("Usage: npm run form-links -- private/form-links.json [--remote]"); process.exit(1); }
const links = FormLinks.parse(JSON.parse(readFileSync(file, "utf8"))), q = (s: string) => `'${s.replaceAll("'", "''")}'`, json = q(JSON.stringify(links));
run(`insert into audit_log (id, semester_id, actor_person_id, actor_name, action, entity_type, entity_id, before, after, at) select ${q(`a${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`)}, id, 'setup', 'Setup script', 'form.links', 'semester', id, json_extract(settings, '$.formLinks'), ${json}, ${Date.now()} from semesters where status = 'active';
update semesters set settings = json_set(settings, '$.formLinks', json(${json})) where status = 'active';`);
console.log(`The ${isRemote ? "live" : "local"} form links are saved.`);
