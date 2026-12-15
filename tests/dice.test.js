import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadSpecFile } from "../tools/spec-file.mjs";
import {
  uniformInt, cryptoSource, dieFaces, isNumeric, rollableDice, checkDice, poolDice, roll, distribution,
  outcomeKey, gammaQ, chiSquare, findDice,
} from "../src/engine/dice.js";

const spec = (id) => loadSpecFile(fileURLToPath(new URL(`../systems/${id}/system.toml`, import.meta.url)));
const eote = spec("eote");
const deadlands = spec("deadlands");

// Statistical tests compare real crypto rolls with exact odds. A fair generator fails one of them
// only by chance, with probability ALPHA; at one in a million per test a false alarm is negligible.
const ALPHA = 1e-6;

// Deterministic 32-bit generator for tests that must not depend on chance (sfc32).
function seeded(seed) {
  let a = 0x9e3779b9, b = 0x243f6a88, c = 0xb7e15162, d = seed >>> 0;
  const next = () => {
    const t = (((a + b) >>> 0) + d) >>> 0;
    d = (d + 1) >>> 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) >>> 0;
    c = ((c << 21) | (c >>> 11)) >>> 0;
    c = (c + t) >>> 0;
    return t;
  };
  for (let i = 0; i < 15; i++) next();
  return next;
}

// A source that returns the given values in order.
const script = (...values) => {
  let i = 0;
  return () => {
    if (i >= values.length) throw new Error("script ran out of values");
    return values[i++];
  };
};

// ---------- fairness of the face picker (exact, no chance involved) ----------

test("uniformInt maps every input range to faces with exactly equal weight", () => {
  // Feed every value of an 8-bit source once, in order. Each face must come up the same number
  // of times; only the leftover values above the largest multiple of n are thrown away.
  const range = 256;
  for (let n = 1; n <= 100; n++) {
    let x = 0;
    const next = () => x++;
    const limit = range - (range % n);
    const counts = new Array(n).fill(0);
    while (x < limit) counts[uniformInt(n, next, range)]++;
    assert.ok(counts.every((c) => c === limit / n), `n = ${n}: ${counts}`);
    assert.equal(x, limit);
  }
});

test("uniformInt rejects the top of the range instead of wrapping it", () => {
  // 2^32 - 1 is above the largest multiple of 6, so it is skipped and 5 is used.
  assert.equal(uniformInt(6, script(2 ** 32 - 1, 5)), 5);
  assert.equal(uniformInt(6, script(2 ** 32 - 5)), (2 ** 32 - 5) % 6);
  assert.equal(uniformInt(1, script(123456)), 0);
  assert.throws(() => uniformInt(0, script(0)), RangeError);
  assert.throws(() => uniformInt(2.5, script(0)), RangeError);
});

test("cryptoSource returns 32-bit integers", () => {
  const next = cryptoSource();
  for (let i = 0; i < 1000; i++) {
    const x = next();
    assert.ok(Number.isInteger(x) && x >= 0 && x < 2 ** 32);
  }
});

// ---------- faces ----------

test("numbered dice: sides and modifier", () => {
  assert.deepEqual(dieFaces({ sides: 3 }).map((f) => [f.label, f.value]), [["1", 1], ["2", 2], ["3", 3]]);
  assert.deepEqual(dieFaces({ sides: 4, modifier: -2 }).map((f) => f.value), [-1, 0, 1, 2]);
  assert.throws(() => dieFaces({ sides: 0 }), /sides/);
  assert.throws(() => dieFaces({ sides: 2.5 }), /sides/);
});

test("faces list symbols and numbers", () => {
  const faces = dieFaces({ faces: ["", "s", "s a", "s s", "+1", "-1 a"] });
  assert.deepEqual(faces.map((f) => f.symbols), [{}, { s: 1 }, { s: 1, a: 1 }, { s: 2 }, {}, { a: 1 }]);
  assert.deepEqual(faces.map((f) => f.value), [0, 0, 0, 0, 1, -1]);
  assert.equal(isNumeric({ faces: ["s", "a"] }), false);
  assert.equal(isNumeric({ faces: ["-1", "0", "+1"] }), true);
  assert.equal(isNumeric({ sides: 6 }), true);
  assert.equal(dieFaces({ label: "display only" }), null);
});

