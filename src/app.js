// App shell: system picker, saved characters, import/export, and edit handling.
import { blankCharacter, blankItem, normalizeCharacter, counterMax, counterValue, validPortrait, skillPool, skillModifier, characteristicPool, characteristicRollModifier, computeSheet, signed } from "./engine/sheet.js";
import { characterName as nameOf, exportedCharacter } from "./engine/character.js";
import { renderSheet, refreshOutputs, esc, privateSections, miniSummary, miniPortrait, lockKey } from "./render.js";
import * as store from "./storage.js";
import * as changes from "./history.js";
import { highlightTokens, isHex } from "./color.js";
import { THEMES, themeFor, themeId } from "./themes.js";
import { roll, rollableDice, dieFaces, poolDice, isNumeric, canReroll } from "./engine/dice.js";
import { normalizeLog, record, setModifier, setLabel, forgetCharacter, resetFaces, history, dieStats, characterSummary } from "./engine/rolllog.js";
import { trayHtml, traitsHtml, poolHtml, poolText, resultHtml, historyHtml, statsHtml, dieFaceLabels, aceSoFar } from "./roller.js";
import { addNote, editNote, deleteNote, togglePin } from "./engine/journal.js";
import { notesHtml } from "./notes.js";
import { solid } from "./dice3d/solids.js";
import { webhookUrl, statusMessage, statusKey, rollMessage, Webhook, failureText } from "./discord.js";
import { request as lookupRequest, results as lookupResults, showLine as lookupShow, fillFor as lookupFill, applyFill as lookupApply } from "./engine/lookup.js";
import { endpointUrl, rollEvent, statusEvent, statusKey as eventKey, JsonEndpoint, EndpointError, failureText as endpointFailure } from "./broadcast.js";

const $ = (s) => document.querySelector(s);
const asset = (p) => new URL(p, import.meta.url);

const state = { undone: [], systems: [], specs: {}, ctx: null, currentId: null, shown: new Set(store.getPref("shown") ?? []) };

async function loadSystems() {
  const res = await fetch(asset("systems/index.json"));
  if (!res.ok) throw new Error(`Couldn't load the list of systems (${res.status})`);
  state.systems = await res.json();
}

/** A game by its id, or by an id it had before (a spec's `formerIds`). */
const findSystem = (id) => state.systems.find((s) => s.id === id) ?? state.systems.find((s) => s.formerIds?.includes(id));

async function loadSpec(id) {
  const entry = findSystem(id);
  if (!entry) throw new Error(`Unknown system “${id}”`);
  if (state.specs[entry.id]) return state.specs[entry.id];
  const res = await fetch(asset(`systems/${entry.path}`));
  if (!res.ok) throw new Error(`Couldn't load the ${entry.name} spec (${res.status})`);
  return (state.specs[entry.id] = await res.json());
}

// Per-character highlight color. color.js turns one hex into contrast-checked accent tokens
// for light and dark mode; unset or invalid falls back to the stylesheet defaults.
const TOKENS = { lead: "--lead", lead2: "--lead2", fill: "--lead-fill", onLead: "--on-lead" };
const DEFAULT_COLOR = () => THEMES[sheetTheme()].lead[isDark() ? "dark" : "light"];

// The sheet's look. The game's spec picks the default theme; a character can pick another
// (character.theme) and force light or dark (character.mode). Both are set in ⋯ → Style….
// Only known values are used, so an imported file can't put anything else on the page.
const MODES = ["light", "dark"];
// With no character open (welcome, system picker), the app is black and white: the Plain theme.
const sheetTheme = () => {
  if (!state.ctx) return "plain";
  const t = state.ctx?.character.theme;
  return typeof t === "string" && Object.hasOwn(THEMES, t) ? t : themeId(state.ctx?.spec);
};
const sheetMode = () => (MODES.includes(state.ctx?.character.mode) ? state.ctx.character.mode : "");
const isDark = () => (sheetMode() ? sheetMode() === "dark" : matchMedia("(prefers-color-scheme: dark)").matches);

// A theme's web fonts load the first time it's used.
const loadedFonts = new Set();
function applyTheme() {
  const id = sheetTheme();
  const root = document.documentElement;
  if (id === "default") delete root.dataset.theme;
  else root.dataset.theme = id;
  if (sheetMode()) root.dataset.mode = sheetMode();
  else delete root.dataset.mode;
  const fonts = THEMES[id].fonts;
  if (fonts && !loadedFonts.has(fonts)) {
    loadedFonts.add(fonts);
    document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: fonts }));
  }
}

function applyColor() {
  const c = state.ctx?.character.color;
  const root = document.documentElement.style;
  if (isHex(c)) {
    const t = highlightTokens(c, THEMES[sheetTheme()].surfaces);
    for (const [k, prop] of Object.entries(TOKENS)) root.setProperty(prop, `light-dark(${t[k].light},${t[k].dark})`);
  } else {
    for (const prop of Object.values(TOKENS)) root.removeProperty(prop);
  }
}

const systemName = (id) => findSystem(id)?.name ?? id;
// How the game picker names a game: "For use with Deadlands: The Weird West". The game is named
// descriptively, never as the title of our own sheet (publishers' fan-content policies ask for this).
const gameTitle = (s) => (s.forUseWith ? `For use with ${s.forUseWith}` : s.name);

// ---------- rendering ----------

function render() {
  renderToolbar();
  applyTheme();
  applyColor();
  const header = $("#header");
  const body = $("#body");
  const disclaimer = $("#disclaimer");
  disclaimer.textContent = state.ctx?.spec.disclaimer ?? "";
  disclaimer.hidden = !disclaimer.textContent;
  markDiscord();
  if (!state.ctx) {
    header.innerHTML = '<div><h1>Character Dossier</h1><p>Pick a game system to start a blank character sheet.</p></div>' + headerActions();
    body.innerHTML = "";
    return;
  }
  const focus = rememberFocus();
  state.ctx.shown = state.shown;
  state.ctx.unlocked = state.unlocked;
  const { header: h, body: b } = renderSheet(state.ctx);
  header.innerHTML = h + headerActions();
  body.innerHTML = b;
  applyLocks();
  document.title = `${nameOf(state.ctx.character) || "New character"} · Character Dossier`;
  restoreFocus(focus);
  fitAll();
  buildJump();
  buildMini();
  markPanelButtons(); // the header's buttons were just redrawn
}

// ---------- compact header ----------
// Once the header band scrolls out of view, a compact bar at the top keeps the essentials in sight:
// portrait, name, trackers, key stats and active conditions, plus the ⋯ menu. Tapping the stats
// jumps to the trackers.

let miniObserver = null;
function buildMini() {
  const bar = $("#mini-head");
  if (!state.ctx) { bar.hidden = true; bar.classList.remove("show"); return; }
  bar.hidden = false;
  // The portrait sits outside the jump button so tapping it opens the full-size picture instead.
  $("#mini-pic").innerHTML = miniPortrait(state.ctx);
  $("#mini-jump").innerHTML = miniSummary(state.ctx);
  trackMiniHeight();
  $("#mini-head [data-roll-trigger]").hidden = !canRoll();
  // The buttons' width, so the name and conditions stop short of them (styles.css --mini-btns).
  const btns = [...bar.querySelectorAll(":scope > .menu-trigger")].filter((b) => !b.hidden);
  bar.style.setProperty("--mini-btns", `${btns.length * 40 + (btns.length - 1) * 10}px`);
  if (miniObserver) return;
  miniObserver = new IntersectionObserver(([e]) => {
    const past = !e.isIntersecting && !!state.ctx;
    bar.classList.toggle("show", past);
    if (!past) setJump(false); // the strip that opened it is gone
    queueStrip();
    if (!past && $("#menu").matches?.(":popover-open") && menuTrigger?.closest("#mini-head")) closeMenu();
    // The header counts as scrolled past once it's under the compact bar's space (about 64 px),
    // not only once it has left the screen, so a jump to the first section still shows the bar.
  }, { threshold: 0, rootMargin: "-64px 0px 0px 0px" });
  miniObserver.observe(document.querySelector(".band.top"));
}

// ---------- section strip ----------
// On narrow screens (where sections stack), the compact bar has a second row naming the section
// you're in. Tapping it opens the jump menu, which drops down from it: tapping a section jumps there
// and closes the menu; tapping outside, the strip again, or Escape closes it too.

// Jump points: the top, each section (or, for notes with several fields, each field), the footer.
const navSections = () => (state.ctx ? [$("#sheet-top"), ...document.querySelectorAll("#body [data-nav]"), $("#sheet-footer")] : []);

function setJump(open) {
  const nav = $("#jump");
  const show = open && nav.children.length > 0;
  if (show === nav.classList.contains("show")) return; // nothing to change: don't touch the page
  nav.classList.toggle("show", show);
  $("#sec-strip").setAttribute("aria-expanded", String(show));
}

// The current section is the last one whose top has reached just under the compact bar; at the
// very bottom, the short footer can't get there, so it counts once the page can't scroll further.
let stripFrame = 0;
let jumpedTo = null; // the menu's last pick, until the person scrolls by hand
function updateStrip() {
  stripFrame = 0;
  const list = navSections();
  if (!list.length) return;
  const bar = $("#mini-head");
  // A little below the bar: jumps land a section 8 px under it (styles.css), so it counts at once.
  // The bar is fixed at the top; use its height, not its position, which is mid-slide just after
  // it's shown.
  const line = (bar.classList.contains("show") ? bar.offsetHeight : 0) + 32;
  let current = list[0];
  for (const s of list) if (s.getBoundingClientRect().top <= line) current = s;
  if (innerHeight + scrollY >= document.documentElement.scrollHeight - 2) current = list.at(-1);
  // Just after a jump from the menu, the strip names what was picked while it's on screen, even
  // near the end of the page, where it can't scroll up to the bar.
  // A re-render (the strip's own lock or eye) replaces the element: find it again by id.
  if (jumpedTo && !jumpedTo.isConnected) jumpedTo = document.getElementById(jumpedTo.id);
  if (jumpedTo) {
    const r = jumpedTo.getBoundingClientRect();
    if (r.bottom > line && r.top < innerHeight) current = jumpedTo;
  }
  for (const a of $("#jump").children) a.toggleAttribute("aria-current", a.getAttribute("href") === `#${current.id}`);
  $("#sec-strip-name").textContent = current.dataset.nav;
  $("#sec-strip").setAttribute("aria-label", `Section: ${current.dataset.nav}. Jump to another section`);
  // The current section's eye and lock, mirrored on the strip (pressing either copy does the same).
  // A list's eye sits in its heading; a field's, in its label: mirror it when the jump point is
  // that one field (each of several notes) or a section with just one private field.
  const sec = current.closest?.("section");
  const lock = sec?.querySelector(".lock[data-lock]"); // locks sit in headings
  const eyes = sec ? (current === sec ? [...sec.querySelectorAll(".eye[data-eye]")] : [...current.querySelectorAll(".eye[data-eye]")]) : [];
  mirrorButton($("#strip-lock"), lock, ["data-lock", "aria-pressed", "aria-label", "title"]);
  mirrorButton($("#strip-eye"), eyes.length === 1 ? eyes[0] : null, ["data-eye", "aria-pressed", "aria-label", "title"]);
}
function mirrorButton(mirror, from, names) {
  mirror.hidden = !from;
  if (!from) return;
  mirror.innerHTML = from.innerHTML;
  for (const a of names) mirror.setAttribute(a, from.getAttribute(a));
}
const queueStrip = () => { stripFrame ||= requestAnimationFrame(updateStrip); };

function buildJump() {
  const nav = $("#jump");
  // Top (the header band), each sheet section, then Copyright (the footer).
  nav.innerHTML = navSections().map((s) => `<a href="#${esc(s.id)}" title="${esc(s.dataset.nav)}" aria-label="${esc(s.dataset.nav)}">${esc(s.dataset.nav)}</a>`).join("");
  updateStrip();
}

// The compact bar's height (it grows with the section strip), for where jumps land and where the
// jump menu drops down (styles.css --mini-h).
let miniSize = null;
function trackMiniHeight() {
  if (miniSize || !("ResizeObserver" in window)) return;
  const bar = $("#mini-head");
  miniSize = new ResizeObserver(() => {
    if (bar.offsetHeight) document.documentElement.style.setProperty("--mini-h", `${bar.offsetHeight + castHeight()}px`);
  });
  miniSize.observe(bar);
}

function renderToolbar() {
  const all = store.list();
  // Switching characters lives in its own panel (⋯ → Switch character…), which can grow long.
  $("#switch").disabled = all.length < 2;
  $("#switch span").textContent = all.length > 1 ? `Switch character… (${all.length})` : "Switch character…";
  $("#export").disabled = !state.ctx;
  $("#delete").disabled = !state.ctx;
  $("#print").disabled = !state.ctx;
  $("#history").disabled = !state.ctx;
  $("#portrait").disabled = !state.ctx;
  const hasPortrait = !!state.ctx && validPortrait(state.ctx.character.portrait);
  $("#portrait span").textContent = hasPortrait ? "Change portrait…" : "Portrait…";
  $("#portrait-remove").hidden = !hasPortrait;
  $("#style").disabled = !state.ctx;
  $("#discord").disabled = !state.ctx;
  const on = discordOn();
  $("#discord span").textContent = on == null ? "Broadcast…" : on ? "Broadcast (on)…" : "Broadcast (paused)…";
}

