import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { breakingChanges, versionBumped } from "../tools/schema-compat.mjs";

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
  // A renamed id is breaking even where extra keys are allowed: readers look for the old name.
  const open = { properties: { bennies: { type: "integer" } }, additionalProperties: { type: "integer" } };
  assert.ok(breakingChanges(open, { properties: { benny: { type: "integer" } }, additionalProperties: { type: "integer" } }).some((m) => /bennies removed/.test(m)));
});

test("a breaking change passes only with a version raised", () => {
  const v1 = { "x-sheet-version": 1, properties: { a: {} }, additionalProperties: false };
  const v1b = { "x-sheet-version": 1, properties: {}, additionalProperties: false };
  const v2 = { "x-sheet-version": 2, properties: {}, additionalProperties: false };
  assert.equal(versionBumped(v1, v1b), false);
  assert.equal(versionBumped(v1, v2), true);
  assert.equal(versionBumped({ properties: { version: { const: 1 } } }, { properties: { version: { const: 2 } } }), true);
});

test("the pull request check: fails on an unversioned break or a removed schema, passes otherwise", () => {
  const tool = fileURLToPath(new URL("../tools/check-schemas.mjs", import.meta.url));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "schemas-"));
  const dir = (name, files) => {
    const d = path.join(tmp, name);
    fs.mkdirSync(d);
    for (const [f, s] of Object.entries(files)) fs.writeFileSync(path.join(d, f), JSON.stringify(s));
    return d;
  };
  const run = (a, b) => { try { return { ok: true, out: execFileSync("node", [tool, a, b], { encoding: "utf8" }) }; } catch (e) { return { ok: false, out: e.stdout }; } };
  const v1 = { "x-sheet-version": 1, properties: { trackers: { properties: { bennies: {} } } } };
  const base = dir("base", { "character-dl.schema.json": v1 });
  assert.equal(run(base, dir("same", { "character-dl.schema.json": v1 })).ok, true);
  const renamed = { "x-sheet-version": 1, properties: { trackers: { properties: { benny: {} } } } };
  const r = run(base, dir("break", { "character-dl.schema.json": renamed }));
  assert.equal(r.ok, false);
  assert.match(r.out, /bennies removed/);
  assert.equal(run(base, dir("bumped", { "character-dl.schema.json": { ...renamed, "x-sheet-version": 2 } })).ok, true);
  assert.equal(run(base, dir("added", { "character-dl.schema.json": { ...v1, properties: { ...v1.properties, x: {} } }, "character-new.schema.json": {} })).ok, true);
  assert.equal(run(base, dir("gone", {})).ok, false);
  assert.equal(run(base, dir("moved", { "character-dl2.schema.json": { ...v1, "x-former-ids": ["dl"] } })).ok, true);
  fs.rmSync(tmp, { recursive: true });
});
