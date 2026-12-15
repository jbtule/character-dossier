// The character file: its layout, upgrading older files, and making sure what's read has the
// right shapes before anything draws it. No DOM; tested in Node.
//
// Layout (format 2):
//   { format: 2, system, systemVersion,
//     fields: { <the spec's own fields> },
//     characteristics, skills, careerSkills, trackers, conditions, lists, journal,
//     portrait?, color?, theme?, mode? }
// The spec's fields have their own object, so a game can name a field anything without clashing
// with the app's keys. Format 1 (no `format` key) had them loose at the top level.

export const FORMAT = 2;

/** The app's own top-level keys; anything else at the top of a format-1 file was a game field. */
export const APP_KEYS = new Set([
  "format", "system", "systemVersion", "fields", "characteristics", "skills", "careerSkills",
  "trackers", "conditions", "lists", "journal", "portrait", "color", "theme", "mode", "$schema",
]);

const isObject = (v) => v != null && typeof v === "object" && !Array.isArray(v);
const isPrimitive = (v) => v == null || ["string", "number", "boolean"].includes(typeof v);
const toNumber = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(+v)) return +v;
  return null;
};
const toText = (v) => (typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "");

/** Format 1 → 2: move the loose game fields into `fields`. Returns a new object. */
export function upgradeLayout(raw) {
  if (!isObject(raw)) return raw;
  if (Number(raw.format) >= 2) return { ...raw };
  const out = { fields: isObject(raw.fields) ? { ...raw.fields } : {} };
  for (const [k, v] of Object.entries(raw)) {
    if (k === "fields") continue;
    if (APP_KEYS.has(k)) out[k] = v;
    else out.fields[k] = v;
  }
  return out;
}

/**
 * Apply the spec's own updates the character hasn't had yet. A spec at `version = 3` lists, for each
 * version after 1, what changed, as `[[updates]]` with `version` and `rename = { "old" = "new" }`.
 * Names are "fields.x", "characteristics.x", "skills.x", "trackers.x", "conditions.x",
 * "lists.x" (a whole list) or "lists.x.y" (a field in every item of a list).
 */
export function applySpecUpdates(spec, ch) {
  const from = Number(ch.systemVersion) || 1;
  const updates = (spec.updates ?? []).filter((u) => Number(u.version) > from).sort((a, b) => a.version - b.version);
  for (const u of updates) {
    for (const [oldName, newName] of Object.entries(u.rename ?? {})) rename(ch, oldName, newName);
  }
  ch.systemVersion = Number(spec.version) || 1;
  return ch;
}

function rename(ch, oldName, newName) {
  const [area, a, b] = oldName.split(".");
  const [, c, d] = newName.split(".");
  if (area === "lists" && b != null && d != null && a === c) {
    // a field inside every item of a list
    for (const item of Array.isArray(ch.lists?.[a]) ? ch.lists[a] : []) {
      if (isObject(item) && b in item) {
        item[d] = item[b];
        delete item[b];
      }
    }
    return;
  }
  const group = ch[area];
  if (!isObject(group) || !(a in group)) {
    if (area === "skills" && Array.isArray(ch.careerSkills)) ch.careerSkills = ch.careerSkills.map((s) => (s === a ? c : s));
    return;
  }
  group[c] = group[a];
  delete group[a];
  if (area === "skills" && Array.isArray(ch.careerSkills)) ch.careerSkills = ch.careerSkills.map((s) => (s === a ? c : s));
}

/** One list item's value, by its field type. */
function cleanValue(type, v) {
  if (type === "number" || type === "counter") return toNumber(v);
  if (type === "bool") return v === true || v === "true" || v === 1;
  return toText(v);
}

/**
 * Make every part of a character the shape the sheet expects: wrong types become blanks, list
 * entries that aren't items are dropped, unknown values that aren't plain text or numbers go.
 * Unknown game fields and list fields that are plain values are kept (a spec may have renamed them).
 * Mutates and returns `ch`.
 */
export function cleanCharacter(spec, ch, isValidPortrait = () => true, isValidColor = () => true) {
  // Game fields
  const fields = isObject(ch.fields) ? ch.fields : {};
  for (const [id, v] of Object.entries(fields)) {
    const f = spec.fields?.[id];
    if (f) fields[id] = f.type === "number" ? toNumber(v) : toText(v);
    else if (!isPrimitive(v)) delete fields[id];
  }
  ch.fields = fields;
  // Characteristics: numbers (or unset)
  ch.characteristics = isObject(ch.characteristics) ? ch.characteristics : {};
  for (const [id, v] of Object.entries(ch.characteristics)) ch.characteristics[id] = toNumber(v);
  // Skills: whole ranks above 0
  const skills = isObject(ch.skills) ? ch.skills : {};
  for (const [id, v] of Object.entries(skills)) {
    const n = toNumber(v);
    if (n != null && n > 0) skills[id] = Math.round(n);
    else delete skills[id];
  }
  ch.skills = skills;
  ch.careerSkills = Array.isArray(ch.careerSkills) ? ch.careerSkills.filter((s) => typeof s === "string") : [];
  // Trackers: counts from 0
  ch.trackers = isObject(ch.trackers) ? ch.trackers : {};
  for (const [id, v] of Object.entries(ch.trackers)) ch.trackers[id] = Math.max(0, toNumber(v) ?? 0);
  // Conditions: only the ones that are on
  const conditions = {};
  for (const [id, v] of Object.entries(isObject(ch.conditions) ? ch.conditions : {})) if (v === true) conditions[id] = true;
  ch.conditions = conditions;
  // Lists: arrays of items; each item's spec fields by type
  const lists = isObject(ch.lists) ? ch.lists : {};
  for (const [id, items] of Object.entries(lists)) {
    const def = spec.lists?.[id];
    lists[id] = (Array.isArray(items) ? items : []).filter(isObject).map((item) => {
      for (const [k, v] of Object.entries(item)) {
        const f = def?.fields?.find((x) => x.id === k);
        if (f) item[k] = cleanValue(f.type, v);
        else if (!isPrimitive(v)) delete item[k];
      }
      return item;
    });
  }
  ch.lists = lists;
  // Game notes
  ch.journal = Array.isArray(ch.journal) ? ch.journal.filter((n) => isObject(n) && typeof n.text === "string") : [];
  // Look: only valid values stay
  if (!isValidPortrait(ch.portrait)) delete ch.portrait;
  if (!isValidColor(ch.color)) delete ch.color;
  for (const k of ["theme", "mode"]) if (typeof ch[k] !== "string" || !ch[k]) delete ch[k];
  delete ch.$schema; // a file's own pointer to its schema: Export writes the current one
  ch.format = FORMAT;
  return ch;
}

/**
 * A character as Export writes it: with `$schema` first, the URL of its game's published schema
 * (`<base>schemas/character-<system>.schema.json`), so editors can check and complete the file.
 * Without a base (a local build), as it is.
 */
export function exportedCharacter(ch, base) {
  if (!base) return ch;
  const { $schema, ...rest } = ch;
  return { $schema: `${base}schemas/character-${ch.system}.schema.json`, ...rest };
}

/** The name to show for any saved character (either layout), without its spec. */
export const characterName = (ch) => {
  const n = isObject(ch?.fields) ? ch.fields.name : ch?.name;
  return typeof n === "string" ? n : "";
};
