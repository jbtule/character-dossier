// Dice: faces from the spec, fair random rolls, exact outcome odds, and a goodness-of-fit test.
// No game rules: a roll is each die's face, the sum of any numbers on them, and a tally of symbols.
// No DOM; tested in Node.

const UINT32 = 2 ** 32;

/** Uniform 32-bit random integers from the platform's cryptographic generator, buffered. */
export function cryptoSource() {
  const buf = new Uint32Array(256);
  let i = buf.length;
  return () => {
    if (i === buf.length) {
      globalThis.crypto.getRandomValues(buf);
      i = 0;
    }
    return buf[i++];
  };
}

/**
 * A uniform integer in [0, n) from `next`, which returns uniform integers in [0, range).
 * Values at or above the largest multiple of n are rejected and drawn again: plain `x % n` would
 * make low results slightly more likely whenever n doesn't divide the range.
 */
export function uniformInt(n, next, range = UINT32) {
  if (!Number.isInteger(n) || n < 1 || n > range) throw new RangeError(`can't pick from ${n} faces`);
  const limit = range - (range % n);
  for (;;) {
    const x = next();
    if (x < limit) return x % n;
  }
}

const INTEGER = /^[+-]?\d+$/;

/**
 * A die's faces: [{ label, value, symbols: { symbolId: count } }].
 * `sides = N` is a numbered die 1…N (plus an optional `modifier` on its value).
 * `faces = ["", "s", "s a", "+1"]` lists each face as space-separated tokens: whole numbers add to
 * the face's value, anything else is a symbol id from the spec's `symbols`. "" is a blank face.
 */
export function dieFaces(die) {
  if (die && typeof die === "object") {
    if (!facesCache.has(die)) facesCache.set(die, parseFaces(die));
    return facesCache.get(die);
  }
  return parseFaces(die);
}

// Parsed faces per die object (specs are never mutated at runtime).
const facesCache = new WeakMap();

function parseFaces(die) {
  if (die?.sides != null) {
    if (!Number.isInteger(die.sides) || die.sides < 1) throw new Error(`sides must be a positive whole number, not ${die.sides}`);
    const mod = die.modifier ?? 0;
    return Array.from({ length: die.sides }, (_, i) => ({ label: String(i + 1), value: i + 1 + mod, symbols: {} }));
  }
  if (Array.isArray(die?.faces) && die.faces.length) {
    return die.faces.map((f) => {
      const face = { label: String(f), value: 0, symbols: {} };
      for (const t of String(f).split(/\s+/).filter(Boolean)) {
        if (INTEGER.test(t)) face.value += Number(t);
        else face.symbols[t] = (face.symbols[t] ?? 0) + 1;
      }
      return face;
    });
  }
  return null;
}

/** Does any face of this die carry a number? (Totals are shown only for pools with such dice.) */
export const isNumeric = (die) => die?.sides != null || (dieFaces(die) ?? []).some((f) => f.value !== 0);

/** Ids of the spec's dice that can be rolled (they define `sides` or `faces`). */
export const rollableDice = (spec) => Object.keys(spec.dice ?? {}).filter((id) => dieFaces(spec.dice[id]));

/** Problems with a spec's dice: bad sides, symbols that `symbols` doesn't define. */
export function checkDice(spec) {
  const problems = [];
  for (const [id, die] of Object.entries(spec.dice ?? {})) {
    let faces;
    try {
      faces = dieFaces(die);
    } catch (e) {
      problems.push(`dice.${id}: ${e.message}`);
      continue;
    }
    for (const f of faces ?? []) {
      for (const s of Object.keys(f.symbols)) {
        if (!spec.symbols?.[s]) problems.push(`dice.${id}: face "${f.label}" uses symbol "${s}", which [symbols] doesn't define`);
      }
    }
  }
  return problems;
}

/** Expand a pool { dieId: count } (or an array of die ids) into a list of die ids, in spec order. */
export function poolDice(spec, pool) {
  if (Array.isArray(pool)) return pool;
  const order = Object.keys(spec.dice ?? {});
  return Object.entries(pool ?? {})
    .sort(([a], [b]) => order.indexOf(a) - order.indexOf(b))
    .flatMap(([id, n]) => Array(Math.max(0, n | 0)).fill(id));
}

