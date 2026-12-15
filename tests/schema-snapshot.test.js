// The schemas we publish are a contract: what Export writes, what Import reads, what Broadcast JSON
// sends. schemas/ holds the last ones committed. A change that would reject a document the committed
// schema accepted is breaking, and needs its version to go up: the game's `version` (its sheet), the
// character file `format`, or the broadcast `version`. Any change at all needs `npm run schemas` to
// update the snapshot, so it shows in the pull request's diff.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { generatedSchemas } from "../tools/schemas.mjs";
import { breakingChanges, versionBumped } from "../tools/schema-compat.mjs";

const dir = new URL("../schemas/", import.meta.url);
const committed = Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith(".schema.json")).map((f) => [f, JSON.parse(fs.readFileSync(new URL(f, dir), "utf8"))]));
const generated = generatedSchemas();
const UPDATE = "run `npm run schemas` and commit schemas/ with the change.";

test("no published schema has disappeared (a game removed or renamed)", () => {
  const gone = Object.keys(committed).filter((f) => !(f in generated));
  assert.deepEqual(gone, [], `${gone.join(", ")} would no longer be published: a game's id changed or it was removed. If that's intended (list the old id in the spec's formerIds), ${UPDATE}`);
});

for (const [file, next] of Object.entries(generated)) {
  test(`${file}: matches the committed snapshot, or changes compatibly`, () => {
    const old = committed[file];
    assert.ok(old, `${file} is new: ${UPDATE}`);
    if (JSON.stringify(old) === JSON.stringify(next)) return;
    const breaks = breakingChanges(old, next);
    if (breaks.length && !versionBumped(old, next)) {
      assert.fail(`${file} changed in a way that breaks files written for the published schema:\n  ${breaks.join("\n  ")}\n` +
        "Raise the version: the game's `version` in its spec (with an [[updates]] entry for a renamed id), " +
        "the character file format, or the broadcast VERSION. Then " + UPDATE);
    }
    assert.fail(`${file} changed${breaks.length ? " (breaking, with its version raised)" : " compatibly"}: ${UPDATE}`);
  });
}

test("the compatibility check: additions pass; removals, narrowing and tightening break", () => {
  const base = {
    type: "object", required: ["a"], additionalProperties: false,
    properties: { a: { type: "string" }, n: { type: ["number", "null"], minimum: 0, maximum: 10 }, e: { enum: ["x", "y"] } },
  };
  const clone = () => structuredClone(base);
  assert.deepEqual(breakingChanges(base, clone()), []);
  const added = clone(); added.properties.b = { type: "string" };
  assert.deepEqual(breakingChanges(base, added), []);
  const looser = clone(); looser.properties.n.maximum = 20; looser.properties.e.enum.push("z");
  assert.deepEqual(breakingChanges(base, looser), []);
  const removed = clone(); delete removed.properties.a;
  assert.ok(breakingChanges(base, removed).some((m) => /property a removed/.test(m)));
  const narrowed = clone(); narrowed.properties.n.type = "number";
  assert.ok(breakingChanges(base, narrowed).some((m) => /no longer accepts null/.test(m)));
  const tighter = clone(); tighter.properties.n.maximum = 5;
  assert.ok(breakingChanges(base, tighter).some((m) => /maximum 10 → 5/.test(m)));
  const dropped = clone(); dropped.properties.e.enum = ["x"];
  assert.ok(breakingChanges(base, dropped).some((m) => /no longer allows "y"/.test(m)));
  const required = clone(); required.required.push("n");
  assert.ok(breakingChanges(base, required).some((m) => /now requires n/.test(m)));
});

test("a breaking change passes only with a version raised", () => {
  const v1 = { "x-sheet-version": 1, properties: { a: {} }, additionalProperties: false };
  const v1b = { "x-sheet-version": 1, properties: {}, additionalProperties: false };
  const v2 = { "x-sheet-version": 2, properties: {}, additionalProperties: false };
  assert.equal(versionBumped(v1, v1b), false);
  assert.equal(versionBumped(v1, v2), true);
  assert.equal(versionBumped({ properties: { version: { const: 1 } } }, { properties: { version: { const: 2 } } }), true);
});
