// Compare the schemas a pull request would publish with the ones its base branch publishes:
//   node tools/check-schemas.mjs <base>/dist/schemas dist/schemas
// Prints a Markdown report (the workflow adds it to the run's summary) and exits 1 when a schema
// changes in a breaking way without its version raised, or disappears (a game removed, or its id
// changed without listing the old one in the spec's formerIds). Compatible changes and new schemas
// pass. See tools/schema-compat.mjs for what counts as breaking.
import fs from "node:fs";
import path from "node:path";
import { breakingChanges, versionBumped } from "./schema-compat.mjs";

const [baseDir, headDir] = process.argv.slice(2);
const read = (dir) => (fs.existsSync(dir)
  ? Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith(".schema.json")).map((f) => [f, JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"))]))
  : {});
const base = read(baseDir);
const head = read(headDir);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Ids a game used to have, from its schema's x-former-ids: their old schema files may go.
const renamed = new Set(Object.values(head).flatMap((s) => (s["x-former-ids"] ?? []).map((id) => `character-${id}.schema.json`)));

const lines = [];
let failed = false;
for (const file of Object.keys({ ...base, ...head }).sort()) {
  const old = base[file], next = head[file];
  if (!old) { lines.push(`- \`${file}\`: new`); continue; }
  if (!next) {
    if (renamed.has(file)) lines.push(`- \`${file}\`: gone, its game renamed (listed in formerIds)`);
    else { failed = true; lines.push(`- \`${file}\`: **removed**. A game's id changed or it was removed; list an old id in the spec's \`formerIds\`.`); }
    continue;
  }
  if (same(old, next)) continue;
  const breaks = breakingChanges(old, next);
  if (!breaks.length) { lines.push(`- \`${file}\`: changed compatibly`); continue; }
  if (versionBumped(old, next)) { lines.push(`- \`${file}\`: breaking, with its version raised:`, ...breaks.map((b) => `  - ${b}`)); continue; }
  failed = true;
  lines.push(`- \`${file}\`: **breaking, version not raised**:`, ...breaks.map((b) => `  - ${b}`),
    "  - Raise the game's `version` in its spec (a renamed id needs an `[[updates]]` entry), the character file format, or the broadcast `VERSION`.");
}

console.log(["## Schema changes", "", lines.length ? lines.join("\n") : "No changes to the published schemas.", ""].join("\n"));
process.exit(failed ? 1 : 0);
