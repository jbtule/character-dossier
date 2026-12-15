// Dice roller markup: the tray of dice, the pool you're about to roll, results, history and stats.
// Pure functions returning HTML (tested in Node); app.js wires the dialog.
import { esc, dieIcon } from "./render.js";
import { rollableDice, isNumeric, dieFaces, rollWarnings, imploded } from "./engine/dice.js";
import { MIN_PER_FACE } from "./engine/rolllog.js";

const dieLabel = (spec, id) => spec.dice?.[id]?.label ?? id;
const symLabel = (spec, s) => spec.symbols?.[s]?.label ?? s;
const symShort = (spec, s) => spec.symbols?.[s]?.short ?? symLabel(spec, s);
const MINUS = "−";
const signed = (n) => (n < 0 ? `${MINUS}${-n}` : String(n));
const plus = (n) => (n < 0 ? `${MINUS}${-n}` : `+${n}`);

/** Symbols as words: "Success ×2, Advantage". */
function symbolsText(spec, symbols, sep = ", ") {
  return Object.entries(symbols).filter(([, n]) => n).map(([s, n]) => `${symLabel(spec, s)}${n > 1 ? ` ×${n}` : ""}`).join(sep);
}

/** A face in a few characters: "8", "SA", "D D", "—" for blank. */
export function faceShort(spec, die, face) {
  if (isNumeric(spec.dice[die])) return signed(face.value);
  const parts = Object.entries(face.symbols).flatMap(([s, n]) => Array(n).fill(symShort(spec, s)));
  return parts.length ? parts.join("") : "—";
}

/**
 * What's printed on each face of the physical die, for the 3D dice: the number on a numbered die
 * (before any modifier), or the symbols' short labels ("" for a blank face).
 */
export function dieFaceLabels(spec, id) {
  const d = spec.dice[id];
  const faces = dieFaces(d);
  if (d.sides != null) return faces.map((f) => f.label);
  return faces.map((f) => {
    const s = faceShort(spec, id, f);
    return s === "—" ? "" : s;
  });
}

/** An aced die's throws, as printed on the die: "6 + 6 + 2" (or "1 − 7" for one that imploded). */
const aceChain = (spec, d) => [d.face, ...d.aces].map((f) => f + 1).join(imploded(spec, d) ? ` ${MINUS} ` : " + ");

/** What the spec calls an aced die: "Ace" unless the die names it (explodeLabel, implodeLabel). */
const aceLabel = (spec, d) => {
  const die = spec.dice[d.die];
  return imploded(spec, d) ? die.implodeLabel ?? "Critical failure" : die.explodeLabel ?? "Ace";
};

/**
 * An aced die's throws so far, while it's still being thrown again: "Ace 6 + 6 +" after its
 * second throw (`landed` = 1), "Critical failure 1 −" for one that imploded.
 */
export function aceSoFar(spec, d, landed) {
  const sep = imploded(spec, d) ? MINUS : "+";
  const throws = [d.face, ...d.aces].slice(0, landed + 1).map((f) => f + 1);
  return `${aceLabel(spec, d)} ${throws.join(` ${sep} `)} ${sep}`;
}

/** A face in words, for screen readers and tooltips. */
function faceText(spec, die, face) {
  const d = spec.dice[die];
  if (face.aces?.length) {
    const mod = d.modifier ? ` ${d.modifier < 0 ? MINUS : "+"} ${Math.abs(d.modifier)}` : "";
    return `${signed(face.value)} (${aceLabel(spec, { ...face, die }).toLowerCase()}: ${aceChain(spec, { ...face, die })}${mod})`;
  }
  if (isNumeric(d)) {
    const mod = d.modifier ? ` (${face.label} ${d.modifier < 0 ? MINUS : "+"} ${Math.abs(d.modifier)})` : "";
    return `${signed(face.value)}${mod}`;
  }
  return symbolsText(spec, face.symbols) || "Blank";
}

