// The contract of the code map's questions — a LEAF (its one import is the notes' leaf contract): the names, caps and shapes the
// routes, the run kind, the MCP side and the tests read. The web client binds its copy against this file (shapes in
// questions/README.md).

import { noteLines, notesByFn } from "../notes/contract.js";

/** The chat kind of a question thread (`chats.kind`). Not in runs/only-readable.js: the thread stays writable. */
export const QUESTION_KIND = "question";
/** The run kind and the named toolset of its runs (mcp/toolsets.js TOOLSETS.question). */
export const QUESTION_TOOLSET = "question";
/** The builtin tools of a question run — reading only (Claude `--tools`, loop engine `spec.builtinTools`). */
export const QUESTION_BUILTINS = Object.freeze(["Read", "Grep", "Glob"]);
/** The hint source of the context block in front of a question (runs/hints.js). */
export const CONTEXT_SOURCE = "code-map-context";

/** The default of a user's question settings (FK8): Haiku 5.5, effort low. */
export const PREFS_DEFAULT = Object.freeze({ provider: "claude", model: "claude-haiku-5-5", effort: "low" });
/** The setting key of the user's question settings (the backend runs per user). */
export const PREFS_SETTING = "questions.prefs";

export const QUESTION_MAX = 8_000; // characters of one question
export const TITLE_MAX = 80;
export const PREVIEW_MAX = 160;
export const CHIPS_MAX = 24; // chips per question
export const CHIP_NAMES_MAX = 40; // callers, callees, functions, ids per chip
const TEXT_MAX = 300; // a label, a file, a detail, a name

// ── The HTTP tool (FK11, MCP cbase_instance_http) ──
export const HTTP_METHODS = Object.freeze(["GET", "HEAD", "OPTIONS"]);
export const HTTP_TIMEOUT_MS = 10_000;
export const HTTP_BODY_MAX = 64 * 1024;
export const HTTP_HEADERS_MAX = 40;

const text = (v, max = TEXT_MAX) => (typeof v === "string" ? v.slice(0, max) : "");
const names = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string" && x).slice(0, CHIP_NAMES_MAX).map((x) => x.slice(0, TEXT_MAX)) : []);
const lineOf = (v) => (Number.isInteger(v) && v >= 0 ? v : 0);

/**
 * The context chips of a question, normalised to the contract's shapes (QuestionChip). A chip of an unknown kind or without its
 * key field is dropped; strings and lists are capped. → `{ chips }` or `{ error }` (not an array, too many).
 */
export function chipsFrom(raw) {
  if (raw === undefined || raw === null) return { chips: [] };
  if (!Array.isArray(raw)) return { error: "context must be an array of chips" };
  if (raw.length > CHIPS_MAX) return { error: `at most ${CHIPS_MAX} context chips per question` };
  const chips = [];
  for (const c of raw) {
    if (!c || typeof c !== "object") continue;
    if (c.kind === "function" && text(c.id)) {
      chips.push({ kind: "function", id: text(c.id), label: text(c.label) || text(c.id), file: text(c.file), line: lineOf(c.line),
        ...(text(c.detail) ? { detail: text(c.detail) } : {}), callers: names(c.callers), callees: names(c.callees) });
    } else if (c.kind === "file" && text(c.file)) {
      chips.push({ kind: "file", file: text(c.file), label: text(c.label) || text(c.file), functions: names(c.functions) });
    } else if (c.kind === "flow" && names(c.ids).length) {
      chips.push({ kind: "flow", label: text(c.label) || "flow", ...(text(c.entry) ? { entry: text(c.entry) } : {}), ids: names(c.ids) });
    }
  }
  return { chips };
}

/** The function ids a set of chips names (function chips, the functions of a file chip, the ids of a flow). */
export function chipFunctionIds(chips) {
  const out = new Set();
  for (const c of chips || []) {
    if (c.kind === "function") out.add(c.id);
    else if (c.kind === "file") for (const f of c.functions) out.add(f);
    else if (c.kind === "flow") for (const f of c.ids) out.add(f);
  }
  return [...out];
}

/**
 * The chips as the context block of the turn: one line per chip — the agent need not look up what the map already knows (FK7).
 * `notes` = the project's notes on functions (store/notes.js, newest first): under each chip the notes of its function(s), quoted
 * (spec NO3 — agents read the notes, only people write them).
 */
export function chipsText(chips, notes = []) {
  const byFn = notesByFn(notes);
  const under = (ids, named) => ids.flatMap((id) => {
    const list = byFn.get(id);
    if (!list?.length) return [];
    return [`  notes on ${named ? id : "it"} (${list.length}, newest first; written by the human):`, ...noteLines(list, { indent: "    " })];
  });
  const blocks = (chips || []).map((c) => {
    if (c.kind === "function") {
      return [[`function ${c.label} (id ${c.id}) at ${c.file}:${c.line}`, c.detail ? `signature: ${c.detail}` : "",
        c.callers.length ? `called by: ${c.callers.join(", ")}` : "", c.callees.length ? `calls: ${c.callees.join(", ")}` : ""].filter(Boolean).join(" · "), ...under([c.id], false)];
    }
    if (c.kind === "file") return [`file ${c.file}${c.functions.length ? ` with functions: ${c.functions.join(", ")}` : ""}`, ...under(c.functions, true)];
    return [`flow ${c.label}${c.entry ? ` from ${c.entry}` : ""}: ${c.ids.join(" → ")}`, ...under(c.ids, true)];
  });
  return blocks.length ? ["The human asks about this part of the code map:", ...blocks.flatMap(([l, ...rest]) => [`- ${l}`, ...rest])].join("\n") : "";
}