// ---------- style panel ----------
// ⋯ → Style…: theme, light or dark, and highlight color for this character. Changes apply as you pick.

function showStyle() {
  if (!state.ctx) return;
  const ch = state.ctx.character;
  const own = themeId(state.ctx.spec);
  const chip = (id) => {
    const t = THEMES[id];
    const m = isDark() ? "dark" : "light";
    return `<i class="theme-chip" style="--chip-bg:${t.surfaces[m].panel};--chip-lead:${(t.fill ?? t.lead)[m]}"></i>`;
  };
  const choice = (value, id, label) => `<label><input type="radio" name="style-theme" value="${esc(value)}" ${(ch.theme ?? "") === value || (value === "" && !Object.hasOwn(THEMES, ch.theme ?? "")) ? "checked" : ""}>${chip(id)}<span>${esc(label)}</span></label>`;
  $("#style-themes").innerHTML = choice("", own, `Game default (${THEMES[own].label})`) + Object.keys(THEMES).map((id) => choice(id, id, THEMES[id].label)).join("");
  for (const r of document.querySelectorAll("[name=style-mode]")) r.checked = r.value === sheetMode();
  syncColor();
  if (!$("#style-dialog").open) $("#style-dialog").showModal();
}

function syncColor() {
  const c = state.ctx?.character.color;
  $("#color").value = isHex(c) ? c : DEFAULT_COLOR();
  $("#color-reset").disabled = !isHex(c);
}

function setStyle(key, value) {
  if (!state.ctx) return;
  if (value) state.ctx.character[key] = value;
  else delete state.ctx.character[key];
  save();
  render();
  showStyle();
}

const FOCUS_KEYS = ["lock", "cond", "eye", "field", "char", "rank", "r", "career", "tracker", "d", "ctr", "list", "i", "f", "v", "reload", "add", "del"];
function rememberFocus() {
  const el = document.activeElement;
  if (!el || !el.dataset) return null;
  const key = FOCUS_KEYS.filter((k) => k in el.dataset).map((k) => `[data-${k}="${CSS.escape(el.dataset[k])}"]`).join("");
  if (!key) return null;
  return { key, start: el.selectionStart, end: el.selectionEnd };
}
function restoreFocus(f) {
  if (!f) return;
  const el = document.querySelector(f.key);
  if (!el) return;
  el.focus({ preventScroll: true });
  try { if (f.start != null) el.setSelectionRange(f.start, f.end); } catch { /* not a text input */ }
}

// ---------- characters ----------

// Locked sections (layout `locked = true`: characteristics, skills, talents…) can't be edited until
// their lock button is pressed. Which are unlocked lasts only until the page reloads or another
// character opens, so the sheet always starts safe; a brand-new character starts all unlocked.
state.unlocked = new Set();

function applyLocks() {
  for (const sec of document.querySelectorAll("#body [data-locked]")) {
    for (const el of sec.querySelectorAll("input, textarea, select")) {
      if (el.matches("select, input[type=checkbox], input[type=radio]")) {
        // Not `disabled`, which browsers draw faded (ticks hard to see): taps pass through them
        // (styles.css), Tab skips them, and they're announced as read-only.
        el.tabIndex = -1;
        el.setAttribute("aria-readonly", "true");
      } else {
        el.readOnly = true;
        el.tabIndex = -1; // reads as text, so Tab doesn't stop on it
      }
    }
    // Rolling a skill or written dice, the privacy eye, the lock itself and counters (a weapon's shots, a
    // feature's uses: spending them is play, not editing) still work.
    for (const b of sec.querySelectorAll("button")) if (!b.matches(".lock, .eye, [data-roll-skill], [data-roll-dice], [data-portrait-view], [data-ctr]")) b.disabled = true;
  }
}

async function openCharacter(id) {
  const saved = store.get(id);
  if (!saved) return;
  const spec = await loadSpec(saved.system);
  hidePanel(); // notes or dice: they were another character's
  state.unlocked = new Set();
  state.ctx = { spec, character: normalizeCharacter(spec, saved) };
  state.currentId = id;
  // Saved in an older layout, before a spec update, or under a game's former id: keep the upgraded copy.
  if (saved.format !== state.ctx.character.format || saved.systemVersion !== state.ctx.character.systemVersion || saved.system !== spec.id) store.put(id, state.ctx.character);
  // A game's dice tallies kept under its former id move to its id.
  if (saved.system !== spec.id) {
    const log = rollLog();
    if (log.faces[saved.system] && !log.faces[spec.id]) {
      log.faces[spec.id] = log.faces[saved.system];
      delete log.faces[saved.system];
      store.putRollLog(log);
    }
  }
  state.snapshot = changes.snapshot(state.ctx.character);
  store.setCurrent(id);
  render();
}

async function newCharacter(systemId) {
  const spec = await loadSpec(systemId);
  const character = blankCharacter(spec);
  closeNotes();
  // Being built: every locked section starts unlocked.
  state.unlocked = new Set((spec.layout ?? []).filter((s) => s.locked).map(lockKey));
  state.currentId = store.add(character);
  state.ctx = { spec, character };
  state.snapshot = changes.snapshot(character);
  store.setCurrent(state.currentId);
  render();
  $("#f-name")?.focus();
}

// Saving also records what changed since the last save in the character's history.
function save() {
  if (!state.currentId) return;
  store.put(state.currentId, state.ctx.character);
  const now = changes.snapshot(state.ctx.character);
  if (state.snapshot) {
    const entries = changes.diff(state.snapshot, now);
    if (entries.length) store.setHistory(state.currentId, changes.record(store.getHistory(state.currentId), entries));
  }
  state.snapshot = now;
  queueStatus();
}

// ---------- confirmations ----------
// An in-app panel instead of the browser's confirm(): its heading and button name what's about
// to go ("Delete Otto Kessel?"), and it matches the sheet. Cancel has focus, so Enter is safe.

function ask({ title, text, ok, danger = false }) {
  const dlg = $("#confirm-dialog");
  $("#confirm-title").textContent = title;
  $("#confirm-text").textContent = text;
  $("#confirm-ok").textContent = ok;
  $("#confirm-ok").classList.toggle("danger", danger);
  dlg.returnValue = "";
  dlg.showModal();
  $("#confirm-cancel").focus();
  return new Promise((resolve) => dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok"), { once: true }));
}

/** What to call the open character in a question: its name, or "this unnamed character". */
const characterName = () => nameOf(state.ctx.character).trim() || "this unnamed character";
const clip = (s, n = 28) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// ---------- share the app ----------
// ⋯ → Share app… shows a QR code for the app's address: no characters, settings, query or hash.

const appUrl = () => `${location.origin}${location.pathname.replace(/index\.html$/, "")}`;

/** A QR code as SVG: dark modules on white with the standard 4-module quiet zone, whatever the theme. */
function qrSvg(qrcode, text) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  let d = "";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + 4} ${r + 4}h1v1h-1z`;
  return `<svg viewBox="0 0 ${n + 8} ${n + 8}" role="img" aria-label="QR code for ${esc(text)}" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}

async function showShare() {
  const url = appUrl();
  $("#share-url").textContent = url;
  $("#share-native").hidden = !navigator.share;
  $("#share-copy").textContent = "Copy link";
  $("#share-qr").innerHTML = "";
  $("#share-dialog").showModal();
  try {
    const { default: qrcode } = await import("qrcode-generator");
    $("#share-qr").innerHTML = qrSvg(qrcode, url);
  } catch (err) {
    console.warn("QR code unavailable:", err);
    $("#share-qr").innerHTML = '<p class="note">The QR code couldn’t load. Copy the link instead.</p>';
  }
}

// ---------- change history ----------
// ⋯ → Change history… lists what changed, newest first. The newest change has an Undo button.
// Undone changes stay in the list struck through, with Redo on the latest one, until the panel
// closes; then they're gone for good.

const when = (t) => {
  const d = new Date(t);
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { month: "short", day: "numeric" })} ${time}`;
};
function showHistory() {
  if (!state.ctx) return;
  const h = store.getHistory(state.currentId);
  const live = changes.undoable(h);
  const redoNext = state.undone.at(-1);
  const rows = [...h.map((e, i) => ({ e, i })), ...state.undone.map((e) => ({ e, gone: true }))]
    .sort((a, b) => b.e.t - a.e.t);
  const row = ({ e, i, gone }) => {
    const btn = gone
      ? e === redoNext ? '<button class="btn small" data-h-redo>Redo</button>' : ""
      : i === live ? '<button class="btn small" data-h-undo>Undo</button>' : "";
    return `<li${gone ? ' class="undone"' : ""}><time>${esc(when(e.t))}</time><span>${esc(changes.describe(state.ctx.spec, e, state.ctx.character))}</span>${btn}</li>`;
  };
  $("#history-list").innerHTML = rows.length
    ? rows.map(row).join("")
    : '<li class="empty">No changes yet. Edits to this character will show up here.</li>';
  if (!$("#history-dialog").open) $("#history-dialog").showModal();
}
function historyStep(redo) {
  if (!state.ctx) return;
  let h = store.getHistory(state.currentId);
  if (redo) {
    const e = state.undone.pop();
    if (!e) return;
    h = changes.redo(state.ctx.character, h, e);
  } else {
    const r = changes.undo(state.ctx.character, h);
    if (!r.entry) return;
    h = r.history;
    state.undone.push(r.entry);
  }
  store.setHistory(state.currentId, h);
  store.put(state.currentId, state.ctx.character);
  state.snapshot = changes.snapshot(state.ctx.character); // the undo itself isn't a new change
  queueStatus();
  render();
  showHistory();
}

// ---------- edits ----------

const parseNum = (v) => (v.trim() === "" ? null : Number.isNaN(+v) ? v : +v);

function onInput(e) {
  const t = e.target;
  if (t.closest?.("[data-locked]")) return; // read-only anyway; never write from a locked section
  const ctx = state.ctx;
  if (!ctx) return;
  const ch = ctx.character;
  const d = t.dataset;
  let structural = false;
  if (t.matches("textarea.wrap") && t.value.includes("\n")) {
    // One-line text that wraps: no line breaks (pasted ones become spaces).
    t.value = t.value.replace(/\s*\n\s*/g, " ");
  }
  if (t.matches("textarea")) fitHeight(t);
  if ("field" in d) {
    const f = ctx.spec.fields?.[d.field];
    ch.fields[d.field] = f?.type === "number" ? parseNum(t.value) : t.value;
    if (d.field === "name") renderToolbar();
  } else if ("char" in d) {
    ch.characteristics[d.char] = parseNum(t.value);
  } else if ("career" in d) {
    ch.careerSkills = ch.careerSkills.filter((id) => id !== d.career);
    if (t.checked) ch.careerSkills.push(d.career);
  } else if ("list" in d) {
    const f = ctx.spec.lists[d.list].fields.find((x) => x.id === d.f);
    const item = ch.lists[d.list][+d.i];
    item[d.f] = f.type === "bool" ? t.checked : f.type === "number" ? parseNum(t.value) : t.value;
    // Changing a counter's maximum (e.g. Shots) redraws the counter's pips.
    structural = f.type === "skillRef" || ctx.spec.lists[d.list].fields.some((x) => x.type === "counter" && x.max === f.id);
  } else return;
  save();
  if (structural) render();
  else { refreshOutputs(ctx, document.body); buildMini(); }
}

// Text boxes grow to fit their text. Browsers with CSS field-sizing do this themselves.
const autoSize = !CSS.supports?.("field-sizing", "content");
function fitHeight(el) {
  if (!autoSize) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}
const fitAll = () => document.querySelectorAll("#header textarea, #body textarea").forEach(fitHeight);

function onClick(e) {
  const b = e.target.closest("button");
  if (!b || !state.ctx) return;
  if ("portraitView" in b.dataset) return showPortrait();
  if ("lookup" in b.dataset) return openLookup(b.dataset.lookup, +b.dataset.i);
  const ch = state.ctx.character;
  const d = b.dataset;
  if ("ctr" in d) {
    // Counter pips: tap the last full pip to spend one; tap any other to set the count there.
    const item = ch.lists[d.ctr][+d.i];
    const f = state.ctx.spec.lists[d.ctr].fields.find((x) => x.id === d.f);
    const cur = counterValue(f, item);
    item[d.f] = "reload" in d ? counterMax(f, item) : (cur === +d.v ? +d.v - 1 : +d.v);
    save();
    render();
    return;
  }
  if ("lock" in d) {
    if (!state.unlocked.delete(d.lock)) state.unlocked.add(d.lock);
    render();
    return;
  }
  if (b.closest("[data-locked]")) return; // a locked section: nothing in it changes
  if ("eye" in d) {
    if (!state.shown.delete(d.eye)) state.shown.add(d.eye);
    store.setPref("shown", [...state.shown]);
    render();
    return;
  }
  if ("rank" in d) {
    const r = +d.r;
    ch.skills[d.rank] = (ch.skills[d.rank] ?? 0) === r ? r - 1 : r;
    if (!ch.skills[d.rank]) delete ch.skills[d.rank];
  } else if ("cond" in d) {
    ch.conditions = { ...ch.conditions, [d.cond]: !ch.conditions?.[d.cond] };
    if (!ch.conditions[d.cond]) delete ch.conditions[d.cond];
  } else if ("tracker" in d) {
    ch.trackers[d.tracker] = Math.max(0, (+ch.trackers[d.tracker] || 0) + +d.d);
  } else if ("add" in d) {
    ch.lists[d.add].push(blankItem(state.ctx.spec, d.add));
    if (d.reveal && !state.shown.has(d.reveal)) {
      state.shown.add(d.reveal);
      store.setPref("shown", [...state.shown]);
    }
  } else if ("del" in d) {
    ch.lists[d.del].splice(+d.i, 1);
  } else return;
  save();
  render();
  if ("add" in d) {
    const items = document.querySelectorAll(`[data-list="${CSS.escape(d.add)}"][data-i="${ch.lists[d.add].length - 1}"]`);
    items[0]?.focus();
  }
}

// ---------- dice roller ----------
// A dialog: add dice from the system's tray, roll, and see each face and the totals. Every roll is
// logged on this device (storage.js, rolllog.js) for the History and Stats tabs.

// `label` is set when a pool is loaded from the sheet (a skill, or dice written in a field), and
// `modifier` (added to the total) then too; the modifier stepper sets it as well, before or after a
// roll. `last` is the roll on show, whose total and log entry follow the modifier when it changes.
// `spent`: what the spec's spend button (LUCK) added to the modifier, for the next roll (`next`) or
// the roll on show (`last`); a spend counts for one roll, so the roll after takes it off again.
const roller = { pool: [], system: null, tab: "roll", rolling: false, label: null, modifier: 0, last: null, spent: { next: 0, last: 0 } };
// Only numbered dice have a total for a modifier to change (EotE's symbol dice don't).
const hasNumbers = (spec) => rollableDice(spec).some((id) => isNumeric(spec.dice[id]));
const canRoll = () => !!state.ctx && rollableDice(state.ctx.spec).length > 0;
const ROLL_BUTTON = `<button class="menu-trigger roll-trigger" data-roll-trigger aria-label="Roll dice" title="Roll dice"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8" cy="8" r="1.4" fill="currentColor" stroke="none"/><circle cx="16" cy="8" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="8" cy="16" r="1.4" fill="currentColor" stroke="none"/><circle cx="16" cy="16" r="1.4" fill="currentColor" stroke="none"/></svg></button>`;
// The header band's top-right buttons: dice (when the game has rollable dice) and ⋯.
const NOTES_BUTTON = `<button class="menu-trigger notes-trigger" data-notes-trigger aria-label="Game notes" title="Game notes"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h9l3 3v15H6z"/><path d="M9 10h6M9 14h6M9 18h3"/></svg></button>`;
// The header band's top-right buttons: game notes and dice (with a character open), and ⋯.
const headerActions = () => `<div class="header-menu">${state.ctx ? NOTES_BUTTON : ""}${canRoll() ? ROLL_BUTTON : ""}${MENU_BUTTON}</div>`;
const rollLog = () => normalizeLog(store.getRollLog());