function facesFor(spec, id) {
  const faces = dieFaces(spec.dice?.[id]);
  if (!faces) throw new Error(`die "${id}" has no sides or faces`);
  return faces;
}

const addSymbols = (into, from) => {
  for (const [s, n] of Object.entries(from)) into[s] = (into[s] ?? 0) + n;
  return into;
};

/**
 * Roll a pool. Returns { dice: [{ die, face, label, value, symbols }], total, symbols }, where `face`
 * is the face's index, `total` is the sum of values (null when no die carries numbers) and `symbols`
 * tallies every symbol rolled. `next` returns uniform 32-bit integers; it defaults to crypto.
 */
export function roll(spec, pool, next = cryptoSource(), { rules = true } = {}) {
  const ids = poolDice(spec, pool);
  const dice = ids.map((id) => {
    const faces = facesFor(spec, id);
    const face = uniformInt(faces.length, next);
    const d = { die: id, face, ...faces[face], symbols: { ...faces[face].symbols } };
    // An exploding die (Savage Worlds "Aces") that lands on its top face is rolled again and added;
    // `explode = "once"` adds one more roll and stops (Cyberpunk RED's critical success).
    // `implode = "once"`: on its lowest face, one more roll is subtracted (a critical failure).
    if (rules && explodes(spec, id) && face === faces.length - 1) {
      const top = faces.length - 1, limit = spec.dice[id].explode === "once" ? 1 : MAX_ACES;
      const aces = [];
      for (let f = face; f === top && aces.length < limit; ) aces.push((f = uniformInt(faces.length, next)));
      Object.assign(d, { aces, value: aceValue(spec, id, face, aces) });
    } else if (rules && implodes(spec, id) && face === 0) {
      const aces = [uniformInt(faces.length, next)];
      Object.assign(d, { aces, value: aceValue(spec, id, face, aces) });
    }
    return d;
  });
  return { dice, ...readRoll(spec, dice, rules) };
}

// How many times one die can ace in a row before the roller stops (a d4 acing 20 times is 1 in 10¹²).
const MAX_ACES = 20;

/** Does this die explode (roll again and add on its top face)? Only numbered dice can. */
export const explodes = (spec, id) => !!spec.dice?.[id]?.explode && spec.dice[id].sides != null;

/** Does this die implode (on its lowest face, roll once more and subtract)? */
export const implodes = (spec, id) => spec.dice?.[id]?.implode === "once" && spec.dice[id].sides != null;

/** Did this die's extra throws subtract (an implode) rather than add? Known from the first face. */
export const imploded = (spec, d) => d.face === 0 && implodes(spec, d.die) && !!d.aces?.length;

/**
 * An exploding die's value: every throw's number added, its modifier counted once. An imploding
 * die (lowest face first) subtracts its extra throw instead.
 */
export function aceValue(spec, id, face, aces) {
  const d = spec.dice[id];
  const sign = face === 0 && implodes(spec, id) ? -1 : 1;
  return face + 1 + sign * aces.reduce((t, f) => t + f + 1, 0) + (d.modifier ?? 0);
}

/**
 * Total and symbol tally for rolled dice. With the spec's `keepHighestWith` (Savage Worlds: the
 * Wild Die) and that die in the roll, the total is the highest numbered die, not the sum, and
 * `kept` says which die that was.
 */
export function readRoll(spec, dice, rules = true) {
  const numeric = dice.some((d) => isNumeric(spec.dice[d.die]));
  const symbols = dice.reduce((acc, d) => addSymbols(acc, d.symbols), {});
  if (!numeric) return { total: null, symbols };
  const keep = rules && spec.keepHighestWith && dice.some((d) => d.die === spec.keepHighestWith);
  if (keep) {
    let kept = -1;
    dice.forEach((d, i) => { if (isNumeric(spec.dice[d.die]) && (kept < 0 || d.value > dice[kept].value)) kept = i; });
    return { total: dice[kept].value, kept, symbols };
  }
  return { total: dice.reduce((t, d) => t + d.value, 0), symbols };
}

