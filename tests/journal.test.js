import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadSpecFile } from "../tools/spec-file.mjs";
import { notesOf, addNote, editNote, deleteNote, togglePin, arrange, dayLabel, describeJournal } from "../src/engine/journal.js";
import { snapshot, diff, record, describe, undo } from "../src/history.js";
import { notesHtml } from "../src/notes.js";

const eote = loadSpecFile(fileURLToPath(new URL("../systems/eote/system.toml", import.meta.url)));
// Local noon on a fixed day, and the days around it.
const day = (offset, hour = 12) => new Date(2026, 11, 12 + offset, hour).getTime();

test("add, edit, pin and delete notes; blank text adds nothing, editing to blank deletes", () => {
  const ch = {};
  assert.deepEqual(notesOf(ch), []);
  assert.equal(addNote(ch, "   ", day(0)), null);
  assert.equal(ch.journal, undefined);
  const a = addNote(ch, "  Owes Marcus 20 credits ", day(0), "a");
  assert.deepEqual(a, { id: "a", t: day(0), text: "Owes Marcus 20 credits", pinned: false });
  addNote(ch, "Fence: cantina back room", day(0, 13), "b");
  editNote(ch, "a", "Owes Marcus 25 credits");
  togglePin(ch, "b");
  assert.deepEqual(notesOf(ch).map((n) => [n.id, n.text, n.pinned]), [["a", "Owes Marcus 25 credits", false], ["b", "Fence: cantina back room", true]]);
  togglePin(ch, "b");
  assert.equal(notesOf(ch)[1].pinned, false);
  editNote(ch, "a", "  ");
  assert.deepEqual(notesOf(ch).map((n) => n.id), ["b"]);
  deleteNote(ch, "b");
  assert.deepEqual(notesOf(ch), []);
});

test("arrange: pinned first, the rest by day, newest first", () => {
  const notes = [
    { id: "old", t: day(-3), text: "a", pinned: false },
    { id: "y1", t: day(-1, 10), text: "b", pinned: false },
    { id: "y2", t: day(-1, 20), text: "c", pinned: false },
    { id: "pin", t: day(-3, 9), text: "d", pinned: true },
    { id: "t1", t: day(0, 9), text: "e", pinned: false },
  ];
  const { pinned, days } = arrange(notes, day(0, 15));
  assert.deepEqual(pinned.map((n) => n.id), ["pin"]);
  assert.deepEqual(days.map((d) => d.label.slice(0, 9)), ["Today", "Yesterday", dayLabel(day(-3), day(0)).slice(0, 9)]);
  assert.deepEqual(days.map((d) => d.notes.map((n) => n.id)), [["t1"], ["y2", "y1"], ["old"]]);
  assert.match(dayLabel(day(-3), day(0)), /Dec/);
  assert.match(dayLabel(new Date(2025, 5, 1).getTime(), day(0)), /2025/);
});

test("the change history describes note changes and can undo them", () => {
  const ch = { name: "Kessa" };
  let before = snapshot(ch);
  let hist = [];
  const step = (t) => {
    const after = snapshot(ch);
    hist = record(hist, diff(before, after), t);
    before = after;
  };
  addNote(ch, "Owes Marcus 20 credits", day(0), "a");
  step(day(0));
  assert.equal(describe(eote, hist.at(-1), ch), "Game note added: “Owes Marcus 20 credits”");
  togglePin(ch, "a");
  step(day(0) + 60_000);
  assert.equal(describe(eote, hist.at(-1), ch), "Game note pinned: “Owes Marcus 20 credits”");
  deleteNote(ch, "a");
  step(day(0) + 120_000);
  assert.equal(describe(eote, hist.at(-1), ch), "Game note deleted: “Owes Marcus 20 credits”");
  undo(ch, hist);
  assert.deepEqual(notesOf(ch).map((n) => [n.id, n.pinned]), [["a", true]]);
  assert.equal(describeJournal([{ id: "x", text: "a" }], [{ id: "x", text: "b" }]), "Game note edited: “b”");
  assert.match(describeJournal([], [{ id: "x", text: "x".repeat(60) }]), /…”$/);
});

test("the notes panel escapes text and shows the edit box for the note being edited", () => {
  assert.match(notesHtml({}), /No notes yet/);
  const ch = {};
  addNote(ch, "<b>loot</b>\nsecond line", day(0), "a");
  addNote(ch, "keep this", day(0, 13), "p");
  togglePin(ch, "p");
  const html = notesHtml(ch, { now: day(0, 15) });
  assert.match(html, /&lt;b&gt;loot&lt;\/b&gt;\nsecond line/);
  assert.doesNotMatch(html, /<b>loot/);
  assert.ok(html.indexOf("<h3>Pinned</h3>") < html.indexOf("<h3>Today</h3>"));
  assert.match(html, /data-note-pin="p" aria-pressed="true"/);
  const editing = notesHtml(ch, { editing: "a", now: day(0, 15) });
  assert.match(editing, /<textarea class="note-edit" data-note-edit="a"/);
  assert.match(editing, /data-note-save="a"/);
});