function openRoller() {
  if (!state.ctx) return;
  const { spec } = state.ctx;
  // A different system's dice don't carry over.
  if (roller.system !== spec.id) {
    roller.pool = [];
    roller.system = spec.id;
    roller.label = null;
    roller.modifier = 0;
    roller.spent = { next: 0, last: 0 };
    roller.last = null;
    $("#roll-result").innerHTML = "";
  }
  $("#roll-mod").hidden = !hasNumbers(spec);
  // The dice table is there from the start (when the game's dice have 3D shapes), so the first
  // roll doesn't push everything down.
  $("#dice-stage").hidden = !(threeD && rollableDice(spec).some((id) => solid(dieFaces(spec.dice[id]).length)));
  $("#tray").innerHTML = trayHtml(spec);
  renderTraits();
  renderPool();
  showTab("roll");
  showPanel("dice");
  // Load the 3D tray and build its sounds now, so the first roll starts at once.
  if (!reducedMotion()) getTray().then((t) => soundOn() && t.warmUp()).catch(() => { tray = null; });
}

/** Open the roller with a pool loaded from the sheet, named by `label`. */
function loadRoller(pool, label, modifier) {
  openRoller();
  const { spec } = state.ctx;
  roller.pool = pool.filter((id) => rollableDice(spec).includes(id));
  roller.label = label;
  roller.previous = null;
  roller.modifier = modifier;
  roller.spent = { next: 0, last: 0 };
  roller.last = null;
  $("#roll-result").innerHTML = ""; // the last result was for something else
  renderPool();
  $("#roll-go").focus();
}

// Rolling a characteristic on its own (Deadlands attributes, 5e ability checks): a button each,
// above the tray, showing its dice. Drawn when the roller opens, so it follows the sheet.
function traitRoll(id) {
  const { spec, character } = state.ctx;
  const pool = characteristicPool(spec, character, id);
  if (!pool) return null;
  const c = spec.characteristics.find((x) => x.id === id);
  return { id, label: c?.label ?? id, short: c?.abbr, pool: poolDice(spec, pool).filter((d) => rollableDice(spec).includes(d)), modifier: characteristicRollModifier(spec, character, computeSheet(spec, character), id) };
}
function renderTraits() {
  const { spec } = state.ctx;
  const items = spec.characteristicRoll ? (spec.characteristics ?? []).map((c) => traitRoll(c.id)).filter((t) => t?.pool.length) : [];
  const title = spec.layout?.find((s) => s.type === "characteristics")?.label ?? "Characteristics"; // as the sheet names that section
  $("#roll-traits").innerHTML = traitsHtml(spec, title, items);
  $("#roll-traits").hidden = !items.length;
  $("#roll-traits").setAttribute("aria-label", `Roll ${title.toLowerCase()}`);
}
function rollTrait(id) {
  if (!state.ctx || roller.rolling) return;
  const t = traitRoll(id);
  if (t) loadRoller(t.pool, t.label, t.modifier);
}

/** Open the roller with a skill's dice loaded (and its flat modifier, if the game has one). */
function rollSkill(skillId) {
  if (!state.ctx || roller.rolling) return;
  const { spec, character } = state.ctx;
  const skill = spec.skills?.find((s) => s.id === skillId);
  if (!skill) return;
  loadRoller(poolDice(spec, skillPool(spec, character, skillId)), skill.label ?? skillId, Number(skillModifier(spec, character, computeSheet(spec, character), skillId)) || 0);
}

/** Open the roller with dice written in a field ("2d6+1"): a chip's pool and modifier. */
function rollWritten(b) {
  if (!state.ctx || roller.rolling) return;
  loadRoller(b.dataset.rollDice.split(" ").filter(Boolean), b.dataset.rollLabel || null, Number(b.dataset.rollMod) || 0);
}

/**
 * The label box, above the pool, names the next roll (filled in by a skill, attribute or written
 * dice). Rolls already made are renamed in History, where each has its own box.
 */
function wireRollLabel() {
  $("#roll-for").addEventListener("input", (e) => { roller.label = e.target.value.trim() || null; });
  $("#panel-history").addEventListener("input", (e) => {
    const t = e.target.closest("[data-roll-time]");
    if (!t || !state.currentId) return;
    store.putRollLog(setLabel(rollLog(), state.currentId, Number(t.dataset.rollTime), t.value));
  });
  // Enter finishes the label (closes the keyboard on a phone).
  for (const el of [$("#roll-for"), $("#panel-history")]) {
    el.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches("input")) e.target.blur(); });
  }
}

/**
 * Set the modifier. With a roll on show, its total follows, and so does its History entry: the
 * faces stay as rolled. During a roll, the result takes it when the dice stop.
 */
function changeModifier(m) {
  roller.modifier = m;
  renderPool();
  if (!roller.rolling) applyModifier();
}
function applyModifier() {
  const last = roller.last;
  if (!last || last.result.modifier === (roller.modifier || undefined)) return;
  const { spec } = state.ctx;
  const r = last.result;
  if (roller.modifier) r.modifier = roller.modifier;
  else delete r.modifier;
  r.total = last.sum == null && !roller.modifier ? null : (last.sum ?? 0) + roller.modifier;
  if (last.character != null) store.putRollLog(setModifier(rollLog(), last.character, last.time, roller.modifier));
  showResult(spec, r);
  if (last.posted) queueRollEdit(last);
}

function renderPool() {
  const { spec } = state.ctx;
  $("#roll-pool").innerHTML = poolHtml(spec, roller.pool);
  $("#roll-go").disabled = !roller.pool.length || roller.rolling;
  $("#roll-clear").disabled = !roller.pool.length || roller.rolling;
  // The label box: filled in by a skill, attribute or written dice, and editable (wireRollLabel).
  const caption = $("#roll-for");
  if (caption.value !== (roller.label ?? "") && document.activeElement !== caption) caption.value = roller.label ?? "";
  const m = roller.modifier;
  $("#roll-mod-value").textContent = signed(m);
  $("#roll-mod-value").classList.toggle("zero", !m);
  $("#roll-mod-down").disabled = m <= -99;
  $("#roll-mod-up").disabled = m >= 99;
  spendButton(spec);
  const n = roller.pool.length;
  $("#roll-go").textContent = n ? `Roll ${n} ${n === 1 ? "die" : "dice"}` : "Roll";
  $("#roll-go").setAttribute("aria-label", n ? `Roll ${poolText(spec, roller.pool)}` : "Roll");
}

function showTab(tab) {
  roller.tab = tab;
  for (const b of document.querySelectorAll("#roller [role=tab]")) {
    const on = b.dataset.tab === tab;
    b.setAttribute("aria-selected", String(on));
    b.tabIndex = on ? 0 : -1;
  }
  for (const id of ["roll", "history", "stats"]) $(`#panel-${id}`).hidden = id !== tab;
  const { spec, character } = state.ctx;
  const log = rollLog();
  if (tab === "history") $("#panel-history").innerHTML = historyHtml(spec, history(spec, log, state.currentId));
  if (tab === "stats") $("#panel-stats").innerHTML = statsHtml(spec, dieStats(spec, log), characterSummary(log, state.currentId), nameOf(character) || "This character", { helpOpen: roller.fairHelp });
}

// The 3D tray loads on the first roll (the build bundles it with three.js). If WebGL or the module
// isn't available, rolls still work: the result just shows without the animation.
let tray = null;
let threeD = true; // false once WebGL or the 3D module has failed: no dice table then
async function getTray() {
  tray ??= import("./dice3d/scene.js").then((m) => m.createTray($("#dice-canvas")));
  return tray;
}

const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const soundOn = () => store.getPref("diceSound") !== false;

// The dice of a roll that have a 3D shape, as the tray wants them.
// The dice for one throw on the 3D table. Throw 0 is the roll; throw k re-throws the dice that aced
// k times or more, landing on their k-th ace face.
const dice3d = (spec, result, k = 0) => result.dice
  .filter((d) => k === 0 || (d.aces?.length ?? 0) >= k)
  .map((d) => ({ d, faces: dieFaces(spec.dice[d.die]).length }))
  .filter(({ faces }) => solid(faces))
  .map(({ d, faces }) => ({ key: `${spec.id}:${d.die}`, faceCount: faces, labels: dieFaceLabels(spec, d.die), color: spec.dice[d.die].color, face: k === 0 ? d.face : d.aces[k - 1] }));

async function show3d(spec, result) {
  const dice = dice3d(spec, result);
  if ($("#dice-stage").hidden) return;
  const t = await getTray();
  if (!dice.length) {
    t.clear(); // nothing here has a 3D shape: an empty table, not the last roll's dice
    return;
  }
  await t.roll(dice, { motion: !reducedMotion(), sound: soundOn() });
  // Aces: a pause on the top face, then those dice are thrown again, as at the table. Under each
  // die still being thrown, its throws so far show as they land ("Ace 6 +", then "Ace 6 + 6 +"),
  // so it's clear what's being added; the total stays hidden until the dice stop.
  const most = Math.max(0, ...result.dice.map((d) => d.aces?.length ?? 0));
  const soFar = (landed) => {
    const items = document.querySelectorAll("#roll-result .rolled-dice li");
    result.dice.forEach((d, i) => {
      const el = (d.aces?.length ?? 0) > landed && items[i]?.querySelector(".ace");
      if (!el) return;
      // Keep the room laid out for the full line, so the die's box doesn't grow as throws land.
      if (!el.style.minWidth) el.style.minWidth = `${el.getBoundingClientRect().width}px`;
      el.textContent = aceSoFar(spec, d, landed);
      el.classList.add("live");
    });
  };
  for (let k = 1; k <= most; k++) {
    const again = dice3d(spec, result, k);
    if (!again.length) break;
    soFar(k - 1);
    await new Promise((r) => setTimeout(r, reducedMotion() ? 150 : 650));
    await t.roll(again, { motion: !reducedMotion(), sound: soundOn() });
  }
}

/**
 * Before the dice fly, scroll the dice panel so the table, the (still hidden) result and the
 * modifier below it are in view:
 * on a phone they can sit below the Roll button, off screen. Keeps the top of the table in view if
 * both don't fit. Resolves once the scroll is done.
 */
