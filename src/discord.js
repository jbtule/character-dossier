// Posting to a Discord channel through a webhook: a character's dice rolls, and a status card
// (the compact bar's stats, trackers and conditions) kept up to date by editing one message.
// Message building is pure (tested in Node); `Webhook` takes its fetch and timer, so it is too.
// It only sends: nothing comes back from Discord.
import { computeSheet, trackerMax } from "./engine/sheet.js";
import { characterName } from "./engine/character.js";
import { resultParts, poolText } from "./roller.js";

const HOSTS = new Set(["discord.com", "discordapp.com", "canary.discord.com", "ptb.discord.com"]);
const PATH = /^\/api(?:\/v\d+)?\/webhooks\/(\d{5,25})\/([\w-]{20,200})\/?$/;

/**
 * A pasted webhook URL, checked and tidied ("https://discord.com/api/webhooks/<id>/<token>", with
 * `?thread_id=` kept to post in a thread), or null when it isn't one. Only Discord's own hosts are
 * accepted, so the app never sends a character anywhere else.
 */
export function webhookUrl(text) {
  let u;
  try { u = new URL(String(text ?? "").trim()); } catch { return null; }
  const m = u.protocol === "https:" && HOSTS.has(u.hostname) && !u.port ? u.pathname.match(PATH) : null;
  if (!m) return null;
  const thread = u.searchParams.get("thread_id");
  return `https://discord.com/api/webhooks/${m[1]}/${m[2]}${thread && /^\d{5,25}$/.test(thread) ? `?thread_id=${thread}` : ""}`;
}

/**
 * Text with Discord's markdown characters escaped, so a name like "*Pins*" shows as typed: emphasis,
 * code, spoilers, quotes and headings, links, and `<…>` and `:emoji:` codes. Mentions can't ping
 * anyone (every message turns them off), so "@" stays as it is.
 */
