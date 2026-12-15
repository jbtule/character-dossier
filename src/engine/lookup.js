// Looking up a list row in an outside catalog (Fifth Edition: dnd5eapi.co), as a spec declares it
// in `[lists.<id>.lookup]`. Only on request, only the typed search text goes out, and only the
// values a player picks are kept. No DOM; tested in Node with a stubbed fetch.
//
//   [lists.spells.lookup]
//   label = "dnd5eapi.co"                       # named on the button and the results
//   endpoint = "https://www.dnd5eapi.co/graphql/2024"
//   query = '''query ($name: String) { spells(name: $name, limit: 25) { name level … } }'''
//   results = "spells"                          # where the matches are in the reply's data
//   match = "name"                              # the list field the search text comes from
//   show = "Level {level} · {casting_time}"     # the line under each match
//   [lists.spells.lookup.fill]                  # list field = template over a result
//   name = "{name}"
//   effect = ["{description}", "At higher levels. {higher_level}"]  # parts: one with an empty field is left out
//   range = { parts = ["{range.normal}", "/{range.long}", " ft"], join = "" }
//   [lists.spells.lookup.map.level]             # a filled value translated: level 0 → Cantrip
//   "0" = "Cantrip"
//
// Templates read a result's fields by path ("{damage.damage_type.name}"); a path through a list
// joins every item's value with ", " ("{properties.name}").

/** Longest text kept from any one value: results are untrusted, and a sheet field isn't a book. */
export const MAX_TEXT = 4000;
/** How many matches to show. */
export const MAX_MATCHES = 20;

const clip = (s) => (s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 1)}…` : s);

/** A value at a dotted path, as text ("" when missing). Lists join their items' values with ", ". */
export function pick(obj, path) {
  const walk = (v, keys) => {
    if (v == null) return [];
    if (Array.isArray(v)) return v.flatMap((x) => walk(x, keys));
    if (!keys.length) return typeof v === "object" ? [] : [String(v)];
    return walk(v[keys[0]], keys.slice(1));
  };
  return walk(obj, String(path).split(".")).filter((s) => s !== "").join(", ");
}

/** A template filled from a result, or null when a field it names is empty. */
export function template(tpl, result) {
  let missing = false;
  const out = String(tpl).replace(/\{([\w.]+)\}/g, (_, path) => {
    const v = pick(result, path);
    if (v === "") missing = true;
    return v;
  });
  return missing ? null : out;
}

/** One fill rule's value for a result: a template, a list of parts (joined by "\n\n"), or { parts, join }. */
export function fillValue(rule, result) {
  if (typeof rule === "string") return template(rule, result);
  const parts = Array.isArray(rule) ? rule : rule?.parts ?? [];
  const join = Array.isArray(rule) ? "\n\n" : rule?.join ?? "\n\n";
  const got = parts.map((p) => template(p, result)).filter((s) => s != null && s !== "");
  return got.length ? got.join(join) : null;
}

/** The request for a search: a GraphQL POST with the text as `$name`. */
export function request(lookup, text) {
  return {
    url: lookup.endpoint,
    init: {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query: lookup.query, variables: { name: String(text).trim() } }),
    },
  };
}

/** The matches in a reply, names starting with the text first, then the rest, each alphabetically. */
export function results(lookup, reply, text) {
  const list = reply?.data?.[lookup.results];
  if (!Array.isArray(list)) return [];
  const q = String(text).trim().toLowerCase();
  const name = (r) => String(r?.name ?? "");
  return list
    .filter((r) => r && typeof r === "object" && name(r))
    .sort((a, b) => (name(b).toLowerCase().startsWith(q) - name(a).toLowerCase().startsWith(q)) || name(a).localeCompare(name(b)))
    .slice(0, MAX_MATCHES);
}

/** The line shown under a match ("Level 1 · Action · 120 feet"); parts with an empty field drop out. */
export function showLine(lookup, result) {
  if (!lookup.show) return "";
  return String(lookup.show).split(" · ").map((p) => template(p, result)).filter(Boolean).join(" · ");
}

/**
 * What picking a match puts in a row: { field: value } for each fill rule with a value, mapped
 * (`map.<field>`) and clipped, as the field's type wants it (numbers as numbers).
 */
export function fillFor(lookup, def, result) {
  const out = {};
  for (const [field, rule] of Object.entries(lookup.fill ?? {})) {
    const f = def.fields?.find((x) => x.id === field);
    if (!f) continue;
    let v = fillValue(rule, result);
    if (v == null) continue;
    v = lookup.map?.[field]?.[v] ?? v;
    if (f.type === "number" || f.type === "counter") {
      const n = Number(v);
      if (Number.isFinite(n)) out[field] = n;
    } else if (f.type === "bool") out[field] = v === "true" || v === true;
    else out[field] = clip(String(v));
  }
  return out;
}

const isEmpty = (v) => v == null || v === "" || v === false;

/**
 * A row after picking a match: the search field (`match`) always takes the match's value; every
 * other field fills only if it's empty, so nothing typed is lost. Returns a new item.
 */
export function applyFill(lookup, item, values) {
  const next = { ...item };
  for (const [field, v] of Object.entries(values)) {
    if (field === lookup.match || isEmpty(next[field])) next[field] = v;
  }
  return next;
}
