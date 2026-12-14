// Change history: what changed on a character between two saves, described for people, and
// undoable newest-first. The app keeps a snapshot of the character as last saved; on each save it
// diffs the new state against it. Nothing here touches the DOM or storage.

import { THEMES } from "./themes.js";
import { APP_KEYS } from "./engine/character.js";
import { describeJournal } from "./engine/journal.js";

const LIMIT = 100; // entries kept per character
const MERGE_MS = 8000; // repeated edits to the same value within this window merge (typing)

/** A comparable copy of a character. The portrait becomes a short fingerprint, not image data. */
export function snapshot(character) {
  const c = JSON.parse(JSON.stringify(character ?? {}));
  if (c.portrait) c.portrait = `img:${c.portrait.length}:${c.portrait.slice(-24)}`;
  return c;
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const SCALAR_GROUPS = ["fields", "characteristics", "skills", "trackers", "conditions"];

/**
 * Differences between two snapshots, as history entries:
 *   { kind: "set", path, old, new }          a value changed
 *   { kind: "add" | "del", path, index, item } a list item was added or removed
 *   { kind: "note", path, text }             recorded but not undoable (the portrait)
 */
export function diff(before, after) {
  const out = [];
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  for (const k of keys) {
    if (k === "lists" || k === "careerSkills" || k === "format" || k === "systemVersion" || SCALAR_GROUPS.includes(k)) continue;
    if (k === "portrait") {
      if (!same(before[k], after[k])) out.push({ kind: "note", path: ["portrait"], text: !after[k] ? "removed" : !before[k] ? "added" : "changed" });
      continue;
    }
    if (!same(before[k], after[k])) out.push({ kind: "set", path: [k], old: before[k] ?? null, new: after[k] ?? null });
  }
  for (const g of SCALAR_GROUPS) {
    const a = before[g] ?? {}, b = after[g] ?? {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!same(a[k], b[k])) out.push({ kind: "set", path: [g, k], old: a[k] ?? null, new: b[k] ?? null });
    }
  }
  if (!same(before.careerSkills, after.careerSkills)) out.push({ kind: "set", path: ["careerSkills"], old: before.careerSkills ?? [], new: after.careerSkills ?? [] });
  const la = before.lists ?? {}, lb = after.lists ?? {};
  for (const list of new Set([...Object.keys(la), ...Object.keys(lb)])) {
    const a = la[list] ?? [], b = lb[list] ?? [];
    if (b.length === a.length + 1) {
      const index = b.findIndex((item, i) => !same(item, a[i]));
      out.push({ kind: "add", path: ["lists", list], index, item: b[index] });
    } else if (b.length === a.length - 1) {
      const index = a.findIndex((item, i) => !same(item, b[i]));
      out.push({ kind: "del", path: ["lists", list], index, item: a[index] });
    } else if (a.length === b.length) {
      a.forEach((item, i) => {
        for (const f of new Set([...Object.keys(item ?? {}), ...Object.keys(b[i] ?? {})])) {
          if (!same(item?.[f], b[i]?.[f])) out.push({ kind: "set", path: ["lists", list, i, f], old: item?.[f] ?? null, new: b[i]?.[f] ?? null });
        }
      });
    } else if (!same(a, b)) {
      out.push({ kind: "set", path: ["lists", list], old: a, new: b }); // several at once (e.g. an import)
    }
  }
  return out;
}

/** Add new entries to a history (oldest first), merging quick repeat edits of the same value. */
export function record(history, entries, now = Date.now()) {
  const h = [...(history ?? [])];
  for (const e of entries) {
    const last = h[h.length - 1];
    if (e.kind === "set" && last?.kind === "set" && same(last.path, e.path) && now - last.t < MERGE_MS) {
      last.new = e.new;
      last.t = now;
      if (same(last.old, last.new)) h.pop(); // typed it back: no net change
      continue;
    }
    h.push({ ...e, t: now });
  }
  return h.slice(-LIMIT);
}

/** Index of the newest undoable entry, or -1. */
export const undoable = (history) => (history ?? []).findLastIndex((e) => e.kind !== "note");
export const canUndo = (history) => undoable(history) >= 0;

/** Undo the newest undoable entry on a character. Returns the remaining history and the entry undone. */
/**
 * Entries recorded before the character file gave game fields their own object (format 1) have a
 * path like ["name"]; read them as ["fields", "name"] so their words and Undo still work.
 */
export function upgradeEntry(e) {
  if (e?.path?.length === 1 && !APP_KEYS.has(e.path[0])) return { ...e, path: ["fields", e.path[0]] };
  return e;
}