/**
 * The spec's `rollWarnings` a rolled result matches, as text. A warning can ask for:
 *   ones = "all"    every numbered die's first throw is a 1 (snake eyes)
 *   tops = N        at least N dice (of die `of`, if given) show their top face first throw
 *   needs = "<die>" the roll includes that die
 *   higher = a, than = b   die a rolled higher than die b (Hope over Fear)
 *   same = [a, b]          those dice rolled the same
 * A warning's `icon` replaces the ⚠ ("" for none): a with-Hope note isn't a warning.
 */
export function rollWarnings(spec, result) {
  const numbered = result.dice.filter((d) => isNumeric(spec.dice?.[d.die]));
  const one = (d) => d.face === 0; // a first throw of 1 (a 1 never aces)
  const top = (d) => d.face === dieFaces(spec.dice[d.die]).length - 1; // a first throw on the top face
  return (spec.rollWarnings ?? []).filter((w) => {
    if (w.needs && !result.dice.some((d) => d.die === w.needs)) return false;
    if (w.ones === "all") return numbered.length > 0 && numbered.every(one);
    // `tops = 2` (with `of = "d6"`): at least that many dice show their top face (two 6s on damage)
    if (w.tops) return numbered.filter((d) => (!w.of || d.die === w.of) && top(d)).length >= w.tops;
    // Two dice compared (Daggerheart's Hope and Fear): `higher = "hope", than = "fear"`, or
    // `same = ["hope", "fear"]` when they match.
    const valueOf = (id) => result.dice.find((d) => d.die === id)?.value;
    if (w.higher) {
      const [a, b] = [valueOf(w.higher), valueOf(w.than)];
      return a != null && b != null && a > b;
    }
    if (w.same) {
      const vs = w.same.map(valueOf);
      return vs.every((v) => v != null) && vs.every((v) => v === vs[0]);
    }
    return true;
  }).map((w) => w.text);
}

/**
 * Can this result be rerolled with the spec's `reroll` (Savage Worlds: a Benny)? Only rolls that
 * include its `needs` die, and not when a matched warning says `noReroll` (a Critical Failure).
 */
export function canReroll(spec, result) {
  const r = spec.reroll;
  if (!r) return false;
  if (r.needs && !result.dice.some((d) => d.die === r.needs)) return false;
  const blocked = new Set((spec.rollWarnings ?? []).filter((w) => w.noReroll).map((w) => w.text));
  return !rollWarnings(spec, result).some((t) => blocked.has(t));
}

/** A stable key for an outcome: total and symbol tally. */
export function outcomeKey({ total, symbols }) {
  const syms = Object.entries(symbols ?? {}).filter(([, n]) => n).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return JSON.stringify([total ?? null, syms]);
}

/**
 * Exact odds of every outcome (total and symbol tally) for a pool, by convolving one die at a time.
 * Returns Map(outcomeKey → { total, symbols, p }).
 */
export function distribution(spec, pool) {
  const ids = poolDice(spec, pool);
  const numeric = ids.some((id) => isNumeric(spec.dice[id]));
  let dist = new Map([[outcomeKey({ total: numeric ? 0 : null, symbols: {} }), { total: numeric ? 0 : null, symbols: {}, p: 1 }]]);
  for (const id of ids) {
    const faces = facesFor(spec, id);
    const next = new Map();
    for (const o of dist.values()) {
      for (const f of faces) {
        const out = { total: numeric ? o.total + f.value : null, symbols: addSymbols({ ...o.symbols }, f.symbols) };
        const key = outcomeKey(out);
        const p = o.p / faces.length;
        const cur = next.get(key);
        if (cur) cur.p += p;
        else next.set(key, { ...out, p });
      }
    }
    dist = next;
  }
  return dist;
}

// ---------- goodness of fit ----------

// ln Γ(x), Lanczos approximation (g = 7, n = 9), accurate to ~15 digits for x > 0.
const LANCZOS = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
  -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