/** Buttons for every rollable die in the system. */
export function trayHtml(spec) {
  return rollableDice(spec).map((id) =>
    `<button type="button" class="tray-die" data-add-die="${esc(id)}" aria-label="Add ${esc(dieLabel(spec, id))}">${dieIcon(spec.dice[id], id, spec)}<span>${esc(dieLabel(spec, id))}</span></button>`).join("");
}

/**
 * Buttons to roll each characteristic on its own (games with `characteristicRoll`), above the tray:
 * items are { id, label, short (shown on the button, e.g. "Agi"), pool: [dieId, …], modifier }. `title` names the group ("Attributes").
 */
export function traitsHtml(spec, title, items) {
  if (!items.length) return "";
  const mod = (m) => (m ? `<small>${esc(plus(m))}</small>` : "");
  return `<span class="traits-title">${esc(title)}</span>${items.map((t) =>
    `<button type="button" class="trait-roll" data-roll-char="${esc(t.id)}" aria-label="Roll ${esc(t.label)}: ${esc(poolText(spec, t.pool))}${t.modifier ? ` ${esc(plus(t.modifier))}` : ""}" title="${esc(t.label)}"><span>${esc(t.short ?? t.label)}</span><span class="trait-dice">${t.pool.map((id) => dieIcon(spec.dice[id], id, spec)).join("")}${mod(t.modifier)}</span></button>`).join("")}`;
}

/** The dice chosen so far; each removes itself when pressed. */
export function poolHtml(spec, ids) {
  if (!ids.length) return '<p class="note">Add dice from the tray.</p>';
  return ids.map((id, i) =>
    `<button type="button" class="pool-die" data-remove-die="${i}" aria-label="Remove ${esc(dieLabel(spec, id))}" title="Remove">${dieIcon(spec.dice[id], id, spec)}</button>`).join("");
}

/** A pool summary: "2 Ability, 1 Difficulty". */
export function poolText(spec, ids) {
  const counts = {};
  for (const id of ids) counts[id] = (counts[id] ?? 0) + 1;
  return Object.entries(counts).map(([id, n]) => `${n} ${dieLabel(spec, id)}`).join(", ");
}

/** Totals line: number total and/or symbol tally (and, for a fresh result, the highest and lowest die). */
function summaryHtml(spec, r, { range = false } = {}) {
  const parts = [];
  // With a skill's flat modifier, show how the total is made up: "17 (12 + 5)".
  const parts_of = r.modifier ? ` <small>(${esc(signed(r.total - r.modifier))} ${r.modifier < 0 ? MINUS : "+"} ${Math.abs(r.modifier)})</small>` : "";
  // With keep-highest (Savage Worlds' Wild Die) the result is the kept die, not a sum.
  if (r.total != null) parts.push(`<span class="total"><small>${r.kept != null ? "Result" : "Total"}</small> <b>${esc(signed(r.total))}</b>${parts_of}</span>`);
  // Highest and lowest numbered die: plenty of reads keep one (a trait die, advantage). Just shown.
  const values = r.dice.filter((d) => isNumeric(spec.dice[d.die])).map((d) => d.value);
  if (range && values.length > 1 && r.kept == null) parts.push(`<span class="hilo"><span><small>Highest</small> <b>${esc(signed(Math.max(...values)))}</b></span><span><small>Lowest</small> <b>${esc(signed(Math.min(...values)))}</b></span></span>`);
  const syms = Object.entries(r.symbols).filter(([, n]) => n);
  if (syms.length) parts.push(`<span class="tally">${syms.map(([s, n]) => `<span><b>${n}</b> ${esc(symLabel(spec, s))}</span>`).join("")}</span>`);
  if (!parts.length) parts.push('<span class="tally"><span>All blanks</span></span>');
  return parts.join("");
}

/**
 * A roll's result: every die with its face, then the totals. `concealed` lays out the same result
 * with the faces and totals invisible (and no tooltips to give them away), for while the dice are
 * still rolling: revealing it then changes nothing's size, so the dialog doesn't jump.
 */