export const md = (s) => String(s ?? "").replace(/[\\*_~`|>#[\]<:]/g, "\\$&");

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/**
 * The name a message is posted under: the character's. Discord refuses names containing "discord"
 * or "clyde", and "everyone" or "here" alone, so those post as the app.
 */
export function posterName(character) {
  const name = characterName(character).trim().replace(/\s+/g, " ");
  if (!name || /discord|clyde/i.test(name) || /^@?(everyone|here)$/i.test(name)) return "Character Dossier";
  return clip(name, 80);
}

const HEX = /^#[0-9a-f]{6}$/i;
const colorOf = (character) => (HEX.test(character.color ?? "") ? parseInt(character.color.slice(1), 16) : undefined);

// Every message turns mentions off: a character named "@everyone" must not ping the server.
const base = (character) => ({ username: posterName(character), allowed_mentions: { parse: [] } });

/**
 * The status card: what the compact bar shows. The spec's `summary` stats, every tracker the bar
 * shows (current/max), the conditions that are on, and the notes of trackers above 0 and of those
 * conditions. Returns the webhook payload; `time` (ms) stamps it.
 */
export function statusMessage(spec, character, time = Date.now()) {
  const sheet = computeSheet(spec, character);
  const value = (r) => (r?.status === "ok" ? String(r.value) : "—");
  const stats = (spec.summary ?? []).map((id) => {
    const d = sheet.derived[id];
    const v = d ? value(d) : character.fields?.[id] ?? "—";
    return `${md(spec.derived?.[id]?.label ?? spec.fields?.[id]?.label ?? id)} **${md(v === "" ? "—" : v)}**`;
  });
  const trackers = (spec.trackers ?? []).filter((t) => t.compact !== false);
  const counts = trackers.map((t) => {
    const max = trackerMax(spec, character, sheet, t);
    const cur = character.trackers?.[t.id] ?? 0;
    return `${md(t.label)} **${cur}**${max.status === "ok" ? `/${max.value}` : ""}`;
  });
  const on = (spec.conditions ?? []).filter((c) => character.conditions?.[c.id]);
  const notes = [
    ...trackers.filter((t) => t.note && +(character.trackers?.[t.id] ?? 0) > 0)
      .map((t) => `${md(t.label)}: ${md(t.note.replaceAll("{n}", character.trackers[t.id]))}`),
    ...on.filter((c) => c.note).map((c) => `${md(c.label)}: ${md(c.note)}`),
  ];
  const lines = [
    stats.join(" · "),
    counts.join(" · "),
    on.length ? on.map((c) => `**${md(c.label)}**`).join(" · ") : "",
    ...notes.map((n) => `*${n}*`),
  ].filter(Boolean);
  const embed = {
    title: clip(characterName(character).trim() || "Unnamed", 256),
    description: clip(lines.join("\n") || "Nothing to show yet.", 4096),
    timestamp: new Date(time).toISOString(),
  };
  const color = colorOf(character);
  if (color != null) embed.color = color;
  return { ...base(character), embeds: [embed] };
}

/** What makes two status cards the same, ignoring when they were made: an unchanged card isn't resent. */
export const statusKey = (payload) => JSON.stringify({ ...payload, embeds: payload.embeds.map(({ timestamp, ...e }) => e) });

/**
 * A roll as a message: the roll's label (or its dice) as the title, the total as the roller words
 * it ("Result **11**", or "Total **19** (14 + 5)"), each die (an aced die with its throws, the Wild
 * Die's dropped die struck through), the symbol tally, the spec's warnings, and for a reroll the
 * result it replaced.
 */
export function rollMessage(spec, character, result) {
  const p = resultParts(spec, result);
  const lines = [];
  if (p.total) lines.push(`${p.total.label} **${md(p.total.value)}**${p.total.parts ? ` (${md(p.total.parts)})` : ""}`);
  lines.push(p.dice.map((d) => {
    const text = `${md(d.die)} ${md(d.face)}${d.ace ? ` (${md(d.ace)})` : ""}`;
    return d.dropped ? `~~${text}~~` : d.kept ? `**${text}**` : text;
  }).join(" · "));
  if (p.symbols) lines.push(md(p.symbols));
  for (const w of p.warnings) lines.push(`${w.icon ? `${w.icon} ` : ""}${md(w.text)}`);
  if (result.previous != null) lines.push(`*Rerolled. Before the reroll: ${md(result.previous)}.*`);
  const embed = {
    title: clip(result.label || poolText(spec, result.dice.map((d) => d.die)), 256),
    description: clip(lines.join("\n"), 4096),
  };
  const color = colorOf(character);
  if (color != null) embed.color = color;
  return { ...base(character), embeds: [embed] };
}

/** A failed request: Discord's HTTP status and error code (10015: unknown webhook), or 0 offline. */
export class DiscordError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
  /** The webhook was deleted, or the URL is wrong: nothing will post until it's changed. */
  get gone() { return this.status === 401 || this.status === 403 || this.code === 10015 || (this.status === 404 && this.code == null); }
}

/**
 * One webhook. Requests go one at a time, in order, so a quick edit can't overtake the post that
 * made its message. A rate-limited request (429) waits as long as Discord says, up to three times.
 */
export class Webhook {
  constructor(url, { fetch: f = (...a) => globalThis.fetch(...a), wait = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
    const u = new URL(url);
    this.base = `${u.origin}${u.pathname}`;
    this.thread = u.searchParams.get("thread_id");
    this.fetch = f;
    this.wait = wait;
    this.queue = Promise.resolve();
  }

  url(path = "", query = {}) {
    const q = new URLSearchParams(query);
    if (this.thread) q.set("thread_id", this.thread);
    const s = q.toString();
    return `${this.base}${path}${s ? `?${s}` : ""}`;
  }

  request(method, url, body) {
    const run = async () => {
      for (let attempt = 0; ; attempt++) {
        let res;
        try {
          res = await this.fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
        } catch {
          throw new DiscordError(0, null, "Couldn't reach Discord.");
        }
        const data = res.status === 204 ? null : await res.json().catch(() => null);
        if (res.status === 429 && attempt < 3) {
          const s = Number(data?.retry_after ?? res.headers?.get?.("Retry-After"));
          await this.wait(Math.min(Number.isFinite(s) && s > 0 ? s * 1000 : 1000, 30_000) + 50);
          continue;
        }
        if (!res.ok) throw new DiscordError(res.status, data?.code ?? null, data?.message ?? `Discord answered ${res.status}.`);
        return data;
      }
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  /** Post a message; resolves to its id. */
  async post(payload) {
    return (await this.request("POST", this.url("", { wait: "true" }), payload))?.id ?? null;
  }

  /** Edit a message this webhook posted; false when it's gone (deleted in Discord). */
  async edit(id, payload) {
    try {
      await this.request("PATCH", this.url(`/messages/${id}`), payload);
      return true;
    } catch (e) {
      if (e.code === 10008) return false; // unknown message
      throw e;
    }
  }

  /** Delete a message this webhook posted (already gone is fine). */
  async remove(id) {
    try {
      await this.request("DELETE", this.url(`/messages/${id}`));
    } catch (e) {
      if (e.code !== 10008) throw e;
    }
  }
}

/** What to tell the player when a post fails. */
export function failureText(err) {
  if (err?.gone) return "Discord says that webhook doesn't exist. Check ⋯ → Broadcast…";
  if (err?.status === 0) return "Couldn't reach Discord. Are you offline?";
  return `Couldn't post to Discord${err?.message ? `: ${err.message}` : "."}`;
}
