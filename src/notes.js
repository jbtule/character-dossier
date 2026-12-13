// Game notes panel markup: pinned notes, then the rest by day, each with pin, edit and delete.
// Pure functions returning HTML (tested in Node); app.js wires the dialog.
import { esc } from "./render.js";
import { arrange, notesOf } from "./engine/journal.js";

const time = (t) => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const ICON = {
  pin: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6l-1 6 4 4v2H6v-2l4-4zM12 15v6"/></svg>',
  edit: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16zM14 6l4 4"/></svg>',
  del: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
};

function noteHtml(n, editing, now) {
  const when = new Date(n.t);
  const stamp = n.pinned && new Date(now).toDateString() !== when.toDateString()
    ? when.toLocaleDateString(undefined, { month: "short", day: "numeric" }) + ", " + time(n.t)
    : time(n.t);
  const body = editing
    ? `<textarea class="note-edit" data-note-edit="${esc(n.id)}" rows="2" aria-label="Edit note">${esc(n.text)}</textarea>
       <div class="note-edit-actions"><button type="button" class="btn" data-note-cancel>Cancel</button><button type="button" class="btn primary" data-note-save="${esc(n.id)}">Save</button></div>`
    : `<p class="note-text">${esc(n.text)}</p>`;
  return `<li class="note-item${n.pinned ? " pinned" : ""}" data-note="${esc(n.id)}">
    ${body}
    <div class="note-meta">
      <time datetime="${when.toISOString()}">${esc(stamp)}</time>
      <span class="note-actions">
        <button type="button" class="btn icon" data-note-pin="${esc(n.id)}" aria-pressed="${n.pinned ? "true" : "false"}" aria-label="${n.pinned ? "Unpin" : "Pin"} note" title="${n.pinned ? "Unpin" : "Pin to the top"}">${ICON.pin}</button>
        <button type="button" class="btn icon" data-note-editbtn="${esc(n.id)}" aria-label="Edit note" title="Edit">${ICON.edit}</button>
        <button type="button" class="btn icon" data-note-del="${esc(n.id)}" aria-label="Delete note" title="Delete">${ICON.del}</button>
      </span>
    </div>
  </li>`;
}

/** The list of a character's notes. `editing` is the id of a note being edited. */
export function notesHtml(character, { editing = null, now = Date.now() } = {}) {
  const notes = notesOf(character);
  if (!notes.length) return '<p class="note">No notes yet. Jot down what happens as you play: names, debts, clues, loot.</p>';
  const { pinned, days } = arrange(notes, now);
  const list = (ns) => `<ul class="notes-list">${ns.map((n) => noteHtml(n, n.id === editing, now)).join("")}</ul>`;
  return [
    pinned.length ? `<h3>Pinned</h3>${list(pinned)}` : "",
    ...days.map((d) => `<h3>${esc(d.label)}</h3>${list(d.notes)}`),
  ].join("");
}
