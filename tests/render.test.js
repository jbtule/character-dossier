import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { renderSheet } from "../src/render.js";
import { normalizeCharacter } from "../src/engine/sheet.js";
import { fileURLToPath } from "node:url";
import { loadSpecFile } from "../tools/spec-file.mjs";

const spec = loadSpecFile(fileURLToPath(new URL("../systems/eote/system.toml", import.meta.url)));
const character = normalizeCharacter(spec, JSON.parse(fs.readFileSync(new URL("./fixtures/sample-character.json", import.meta.url), "utf8")));
const html = (shown = []) => { const r = renderSheet({ spec, character, shown: new Set(shown) }); return r.header + r.body; };
const tag = (src, re) => src.match(re)?.[0] ?? "";

test("private fields start hidden, and each eye reveals only its own section", () => {
  const hidden = html();
  const shown = html(["f:motivation", "f:notes", "l:obligations"]);
  assert.match(shown, /data-eye="f:motivation"/);
  assert.match(shown, /data-eye="l:obligations"/);
  assert.doesNotMatch(shown, /data-eye="l:weapons"/);
  assert.match(tag(hidden, /<button[^>]*data-add="obligations"[^>]*>/), /data-reveal="l:obligations"/);
  assert.doesNotMatch(tag(hidden, /<button[^>]*data-add="weapons"[^>]*>/), /data-reveal/);
  const onlyNotes = html(["f:notes"]);
  assert.doesNotMatch(tag(onlyNotes, /<textarea[^>]*data-field="notes"[^>]*>/), /\binert\b/);
  assert.match(tag(onlyNotes, /<textarea[^>]*data-field="motivation"[^>]*>/), /\binert\b/);
  for (const re of [/<textarea[^>]*data-field="motivation"[^>]*>/, /<textarea[^>]*data-field="notes"[^>]*>/]) {
    assert.match(tag(shown, re), /data-private/);
    assert.doesNotMatch(tag(shown, re), /\binert\b/);
    assert.match(tag(hidden, re), /\binert\b/);
  }
  if (character.lists.obligations.length) {
    assert.match(tag(hidden, /<(?:input|textarea)[^>]*data-list="obligations"[^>]*data-f="type"[^>]*>/), /\binert\b/);
    assert.doesNotMatch(tag(hidden, /<input[^>]*data-list="obligations"[^>]*data-f="magnitude"[^>]*>/), /data-private/);
  }
  assert.doesNotMatch(tag(hidden, /<(?:input|textarea)[^>]*data-field="name"[^>]*>/), /data-private/);
});

test("Deadlands renders die-type attributes and text dice", () => {
  const dl = loadSpecFile(fileURLToPath(new URL("../systems/deadlands/system.toml", import.meta.url)));
  const ch = normalizeCharacter(dl, JSON.parse(fs.readFileSync(new URL("./fixtures/deadlands-character.json", import.meta.url), "utf8")));
  const r = renderSheet({ spec: dl, character: ch, shown: new Set() });
  const out = r.header + r.body;
  assert.match(out, /<select[^>]*data-char="vigor"[^>]*>.*?<option value="13" selected>d12\+1<\/option>/s);
  assert.match(out, /class="die die-text"[^>]*title="d10">d10<\/i><i class="die die-text"[^>]*title="Wild die">d6<\/i>/);
  assert.match(out, /aria-label="Shooting d10"/);
  assert.doesNotMatch(out, /class="key">[^]*?die-text[^]*?<\/div><div class="skills"/);
});

test("free-text table cells wrap; cells with suggestions stay inputs", () => {
  const dl = loadSpecFile(fileURLToPath(new URL("../systems/deadlands/system.toml", import.meta.url)));
  const ch = normalizeCharacter(dl, JSON.parse(fs.readFileSync(new URL("./fixtures/deadlands-character.json", import.meta.url), "utf8")));
  const r = renderSheet({ spec: dl, character: ch, shown: new Set() });
  const out = r.header + r.body;
  assert.match(out, /<textarea rows="1"[^>]*data-list="advances"[^>]*data-f="detail"[^>]*class="wrap"[^>]*>Shooting d8/);
  assert.match(out, /<input[^>]*data-list="advances"[^>]*data-f="kind"[^>]*list="opt-advances-kind"/);
  assert.match(out, /<input[^>]*data-list="gear"[^>]*data-f="weight"[^>]*class="num"/);
});

test("privateSections lists private fields and lists in layout order", async () => {
  const { privateSections } = await import("../src/render.js");
  const dl = loadSpecFile(fileURLToPath(new URL("../systems/deadlands/system.toml", import.meta.url)));
  assert.deepEqual(privateSections(dl), ["Background", "Character notes"]);
  assert.deepEqual(privateSections(spec), ["Obligations", "Motivation", "Character notes"]);
});