function revealRoll() {
  const panel = $("#roller");
  const stage = $("#dice-stage");
  const result = $("#roll-result");
  const mod = $("#roll-mod");
  const view = panel.getBoundingClientRect();
  const top = (stage.hidden ? result : stage).getBoundingClientRect().top;
  const bottom = (mod.hidden ? result : mod).getBoundingClientRect().bottom;
  let delta = bottom > view.bottom ? bottom - view.bottom + 12 : 0;
  delta = Math.min(delta, top - view.top - 8);
  if (delta <= 1) return Promise.resolve();
  const smooth = !reducedMotion();
  panel.scrollBy({ top: delta, behavior: smooth ? "smooth" : "auto" });
  if (!smooth) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => { clearTimeout(t); panel.removeEventListener("scrollend", done); resolve(); };
    const t = setTimeout(done, 450); // browsers without scrollend
    panel.addEventListener("scrollend", done);
  });
}

/**
 * The spec's spend button in the modifier row (Cyberpunk RED: "Spend LUCK"): each tap takes one
 * from the tracker and adds one to the modifier. Shown while the pool (or the roll on show) has the
 * die it needs; it works before the roll or after, like the modifier.
 */
function spendButton(spec) {
  const b = $("#roll-spend");
  const t = spec.spend;
  const dice = roller.rolling || !roller.last ? roller.pool : roller.last.result.dice.map((d) => d.die);
  const tracker = t && spec.trackers?.find((x) => x.id === t.tracker);
  b.hidden = !tracker || (t.needs && !dice.includes(t.needs));
  if (b.hidden) return;
  const left = +(state.ctx.character.trackers?.[tracker.id] ?? 0);
  b.textContent = `${t.label ?? `Spend ${tracker.label}`} (${left} left)`;
  b.disabled = left <= 0 || roller.modifier >= 99;
}
function spend() {
  const { spec, character } = state.ctx;
  const t = spec.spend;
  if (!t?.tracker || !(+character.trackers?.[t.tracker] > 0)) return;
  character.trackers[t.tracker] = +character.trackers[t.tracker] - 1;
  save();
  render();
  // Before a roll it's for that roll; with a result on show (or the dice still rolling), for that one.
  roller.spent[roller.last ? "last" : "next"]++;
  changeModifier(Math.min(99, roller.modifier + 1));
}

/**
 * Show a finished result, with the spec's reroll button under it when it applies (Savage Worlds: a
 * Benny, not after a Critical Failure). A reroll notes the result it replaces, since the player
 * keeps the better one.
 */
function showResult(spec, r) {
  $("#roll-result").innerHTML = resultHtml(spec, r) + (r.previous != null ? `<p class="note reroll-was">Before the reroll: ${esc(String(r.previous))}. Keep the better result.</p>` : "") + rerollHtml(spec, r);
}
function rerollHtml(spec, r) {
  if (!canReroll(spec, r) || roller.last?.result !== r) return "";
  const t = spec.reroll;
  const tracker = spec.trackers?.find((x) => x.id === t.tracker);
  const left = tracker ? +(state.ctx.character.trackers?.[tracker.id] ?? 0) : null;
  const none = left != null && left <= 0;
  const count = left == null ? "" : none ? ` (no ${tracker.label} left)` : ` (${left} left)`;
  return `<p class="reroll"><button type="button" class="btn" id="roll-reroll"${none ? " disabled" : ""}>${esc(t.label ?? "Reroll")}${esc(count)}</button></p>`;
}

/** The reroll button: spend one from the tracker, then roll the same dice again. */
async function rerollLast() {
  const { spec, character } = state.ctx;
  const last = roller.last;
  if (!last || roller.rolling || !canReroll(spec, last.result)) return;
  const t = spec.reroll;
  if (t.tracker && character.trackers?.[t.tracker] != null) {
    if (+character.trackers[t.tracker] <= 0) return;
    character.trackers[t.tracker] = +character.trackers[t.tracker] - 1;
    save();
    render();
  }
  roller.previous = last.result.total;
  await rollPool();
}

async function rollPool() {
  if (!roller.pool.length || roller.rolling) return;
  const { spec } = state.ctx;
  // A spend was for the roll before: take it off. One made since is for this roll.
  roller.modifier -= roller.spent.last;
  roller.spent = { next: 0, last: roller.spent.next };
  // The result is decided here, by the tested engine; the 3D dice only show it.
  const result = roll(spec, roller.pool);
  const sum = result.total;
  if (roller.label) result.label = roller.label;
  // A reroll (a Benny) remembers what it replaced, for the "keep the better result" note.
  if (roller.previous != null) result.previous = roller.previous;
  roller.previous = null;
  if (roller.modifier) {
    result.modifier = roller.modifier;
    result.total = (result.total ?? 0) + roller.modifier;
  }
  const time = Date.now();
  store.putRollLog(record(rollLog(), spec, state.currentId, result, time));
  roller.last = { result, sum, time, character: state.currentId };
  roller.rolling = true;
  renderPool();
  // Lay the result out now, hidden, so revealing it when the dice stop moves nothing.
  $("#roll-result").innerHTML = resultHtml(spec, result, { concealed: true });
  await revealRoll();
  try {
    await show3d(spec, result);
  } catch (err) {
    console.warn("3D dice unavailable:", err);
    $("#dice-stage").hidden = true;
    tray = null;
    threeD = false;
  }
  roller.rolling = false;
  // Same layout, now visible: setting it fresh also lets screen readers announce it.
  showResult(spec, result);
  // A warning (critical failure, malfunction) and the reroll button appear only now, under the
  // result: keep them in sight.
  // Scrolling to the modifier row below them leaves room under the button.
  if ($("#roll-result .reroll, #roll-result .roll-warn")) ($("#roll-mod").hidden ? $("#roll-result") : $("#roll-mod")).scrollIntoView({ block: "nearest", behavior: reducedMotion() ? "auto" : "smooth" });
  renderPool();
  applyModifier(); // changed while the dice were rolling
  postRoll(roller.last);
}

// Stats: roll the dice a fairness check still needs (one die type, or "all"), in big zoomed-out
// throws on the dice table, which pops over the roller for the show; its close button (or
// Escape) skips the rest. The rolls are decided and counted either way. These count only
// toward the device's face counts, not a character's history: nobody rolled them for anyone.
const FAIRNESS_BATCH = 150; // most dice in one throw
// `more` rolls that many of each die even when the check has enough (grouped by die, so each
// type gets its own throw); otherwise it rolls just what each die still needs.
async function fairnessRoll(which, more = 0) {
  if (roller.rolling) return;
  const { spec } = state.ctx;
  const ids = dieStats(spec, rollLog())
    .filter((s) => (more || s.needed) && (which === "all" || s.id === which))
    .flatMap((s) => Array(more || s.needed).fill(s.id));
  if (!ids.length) return;
  roller.rolling = true;
  renderPool();
  for (const b of document.querySelectorAll("#panel-stats [data-check], #roll-reset")) b.disabled = true;
  const stage = $("#dice-stage");
  const home = [stage.parentNode, stage.nextSibling];
  const show = $("#dice-show");
  let animate = !stage.hidden;
  let finished = false;
  // Closing the pop-over (its button or Escape) skips the rest of the show.
  const onClose = () => {
    if (finished) return;
    animate = false;
    tray?.then((t) => t.skip()).catch(() => {});
  };
  if (animate) {
    show.append(stage);
    show.addEventListener("close", onClose);
    show.showModal();
  }
  const throws = Math.ceil(ids.length / FAIRNESS_BATCH);
  try {
    for (let i = 0; i < ids.length; i += FAIRNESS_BATCH) {
      const batch = ids.slice(i, i + FAIRNESS_BATCH);
      const result = roll(spec, batch);
      store.putRollLog(record(rollLog(), spec, null, result));
      if (!animate) continue;
      const kinds = [...new Set(batch)];
      $("#dice-show-title").textContent = `Rolling ${batch.length} ${kinds.length === 1 ? spec.dice[kinds[0]].label ?? kinds[0] : "dice"}`;
      $("#dice-show-sub").textContent = throws > 1 ? `Throw ${i / FAIRNESS_BATCH + 1} of ${throws}` : "";
      try {
        const dice = dice3d(spec, result);
        // Pull the camera back so the whole throw fits with the dice at their normal size.
        const zoom = Math.min(4, Math.max(1, Math.sqrt(dice.length / 7)));
        const t = await getTray();
        await t.roll(dice, { motion: !reducedMotion(), sound: soundOn(), zoom });
      } catch (err) {
        // No 3D after all: keep rolling and counting, just without the show.
        console.warn("3D dice unavailable:", err);
        tray = null;
        threeD = false;
        animate = false;
      }
    }
  } finally {
    finished = true;
    show.removeEventListener("close", onClose);
    if (show.open) show.close();
    home[0].insertBefore(stage, home[1]);
    if (!threeD) stage.hidden = true;
    getTray().then((t) => t.clear()).catch(() => {});
    roller.rolling = false;
    renderPool();
    showTab("stats");
  }
}

// ---------- game notes ----------
// A running log of short notes per character (engine/journal.js), one tap away from anywhere:
// the notes button beside the dice in the header and the compact bar. Saving records each change
// in the character's history, so notes can be undone like any other edit.

let editingNote = null;

function renderNotes() {
  const search = $("#notes-search");
  search.hidden = !(state.ctx.character.journal ?? []).length; // nothing to search yet
  $("#notes-list").innerHTML = notesHtml(state.ctx.character, { editing: editingNote, query: search.hidden ? "" : search.value });
  if (editingNote) {
    const box = $("#notes-list [data-note-edit]");
    if (box) fitHeight(box); // sized to the note being edited
    box?.focus();
    box?.setSelectionRange(box.value.length, box.value.length);
  }
}

// ---------- panels under the compact bar ----------
// Game notes and the dice roller open as panels under the compact bar, which stays in view (the
// character's status, and the buttons). Each panel's button toggles it, shown pressed while open;
// one panel at a time, so pressing the other's button switches straight across. Escape (unless a
// dialog on top, like a confirmation, is open), tapping the dimmed sheet, or switching character
// close it; focus goes back to its button. The page behind doesn't scroll.

const PANELS = {
  notes: { el: () => $("#notes-dialog"), trigger: "[data-notes-trigger]", label: "Game notes", close: "Close game notes" },
  dice: { el: () => $("#roller"), trigger: "[data-roll-trigger]", label: "Roll dice", close: "Close dice" },
};
const openPanel = () => Object.keys(PANELS).find((k) => PANELS[k].el().open) ?? null;
const notesOpen = () => openPanel() === "notes";

function markPanelButtons() {
  const open = openPanel();
  for (const [name, p] of Object.entries(PANELS)) {
    for (const b of document.querySelectorAll(p.trigger)) {
      b.setAttribute("aria-pressed", String(open === name));
      b.setAttribute("aria-label", open === name ? p.close : p.label);
      b.title = open === name ? p.close : p.label;
    }
  }
}

function showPanel(name) {
  const was = openPanel();
  if (was === name) return;
  if (was) PANELS[was].el().close(); // its close handler sees this one open and leaves the bar pinned
  document.documentElement.classList.add("panel-open");
  $("#notes-scrim").hidden = false;
  const el = PANELS[name].el();
  el.show();
  el.scrollTop = 0;
  // Focus the panel, not a text box: often it's just to look, and on a phone a focused box brings
  // up the keyboard.
  el.focus({ preventScroll: true });
  markPanelButtons();
}

function hidePanel() {
  const name = openPanel();
  if (name) PANELS[name].el().close();
}
const closeNotes = hidePanel;

// Runs on a panel's "close" event, which arrives a moment after it closes: if another panel has
// opened meanwhile (a switch), keep the bar pinned and the sheet dimmed.
function panelClosed(name) {
  markPanelButtons();
  if (openPanel()) return;
  document.documentElement.classList.remove("panel-open");
  $("#notes-scrim").hidden = true;
  markPanelButtons();
  // Back to that panel's button that's in view (the compact bar's, or the header's at the top).
  const bar = $("#mini-head").classList.contains("show");
  (bar ? $(`#mini-head ${PANELS[name].trigger}`) : $(`#header ${PANELS[name].trigger}`))?.focus({ preventScroll: true });
}

function openNotes() {
  if (!state.ctx || notesOpen()) return;
  editingNote = null;
  $("#notes-search").value = ""; // each visit starts with every note
  renderNotes();
  showPanel("notes");
}

