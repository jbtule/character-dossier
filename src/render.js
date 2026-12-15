// Widgets. Each layout section type in the spec maps to one function here.
// Inputs carry data-* attributes that app.js uses to write edits back to the character.
// Computed values are wrapped in [data-out] so they can refresh without re-rendering inputs.
import {
  computeSheet, evaluateInSheet, trackerMax, skillPool, isCareerSkill, interpolate, counterMax, counterValue,
  validPortrait, characteristicModifier, skillModifier, signed,
} from "./engine/sheet.js";
import { findDice } from "./engine/dice.js";
import { dieEdges, textOn } from "./color.js";
import { themeFor } from "./themes.js";

export const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const attrs = (o) => Object.entries(o).filter(([, v]) => v != null && v !== false).map(([k, v]) => (v === true ? k : `${k}="${esc(v)}"`)).join(" ");
const numStr = (v) => (v == null || v === "" ? "" : String(v));
const show = (r) => (r?.status === "ok" ? esc(r.value) : "—");

export function renderSheet(ctx) {
  const { spec, character } = ctx;
  ctx.sheet = computeSheet(spec, character);
  const sections = (spec.layout ?? []).map((sec) => {
    const fn = WIDGETS[sec.type];
    if (!fn) return panel(sec, `<p class="error">Unknown section type “${esc(sec.type)}”.</p>`);
    return sec.locked ? withLock(ctx, sec, fn(ctx, sec)) : fn(ctx, sec);
  });
  const header = sections.shift() ?? "";
  return { header, body: sections.join("") + problems(ctx) };
}

/**
 * The compact bar shown at the top once the header scrolls away: name, every tracker
 * (current/max), the spec's `summary` stats (derived values or number fields) and active conditions.
 */
export function miniSummary(ctx) {
  const { spec, character } = ctx;
  ctx.sheet ??= computeSheet(spec, character);
  const nameId = (spec.layout ?? []).find((s) => s.type === "header")?.fields?.[0];
  const short = (name) => (name.length <= 10 ? name : shortLabel(name));
  const chip = (value, label, full) => `<span class="mini-stat" title="${esc(full)}"><b>${value}</b><small>${esc(label)}</small></span>`;
  // A tracker with `compact = false` stays off the bar (death saves: only needed at 0 HP).
  const trackers = (spec.trackers ?? []).filter((t) => t.compact !== false).map((t) => {
    const max = trackerMax(spec, character, ctx.sheet, t);
    const cur = character.trackers?.[t.id] ?? 0;
    return chip(esc(max.status === "ok" ? `${cur}/${max.value}` : cur), t.short ?? short(t.label), t.label);
  });
  const stats = (spec.summary ?? []).map((id) => {
    const d = ctx.sheet.derived[id];
    const f = spec.fields?.[id];
    const v = d ? show(d) : esc(character.fields?.[id] ?? "—");
    const name = spec.derived?.[id]?.label ?? f?.label ?? id;
    return chip(v, short(name), name);
  });
  const conds = (spec.conditions ?? []).filter((c) => character.conditions?.[c.id]).map((c) => `<span class="mini-cond">${esc(c.label)}</span>`);
  // Name beside the buttons; active conditions and stats under them, the bar's full width.
  return `<span class="mini-main"><span class="mini-top"><span class="mini-name">${esc(nameId ? character.fields?.[nameId] || "Unnamed" : "")}</span></span>${conds.length ? `<span class="mini-conds">${conds.join("")}</span>` : ""}<span class="mini-stats">${[...trackers, ...stats].join("")}</span></span>`;
}

/** The compact bar's portrait: a button that opens the full-size picture (app.js), or "". */
export function miniPortrait(ctx) {
  const { character } = ctx;
  if (!validPortrait(character.portrait)) return "";
  return `<button class="mini-pic-btn" data-portrait-view aria-label="View the portrait full size"><img class="mini-pic" src="${esc(character.portrait)}" alt=""></button>`;
}

/** Re-render only computed outputs (after typing). */
export function refreshOutputs(ctx, root) {
  ctx.sheet = computeSheet(ctx.spec, ctx.character);
  for (const el of root.querySelectorAll("[data-out]")) {
    const html = OUTPUTS[el.dataset.out.split(":")[0]]?.(ctx, ...el.dataset.out.split(":").slice(1));
    if (html != null && el.innerHTML !== html) el.innerHTML = html;
  }
  const p = root.querySelector("[data-problems]");
  const html = problems(ctx);
  if (p) p.outerHTML = html || '<div data-problems hidden></div>';
}

