// Game-agnostic sheet logic: everything game-specific comes from the system spec.
import { evaluate, identifiers } from "./formula.js";
import { FORMAT, upgradeLayout, applySpecUpdates, cleanCharacter } from "./character.js";
import { isHex } from "../color.js";

function defaultFor(type) {
  if (type === "number" || type === "counter") return null;
  if (type === "bool") return false;
  return "";
}

/** A new, empty character for a spec. */
export function blankCharacter(spec) {
  const ch = { format: FORMAT, system: spec.id, systemVersion: Number(spec.version) || 1, fields: {} };
  for (const [id, f] of Object.entries(spec.fields ?? {})) ch.fields[id] = defaultFor(f.type);
  ch.characteristics = Object.fromEntries((spec.characteristics ?? []).map((c) => [c.id, c.start ?? null]));
  // A skill's `startRank` is the rank a new character starts with (e.g. Savage Worlds core skills at d4).
  ch.skills = Object.fromEntries((spec.skills ?? []).filter((s) => s.startRank > 0).map((s) => [s.id, s.startRank]));
  ch.careerSkills = [];
  ch.trackers = Object.fromEntries((spec.trackers ?? []).map((t) => [t.id, 0]));
  // On/off states from the spec's `conditions` (Shaken, Distracted…): all off for a new character.
  ch.conditions = {};
  ch.lists = Object.fromEntries(Object.keys(spec.lists ?? {}).map((id) => [id, []]));
  ch.journal = [];
  return ch;
}

/** A blank item for a list. */
export function blankItem(spec, listId) {
  return Object.fromEntries((spec.lists[listId].fields ?? []).map((f) => [f.id, defaultFor(f.type)]));
}

/**
 * Read a character file (any format, saved or imported) into the current layout: move format-1
 * fields into `fields`, apply the spec's updates it hasn't had, fill in anything missing, and make
 * every part the right shape (character.js). Throws if it isn't a character at all.
 */
export function normalizeCharacter(spec, character) {
  if (character == null || typeof character !== "object" || Array.isArray(character)) throw new Error("This file isn't a character.");
  const blank = blankCharacter(spec);
  const raw = applySpecUpdates(spec, structuredClone(upgradeLayout(character)));
  const obj = (v) => (v != null && typeof v === "object" && !Array.isArray(v) ? v : {});
  const ch = { ...blank, ...raw };
  ch.system = spec.id; // a character saved under one of the game's former ids (formerIds) moves to its id
  ch.fields = { ...blank.fields, ...obj(raw.fields) };
  ch.characteristics = { ...blank.characteristics, ...obj(raw.characteristics) };
  ch.trackers = { ...blank.trackers, ...obj(raw.trackers) };
  ch.lists = { ...blank.lists, ...obj(raw.lists) };
  if (raw.skills === undefined) ch.skills = blank.skills;
  return cleanCharacter(spec, ch, (p) => validPortrait(p), (c) => isHex(c));
}

const num = (v) => (v == null || v === "" || Number.isNaN(+v) ? 0 : +v);

function itemContext(spec, listId, item) {
  const ctx = {};
  for (const f of spec.lists[listId].fields ?? []) {
    const v = item[f.id];
    ctx[f.id] = f.type === "counter" ? counterValue(f, item) : f.type === "number" ? num(v) : f.type === "bool" ? !!v : (v ?? "");
  }
  return ctx;
}

/**
 * A list field of type "counter" (e.g. shots left in a gun) counts down from a maximum.
 * `max` is a number, or the id of another field in the same item (e.g. "shots") whose leading
 * number is the maximum. Returns 0 when there's no usable maximum (the counter is then hidden).
 */
export function counterMax(field, item) {
  const m = typeof field.max === "number" ? field.max : parseInt(String(item?.[field.max] ?? ""), 10);
  return Number.isFinite(m) && m > 0 ? Math.min(m, 100) : 0;
}

/** Current count: unset means full; always clamped to 0..max. */
export function counterValue(field, item) {
  const max = counterMax(field, item);
  const v = item?.[field.id];
  return v == null || v === "" || Number.isNaN(+v) ? max : Math.max(0, Math.min(max, Math.floor(+v)));
}