export function resultHtml(spec, r, { concealed = false } = {}) {
  const dice = r.dice.map((d, i) => {
    const text = `${dieLabel(spec, d.die)}: ${faceText(spec, d.die, d)}${r.kept === i ? " (kept)" : ""}`;
    // An aced die shows its throws under the total ("Ace 6 + 3"); with keep-highest, the kept die is marked.
    const ace = d.aces?.length ? `<small class="ace" aria-hidden="true">${esc(aceLabel(spec, d))} ${esc(aceChain(spec, d))}</small>` : "";
    // While the dice are still rolling, nothing may give the result away: no ace or kept marks yet.
    const cls = ["rolled", ...(concealed ? [] : [d.aces?.length ? "aced" : "", r.kept == null ? "" : r.kept === i ? "kept" : "dropped"])].filter(Boolean).join(" ");
    return `<li class="${cls}"${concealed ? "" : ` title="${esc(text)}"`}>${dieIcon(spec.dice[d.die], d.die, spec)}<b>${esc(faceShort(spec, d.die, d))}</b>${ace}<span class="sr">${esc(text)}</span></li>`;
  }).join("");
  const hide = concealed ? ' concealed" aria-hidden="true' : "";
  return `<ul class="rolled-dice${hide}">${dice}</ul><p class="roll-sum${hide}">${summaryHtml(spec, r, { range: true })}</p>${concealed ? "" : warningsHtml(spec, r)}`;
}

/**
 * A result as plain parts, for posting it elsewhere (Discord): each die (`face` as on the roller,
 * `ace` its throws, `kept`/`dropped` with keep-highest), the total as the roller words it, the
 * symbol tally and the warnings it matches with their icons.
 */
export function resultParts(spec, r) {
  const dice = r.dice.map((d, i) => ({
    die: dieLabel(spec, d.die),
    face: isNumeric(spec.dice[d.die]) ? faceShort(spec, d.die, d) : symbolsText(spec, d.symbols) || "Blank",
    ace: d.aces?.length ? `${aceLabel(spec, d)} ${aceChain(spec, d)}` : null,
    kept: r.kept === i,
    dropped: r.kept != null && r.kept !== i,
  }));
  const total = r.total == null ? null : {
    label: r.kept != null ? "Result" : "Total",
    value: signed(r.total),
    // How a modified total is made up: "12 + 5".
    parts: r.modifier ? `${signed(r.total - r.modifier)} ${r.modifier < 0 ? MINUS : "+"} ${Math.abs(r.modifier)}` : null,
  };
  const icon = (text) => (spec.rollWarnings ?? []).find((w) => w.text === text)?.icon ?? "⚠";
  return { dice, total, symbols: symbolsText(spec, r.symbols), warnings: rollWarnings(spec, r).map((text) => ({ icon: icon(text), text })) };
}

const when = (t) => new Date(t).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

// A roll's label in History: editable in place (app.js saves it), empty until someone names it.
const labelAttrs = (r) => `type="text" maxlength="60" data-roll-time="${r.time}" value="${esc(r.label ?? "")}" placeholder="Add label" aria-label="Label for the roll at ${esc(when(r.time))}" autocomplete="off" enterkeyhint="done"`;

/** The spec's warnings this roll matches (a critical failure, a malfunction), shown with it. */
function warningsHtml(spec, r) {
  const ws = rollWarnings(spec, r);
  const icon = (text) => (spec.rollWarnings ?? []).find((w) => w.text === text)?.icon ?? "⚠";
  // A note with its own icon (with Hope) reads in the highlight color; red stays for warnings.
  return ws.length ? `<ul class="roll-warn" role="alert">${ws.map((w) => `<li${icon(w) === "⚠" ? "" : ' class="note"'}>${icon(w) ? `<span aria-hidden="true">${esc(icon(w))}</span> ` : ""}${esc(w)}</li>`).join("")}</ul>` : "";
}