test("shipped specs: every die is rollable and every symbol is defined", () => {
  for (const s of [eote, deadlands]) {
    assert.deepEqual(checkDice(s), [], s.id);
    assert.deepEqual(rollableDice(s), Object.keys(s.dice), s.id);
  }
  assert.deepEqual(checkDice({ dice: { x: { faces: ["s"] } } }), ['dice.x: face "s" uses symbol "s", which [symbols] doesn\'t define']);
  assert.deepEqual(checkDice({ dice: { x: { sides: -1 } } }), ["dice.x: sides must be a positive whole number, not -1"]);
});

test("EotE dice have the published face counts", () => {
  const count = (id) => {
    const tally = {};
    for (const f of dieFaces(eote.dice[id])) for (const [s, n] of Object.entries(f.symbols)) tally[s] = (tally[s] ?? 0) + n;
    return [eote.dice[id].faces.length, tally];
  };
  assert.deepEqual(count("boost"), [6, { success: 2, advantage: 4 }]);
  assert.deepEqual(count("setback"), [6, { failure: 2, threat: 2 }]);
  assert.deepEqual(count("ability"), [8, { success: 5, advantage: 5 }]);
  assert.deepEqual(count("difficulty"), [8, { failure: 4, threat: 6 }]);
  assert.deepEqual(count("proficiency"), [12, { success: 9, advantage: 8, triumph: 1 }]);
  assert.deepEqual(count("challenge"), [12, { failure: 8, threat: 8, despair: 1 }]);
  assert.deepEqual(count("force"), [12, { dark: 8, light: 8 }]);
});

// ---------- rolling (deterministic) ----------

test("poolDice expands counts in spec order", () => {
  assert.deepEqual(poolDice(eote, { difficulty: 2, ability: 1, boost: 0 }), ["ability", "difficulty", "difficulty"]);
  assert.deepEqual(poolDice(eote, ["setback", "boost"]), ["setback", "boost"]);
});

test("roll reports each face, the total and the symbol tally", () => {
  // Faces picked: d8 → index 7 (8), wild → 0 (1), unskilled → 3 (4 − 2 = 2)
  const r = roll(deadlands, ["d8", "wild", "unskilled"], script(7, 0, 3), { rules: false }); // plain faces: no aces, a sum
  assert.deepEqual(r.dice.map((d) => [d.die, d.face, d.label, d.value]), [["d8", 7, "8", 8], ["wild", 0, "1", 1], ["unskilled", 3, "4", 2]]);
  assert.equal(r.total, 11);
  assert.deepEqual(r.symbols, {});

  // ability index 6 = "success advantage", difficulty index 2 = "failure failure"
  const s = roll(eote, { ability: 1, difficulty: 1 }, script(6, 2));
  assert.equal(s.total, null);
  assert.deepEqual(s.symbols, { success: 1, advantage: 1, failure: 2 });
});

test("roll is reproducible from a seed and never leaves a die's faces", () => {
  const pool = { boost: 2, ability: 3, proficiency: 2, setback: 1, difficulty: 2, challenge: 1, force: 1 };
  assert.deepEqual(roll(eote, pool, seeded(42)), roll(eote, pool, seeded(42)));
  const next = seeded(7);
  for (let i = 0; i < 2000; i++) {
    for (const d of roll(eote, pool, next).dice) assert.ok(d.face >= 0 && d.face < eote.dice[d.die].faces.length);
  }
});

test("rolling a die without faces fails clearly", () => {
  assert.throws(() => roll({ dice: { x: { label: "X" } } }, ["x"], seeded(1)), /no sides or faces/);
});

// ---------- exact odds ----------

