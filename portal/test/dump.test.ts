import { expect, it } from "vitest";
import { orderDump } from "../shared/dump.ts";

it("puts a D1 export in an order that loads, without splitting text or triggers", () => {
  const row = `INSERT INTO "kid" ("id","note") VALUES(1,'it''s a; "test"\nINSERT INTO nothing;');`, trig = "CREATE TRIGGER t BEFORE DELETE ON kid BEGIN SELECT RAISE(ABORT, 'no; END; really'); END;";
  const s = orderDump(`PRAGMA defer_foreign_keys=TRUE;\nCREATE TABLE \`kid\` (id, FOREIGN KEY (\`p\`) REFERENCES \`parent\`(\`id\`));\n${row}\nCREATE TABLE parent (id);\nINSERT INTO "parent" ("id") VALUES(1);\n${trig}\nCREATE INDEX i ON kid (id);`);
  const at = (x: string) => { const i = s.indexOf(x); expect(i, x).toBeGreaterThan(-1); return i; };
  expect(at("CREATE TABLE parent")).toBeLessThan(at('INSERT INTO "parent"')); expect(at('INSERT INTO "parent"')).toBeLessThan(at(row)); expect(at(row)).toBeLessThan(at(trig));
  expect(() => orderDump("CREATE TABLE a (id);\nINSERT INTO a VALUES('cut o")).toThrow(/cut off/);
});
