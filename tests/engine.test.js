import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  blankCharacter, normalizeCharacter, computeSheet, evaluateInSheet, trackerMax, skillPool,
  isCareerSkill, derivedOrder, interpolate, counterMax, counterValue, blankItem, characteristicPool, characteristicRollModifier,
} from "../src/engine/sheet.js";
import { fileURLToPath } from "node:url";
import { loadSpecFile } from "../tools/spec-file.mjs";

const load = (p) => JSON.parse(fs.readFileSync(new URL(p, import.meta.url)));
const eote = loadSpecFile(fileURLToPath(new URL("../systems/eote/system.toml", import.meta.url)));
const sample = normalizeCharacter(eote, load("./fixtures/sample-character.json"));
const value = (sheet, id) => {
  assert.equal(sheet.derived[id].status, "ok", `${id}: ${sheet.derived[id].error ?? sheet.derived[id].status}`);
  return sheet.derived[id].value;
};

test("sample character: derived values", () => {
  const sheet = computeSheet(eote, sample);
  assert.deepEqual(sheet.errors, []);
  assert.equal(value(sheet, "soak"), 4);
  assert.equal(value(sheet, "encumbrance"), 8);
  assert.equal(value(sheet, "encumbranceThreshold"), 7);
  assert.equal(value(sheet, "encumbranceOver"), 1);
});

test("sample character: dice pools", () => {
  const pool = (id) => skillPool(eote, sample, id);
  assert.deepEqual(pool("computers"), { proficiency: 1, ability: 3 });
  assert.deepEqual(pool("rangedHeavy"), { proficiency: 2, ability: 1 });
  assert.deepEqual(pool("astrogation"), { proficiency: 2, ability: 2 });
  assert.deepEqual(pool("deception"), { proficiency: 0, ability: 2 });
});

test("sample character: trackers, meter and note text", () => {
  const sheet = computeSheet(eote, sample);
  const tracker = (id) => trackerMax(eote, sample, sheet, eote.trackers.find((t) => t.id === id));
  assert.deepEqual(tracker("wounds"), { value: 12, status: "ok" });
  assert.deepEqual(tracker("strain"), { value: 14, status: "ok" });
  assert.equal(interpolate(eote.lists.gear.meter.overNote, sheet), "Add 1 setback to Agility and Brawn checks.");
});

test("career skills are stored on the character", () => {
  assert.equal(isCareerSkill(sample, "computers"), true);
  assert.equal(isCareerSkill(sample, "charm"), false);
  assert.equal(isCareerSkill(blankCharacter(eote), "computers"), false);
});

test("blank character: every field empty, nothing errors", () => {
  const blank = blankCharacter(eote);
  assert.equal(blank.system, "eote");
  for (const [id, f] of Object.entries(eote.fields)) assert.equal(blank.fields[id], f.type === "number" ? null : "", id);
  assert.deepEqual(blank.careerSkills, []);
  assert.deepEqual(blank.lists.weapons, []);
  const sheet = computeSheet(eote, blank);
  assert.deepEqual(sheet.errors, []);
  assert.equal(trackerMax(eote, blank, sheet, eote.trackers[0]).status, "unset");
  assert.equal(value(sheet, "soak"), 0);
  assert.equal(value(sheet, "encumbranceThreshold"), 5);
  assert.deepEqual(skillPool(eote, blank, "computers"), { proficiency: 0, ability: 0 });
});

test("every spec formula compiles and evaluates without errors", () => {
  const sheet = computeSheet(eote, sample);
  for (const t of eote.trackers) assert.equal(trackerMax(eote, sample, sheet, t).status, "ok", t.id);
  for (const [id, list] of Object.entries(eote.lists)) {
    if (list.meter) {
      assert.equal(evaluateInSheet(sheet, list.meter.value).status, "ok", `${id} meter value`);
      assert.equal(evaluateInSheet(sheet, list.meter.max).status, "ok", `${id} meter max`);
    }
  }
});

test("number fields are available to formulas", () => {
  const spec = { lists: {}, characteristics: [{ id: "brawn" }], fields: { bonus: { type: "number" } }, derived: { total: { formula: "brawn + bonus" } } };
  assert.equal(computeSheet(spec, { characteristics: { brawn: 2 }, fields: { bonus: 3 }, lists: {} }).derived.total.value, 5);
  assert.equal(computeSheet(spec, { characteristics: { brawn: 2 }, fields: { bonus: null }, lists: {} }).derived.total.value, 2);
});

test("derived cycles are reported", () => {
  const spec = { derived: { a: { formula: "b + 1" }, b: { formula: "a + 1" } } };
  assert.throws(() => derivedOrder(spec), /cycle/);
  const sheet = computeSheet({ ...spec, lists: {}, characteristics: [] }, { lists: {} });
  assert.match(sheet.errors[0].error, /cycle/);
});

test("bad formulas are reported, not rendered as numbers", () => {
  const spec = { lists: {}, characteristics: [{ id: "brawn" }], derived: { x: { formula: "brawn +" }, y: { formula: "nope * 2" } } };
  const sheet = computeSheet(spec, { characteristics: { brawn: 2 }, lists: {} });
  assert.equal(sheet.derived.x.status, "error");
  assert.equal(sheet.derived.y.status, "error");
  assert.equal(sheet.errors.length, 2);
});