/** Item formulas for every list item. Returns { listId: [ { ...fields, ...formulaResults } ] } and errors. */
export function computeItems(spec, character) {
  const errors = [];
  const items = {};
  for (const [listId, def] of Object.entries(spec.lists ?? {})) {
    items[listId] = (character.lists?.[listId] ?? []).map((item, i) => {
      const ctx = itemContext(spec, listId, item);
      const out = { ...ctx };
      for (const [name, expr] of Object.entries(def.itemFormulas ?? {})) {
        const r = evaluate(expr, ctx);
        if (r.error) errors.push({ where: `lists.${listId}.itemFormulas.${name} (item ${i + 1})`, formula: expr, error: r.error });
        out[name] = r.error ? 0 : r.value;
      }
      return out;
    });
  }
  return { items, errors };
}

/** Order derived ids so each comes after the derived values it uses. Throws on a cycle. */
export function derivedOrder(spec) {
  const derived = spec.derived ?? {};
  const ids = Object.keys(derived);
  for (const id of ids) if (identifiers(derived[id].formula).has(id)) throw new Error(`Derived value "${id}" refers to itself`);
  const deps = Object.fromEntries(ids.map((id) => [id, [...identifiers(derived[id].formula)].filter((n) => n in derived)]));
  const order = [];
  const state = {};
  const visit = (id, path) => {
    if (state[id] === "done") return;
    if (state[id] === "visiting") throw new Error(`Derived values form a cycle: ${[...path, id].join(" → ")}`);
    state[id] = "visiting";
    for (const d of deps[id]) visit(d, [...path, id]);
    state[id] = "done";
    order.push(id);
  };
  for (const id of ids) visit(id, []);
  return order;
}

/**
 * Evaluate the whole sheet.
 * Formula context: every characteristic and every number field (unset = 0), every skill id as its rank
 * (unless that id is already taken), then derived values in order.
 * derived[id] = { value, status: "ok" | "error", error? }
 */
export function computeSheet(spec, character) {
  const errors = [];
  const { items, errors: itemErrors } = computeItems(spec, character);
  errors.push(...itemErrors);

  const ctx = {};
  for (const [id, f] of Object.entries(spec.fields ?? {})) if (f.type === "number") ctx[id] = num(character.fields?.[id]);
  for (const c of spec.characteristics ?? []) ctx[c.id] = num(character.characteristics?.[c.id]);
  // With a `characteristicModifier` formula, each characteristic's modifier is "<id>Mod" (strengthMod).
  if (spec.characteristicModifier) {
    for (const c of spec.characteristics ?? []) {
      const m = characteristicModifier(spec, character.characteristics?.[c.id]);
      if (!(`${c.id}Mod` in ctx)) ctx[`${c.id}Mod`] = m ?? 0;
    }
  }
  for (const s of spec.skills ?? []) if (!(s.id in ctx)) ctx[s.id] = num(character.skills?.[s.id]);

  const sumOf = (listId, field) => {
    if (!(listId in items)) throw new Error(`sumOf: no list "${listId}"`);
    return items[listId].reduce((a, it) => a + num(it[field]), 0);
  };

  const derived = {};
  let order = [];
  try {
    order = derivedOrder(spec);
  } catch (e) {
    errors.push({ where: "derived", formula: "", error: e.message });
  }
  for (const id of order) {
    const expr = spec.derived[id].formula;
    const r = evaluate(expr, ctx, { sumOf });
    if (r.error) {
      derived[id] = { value: null, status: "error", error: r.error };
      errors.push({ where: `derived.${id}`, formula: expr, error: r.error });
    } else {
      derived[id] = { value: r.value, status: "ok" };
      ctx[id] = r.value;
    }
  }

  return { items, derived, errors, context: ctx };
}

/** Evaluate a formula in the derived context (meter value/max, tracker max formulas). */
export function evaluateInSheet(sheet, expr) {
  const r = evaluate(expr, sheet.context);
  return r.error ? { value: null, status: "error", error: r.error } : { value: r.value, status: "ok" };
}

/**
 * A tracker's maximum. `maxField` names a number field the player fills in (shown as "—" until set);
 * `max` is a formula.
 */
export function trackerMax(spec, character, sheet, tracker) {
  if (tracker.maxField) {
    const v = character.fields?.[tracker.maxField];
    return v == null || v === "" ? { value: null, status: "unset" } : { value: num(v), status: "ok" };
  }
  return evaluateInSheet(sheet, tracker.max);
}