/** A character's recent rolls, newest first. */
export function historyHtml(spec, rolls) {
  if (!rolls.length) return '<p class="note">No rolls yet for this character.</p>';
  return `<ol class="history">${rolls.map((r) =>
    `<li><span class="when"><time datetime="${new Date(r.time).toISOString()}">${esc(when(r.time))}</time><input class="for" ${labelAttrs(r)}></span><span class="faces">${r.dice.map((d) =>
      `<span title="${esc(`${dieLabel(spec, d.die)}: ${faceText(spec, d.die, d)}`)}"${d.aces?.length ? ' class="aced"' : ""}>${dieIcon(spec.dice[d.die], d.die, spec)}${esc(faceShort(spec, d.die, d))}</span>`).join("")}</span><span class="sum">${summaryHtml(spec, r)}</span>${warningsHtml(spec, r)}</li>`).join("")}</ol>`;
}

/** How many extra rolls "Roll more" throws per die: one full throw. */
export const MORE_ROLLS = 150;

const VERDICTS = {
  few: (s) => `Roll it ${s.needed} more time${s.needed === 1 ? "" : "s"} to check fairness`,
  fair: () => "Consistent with a fair die",
  odd: () => "A little uneven (fair dice look like this 1 time in 100); keep rolling",
  unlikely: () => "Uneven: a fair die looks like this less than 1 time in 1,000",
};
const pText = (p) => (p >= 0.01 ? p.toFixed(2) : p >= 0.001 ? p.toFixed(3) : "< 0.001");

/** One die's face counts as a bar chart against the expected count. */
function histogram(spec, s) {
  const expected = s.n / s.faces.length;
  const top = Math.max(expected, ...s.counts) || 1;
  const bars = s.faces.map((f, i) =>
    `<i style="height:${((s.counts[i] / top) * 100).toFixed(1)}%" title="${esc(`${faceText(spec, s.id, f)}: ${s.counts[i]} of ${s.n}`)}"></i>`).join("");
  const labels = s.faces.map((f) => `<small>${esc(faceShort(spec, s.id, f))}</small>`).join("");
  const line = s.n ? `<b class="expected" style="bottom:${((expected / top) * 100).toFixed(1)}%" title="Expected for a fair die: ${expected.toFixed(1)} each"></b>` : "";
  const table = `<table class="sr"><caption>${esc(dieLabel(spec, s.id))} faces</caption><tr><th>Face</th><th>Rolled</th><th>Expected</th></tr>${s.faces.map((f, i) =>
    `<tr><td>${esc(faceText(spec, s.id, f))}</td><td>${s.counts[i]}</td><td>${expected.toFixed(1)}</td></tr>`).join("")}</table>`;
  return `<div class="hist" aria-hidden="true"><div class="plot">${bars}${line}</div><div class="labels">${labels}</div></div>${table}`;
}

/**
 * Stats: this character's recent use of each die, and every die's face counts on this device
 * (stats from rolllog.dieStats, summary from rolllog.characterSummary).
 */
// How the fairness check works, in plain words, for the Stats tab's "How is fairness checked?".
const FAIRNESS_HELP = `
  <p><b>Where rolls come from.</b> Every roll uses your device's cryptographic random number generator, the same kind used for passwords. Each face gets exactly the same chance (the app avoids the small bias a naive method would give low numbers). The 3D dice only act out a result that's already been decided.</p>
  <p><b>What's counted.</b> This browser keeps a tally of how often each face has come up, for each kind of die. A fair die's bars even out toward the line as rolls add up, but they're never perfectly level.</p>
  <p><b>The test.</b> Once every face would be expected at least ${MIN_PER_FACE} times (that's what the "Roll … more" number gets you to), the counts are compared with a perfectly even spread using Pearson's chi-square (χ²) test.</p>
  <ul>
    <li><b>χ²</b> adds up how far each bar is from even. Bigger means more uneven.</li>
    <li><b>p</b> is the chance that a truly fair die would look at least this uneven. A p of 0.40 means a fair die looks like this 40% of the time: nothing unusual.</li>
  </ul>
  <p><b>The verdicts.</b></p>
  <ul>
    <li><b>Consistent with a fair die:</b> p is 0.01 or more.</li>
    <li><b>A little uneven:</b> p is below 0.01. Fair dice do this about 1 time in 100, so with several dice checked it will happen now and then. Keep rolling: it usually evens out.</li>
    <li><b>Uneven:</b> p is below 0.001, less than 1 time in 1,000 for a fair die. Worth a closer look.</li>
  </ul>
  <p><b>Rolling more</b> makes the test sharper. Early on, a few lucky or unlucky rolls can swing it. "Consistent with a fair die" means no sign of a problem, not proof. The check is about this app's dice on this device, not physical dice.</p>`;