function wireNotes() {
  document.addEventListener("click", (e) => {
    if (e.target.closest?.("[data-notes-trigger]")) (notesOpen() ? hidePanel() : openNotes());
  });
  $("#notes-scrim").addEventListener("click", hidePanel);
  $("#notes-dialog").addEventListener("close", () => {
    editingNote = null;
    panelClosed("notes");
  });
  $("#notes-search").addEventListener("input", () => { editingNote = null; renderNotes(); });
  const add = () => {
    if (!state.ctx || !addNote(state.ctx.character, $("#note-new").value)) return;
    $("#note-new").value = "";
    fitHeight($("#note-new")); // back to its starting size
    save();
    renderNotes();
  };
  $("#note-add").addEventListener("submit", (e) => { e.preventDefault(); add(); $("#note-new").focus(); });
  // Enter adds the note (Shift+Enter for a new line); the same keys save an edit.
  $("#notes-dialog").addEventListener("keydown", (e) => {
    if (e.key === "Escape" && editingNote) {
      e.preventDefault();
      editingNote = null;
      renderNotes();
      return;
    }
    // Escape clears a search before it closes the panel.
    if (e.key === "Escape" && $("#notes-search").value) {
      e.preventDefault();
      $("#notes-search").value = "";
      renderNotes();
      return;
    }
    if (e.key === "Escape") {
      e.preventDefault();
      closeNotes();
      return;
    }
    if (e.key !== "Enter" || e.shiftKey || e.isComposing) return;
    if (e.target.id === "note-new") { e.preventDefault(); add(); }
    else if (e.target.matches("[data-note-edit]")) { e.preventDefault(); $("#notes-list [data-note-save]")?.click(); }
  });
  $("#notes-list").addEventListener("click", async (e) => {
    const b = e.target.closest("button");
    if (!b || !state.ctx) return;
    const ch = state.ctx.character;
    const d = b.dataset;
    if ("notePin" in d) togglePin(ch, d.notePin);
    else if ("noteEditbtn" in d) { editingNote = d.noteEditbtn; renderNotes(); return; }
    else if ("noteCancel" in d) { editingNote = null; renderNotes(); return; }
    else if ("noteSave" in d) { editNote(ch, d.noteSave, $("#notes-list [data-note-edit]").value); editingNote = null; }
    else if ("noteDel" in d) {
      const n = ch.journal?.find((x) => x.id === d.noteDel);
      const sure = await ask({
        title: "Delete this note?",
        text: n ? `“${n.text.length > 80 ? `${n.text.slice(0, 79)}…` : n.text}” Change history can undo this.` : "",
        ok: "Delete note",
        danger: true,
      });
      if (!sure) return;
      deleteNote(ch, d.noteDel);
    } else return;
    save();
    renderNotes();
  });
}

function setSound(on) {
  store.setPref("diceSound", on);
  $("#roll-sound").setAttribute("aria-pressed", String(on));
}

function wireRoller() {
  // Dice buttons beside each ⋯ (header band and compact bar).
  document.addEventListener("click", (e) => {
    if (e.target.closest?.("[data-roll-trigger]")) (openPanel() === "dice" ? hidePanel() : openRoller());
  });
  // A skill's dice pool on the sheet: open the roller with that pool loaded.
  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-roll-skill], [data-roll-dice]");
    if (b?.dataset.rollSkill) rollSkill(b.dataset.rollSkill);
    else if (b) rollWritten(b);
  });
  wireNotes();
  $("#roller").addEventListener("close", () => panelClosed("dice"));
  $("#roll-traits").addEventListener("click", (e) => {
    const b = e.target.closest("[data-roll-char]");
    if (b) rollTrait(b.dataset.rollChar);
  });
  $("#tray").addEventListener("click", (e) => {
    const b = e.target.closest("[data-add-die]");
    if (!b) return;
    // Keep the pool grouped in the spec's die order.
    const order = Object.keys(state.ctx.spec.dice);
    roller.pool.push(b.dataset.addDie);
    roller.pool.sort((a, c) => order.indexOf(a) - order.indexOf(c));
    renderPool();
  });
  $("#roll-pool").addEventListener("click", (e) => {
    const b = e.target.closest("[data-remove-die]");
    if (!b) return;
    const i = +b.dataset.removeDie;
    roller.pool.splice(i, 1);
    renderPool();
    // Keep focus in the pool: on the die that took this one's place, or the last one.
    const left = $("#roll-pool").querySelectorAll("[data-remove-die]");
    (left[Math.min(i, left.length - 1)] ?? $("#tray [data-add-die]"))?.focus();
  });
  $("#roll-clear").addEventListener("click", () => {
    roller.pool = [];
    roller.label = null;
    roller.previous = null;
    roller.modifier = 0;
    roller.spent = { next: 0, last: 0 };
    roller.last = null;
    $("#roll-result").innerHTML = "";
    getTray().then((t) => t.clear()).catch(() => {});
    renderPool();
    $("#tray [data-add-die]")?.focus();
  });
  $("#roll-go").addEventListener("click", rollPool);
  $("#roll-result").addEventListener("click", (e) => { if (e.target.closest("#roll-reroll")) rerollLast(); });
  wireRollLabel();
  $("#roll-mod-down").addEventListener("click", () => changeModifier(Math.max(-99, roller.modifier - 1)));
  $("#roll-mod-up").addEventListener("click", () => changeModifier(Math.min(99, roller.modifier + 1)));
  $("#roll-spend").addEventListener("click", spend);
  $("#roll-sound").setAttribute("aria-pressed", String(soundOn()));
  $("#roll-sound").addEventListener("click", () => setSound(!soundOn()));
  const tabs = $("#roller .tabs");
  tabs.addEventListener("click", (e) => {
    const b = e.target.closest("[data-tab]");
    if (b) showTab(b.dataset.tab);
  });
  tabs.addEventListener("keydown", (e) => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    const all = [...tabs.querySelectorAll("[role=tab]")];
    const i = all.findIndex((b) => b.dataset.tab === roller.tab);
    const next = all[(i + (e.key === "ArrowRight" ? 1 : -1) + all.length) % all.length];
    showTab(next.dataset.tab);
    next.focus();
  });
  $("#dice-show-close").addEventListener("click", () => $("#dice-show").close());
  // "How is fairness checked?" stays open while the stats redraw after each check roll.
  $("#panel-stats").addEventListener("toggle", (e) => { if (e.target.id === "fair-help") roller.fairHelp = e.target.open; }, true);
  $("#panel-stats").addEventListener("click", async (e) => {
    const check = e.target.closest("[data-check]");
    if (check) {
      fairnessRoll(check.dataset.check, Number(check.dataset.more) || 0);
      return;
    }
    if (e.target.id !== "roll-reset") return;
    const sure = await ask({
      title: `Reset the ${state.ctx.spec.name} dice counts?`,
      text: "This clears the face counts for these dice on this device. Each character's roll history stays.",
      ok: "Reset counts",
      danger: true,
    });
    if (!sure) return;
    store.putRollLog(resetFaces(rollLog(), state.ctx.spec.id));
    showTab("stats");
  });
}

// ---------- printing ----------
// Print asks whether to include private sections (a GM copy) or leave them out (a player copy),
// without changing which sections are revealed on screen. styles.css has the print layout.

function printSheet(mode) {
  document.documentElement.dataset.print = mode;
  addEventListener("afterprint", () => { delete document.documentElement.dataset.print; }, { once: true });
  print();
}

// Browsers print text boxes poorly (fixed heights, odd page breaks; Safari worst of all). Before any
// print, from our button or the browser's menu, each text box gets a plain-text copy that prints in
// its place: it sizes to its text and breaks across pages normally. The copies go away afterwards.
let printCopies = [];
let printFlows = []; // skills panels too tall for a page, which may break across pages
let printWide = []; // notes fields long enough to print full width
const LONG_NOTE = 600; // characters
function makePrintCopies() {
  removePrintCopies();
  printCopies = [...document.querySelectorAll("#header textarea, #body textarea")].map((t) => {
    const copy = document.createElement("div");
    copy.className = `print-text ${t.className}`.trim();
    copy.textContent = t.value;
    for (const a of ["data-private", "inert"]) if (t.hasAttribute(a)) copy.setAttribute(a, "");
    t.after(copy);
    // A long note prints full width (styles.css): about ten lines or more in half a page.
    const field = t.value.length > LONG_NOTE && t.closest(".notes > *");
    if (field) { field.dataset.printWide = ""; printWide.push(field); }
    return copy;
  });
  // A skills panel too tall for a page (Cyberpunk 2020's 96 skills) would split anyway: let it flow
  // on from the panel above instead of leaving the rest of that page empty. Shorter ones stay whole.
  // The page is about 1,240 layout pixels tall (Letter less margins, at the print zoom of 0.76).
  for (const p of document.querySelectorAll("#body .panel:has(.skills)")) {
    if (p.offsetHeight > 1100) { p.dataset.printFlow = ""; printFlows.push(p); }
  }
  // A card's stat boxes are one-line inputs, which cut long text off ("Finesse Me…") on paper:
  // print their text instead, wrapping.
  for (const t of document.querySelectorAll("#body .stats input:not([type=number])")) {
    if (!t.value) continue;
    const copy = document.createElement("div");
    copy.className = "print-text stat";
    copy.textContent = t.value;
    t.dataset.printCopied = "";
    t.after(copy);
    printCopies.push(copy);
  }
}
function removePrintCopies() {
  printCopies.forEach((c) => c.remove());
  printCopies = [];
  for (const t of document.querySelectorAll("[data-print-copied]")) delete t.dataset.printCopied;
  printFlows.forEach((p) => delete p.dataset.printFlow);
  printFlows = [];
  printWide.forEach((f) => delete f.dataset.printWide);
  printWide = [];
}

function askPrint() {
  if (!state.ctx) return;
  const names = privateSections(state.ctx.spec);
  // With private sections: "Leave them out" / "Include them". Without: a single "Print".
  $("#print-private-q").hidden = !names.length;
  $("#print-public").hidden = $("#print-all").hidden = !names.length;
  $("#print-go").hidden = !!names.length;
  $("#print-private").textContent = names.length ? `Private: ${names.join(", ")}.` : "";
  $("#print-label").value = store.getPref("printLabel") ?? "";
  $("#print-dialog").showModal();
  $("#print-label").select();
}

function choosePrint(mode) {
  // The optional label prints at the top of the sheet, and is remembered for next time.
  const label = $("#print-label").value.trim();
  store.setPref("printLabel", label);
  $("#print-stamp").textContent = label;
  $("#print-stamp").hidden = !label;
  $("#print-dialog").close();
  // Give the dialog a frame to close so it isn't in the printout.
  requestAnimationFrame(() => requestAnimationFrame(() => printSheet(mode)));
}

// ---------- portrait ----------
// The picked image is scaled down (longest side 512 px) and stored as a JPEG data URL on the
// character, so it stays small in browser storage and goes along with Export.

async function setPortrait(file) {
  const msg = $("#message");
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const g = canvas.getContext("2d");
    g.fillStyle = "#fff"; // transparent images get a white background in JPEG
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/jpeg", 0.85);
    if (!validPortrait(url)) throw new Error("the image couldn't be converted");
    state.ctx.character.portrait = url;
    msg.textContent = "";
    save();
    render();
  } catch (err) {
    msg.textContent = `Couldn't use ${file.name} as a portrait: ${err.message}`;
  }
}

// Full-size portrait: a dialog with the picture and the character's name. Closes on Close,
// Escape, or a tap outside the picture.
function showPortrait() {
  const ch = state.ctx?.character;
  if (!ch || !validPortrait(ch.portrait)) return;
  const name = nameOf(ch) || "Unnamed";
  $("#portrait-full").src = ch.portrait;
  $("#portrait-full").alt = `Portrait of ${name}`;
  $("#portrait-caption").textContent = name;
  $("#portrait-view").showModal();
}

// ---------- characters panel ----------
// ⋯ → Switch character… opens a scrollable list of saved characters (portrait, name, game).

// Characters that share a name ("Unnamed" too) get a short tag from their id, long enough to differ.
function idTags(all) {
  const groups = new Map();
  for (const c of all) {
    const name = (nameOf(c.character) || "Unnamed").trim().toLowerCase();
    groups.set(name, [...(groups.get(name) ?? []), c.id]);
  }
  const tags = new Map();
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    const plain = ids.map((id) => id.replace(/[^a-z0-9]/gi, ""));
    let n = 4;
    while (n < 32 && new Set(plain.map((p) => p.slice(0, n))).size < plain.length) n++;
    ids.forEach((id, i) => tags.set(id, plain[i].slice(0, n)));
  }
  return tags;
}

function showCharacters() {
  const all = store.list();
  const tags = idTags(all);
  $("#chars-list").innerHTML = all.map((c) => {
    const ch = c.character;
    const pic = validPortrait(ch.portrait) ? `<img src="${esc(ch.portrait)}" alt="">` : `<span class="initial" aria-hidden="true">${esc((nameOf(ch) || "?").trim().charAt(0).toUpperCase())}</span>`;
    // The open character takes the focus when the list opens, so its focus ring and ✓ are the same row.
    return `<button class="char-item" data-switch="${esc(c.id)}" ${c.id === state.currentId ? 'aria-current="true" autofocus' : ""}>${pic}<span><b>${esc(nameOf(ch) || "Unnamed")}${tags.has(c.id) ? ` <span class="cid">#${esc(tags.get(c.id))}</span>` : ""}</b><small>${esc(systemName(ch.system))}</small></span>${c.id === state.currentId ? '<span class="tick" aria-label="open now">✓</span>' : ""}</button>`;
  }).join("");
  $("#chars-dialog").showModal();
}

// ---------- actions menu ----------
// A popover opened by any ⋯ button (in the header band, and in the compact bar), placed under the
// button that opened it. Browsers without the Popover API get a class toggle instead.

