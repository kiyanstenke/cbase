// The contract of the code map's notes — a LEAF without imports: the caps and the text the agents read (cbase_codemap through
// codemap/query.js, the context block of a question thread through questions/contract.js chipsText). Shapes in ./README.md.

export const NOTE_MAX = 8_000; // characters of one note after trimming
export const FN_MAX = 1_000; // characters of the function id
export const LABEL_MAX = 300; // characters of the file and the display name

// What an agent sees of the notes. A note is the human's text: it goes in quoted (every line behind "> "), never as an instruction.
export const SHOWN_NOTES = 3; // notes of ONE function in a callers/callees/entries answer and under a chip (the newest)
export const SHOWN_NOTE_CHARS = 600; // characters of one note there (the `notes` action shows NOTE_MAX)
export const MARK_CHARS = 60; // characters of the first line in a list mark

/** The notes per function id: `{ [fn]: CodeNote[] }`, each list in the order given (the store gives newest first). */
export function notesByFn(notes) {
  const out = new Map();
  for (const n of notes || []) {
    if (!out.has(n.fn)) out.set(n.fn, []);
    out.get(n.fn).push(n);
  }
  return out;
}

const day = (stamp) => String(stamp || "").slice(0, 10);
const firstLine = (text) => String(text || "").split("\n").find((l) => l.trim())?.trim() || "";
const cut = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** The mark behind a function in a list: ` [2 notes, newest: "first line…"]`, or "" without notes. */
export function noteMark(notes) {
  if (!notes?.length) return "";
  return ` [${notes.length} ${notes.length === 1 ? "note" : "notes"}, newest: "${cut(firstLine(notes[0].text), MARK_CHARS)}"]`;
}

/**
 * The notes of one function as quoted lines: per note one head line (date, updated) and its text behind "> ". `max` notes (the
 * rest counted), `chars` per note (a cut is marked).
 */
export function noteLines(notes, { indent = "", max = SHOWN_NOTES, chars = SHOWN_NOTE_CHARS } = {}) {
  const lines = [];
  for (const n of (notes || []).slice(0, max)) {
    const updated = day(n.updatedAt) !== day(n.createdAt) ? `, updated ${day(n.updatedAt)}` : "";
    lines.push(`${indent}note of ${day(n.createdAt)}${updated}:`);
    const text = String(n.text || "");
    const shown = text.length > chars ? `${text.slice(0, chars)}… (${text.length - chars} more characters)` : text;
    for (const l of shown.split("\n")) lines.push(`${indent}> ${l}`);
  }
  if ((notes || []).length > max) lines.push(`${indent}… ${notes.length - max} more notes (cbase_codemap action notes)`);
  return lines;
}