/**
 * A characteristic's modifier from the spec's `characteristicModifier` formula, which sees the score
 * as `value` (d20 games: "floor((value - 10) / 2)"). null when the spec has none or the score is unset.
 */
export function characteristicModifier(spec, value) {
  if (!spec.characteristicModifier || value == null || value === "") return null;
  const r = evaluate(spec.characteristicModifier, { value: num(value) });
  return r.error ? null : r.value;
}

/**
 * A skill's flat bonus, added to its dice, from the spec's `skillModifier` formula. The formula sees the
 * whole sheet (derived values such as a proficiency bonus) plus `characteristic` (the linked score),
 * `modifier` (that score's modifier) and `rank`. null when the spec has none.
 */
export function skillModifier(spec, character, sheet, skillId) {
  const skill = (spec.skills ?? []).find((s) => s.id === skillId);
  if (!spec.skillModifier || !skill) return null;
  const value = character.characteristics?.[skill.characteristic];
  const r = evaluate(spec.skillModifier, { ...sheet.context, characteristic: num(value), modifier: characteristicModifier(spec, value) ?? 0, rank: num(character.skills?.[skillId]) });
  return r.error ? null : r.value;
}

/** A modifier as shown on the sheet: +2, −1, +0. */
export const signed = (n) => (n == null ? "" : n < 0 ? `−${Math.abs(n)}` : `+${n}`);

/** Dice pool for a characteristic value and rank: { dieId: count }. */
export function dicePool(spec, characteristic, rank) {
  const ctx = { characteristic: num(characteristic), rank: num(rank) };
  const pool = {};
  for (const [die, expr] of Object.entries(spec.skillRoll ?? {})) {
    const r = evaluate(expr, ctx);
    pool[die] = r.error ? 0 : Math.max(0, Math.floor(num(r.value)));
  }
  return pool;
}

/**
 * Dice pool for rolling a characteristic on its own (a Savage Worlds attribute roll, a 5e ability
 * check), from the spec's `characteristicRoll`: { dieId: count }, or null if the game has none.
 * Its formulas see the characteristic's value as `value`.
 */
export function characteristicPool(spec, character, id) {
  if (!spec.characteristicRoll) return null;
  const ctx = { value: num(character.characteristics?.[id]) };
  const pool = {};
  for (const [die, expr] of Object.entries(spec.characteristicRoll)) {
    const r = evaluate(expr, ctx);
    pool[die] = r.error ? 0 : Math.max(0, Math.floor(num(r.value)));
  }
  return pool;
}

/**
 * The flat modifier for that roll, from `characteristicRollModifier` (Deadlands: d12+1 adds 1;
 * 5e: the ability modifier). It sees the sheet, plus `value` and `modifier` (the characteristic's
 * modifier, in games that have one). 0 when the game has none.
 */
export function characteristicRollModifier(spec, character, sheet, id) {
  if (!spec.characteristicRollModifier) return 0;
  const value = character.characteristics?.[id];
  const r = evaluate(spec.characteristicRollModifier, { ...sheet.context, value: num(value), modifier: characteristicModifier(spec, value) ?? 0 });
  return r.error ? 0 : Math.round(num(r.value));
}

/** Dice pool for a skill id on this character. */
export function skillPool(spec, character, skillId) {
  const skill = (spec.skills ?? []).find((s) => s.id === skillId);
  if (!skill) return null;
  return dicePool(spec, character.characteristics?.[skill.characteristic], character.skills?.[skillId]);
}

export const isCareerSkill = (character, skillId) => (character.careerSkills ?? []).includes(skillId);

// A character's portrait is an embedded image (data URL), so it travels with Export/Import.
// Only inline PNG/JPEG/WebP/GIF images are accepted: a shared character file can't make the
// sheet load anything from elsewhere. About 1.5 MB of text at most.
const PORTRAIT = /^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+=*$/;
export const validPortrait = (v) => typeof v === "string" && v.length < 1_500_000 && PORTRAIT.test(v);

/** Fill "{derivedId}" placeholders in text. */
export function interpolate(text, sheet) {
  return String(text ?? "").replace(/\{(\w+)\}/g, (_, id) => {
    const d = sheet.derived[id];
    return d?.status === "ok" ? String(d.value) : "?";
  });
}
