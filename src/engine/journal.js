// Game notes: a character's running log of short notes made at the table ("Owes Marcus 20
// credits"). Stored on the character as `journal: [{ id, t, text, pinned }]` (t = ms since the
// epoch), so they travel with Export and Import and show in the change history. Pinned notes
// stay at the top; the rest are grouped by day, newest first. No DOM; tested in Node.

const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/** A character's notes (an empty list if it has none). */
export const notesOf = (character) => (Array.isArray(character?.journal) ? character.journal : []);

/** Add a note. Blank text adds nothing. Returns the new note, or null. */
export function addNote(character, text, now = Date.now(), id = newId()) {
  const t = String(text ?? "").trim();
  if (!t) return null;
  const note = { id, t: now, text: t, pinned: false };
  character.journal = [...notesOf(character), note];
  return note;
}

/** Change a note's text. Editing it down to nothing deletes it. */
export function editNote(character, id, text) {
  const t = String(text ?? "").trim();
  if (!t) return deleteNote(character, id);
  character.journal = notesOf(character).map((n) => (n.id === id ? { ...n, text: t } : n));
}

export function deleteNote(character, id) {
  character.journal = notesOf(character).filter((n) => n.id !== id);
}

export function togglePin(character, id) {
  character.journal = notesOf(character).map((n) => (n.id === id ? { ...n, pinned: !n.pinned } : n));
}

const dayKey = (t) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/** "Today", "Yesterday", or a date like "Sat, Dec 12" (with the year if it isn't this year). */
export function dayLabel(t, now = Date.now()) {
  if (dayKey(t) === dayKey(now)) return "Today";
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (dayKey(t) === dayKey(y.getTime())) return "Yesterday";
  const d = new Date(t);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

/**
 * Notes as shown: { pinned: [note], days: [{ key, label, notes: [note] }] }, everything newest
 * first. Pinned notes appear only under pinned.
 */
export function arrange(notes, now = Date.now()) {
  const newest = [...notes].sort((a, b) => b.t - a.t);
  const days = [];
  for (const n of newest.filter((x) => !x.pinned)) {
    const key = dayKey(n.t);
    if (days.at(-1)?.key !== key) days.push({ key, label: dayLabel(n.t, now), notes: [] });
    days.at(-1).notes.push(n);
  }
  return { pinned: newest.filter((x) => x.pinned), days };
}

const clip = (s) => (s.length > 40 ? `${s.slice(0, 39)}…` : s);
const quote = (n) => `“${clip(n.text.replace(/\s+/g, " "))}”`;

/** A change-history description of the notes going from `before` to `after`. */
export function describeJournal(before = [], after = []) {
  const was = new Map(before.map((n) => [n.id, n]));
  const now = new Map(after.map((n) => [n.id, n]));
  const parts = [];
  for (const n of after) {
    const o = was.get(n.id);
    if (!o) parts.push(`Game note added: ${quote(n)}`);
    else {
      if (o.text !== n.text) parts.push(`Game note edited: ${quote(n)}`);
      if (!!o.pinned !== !!n.pinned) parts.push(`Game note ${n.pinned ? "pinned" : "unpinned"}: ${quote(n)}`);
    }
  }
  for (const o of before) if (!now.has(o.id)) parts.push(`Game note deleted: ${quote(o)}`);
  return parts.join("; ") || "Game notes changed";
}
