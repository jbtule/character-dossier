import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadSpecFile } from "../tools/spec-file.mjs";
import { pick, template, fillValue, request, results, showLine, fillFor, applyFill, MAX_TEXT } from "../src/engine/lookup.js";

const srd = loadSpecFile(fileURLToPath(new URL("../systems/srd5e/system.toml", import.meta.url)));
const spells = srd.lists.spells;
const attacks = srd.lists.attacks;

// Shaped like dnd5eapi.co's 2024 GraphQL replies (checked live on 15 Dec 2026).
const missile = { name: "Magic Missile", level: 1, casting_time: "Action", range: "120 feet", school: { name: "Evocation" }, description: "You create three glowing darts.", higher_level: "One more dart for each slot level above 1." };
const light = { name: "Light", level: 0, casting_time: "Action", range: "Touch", school: { name: "Evocation" }, description: "You touch one object.", higher_level: null };
const longsword = { name: "Longsword", damage: { damage_dice: "1d8", damage_type: { name: "Slashing" } }, two_handed_damage: { damage_dice: "1d10" }, range: { normal: 5, long: null }, properties: [{ name: "Versatile" }, { name: "Sap" }] };
const longbow = { name: "Longbow", damage: { damage_dice: "1d8", damage_type: { name: "Piercing" } }, range: { normal: 150, long: 600 }, properties: [{ name: "Ammunition" }, { name: "Heavy" }] };

test("paths read nested fields and join lists; templates drop out when a field is empty", () => {
  assert.equal(pick(longsword, "damage.damage_type.name"), "Slashing");
  assert.equal(pick(longsword, "properties.name"), "Versatile, Sap");
  assert.equal(pick(longsword, "range.long"), "");
  assert.equal(pick(light, "level"), "0");
  assert.equal(template("{range.normal}/{range.long}", longsword), null);
  assert.equal(fillValue({ parts: ["{range.normal}", "/{range.long}", " ft"], join: "" }, longsword), "5 ft");
  assert.equal(fillValue({ parts: ["{range.normal}", "/{range.long}", " ft"], join: "" }, longbow), "150/600 ft");
  assert.equal(fillValue(["{description}", "At higher levels. {higher_level}"], light), "You touch one object.");
});

test("the request is a GraphQL POST with only the typed text", () => {
  const { url, init } = request(spells.lookup, "  magic ");
  assert.equal(url, "https://www.dnd5eapi.co/graphql/2024");
  assert.equal(init.method, "POST");
  const body = JSON.parse(init.body);
  assert.deepEqual(body.variables, { name: "magic" });
  assert.match(body.query, /spells\(name: \$name/);
});

test("matches: names starting with the text first, junk dropped, at most 20", () => {
  const reply = { data: { spells: [{ name: "Antimagic Field" }, missile, { name: "Magic Mouth" }, null, { level: 3 }, light] } };
  assert.deepEqual(results(spells.lookup, reply, "magic").map((r) => r.name), ["Magic Missile", "Magic Mouth", "Antimagic Field", "Light"]);
  assert.deepEqual(results(spells.lookup, { errors: [{}] }, "x"), []);
  const many = { data: { spells: Array.from({ length: 30 }, (_, i) => ({ name: `Spell ${i}` })) } };
  assert.equal(results(spells.lookup, many, "spell").length, 20);
  assert.equal(showLine(spells.lookup, missile), "Level 1 · Evocation · Action · 120 feet");
});

test("a spell fills its columns; level 0 is a cantrip; long text is cut", () => {
  assert.deepEqual(fillFor(spells.lookup, spells, missile), {
    name: "Magic Missile", level: "1", time: "Action", range: "120 feet",
    effect: "You create three glowing darts.\n\nAt higher levels. One more dart for each slot level above 1.",
  });
  assert.equal(fillFor(spells.lookup, spells, light).level, "Cantrip");
  assert.equal(fillFor(spells.lookup, spells, { ...light, description: "x".repeat(9000) }).effect.length, MAX_TEXT);
});

test("a weapon fills damage, type, range and properties", () => {
  assert.deepEqual(fillFor(attacks.lookup, attacks, longsword), { name: "Longsword", damage: "1d8", type: "Slashing", range: "5 ft", props: "Versatile, Sap" });
});

test("picking keeps what's typed: the name is replaced, other columns fill only when empty", () => {
  const row = { name: "magic m", level: "", time: "", range: "Self (wand)", effect: "", prepared: true };
  const next = applyFill(spells.lookup, row, fillFor(spells.lookup, spells, missile));
  assert.equal(next.name, "Magic Missile");
  assert.equal(next.range, "Self (wand)");
  assert.equal(next.level, "1");
  assert.equal(next.prepared, true);
  assert.notEqual(next, row); // a new item
});
