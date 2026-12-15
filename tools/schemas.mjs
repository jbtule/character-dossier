// JSON Schemas (draft 2020-12) for what the app reads and writes, built from the system specs so
// they always match: one character file schema per game (Export writes it, Import reads it), and
// the Broadcast JSON event schema. Also a readable reference page. The build publishes all three
// under /schemas/ on the site; tests validate real characters and events against them.
import fs from "node:fs";
import { THEMES } from "../src/themes.js";
import { findSpecFile, loadSpecFile } from "./spec-file.mjs";
import { SCHEMA as EVENT_SCHEMA, VERSION as EVENT_VERSION } from "../src/broadcast.js";

const DRAFT = "https://json-schema.org/draft/2020-12/schema";
const FORMAT = 2; // the character file layout Export writes (src/engine/character.js)

const label = (x, fallback) => x?.label ?? fallback;
const maybe = (type) => ({ type: [type, "null"] });

/** A list item field's value, by its type. */
function listFieldSchema(spec, f) {
  const base = { title: label(f, f.id) };
  if (f.type === "number" || f.type === "counter") return { ...base, ...maybe("number"), ...(f.type === "counter" ? { description: `Counts down from ${typeof f.max === "string" ? `the item's ${f.max}` : f.max}; unset means full.` } : {}) };
  if (f.type === "bool") return { ...base, type: "boolean" };
  if (f.type === "skillRef") return { ...base, type: "string", description: "A skill id.", enum: ["", ...(spec.skills ?? []).map((s) => s.id)] };
  return { ...base, type: "string", ...(f.options?.length ? { examples: f.options } : {}) };
}

/** The character file for one game: what Export writes and Import reads. */
export function characterSchema(spec, base = "") {
  const map = (items, value) => Object.fromEntries((items ?? []).map((x) => [x.id, value(x)]));
  const skillMax = (s) => s.maxRank ?? spec.skillMaxRank;
  return {
    $schema: DRAFT,
    $id: `${base}schemas/character-${spec.id}.schema.json`,
    // No game name or id in the title: some games' licenses keep their name out of titles (Daggerheart).
    title: "Character Dossier character file",
    description: `A ${spec.name} character file, as Export writes it and Import reads it (format ${FORMAT}, sheet version ${Number(spec.version) || 1}). Import also upgrades older files: format 1, and earlier sheet versions through the spec's updates.`,
    // The versions this schema describes, for the compatibility check (tests/schema-snapshot.test.js):
    // a breaking change needs one of them to go up.
    "x-format": FORMAT,
    "x-sheet-version": Number(spec.version) || 1,
    type: "object",
    required: ["format", "system"],
    properties: {
      format: { const: FORMAT, description: "The file layout's version." },
      system: { const: spec.id, description: `The game: ${spec.name}.` },
      systemVersion: { type: "integer", minimum: 1, description: `The game sheet's version the character was saved with (currently ${Number(spec.version) || 1}).` },
      fields: {
        type: "object",
        description: "The game's own fields, by id. Unknown ones are kept as plain values.",
        properties: Object.fromEntries(Object.entries(spec.fields ?? {}).map(([id, f]) => [id, { title: label(f, id), ...(f.type === "number" ? maybe("number") : { type: "string" }), ...(f.options?.length ? { examples: f.options } : {}) }])),
        additionalProperties: { type: ["string", "number", "boolean", "null"] },
      },
      characteristics: {
        type: "object",
        description: "Characteristic values by id (unset: null).",
        properties: map(spec.characteristics, (c) => ({ title: label(c, c.id), ...maybe("number"), ...(spec.characteristicValues ? { enum: [...spec.characteristicValues.map((v) => v.value), null], description: spec.characteristicValues.map((v) => `${v.value} = ${v.label}`).join(", ") } : {}) })),
        additionalProperties: maybe("number"),
      },
      skills: {
        type: "object",
        description: "Skill ranks by id, from 1; a skill at 0 is left out.",
        properties: map(spec.skills, (s) => ({ title: label(s, s.id), type: "integer", minimum: 1, ...(skillMax(s) ? { maximum: skillMax(s) } : {}) })),
        additionalProperties: { type: "integer", minimum: 1 },
      },
      careerSkills: { type: "array", description: "Skills marked by the sheet's career (or chipped) tick.", items: { type: "string" }, uniqueItems: true },
      trackers: {
        type: "object",
        description: "Tracker counts by id, from 0.",
        properties: map(spec.trackers, (t) => ({ title: label(t, t.id), type: "integer", minimum: 0, ...(/^\d+$/.test(String(t.max ?? "")) ? { maximum: Number(t.max) } : { description: `Up to ${t.max}.` }) })),
        additionalProperties: { type: "integer", minimum: 0 },
      },
      conditions: {
        type: "object",
        description: "The conditions that are on; ones that are off are left out.",
        properties: map(spec.conditions, (c) => ({ title: label(c, c.id), const: true })),
        additionalProperties: { const: true },
      },
      lists: {
        type: "object",
        description: "List items by list id.",
        properties: Object.fromEntries(Object.entries(spec.lists ?? {}).map(([id, def]) => [id, {
          title: label(def, id),
          type: "array",
          items: { type: "object", properties: Object.fromEntries((def.fields ?? []).map((f) => [f.id, listFieldSchema(spec, f)])), additionalProperties: { type: ["string", "number", "boolean", "null"] } },
        }])),
        additionalProperties: { type: "array", items: { type: "object" } },
      },
      journal: {
        type: "array",
        description: "Game notes, oldest first.",
        items: {
          type: "object",
          required: ["text"],
          properties: { id: { type: "string" }, t: { type: "number", description: "When it was written, in ms since 1970." }, text: { type: "string" }, pinned: { type: "boolean" } },
        },
      },
      portrait: { type: "string", description: "The portrait as a data: URL of a PNG, JPEG or WebP image." },
      color: { type: "string", pattern: "^#[0-9a-fA-F]{6}$", description: "The highlight color chosen in Style, if any." },
      theme: { enum: Object.keys(THEMES), description: "The theme chosen in Style, if any; otherwise the game's own." },
      mode: { enum: ["light", "dark"], description: "Light or dark chosen in Style, if any; otherwise the device's." },
    },
    additionalProperties: false,
  };
}

/** The Broadcast JSON events (⋯ → Broadcast…, Send to: Broadcast JSON). */
export function broadcastSchema(base = "") {
  const text = { type: "string" };
  const envelope = {
    schema: { const: EVENT_SCHEMA, description: "What this object is." },
    version: { const: EVENT_VERSION, description: "The format's version." },
    event: { enum: ["roll", "status"] },
    id: { ...text, description: "Unique to this event." },
    seq: { type: "integer", minimum: 1, description: "1, 2, 3… for each event this character sends from this device: order by it; a gap is a missing event." },
    time: { ...text, format: "date-time", description: "When it was sent, by the device's clock." },
    app: { type: "object", required: ["name"], properties: { name: { const: "Character Dossier" }, version: { type: ["string", "null"], description: "The app build." } } },
    character: {
      type: "object",
      required: ["id", "name", "system"],
      properties: {
        id: { type: ["string", "null"], description: "The character's id on this device." },
        name: text,
        system: { ...text, description: "The game's id (\"deadlands\", \"srd5e\"…)." },
        systemName: text,
        systemVersion: { type: "integer", minimum: 1, description: "The game sheet's version: game-specific ids (dice, trackers) are as of this version." },
      },
    },
  };
  const die = {
    type: "object",
    required: ["die", "label"],
    properties: {
      die: { ...text, description: "The die's id in the game's spec." },
      label: text,
      face: { type: "integer", minimum: 1, description: "Numbered dice: the face rolled first." },
      value: { type: "number", description: "Numbered dice: its value, after any aces." },
      aces: { type: "array", items: { type: "integer", minimum: 1 }, description: "Each extra throw's face, for a die that aced (or, for a critical failure, the throw taken away)." },
      symbols: { type: "object", additionalProperties: { type: "integer" }, description: "Symbol dice: the symbols on the face, by name." },
      kept: { type: "boolean", description: "With keep-highest: whether this die was kept." },
    },
  };
  return {
    $schema: DRAFT,
    $id: `${base}schemas/broadcast.schema.json`,
    title: "Character Dossier broadcast event",
    description: "One event POSTed as JSON to a Broadcast JSON webhook: a roll, or the character's status.",
    type: "object",
    required: ["schema", "version", "event", "id", "seq", "time", "app", "character"],
    properties: envelope,
    oneOf: [
      {
        properties: {
          event: { const: "roll" },
          roll: {
            type: "object",
            required: ["id", "revision", "dice", "total", "modifier"],
            properties: {
              id: { type: ["string", "null"], description: "The roll's id: the same across revisions." },
              revision: { type: "integer", minimum: 1, description: "1, then 2, 3… each time the modifier changes after the roll. Keep the latest." },
              label: { type: ["string", "null"] },
              dice: { type: "array", items: die },
              total: { type: ["number", "null"], description: "The result with the modifier (null when no die has numbers)." },
              modifier: { type: "number" },
              kept: { enum: ["highest", null] },
              symbols: { type: "object", additionalProperties: { type: "integer" }, description: "The symbol tally, by name." },
              notes: { type: "array", items: text, description: "The game's notes and warnings this roll matched." },
              rerollOf: { type: ["number", "string", "null"], description: "For a reroll, the result it replaced." },
            },
          },
        },
        required: ["roll"],
      },
      {
        properties: {
          event: { const: "status" },
          status: {
            type: "object",
            required: ["stats", "trackers", "conditions"],
            properties: {
              stats: { type: "array", items: { type: "object", required: ["id", "label"], properties: { id: text, label: text, value: { type: ["string", "number", "null"] } } } },
              trackers: { type: "array", items: { type: "object", required: ["id", "label", "value"], properties: { id: text, label: text, value: { type: "number" }, max: { type: ["number", "null"] } } } },
              conditions: { type: "array", items: { type: "object", required: ["id", "label"], properties: { id: text, label: text } } },
            },
          },
        },
        required: ["status"],
      },
    ],
  };
}

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** The reference page: what each file holds, game by game, with links to the schemas. */
export function schemaDocs(specs, base = "") {
  const rows = (items) => items.map((r) => `<tr>${r.map((c, i) => `<td>${i === 0 ? `<code>${esc(c)}</code>` : esc(c)}</td>`).join("")}</tr>`).join("");
  const table = (head, items) => (items.length ? `<table><thead><tr>${head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows(items)}</tbody></table>` : "<p>None.</p>");
  const game = (spec) => {
    const fields = Object.entries(spec.fields ?? {}).map(([id, f]) => [id, f.label ?? id, f.type ?? "text"]);
    const lists = Object.entries(spec.lists ?? {}).map(([id, def]) => [id, def.label ?? id, (def.fields ?? []).map((f) => `${f.id} (${f.type ?? "text"})`).join(", ")]);
    return `<section id="${esc(spec.id)}">
<h2>${esc(spec.forUseWith ? `For use with ${spec.forUseWith}` : spec.name)} <small><code>${esc(spec.id)}</code>, sheet version ${Number(spec.version) || 1}</small></h2>
<p><a href="character-${esc(spec.id)}.schema.json">character-${esc(spec.id)}.schema.json</a></p>
<details><summary>Fields (${fields.length})</summary>${table(["id", "Label", "Type"], fields)}</details>
<details><summary>Characteristics (${(spec.characteristics ?? []).length})</summary>${table(["id", "Label"], (spec.characteristics ?? []).map((c) => [c.id, c.label]))}</details>
<details><summary>Skills (${(spec.skills ?? []).length})</summary>${table(["id", "Label", "Max rank"], (spec.skills ?? []).map((s) => [s.id, s.label, String(s.maxRank ?? spec.skillMaxRank ?? "")]))}</details>
<details><summary>Trackers (${(spec.trackers ?? []).length})</summary>${table(["id", "Label", "Max"], (spec.trackers ?? []).map((t) => [t.id, t.label, String(t.max ?? "")]))}</details>
<details><summary>Conditions (${(spec.conditions ?? []).length})</summary>${table(["id", "Label"], (spec.conditions ?? []).map((c) => [c.id, c.label]))}</details>
<details><summary>Lists (${lists.length})</summary>${table(["id", "Label", "Item fields"], lists)}</details>
<details><summary>Dice (${Object.keys(spec.dice ?? {}).length})</summary>${table(["id", "Label"], Object.entries(spec.dice ?? {}).map(([id, d]) => [id, d.label ?? id]))}</details>
</section>`;
  };
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Character Dossier schemas</title>
<style>
:root{color-scheme:light dark;--bg:#fff;--fg:#1b1915;--mute:#5f5a52;--line:#ddd6c8;--lead:#0e6a80}
@media (prefers-color-scheme:dark){:root{--bg:#16191b;--fg:#ece6d8;--mute:#a39d92;--line:#353c40;--lead:#47b3cc}}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.5 system-ui,sans-serif}
main{max-width:880px;margin:0 auto;padding:24px max(16px,env(safe-area-inset-left))}
h1{font-size:28px;margin:0 0 8px}h2{font-size:20px;margin:28px 0 4px}h2 small{font-size:13px;font-weight:400;color:var(--mute)}
a{color:var(--lead)}p{max-width:68ch}code{font-size:.9em}
table{border-collapse:collapse;width:100%;margin:6px 0 10px;font-size:14px}th,td{text-align:left;padding:4px 8px;border-bottom:1px solid var(--line);vertical-align:top}
details{margin:2px 0}summary{cursor:pointer;color:var(--mute)}
section{border-top:1px solid var(--line);margin-top:20px}
pre{overflow-x:auto;background:color-mix(in srgb,var(--fg) 6%,transparent);padding:10px;border-radius:6px;font-size:13px}
</style>
</head>
<body>
<main>
<h1>Character Dossier schemas</h1>
<p>JSON Schemas (draft 2020-12) for the files Character Dossier reads and writes, generated from the game specs on every deploy, so they match the app on this site.</p>
<ul>
<li><strong>Character files</strong>: what Export writes and Import reads, one schema per game (below). Every file has <code>"format": ${FORMAT}</code> and the game's <code>"system"</code> id; <code>systemVersion</code> is the game sheet's version.</li>
<li><strong>Broadcast events</strong>: what ⋯ → Broadcast… sends to a Broadcast JSON webhook: <a href="broadcast.schema.json">broadcast.schema.json</a> (<code>"schema": "${EVENT_SCHEMA}"</code>, <code>"version": ${EVENT_VERSION}</code>). Order events by <code>seq</code>; a roll sent again after its modifier changes keeps its <code>roll.id</code> with a higher <code>roll.revision</code>.</li>
</ul>
<p>Ids (fields, skills, trackers, dice) come from each game's spec and only change with its sheet version. Base URL: <code>${esc(base)}schemas/</code></p>
${specs.map(game).join("\n")}
</main>
</body>
</html>
`;
}

/** Every schema the specs generate, by file name, without a site URL (the snapshot's form). */
export function generatedSchemas(base = "") {
  const root = new URL("..", import.meta.url).pathname;
  const out = {};
  for (const id of fs.readdirSync(`${root}systems`).sort()) {
    const file = findSpecFile(`${root}systems/${id}`);
    if (!file) continue;
    const spec = loadSpecFile(file);
    out[`character-${spec.id}.schema.json`] = characterSchema(spec, base);
  }
  out["broadcast.schema.json"] = broadcastSchema(base);
  return out;
}