// Each panel carries its name for the phone section index (app.js builds the index from these).
// A layout entry's `short` is the index label; otherwise a long name is clipped.
const NAV_DEFAULTS = { skills: "Skills", notes: "Notes", characteristics: "Characteristics", trackers: "Trackers" };
const shortLabel = (name) => (name.length <= 8 ? name : name.split(" ")[0].length <= 8 ? name.split(" ")[0] : `${name.slice(0, 6)}.`);

function panel(sec, inner, title, tools = "", { nav: navigable = true } = {}) {
  const span = sec.span ?? (sec.type === "skills" || sec.type === "header" ? "full" : "half");
  const name = sec.label ?? title ?? NAV_DEFAULTS[sec.type] ?? sec.type;
  // A section is a jump point (the section strip and its menu), unless its parts are (notes).
  const nav = navigable ? { id: `sec-${sec.list ?? sec.type}`, "data-nav": name, "data-nav-short": sec.short ?? shortLabel(name) } : { id: `sec-${sec.list ?? sec.type}` };
  return `<section ${attrs({ class: `panel span-${span}`, ...nav })}>${title ? `<h2>${esc(title)}${tools}</h2>` : ""}${inner}</section>`;
}

// ---------- field inputs ----------

/** A tracker's reminder, shown while it's above 0 ("-{n} to all Trait rolls"). */
function trackerNote(ctx, t) {
  const n = +(ctx.character.trackers?.[t.id] ?? 0);
  return t.note && n > 0 ? `<p class="tnote${t.kind === "resource" ? " resource" : ""}">${esc(t.note.replaceAll("{n}", n))}</p>` : "";
}

// ---------- conditions ----------
// The spec's `conditions` are on/off states (Shaken, Distracted…) shown as toggle buttons in the
// trackers panel. Active ones list their `note`, a one-line reminder of what they do.

function conditions(ctx) {
  const list = ctx.spec.conditions ?? [];
  if (!list.length) return "";
  const on = ctx.character.conditions ?? {};
  const chips = list.map((c) => `<button ${attrs({ class: on[c.id] ? "cond on" : "cond", "data-cond": c.id, "aria-pressed": String(!!on[c.id]), title: c.note ?? null })}>${esc(c.label)}</button>`).join("");
  const notes = list.filter((c) => on[c.id] && c.note).map((c) => `<li><b>${esc(c.label)}:</b> ${esc(c.note)}</li>`).join("");
  return `<div class="conds" role="group" aria-label="Conditions">${chips}</div>${notes ? `<ul class="cond-notes">${notes}</ul>` : ""}`;
}

// ---------- locked sections ----------
// A layout section with `locked = true` holds what's set at character creation and changes only
// at certain times (advancement): characteristics, skills, talents. It shows normally but can't be
// edited until its lock button (in its heading) is pressed. ctx.unlocked is a Set of unlocked
// sections' keys; app.js keeps it only until the page reloads or the character changes, and makes
// a locked section's inputs read-only (rolling its skills still works).

/** The key that names a locked section: its list, or its type. */
export const lockKey = (sec) => (sec.list ? `l:${sec.list}` : `s:${sec.type}`);

const LOCK_SHUT = '<svg class="shut" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>';
const LOCK_OPEN = '<svg class="open" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.7-1.5"/></svg>';

function withLock(ctx, sec, html) {
  const key = lockKey(sec);
  const open = !!ctx.unlocked?.has(key);
  const name = sec.label ?? (sec.list ? ctx.spec.lists?.[sec.list]?.label : null) ?? NAV_DEFAULTS[sec.type] ?? sec.type;
  const button = `<button ${attrs({ class: "lock", "data-lock": key, "aria-pressed": String(open), "aria-label": open ? `Lock ${name}` : `Unlock ${name} to edit`, title: open ? `Done: lock ${name}` : `Unlock ${name} to edit` })}>${LOCK_SHUT}${LOCK_OPEN}</button>`;
  const marked = html.replace("<section ", `<section ${open ? "data-unlocked" : "data-locked"} `);
  // The lock goes at the end of the heading, after any eye; a section without one gets it first.
  return marked.includes("</h2>") ? marked.replace("</h2>", `${button}</h2>`) : marked.replace(/(<section [^>]*>)/, `$1<div class="lock-row">${button}</div>`);
}

// ---------- privacy ----------
// Private fields and lists get an eye button. They start hidden (blurred and inert); the eye
// reveals them. ctx.shown is a Set of revealed keys: "f:<fieldId>" for a field, "l:<listId>" for a list.