// ---------- Deadlands (Savage Worlds): die-type traits ----------

const deadlands = loadSpecFile(fileURLToPath(new URL("../systems/deadlands/system.toml", import.meta.url)));
const gunslinger = normalizeCharacter(deadlands, load("./fixtures/deadlands-character.json"));

test("Deadlands: derived values use die sizes and skill ranks", () => {
  const sheet = computeSheet(deadlands, gunslinger);
  assert.deepEqual(sheet.errors, []);
  assert.equal(value(sheet, "parry"), 6); // 2 + half of Fighting d8
  assert.equal(value(sheet, "armor"), 1); // worn duster only
  assert.equal(value(sheet, "toughness"), 9); // 2 + half of Vigor d12+1 (6) + armor 1
  assert.equal(value(sheet, "load"), 35);
  assert.equal(value(sheet, "loadLimit"), 40); // 20 lb per Strength step: d6
  assert.equal(value(sheet, "loadOver"), 0); // 35 lb is under 40
});

test("Deadlands: a skill roll is one trait die plus the wild die", () => {
  const roll = (id) => Object.entries(skillPool(deadlands, gunslinger, id)).filter(([, n]) => n).map(([d]) => d);
  assert.deepEqual(roll("shooting"), ["d10", "wild"]);
  assert.deepEqual(roll("persuasion"), ["d4", "wild"]);
  assert.deepEqual(roll("stealth"), ["unskilled", "wild"]);
});

test("Deadlands: no fighting skill means Parry 2", () => {
  const blank = blankCharacter(deadlands);
  blank.characteristics.vigor = 6;
  const sheet = computeSheet(deadlands, blank);
  assert.equal(value(sheet, "parry"), 2);
  assert.equal(value(sheet, "toughness"), 5);
});

test("Deadlands: core skills start at d4, and Advances are counted", () => {
  const blank = blankCharacter(deadlands);
  assert.deepEqual(blank.skills, { athletics: 1, stealth: 1, commonKnowledge: 1, notice: 1, persuasion: 1 });
  assert.equal(value(computeSheet(deadlands, blank), "advances"), 0);
  assert.equal(value(computeSheet(deadlands, gunslinger), "advances"), 2);
  assert.deepEqual(Object.values(blank.characteristics), [4, 4, 4, 4, 4]);
  const sheet = computeSheet(deadlands, blank);
  assert.equal(value(sheet, "toughness"), 4);
  assert.equal(value(sheet, "loadLimit"), 20); // d4
});

test("EotE: no skill has a starting rank", () => {
  assert.deepEqual(blankCharacter(eote).skills, {});
});

test("Deadlands: load limit is 20 lb per Strength step", () => {
  const ch = blankCharacter(deadlands);
  const limit = (str) => { ch.characteristics.strength = str; return value(computeSheet(deadlands, ch), "loadLimit"); };
  assert.deepEqual([4, 6, 8, 10, 12, 13, 14].map(limit), [20, 40, 60, 80, 100, 120, 140]);
});

test("counters: max comes from another field or a number; unset means full; values clamp", () => {
  const loaded = { id: "loaded", type: "counter", max: "shots" };
  assert.equal(counterMax(loaded, { shots: "6" }), 6);
  assert.equal(counterMax(loaded, { shots: "2 sticks" }), 2);
  assert.equal(counterMax(loaded, { shots: "" }), 0);
  assert.equal(counterMax({ id: "x", type: "counter", max: 3 }, {}), 3);
  assert.equal(counterValue(loaded, { shots: "6" }), 6);
  assert.equal(counterValue(loaded, { shots: "6", loaded: 4 }), 4);
  assert.equal(counterValue(loaded, { shots: "6", loaded: 9 }), 6);
  assert.equal(counterValue(loaded, { shots: "6", loaded: -2 }), 0);
  assert.equal(blankItem(deadlands, "weapons").loaded, null);
});

test("characteristic rolls: a Deadlands attribute is its die plus the Wild Die; past d12 adds 1 a step", () => {
  const dl = loadSpecFile(fileURLToPath(new URL("../systems/deadlands/system.toml", import.meta.url)));
  const c = normalizeCharacter(dl, { system: "deadlands", characteristics: { agility: 8, vigor: 13, smarts: 4 } });
  const sheet = computeSheet(dl, c);
  const dice = (id) => Object.entries(characteristicPool(dl, c, id)).filter(([, n]) => n).map(([d, n]) => `${n}${d}`).join(" ");
  assert.equal(dice("agility"), "1d8 1wild");
  assert.equal(dice("smarts"), "1d4 1wild");
  assert.equal(dice("vigor"), "1d12 1wild");
  assert.equal(characteristicRollModifier(dl, c, sheet, "vigor"), 1);
  assert.equal(characteristicRollModifier(dl, c, sheet, "agility"), 0);
  // EotE doesn't roll characteristics on their own.
  assert.equal(characteristicPool(eote, sample, "brawn"), null);
});
