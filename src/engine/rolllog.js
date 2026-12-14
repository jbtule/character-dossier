// Roll log: what this device has rolled. Two parts, both plain JSON:
//   faces: { systemId: { dieId: [count per face] } } — every face ever rolled here, never trimmed.
//          This is the device check: does each die come up the way a fair die would?
//   characters: { characterId: [entry, …] } — each character's recent rolls, newest first.
//          entry = { t: ms since epoch, d: [[dieId, faceIndex], …] }
// Pure functions; storage.js keeps the log in its own localStorage key. Rolls aren't exported
// with characters: they describe this device's dice, not the character.
import { dieFaces, isNumeric, chiSquare, aceValue, readRoll } from "./dice.js";

export const HISTORY_LIMIT = 500;

export const emptyLog = () => ({ faces: {}, characters: {} });

/** A log read from storage, with anything missing or malformed replaced. */
export function normalizeLog(log) {
  const ok = (v) => v && typeof v === "object" && !Array.isArray(v);
  return { faces: ok(log?.faces) ? log.faces : {}, characters: ok(log?.characters) ? log.characters : {} };
}

/** Add a roll (from dice.roll) to the log. Mutates and returns the log. */
export function record(log, spec, characterId, result, time = Date.now()) {
  const sys = (log.faces[spec.id] ??= {});
  for (const d of result.dice) {
    const n = dieFaces(spec.dice[d.die]).length;
    // A spec that changed a die's faces starts its count again: old counts describe a different die.
    if (!Array.isArray(sys[d.die]) || sys[d.die].length !== n) sys[d.die] = new Array(n).fill(0);
    // Every throw counts toward the fairness check, aces included: each is a fair roll of the die.
    for (const f of [d.face, ...(d.aces ?? [])]) sys[d.die][f]++;
  }
  if (characterId != null) {
    // [die, face] for each die, plus the faces it aced into: [die, face, ace1, ace2…].
    const entry = { t: time, d: result.dice.map((d) => [d.die, d.face, ...(d.aces ?? [])]) };
    // What it was for (a skill) and any flat modifier, when it came from a skill on the sheet.
    if (result.label) entry.s = result.label;
    if (result.skill) entry.k = result.skill; // which skill, for skill-specific warnings
    if (result.modifier) entry.m = result.modifier;
    log.characters[characterId] = [entry, ...(log.characters[characterId] ?? [])].slice(0, HISTORY_LIMIT);
  }
  return log;
}

/**
 * Change a logged roll's modifier (edited after the roll; the faces never change). The roll is
 * found by its time; 0 removes the modifier. Mutates and returns the log.
 */
export function setModifier(log, characterId, time, modifier) {
  const entry = log.characters[characterId]?.find((e) => e.t === time);
  if (entry) {
    if (modifier) entry.m = modifier;
    else delete entry.m;
  }
  return log;
}

/** Change a logged roll's label ("Shooting", "vs. the bandit"); empty removes it. */
export function setLabel(log, characterId, time, label) {
  const entry = log.characters[characterId]?.find((e) => e.t === time);
  const text = String(label ?? "").trim().slice(0, LABEL_MAX);
  if (entry) {
    if (text) entry.s = text;
    else delete entry.s;
  }
  return log;
}

/** Longest label kept. */
export const LABEL_MAX = 60;

/** Drop a character's history (the device's face counts keep its rolls). */
export function forgetCharacter(log, characterId) {
  delete log.characters[characterId];
  return log;
}

/** Clear the device's face counts for one system. */
export function resetFaces(log, systemId) {
  delete log.faces[systemId];
  return log;
}

/**
 * Rebuild a logged roll against the spec: { time, dice, total, symbols } like dice.roll, or null if
 * the spec no longer has those dice or faces.
 */
export function replay(spec, entry) {
  const dice = [];
  for (const [die, face, ...aces] of entry.d ?? []) {
    const faces = dieFaces(spec.dice?.[die]);
    if (!faces?.[face] || aces.some((f) => !faces[f])) return null;
    const d = { die, face, ...faces[face] };
    if (aces.length) Object.assign(d, { aces, value: aceValue(spec, die, face, aces) });
    dice.push(d);
  }
  const read = readRoll(spec, dice);
  const modifier = Number(entry.m) || 0;
  const total = read.total != null || modifier ? (read.total ?? 0) + modifier : null;
  return { time: entry.t, dice, total, symbols: read.symbols, ...(read.kept != null && { kept: read.kept }), ...(entry.s && { label: entry.s }), ...(entry.k && { skill: entry.k }), ...(modifier && { modifier }) };
}

/** A character's recent rolls, rebuilt; rolls the spec can no longer read are left out. */
export const history = (spec, log, characterId) =>
  (log.characters[characterId] ?? []).map((e) => replay(spec, e)).filter(Boolean);

// The chi-square test needs every face expected at least this many times.
export const MIN_PER_FACE = 5;

/**
 * Verdict on a die's face counts.
 * fair: consistent with a fair die. odd: p < 0.01, worth watching (fair dice do this 1 time in 100).
 * unlikely: p < 0.001. few: not enough rolls to judge yet.
 */
export function verdict(fit, needed) {
  if (needed > 0) return "few";
  if (fit.p < 0.001) return "unlikely";
  if (fit.p < 0.01) return "odd";
  return "fair";
}

/**
 * Per-die statistics for a system on this device, in spec order:
 * [{ id, faces, counts, n, mean, expectedMean, fit, needed, verdict }]. `n` counts rolls of that die;
 * `mean`/`expectedMean` are for dice with numbers; `needed` is how many more rolls before judging.
 */
export function dieStats(spec, log) {
  const sys = log.faces[spec.id] ?? {};
  const out = [];
  for (const [id, die] of Object.entries(spec.dice ?? {})) {
    const faces = dieFaces(die);
    if (!faces) continue;
    const counts = Array.isArray(sys[id]) && sys[id].length === faces.length ? sys[id] : new Array(faces.length).fill(0);
    const n = counts.reduce((a, b) => a + b, 0);
    const numeric = isNumeric(die);
    const expectedMean = numeric ? faces.reduce((a, f) => a + f.value, 0) / faces.length : null;
    const mean = numeric && n ? counts.reduce((a, c, i) => a + c * faces[i].value, 0) / n : null;
    const fit = chiSquare(counts, new Array(faces.length).fill(1 / faces.length));
    const needed = Math.max(0, MIN_PER_FACE * faces.length - n);
    out.push({ id, faces, counts, n, mean, expectedMean, fit, needed, verdict: verdict(fit, needed) });
  }
  return out;
}

/** How many times a character rolled, and how many of each die: { rolls, dice: { dieId: n } }. */
export function characterSummary(log, characterId) {
  const entries = log.characters[characterId] ?? [];
  const dice = {};
  for (const e of entries) for (const [die] of e.d ?? []) dice[die] = (dice[die] ?? 0) + 1;
  return { rolls: entries.length, dice };
}
