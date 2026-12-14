import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadSpecFile } from "../tools/spec-file.mjs";
import { roll } from "../src/engine/dice.js";
import {
  emptyLog, normalizeLog, record, setModifier, setLabel, forgetCharacter, resetFaces, replay, history, dieStats, characterSummary,
  verdict, HISTORY_LIMIT, MIN_PER_FACE,
} from "../src/engine/rolllog.js";
import { trayHtml, traitsHtml, poolHtml, resultHtml, historyHtml, statsHtml, faceShort, dieFaceLabels } from "../src/roller.js";

const spec = (id) => loadSpecFile(fileURLToPath(new URL(`../systems/${id}/system.toml`, import.meta.url)));
const eote = spec("eote");
const deadlands = spec("deadlands");
const PLAIN = { rules: false }; // plain faces: these tests are about logging, not Aces

// A source that returns the given values in order.
const script = (...values) => {
  let i = 0;
  return () => values[i++];
};

test("record counts faces per system and keeps each character's rolls, newest first", () => {
  const log = emptyLog();
  record(log, deadlands, "a", roll(deadlands, ["d6", "wild"], script(5, 0), PLAIN), 1000);
  record(log, deadlands, "a", roll(deadlands, ["d6"], script(5), PLAIN), 2000);
  record(log, deadlands, "b", roll(deadlands, ["d8"], script(2), PLAIN), 3000);
  assert.deepEqual(log.faces.deadlands.d6, [0, 0, 0, 0, 0, 2]);
  assert.deepEqual(log.faces.deadlands.wild, [1, 0, 0, 0, 0, 0]);
  assert.deepEqual(log.faces.deadlands.d8, [0, 0, 1, 0, 0, 0, 0, 0]);
  assert.deepEqual(log.characters.a, [{ t: 2000, d: [["d6", 5]] }, { t: 1000, d: [["d6", 5], ["wild", 0]] }]);
  assert.deepEqual(characterSummary(log, "a"), { rolls: 2, dice: { d6: 2, wild: 1 } });
  assert.deepEqual(characterSummary(log, "nobody"), { rolls: 0, dice: {} });
});

test("history is capped; forgetting a character keeps the device's face counts", () => {
  const log = emptyLog();
  for (let i = 0; i < HISTORY_LIMIT + 10; i++) record(log, deadlands, "a", roll(deadlands, ["d4"], script(i % 4), PLAIN), i);
  assert.equal(log.characters.a.length, HISTORY_LIMIT);
  assert.equal(log.characters.a[0].t, HISTORY_LIMIT + 9);
  assert.equal(log.faces.deadlands.d4.reduce((a, b) => a + b), HISTORY_LIMIT + 10);
  forgetCharacter(log, "a");
  assert.equal(log.characters.a, undefined);
  assert.equal(log.faces.deadlands.d4.reduce((a, b) => a + b), HISTORY_LIMIT + 10);
  resetFaces(log, "deadlands");
  assert.equal(log.faces.deadlands, undefined);
});

test("a die whose faces changed starts counting again", () => {
  const log = { faces: { deadlands: { d6: [9, 9, 9, 9] } }, characters: {} };
  record(log, deadlands, null, roll(deadlands, ["d6"], script(0), PLAIN));
  assert.deepEqual(log.faces.deadlands.d6, [1, 0, 0, 0, 0, 0]);
  assert.deepEqual(log.characters, {});
});

test("normalizeLog repairs missing or malformed storage", () => {
  assert.deepEqual(normalizeLog(null), emptyLog());
  assert.deepEqual(normalizeLog({ faces: [], characters: "x" }), emptyLog());
  const ok = { faces: { eote: {} }, characters: { a: [] } };
  assert.deepEqual(normalizeLog(ok), ok);
});

test("replay rebuilds a roll, or drops one the spec can't read any more", () => {
  const r = roll(eote, ["ability", "difficulty"], script(6, 2));
  const log = record(emptyLog(), eote, "a", r, 5);
  const back = replay(eote, log.characters.a[0]);
  assert.deepEqual({ ...back, time: undefined }, { ...r, time: undefined });
  assert.equal(back.time, 5);
  assert.equal(replay(eote, { t: 1, d: [["nope", 0]] }), null);
  assert.equal(replay(eote, { t: 1, d: [["boost", 99]] }), null);
  log.characters.a.push({ t: 0, d: [["gone", 0]] });
  assert.equal(history(eote, log, "a").length, 1);
});

