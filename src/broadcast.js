// Broadcasting as JSON: a character's dice rolls and status, POSTed to an endpoint the player runs
// (a VTT bridge, a stream overlay, a bot). Discord is the other kind of broadcast (discord.js).
// Event building is pure (tested in Node); `JsonEndpoint` takes its fetch, so it is too.
//
// Every event is one JSON object, versioned and identifiable:
//   { schema: "character-dossier.broadcast", version: 1, event: "roll" | "status",
//     id: "<unique per event>", seq: <1, 2, 3… per character on this device>, time: "<ISO 8601>",
//     app: { name: "Character Dossier", version: "<build>" },
//     character: { id, name, system, systemName, systemVersion },
//     roll: {…} or status: {…} }
// A roll whose modifier changes afterwards is sent again with the same roll.id and a higher
// roll.revision: keep the latest revision of each roll, or ignore revisions above 1. Order events by
// seq: it goes up by one with every event a character sends from this device (time is the clock,
// which can be off or repeat); a gap means an event didn't arrive.
import { computeSheet, trackerMax } from "./engine/sheet.js";
import { characterName } from "./engine/character.js";
import { rollWarnings, isNumeric } from "./engine/dice.js";

export const SCHEMA = "character-dossier.broadcast";
export const VERSION = 1;

/**
 * A pasted endpoint URL, or null: https (any host), or http on this computer (localhost,
 * 127.0.0.1) for testing. A browser page can't send to plain http anywhere else.
 */
export function endpointUrl(text) {
  let u;
  try { u = new URL(String(text ?? "").trim()); } catch { return null; }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !(u.protocol === "http:" && local)) return null;
  if (u.username || u.password) return null;
  return u.href;
}

const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** The envelope every event shares. `ctx`: { characterId, appVersion, seq, time, id }. */
function envelope(event, spec, character, ctx = {}) {
  return {
    schema: SCHEMA,
    version: VERSION,
    event,
    id: ctx.id ?? newId(),
    seq: ctx.seq ?? null,
    time: new Date(ctx.time ?? Date.now()).toISOString(),
    app: { name: "Character Dossier", version: ctx.appVersion ?? null },
    character: {
      id: ctx.characterId ?? null,
      name: characterName(character).trim(),
      system: spec.id,
      systemName: spec.name,
      // The game's sheet version (its spec's `version`): ids can change between versions.
      systemVersion: Number(spec.version) || 1,
    },
  };
}

const label = (spec, die) => spec.dice?.[die]?.label ?? die;
const symbolLabels = (spec, symbols) =>
  Object.fromEntries(Object.entries(symbols ?? {}).filter(([, n]) => n).map(([id, n]) => [spec.symbols?.[id]?.label ?? id, n]));

/**
 * A finished roll. `result` is the roller's; `rollId` names the roll across revisions (the same id
 * each time its modifier changes), `revision` counts from 1. Each die: its id and label, the face
 * it shows ("6", or the symbols), its value (numbered dice, after aces), each extra throw of an
 * ace ("aces": face numbers), and whether keep-highest kept or dropped it.
 */
export function rollEvent(spec, character, result, { rollId, revision = 1, ...ctx } = {}) {
  const dice = result.dice.map((d, i) => {
    const die = { die: d.die, label: label(spec, d.die) };
    if (isNumeric(spec.dice?.[d.die])) {
      die.face = d.face + 1;
      die.value = d.value;
    } else die.symbols = symbolLabels(spec, d.symbols);
    if (d.aces?.length) die.aces = d.aces.map((f) => f + 1);
    if (result.kept != null) die.kept = result.kept === i;
    return die;
  });
  return {
    ...envelope("roll", spec, character, ctx),
    roll: {
      id: rollId ?? null,
      revision,
      label: result.label ?? null,
      dice,
      total: result.total ?? null,
      modifier: result.modifier ?? 0,
      kept: result.kept != null ? "highest" : null,
      symbols: symbolLabels(spec, result.symbols),
      notes: rollWarnings(spec, result),
      rerollOf: result.previous ?? null,
    },
  };
}

/**
 * The character's status, as the compact bar shows it: the spec's summary stats, the trackers
 * (value and max), and the conditions that are on.
 */
export function statusEvent(spec, character, ctx = {}) {
  const sheet = computeSheet(spec, character);
  const ok = (r) => (r?.status === "ok" ? r.value : null);
  const stats = (spec.summary ?? []).map((id) => ({
    id,
    label: spec.derived?.[id]?.label ?? spec.fields?.[id]?.label ?? id,
    value: sheet.derived[id] ? ok(sheet.derived[id]) : character.fields?.[id] ?? null,
  }));
  const trackers = (spec.trackers ?? []).map((t) => ({
    id: t.id,
    label: t.label,
    value: +(character.trackers?.[t.id] ?? 0),
    max: ok(trackerMax(spec, character, sheet, t)),
  }));
  const conditions = (spec.conditions ?? []).filter((c) => character.conditions?.[c.id]).map((c) => ({ id: c.id, label: c.label }));
  return { ...envelope("status", spec, character, ctx), status: { stats, trackers, conditions } };
}

/** What makes two status events the same, ignoring which event and when: an unchanged one isn't resent. */
export const statusKey = (event) => JSON.stringify({ character: event.character, status: event.status });

/** A failed send: the endpoint's HTTP status, or 0 when it couldn't be reached (offline, or no CORS). */
export class EndpointError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** One endpoint. Events go one at a time, in order, so a revised roll can't overtake its first. */
export class JsonEndpoint {
  constructor(url, { fetch: f = (...a) => globalThis.fetch(...a) } = {}) {
    this.target = url;
    this.fetch = f;
    this.queue = Promise.resolve();
  }

  send(event) {
    const run = async () => {
      let res;
      try {
        res = await this.fetch(this.target, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(event) });
      } catch {
        throw new EndpointError(0, "Couldn't reach the webhook.");
      }
      if (!res.ok) throw new EndpointError(res.status, `The webhook answered ${res.status}.`);
      return true;
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }
}

/** What to tell the player when a send fails. */
export function failureText(err) {
  if (err?.status === 0) return "Couldn't reach the webhook. Are you offline, or does it not allow cross-origin requests?";
  return `Couldn't broadcast${err?.message ? `: ${err.message}` : "."}`;
}
