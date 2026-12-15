// Turns a filled-in PDF character sheet's form fields into a character, following the spec's
// [pdfImport] rules. Game-agnostic: all knowledge of a particular sheet lives in the spec. No DOM.
//
// A rule picks form fields by name (`field`: an exact name, or /regex/ whose captures are $1…$9),
// optionally filters and reshapes the value (`match` regex, `value` template, `map` table), and writes
// it somewhere on the character (`to`). Templates: {} is the field's value, {#1} a `match` capture,
// {Other field $1} another field's value, $1 a capture from the field's name. `source` (a template)
// gives `match` something other than the field's own value to look at.
import { blankCharacter } from "./sheet.js";

const regexOf = (s) => (typeof s === "string" && s.length > 2 && s.startsWith("/") && s.lastIndexOf("/") > 0
  ? new RegExp(s.slice(1, s.lastIndexOf("/")), s.slice(s.lastIndexOf("/") + 1))
  : null);

/** Field names a rule applies to, with the captures from its name: [[name, captures]]. */
function matchFields(rule, names) {
  const re = regexOf(rule.field);
  if (!re) return names.includes(rule.field) ? [[rule.field, []]] : [];
  return names.map((n) => [n, re.exec(n)]).filter(([, m]) => m).map(([n, m]) => [n, m.slice(1)]);
}

const isBlank = (v) => v == null || String(v).trim() === "" || v === "Off";

/** Expand a template. */
function expand(tpl, { value, caps, groups, fields, refs }) {
  const dollars = (s) => String(s).replace(/\$(\d)/g, (_, i) => caps[i - 1] ?? "");
  return dollars(tpl).replace(/\{([^}]*)\}/g, (_, inner) => {
    if (inner === "") return value ?? "";
    if (/^#\d$/.test(inner)) return groups?.[+inner.slice(1)] ?? "";
    refs?.add(inner);
    return fields[inner] ?? "";
  });
}

/**
 * Find a characteristic, skill, tracker or condition by id or label (case and spacing ignored).
 * A specialty in parentheses is dropped if the whole name doesn't match: "Language (Spanish)" → Language.
 */
function lookup(list, key) {
  const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const find = (k) => (list ?? []).find((x) => norm(x.id) === k || norm(x.label) === k);
  return find(norm(key)) ?? find(norm(String(key ?? "").replace(/\s*\(.*\)\s*$/, "")));
}