test("dieStats: counts, averages and verdicts", () => {
  const log = emptyLog();
  const stats = () => Object.fromEntries(dieStats(deadlands, log).map((s) => [s.id, s]));
  assert.equal(stats().d6.n, 0);
  assert.equal(stats().d6.needed, MIN_PER_FACE * 6);
  assert.equal(stats().d6.verdict, "few");

  // Perfectly even d6 rolls: fair, average 3.5.
  for (let i = 0; i < 60; i++) record(log, deadlands, null, roll(deadlands, ["d6"], script(i % 6), PLAIN));
  let d6 = stats().d6;
  assert.equal(d6.n, 60);
  assert.equal(d6.mean, 3.5);
  assert.equal(d6.expectedMean, 3.5);
  assert.equal(d6.verdict, "fair");

  // A d6 that only rolls 6s.
  for (let i = 0; i < 60; i++) record(log, deadlands, null, roll(deadlands, ["d6"], script(5), PLAIN));
  d6 = stats().d6;
  assert.equal(d6.verdict, "unlikely");

  // Unskilled is d4 − 2: its fair average is 0.5.
  assert.equal(stats().unskilled.expectedMean, 0.5);
  // Symbol dice have no average.
  assert.equal(dieStats(eote, log).find((s) => s.id === "boost").mean, null);
});

test("verdict thresholds", () => {
  assert.equal(verdict({ p: 0.5 }, 3), "few");
  assert.equal(verdict({ p: 0.5 }, 0), "fair");
  assert.equal(verdict({ p: 0.005 }, 0), "odd");
  assert.equal(verdict({ p: 0.0005 }, 0), "unlikely");
});

// ---------- roller markup ----------

test("the tray offers every rollable die; the pool removes by position", () => {
  const tray = trayHtml(eote);
  for (const id of Object.keys(eote.dice)) assert.match(tray, new RegExp(`data-add-die="${id}"`));
  assert.match(poolHtml(eote, []), /Add dice/);
  const pool = poolHtml(eote, ["ability", "ability", "setback"]);
  assert.equal(pool.match(/data-remove-die="\d"/g).length, 3);
  assert.match(pool, /aria-label="Remove Setback"/);
});

test("results show faces, totals and symbol tallies", () => {
  const dl = resultHtml(deadlands, roll(deadlands, ["d8", "unskilled"], script(7, 0), PLAIN));
  assert.match(dl, /<b>8<\/b>/);
  assert.match(dl, /<b>−1<\/b>/); // unskilled rolled 1, minus 2
  assert.match(dl, /Unskilled \(d4−2\): −1 \(1 − 2\)/);
  assert.match(dl, /Total<\/small> <b>7<\/b>/);

  const e = resultHtml(eote, roll(eote, ["ability", "proficiency", "setback"], script(6, 11, 0)));
  assert.doesNotMatch(e, /Total/);
  assert.match(e, /<b>SA<\/b>/);
  assert.match(e, /<b>Tr<\/b>/);
  assert.match(e, /<b>—<\/b>/);
  assert.match(e, /<b>1<\/b> Success/);
  assert.match(e, /<b>1<\/b> Triumph/);
  assert.match(e, /Setback: Blank/);
  assert.match(resultHtml(eote, roll(eote, ["boost"], script(0))), /All blanks/);
});

test("face short labels", () => {
  assert.equal(faceShort(eote, "force", { value: 0, symbols: { dark: 2 } }), "DD");
  assert.equal(faceShort(deadlands, "d6", { value: 4, symbols: {} }), "4");
});

test("history and stats render, escaping names", () => {
  const log = emptyLog();
  assert.match(historyHtml(eote, []), /No rolls yet/);
  record(log, eote, "a", roll(eote, ["ability"], script(3)), Date.UTC(2026, 0, 2));
  const h = historyHtml(eote, history(eote, log, "a"));
  assert.match(h, /datetime="2026-01-02T00:00:00.000Z"/);
  assert.match(h, /SS/);

  const s = statsHtml(eote, dieStats(eote, log), characterSummary(log, "a"), "<Kira>");
  assert.match(s, /&lt;Kira&gt;: 1 recent roll · 1 Ability/);
  assert.match(s, /Roll it 39 more times/); // ability: 8 faces × 5 = 40, one rolled
  assert.doesNotMatch(s, /<Kira>/);
  assert.equal(s.match(/class="die-stats"/g).length, 1); // only dice rolled here get a chart
  assert.match(s, /Not rolled here yet: Boost, Proficiency, Setback, Difficulty, Challenge, Force\./);
  assert.match(s, /id="roll-reset"/);
  assert.doesNotMatch(statsHtml(eote, dieStats(eote, emptyLog()), characterSummary(emptyLog(), "a"), "A"), /roll-reset/);
  assert.match(s, /<caption>Ability faces<\/caption>/);
});