test("header fields, card titles and card lines wrap; suggestion cells get room", () => {
  const dl = loadSpecFile(fileURLToPath(new URL("../systems/deadlands/system.toml", import.meta.url)));
  const ch = normalizeCharacter(dl, JSON.parse(fs.readFileSync(new URL("./fixtures/deadlands-character.json", import.meta.url), "utf8")));
  const r = renderSheet({ spec: dl, character: ch, shown: new Set() });
  const out = r.header + r.body;
  assert.match(r.header, /<textarea rows="1"[^>]*data-field="concept"[^>]*class="wrap"[^>]*>Gunslinger<\/textarea>/);
  assert.match(r.header, /<textarea rows="1"[^>]*data-field="name"[^>]*class="wrap"/); // the big name wraps rather than run under ⋯
  assert.match(out, /<textarea rows="1"[^>]*data-list="weapons"[^>]*data-f="name"[^>]*class="wrap tn"/);
  assert.match(out, /<textarea rows="1"[^>]*data-list="weapons"[^>]*data-f="notes"[^>]*class="wrap"/);
  assert.match(out, /<input[^>]*data-list="advances"[^>]*data-f="kind"[^>]*style="min-width:[\d.]+ch"/);
});

test("weapon cards show a shots counter only when Shots has a number", () => {
  const dl = loadSpecFile(fileURLToPath(new URL("../systems/deadlands/system.toml", import.meta.url)));
  const ch = normalizeCharacter(dl, JSON.parse(fs.readFileSync(new URL("./fixtures/deadlands-character.json", import.meta.url), "utf8")));
  ch.lists.weapons.push({ name: "Knife", skill: "fighting", shots: "" });
  ch.lists.weapons[0].loaded = 4;
  const r = renderSheet({ spec: dl, character: ch, shown: new Set() });
  const out = r.body;
  const pips = out.match(/data-ctr="weapons" data-i="0" data-f="loaded" data-v="\d+" class="pip( on)?"/g) ?? [];
  assert.equal(pips.length, 6);
  assert.equal(pips.filter((p) => p.endsWith(' on"')).length, 4);
  assert.match(out, /<b>4\/6<\/b>/);
  assert.match(out, /data-ctr="weapons" data-i="0" data-f="loaded" data-reload class="btn reload"/);
  assert.doesNotMatch(out, /data-ctr="weapons" data-i="1"/);
});

test("portraits: only inline images are shown in the header", async () => {
  const { validPortrait } = await import("../src/engine/sheet.js");
  const dl = loadSpecFile(fileURLToPath(new URL("../systems/deadlands/system.toml", import.meta.url)));
  const ch = normalizeCharacter(dl, JSON.parse(fs.readFileSync(new URL("./fixtures/deadlands-character.json", import.meta.url), "utf8")));
  const header = (portrait) => renderSheet({ spec: dl, character: { ...ch, portrait }, shown: new Set() }).header;
  const png = "data:image/png;base64,iVBORw0KGgo=";
  assert.ok(validPortrait(png));
  assert.match(header(png), /<img class="portrait" src="data:image\/png;base64,iVBORw0KGgo=" alt="Portrait of Example Gunslinger">/);
  assert.match(header(png), /<button class="portrait-btn" data-portrait-view aria-label="View the portrait of Example Gunslinger full size">/);
  for (const bad of ["https://example.com/x.png", "data:text/html;base64,PGI+", "javascript:alert(1)", 'data:image/png;base64,AA" onerror="x', undefined]) {
    assert.equal(validPortrait(bad), false, String(bad));
    assert.doesNotMatch(header(bad), /<img/);
  }
});