const toNumber = (v) => {
  const n = parseFloat(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(n) ? n : null;
};

/** Does this spec's [pdfImport] recognise these fields? Score = how many `detect` names are present. */
export function pdfImportScore(spec, fields) {
  const detect = spec.pdfImport?.detect ?? [];
  if (!detect.length) return 0;
  const names = Object.keys(fields);
  const hit = detect.filter((d) => (regexOf(d) ? names.some((n) => regexOf(d).test(n)) : d in fields)).length;
  return hit === detect.length ? hit : 0;
}

/**
 * Build a character from PDF form fields with the spec's [pdfImport] rules.
 * Returns { character, used, leftover }: `leftover` lists filled fields no rule took.
 */
export function importFromPdf(spec, fields) {
  const imp = spec.pdfImport ?? {};
  const ch = blankCharacter(spec);
  ch.skills = {}; // only what the sheet lists, not the blank sheet's starting skills
  const names = Object.keys(fields);
  const used = new Set();
  const rows = new Map(); // "list|row" → item, in the order rows are first seen

  for (const rule of imp.rules ?? []) {
    for (const [name, caps] of matchFields(rule, names)) {
      const raw = fields[name];
      if (isBlank(raw)) continue;
      const refs = new Set(); // other fields this rule reads; they count as used if it writes
      let groups = null;
      if (rule.match) {
        const input = rule.source != null ? expand(rule.source, { value: raw, caps, groups: null, fields, refs }) : raw;
        groups = new RegExp(rule.match, rule.flags ?? "").exec(input);
        if (!groups) continue;
      }
      const ctx = { value: raw, caps, groups, fields, refs };
      let value = expand(rule.value ?? "{}", ctx).trim();
      if (rule.map) {
        if (!(value in rule.map)) continue;
        value = rule.map[value];
      }
      if (value === "" || value == null) continue;
      // `split` (a regex) turns one multi-line box into a row per line: the row key gets ".1", ".2"…
      const pieces = rule.split ? String(value).split(new RegExp(rule.split)).map((p) => p.trim()).filter(Boolean) : [value];
      let wrote = false;
      pieces.forEach((piece, i) => {
        const c = rule.split ? { ...ctx, piece: i + 1 } : ctx;
        if (write(spec, ch, rule, piece, c, rows)) wrote = true;
      });
      if (wrote) for (const n of [name, ...refs]) used.add(n);
    }
  }
  // Rows, numbered as on the sheet.
  const byList = {};
  for (const [k, item] of rows) {
    const [list, row] = k.split("|");
    (byList[list] ??= []).push([row, item]);
  }
  for (const [list, items] of Object.entries(byList)) {
    items.sort(([a], [b]) => (toNumber(a) ?? 0) - (toNumber(b) ?? 0) || a.localeCompare(b));
    ch.lists[list] = [...ch.lists[list], ...items.map(([, item]) => item)];
  }
  // Fields the spec skips on purpose (values the sheet works out itself) aren't leftovers.
  const ignored = (n) => (imp.ignore ?? []).some((p) => (regexOf(p) ? regexOf(p).test(n) : p === n));
  const leftover = names.filter((n) => !used.has(n) && !ignored(n) && !isBlank(fields[n])).map((n) => ({ field: n, value: fields[n] }));
  // Optionally keep what wasn't matched in a text field, so nothing is lost.
  if (imp.leftovers && leftover.length && spec.fields?.[imp.leftovers]) {
    const text = leftover.map((l) => `${l.field}: ${l.value}`).join("\n");
    ch.fields[imp.leftovers] = [ch.fields[imp.leftovers], `From the PDF, not matched:\n${text}`].filter(Boolean).join("\n\n");
  }
  return { character: ch, used: [...used], leftover };
}

/** Write one value. Returns false when the target doesn't exist (the field then counts as unmatched). */
function write(spec, ch, rule, value, ctx, rows) {
  // `to` is a template too: "lists.strikes.$2" picks the column from the field's name.
  const [area, ...rest] = expand(String(rule.to ?? ""), ctx).split(".");
  // `keys` picks by position: the `index` template (default $1; blank counts as the first), every
  // `per` fields one key, for rows of checkboxes like "RANK 1…5 = the first skill".
  let key = rest.length ? rest.join(".") : rule.key != null ? expand(rule.key, ctx).trim() : "";
  // `keys` as a table renames: { "Concentration Level" = "concentration" } (a name not in it is skipped).
  if (rule.keys && !Array.isArray(rule.keys) && typeof rule.keys === "object") {
    key = rule.keys[key];
    if (key == null) return false;
  } else if (Array.isArray(rule.keys)) {
    // `start` is the number of the first field ("Check Box 23" → start = 23).
    const n = Number(expand(rule.index ?? "$1", ctx)) || (rule.start ?? 1);
    const i = Math.ceil((n - (rule.start ?? 1) + 1) / (rule.per ?? 1));
    key = rule.keys[i - 1];
    if (key == null) return false;
  }
  // `append` on a number adds instead of replacing: each ticked box counts one.
  const add = (cur, n) => (rule.append != null ? (Number(cur) || 0) + n : n);
  const text = (field, current) => (rule.append != null && current ? `${current}${rule.append}${value}` : String(value));

  if (area === "characteristics") {
    const c = lookup(spec.characteristics, key);
    const n = toNumber(value);
    if (!c || n == null) return false;
    ch.characteristics[c.id] = n;
    return true;
  }
  if (area === "skills") {
    const s = lookup(spec.skills, key);
    const n = toNumber(value);
    if (!s || n == null) return false;
    const r = add(ch.skills[s.id], n);
    if (r > 0) ch.skills[s.id] = r;
    else delete ch.skills[s.id];
    return true;
  }
  if (area === "careerSkills") {
    const s = lookup(spec.skills, key);
    if (!s) return false;
    if (!ch.careerSkills.includes(s.id)) ch.careerSkills.push(s.id);
    return true;
  }
  if (area === "trackers") {
    const t = lookup(spec.trackers, key);
    const n = toNumber(value);
    if (!t || n == null) return false;
    ch.trackers[t.id] = add(ch.trackers[t.id], n);
    return true;
  }
  if (area === "conditions") {
    const c = lookup(spec.conditions, key);
    if (!c) return false;
    ch.conditions[c.id] = true;
    return true;
  }
  if (area === "lists") {
    const [list, fieldId = rule.set] = key.split(".");
    const def = spec.lists?.[list];
    const f = def?.fields?.find((x) => x.id === fieldId);
    if (!f) return false;
    const row = `${rule.row != null ? expand(rule.row, ctx) : rows.size}${ctx.piece ? `.${String(ctx.piece).padStart(3, "0")}` : ""}`;
    const k = `${list}|${row}`;
    if (!rows.has(k)) rows.set(k, Object.fromEntries(def.fields.map((x) => [x.id, x.type === "bool" ? false : x.type === "number" || x.type === "counter" ? null : ""])));
    const item = rows.get(k);
    if (f.type === "number") { const n = toNumber(value); if (n == null) return false; item[f.id] = n; }
    else if (f.type === "bool") item[f.id] = !/^(off|no|false|0)$/i.test(String(value));
    else if (f.type === "skillRef") { const s = lookup(spec.skills, value); if (!s) return false; item[f.id] = s.id; }
    else if (f.type === "counter") { const n = toNumber(value); if (n == null) return false; item[f.id] = n; }
    else item[f.id] = text(f, item[f.id]);
    // `also` fills other columns of the same row: { level = "3" } (templates).
    for (const [id, tpl] of Object.entries(rule.also ?? {})) {
      const g = def.fields.find((x) => x.id === id);
      if (!g) continue;
      const v = expand(String(tpl), ctx);
      item[id] = g.type === "number" ? toNumber(v) : g.type === "bool" ? !/^(off|no|false|0|)$/i.test(v) : v;
    }
    return true;
  }
  // A sheet field: named by `to`, or `to = "fields"` with a `key` ("hp.max" → keys = { max = "hpMax" }).
  const fieldId = area === "fields" ? key : area;
  const f = spec.fields?.[fieldId];
  if (!f) return false;
  if (f.type === "number") {
    const n = toNumber(value);
    if (n == null) return false;
    ch.fields[fieldId] = rule.append != null && typeof ch.fields[fieldId] === "number" ? ch.fields[fieldId] + n : n;
  } else ch.fields[fieldId] = text(f, ch.fields[fieldId]);
  return true;
}