// Every combination of faces, listed out: the slow, obviously-right way to get a pool's odds.
function bruteForce(s, ids) {
  const faces = ids.map((id) => dieFaces(s.dice[id]));
  const numeric = ids.some((id) => isNumeric(s.dice[id]));
  const out = new Map();
  const total = faces.reduce((n, f) => n * f.length, 1);
  for (let k = 0; k < total; k++) {
    let rest = k;
    let sum = 0;
    const symbols = {};
    for (const f of faces) {
      const face = f[rest % f.length];
      rest = Math.floor(rest / f.length);
      sum += face.value;
      for (const [sym, n] of Object.entries(face.symbols)) symbols[sym] = (symbols[sym] ?? 0) + n;
    }
    const key = outcomeKey({ total: numeric ? sum : null, symbols });
    out.set(key, (out.get(key) ?? 0) + 1 / total);
  }
  return out;
}

const assertSameOdds = (actual, expected) => {
  assert.deepEqual([...actual.keys()].sort(), [...expected.keys()].sort());
  for (const [k, p] of expected) assert.ok(Math.abs(actual.get(k).p - p) < 1e-12, `${k}: ${actual.get(k).p} vs ${p}`);
};

test("distribution matches listing every combination", () => {
  for (const [s, pool] of [
    [deadlands, ["d8", "wild", "unskilled"]],
    [deadlands, ["d12", "d12"]],
    [eote, ["ability", "ability", "difficulty", "boost"]],
    [eote, ["proficiency", "challenge", "setback"]],
    [eote, ["force", "force"]],
  ]) {
    const dist = distribution(s, pool);
    assertSameOdds(dist, bruteForce(s, pool));
    assert.ok(Math.abs([...dist.values()].reduce((a, o) => a + o.p, 0) - 1) < 1e-12);
  }
});

test("2d6 totals have the familiar odds", () => {
  const dist = distribution(deadlands, { d6: 2 });
  const p = (t) => dist.get(outcomeKey({ total: t, symbols: {} }))?.p ?? 0;
  for (let t = 2; t <= 12; t++) assert.ok(Math.abs(p(t) - (6 - Math.abs(7 - t)) / 36) < 1e-12, `total ${t}`);
});

// ---------- chi-square ----------

test("chi-square p-values match published tables", () => {
  // 5% critical values for 1, 5, 10 and 30 degrees of freedom; 0.1% for 11.
  for (const [df, x, p] of [[1, 3.841, 0.05], [5, 11.070, 0.05], [10, 18.307, 0.05], [30, 43.773, 0.05], [11, 31.264, 0.001]]) {
    assert.ok(Math.abs(gammaQ(df / 2, x / 2) - p) < p * 1e-3, `df ${df}: ${gammaQ(df / 2, x / 2)}`);
  }
  assert.equal(gammaQ(3, 0), 1);
  assert.ok(Math.abs(gammaQ(1, 2) - Math.exp(-2)) < 1e-14); // Q(1, x) = e^-x
});

test("chiSquare: perfect fit, impossible outcomes, and degrees of freedom", () => {
  assert.deepEqual(chiSquare([10, 10, 10], [1 / 3, 1 / 3, 1 / 3]), { statistic: 0, df: 2, p: 1 });
  assert.equal(chiSquare([5, 5, 1], [0.5, 0.5, 0]).p, 0);
  assert.equal(chiSquare([5, 5, 0], [0.5, 0.5, 0]).df, 1);
});

// ---------- the real thing: crypto rolls against exact odds ----------

// Count faces over n rolls of one die and test the counts against equal odds.
function faceFit(s, id, n, next) {
  const faces = dieFaces(s.dice[id]).length;
  const counts = new Array(faces).fill(0);
  for (let i = 0; i < n; i++) counts[roll(s, [id], next, { rules: false }).dice[0].face]++;
  return chiSquare(counts, new Array(faces).fill(1 / faces));
}