export function undo(character, history) {
  const h = [...(history ?? [])].map(upgradeEntry);
  const at = undoable(h);
  if (at < 0) return { history: h, entry: null };
  const [e] = h.splice(at, 1);
  if (e.kind === "set") setPath(character, e.path, e.old);
  else if (e.kind === "add") getPath(character, e.path)?.splice(e.index, 1);
  else if (e.kind === "del") getPath(character, e.path)?.splice(e.index, 0, structuredClone(e.item));
  return { history: h, entry: e };
}

/** Put an undone entry back: reapply it and return it to the history in time order. */
export function redo(character, history, e) {
  if (e.kind === "set") setPath(character, e.path, e.new);
  else if (e.kind === "add") getPath(character, e.path)?.splice(e.index, 0, structuredClone(e.item));
  else if (e.kind === "del") getPath(character, e.path)?.splice(e.index, 1);
  const h = [...(history ?? [])];
  h.splice(h.findLastIndex((x) => x.t <= e.t) + 1, 0, e);
  return h;
}

function getPath(obj, path) {
  return path.reduce((o, k) => (o == null ? undefined : o[k]), obj);
}
function setPath(obj, path, value) {
  const parent = getPath(obj, path.slice(0, -1));
  if (!parent) return;
  const k = path[path.length - 1];
  if (value === null && !Array.isArray(parent) && (path[0] === "skills" || path[0] === "conditions")) delete parent[k];
  else parent[k] = structuredClone(value);
}

// ---------- descriptions ----------

const clip = (s) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);
function show(v) {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "yes" : "no";
  return clip(String(v));
}
function itemName(spec, list, item) {
  const fields = spec.lists?.[list]?.fields ?? [];
  const f = fields.find((x) => x.role === "title") ?? fields.find((x) => x.type === "text");
  return (f && item?.[f.id]) || spec.lists?.[list]?.itemLabel?.toLowerCase() || "item";
}

/** A one-line description of a history entry, e.g. "Shooting: d6 → d8". */
export function describe(spec, e, character) {
  e = upgradeEntry(e);
  const [g, k, i, f] = e.path;
  if (g === "fields") return `${spec.fields?.[k]?.label ?? k}: ${show(e.old)} → ${show(e.new)}`;
  if (g === "portrait") return `Portrait ${e.text}`;
  if (g === "journal") return describeJournal(e.old ?? [], e.new ?? []);
  if (g === "color") return e.new ? "Highlight color changed" : "Highlight color reset to the theme's";
  if (g === "theme") {
    const name = (id) => (id && Object.hasOwn(THEMES, id) ? THEMES[id].label : "game default");
    return `Theme: ${name(e.old)} → ${name(e.new)}`;
  }
  if (g === "mode") return `Light or dark: ${e.old || "match device"} → ${e.new || "match device"}`;
  if (g === "characteristics") {
    const c = spec.characteristics?.find((x) => x.id === k);
    const fmt = (v) => spec.characteristicValues?.find((o) => o.value === v)?.label ?? show(v);
    return `${c?.label ?? k}: ${fmt(e.old)} → ${fmt(e.new)}`;
  }
  if (g === "skills") {
    const s = spec.skills?.find((x) => x.id === k);
    const fmt = (r) => (!r ? (spec.skillRankLabels ? "untrained" : "0") : spec.skillRankLabels?.[r - 1] ?? String(r));
    return `${s?.label ?? k}: ${fmt(e.old)} → ${fmt(e.new)}`;
  }
  if (g === "trackers") return `${spec.trackers?.find((x) => x.id === k)?.label ?? k}: ${show(e.old ?? 0)} → ${show(e.new ?? 0)}`;
  if (g === "conditions") return `${spec.conditions?.find((x) => x.id === k)?.label ?? k} ${e.new ? "on" : "off"}`;
  if (g === "careerSkills") {
    const added = (e.new ?? []).filter((x) => !(e.old ?? []).includes(x));
    const removed = (e.old ?? []).filter((x) => !(e.new ?? []).includes(x));
    const name = (id) => spec.skills?.find((x) => x.id === id)?.label ?? id;
    return [...added.map((id) => `${name(id)} is now a career skill`), ...removed.map((id) => `${name(id)} is no longer a career skill`)].join("; ") || "Career skills changed";
  }
  if (g === "lists") {
    const def = spec.lists?.[k];
    const listLabel = def?.label ?? k;
    if (e.kind === "add") return `${listLabel}: added a ${(def?.itemLabel ?? "item").toLowerCase()}`;
    if (e.kind === "del") return `${listLabel}: removed ${clip(String(itemName(spec, k, e.item)))}`;
    if (i === undefined) return `${listLabel} changed`;
    const field = def?.fields?.find((x) => x.id === f);
    const item = character?.lists?.[k]?.[i];
    return `${listLabel} › ${clip(String(itemName(spec, k, item)))}: ${field?.label ?? f} ${show(e.old)} → ${show(e.new)}`;
  }
  const field = spec.fields?.[g];
  return `${field?.label ?? g}: ${show(e.old)} → ${show(e.new)}`;
}