test("3D dice print the physical die's faces", () => {
  assert.deepEqual(dieFaceLabels(deadlands, "unskilled"), ["1", "2", "3", "4"]); // the −2 isn't on the die
  assert.deepEqual(dieFaceLabels(deadlands, "d6"), ["1", "2", "3", "4", "5", "6"]);
  assert.deepEqual(dieFaceLabels(eote, "boost"), ["", "", "S", "SA", "AA", "A"]);
  assert.deepEqual(dieFaceLabels(eote, "proficiency").at(-1), "Tr");
});

test("a concealed result has the same layout, with faces, totals and tooltips hidden", () => {
  const r = roll(deadlands, ["d8", "d6"], script(7, 2), PLAIN);
  const shown = resultHtml(deadlands, r);
  const hidden = resultHtml(deadlands, r, { concealed: true });
  assert.match(hidden, /class="rolled-dice concealed" aria-hidden="true"/);
  assert.match(hidden, /class="roll-sum concealed" aria-hidden="true"/);
  assert.doesNotMatch(hidden, /title="d8: 8"/); // no tooltip giving the face away
  assert.match(shown, /title="d8: 8"/);
  // Same dice, same faces and totals in the markup: only visibility differs, so sizes match.
  const strip = (h) => h.replace(/ concealed" aria-hidden="true/g, "").replace(/ title="[^"]*"/g, "");
  assert.equal(strip(hidden), strip(shown));
});

test("stats offer to roll what a fairness check still needs", () => {
  const log = emptyLog();
  record(log, eote, "a", roll(eote, ["ability"], script(3)));
  const s = statsHtml(eote, dieStats(eote, log), characterSummary(log, "a"), "A");
  // The rolled die: 8 faces × 5 = 40 needed, 1 rolled.
  assert.match(s, /data-check="ability">Roll 39 now</);
  // Everything still needed, for every die: ability 39 + boost 30 + proficiency 60 + setback 30
  // + difficulty 40 + challenge 60 + force 60.
  assert.match(s, /data-check="all">Roll the 319 dice needed to check them all</);
  const full = emptyLog();
  for (const [id, die] of Object.entries(eote.dice)) {
    for (let i = 0; i < die.faces.length * 5; i++) record(full, eote, null, roll(eote, [id], script(i % die.faces.length)));
  }
  // Enough rolls everywhere: nothing needed, but more on offer, a full throw at a time.
  const enough = statsHtml(eote, dieStats(eote, full), characterSummary(full, "a"), "A");
  assert.doesNotMatch(enough, /Roll \d+ now|needed to check/);
  assert.match(enough, /data-check="ability" data-more="150">Roll 150 more</);
  assert.match(enough, /data-check="all" data-more="150">Roll 150 of each die</);
});

test("a roll from a skill keeps its name and modifier: logged, totalled and shown", () => {
  const r = roll(deadlands, ["d8"], script(4), PLAIN); // rolls a 5
  r.label = "Shooting";
  r.modifier = 2;
  r.total += 2;
  const log = record(emptyLog(), deadlands, "a", r, 1000);
  assert.deepEqual(log.characters.a[0], { t: 1000, d: [["d8", 4]], s: "Shooting", m: 2 });
  const back = replay(deadlands, log.characters.a[0]);
  assert.equal(back.total, 7);
  assert.equal(back.label, "Shooting");
  assert.match(resultHtml(deadlands, r), /Total<\/small> <b>7<\/b> <small>\(5 \+ 2\)<\/small>/);
  assert.match(historyHtml(deadlands, [back]), /<input class="for" type="text" maxlength="60" data-roll-time="1000" value="Shooting" placeholder="Add label"/);
  // Plain rolls are unchanged.
  const plain = record(emptyLog(), deadlands, "a", roll(deadlands, ["d8"], script(4), PLAIN), 1);
  assert.deepEqual(plain.characters.a[0], { t: 1, d: [["d8", 4]] });
});

test("a logged roll's modifier can change after the roll; its faces can't", () => {
  const r = roll(deadlands, ["d6", "d6"], script(3, 5), PLAIN);
  const log = record(emptyLog(), deadlands, "c1", { ...r, label: "Bolt", modifier: 1, total: r.total + 1 }, 1000);
  setModifier(log, "c1", 1000, -2);
  const [h] = history(deadlands, log, "c1");
  assert.equal(h.modifier, -2);
  assert.equal(h.total, r.total - 2);
  assert.deepEqual(h.dice.map((d) => d.face), r.dice.map((d) => d.face));
  setModifier(log, "c1", 1000, 0);
  assert.equal(history(deadlands, log, "c1")[0].modifier, undefined);
  // Face counts are untouched; an unknown roll is ignored.
  assert.deepEqual(setModifier(log, "c1", 5, 3), log);
});