const fieldKey = (id) => `f:${id}`;
const listKey = (id) => `l:${id}`;
const isHidden = (ctx, key) => !ctx.shown?.has(key);
const privacy = (ctx, key) => (key ? { "data-private": true, inert: isHidden(ctx, key) } : {});
const listIsPrivate = (def) => !!(def.private || def.fields?.some((f) => f.private));

/** Names of the sheet's private sections, in layout order (for the print question). */
export function privateSections(spec) {
  const names = [];
  for (const sec of spec.layout ?? []) {
    if (sec.type === "list" && spec.lists?.[sec.list] && listIsPrivate(spec.lists[sec.list])) names.push(sec.label ?? spec.lists[sec.list].label);
    for (const id of sec.type === "list" ? [] : [...(sec.fields ?? []), ...(sec.badges ?? []), ...(sec.extra ?? [])]) {
      if (spec.fields?.[id]?.private) names.push(spec.fields[id].label ?? id);
    }
  }
  return names;
}

const EYE_OPEN = '<svg class="open" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_SHUT = '<svg class="shut" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7a9.6 9.6 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
function eye(ctx, key, name) {
  const hidden = isHidden(ctx, key);
  return `<button class="eye" ${attrs({ "data-eye": key, "aria-pressed": String(hidden), "aria-label": `Hide ${name}`, title: hidden ? `Show ${name}` : `Hide ${name}` })}>${EYE_OPEN}${EYE_SHUT}</button>`;
}

/** A field's label, with an eye button when the field is private. */
function fieldLabel(ctx, id) {
  const l = `<label for="f-${esc(id)}">${esc(label(ctx, id))}</label>`;
  return ctx.spec.fields?.[id]?.private ? `<div class="lbl">${l}${eye(ctx, fieldKey(id), label(ctx, id))}</div>` : l;
}

// A one-line textarea: text that wraps onto more lines instead of being cut off (app.js keeps it one line).
const wrapBox = (a, value) => `<textarea rows="1" ${attrs({ ...a, class: ["wrap", a.class].filter(Boolean).join(" ") })}>${esc(value)}</textarea>`;

function fieldInput(ctx, fieldId, { wrap = false, ...extra } = {}) {
  const f = ctx.spec.fields?.[fieldId] ?? { type: "text", label: fieldId };
  const v = ctx.character.fields?.[fieldId];
  extra = { ...extra, ...privacy(ctx, f.private && fieldKey(fieldId)) };
  if (wrap && f.type === "text") return wrapBox({ "data-field": fieldId, id: `f-${fieldId}`, ...extra }, v);
  if (f.type === "longtext") return `<textarea ${attrs({ "data-field": fieldId, id: `f-${fieldId}`, ...extra })}>${esc(v)}</textarea>`;
  return `<input ${attrs({ "data-field": fieldId, id: `f-${fieldId}`, value: f.type === "number" ? numStr(v) : (v ?? ""), inputmode: f.type === "number" ? "numeric" : null, ...extra })}>`;
}

const label = (ctx, id) => ctx.spec.fields?.[id]?.label ?? ctx.spec.derived?.[id]?.label ?? id;

/** A small stat box: derived values are read-only outputs, fields are inputs. */
function statBox(ctx, id) {
  if (ctx.spec.derived?.[id]) return `<div><output data-out="derived:${esc(id)}">${show(ctx.sheet.derived[id])}</output><small>${esc(label(ctx, id))}</small></div>`;
  // Typed in, not worked out: drawn as a field (styles.css), with a faint 0 when it's empty.
  const zero = ctx.spec.fields?.[id]?.type === "number" ? { placeholder: "0" } : {};
  return `<div class="typed">${fieldInput(ctx, id, { "aria-label": label(ctx, id), ...zero })}<small>${esc(label(ctx, id))}</small></div>`;
}

// ---------- dice ----------

// A die with `text` (e.g. "d8") shows as a labelled chip; otherwise as a colored shape.
export function dieIcon(d, die, spec) {
  // A die color that nearly matches the panel gets an outline in that mode (color.js dieEdges).
  const color = d.color ?? "#888";
  const edge = dieEdges(color, themeFor(spec).surfaces);
  const ring = (need) => (need ? "var(--mute)" : "var(--die)");
  const style = `--die:${esc(color)}${edge.light || edge.dark ? `;--die-edge:light-dark(${ring(edge.light)},${ring(edge.dark)})` : ""}`;
  // A labelled die's text is white or dark ink, whichever reads better on its color (a pale Hope die).
  if (d.text != null) return `<i class="die die-text" style="${style};--die-ink:${esc(textOn(color, "#1b1915"))}" title="${esc(d.label ?? die)}">${esc(d.text)}</i>`;
  return `<i class="die die-${esc(d.shape ?? "circle")}" style="${style}" title="${esc(d.label ?? die)}"></i>`;
}