// Roll a pool n times and test how often each outcome came up against its exact odds.
// Outcomes expected fewer than 5 times are pooled together, as the chi-square test requires.
function poolFit(s, pool, n, next) {
  const dist = distribution(s, pool);
  const seen = new Map();
  for (let i = 0; i < n; i++) {
    const k = outcomeKey(roll(s, pool, next, { rules: false })); // plain faces: aces and keep-highest are game rules
    assert.ok(dist.has(k), `rolled an impossible outcome ${k}`);
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  const observed = [];
  const probs = [];
  let rareSeen = 0;
  let rareP = 0;
  for (const [k, o] of dist) {
    if (o.p * n < 5) {
      rareSeen += seen.get(k) ?? 0;
      rareP += o.p;
    } else {
      observed.push(seen.get(k) ?? 0);
      probs.push(o.p);
    }
  }
  if (rareP > 0) {
    observed.push(rareSeen);
    probs.push(rareP);
  }
  return chiSquare(observed, probs);
}

for (const s of [eote, deadlands]) {
  for (const id of Object.keys(s.dice)) {
    test(`${s.id} ${id}: every face comes up equally often`, () => {
      const fit = faceFit(s, id, 20000 * dieFaces(s.dice[id]).length, cryptoSource());
      assert.ok(fit.p > ALPHA, `χ² = ${fit.statistic.toFixed(1)} on ${fit.df} df, p = ${fit.p}`);
    });
  }
}

test("deadlands: 3d6 totals follow their exact odds", () => {
  const fit = poolFit(deadlands, { d6: 3 }, 200000, cryptoSource());
  assert.ok(fit.p > ALPHA, `χ² = ${fit.statistic.toFixed(1)} on ${fit.df} df, p = ${fit.p}`);
});

test("deadlands: trait + wild + unskilled totals follow their exact odds", () => {
  const fit = poolFit(deadlands, ["d10", "wild", "unskilled"], 200000, cryptoSource());
  assert.ok(fit.p > ALPHA, `χ² = ${fit.statistic.toFixed(1)} on ${fit.df} df, p = ${fit.p}`);
});

test("eote: a mixed pool's symbol tallies follow their exact odds", () => {
  const fit = poolFit(eote, { ability: 2, proficiency: 1, difficulty: 2, setback: 1 }, 200000, cryptoSource());
  assert.ok(fit.p > ALPHA, `χ² = ${fit.statistic.toFixed(1)} on ${fit.df} df, p = ${fit.p}`);
});

// ---------- the tests can tell a loaded die from a fair one ----------

test("a loaded die fails the same test a fair one passes", () => {
  // A d6 that rolls a 6 one time in five instead of one in six. Seeded, so this never flakes.
  const rng = seeded(2024);
  const loaded = () => (rng() / 2 ** 32 < 0.2 ? 5 : uniformInt(5, rng));
  const counts = new Array(6).fill(0);
  for (let i = 0; i < 120000; i++) counts[loaded()]++;
  assert.ok(chiSquare(counts, new Array(6).fill(1 / 6)).p < ALPHA);

  // Plain `x % 6` on a 4-bit source (the bias rejection sampling avoids) is caught too.
  const biased = seeded(99);
  const modCounts = new Array(6).fill(0);
  for (let i = 0; i < 60000; i++) modCounts[(biased() >>> 28) % 6]++;
  assert.ok(chiSquare(modCounts, new Array(6).fill(1 / 6)).p < ALPHA);

  // The fair version of the same seeded stream passes.
  assert.ok(faceFit(deadlands, "d6", 120000, seeded(2024)).p > ALPHA);
});

test("findDice reads dice written in text, using only the spec's dice", () => {
  const f = (t) => findDice(deadlands, t).map((d) => `${d.text}=${d.pool.join(" ")}${d.modifier ? ` ${d.modifier > 0 ? "+" : ""}${d.modifier}` : ""}`);
  assert.deepEqual(f("2d6+1 damage"), ["2d6+1=d6 d6 +1"]);
  assert.deepEqual(f("2d6 damage, 3d6 with a raise"), ["2d6=d6 d6", "3d6=d6 d6 d6"]);
  assert.deepEqual(f("2d6 + 1d8 − 2"), ["2d6 + 1d8 − 2=d6 d6 d8 -2"]);
  // "Str" is the game's business: just the d6 is offered.
  assert.deepEqual(f("Str+d6"), ["d6=d6"]);
  // Not dice: ranges, units, words, dice the spec doesn't have, absurd pools.
  assert.deepEqual(f("12/24/48"), []);
  assert.deepEqual(f("1d6+5ft"), ["1d6=d6"]);
  assert.deepEqual(f("odd6 d20 99d6"), []);
  // A plain numbered die, not the unskilled d4−2, stands for "d4".
  assert.deepEqual(f("d4"), ["d4=d4"]);
  // Symbol dice systems have no dN.
  assert.deepEqual(findDice(eote, "2d6"), []);
  assert.deepEqual(findDice(spec("srd5e"), "1d20 + 5 to hit").map((d) => [d.pool, d.modifier]), [[["d20"], 5]]);
});

// ---------- game rules: aces and keep-highest (Deadlands) ----------

test("an exploding die rolls again on its top face and adds, taking its modifier once", () => {
  // d6 → 6 (index 5), aces → 6, then 2: 6 + 6 + 2 = 14. Wild → 3.
  const r = roll(deadlands, ["d6", "wild"], script(5, 5, 1, 2));
  assert.deepEqual(r.dice[0].aces, [5, 1]);
  assert.equal(r.dice[0].value, 14);
  assert.equal(r.dice[1].aces, undefined);
  // Unskilled d4−2: 4 aces into 3 → 4 + 3 − 2 = 5
  const u = roll(deadlands, ["unskilled"], script(3, 2));
  assert.equal(u.dice[0].value, 5);
  // Plain faces when asked (the fairness tests): no aces
  assert.equal(roll(deadlands, ["d6"], script(5, 5), { rules: false }).dice[0].aces, undefined);
});

test("with the Wild Die the result is the higher die, not the sum; without it, dice add", () => {
  const r = roll(deadlands, ["d8", "wild"], script(2, 4)); // d8 3, wild 5
  assert.equal(r.total, 5);
  assert.equal(r.kept, 1);
  // The kept die counts its aces: d4 rolls 4 and aces into 1 (= 5); the Wild Die rolls 6 and aces into 2 (= 8).
  const aced = roll(deadlands, ["d4", "wild"], script(3, 0, 5, 1));
  assert.deepEqual(aced.dice.map((d) => d.value), [5, 8]);
  assert.equal(aced.total, 8);
  assert.equal(aced.kept, 1);
  const dmg = roll(deadlands, ["d6", "d6"], script(1, 2)); // damage: 2 + 3
  assert.equal(dmg.total, 5);
  assert.equal(dmg.kept, undefined);
});

test("roll warnings: a critical failure on snake eyes with the Wild Die", async () => {
  const { rollWarnings } = await import("../src/engine/dice.js");
  const ws = (pool, faces) => rollWarnings(deadlands, roll(deadlands, pool, script(...faces))).map((w) => w.split(":")[0]);
  assert.deepEqual(ws(["d10", "wild"], [0, 0]), ["Critical failure"]);
  assert.deepEqual(ws(["d10", "wild"], [0, 4]), []); // one 1 is just a low die
  assert.deepEqual(ws(["d10", "wild"], [4, 0]), []);
  assert.deepEqual(ws(["d6", "d6"], [0, 0]), []); // damage (no Wild Die): two 1s are just a low roll
  assert.deepEqual(rollWarnings(eote, roll(eote, ["ability"], script(0))), []); // other games: none
});

test("a Benny can reroll a trait roll, but not a Critical Failure or a damage roll", async () => {
  const { canReroll } = await import("../src/engine/dice.js");
  const r = (pool, faces) => roll(deadlands, pool, script(...faces));
  assert.equal(canReroll(deadlands, r(["d10", "wild"], [0, 4])), true); // a trait roll can be Bennied
  assert.equal(canReroll(deadlands, r(["d10", "wild"], [0, 0])), false); // snake eyes can't
  assert.equal(canReroll(deadlands, r(["d6", "d6"], [2, 3])), false); // damage: no Wild Die
  assert.equal(canReroll(eote, roll(eote, ["ability"], script(0))), false); // no reroll rule
});

// ---------- Cyberpunk RED: a critical adds one roll, a fumble takes one away ----------

const cpr = spec("cyberpunkred");

test("explode once: a top face adds one more roll and doesn't chain", () => {
  const r = roll(cpr, ["d10"], script(9, 9)); // 10, then 10 again: 20, no third roll
  assert.deepEqual(r.dice[0].aces, [9]);
  assert.equal(r.dice[0].value, 20);
  assert.equal(r.total, 20);
});

test("implode once: a 1 takes one more roll away", async () => {
  const { aceValue, imploded } = await import("../src/engine/dice.js");
  const r = roll(cpr, ["d10"], script(0, 6)); // 1, then 7: 1 − 7 = −6
  assert.deepEqual(r.dice[0].aces, [6]);
  assert.equal(r.dice[0].value, -6);
  assert.equal(imploded(cpr, r.dice[0]), true);
  assert.equal(aceValue(cpr, "d10", 0, [6]), -6); // replayed from the log the same way
  assert.equal(roll(cpr, ["d10"], script(4)).dice[0].aces, undefined); // a 5 is just a 5
  assert.equal(roll(cpr, ["d6"], script(0)).dice[0].aces, undefined); // damage dice don't
  assert.equal(roll(cpr, ["d10"], script(0), { rules: false }).dice[0].aces, undefined);
});

test("roll warnings: two or more 6s on the damage dice", async () => {
  const { rollWarnings } = await import("../src/engine/dice.js");
  const ws = (pool, faces) => rollWarnings(cpr, roll(cpr, pool, script(...faces))).length;
  assert.equal(ws(["d6", "d6", "d6"], [5, 5, 0]), 1);
  assert.equal(ws(["d6", "d6", "d6"], [5, 4, 0]), 0);
  assert.equal(ws(["d10", "d6"], [9, 0, 5]), 0); // a 10 on the d10 isn't a 6 on a damage die
});

test("cyberpunk 2020: a 10 adds one more roll; a 1 warns of a fumble", async () => {
  const { rollWarnings } = await import("../src/engine/dice.js");
  const cp = spec("cyberpunk2020");
  assert.equal(roll(cp, ["d10"], script(9, 9)).dice[0].value, 20);
  const fumble = roll(cp, ["d10"], script(0));
  assert.equal(fumble.dice[0].value, 1); // no subtraction in 2020: just the warning
  assert.equal(rollWarnings(cp, fumble).length, 1);
  assert.equal(rollWarnings(cp, roll(cp, ["d6", "d6"], script(0, 0))).length, 0); // damage dice: no fumble
});

test("daggerheart: the Duality Dice say with Hope, with Fear, or a critical on a match", async () => {
  const { rollWarnings } = await import("../src/engine/dice.js");
  const dh = spec("daggerheart-compatible");
  const ws = (faces) => rollWarnings(dh, roll(dh, ["hope", "fear"], script(...faces))).map((w) => w.split(":")[0]);
  assert.deepEqual(ws([10, 4]), ["With Hope"]);
  assert.deepEqual(ws([2, 9]), ["With Fear"]);
  assert.deepEqual(ws([6, 6]), ["Critical success"]);
  assert.deepEqual(rollWarnings(dh, roll(dh, ["d8"], script(3))), []); // damage: no duality
  assert.equal(roll(dh, ["hope", "fear"], script(10, 4)).total, 16); // 11 + 5
});