export function statsHtml(spec, stats, summary, name, { helpOpen = false } = {}) {
  const used = Object.entries(summary.dice).sort((a, b) => b[1] - a[1]);
  const mine = summary.rolls
    ? `<p>${esc(name)}: ${summary.rolls} recent roll${summary.rolls === 1 ? "" : "s"} · ${used.map(([id, n]) => `${n} ${esc(dieLabel(spec, id))}`).join(", ")}</p>`
    : `<p class="note">${esc(name)} hasn't rolled yet.</p>`;
  const unrolled = stats.filter((s) => !s.n);
  const needed = stats.reduce((n, s) => n + s.needed, 0);
  // Not enough rolls to judge yet: offer to roll them, all in one throw.
  const check = (id, n, text) => `<button type="button" class="btn check" data-check="${esc(id)}">${esc(text ?? `Roll ${n} now`)}</button>`;
  // Enough to judge: offer more anyway, a full throw at a time; more rolls make the test sharper.
  const more = (id, text) => `<button type="button" class="btn check" data-check="${esc(id)}" data-more="${MORE_ROLLS}">${esc(text ?? `Roll ${MORE_ROLLS} more`)}</button>`;
  const rows = stats.filter((s) => s.n).map((s) => {
    const mean = s.mean != null ? ` · average ${s.mean.toFixed(2)} (fair: ${s.expectedMean.toFixed(2)})` : "";
    const fit = s.verdict === "few" ? "" : ` <span class="note">χ² ${s.fit.statistic.toFixed(1)}, p ${pText(s.fit.p)}</span>`;
    return `<section class="die-stats" data-verdict="${s.verdict}">
      <h4>${dieIcon(spec.dice[s.id], s.id, spec)}${esc(dieLabel(spec, s.id))} <small>${s.n} rolled${mean}</small></h4>
      ${histogram(spec, s)}
      <p class="verdict"><span class="mark" aria-hidden="true">${s.verdict === "fair" ? "✓" : s.verdict === "few" ? "…" : "!"}</span>${esc(VERDICTS[s.verdict](s))}${fit}${s.verdict === "few" ? check(s.id, s.needed) : more(s.id)}</p>
    </section>`;
  }).join("");
  return `<h3>This character</h3>${mine}
    <h3>Dice on this device</h3>
    <p class="note">Every ${esc(spec.name ?? spec.id)} die rolled in this browser, by face. A fair die's bars even out near the line as rolls add up.</p>
    <details class="fair-help" id="fair-help"${helpOpen ? " open" : ""}><summary>How is fairness checked?</summary>${FAIRNESS_HELP}</details>
    <p class="check-all">${needed ? check("all", needed, `Roll the ${needed} dice needed to check them all`) : more("all", `Roll ${MORE_ROLLS} of each die`)} <span class="note">${needed ? "They're thrown together" : "Each die gets its own big throw"} and count only toward these stats, not a character's history.</span></p>
    ${rows}
    ${unrolled.length ? `<p class="note">Not rolled here yet: ${unrolled.map((s) => esc(dieLabel(spec, s.id))).join(", ")}.</p>` : ""}
    ${rows ? '<p><button type="button" class="btn" id="roll-reset">Reset these counts</button></p>' : ""}`;
}
