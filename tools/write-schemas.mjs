// npm run schemas: write the schemas the specs generate into schemas/ (committed), the snapshot the
// compatibility check compares against (tests/schema-snapshot.test.js). Run it after a change to a
// spec, the character file layout or the broadcast format, and commit the result with it.
import fs from "node:fs";
import path from "node:path";
import { generatedSchemas } from "./schemas.mjs";

const dir = path.resolve(import.meta.dirname, "..", "schemas");
fs.mkdirSync(dir, { recursive: true });
const files = generatedSchemas();
for (const f of fs.readdirSync(dir)) if (f.endsWith(".schema.json") && !(f in files)) fs.rmSync(path.join(dir, f));
for (const [name, schema] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), JSON.stringify(schema, null, 2) + "\n");
console.log(`Wrote ${Object.keys(files).length} schemas to schemas/`);
