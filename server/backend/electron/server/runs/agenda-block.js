// The agenda in the run: who keeps it, and the fenced block that brings it into a turn without a resumed session. A leaf that reads
// only the data layer (store/agenda.js through the facade) — `runs/` stays domain-free.
//
// Two paths, one reason (prompt cache):
//   · The system prompt gets only a FIXED sentence (runs/system-prompt.js buildSystemPrompt, option `agenda`) — never the content:
//     every change to the system prompt costs the cache of the whole history, and the agenda changes in almost every turn.
//   · The CONTENT comes once as a fenced block before the input of the first turn WITHOUT a resumed session — new session, after
//     compaction, after session loss or provider change, in the resume retry. With a resumed session it is already in the
//     history, or the model reads the agenda through the tool (cbase_agenda). An empty agenda yields no block (the golden runs stay
//     byte-equal).
// Both only for the MAIN RUN of a Coding chat with the full toolset — only it has cbase_agenda_write (mcp/visibility.js), and
// sentence and block name the tool: the description follows the execution.
//
// The content is the model's own text — still fenced: a marker inside the content is defused (like runs/hints.js), the fence cannot
// be closed from within the content.
//
// The agenda is a tree: the points stand indented (two spaces per level) as `- s3 [in_work 2/5] text {Project: X}` — at a point with
// subpoints the COMPUTED status and done/all leaves (store/agenda.js agendaTree, the same computation as route and bar), the project
// only at top-level points and only while the project still exists. A leaf untouched for a day or more says so; the ones untouched longest
// stand once more in a part of their own with the request to check them (store/agenda-age.js).

import { agendaTree, agendaIsEmpty, readAgenda, chatKeepsAgenda, getWorkspace, agendaArchiveCount, OLD_LISTED, oldPoints, openLeaves, shortNotes, untouchedDays } from "../store.js";
import { OLD_ITEMS_RULE } from "../../mcp/agenda-title-rule.js";

const MARKER = "cbase-agenda";
// The notes in the block (characters): so much of those touched last stands whole, of every other one the beginning. A long agenda
// otherwise buries its headings — and what went stale among them — under notes nobody asked for.
const NOTES = Object.freeze({ whole: 4000, cut: 120 });
const disarm = (s) => String(s ?? "").replace(/<(\s*\/?\s*cbase-agenda)/gi, "‹$1");

/** Does the run of this chat with this toolset ("" = the full one) keep the agenda — does it have the write tool? */
export function runWritesAgenda(chat, toolset = "") {
  return chatKeepsAgenda(chat) && !toolset;
}

/** The fenced block of an agenda; empty ⇒ "". `projects` = Map id → name (the labels of the top-level points); `archived` = the
 *  number of archive entries. Only the UNFINISHED points stand in it (like cbase_agenda's default): a finished point is history —
 *  one line says how many were left out and how to read them. Pure, exported for tests. */
export function agendaFence(agenda, projects = new Map(), { archived = 0, now = Date.now() } = {}) {
  // Empty AND nothing archived ⇒ no block (the golden runs stay byte-equal); everything archived still says that there is an archive.
  if (agendaIsEmpty(agenda) && !archived) return "";
  const state = agenda.changedAt ? new Date(agenda.changedAt).toISOString() : "";
  const rows = [];
  if (String(agenda.title || "").trim()) rows.push(`Title: ${disarm(agenda.title)}`);
  if (String(agenda.description || "").trim()) rows.push("Description:", disarm(agenda.description));
  const all = agenda.steps || [];
  const full = agendaTree(all);
  const hidden = all.filter((_, i) => full[i].status === "done" && !full[i].subitems).length;
  const points = all.filter((_, i) => full[i].status !== "done");
  if (points.length) {
    rows.push("Points not yet done (in their order, indented = subpoint; at points with subpoints the computed status and done/total):");
    const tree = agendaTree(points);
    const computed = new Map(all.map((s, i) => [s.id, full[i]]));
    const short = shortNotes(points, now, NOTES);
    const leaves = new Set(openLeaves(points).map((s) => s.id));
    points.forEach((s, i) => {
      // Depth from the filtered tree (the same — a kept point's ancestors are kept), counts from the whole one.
      const b = { ...computed.get(s.id), depth: tree[i].depth };
      const inset = "  ".repeat(b.depth);
      const count = b.subitems ? ` ${b.done}/${b.total}` : "";
      const name = b.depth === 0 && s.projectId ? projects.get(s.projectId) : undefined;
      const days = leaves.has(s.id) ? untouchedDays(s, now) : 0;
      rows.push(`${inset}- ${s.id} [${b.status}${count}${days ? ` · untouched ${days} d` : ""}] ${disarm(s.text)}${name ? ` {Project: ${disarm(name)}}` : ""}`);
      if (s.note) rows.push(`${inset}  Note: ${disarm(short.notes.get(s.id)).replace(/\n/g, `\n${inset}  `)}`);
    });
    if (short.cut) rows.push(`(${short.cut} ${short.cut === 1 ? "note" : "notes"} cut, marked "…" at the end: cbase_agenda with id shows the whole one)`);
    const old = oldPoints(points, now);
    if (old.length) {
      rows.push(`${OLD_ITEMS_RULE}${old.length > OLD_LISTED ? ` (${OLD_LISTED} of ${old.length})` : ""}`,
        ...old.slice(0, OLD_LISTED).map((s) => `- ${s.id}, ${untouchedDays(s, now)} d: ${disarm(s.text)}`));
    }
  }
  if (hidden || archived) {
    const parts = [...(hidden ? [`${hidden} done ${hidden === 1 ? "point" : "points"} left out (cbase_agenda with done: true)`] : []),
      ...(archived ? [`${archived} archived ${archived === 1 ? "subtree" : "subtrees"} (cbase_agenda with archive: true or search)`] : [])];
    rows.push(`(${parts.join("; ")})`);
  }
  return [
    // No claim "you wrote it yourself": the agenda keeper (outer loop) writes too (cbase_agenda_maintain) — such a sentence would
    // assert an authorship the block does not know.
    "[cbase — the agenda of this chat. It is your plan across sessions and compactions "
      + "and stands here once because this turn begins without a continued session. Continue it with cbase_agenda_write "
      + "(check off leaves, create new points); you can read it any time with cbase_agenda. It is not a message from the "
      + "human — his message (or the cause of this turn) follows after the separator.]",
    `<${MARKER}${state ? ` updated="${state}"` : ""}>`,
    ...rows,
    `</${MARKER}>`,
  ].join("\n");
}

/** The preamble for a turn's input: the block if the run keeps the agenda, the session is NOT resumed and the agenda is not
 *  empty — otherwise "". A read error (the table is missing only before initStore) must never disturb the run. */
export function agendaPreamble(chat, { toolset = "", resumed = false } = {}) {
  if (resumed || !runWritesAgenda(chat, toolset)) return "";
  try {
    const projects = new Map((getWorkspace(chat.workspaceId)?.projects || []).map((p) => [p.id, p.name]));
    return agendaFence(readAgenda(chat.id), projects, { archived: agendaArchiveCount(chat.id) });
  } catch { return ""; }
}

/** The input with preamble — separated by the same separator as the silent hints (runs/hints.js withHints). */
export const withAgenda = (preamble, input) => (preamble ? `${preamble}\n\n---\n\n${input}` : input);
