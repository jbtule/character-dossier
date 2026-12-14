import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { blankCharacter, normalizeCharacter, computeSheet } from "../src/engine/sheet.js";
import { FORMAT, APP_KEYS, upgradeLayout, characterName } from "../src/engine/character.js";
import { renderSheet, miniSummary } from "../src/render.js";
import { describe as describeChange, undo } from "../src/history.js";
import { loadSpecFile } from "../tools/spec-file.mjs";

const spec = (id) => loadSpecFile(fileURLToPath(new URL(`../systems/${id}/system.toml`, import.meta.url)));
const deadlands = spec("deadlands");
const load = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url), "utf8"));

test("a new character uses format 2: the game's fields in their own object", () => {
  const c = blankCharacter(deadlands);
  assert.equal(c.format, FORMAT);
  assert.equal(c.system, "deadlands");
  assert.equal(c.systemVersion, 1);
  assert.deepEqual(Object.keys(c.fields).sort(), Object.keys(deadlands.fields).sort());
  for (const k of Object.keys(c)) assert.ok(APP_KEYS.has(k), `${k} is an app key`);
});

test("format 1 files (fields at the top level) upgrade on read", () => {
  const old = load("./fixtures/deadlands-character.json");
  assert.equal(old.format, undefined);
  const c = normalizeCharacter(deadlands, old);
  assert.equal(c.format, 2);
  assert.equal(c.fields.name, old.name);
  assert.equal(c.name, undefined);
  assert.equal(characterName(old), old.name); // the Characters list reads either layout
  assert.equal(characterName(c), old.name);
  // A field the spec no longer has is kept in `fields`, not lost
  assert.equal(upgradeLayout({ system: "x", oldThing: "keep me" }).fields.oldThing, "keep me");
  // Reading twice changes nothing
  assert.deepEqual(normalizeCharacter(deadlands, c), c);
});

test("a game's field can be named like an app key without clashing", () => {
  const s = { ...deadlands, fields: { ...deadlands.fields, color: { label: "Eye color", type: "text" } } };
  const c = normalizeCharacter(s, { format: 2, system: "deadlands", fields: { color: "green" }, color: "#8a2b1d" });
  assert.equal(c.fields.color, "green");
  assert.equal(c.color, "#8a2b1d");
});

test("a spec's updates apply to older characters, once, in order", () => {
  const s = {
    ...deadlands,
    version: 3,
    fields: { ...Object.fromEntries(Object.entries(deadlands.fields).filter(([k]) => k !== "toughBonus")), toughnessBonus: { label: "Toughness bonus", type: "number" } },
    updates: [
      { version: 2, rename: { "fields.toughBonus": "fields.toughnessBonus", "skills.weirdScience": "skills.science2" } },
      { version: 3, rename: { "lists.gear.weight": "lists.gear.wt" } },
    ],
  };
  const v1 = { system: "deadlands", toughBonus: 2, skills: { weirdScience: 4 }, careerSkills: ["weirdScience"], lists: { gear: [{ name: "Rope", weight: 15 }] } };
  const c = normalizeCharacter(s, v1);
  assert.equal(c.systemVersion, 3);
  assert.equal(c.fields.toughnessBonus, 2);
  assert.equal(c.fields.toughBonus, undefined);
  assert.deepEqual(c.skills, { science2: 4 });
  assert.deepEqual(c.careerSkills, ["science2"]);
  assert.deepEqual(c.lists.gear[0], { name: "Rope", wt: 15 });
  // Already at version 2: only update 3 applies
  const c2 = normalizeCharacter(s, { format: 2, system: "deadlands", systemVersion: 2, fields: { toughBonus: 9 }, lists: { gear: [{ name: "Rope", weight: 1 }] } });
  assert.equal(c2.fields.toughBonus, 9);
  assert.deepEqual(c2.lists.gear[0], { name: "Rope", wt: 1 });
});

test("malformed files are cleaned up before anything draws them", () => {
  const cases = {
    "a list that's a string": { lists: { gear: "rope" } },
    "a null list item": { lists: { gear: [null, { name: "Rope", weight: "15" }] } },
    "characteristics null": { characteristics: null },
    "skills as an array": { skills: [1, 2] },
    "trackers null": { trackers: null },
    "a number for a name": { name: 42 },
    "lists null": { lists: null },
    "a bad portrait": { portrait: "https://example.com/x.png" },
    "nested junk in fields": { fields: { name: { evil: true } }, format: 2 },
  };
  for (const [label, data] of Object.entries(cases)) {
    const c = normalizeCharacter(deadlands, { system: "deadlands", ...data });
    computeSheet(deadlands, c);
    renderSheet({ spec: deadlands, character: c, shown: new Set() });
    miniSummary({ spec: deadlands, character: c });
    assert.ok(Array.isArray(c.lists.gear), label);
  }
  const c = normalizeCharacter(deadlands, { system: "deadlands", name: 42, lists: { gear: [null, { name: "Rope", weight: "15", worn: "yes" }] }, skills: { shooting: "3", fighting: -1 }, portrait: "javascript:x" });
  assert.equal(c.fields.name, "42");
  assert.deepEqual(c.lists.gear, [{ name: "Rope", weight: 15, worn: false }]);
  assert.deepEqual(c.skills, { shooting: 3 });
  assert.equal(c.portrait, undefined);
  assert.throws(() => normalizeCharacter(deadlands, null), /isn't a character/);
  assert.throws(() => normalizeCharacter(deadlands, [1, 2]), /isn't a character/);
});

test("change history from before format 2 still reads and undoes", () => {
  const c = normalizeCharacter(deadlands, { system: "deadlands", name: "Otto" });
  const old = { kind: "set", path: ["name"], old: "", new: "Otto", t: 1 };
  assert.equal(describeChange(deadlands, old, c), "Name: — → Otto");
  undo(c, [old]);
  assert.equal(c.fields.name, "");
});
