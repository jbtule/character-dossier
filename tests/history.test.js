import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { snapshot, diff, record, undo, redo, canUndo, describe } from "../src/history.js";
import { blankCharacter } from "../src/engine/sheet.js";
import { loadSpecFile } from "../tools/spec-file.mjs";

const spec = loadSpecFile(fileURLToPath(new URL("../systems/deadlands/system.toml", import.meta.url)));
const base = () => {
  const c = blankCharacter(spec);
  c.name = "Otto";
  c.lists.weapons = [{ name: "Colt Army", shots: 6 }];
  return c;
};

test("diff finds a bumped skill and describes it in dice", () => {
  const c = base();
  const before = snapshot(c);
  const skill = spec.skills[0];
  c.skills[skill.id] = 3;
  const [e] = diff(before, snapshot(c));
  assert.deepEqual(e.path, ["skills", skill.id]);
  assert.equal(describe(spec, e, c), `${skill.label}: d4 → d8`); // core skills start at d4
});

test("list edits, adds and removals are described and undone", () => {
  const c = base();
  let h = [];
  let snap = snapshot(c);
  const step = (fn, t) => { fn(); h = record(h, diff(snap, (snap = snapshot(c))), t); };
  step(() => (c.lists.weapons[0].shots = 5), 0);
  assert.match(describe(spec, h.at(-1), c), /Colt Army: .*6 → 5/);
  step(() => c.lists.weapons.push({ name: "Knife" }), 100000);
  step(() => c.lists.weapons.splice(0, 1), 200000);
  assert.match(describe(spec, h.at(-1), c), /removed Colt Army/);
  const undone = [];
  const back = () => { const r = undo(c, h); h = r.history; undone.push(r.entry); };
  back();
  assert.equal(c.lists.weapons[0].name, "Colt Army");
  back();
  assert.equal(c.lists.weapons.length, 1);
  back();
  assert.equal(c.lists.weapons[0].shots, 6);
  assert.equal(canUndo(h), false);
  // Redo puts them back, last undone first, in time order
  while (undone.length) h = redo(c, h, undone.pop());
  assert.deepEqual(c.lists.weapons.map((w) => w.name), ["Knife"]);
  assert.deepEqual(h.map((e) => e.t), [0, 100000, 200000]);
});

test("typing in one field merges into one entry; typing it back drops it", () => {
  const c = base();
  let h = [], snap = snapshot(c);
  for (const [v, t] of [["Ott", 0], ["Otto K", 1000], ["Otto Kessel", 2000]]) { c.name = v; h = record(h, diff(snap, (snap = snapshot(c))), t); }
  assert.equal(h.length, 1);
  assert.equal(describe(spec, h[0], c), `${spec.fields.name?.label ?? "name"}: Otto → Otto Kessel`);
  c.name = "Otto"; h = record(h, diff(snap, (snap = snapshot(c))), 3000);
  assert.equal(h.length, 0);
});

test("portrait changes are noted but not undoable, and history is capped", () => {
  const c = base();
  const before = snapshot(c);
  c.portrait = "data:image/png;base64," + "A".repeat(5000);
  const after = snapshot(c);
  assert.ok(after.portrait.length < 60);
  const h = record([], diff(before, after));
  assert.equal(describe(spec, h[0], c), "Portrait added");
  assert.equal(canUndo(h), false);
  const many = record([], Array.from({ length: 150 }, (_, i) => ({ kind: "set", path: ["f" + i], old: 0, new: 1 })));
  assert.equal(many.length, 100);
});

test("style changes read in plain words", () => {
  assert.equal(describe(spec, { kind: "set", path: ["theme"], old: null, new: "fantasy" }), "Theme: game default → Fantasy");
  assert.equal(describe(spec, { kind: "set", path: ["mode"], old: "dark", new: null }), "Light or dark: dark → match device");
  assert.equal(describe(spec, { kind: "set", path: ["color"], old: "#123456", new: null }), "Highlight color reset to the theme's");
});