test("conditions render as toggles, with reminders for the active ones", () => {
  const dl = loadSpecFile(fileURLToPath(new URL("../systems/deadlands/system.toml", import.meta.url)));
  const ch = normalizeCharacter(dl, { system: "deadlands", conditions: { shaken: true } });
  const out = renderSheet({ spec: dl, character: ch, shown: new Set() }).body;
  assert.equal((out.match(/data-cond="/g) ?? []).length, 5);
  assert.match(out, /class="cond on" data-cond="shaken" aria-pressed="true"/);
  assert.match(out, /class="cond" data-cond="distracted" aria-pressed="false"/);
  assert.match(out, /<li><b>Shaken:<\/b> Free actions only/);
  assert.doesNotMatch(out, /<li><b>Distracted/);
  assert.deepEqual(normalizeCharacter(dl, { system: "deadlands" }).conditions, {});
});

test("tracker reminders show their count only while the tracker is above 0", () => {
  const dl = loadSpecFile(fileURLToPath(new URL("../systems/deadlands/system.toml", import.meta.url)));
  const body = (trackers) => renderSheet({ spec: dl, character: normalizeCharacter(dl, { system: "deadlands", trackers }), shown: new Set() }).body;
  assert.match(body({ wounds: 2 }), /<p class="tnote">-2 to Pace and all Trait rolls\. A 4th Wound: Incapacitated\.<\/p>/);
  assert.doesNotMatch(body({ wounds: 0 }), /class="tnote"/);
  assert.match(body({ fatigue: 1 }), /-1 to all Trait rolls\. A 3rd level/);
});

test("every jump point carries its name and short label: sections, and each field of a notes section with several", () => {
  const dl = loadSpecFile(fileURLToPath(new URL("../systems/deadlands/system.toml", import.meta.url)));
  const body = renderSheet({ spec: dl, character: normalizeCharacter(dl, { system: "deadlands" }), shown: new Set() }).body;
  const navs = [...body.matchAll(/<(?:section|div) [^>]*id="([^"]+)"[^>]*data-nav="([^"]+)"[^>]*data-nav-short="([^"]+)"/g)].map((m) => `${m[1]}:${m[3]}`);
  assert.deepEqual(navs, ["sec-characteristics:Attrib", "sec-trackers:Cond.", "sec-skills:Skills", "sec-weapons:Weapons", "sec-edges:Edges", "sec-hindrances:Hindr.", "sec-gear:Gear", "sec-powers:Powers", "sec-advances:Adv.", "sec-note-background:Backgr.", "sec-note-notes:Notes"]);
  // The notes section itself isn't a jump point when its fields are.
  assert.doesNotMatch(body, /<section [^>]*id="sec-notes"[^>]*data-nav=/);
  // EotE's notes split the same way: Motivation and Notes.
  const eoteBody = renderSheet({ spec, character, shown: new Set() }).body;
  assert.match(eoteBody, /id="sec-note-motivation" data-nav="Motivation"/);
  // A notes section with one field stays a single jump point.
  const one = { ...spec, layout: spec.layout.map((s) => (s.type === "notes" ? { ...s, fields: ["notes"] } : s)) };
  assert.match(renderSheet({ spec: one, character, shown: new Set() }).body, /<section [^>]*id="sec-notes"[^>]*data-nav="Notes"/);
});

test("the compact bar lists trackers, summary stats and active conditions", async () => {
  const { miniSummary } = await import("../src/render.js");
  const dl = loadSpecFile(fileURLToPath(new URL("../systems/deadlands/system.toml", import.meta.url)));
  const ch = normalizeCharacter(dl, JSON.parse(fs.readFileSync(new URL("./fixtures/deadlands-character.json", import.meta.url), "utf8")));
  ch.conditions = { shaken: true };
  ch.fields.powerPoints = 20; ch.trackers.power = 18;
  const html = miniSummary({ spec: dl, character: ch });
  const stats = [...html.matchAll(/<b>([^<]*)<\/b><small>([^<]*)<\/small>/g)].map((m) => `${m[2]} ${m[1]}`);
  assert.deepEqual(stats, ["Wounds 1/3", "Fatigue 0/2", "Bennies 3/3", "Power 18/20", "Parry 6", "Toughness 9"]);
  assert.match(html, /<span class="mini-name">Example Gunslinger<\/span>/);
  assert.match(html, /<span class="mini-cond">Shaken<\/span>/);
  const { miniPortrait } = await import("../src/render.js");
  assert.equal(miniPortrait({ spec: dl, character: ch }), "");
  assert.match(miniPortrait({ spec: dl, character: { ...ch, portrait: "data:image/png;base64,iVBORw0KGgo=" } }), /<button class="mini-pic-btn" data-portrait-view/);
  assert.doesNotMatch(html, /<img/); // the stats button holds no portrait
});

test("die icons that would vanish into the panel get an outline in that mode", () => {
  const all = html();
  const icon = (label) => tag(all, new RegExp(`<i class="die[^"]*" style="[^"]*" title="${label}">`));
  // EotE dice used in skill pools: ability and proficiency stand out in both modes.
  assert.doesNotMatch(icon("Ability"), /--die-edge/);
  assert.doesNotMatch(icon("Proficiency"), /--die-edge/);
  // A setback die (black) would vanish in dark mode; render it as the key would.
  const setback = renderSheet({ spec: { ...spec, skillRoll: { setback: "1" } }, character, shown: new Set() }).body;
  assert.match(tag(setback, /<i class="die[^"]*" style="[^"]*" title="Setback">/), /--die-edge:light-dark\(var\(--die\),var\(--mute\)\)/);
});

test("skill dice pools are buttons that roll the skill", () => {
  const all = html();
  const skill = spec.skills[0];
  assert.match(all, new RegExp(`<button type="button" class="pool" data-roll-skill="${skill.id}" aria-label="Roll ${skill.label}"`));
  // The pool's dice still refresh through data-out, now inside the button.
  assert.match(all, new RegExp(`data-roll-skill="${skill.id}"[^>]*><span data-out="pool:${skill.id}">`));
});

test("locked sections: a lock in the heading, and unlocking marks them editable", () => {
  const locked = spec.layout.filter((s) => s.locked);
  assert.ok(locked.length >= 2, "EotE locks its build sections");
  const shut = html();
  // Skills: locked by default, its lock in its heading, its rolls still there.
  assert.match(shut, /<section data-locked [^>]*id="sec-skills"/);
  assert.match(shut, /<button class="lock" data-lock="s:skills" aria-pressed="false" aria-label="Unlock Skills to edit"/);
  assert.match(shut, /data-roll-skill=/);
  // Weapons lock too; gear (carried and used up in play) doesn't.
  assert.match(tag(shut, /<section[^>]*id="sec-weapons"[^>]*>/), /data-locked/);
  assert.doesNotMatch(tag(shut, /<section[^>]*id="sec-gear"[^>]*>/), /data-locked/);
  // Unlocked: marked editable, the lock says Lock.
  const r = renderSheet({ spec, character, shown: new Set(), unlocked: new Set(["s:skills"]) });
  const open = r.header + r.body;
  assert.match(open, /<section data-unlocked [^>]*id="sec-skills"/);
  assert.match(open, /data-lock="s:skills" aria-pressed="true" aria-label="Lock Skills"/);
  assert.match(tag(open, /<section[^>]*id="sec-talents"[^>]*>/), /data-locked/);
});

test("dice written in a roll field get chips that load the roller", () => {
  const dl = loadSpecFile(fileURLToPath(new URL("../systems/deadlands/system.toml", import.meta.url)));
  const ch = normalizeCharacter(dl, { system: "deadlands", lists: { powers: [{ name: "Bolt", effect: "2d6 damage, 3d6 with a raise" }], weapons: [{ name: "Colt", damage: "2d6+1", range: "12/24/48" }] } });
  const body = renderSheet({ spec: dl, character: ch, shown: new Set() }).body;
  assert.match(body, /<button type="button" class="dice-chip" data-roll-dice="d6 d6" data-roll-label="Bolt: Effect" aria-label="Roll 2d6 for Bolt"/);
  assert.match(body, /data-roll-dice="d6 d6 d6"/);
  assert.match(body, /data-roll-dice="d6 d6" data-roll-mod="1" data-roll-label="Colt: Damage"/);
  // Only fields marked roll = true: the weapon's range isn't read.
  assert.equal(body.match(/class="dice-chip"/g).length, 3);
  // The chips follow the text as it's typed.
  assert.match(body, /<span class="dice-chips" data-out="diceChips:powers:0:effect">/);
});

test("text boxes are never under 16px on screen (iOS zooms the page into smaller ones)", () => {
  const css = fs.readFileSync(new URL("../src/styles.css", import.meta.url), "utf8").replace(/@media print\{[\s\S]*$/, "");
  const small = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const [, selector, body] = m;
    if (!/(^|[\s,>(])(input|textarea|select)\b|\.roll-for|\.for\b|\.te\b/.test(selector) || /print-text|checkbox|radio/.test(selector)) continue;
    const size = body.match(/font(?:-size)?:[^;]*?\b(\d+(?:\.\d+)?)px/);
    if (size && +size[1] < 16) small.push(`${selector.trim()} (${size[1]}px)`);
  }
  assert.deepEqual(small, []);
});

test("a resource tracker (Bennies) fills with the highlight; harm (Wounds) stays red", () => {
  const dl = loadSpecFile(fileURLToPath(new URL("../systems/deadlands/system.toml", import.meta.url)));
  const ch = normalizeCharacter(dl, JSON.parse(fs.readFileSync(new URL("./fixtures/deadlands-character.json", import.meta.url), "utf8")));
  const out = renderSheet({ spec: dl, character: ch, shown: new Set() }).body;
  assert.match(out, /data-out="tracker:bennies" class="tw"><div class="bar resource"/);
  assert.match(out, /data-out="tracker:wounds" class="tw"><div class="bar"/);
});

test("an ace's throws so far read with a trailing + (or − for a critical failure)", async () => {
  const { aceSoFar } = await import("../src/roller.js");
  const dl = loadSpecFile(fileURLToPath(new URL("../systems/deadlands/system.toml", import.meta.url)));
  const d = { die: "d6", face: 5, aces: [5, 1] };
  assert.equal(aceSoFar(dl, d, 0), "Ace 6 +");
  assert.equal(aceSoFar(dl, d, 1), "Ace 6 + 6 +");
  const cpr = loadSpecFile(fileURLToPath(new URL("../systems/cyberpunkred/system.toml", import.meta.url)));
  assert.equal(aceSoFar(cpr, { die: "d10", face: 0, aces: [6] }, 0), "Critical failure 1 −");
});
