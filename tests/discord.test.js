import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadSpecFile } from "../tools/spec-file.mjs";
import { roll } from "../src/engine/dice.js";
import { blankCharacter } from "../src/engine/sheet.js";
import { webhookUrl, md, posterName, statusMessage, statusKey, rollMessage, Webhook, DiscordError, failureText } from "../src/discord.js";

const deadlands = loadSpecFile(fileURLToPath(new URL("../systems/deadlands/system.toml", import.meta.url)));
const eote = loadSpecFile(fileURLToPath(new URL("../systems/eote/system.toml", import.meta.url)));
const script = (...values) => { let i = 0; return () => values[i++]; };
const HOOK = "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz_ABC-123";

function otto() {
  const c = blankCharacter(deadlands);
  c.fields.name = "Otto \"Pins\" Kessel";
  c.fields.powerPoints = 20;
  c.trackers.wounds = 1;
  c.trackers.bennies = 2;
  c.trackers.power = 14;
  c.conditions = { shaken: true };
  c.color = "#8a2b1d";
  return c;
}

test("webhookUrl accepts Discord's webhook URLs only, tidied", () => {
  assert.equal(webhookUrl(`  ${HOOK}  `), HOOK);
  assert.equal(webhookUrl(HOOK.replace("discord.com", "discordapp.com")), HOOK);
  assert.equal(webhookUrl(HOOK.replace("discord.com", "ptb.discord.com")), HOOK);
  assert.equal(webhookUrl(HOOK.replace("/api/", "/api/v10/")), HOOK);
  assert.equal(webhookUrl(`${HOOK}/`), HOOK);
  assert.equal(webhookUrl(`${HOOK}?thread_id=987654321098765432&wait=true#x`), `${HOOK}?thread_id=987654321098765432`);
  assert.equal(webhookUrl(`${HOOK}?thread_id=nope`), HOOK);
  for (const bad of ["", "nope", HOOK.replace("https", "http"), HOOK.replace("discord.com", "evil.com"),
    HOOK.replace("discord.com", "discord.com.evil.com"), HOOK.replace("discord.com", "discord.com:8443"),
    "https://discord.com/api/webhooks/123/short", `${HOOK}/messages/1`, "https://discord.com/channels/1/2"]) {
    assert.equal(webhookUrl(bad), null, bad);
  }
});

test("markdown in names and notes is escaped, and mentions are off", () => {
  assert.equal(md("*Pins* @everyone -2 [x](y)"), "\\*Pins\\* @everyone -2 \\[x\\](y)");
  const msg = statusMessage(deadlands, { ...otto(), fields: { ...otto().fields, name: "@everyone" } });
  assert.deepEqual(msg.allowed_mentions, { parse: [] });
  assert.equal(msg.username, "Character Dossier");
});

test("the poster's name is the character's, unless Discord would refuse it", () => {
  assert.equal(posterName(otto()), "Otto \"Pins\" Kessel");
  assert.equal(posterName({ fields: { name: "  " } }), "Character Dossier");
  assert.equal(posterName({ fields: { name: "My Discord guy" } }), "Character Dossier");
  assert.equal(posterName({ fields: { name: "x".repeat(100) } }).length, 80);
});

test("the status card shows the summary stats, trackers, conditions and their notes", () => {
  const msg = statusMessage(deadlands, otto(), Date.UTC(2026, 11, 14));
  const [e] = msg.embeds;
  assert.equal(e.title, "Otto \"Pins\" Kessel");
  assert.equal(e.color, 0x8a2b1d);
  assert.equal(e.timestamp, "2026-12-14T00:00:00.000Z");
  const lines = e.description.split("\n");
  assert.match(lines[0], /^Parry \*\*\d+\*\* · Toughness \*\*\d+\*\*$/);
  assert.equal(lines[1], "Wounds **1**/3 · Fatigue **0**/2 · Bennies **2**/3 · Power Points **14**/20");
  assert.equal(lines[2], "**Shaken**");
  assert.match(e.description, /\*Wounds: -1 to Pace/);
  assert.match(e.description, /\*Shaken: Free actions only/);
  assert.doesNotMatch(e.description, /Fatigue:/); // at 0, no note
});

test("statusKey ignores the time, so an unchanged card isn't resent", () => {
  const a = statusMessage(deadlands, otto(), 1000);
  const b = statusMessage(deadlands, otto(), 2000);
  assert.equal(statusKey(a), statusKey(b));
  const c = otto();
  c.trackers.wounds = 2;
  assert.notEqual(statusKey(a), statusKey(statusMessage(deadlands, c, 1000)));
});

