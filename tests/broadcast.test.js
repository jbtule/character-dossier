import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { loadSpecFile } from "../tools/spec-file.mjs";
import { normalizeCharacter } from "../src/engine/sheet.js";
import { roll } from "../src/engine/dice.js";
import { SCHEMA, VERSION, endpointUrl, rollEvent, statusEvent, statusKey, JsonEndpoint, EndpointError, failureText } from "../src/broadcast.js";

const spec = (id) => loadSpecFile(fileURLToPath(new URL(`../systems/${id}/system.toml`, import.meta.url)));
const dl = spec("deadlands");
const otto = normalizeCharacter(dl, JSON.parse(fs.readFileSync(new URL("./fixtures/deadlands-character.json", import.meta.url), "utf8")));
const script = (...v) => { let i = 0; return () => v[i++]; };
const ctx = { characterId: "c-1", appVersion: "v-test", seq: 7, time: 0, id: "e-1" };

test("endpoint URLs: https anywhere, http only on this computer, nothing else", () => {
  assert.equal(endpointUrl(" https://example.com/hook?x=1 "), "https://example.com/hook?x=1");
  assert.equal(endpointUrl("http://localhost:8787/in"), "http://localhost:8787/in");
  assert.equal(endpointUrl("http://127.0.0.1/in"), "http://127.0.0.1/in");
  assert.equal(endpointUrl("http://example.com/in"), null);
  assert.equal(endpointUrl("https://user:pw@example.com/"), null);
  assert.equal(endpointUrl("ftp://example.com/"), null);
  assert.equal(endpointUrl("not a url"), null);
});

test("every event carries the schema, version, a unique id, its sequence number, time and character", () => {
  const e = statusEvent(dl, otto, ctx);
  assert.equal(e.schema, SCHEMA);
  assert.equal(e.schema, "character-dossier.broadcast");
  assert.equal(e.version, VERSION);
  assert.equal(e.event, "status");
  assert.deepEqual([e.id, e.seq, e.time], ["e-1", 7, "1970-01-01T00:00:00.000Z"]);
  assert.deepEqual(e.app, { name: "Character Dossier", version: "v-test" });
  assert.deepEqual(e.character, { id: "c-1", name: otto.fields.name, system: "deadlands", systemName: dl.name, systemVersion: Number(dl.version) || 1 });
  // Without an id, each event makes its own.
  assert.notEqual(statusEvent(dl, otto).id, statusEvent(dl, otto).id);
});

test("a roll event: dice with faces, values and aces, the total, the modifier, notes, and its revision", () => {
  const r = roll(dl, ["d6", "wild"], script(5, 5, 1, 2)); // d6: 6, 6, 2 = 14; Wild Die 3
  r.modifier = 2; r.total += 2; r.label = "Shooting";
  const e = rollEvent(dl, otto, r, { ...ctx, rollId: "c-1:123", revision: 2 });
  assert.equal(e.event, "roll");
  assert.deepEqual(e.roll.dice, [
    { die: "d6", label: dl.dice.d6.label, face: 6, value: 14, aces: [6, 2], kept: true },
    { die: "wild", label: dl.dice.wild.label, face: 3, value: 3, kept: false },
  ]);
  assert.deepEqual([e.roll.id, e.roll.revision, e.roll.label, e.roll.total, e.roll.modifier, e.roll.kept], ["c-1:123", 2, "Shooting", 16, 2, "highest"]);
  assert.deepEqual(e.roll.notes, []);
  assert.equal(e.roll.rerollOf, null);
});

test("symbol dice send their symbols by name, and status sends trackers with their max", () => {
  const eote = spec("eote");
  const ch = normalizeCharacter(eote, JSON.parse(fs.readFileSync(new URL("./fixtures/sample-character.json", import.meta.url), "utf8")));
  const r = roll(eote, ["ability"], script(1)); // face 2: one success
  const e = rollEvent(eote, ch, r, ctx);
  assert.equal(e.roll.dice[0].face, undefined);
  assert.deepEqual(e.roll.dice[0].symbols, { Success: 1 });
  const s = statusEvent(dl, otto, ctx);
  const wounds = s.status.trackers.find((t) => t.id === "wounds");
  assert.deepEqual([wounds.value, wounds.max], [otto.trackers.wounds ?? 0, 3]);
  assert.ok(Array.isArray(s.status.conditions));
  // The same status, sent later as another event, has the same key; a change makes a new one.
  assert.equal(statusKey(statusEvent(dl, otto, ctx)), statusKey(statusEvent(dl, otto, { ...ctx, id: "e-2", seq: 8, time: 99 })));
  const hurt = { ...otto, trackers: { ...otto.trackers, wounds: 2 } };
  assert.notEqual(statusKey(statusEvent(dl, otto, ctx)), statusKey(statusEvent(dl, hurt, ctx)));
});

test("the endpoint POSTs JSON in order, and reports failures", async () => {
  const sent = [];
  let fail = false;
  const ep = new JsonEndpoint("https://example.com/in", {
    fetch: async (url, opts) => {
      sent.push([url, opts.method, opts.headers["Content-Type"], JSON.parse(opts.body).seq]);
      if (fail) return { ok: false, status: 500 };
      return { ok: true, status: 204 };
    },
  });
  await Promise.all([ep.send({ seq: 1 }), ep.send({ seq: 2 })]);
  assert.deepEqual(sent, [["https://example.com/in", "POST", "application/json", 1], ["https://example.com/in", "POST", "application/json", 2]]);
  fail = true;
  await assert.rejects(ep.send({ seq: 3 }), (e) => e instanceof EndpointError && e.status === 500);
  const off = new JsonEndpoint("https://example.com/in", { fetch: async () => { throw new TypeError("Failed to fetch"); } });
  await assert.rejects(off.send({}), (e) => e.status === 0);
  assert.match(failureText(new EndpointError(0, "x")), /cross-origin/);
});
