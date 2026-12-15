import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { blankCharacter, computeSheet, characteristicModifier, skillModifier, skillPool, signed, characteristicPool, characteristicRollModifier } from "../src/engine/sheet.js";
import { renderSheet, miniSummary } from "../src/render.js";
import { loadSpecFile } from "../tools/spec-file.mjs";

const spec = loadSpecFile(fileURLToPath(new URL("../systems/srd5e/system.toml", import.meta.url)));

// A level 5 wizard: Int 17, proficient in Int saves and Arcana with expertise.
const wizard = () => {
  const c = blankCharacter(spec);
  Object.assign(c.characteristics, { strength: 8, dexterity: 14, intelligence: 17, wisdom: 12 });
  Object.assign(c.fields, { level: 5, spellMod: 3 });
  c.skills = { intSave: 1, arcana: 2, perception: 1 };
  return c;
};

test("ability modifiers: floor((score − 10) / 2)", () => {
  assert.deepEqual([1, 8, 9, 10, 11, 17, 20, 30].map((v) => characteristicModifier(spec, v)), [-5, -1, -1, 0, 0, 3, 5, 10]);
  assert.equal(characteristicModifier(spec, null), null);
  assert.equal(signed(3), "+3");
  assert.equal(signed(-1), "−1");
  assert.equal(signed(0), "+0");
});

test("proficiency, initiative, passive perception and spell numbers", () => {
  const sheet = computeSheet(spec, wizard());
  const d = (id) => sheet.derived[id].value;
  assert.equal(d("proficiency"), 3);
  assert.equal(d("initiative"), 2);
  assert.equal(d("passivePerception"), 10 + 1 + 3);
  assert.equal(d("spellDC"), 14);
  assert.equal(d("spellAttack"), 6);
  assert.deepEqual(sheet.errors, []);
  // Proficiency bonus by level: +2 at 1–4, +3 at 5–8 … +6 at 17–20; unset level counts as 1.
  const at = (level) => computeSheet(spec, (() => { const w = wizard(); w.fields.level = level; return w; })()).derived.proficiency.value;
  assert.deepEqual([null, 1, 4, 5, 8, 9, 13, 17, 20].map(at), [2, 2, 2, 3, 3, 4, 5, 6, 6]);
});

test("skill bonuses: modifier + pips × proficiency; a d20 each", () => {
  const c = wizard();
  const sheet = computeSheet(spec, c);
  const b = (id) => skillModifier(spec, c, sheet, id);
  assert.equal(b("arcana"), 3 + 2 * 3); // expertise
  assert.equal(b("intSave"), 6);
  assert.equal(b("athletics"), -1);
  assert.deepEqual(skillPool(spec, c, "stealth"), { d20: 1 });
  assert.ok(spec.skills.filter((s) => s.group === "Saving Throws").every((s) => s.maxRank === 1));
});

test("the sheet renders modifiers, bonuses and a short compact bar", () => {
  const c = wizard();
  const ctx = { spec, character: c, shown: new Set() };
  const { body } = renderSheet(ctx);
  assert.match(body, /data-out="charMod:intelligence">\+3</);
  assert.match(body, /<b class="sbonus">\+9<\/b>/);
  // Saves get one pip, skills two
  assert.equal((body.match(/data-rank="intSave"/g) ?? []).length, 1);
  assert.equal((body.match(/data-rank="arcana"/g) ?? []).length, 2);
  const mini = miniSummary(ctx);
  assert.doesNotMatch(mini, /Death/);
  assert.match(mini, /Armor Class/);
});

test("characteristic rolls: an ability check is a d20 plus the ability's modifier", () => {
  const c = blankCharacter(spec);
  c.characteristics.strength = 16;
  c.characteristics.intelligence = 8;
  const sheet = computeSheet(spec, c);
  assert.deepEqual(characteristicPool(spec, c, "strength"), { d20: 1 });
  assert.equal(characteristicRollModifier(spec, c, sheet, "strength"), 3);
  assert.equal(characteristicRollModifier(spec, c, sheet, "intelligence"), -1);
});