test("a Wild Die roll posts the result, the aced die and the dropped one", () => {
  // d8 rolls 8 then 3 (an Ace: 11); the Wild d6 rolls 4.
  const r = roll(deadlands, ["d8", "wild"], script(7, 2, 3));
  r.label = "Shooting";
  r.modifier = 1;
  r.total += 1;
  const [e] = rollMessage(deadlands, otto(), r).embeds;
  assert.equal(e.title, "Shooting");
  const lines = e.description.split("\n");
  assert.equal(lines[0], "Result **12** (11 + 1)");
  assert.match(lines[1], /^\*\*d8 11 \(Ace 8 \+ 3\)\*\* · ~~.* 4~~$/);
});

test("snake eyes posts the critical failure warning; a reroll says what it replaced", () => {
  const r = roll(deadlands, ["d8", "wild"], script(0, 0));
  r.previous = 5;
  const [e] = rollMessage(deadlands, otto(), r).embeds;
  assert.match(e.description, /Critical failure/i);
  assert.match(e.description, /Before the reroll: 5/);
  assert.match(e.title, /d8/); // no label: the dice name it
});

test("symbol dice post their tally", () => {
  const ability = Object.keys(eote.dice).find((id) => /ability/i.test(id));
  const r = roll(eote, [ability, ability], script(1, 1));
  const [e] = rollMessage(eote, blankCharacter(eote), r).embeds;
  assert.doesNotMatch(e.description, /Total|Result/);
  assert.ok(e.description.split("\n").length >= 2);
});

function fakeFetch(responses) {
  const calls = [];
  const f = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body && JSON.parse(init.body) });
    const [status, body, headers = {}] = responses.shift();
    return { status, ok: status >= 200 && status < 300, json: async () => body, headers: { get: (h) => headers[h] ?? null } };
  };
  return { f, calls };
}

test("Webhook posts with wait=true, edits and deletes by message id, in the thread if given", async () => {
  const { f, calls } = fakeFetch([[200, { id: "42" }], [200, { id: "42" }], [204, null]]);
  const hook = new Webhook(`${HOOK}?thread_id=777777`, { fetch: f });
  assert.equal(await hook.post({ content: "hi" }), "42");
  assert.equal(await hook.edit("42", { content: "yo" }), true);
  await hook.remove("42");
  assert.deepEqual(calls.map((c) => [c.method, c.url]), [
    ["POST", `${HOOK}?wait=true&thread_id=777777`],
    ["PATCH", `${HOOK}/messages/42?thread_id=777777`],
    ["DELETE", `${HOOK}/messages/42?thread_id=777777`],
  ]);
  assert.deepEqual(calls[0].body, { content: "hi" });
});

test("Webhook waits out a rate limit, and reports a deleted message or webhook", async () => {
  const waits = [];
  const { f, calls } = fakeFetch([
    [429, { retry_after: 0.5 }], [200, { id: "1" }],
    [404, { code: 10008, message: "Unknown Message" }],
    [404, { code: 10015, message: "Unknown Webhook" }],
  ]);
  const hook = new Webhook(HOOK, { fetch: f, wait: async (ms) => { waits.push(ms); } });
  assert.equal(await hook.post({}), "1");
  assert.deepEqual(waits, [550]);
  assert.equal(await hook.edit("9", {}), false);
  const err = await hook.post({}).catch((e) => e);
  assert.ok(err instanceof DiscordError && err.gone);
  assert.match(failureText(err), /doesn't exist/);
  assert.equal(calls.length, 4);
});

test("Webhook requests run in order, and one failing doesn't stop the next", async () => {
  const order = [];
  let release;
  const gate = new Promise((r) => { release = r; });
  const f = async (url, init) => {
    order.push(`start ${init.method}`);
    if (init.method === "POST") { await gate; throw new TypeError("offline"); }
    return { status: 200, ok: true, json: async () => ({ id: "2" }), headers: { get: () => null } };
  };
  const hook = new Webhook(HOOK, { fetch: f });
  const a = hook.post({}).catch((e) => e);
  const b = hook.edit("2", {});
  await Promise.resolve();
  assert.deepEqual(order, ["start POST"]);
  release();
  const err = await a;
  assert.equal(err.status, 0);
  assert.match(failureText(err), /offline/);
  assert.equal(await b, true);
  assert.deepEqual(order, ["start POST", "start PATCH"]);
});
