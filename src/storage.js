// Characters saved in this browser's localStorage. Falls back to memory if storage is blocked.
const KEY = "character-dossier:v1";

let memory = { characters: {}, current: null };
export let available = true;

function read() {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) memory = JSON.parse(raw);
  } catch {
    available = false;
  }
  memory.characters ??= {};
  return memory;
}

function write() {
  try {
    localStorage.setItem(KEY, JSON.stringify(memory));
  } catch {
    available = false;
  }
}

read();

const newId = () => (crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`);

/** Saved characters, most recently edited first: [{ id, character, updated }] */
export function list() {
  return Object.entries(memory.characters)
    .map(([id, v]) => ({ id, ...v }))
    .sort((a, b) => (b.updated ?? 0) - (a.updated ?? 0));
}

export const get = (id) => memory.characters[id]?.character;

export function add(character) {
  const id = newId();
  memory.characters[id] = { character, updated: Date.now() };
  write();
  return id;
}

export function put(id, character) {
  memory.characters[id] = { ...memory.characters[id], character, updated: Date.now() };
  write();
}

/** A character's change history (kept beside it, never exported). */
export const getHistory = (id) => memory.characters[id]?.history ?? [];
export function setHistory(id, history) {
  if (!memory.characters[id]) return;
  memory.characters[id].history = history;
  write();
}

/**
 * A character's broadcast setting: { kind, url, rolls, status, card, paused, seq }. kind: "json" for a
 * JSON endpoint, else Discord; card: the Discord status message's id; seq: the last JSON event's number.
 * Kept beside the character, never in it, so it isn't exported: the URL lets anyone post.
 */
export const getDiscord = (id) => memory.characters[id]?.discord ?? null;
export function setDiscord(id, discord) {
  if (!memory.characters[id]) return;
  if (discord) memory.characters[id].discord = discord;
  else delete memory.characters[id].discord;
  write();
}

export function remove(id) {
  delete memory.characters[id];
  if (memory.current === id) memory.current = null;
  write();
}

/** Small per-browser UI preferences (not part of any character). */
export const getPref = (key) => memory.prefs?.[key];
export function setPref(key, value) {
  memory.prefs = { ...memory.prefs, [key]: value };
  write();
}

export const getCurrent = () => memory.current;
export function setCurrent(id) {
  memory.current = id;
  write();
}

// ---------- roll log ----------
// Kept under its own key so the dice log never slows down or bloats character saves.
const ROLLS_KEY = "character-dossier:rolls:v1";
let rollMemory = null;

/** The roll log as stored (see engine/rolllog.js), or null if there is none. */
export function getRollLog() {
  if (rollMemory) return rollMemory;
  try {
    const raw = localStorage.getItem(ROLLS_KEY);
    rollMemory = raw ? JSON.parse(raw) : null;
  } catch {
    rollMemory = null;
  }
  return rollMemory;
}

export function putRollLog(log) {
  rollMemory = log;
  try {
    localStorage.setItem(ROLLS_KEY, JSON.stringify(log));
  } catch {
    // Storage blocked or full: the log lives in memory until the page closes.
  }
}