const MENU_BUTTON = `<button class="menu-trigger" data-menu-trigger popovertarget="menu" aria-haspopup="menu" aria-expanded="false" aria-label="Character actions" title="Character actions">${'<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>'}</button>`;
const hasPopover = typeof HTMLElement !== "undefined" && "togglePopover" in HTMLElement.prototype;
let menuTrigger = null;
function placeMenu() {
  if (!menuTrigger?.isConnected) return;
  const r = menuTrigger.getBoundingClientRect();
  const m = $("#menu");
  m.style.top = `${r.bottom + 6}px`;
  m.style.left = `${Math.max(8, Math.min(r.right - m.offsetWidth, innerWidth - m.offsetWidth - 8))}px`;
}
function closeMenu() {
  const m = $("#menu");
  if (hasPopover) m.hidePopover?.();
  else m.classList.remove("open");
  menuTrigger?.setAttribute("aria-expanded", "false");
}
function wireMenu() {
  const m = $("#menu");
  // Remember which ⋯ opened the menu (this runs before the popover opens).
  document.addEventListener("click", (e) => {
    const t = e.target.closest?.("[data-menu-trigger]");
    if (t) menuTrigger = t;
  }, true);
  if (hasPopover) {
    m.addEventListener("toggle", (e) => {
      const open = e.newState === "open";
      menuTrigger?.setAttribute("aria-expanded", String(open));
      if (open) { placeMenu(); m.querySelector("button:not(:disabled)")?.focus(); }
    });
  } else {
    document.addEventListener("click", (e) => {
      const t = e.target.closest("[data-menu-trigger]");
      if (t) {
        e.stopPropagation();
        const open = m.classList.toggle("open");
        t.setAttribute("aria-expanded", String(open));
        if (open) placeMenu();
      } else if (!m.contains(e.target)) closeMenu();
    });
  }
  m.addEventListener("click", (e) => { if (e.target.closest("button")) closeMenu(); });
  m.addEventListener("keydown", (e) => {
    if (!["ArrowDown", "ArrowUp"].includes(e.key)) return;
    e.preventDefault();
    const items = [...m.querySelectorAll("button:not(:disabled), input:not(:disabled)")];
    const i = items.indexOf(document.activeElement);
    items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
  });
  addEventListener("resize", () => { if (m.matches?.(":popover-open") || m.classList.contains("open")) placeMenu(); });
}

// ---------- toolbar ----------

function showPicker({ cancellable }) {
  const dlg = $("#picker");
  // One compact row per game, so they're all in view; the games' notices sit together under the list.
  const n = state.systems.length;
  $("#picker-intro").textContent = `Choose one of ${n} game ${n === 1 ? "system" : "systems"}. You'll get a blank sheet to fill in.`;
  $("#systems").innerHTML = state.systems.map((s) => `<button class="sys" data-system="${esc(s.id)}"><b>${esc(gameTitle(s))}</b></button>`).join("");
  const notices = state.systems.filter((s) => s.disclaimer);
  $("#picker-notices").hidden = !notices.length;
  $("#picker-notices").open = false;
  $("#picker-notices-list").innerHTML = notices.map((s) => `<p><b>${esc(s.forUseWith ?? s.name)}</b> ${esc(s.disclaimer)}</p>`).join("");
  $("#picker-cancel").hidden = !cancellable;
  $("#picker-error").textContent = "";
  dlg.dataset.cancellable = cancellable ? "1" : "";
  dlg.showModal();
}

function slug(s) {
  return String(s || "character").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "character";
}

function exportCharacter() {
  const ch = state.ctx.character;
  // The site's address (set at build) points the file at its published schema: "$schema" first.
  const base = document.querySelector('meta[name="schema-base"]')?.content || "";
  const blob = new Blob([JSON.stringify(exportedCharacter(ch, base), null, 2) + "\n"], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${slug(nameOf(ch))}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// A filled-in PDF character sheet: read its form fields and let each game's spec ([pdfImport]) say
// whether it knows the sheet. The PDF reader loads only when someone imports a PDF.
async function characterFromPdf(file) {
  const { readPdfFields } = await import("./engine/pdfform.js");
  const { importFromPdf, pdfImportScore } = await import("./engine/pdfimport.js");
  const fields = await readPdfFields(await file.arrayBuffer());
  if (!Object.keys(fields).length) throw new Error("this PDF has no form fields to read. Only fillable sheets (not printed or flattened ones) can be imported.");
  const matches = [];
  for (const s of state.systems) {
    const spec = await loadSpec(s.id);
    if (pdfImportScore(spec, fields)) matches.push(spec);
  }
  if (!matches.length) throw new Error("none of the games here recognise this PDF's form fields.");
  // More than one game knows this sheet (two games built on the same rules): ask which one.
  const spec = matches.length === 1 ? matches[0] : await pickGame(matches, file.name);
  if (!spec) return null;
  const { character, leftover } = importFromPdf(spec, fields);
  return { spec, character, leftover, label: spec.pdfImport.label ?? spec.name };
}

/** "Which game is this PDF for?" with just the games that recognise it. Resolves to a spec, or null. */
function pickGame(specs, fileName) {
  const dlg = $("#pdf-game-dialog");
  $("#pdf-game-note").textContent = `More than one game here can read ${fileName}. Pick the one your character is for.`;
  $("#pdf-game-list").innerHTML = specs.map((s, i) => `<button class="sys" data-pick="${i}"><b>${esc(gameTitle(s))}</b>${s.pdfImport?.label ? `<small>Reads it as a ${esc(s.pdfImport.label)}</small>` : ""}</button>`).join("");
  dlg.showModal();
  return new Promise((resolve) => {
    const done = (spec) => { dlg.removeEventListener("click", onClick); dlg.removeEventListener("close", onClose); if (dlg.open) dlg.close(); resolve(spec); };
    const onClick = (e) => {
      const b = e.target.closest("[data-pick]");
      if (b) done(specs[+b.dataset.pick]);
      else if (e.target.id === "pdf-game-cancel" || e.target === dlg) done(null);
    };
    const onClose = () => done(null);
    dlg.addEventListener("click", onClick);
    dlg.addEventListener("close", onClose);
  });
}

async function importFile(file) {
  const msg = $("#message");
  try {
    const isPdf = /\.pdf$/i.test(file.name) || file.type === "application/pdf";
    if (isPdf) {
      const picked = await characterFromPdf(file);
      if (!picked) return; // they cancelled the "which game" question
      const { spec, character: raw, leftover, label } = picked;
      const character = normalizeCharacter(spec, raw);
      state.currentId = store.add(character);
      state.ctx = { spec, character };
      state.snapshot = changes.snapshot(character);
      store.setCurrent(state.currentId);
      $("#picker-error").textContent = "";
      if ($("#picker").open) $("#picker").close();
      render();
      const n = leftover.length;
      msg.dataset.kind = "info";
      const them = n === 1 ? "it's" : "they're";
      const rest = n ? ` ${n} filled field${n === 1 ? "" : "s"} didn't fit the sheet; ${spec.pdfImport.leftovers ? `${them} listed in Notes` : "check against the PDF"}.` : "";
      const an = /^[aeiou]/i.test(spec.name) ? "an" : "a";
      msg.textContent = `Imported ${file.name} (${label}) as ${an} ${spec.name} character.${rest} Check it over: PDF forms can cut long text short.`;
      return;
    }
    const data = JSON.parse(await file.text());
    if (!data || typeof data !== "object" || !data.system) throw new Error("This file isn't a character: it has no “system”.");
    if (!findSystem(data.system)) throw new Error(`This character uses the “${data.system}” system, which isn't available here.`);
    const spec = await loadSpec(data.system);
    const character = normalizeCharacter(spec, data);
    state.currentId = store.add(character);
    state.ctx = { spec, character };
    state.snapshot = changes.snapshot(character);
    store.setCurrent(state.currentId);
    msg.textContent = "";
    $("#picker-error").textContent = "";
    if ($("#picker").open) $("#picker").close();
    render();
  } catch (err) {
    // Show the problem where the person is looking: in the picker if it's open, else on the page.
    delete msg.dataset.kind;
    const text = `Couldn't import ${file.name}: ${err.message}`;
    if ($("#picker").open) $("#picker-error").textContent = text;
    else msg.textContent = text;
  }
}

// Opened from the Home Screen, the app works like a phone app: no zoom at all. In a browser tab,
// pinch zoom stays (people expect it there); double-tap zoom is off everywhere (styles.css).
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
function appZoom() {
  if (!standalone()) return;
  document.querySelector("meta[name=viewport]")?.setAttribute("content", "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no");
  // iOS ignores user-scalable for pinches; its gesture events can still be stopped.
  for (const ev of ["gesturestart", "gesturechange", "gestureend"]) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
}

// ---------- look up ----------
// A row's Look up button (a list whose spec declares `lookup`: Fifth Edition's spells, weapons and
// equipment from dnd5eapi.co). Searches only when asked, sending only the typed text; picking a
// match fills the row's empty columns and its name. See src/engine/lookup.js.

const looking = { list: null, i: -1, timer: 0, abort: null, matches: [] };
const LOOKUP_WAIT = 300; // ms after the last keystroke
const LOOKUP_TIMEOUT = 8000;

function openLookup(listId, i) {
  const def = state.ctx?.spec.lists?.[listId];
  const item = state.ctx?.character.lists?.[listId]?.[i];
  if (!def?.lookup || !item) return;
  Object.assign(looking, { list: listId, i, matches: [] });
  const what = (def.itemLabel ?? "item").toLowerCase();
  $("#lookup-title").textContent = `Look up ${/^[aeiou]/.test(what) ? "an" : "a"} ${what}`;
  $("#lookup-where").textContent = `Searches ${def.lookup.label} for the name you type; only that text is sent. Picking a match fills this row's empty columns.`;
  $("#lookup-q").value = String(item[def.lookup.match] ?? "");
  $("#lookup-results").innerHTML = "";
  lookupMsg("");
  $("#lookup-dialog").showModal();
  $("#lookup-q").focus();
  if ($("#lookup-q").value.trim().length >= 2) searchLookup();
}

const lookupMsg = (text) => { $("#lookup-msg").textContent = text; };

/** Search after a pause in typing; a newer search cancels the one still running. */
function queueLookup() {
  clearTimeout(looking.timer);
  looking.timer = setTimeout(searchLookup, LOOKUP_WAIT);
}

async function searchLookup() {
  clearTimeout(looking.timer);
  const def = state.ctx?.spec.lists?.[looking.list];
  if (!def?.lookup) return;
  const text = $("#lookup-q").value.trim();
  looking.abort?.abort();
  if (text.length < 2) {
    $("#lookup-results").innerHTML = "";
    lookupMsg(text ? "Type at least two letters." : "");
    return;
  }
  const ctl = new AbortController();
  looking.abort = ctl;
  const timeout = setTimeout(() => ctl.abort(), LOOKUP_TIMEOUT);
  lookupMsg("Searching…");
  try {
    const { url, init } = lookupRequest(def.lookup, text);
    const res = await fetch(url, { ...init, signal: ctl.signal });
    if (!res.ok) throw new Error(`answered ${res.status}`);
    const found = lookupResults(def.lookup, await res.json(), text);
    if (ctl !== looking.abort) return; // a newer search took over
    looking.matches = found;
    const what = (def.itemLabel ?? "item").toLowerCase();
    lookupMsg(found.length ? "" : `No ${what} named like “${text}”. You can type it in yourself.`);
    $("#lookup-results").innerHTML = found.map((m, k) =>
      `<li><button type="button" data-pick="${k}"><b>${esc(String(m.name))}</b>${lookupShow(def.lookup, m) ? `<small>${esc(lookupShow(def.lookup, m))}</small>` : ""}</button></li>`).join("");
  } catch (err) {
    if (ctl !== looking.abort) return;
    $("#lookup-results").innerHTML = "";
    lookupMsg(`Couldn't reach ${def.lookup.label}. You can type it in yourself.`);
    console.warn("Look up:", err);
  } finally {
    clearTimeout(timeout);
  }
}

/** Fill the row from a picked match: its name always, every other column only if empty. */
function pickLookup(k) {
  const def = state.ctx?.spec.lists?.[looking.list];
  const items = state.ctx?.character.lists?.[looking.list];
  const match = looking.matches[k];
  if (!def?.lookup || !items?.[looking.i] || !match) return;
  items[looking.i] = lookupApply(def.lookup, items[looking.i], lookupFill(def.lookup, def, match));
  $("#lookup-dialog").close();
  save();
  render();
}

function wireLookup() {
  $("#lookup-q").addEventListener("input", queueLookup);
  $("#lookup-q").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); searchLookup(); } });
  $("#lookup-results").addEventListener("click", (e) => {
    const b = e.target.closest("[data-pick]");
    if (b) pickLookup(+b.dataset.pick);
  });
  $("#lookup-close").addEventListener("click", () => $("#lookup-dialog").close());
  $("#lookup-dialog").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  $("#lookup-dialog").addEventListener("close", () => { looking.abort?.abort(); clearTimeout(looking.timer); });
}

// ---------- Broadcast ----------
// ⋯ → Broadcast…: a URL per character (kept on this device, never exported), of one of two kinds
// (`kind`): a Discord webhook (the default), or a JSON endpoint the player runs.
//   Discord: rolls post as new messages once the dice stop; the status card is one message,
//   edited about 1.5 s after the last change that alters it. See src/discord.js.
//   JSON: each roll is an event once the dice stop (sent again, same roll id, higher revision, if
//   its modifier changes); status is an event about 1.5 s after the last change. Every event
//   carries the character's next `seq`. See src/broadcast.js.

