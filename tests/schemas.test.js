import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Ajv from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { loadSpecFile, findSpecFile } from "../tools/spec-file.mjs";
import { characterSchema, broadcastSchema, schemaDocs } from "../tools/schemas.mjs";
import { normalizeCharacter, blankCharacter } from "../src/engine/sheet.js";
import { cleanCharacter } from "../src/engine/character.js";
import { roll } from "../src/engine/dice.js";
import { rollEvent, statusEvent } from "../src/broadcast.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const specs = fs.readdirSync(path.join(root, "systems")).map((id) => findSpecFile(path.join(root, "systems", id))).filter(Boolean).map(loadSpecFile);
const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
// A fresh validator per schema: Ajv caches schemas by $id, and the tests build the same ones twice.
const compile = (schema) => {
  const a = new Ajv({ allErrors: true, strict: false });
  addFormats(a);
  return a.compile(schema);
};
const check = (schema, data) => {
  const v = compile(schema);
  assert.ok(v(data), ajv.errorsText(v.errors, { separator: "\n" }));
};
const fixture = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), "utf8"));
const script = (...v) => { let i = 0; return () => v[i++] ?? 0; };

test("every game's character schema is valid JSON Schema and fits a new character", () => {
  for (const spec of specs) {
    const schema = characterSchema(spec, "https://example.com/");
    assert.ok(ajv.validateSchema(schema), `${spec.id}: ${ajv.errorsText(ajv.errors)}`);
    assert.equal(schema.$id, `https://example.com/schemas/character-${spec.id}.schema.json`);
    // What Export writes for a new character: a blank one, cleaned.
    check(schema, cleanCharacter(spec, blankCharacter(spec)));
  }
});

test("real characters as Export writes them fit their game's schema", () => {
  const byId = Object.fromEntries(specs.map((s) => [s.id, s]));
  for (const [file, id] of [["deadlands-character.json", "deadlands"], ["sample-character.json", "eote"]]) {
    const ch = normalizeCharacter(byId[id], fixture(file));
    check(characterSchema(byId[id]), JSON.parse(JSON.stringify(ch)));
  }
});

test("the schema catches a wrong game, a skill over its max and an unknown top-level key", () => {
  const dl = specs.find((s) => s.id === "deadlands");
  const v = compile(characterSchema(dl));
  const ok = cleanCharacter(dl, blankCharacter(dl));
  assert.equal(v(ok), true);
  assert.equal(v({ ...ok, system: "eote" }), false);
  assert.equal(v({ ...ok, skills: { shooting: 9 } }), false);
  assert.equal(v({ ...ok, hacked: 1 }), false);
});

test("broadcast events, roll and status, fit the broadcast schema", () => {
  const schema = broadcastSchema("https://example.com/");
  assert.ok(ajv.validateSchema(schema), ajv.errorsText(ajv.errors));
  const ctx = { characterId: "c-1", appVersion: "v-test", seq: 1 };
  for (const spec of specs) {
    const ch = cleanCharacter(spec, blankCharacter(spec));
    const pool = Object.keys(spec.dice ?? {}).filter((d) => spec.dice[d].sides || spec.dice[d].faces).slice(0, 2);
    if (pool.length) check(schema, JSON.parse(JSON.stringify(rollEvent(spec, ch, roll(spec, pool, script(0, 1, 0, 0)), { ...ctx, rollId: "r", revision: 1 }))));
    check(schema, JSON.parse(JSON.stringify(statusEvent(spec, ch, ctx))));
  }
  // An event missing its envelope doesn't fit.
  assert.equal(compile(schema)({ event: "roll", roll: {} }), false);
});

test("the reference page lists every game and links its schema", () => {
  const html = schemaDocs(specs, "https://example.com/");
  for (const spec of specs) assert.match(html, new RegExp(`character-${spec.id}\\.schema\\.json`));
  assert.match(html, /broadcast\.schema\.json/);
});

test("a character saved under a game's former id opens as its current one", () => {
  const dh = specs.find((s) => s.id === "daggerheart-compatible");
  assert.deepEqual(dh.formerIds, ["daggerheart"]);
  const old = { format: 2, system: "daggerheart", fields: { name: "John" } };
  const ch = normalizeCharacter(dh, old);
  assert.equal(ch.system, "daggerheart-compatible");
  assert.equal(ch.fields.name, "John");
  check(characterSchema(dh), JSON.parse(JSON.stringify(ch)));
});

test("Export points the file at its schema with $schema first; Import drops it", async () => {
  const { exportedCharacter } = await import("../src/engine/character.js");
  const dl = specs.find((s) => s.id === "deadlands");
  const ch = cleanCharacter(dl, blankCharacter(dl));
  const out = exportedCharacter(ch, "https://tools.tuley.name/character-dossier/");
  assert.equal(Object.keys(out)[0], "$schema");
  assert.equal(out.$schema, "https://tools.tuley.name/character-dossier/schemas/character-deadlands.schema.json");
  check(characterSchema(dl, "https://tools.tuley.name/character-dossier/"), JSON.parse(JSON.stringify(out)));
  assert.equal(exportedCharacter(ch, ""), ch); // a local build: no address to point at
  // Reading it back: the pointer isn't kept, and a format-1 file's "$schema" isn't taken for a field.
  assert.equal("$schema" in normalizeCharacter(dl, out), false);
  const v1 = normalizeCharacter(dl, { system: "deadlands", $schema: "x", name: "Otto" });
  assert.equal("$schema" in v1, false);
  assert.equal("$schema" in v1.fields, false);
  assert.equal(v1.fields.name, "Otto");
});