export function lnGamma(x) {
  if (x < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * x)) - lnGamma(1 - x);
  x -= 1;
  let a = LANCZOS[0];
  const t = x + 7.5;
  for (let i = 1; i < 9; i++) a += LANCZOS[i] / (x + i);
  return 0.5 * Math.log(2 * Math.PI) + (x + 0.5) * Math.log(t) - t + Math.log(a);
}

/** Regularized upper incomplete gamma Q(a, x): series below a + 1, continued fraction above. */
export function gammaQ(a, x) {
  if (x <= 0) return 1;
  const lnPre = a * Math.log(x) - x - lnGamma(a);
  if (x < a + 1) {
    let sum = 1 / a;
    let term = sum;
    for (let n = 1; n < 1000; n++) {
      term *= x / (a + n);
      sum += term;
      if (Math.abs(term) < Math.abs(sum) * 1e-15) break;
    }
    return Math.max(0, 1 - sum * Math.exp(lnPre));
  }
  // Lentz's method
  const tiny = 1e-300;
  let b = x + 1 - a;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 1000; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-15) break;
  }
  return Math.exp(lnPre) * h;
}

/**
 * Pearson's chi-square test of observed counts against expected probabilities (same order).
 * Returns { statistic, df, p }: p is the chance a fair die would fit at least this badly.
 * Categories whose expected probability is 0 must have no observations (else p = 0).
 */
export function chiSquare(observed, probs) {
  const n = observed.reduce((a, b) => a + b, 0);
  let statistic = 0;
  let df = -1;
  for (let i = 0; i < observed.length; i++) {
    const e = n * probs[i];
    if (e === 0) {
      if (observed[i]) return { statistic: Infinity, df: Math.max(df, 1), p: 0 };
      continue;
    }
    statistic += (observed[i] - e) ** 2 / e;
    df++;
  }
  if (df < 1) return { statistic, df: 0, p: 1 };
  return { statistic, df, p: gammaQ(df / 2, statistic / 2) };
}

// ---------- dice in text ----------
// "2d6+1", "d8", "1d20 + 5", "2d6+1d8": dice written in a field's text, so it can offer to roll them.
// Only dice the spec has count: a "dN" maps to the spec's plain numbered die with N sides (no
// modifier of its own). Nothing else is read: "Str+d6" offers just the d6, since what "Str" means
// is the game's business.

const TERM = String.raw`(\d{0,2})d(\d{1,3})`;
const DICE_TEXT = new RegExp(String.raw`(?<![\p{L}\p{N}])${TERM}(?:\s*\+\s*${TERM})*(?:\s*([+\-−])\s*(\d{1,3})(?![\p{L}\p{N}]|\s*d\d))?(?![\p{L}\p{N}])`, "giu");
const TERM_ONE = new RegExp(TERM, "giu");
const MAX_DICE = 50;

/** The spec's die for "dN": a plain numbered die with N sides, preferring one whose id is "dN". */
function dieForSides(spec, sides) {
  const plain = Object.keys(spec.dice ?? {}).filter((id) => spec.dice[id].sides === sides && !spec.dice[id].modifier);
  return plain.includes(`d${sides}`) ? `d${sides}` : plain[0] ?? null;
}

/**
 * Dice written in text: [{ index, text, pool: [dieId, …], modifier }], in order. A match with a die
 * the spec doesn't have, no dice, or more than 50 dice is left out.
 */
export function findDice(spec, text) {
  const found = [];
  for (const m of String(text ?? "").matchAll(DICE_TEXT)) {
    const whole = m[0].trimEnd();
    const sign = m.at(-2);
    const mod = sign ? (sign === "+" ? 1 : -1) * Number(m.at(-1)) : 0;
    const diceText = sign ? whole.slice(0, whole.lastIndexOf(sign)) : whole;
    const pool = [];
    let ok = true;
    for (const t of diceText.matchAll(TERM_ONE)) {
      const id = dieForSides(spec, Number(t[2]));
      const n = t[1] === "" ? 1 : Number(t[1]);
      if (!id || n < 1) { ok = false; break; }
      pool.push(...Array(n).fill(id));
    }
    if (ok && pool.length && pool.length <= MAX_DICE) found.push({ index: m.index, text: whole, pool, modifier: mod });
  }
  return found;
}