const discord = { hooks: new Map(), endpoints: new Map(), timers: new Map(), sent: new Map(), lastToast: 0 };
const hookFor = (url) => {
  if (!discord.hooks.has(url)) discord.hooks.set(url, new Webhook(url));
  return discord.hooks.get(url);
};
const endpointFor = (url) => {
  if (!discord.endpoints.has(url)) discord.endpoints.set(url, new JsonEndpoint(url));
  return discord.endpoints.get(url);
};
const STATUS_DELAY = 1500;
const isJson = (cfg) => cfg?.kind === "json";

/** The context a JSON event needs, taking this character's next sequence number (saved at once). */
function eventCtx(id) {
  const cfg = store.getDiscord(id);
  const seq = (cfg?.seq ?? 0) + 1;
  store.setDiscord(id, { ...cfg, seq });
  return { characterId: id, appVersion: VERSION, seq };
}

function discordFailed(err) {
  console.warn("Broadcast:", err);
  // One toast at a time, not one per tap while offline.
  if (Date.now() - discord.lastToast < 30_000) return;
  discord.lastToast = Date.now();
  toast(err instanceof EndpointError ? endpointFailure(err) : failureText(err), 5000);
}

/** After a save: refresh this character's status card soon, if it has one. */
function queueStatus(id = state.currentId) {
  const cfg = id && store.getDiscord(id);
  if (!cfg?.url || !cfg.status || cfg.paused) return;
  clearTimeout(discord.timers.get(id));
  discord.timers.set(id, setTimeout(() => pushStatus(id), STATUS_DELAY));
}

/**
 * Post or edit the status card from the saved character. An unchanged card isn't sent again; a card
 * deleted in Discord is posted afresh. `repost` deletes the old card and posts a new one at the
 * bottom of the channel.
 */
async function pushStatus(id, { repost = false } = {}) {
  clearTimeout(discord.timers.get(id));
  const cfg = store.getDiscord(id);
  const saved = store.get(id);
  if (!cfg?.url || !cfg.status || cfg.paused || !saved) return false;
  const spec = await loadSpec(saved.system);
  if (isJson(cfg)) {
    // No card to edit: an event, unless nothing has changed since the last one ("repost" sends anyway).
    const character = normalizeCharacter(spec, saved);
    const key = eventKey(statusEvent(spec, character, { characterId: id }));
    if (!repost && discord.sent.get(id) === `json:${cfg.url}:${key}`) return true;
    try {
      await endpointFor(cfg.url).send(statusEvent(spec, character, eventCtx(id)));
      discord.sent.set(id, `json:${cfg.url}:${key}`);
      return true;
    } catch (err) {
      discordFailed(err);
      return false;
    }
  }
  const payload = statusMessage(spec, normalizeCharacter(spec, saved));
  const key = statusKey(payload);
  if (!repost && cfg.card && discord.sent.get(id) === `${cfg.card}:${key}`) return true;
  const hook = hookFor(cfg.url);
  try {
    let card = cfg.card;
    if (repost && card) { await hook.remove(card); card = null; }
    if (card && !(await hook.edit(card, payload))) card = null;
    card ??= await hook.post(payload);
    // The setting may have changed while this was in flight (another URL, or disconnected).
    const now = store.getDiscord(id);
    if (now?.url !== cfg.url) return false;
    store.setDiscord(id, { ...now, card });
    discord.sent.set(id, `${card}:${key}`);
    return true;
  } catch (err) {
    discordFailed(err);
    return false;
  }
}

/** Post a finished roll, if this character posts rolls. Not the fairness throws: nobody rolled those. */
function postRoll(last) {
  const cfg = last?.character && store.getDiscord(last.character);
  if (!cfg?.url || !cfg.rolls || cfg.paused || state.currentId !== last.character) return;
  const { spec, character } = state.ctx;
  last.hook = cfg.url;
  if (isJson(cfg)) {
    last.json = true;
    last.revision = 1;
    last.posted = endpointFor(cfg.url).send(rollEvent(spec, character, last.result, { ...eventCtx(last.character), rollId: `${last.character}:${last.time}`, revision: 1 }));
  } else last.posted = hookFor(cfg.url).post(rollMessage(spec, character, last.result));
  last.posted.catch(discordFailed);
}

/** The modifier changed after the roll: edit the posted message to match, once the taps stop. */
function queueRollEdit(last) {
  clearTimeout(last.editTimer);
  last.editTimer = setTimeout(async () => {
    if (!state.ctx) return;
    const { spec, character } = state.ctx;
    try {
      if (last.json) {
        // A JSON endpoint gets the roll again: same roll id, next revision.
        await last.posted.catch(() => {});
        last.revision += 1;
        last.posted = endpointFor(last.hook).send(rollEvent(spec, character, last.result, { ...eventCtx(last.character), rollId: `${last.character}:${last.time}`, revision: last.revision }));
        await last.posted;
        return;
      }
      const id = await last.posted;
      if (id) await hookFor(last.hook).edit(id, rollMessage(spec, character, last.result));
    } catch (err) {
      discordFailed(err);
    }
  }, STATUS_DELAY);
}

function showDiscord() {
  if (!state.ctx) return;
  const cfg = store.getDiscord(state.currentId);
  $("#cast-kind").value = isJson(cfg) ? "json" : "discord";
  castKindShown();
  $("#discord-url").value = cfg?.url ?? "";
  $("#discord-rolls").checked = cfg?.rolls ?? true;
  $("#discord-status").checked = cfg?.status ?? true;
  discordMessage(!cfg?.url ? "" : cfg.paused ? "Paused: nothing is sent. Tap the bar at the top of the screen to resume." : "Connected and sending.");
  syncDiscord();
  if (!$("#discord-dialog").open) $("#discord-dialog").showModal();
}

/** The dialog's wording for the chosen kind: its help, the URL's label and example, and the status option. */
function castKindShown() {
  const json = $("#cast-kind").value === "json";
  $("#cast-help").hidden = json;
  $("#cast-help-json").hidden = !json;
  $("#discord-url").placeholder = json ? "https://example.com/dossier" : "https://discord.com/api/webhooks/…";
  $("#cast-status-label").innerHTML = json
    ? 'Send status changes <span class="note">The trackers, conditions and key stats, after each change.</span>'
    : 'Keep a status card up to date <span class="note">One message with the trackers, conditions and key stats, edited as they change.</span>';
  $("#discord-repost").textContent = json ? "Send status now" : "Repost status card";
}

function discordMessage(text, bad = false) {
  const m = $("#discord-msg");
  m.textContent = text;
  m.classList.toggle("bad", bad);
}

function syncDiscord() {
  const cfg = store.getDiscord(state.currentId);
  $("#discord-remove").disabled = !cfg?.url;
  $("#discord-repost").disabled = !cfg?.url || !cfg.status || !!cfg.paused;
  render(); // the Discord button comes and goes with the URL
}

/** Save the dialog's setting. A new URL starts a new status card; turning the card on posts it. */
async function saveDiscord() {
  if (!state.ctx) return;
  const id = state.currentId;
  const text = $("#discord-url").value.trim();
  const before = store.getDiscord(id);
  if (!text) {
    // Disconnected; the JSON sequence keeps its count, so numbers never go back.
    store.setDiscord(id, before?.seq ? { seq: before.seq } : null);
    discordMessage("");
    syncDiscord();
    return;
  }
  const kind = $("#cast-kind").value === "json" ? "json" : "discord";
  const url = kind === "json" ? endpointUrl(text) : webhookUrl(text);
  if (!url) {
    discordMessage(kind === "json"
      ? "That isn't a webhook URL the app can send to. Use https://…, or http://localhost for testing."
      : "That isn't a Discord webhook URL. It starts with https://discord.com/api/webhooks/", true);
    return;
  }
  $("#discord-url").value = url;
  const next = { url, rolls: $("#discord-rolls").checked, status: $("#discord-status").checked };
  if (kind === "json") next.kind = "json";
  const same = before?.url === url && isJson(before) === (kind === "json");
  if (same && before.card) next.card = before.card;
  if (same && before.paused) next.paused = true;
  if (before?.seq) next.seq = before.seq; // the sequence keeps counting, whatever the URL
  store.setDiscord(id, next);
  syncDiscord();
  if (!next.status || next.paused) { discordMessage(same ? "Saved." : "Connected."); return; }
  if (same && before.status && (next.card || kind === "json")) { discordMessage("Saved."); return; }
  discordMessage(kind === "json" ? "Sending the status…" : "Posting the status card…");
  const ok = await pushStatus(id);
  if (id === state.currentId) {
    discordMessage(ok ? (kind === "json" ? "Connected. The status was sent." : "Connected. The status card is in the channel.")
      : (kind === "json" ? "Couldn't send the status. Check the URL, and that the webhook allows cross-origin requests." : "Couldn't post the status card. Check the URL."), !ok);
  }
}

/** This character's Discord state: null (not set up), true (posting) or false (paused). */
function discordOn() {
  const cfg = state.ctx && store.getDiscord(state.currentId);
  return cfg?.url ? !cfg.paused : null;
}

/**
 * The thin bar at the very top, shown once this character broadcasts: "Broadcasting to Discord" or
 * "Broadcasting JSON" while sending, "Broadcast paused" while not. Tapping it switches.
 */
function markDiscord() {
  const on = discordOn();
  const bar = $("#cast-bar");
  const root = document.documentElement;
  const was = root.classList.contains("casting");
  bar.hidden = on == null;
  root.classList.toggle("casting", on != null);
  if (on != null) {
    bar.setAttribute("aria-pressed", String(on));
    const what = isJson(store.getDiscord(state.currentId)) ? "Broadcasting JSON" : "Broadcasting to Discord";
    bar.querySelector(".cast-text").textContent = on ? what : "Broadcast paused";
    bar.querySelector(".cast-act").textContent = on ? "Pause" : "Resume";
    bar.setAttribute("aria-label", on ? `${what}. Pause` : "Broadcast paused. Resume broadcasting");
  }
  // The compact bar sits under it: where jumps land and panels open moves with it.
  const mini = $("#mini-head");
  if (was !== (on != null) && mini?.offsetHeight) root.style.setProperty("--mini-h", `${mini.offsetHeight + castHeight()}px`);
}
const castHeight = () => ($("#cast-bar") && !$("#cast-bar").hidden ? $("#cast-bar").offsetHeight : 0);

/** Pause or resume posting. Resuming brings the status card up to date. */
function toggleDiscord() {
  const id = state.currentId;
  const cfg = id && store.getDiscord(id);
  if (!cfg?.url) return;
  const paused = !cfg.paused;
  store.setDiscord(id, paused ? { ...cfg, paused } : (({ paused: _, ...rest }) => rest)(cfg));
  markDiscord();
  if (!paused) pushStatus(id);
}

function wireDiscord() {
  $("#discord").addEventListener("click", showDiscord);
  $("#cast-bar").addEventListener("click", toggleDiscord);
  $("#discord-url").addEventListener("change", saveDiscord);
  $("#discord-url").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); e.target.blur(); } });
  for (const b of ["#discord-rolls", "#discord-status"]) $(b).addEventListener("change", saveDiscord);
  $("#discord-remove").addEventListener("click", () => {
    $("#discord-url").value = "";
    saveDiscord();
  });
  $("#discord-repost").addEventListener("click", async () => {
    const id = state.currentId;
    const json = isJson(store.getDiscord(id));
    discordMessage(json ? "Sending…" : "Reposting…");
    const ok = await pushStatus(id, { repost: true });
    if (id === state.currentId) discordMessage(ok ? (json ? "Status sent." : "Status card reposted at the bottom of the channel.") : (json ? "Couldn't send the status." : "Couldn't repost the status card."), !ok);
  });
  // Changing the kind changes what the URL means: show its help, then save if there's a URL.
  $("#cast-kind").addEventListener("change", () => { castKindShown(); if ($("#discord-url").value.trim()) saveDiscord(); });
  $("#discord-close").addEventListener("click", () => $("#discord-dialog").close());
  $("#discord-dialog").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  // Back online: send the card that didn't go.
  addEventListener("online", () => queueStatus());
}