function dice(ctx, pool) {
  const out = [];
  for (const [die, n] of Object.entries(pool ?? {})) {
    const d = ctx.spec.dice?.[die] ?? {};
    for (let i = 0; i < n; i++) out.push(dieIcon(d, die, ctx.spec));
  }
  const total = Object.entries(pool ?? {}).map(([die, n]) => (n ? `${n} ${ctx.spec.dice?.[die]?.label ?? die}` : "")).filter(Boolean).join(", ");
  return `<span class="sr">${esc(total || "No dice")}</span>${out.join("")}`;
}

/** A skill's flat bonus after its dice (d20 +5), when the spec has a `skillModifier`. */
function bonus(ctx, skillId) {
  const n = skillModifier(ctx.spec, ctx.character, ctx.sheet, skillId);
  return n == null ? "" : `<b class="sbonus">${esc(signed(n))}</b>`;
}

// ---------- widgets ----------

const WIDGETS = {
  header(ctx, sec) {
    const [nameId, ...rest] = sec.fields ?? [];
    // The name wraps onto a second line rather than running under the ⋯ button.
    const name = nameId ? `<h1>${fieldInput(ctx, nameId, { wrap: true, placeholder: label(ctx, nameId), "aria-label": label(ctx, nameId), autocomplete: "off" })}</h1>` : "";
    const ids = rest.map((id) => `<span>${fieldLabel(ctx, id)}${fieldInput(ctx, id, { wrap: true })}</span>`).join("");
    const badges = (sec.badges ?? []).map((id) => statBox(ctx, id)).join("");
    const pic = ctx.character.portrait;
    const who = ctx.character.fields?.[nameId] || "this character";
    // The portrait is a button: tapping it opens the full-size picture (app.js).
    const portrait = validPortrait(pic) ? `<button class="portrait-btn" data-portrait-view aria-label="View the portrait of ${esc(who)} full size"><img class="portrait" ${attrs({ src: pic, alt: `Portrait of ${who}` })}></button>` : "";
    return `<div class="who">${portrait}<div class="who-name">${name}</div><div class="ids">${ids}</div></div><div class="xp">${badges}</div>`;
  },

  characteristics(ctx, sec) {
    const list = ctx.spec.characteristics ?? [];
    // `characteristicValues` turns the number input into a picker of labelled values (e.g. die types).
    const values = ctx.spec.characteristicValues;
    const control = (c) => {
      const v = ctx.character.characteristics?.[c.id];
      if (!values) return `<input ${attrs({ "data-char": c.id, value: numStr(v), inputmode: "numeric", "aria-label": c.label })}>`;
      const opts = `<option value="">—</option>` + values.map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(v ?? "") ? "selected" : ""}>${esc(o.label)}</option>`).join("");
      return `<select ${attrs({ "data-char": c.id, "aria-label": c.label })}>${opts}</select>`;
    };
    // With a `characteristicModifier` formula, each dial shows its modifier underneath (+2).
    const mod = (c) => (ctx.spec.characteristicModifier ? `<b class="cmod" data-out="charMod:${esc(c.id)}">${OUTPUTS.charMod(ctx, c.id)}</b>` : "");
    const inner = `<div class="chars" style="--n:${list.length}">${list.map((c) => `<div class="ch"><div class="dial">${control(c)}</div>${mod(c)}<span>${esc(c.label)}</span></div>`).join("")}</div>`;
    return panel(sec, inner, sec.label ?? "Characteristics");
  },

  trackers(ctx, sec) {
    const gauges = (ctx.spec.trackers ?? []).map((t) => `<div class="g"><b>${esc(t.label)}</b><div data-out="tracker:${esc(t.id)}" class="tw">${OUTPUTS.tracker(ctx, t.id)}</div><span class="ctl"><button class="btn" ${attrs({ "data-tracker": t.id, "data-d": -1, "aria-label": `${t.label} down` })}>−</button><span class="n"><span data-out="trackerN:${esc(t.id)}">${OUTPUTS.trackerN(ctx, t.id)}</span> / ${t.maxField ? fieldInput(ctx, t.maxField, { class: "max", "aria-label": label(ctx, t.maxField), placeholder: "—" }) : `<span data-out="trackerMax:${esc(t.id)}">${OUTPUTS.trackerMax(ctx, t.id)}</span>`}</span><button class="btn" ${attrs({ "data-tracker": t.id, "data-d": 1, "aria-label": `${t.label} up` })}>+</button></span>${trackerNote(ctx, t)}</div>`).join("");
    const extra = sec.extra?.length ? `<div class="mini">${sec.extra.map((id) => statBox(ctx, id)).join("")}</div>` : "";
    return panel(sec, `<div class="gauges">${gauges}</div>${conditions(ctx)}${extra}`, sec.label ?? "Trackers");
  },

  skills(ctx, sec) {
    const { spec, character } = ctx;
    const abbr = Object.fromEntries((spec.characteristics ?? []).map((c) => [c.id, c.abbr ?? c.label]));
    const rankLabel = (n) => spec.skillRankLabels?.[n - 1] ?? `rank ${n}`;
    const row = (s) => {
      const r = character.skills?.[s.id] ?? 0;
      const max = s.maxRank ?? spec.skillMaxRank ?? 5; // a skill's own `maxRank` (e.g. saves: proficient only)
      const car = sec.careerSkills ? `<input type="checkbox" class="car" ${attrs({ "data-career": s.id, checked: isCareerSkill(character, s.id), "aria-label": `${s.label}: ${sec.careerLabel ?? "career skill"}` })}>` : "<span></span>";
      return `<div class="sk">${car}
        <span class="nm">${esc(s.label)}<em>${esc(abbr[s.characteristic] ?? "")}</em></span>
        <span class="pips">${Array.from({ length: max }, (_, i) => `<button ${attrs({ "data-rank": s.id, "data-r": i + 1, class: i < r ? "on" : null, "aria-label": `${s.label} ${rankLabel(i + 1)}`, title: spec.skillRankLabels ? rankLabel(i + 1) : null, "aria-pressed": String(i < r) })}></button>`).join("")}</span>
        <button type="button" class="pool" data-roll-skill="${esc(s.id)}" aria-label="Roll ${esc(s.label)}" title="Roll ${esc(s.label)}"><span data-out="pool:${esc(s.id)}">${OUTPUTS.pool(ctx, s.id)}</span></button></div>`;
    };
    const groupHtml = (g) => `<div class="grp">${esc(g)}</div>` + (spec.skills ?? []).filter((s) => s.group === g).map(row).join("");
    const columns = sec.columns ?? [spec.skillGroups ?? []];
    const usedDice = Object.keys(spec.skillRoll ?? {}).filter((d) => spec.dice?.[d]?.text == null && !spec.dice?.[d]?.hideInKey);
    const key = `<div class="key">${sec.careerSkills ? `<span><input type="checkbox" class="car" checked disabled aria-hidden="true">${esc(sec.careerLabel ?? "career skill")}</span>` : ""}${usedDice.map((d) => `<span>${dice(ctx, { [d]: 1 }).replace(/<span class="sr">.*?<\/span>/, "")}${esc(spec.dice?.[d]?.label ?? d)}</span>`).join("")}</div>`;
    const inner = `<div class="head"><h2>${esc(sec.label ?? "Skills")}</h2>${key}</div><div class="skills" style="--cols:${columns.length}">${columns.map((col) => `<div>${col.map(groupHtml).join("")}</div>`).join("")}</div>`;
    return panel(sec, inner);
  },

  list(ctx, sec) {
    const def = ctx.spec.lists?.[sec.list];
    if (!def) return panel(sec, `<p class="error">No list “${esc(sec.list)}” in the spec.</p>`);
    const items = ctx.character.lists?.[sec.list] ?? [];
    const body = def.display === "cards" ? cards(ctx, sec.list, def, items) : table(ctx, sec.list, def, items);
    const singular = def.itemLabel ?? def.fields?.find((f) => f.role === "title")?.label ?? def.fields?.[0]?.label ?? "item";
    const meter = def.meter ? `<div class="meter" data-out="meter:${esc(sec.list)}" aria-live="polite">${OUTPUTS.meter(ctx, sec.list)}</div>` : "";
    const title = sec.label ?? def.label;
    const priv = listIsPrivate(def);
    const tools = priv ? eye(ctx, listKey(sec.list), title) : "";
    // Adding to a hidden private list reveals it, so the new item can be filled in.
    // A list section's `extra` stat boxes sit above its items (a spell list's save DC and attack bonus).
    const extra = sec.extra?.length ? `<div class="mini">${sec.extra.map((id) => statBox(ctx, id)).join("")}</div>` : "";
    return panel(sec, `${extra}${body}<button ${attrs({ class: "add", "data-add": sec.list, "data-reveal": priv ? listKey(sec.list) : null })}>Add ${esc(singular.toLowerCase())}</button>${meter}`, title, tools);
  },

  notes(ctx, sec) {
    const ids = sec.fields ?? ["notes"];
    // With several fields (Deadlands: Background and Notes), each is its own jump point.
    const own = ids.length > 1;
    const navOf = (id) => (own ? attrs({ id: `sec-note-${id}`, "data-nav": label(ctx, id), "data-nav-short": ctx.spec.fields?.[id]?.short ?? shortLabel(label(ctx, id)) }) : "");
    // Long text gets a tall box; a one-line field (Size, Armor) stays one full-width line.
    const cls = (id) => (ctx.spec.fields?.[id]?.type === "longtext" ? "big" : "line");
    const inner = `<div class="notes">${ids.map((id) => `<div ${navOf(id)}>${fieldLabel(ctx, id)}${fieldInput(ctx, id, { class: cls(id) })}</div>`).join("")}</div>`;
    return panel(sec, inner, undefined, "", { nav: !own });
  },
};

// A list with a spec look-up (dnd5eapi.co for Fifth Edition) gets a Look up button on each row.
const lookupBtn = (def, listId, i, name) => (def.lookup ? `<button class="lookup-btn" ${attrs({ "data-lookup": listId, "data-i": i, "aria-label": `Look up ${name} on ${def.lookup.label ?? "the catalog"}`, title: `Look up on ${def.lookup.label ?? "the catalog"}` })}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="M15.5 15.5 21 21"/></svg></button>` : "");

// A counter (e.g. shots left): one pip per point, tap the last full pip to spend one, Reload to refill.
function counter(ctx, listId, i, f, item) {
  const max = counterMax(f, item);
  if (!max) return "";
  const cur = counterValue(f, item);
  const name = `${f.label} ${i + 1}`;
  const priv = privacy(ctx, (f.private || ctx.spec.lists[listId].private) && listKey(listId));
  const ids = { "data-ctr": listId, "data-i": i, "data-f": f.id };
  const pips = Array.from({ length: max }, (_, k) => `<button ${attrs({ ...ids, "data-v": k + 1, class: k < cur ? "pip on" : "pip", "aria-label": `${name}: ${k + 1} of ${max}`, "aria-pressed": String(k < cur), ...priv })}></button>`).join("");
  return `<span class="ctr"><span class="pips-row">${pips}</span><b>${cur}/${max}</b><button ${attrs({ ...ids, "data-reload": true, class: "btn reload", "aria-label": `Refill ${name}`, ...priv })}>${esc(f.refillLabel ?? "Reload")}</button></span>`;
}

// Dice written in a field marked `roll = true` ("2d6+1 damage"): a chip for each, beside the field,
// that opens the roller with them loaded (app.js). Updated as the text is typed (data-out).
const DIE_GLYPH = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3.5"/><circle cx="9" cy="9" r="1.3"/><circle cx="15" cy="15" r="1.3"/><circle cx="15" cy="9" r="1.3"/><circle cx="9" cy="15" r="1.3"/></svg>';
function diceChips(ctx, listId, i, fieldId) {
  const def = ctx.spec.lists?.[listId];
  const f = def?.fields?.find((x) => x.id === fieldId);
  const item = ctx.character.lists?.[listId]?.[i];
  if (!f || !item) return "";
  const found = findDice(ctx.spec, item[f.id]);
  if (!found.length) return "";
  const title = def.fields.find((x) => x.role === "title") ?? def.fields[0];
  const name = String(item[title?.id] ?? "").trim();
  const label = name ? `${name}: ${f.label}` : f.label;
  return found.map((d) => `<button type="button" class="dice-chip" ${attrs({ "data-roll-dice": d.pool.join(" "), "data-roll-mod": d.modifier || null, "data-roll-label": label, "aria-label": `Roll ${d.text}${name ? ` for ${name}` : ""}`, title: `Roll ${d.text}` })}>${DIE_GLYPH}${esc(d.text)}</button>`).join("");
}

function itemInput(ctx, listId, i, f, item, opts = {}) {
  const html = itemControl(ctx, listId, i, f, item, opts);
  if (!f.roll) return html;
  const priv = privacy(ctx, (f.private || ctx.spec.lists[listId].private) && listKey(listId));
  return `${html}<span ${attrs({ class: "dice-chips", "data-out": `diceChips:${listId}:${i}:${f.id}`, ...priv })}>${diceChips(ctx, listId, i, f.id)}</span>`;
}

function itemControl(ctx, listId, i, f, item, { wrap = false, ...extra } = {}) {
  if (f.type === "counter") return counter(ctx, listId, i, f, item);
  const v = item[f.id];
  const base = { "data-list": listId, "data-i": i, "data-f": f.id, "aria-label": `${f.label} ${i + 1}`, ...extra, ...privacy(ctx, (f.private || ctx.spec.lists[listId].private) && listKey(listId)) };
  if (f.type === "bool") return `<input type="checkbox" ${attrs({ ...base, checked: !!v })}>`;
  if (f.type === "longtext") return `<textarea class="te" ${attrs({ ...base, placeholder: f.label })}>${esc(v)}</textarea>`;
  if (f.type === "skillRef") {
    const opts = ctx.spec.skills ?? [];
    return `<select ${attrs(base)}><option value="">Skill…</option>${opts.map((s) => `<option value="${esc(s.id)}" ${s.id === v ? "selected" : ""}>${esc(s.label)}</option>`).join("")}</select>`;
  }
  // A one-line textarea, so long text wraps onto more lines instead of being cut off.
  if (wrap && f.type === "text" && !f.options) return wrapBox(base, v);
  const list = f.options ? `opt-${listId}-${f.id}` : null;
  return `<input ${attrs({ ...base, value: f.type === "number" ? numStr(v) : (v ?? ""), inputmode: f.type === "number" ? "numeric" : null, list })}>`;
}

function datalists(listId, def) {
  return def.fields.filter((f) => f.options).map((f) => `<datalist id="opt-${esc(listId)}-${esc(f.id)}">${f.options.map((o) => `<option value="${esc(o)}">`).join("")}</datalist>`).join("");
}

function cards(ctx, listId, def, items) {
  if (!items.length) return `<p class="empty">None yet.</p>${datalists(listId, def)}`;
  const fields = def.fields ?? [];
  return `<div class="tl">${items.map((item, i) => {
    const title = fields.find((f) => f.role === "title");
    const badges = fields.filter((f) => f.role === "badge");
    const stats = fields.filter((f) => f.role === "stat");
    const rest = fields.filter((f) => !f.role);
    const head = `<div class="th">${title ? itemInput(ctx, listId, i, title, item, { class: "tn", placeholder: title.label, wrap: true }) : ""}${badges.map((f) => `<label>${esc(f.label)} ${itemInput(ctx, listId, i, f, item, { class: "num" })}</label>`).join("")}${lookupBtn(def, listId, i, item[title?.id] || (def.itemLabel ?? "item").toLowerCase())}<button class="del" ${attrs({ "data-del": listId, "data-i": i, "aria-label": `Remove ${item[title?.id] || `${title?.label ?? "item"} ${i + 1}`}` })}>×</button></div>`;
    const restHtml = rest.map((f) => {
      if (f.type === "longtext") return itemInput(ctx, listId, i, f, item);
      if (f.type === "counter") return counterMax(f, item) ? `<div class="row">${esc(f.label)} ${counter(ctx, listId, i, f, item)}</div>` : "";
      // A pool from a skill opens the dice roller with it loaded (app.js).
      const rollSkill = item[f.id];
      const skillName = ctx.spec.skills?.find((x) => x.id === rollSkill)?.label;
      const roll = f.type === "skillRef" && f.showRoll
        ? (skillName
          ? `<button type="button" class="pool" data-roll-skill="${esc(rollSkill)}" aria-label="Roll ${esc(skillName)}" title="Roll ${esc(skillName)}"><span data-out="itemPool:${esc(listId)}:${i}:${esc(f.id)}">${OUTPUTS.itemPool(ctx, listId, i, f.id)}</span></button>`
          : `<span class="pool" data-out="itemPool:${esc(listId)}:${i}:${esc(f.id)}">${OUTPUTS.itemPool(ctx, listId, i, f.id)}</span>`)
        : "";
      return `<div class="row">${esc(f.label)} ${itemInput(ctx, listId, i, f, item, { wrap: true })}${roll}</div>`;
    });
    // Keep the skill/roll row right under the title, like the reference sheet.
    const firstRef = rest.findIndex((f) => f.type === "skillRef");
    const before = firstRef >= 0 ? restHtml.splice(firstRef, 1) : [];
    const statsHtml = stats.length ? `<div class="stats">${stats.map((f) => `<label${f.type === "number" ? "" : ' class="wide"'}>${esc(f.label)}${itemInput(ctx, listId, i, f, item)}</label>`).join("")}</div>` : "";
    return `<div class="tc">${head}${before.join("")}${statsHtml}${restHtml.join("")}</div>`;
  }).join("")}</div>${datalists(listId, def)}`;
}

// Cells with suggestions stay inputs (for the dropdown), so give them room for the longest suggestion.
const suggestWidth = (f) => (f.options?.length ? `min-width:${Math.min(20, Math.max(...f.options.map((o) => String(o).length)))}ch` : null);

function table(ctx, listId, def, items) {
  const cols = (def.fields ?? []).filter((f) => f.type !== "longtext");
  const subs = (def.fields ?? []).filter((f) => f.type === "longtext");
  if (!items.length) return `<p class="empty">None yet.</p>${datalists(listId, def)}`;
  const rows = items.map((item, i) => {
    const main = `<tr class="${subs.length ? "has-sub" : ""}">${cols.map((f) => `<td>${itemInput(ctx, listId, i, f, item, { class: f.type === "number" ? "num" : null, wrap: true, style: suggestWidth(f) })}</td>`).join("")}<td>${lookupBtn(def, listId, i, item.name || `row ${i + 1}`)}<button class="del" ${attrs({ "data-del": listId, "data-i": i, "aria-label": `Remove row ${i + 1}` })}>×</button></td></tr>`;
    const sub = subs.map((f) => `<tr class="sub"><td colspan="${cols.length + 1}">${itemInput(ctx, listId, i, f, item)}</td></tr>`).join("");
    return main + sub;
  }).join("");
  return `<div class="scroll"><table><thead><tr>${cols.map((f) => `<th>${esc(f.label)}</th>`).join("")}<th></th></tr></thead><tbody>${rows}</tbody></table></div>${datalists(listId, def)}`;
}

// ---------- computed outputs ----------

const OUTPUTS = {
  derived: (ctx, id) => show(ctx.sheet.derived[id]),
  pool: (ctx, skillId) => dice(ctx, skillPool(ctx.spec, ctx.character, skillId)) + bonus(ctx, skillId),
  diceChips,
  charMod: (ctx, id) => esc(signed(characteristicModifier(ctx.spec, ctx.character.characteristics?.[id])) || "—"),
  itemPool(ctx, listId, i, fieldId) {
    const skillId = ctx.character.lists?.[listId]?.[i]?.[fieldId];
    return skillId ? dice(ctx, skillPool(ctx.spec, ctx.character, skillId)) + bonus(ctx, skillId) : "";
  },
  tracker(ctx, id) {
    const t = ctx.spec.trackers.find((x) => x.id === id);
    const max = trackerMax(ctx.spec, ctx.character, ctx.sheet, t);
    const cur = ctx.character.trackers?.[id] ?? 0;
    const n = max.status === "ok" && max.value > 0 ? Math.min(60, max.value) : 10;
    // A resource (LUCK, Bennies) is something to spend, not harm: it fills with the highlight, not red.
    return `<div class="bar${t.kind === "resource" ? " resource" : ""}" aria-hidden="true">${Array.from({ length: n }, (_, i) => `<i class="${i < cur ? "on" : ""}"></i>`).join("")}</div>`;
  },
  trackerN: (ctx, id) => esc(ctx.character.trackers?.[id] ?? 0),
  trackerMax(ctx, id) {
    const t = ctx.spec.trackers.find((x) => x.id === id);
    return show(trackerMax(ctx.spec, ctx.character, ctx.sheet, t));
  },
  meter(ctx, listId) {
    const m = ctx.spec.lists[listId].meter;
    const v = evaluateInSheet(ctx.sheet, m.value);
    const mx = evaluateInSheet(ctx.sheet, m.max);
    const ok = v.status === "ok" && mx.status === "ok";
    const over = ok && v.value > mx.value;
    const pct = ok ? Math.min(100, mx.value ? (v.value / mx.value) * 100 : 100) : 0;
    const msg = over && m.overNote ? `<span class="warn">${esc(interpolate(m.overNote, ctx.sheet))}</span> ` : "";
    return `<div class="mrow"><b>${esc(m.label)}</b><span class="n">${show(v)} / ${show(mx)}</span></div><div class="mbar"><i class="${over ? "over" : ""}" style="width:${pct}%"></i></div><p class="note">${msg}${esc(m.note ?? "")}</p>`;
  },
};

function problems(ctx) {
  const errs = ctx.sheet.errors;
  if (!errs.length) return "";
  return `<section class="panel span-full problems" data-problems><h2>Formula problems</h2><p class="note">The system spec has formulas that didn’t evaluate. These values show as “—”.</p><ul>${errs.map((e) => `<li><b>${esc(e.where)}</b>${e.formula ? ` <code>${esc(e.formula)}</code>` : ""}: ${esc(e.error)}</li>`).join("")}</ul></section>`;
}
