// The first turn after a compaction: what Claude Code attaches to the session after the summary (files, task list, background work, skills;
// wordings and numbers runs/compaction-baseline.js, selection runs/compaction-attachments.js), computed here from this chat's state.
// Called by doRun in the first turn after the compaction (the same question as the other preambles from the start of the session:
// `preambleResumed` is false) — the same text for all three providers.
//
// The background work is read NOW (runs/background.js), not at the marker: between compaction and turn an agent can have finished — the
// baseline also computes its attachments from the state at the moment of compaction, which in its case lies right before the turn.
// Files and skills stand at the marker (`attachments`, runs/post-run.js compactChatContext).
import * as store from "../store.js";
import { refusedRows } from "../providers/transcript.js";
import { outputLocation } from "./outputs.js";
import { backgroundWork } from "./background.js";
import { liveMonitors } from "./monitors.js";
import { fileNotes, backgroundTexts, skillAttachment, taskListAttachment } from "./compaction-attachments.js";
import { attachmentFence } from "./compaction-baseline.js";
import { outputRootsThere } from "./machine-run.js";
import { relIn } from "../runtime/machine-paths.js";

/** The `attachments` of the last compaction marker — null without a compaction since the last boundary (/clear). */
export function lastCompaction(rows) {
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (r.role === "clear") return null;
    if (r.role !== "meta") continue;
    try { const m = JSON.parse(r.text); if (m?.compacted) return m; } catch { /* another meta row */ }
  }
  return null;
}

/** Was `file` read where the chat works now? What it read at its place before — a connected machine, or this server — is not known here, and
 *  its path may name another file. `instance`: of the turn. */
export function readHere(file, { chatId, instance = null }) {
  if (instance?.kind === "machine") return relIn(instance, instance.root, file) !== null;
  const roots = [...store.listMachineCopies().map((c) => c.root), ...outputRootsThere(chatId)].filter(Boolean);
  return !roots.some((root) => file === root || file.startsWith(root + (root.includes("\\") ? "\\" : "/")));
}

/**
 * The fenced attachment for the first turn after the compaction, "" if there is nothing to attach.
 * `withFiles`: false for Codex (it reads through the shell — no call from which a path safely emerges; see compaction-attachments.js).
 * `location`: runtime location of the turn (output location of the monitors), `instance`: where it works.
 */
export function afterCompactionAttachment(chat, { withFiles = true, location, instance = null } = {}) {
  try {
    const all = store.listMessages(chat.id, { marked: true });
    const { left } = refusedRows(all); // a task list in a turn the provider refused would be sent to it again
    const rows = all.filter((_, i) => !left.has(i));
    const marker = lastCompaction(rows);
    const refs = marker?.attachments || { files: [], skills: [] };
    const texts = [];
    if (withFiles) texts.push(...fileNotes(refs.files.filter((d) => readHere(String(d?.path || ""), { chatId: chat.id, instance }))));
    const tasks = taskListAttachment(rows);
    if (tasks) texts.push(tasks);
    const monitors = new Map(liveMonitors(chat.id).map((m) => [m.taskId, m]));
    const work = backgroundWork(chat.id).map((a) => (a.kind === "monitor" ? { ...a, ...(monitors.get(a.taskId) || {}), kind: "monitor" } : a));
    let outputs = "";
    try { outputs = outputLocation(chat.id, location); } catch { /* without a location no log path */ }
    texts.push(...backgroundTexts(work, { outputLocation: outputs }));
    const skills = refs.skills?.length ? skillAttachment(refs.skills, new Map(rows.map((z) => [z.id, z]))) : "";
    if (skills) texts.push(skills);
    return attachmentFence(texts);
  } catch (e) {
    console.error("[after-compaction] attachment not computed:", chat?.id, e?.message || e);
    return "";
  }
}