test("a result shows the highest and lowest numbered die when there are several", () => {
  const two = resultHtml(deadlands, roll(deadlands, ["d6", "d8"], script(1, 6), PLAIN));
  assert.match(two, /Highest<\/small> <b>7<\/b>.*Lowest<\/small> <b>2<\/b>/);
  assert.doesNotMatch(resultHtml(deadlands, roll(deadlands, ["d6"], script(1), PLAIN)), /Highest/);
  assert.doesNotMatch(resultHtml(eote, roll(eote, ["ability", "ability"], script(1, 2))), /Highest/);
});

test("characteristic roll buttons show their dice and modifier, and carry the full name", () => {
  const html = traitsHtml(deadlands, "Attributes", [{ id: "vigor", label: "Vigor", short: "Vig", pool: ["d12", "wild"], modifier: 1 }]);
  assert.match(html, /<span class="traits-title">Attributes<\/span>/);
  assert.match(html, /data-roll-char="vigor" aria-label="Roll Vigor: 1 d12, 1 Wild die \+1" title="Vigor"><span>Vig<\/span>/);
  assert.match(html, /<small>\+1<\/small>/);
  assert.equal(traitsHtml(deadlands, "Attributes", []), "");
});

test("a logged roll's label can be added, changed or cleared later", () => {
  const r = roll(deadlands, ["d6"], script(3), PLAIN);
  const log = record(emptyLog(), deadlands, "c1", r, 1000);
  assert.equal(history(deadlands, log, "c1")[0].label, undefined);
  setLabel(log, "c1", 1000, "  vs. the bandit  ");
  assert.equal(history(deadlands, log, "c1")[0].label, "vs. the bandit");
  setLabel(log, "c1", 1000, "x".repeat(80));
  assert.equal(history(deadlands, log, "c1")[0].label.length, 60);
  setLabel(log, "c1", 1000, "");
  assert.equal(history(deadlands, log, "c1")[0].label, undefined);
  // Every roll in History has a label box, empty or not.
  assert.match(historyHtml(deadlands, history(deadlands, log, "c1")), /<input class="for"[^>]*value=""[^>]*placeholder="Add label"/);
});

test("stats explain how fairness is checked, closed unless asked to stay open", () => {
  const html = statsHtml(eote, dieStats(eote, emptyLog()), characterSummary(emptyLog(), "a"), "A");
  assert.match(html, /<details class="fair-help" id="fair-help"><summary>How is fairness checked\?<\/summary>/);
  assert.match(html, /chi-square \(χ²\) test/);
  assert.match(html, /at least 5 times/); // MIN_PER_FACE
  assert.match(statsHtml(eote, dieStats(eote, emptyLog()), characterSummary(emptyLog(), "a"), "A", { helpOpen: true }), /id="fair-help" open>/);
});

test("an aced roll logs every throw and replays with its aces", () => {
  const log = emptyLog();
  const r = roll(deadlands, ["d6", "wild"], script(5, 2, 1)); // d6 6, ace 3 (= 9); wild 2
  record(log, deadlands, "a", r, 1000);
  assert.deepEqual(log.faces.deadlands.d6, [0, 0, 1, 0, 0, 1]); // both throws count toward fairness
  assert.deepEqual(log.characters.a[0].d, [["d6", 5, 2], ["wild", 1]]);
  const [h] = history(deadlands, log, "a");
  assert.equal(h.dice[0].value, 9);
  assert.equal(h.total, 9); // keeps the higher die (the Wild Die rolled 2)
  assert.equal(h.kept, 0);
  assert.match(resultHtml(deadlands, r), /Ace 6 \+ 3/);
  assert.match(resultHtml(deadlands, r), /<small>Result<\/small> <b>9<\/b>/);
});

test("a skill roll remembers its skill, so History shows its warnings", () => {
  const log = emptyLog();
  const r = { ...roll(deadlands, ["d10", "wild"], script(0, 4)), skill: "weirdScience", label: "Weird Science" };
  record(log, deadlands, "a", r, 1000);
  assert.equal(log.characters.a[0].k, "weirdScience");
  const h = history(deadlands, log, "a");
  assert.equal(h[0].skill, "weirdScience");
  assert.match(historyHtml(deadlands, h), /Malfunction: the Weird Science die shows a 1/);
  assert.match(resultHtml(deadlands, r), /class="roll-warn" role="alert"/);
  assert.doesNotMatch(resultHtml(deadlands, r, { concealed: true }), /roll-warn/); // not while the dice roll
});