function wire() {
  wireDiscord();
  wireLookup();
  appZoom();
  document.addEventListener("input", onInput);
  document.addEventListener("click", onClick);
  document.addEventListener("keydown", (e) => { if (e.key === "Enter" && e.target.matches?.("textarea.wrap")) e.preventDefault(); });
  addEventListener("resize", fitAll);
  $("#sec-strip").addEventListener("click", () => setJump(!$("#jump").classList.contains("show")));
  addEventListener("scroll", queueStrip, { passive: true });
  // Scrolling by hand ends "just jumped": the strip goes back to the section under the bar.
  for (const ev of ["wheel", "touchmove"]) addEventListener(ev, () => { jumpedTo = null; }, { passive: true });
  addEventListener("keydown", (e) => { if (/^(Arrow|Page|Home|End| )/.test(e.key)) jumpedTo = null; });
  addEventListener("resize", queueStrip);
  $("#mini-jump").addEventListener("click", () => {
    const target = document.getElementById("sec-trackers") ?? document.querySelector(".band.top");
    target?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  });
  $("#jump").addEventListener("click", (e) => {
    const a = e.target.closest("a[href^='#']");
    if (!a) return;
    e.preventDefault();
    setJump(false);
    a.blur();
    const behavior = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    const id = a.getAttribute("href").slice(1);
    jumpedTo = document.getElementById(id);
    if (id === "sheet-top") scrollTo({ top: 0, behavior });
    else jumpedTo?.scrollIntoView({ behavior, block: "start" });
    queueStrip();
  });
  // Tapping anywhere else, or Escape, closes the list.
  // Only act when the list is open. iOS Safari turns a tap into a "hover" (needing a second tap)
  // when the touch makes something appear; waking the Sections button on every touch did that to
  // buttons all over the page, the ⋯ menu's included.
  document.addEventListener("pointerdown", (e) => {
    if ($("#jump").classList.contains("show") && !e.target.closest("#jump, #sec-strip")) setJump(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    setJump(false);
    // Escape closes the notes from anywhere (the panel handles it itself first), unless a dialog
    // on top of them, like the roller, is the one to close.
    if (!e.defaultPrevented && openPanel() && !document.querySelector("dialog:modal")) hidePanel();
  });
  addEventListener("beforeprint", makePrintCopies);
  addEventListener("afterprint", removePrintCopies);
  $("#switch").addEventListener("click", showCharacters);
  $("#chars-list").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-switch]");
    if (!b) return;
    $("#chars-dialog").close();
    if (b.dataset.switch !== state.currentId) { await openCharacter(b.dataset.switch); scrollTo({ top: 0 }); }
  });
  $("#chars-close").addEventListener("click", () => $("#chars-dialog").close());
  $("#chars-dialog").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  $("#new").addEventListener("click", () => showPicker({ cancellable: true }));
  $("#export").addEventListener("click", exportCharacter);
  $("#style").addEventListener("click", showStyle);
  $("#style-close").addEventListener("click", () => $("#style-dialog").close());
  $("#style-dialog").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  $("#style-themes").addEventListener("change", (e) => setStyle("theme", e.target.value));
  $("#style-mode").addEventListener("change", (e) => setStyle("mode", e.target.value));
  $("#color").addEventListener("input", (e) => {
    if (!state.ctx) return;
    state.ctx.character.color = e.target.value;
    applyColor();
    $("#color-reset").disabled = false;
    save();
  });
  $("#color-reset").addEventListener("click", () => setStyle("color", ""));
  $("#import").addEventListener("click", () => $("#file").click());
  $("#file").addEventListener("change", (e) => { const f = e.target.files[0]; if (f) importFile(f); e.target.value = ""; });
  $("#delete").addEventListener("click", async () => {
    if (!state.ctx) return;
    const name = characterName();
    const named = !!nameOf(state.ctx.character).trim();
    const sure = await ask({
      title: `Delete ${name}?`,
      text: `This removes ${named ? `${name} (${state.ctx.spec.name})` : `this unnamed ${state.ctx.spec.name} character`}, with its change history and rolls, from this browser. It can't be undone. Export it first if you want to keep a copy.`,
      ok: named ? `Delete ${clip(name)}` : "Delete character",
      danger: true,
    });
    if (!sure || !state.ctx) return;
    store.remove(state.currentId);
    store.putRollLog(forgetCharacter(rollLog(), state.currentId));
    state.ctx = null;
    state.currentId = null;
    const next = store.list()[0];
    if (next) await openCharacter(next.id);
    else { render(); showPicker({ cancellable: false }); }
  });
  $("#systems").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-system]");
    if (!b) return;
    $("#picker").close();
    await newCharacter(b.dataset.system);
  });
  $("#picker-cancel").addEventListener("click", () => $("#picker").close());
  $("#picker-import").addEventListener("click", () => { $("#picker-error").textContent = ""; $("#file").click(); });
  $("#print").addEventListener("click", askPrint);
  $("#history").addEventListener("click", showHistory);
  $("#share-app").addEventListener("click", showShare);
  $("#share-close").addEventListener("click", () => $("#share-dialog").close());
  $("#share-dialog").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  $("#share-copy").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(appUrl());
      $("#share-copy").textContent = "Copied";
    } catch {
      getSelection().selectAllChildren($("#share-url")); // copying was refused: select it for the person
    }
  });
  $("#share-native").addEventListener("click", () => navigator.share({ title: "Character Dossier", url: appUrl() }).catch(() => {}));
  $("#history-list").addEventListener("click", (e) => {
    if (e.target.closest("[data-h-undo]")) historyStep(false);
    else if (e.target.closest("[data-h-redo]")) historyStep(true);
  });
  $("#history-dialog").addEventListener("close", () => { state.undone = []; });
  $("#history-close").addEventListener("click", () => $("#history-dialog").close());
  $("#history-dialog").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  $("#portrait-close").addEventListener("click", () => $("#portrait-view").close());
  $("#portrait-view").addEventListener("click", (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
  $("#portrait").addEventListener("click", () => $("#portrait-file").click());
  $("#portrait-file").addEventListener("change", (e) => { const f = e.target.files[0]; if (f && state.ctx) setPortrait(f); e.target.value = ""; });
  $("#portrait-remove").addEventListener("click", async () => {
    if (!state.ctx) return;
    const sure = await ask({ title: `Remove the portrait of ${characterName()}?`, text: "Only the picture goes; the rest of the sheet stays.", ok: "Remove portrait", danger: true });
    if (!sure || !state.ctx) return;
    delete state.ctx.character.portrait;
    save();
    render();
  });
  wireMenu();
  wireRoller();
  $("#print-all").addEventListener("click", () => choosePrint("all"));
  $("#print-public").addEventListener("click", () => choosePrint("public"));
  $("#print-cancel").addEventListener("click", () => $("#print-dialog").close());
  $("#print-go").addEventListener("click", () => choosePrint("all"));
  // Enter in the label field prints with the default choice (include private sections / Print).
  $("#print-label").addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    ($("#print-go").hidden ? $("#print-all") : $("#print-go")).click();
  });
  $("#picker").addEventListener("cancel", (e) => { if (!$("#picker").dataset.cancellable) e.preventDefault(); });
}

// ---------- updates ----------
// Each deploy puts the app in a folder named after its commit (v-<sha>/). A Home Screen web app can
// keep running an old copy, so on open and whenever it comes back to the foreground, fetch the
// page fresh and compare its version folder with ours. If it's newer, reload: every edit is
// already saved in this browser. If the person is typing or a dialog is open, offer a button.

const VERSION = new URL(import.meta.url).pathname.match(/\/(v-[\w-]+)\//)?.[1] ?? null;
let lastUpdateCheck = 0;
let updatePending = false;

async function latestVersion() {
  const res = await fetch(location.pathname, { cache: "no-store" });
  if (!res.ok) return null;
  return (await res.text()).match(/src="(v-[\w-]+)\/app\.js"/)?.[1] ?? null;
}

const busy = () => !!document.querySelector("dialog[open]") || !!document.activeElement?.matches?.("input, textarea, select");

// A Home Screen app on iOS that reloads while it's still coming back to the foreground can stay
// blank until it's touched: the new page loads, but iOS doesn't draw it. So reload only once the
// page is visible and has drawn a couple of frames, plus a moment to settle.
let updateScheduled = false;
function applyUpdate() {
  try { sessionStorage.setItem("character-dossier:updated", "1"); } catch { /* private mode */ }
  if (updateScheduled) return;
  updateScheduled = true;
  const go = () => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => {
    // Put the reader back where they were ourselves, once the sheet is drawn (restoreScroll):
    // Safari's own restore happens while the page is still empty, and on a Home Screen app that
    // can leave the sheet unpainted (a blank background) until it's scrolled by hand.
    try { sessionStorage.setItem("character-dossier:scroll", String(Math.round(scrollY))); } catch { /* private mode */ }
    if ("scrollRestoration" in history) history.scrollRestoration = "manual";
    location.reload();
  }, 150)));
  if (document.visibilityState === "visible") return go();
  addEventListener("visibilitychange", function whenVisible() {
    if (document.visibilityState !== "visible") return;
    removeEventListener("visibilitychange", whenVisible);
    go();
  });
}

// Make iOS draw the page: a style change too small to see, undone a frame later. Used after
// loading and whenever the app comes back to the foreground (the blank-until-touched case above).
// A style change wasn't enough for iOS; a scroll is (scrolling by hand is what fixes it), so this
// scrolls a pixel and back, too small to see.
function nudgePaint() {
  const root = document.documentElement;
  root.style.outline = "1px solid transparent";
  requestAnimationFrame(() => {
    const y = scrollY;
    const room = document.documentElement.scrollHeight - innerHeight;
    if (room > 1) {
      scrollTo(0, y > 0 ? y - 1 : y + 1);
      scrollTo(0, y);
    }
    requestAnimationFrame(() => { root.style.outline = ""; });
  });
}

// After an update, scroll back to where the reader was (saved by applyUpdate), now that the sheet
// is drawn, and let the browser restore scrolling itself again next time.
function restoreScroll() {
  let y = null;
  try {
    y = sessionStorage.getItem("character-dossier:scroll");
    sessionStorage.removeItem("character-dossier:scroll");
  } catch { /* private mode */ }
  if ("scrollRestoration" in history) history.scrollRestoration = "auto";
  if (y != null) scrollTo(0, Number(y) || 0);
}

/**
 * Returns "current", "updating", "offered" (update bar shown), "offline" or "skipped".
 * `asked`: the person chose Check for updates, so a newer version (found now or earlier) is
 * applied at once rather than offered: they're not mid-edit, and pointing them at a button
 * elsewhere on the screen would only make them tap twice.
 */
async function checkForUpdate({ force = false, asked = false } = {}) {
  if (asked && updatePending) { applyUpdate(); return "updating"; }
  if (!VERSION || updatePending || (!force && Date.now() - lastUpdateCheck < 60_000)) return "skipped";
  lastUpdateCheck = Date.now();
  let latest;
  try { latest = await latestVersion(); } catch { return "offline"; } // offline: keep using this copy
  if (!latest) return "offline";
  if (latest === VERSION) return "current";
  updatePending = true;
  if (asked || !busy()) { applyUpdate(); return "updating"; }
  $("#update").hidden = false;
  return "offered";
}

function toast(text, ms = 3000) {
  const t = $("#toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { t.hidden = true; }, ms);
}

// After an update the loading screen says so (index.html reads the flag); clear it for next time.
function announceUpdate() {
  try { sessionStorage.removeItem("character-dossier:updated"); } catch { /* ignore */ }
}

// The stylesheet loads without blocking the first paint (index.html), so the loading screen can
// show meanwhile. Take it away only once the styles are in and the first screen is drawn, so the
// page is never seen unstyled (giving up after 15 s, so a failed stylesheet can't trap anyone).
// If the browser is slow to fetch a stylesheet that's still media="print" (low priority), switching
// it to "all" here fetches it at once.
for (const link of document.querySelectorAll('link[rel="stylesheet"][media="print"][onload]')) link.media = "all";
const stylesReady = new Promise((resolve) => {
  const css = document.getElementById("app-css");
  // Loaded means its rules are there (switching media to "all" alone isn't loaded).
  const loaded = () => { try { return !!css.sheet?.cssRules?.length; } catch { return false; } };
  if (!css || loaded()) return resolve();
  css.addEventListener("load", resolve, { once: true });
  css.addEventListener("error", resolve, { once: true });
  setTimeout(resolve, 15000);
});
// The die and title fade in at 0.4 s (index.html), at once after an update. Once showing, the
// screen stays up for at least LOADING_MIN, then fades out, so it never just flashes.
const LOADING_SHOWS = 400;
const LOADING_MIN = 900;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const doneLoading = () => stylesReady.then(async () => {
  const el = document.getElementById("loading");
  restoreScroll();
  if (el) {
    const shownAt = el.classList.contains("updating") ? 0 : LOADING_SHOWS;
    const now = performance.now();
    if (now >= shownAt && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      await wait(Math.max(0, shownAt + LOADING_MIN - now));
      el.classList.add("out");
      await wait(250);
    } else if (now >= shownAt) await wait(Math.max(0, shownAt + LOADING_MIN - now));
    el.remove();
  }
  nudgePaint();
});

async function main() {
  wire();
  announceUpdate();
  $("#update-now").addEventListener("click", applyUpdate);
  $("#check-update").addEventListener("click", async () => {
    const result = await checkForUpdate({ force: true, asked: true });
    if (result === "current") toast(`You're up to date (version ${VERSION?.replace(/^v-/, "") ?? "unknown"}).`);
    else if (result === "offline") toast("Couldn't check for updates. Are you offline?");
    else if (result === "skipped") toast("This copy can't check for updates.");
  });
  addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { nudgePaint(); checkForUpdate(); } });
  addEventListener("pageshow", (e) => { nudgePaint(); if (e.persisted) checkForUpdate({ force: true }); });
  setTimeout(() => checkForUpdate({ force: true }), 1500);
  try {
    await loadSystems();
  } catch (err) {
    $("#message").textContent = err.message;
    doneLoading();
    return;
  }
  const current = store.getCurrent();
  const first = current && store.get(current) ? current : store.list()[0]?.id;
  if (first) {
    try { await openCharacter(first); } catch (err) { $("#message").textContent = err.message; render(); }
  } else {
    render();
    showPicker({ cancellable: false });
  }
  doneLoading();
  if (!store.available) $("#message").textContent = "This browser isn't saving data (private mode?). Export your character before closing the page.";
}

main();
