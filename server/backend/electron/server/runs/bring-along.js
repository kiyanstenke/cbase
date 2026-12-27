// A chat's project switch: if files of the chat still lie at another runtime folder, they move to its current one —
// only if no background work of the chat lives any more (it works with the old paths; then the next turn catches up).
// An open core at another location that still knows an agent, even a finished one, counts too
// (agents.js coresElsewhereWithAgents): a continuation would keep writing there. The old absolute paths in the
// history are named by a silent hint. Never throws: half a move is a message, no reason not to drive the turn.
import { coresElsewhereWithAgents } from "./agents.js";
import { backgroundWork } from "./background.js";
import { depositHint } from "./hints.js";
import { bringAlongChat, copyAttachmentsTo, deferralHint, relocationHint } from "./runtime-location.js";

// Which output folders the hint of a deferred move in the container already named (per chat, in memory — after a
// restart it comes at most once twice): otherwise every turn would carry the same lines until the move.
const deferralSaid = new Map();
export function runtimeBringAlong(chat, location, { instance = null } = {}) {
  try {
    const r = bringAlongChat(chat, { location, backgroundAlive: () => backgroundWork(chat.id).length > 0 || coresElsewhereWithAgents(chat.id, location) });
    if (!r?.deferred) deferralSaid.delete(chat.id);
    if (!r) return;
    if (r.deferred) {
      console.log(`[runtime-location] ${chat.id}: files still lie under ${r.from.join(", ")} — background work lives, the next turn catches up`);
      // In the project container: the old location is not mounted there — COPY the attachments (they are immutable;
      // the later merge finds equal files), a silent hint names the outputs. In the backend the run reads the old
      // location via --add-dir (runAddDirs, foreignChatFolder).
      if (instance) {
        const k = copyAttachmentsTo(chat, { location });
        for (const f of k.error) console.warn(`[runtime-location] ${chat.id}: attachment not copied — ${f}`);
        const character = k.outputsElsewhere.join("\n");
        if (k.copied.length || deferralSaid.get(chat.id) !== character) {
          const text = deferralHint(k);
          if (text) depositHint(chat.id, text, { source: "project_switch" });
          deferralSaid.set(chat.id, character);
        }
      }
      return;
    }
    for (const f of r.error) console.warn(`[runtime-location] ${chat.id}: not moved — ${f}`);
    const text = relocationHint(r);
    if (text) depositHint(chat.id, text, { source: "project_switch" });
  } catch (e) {
    console.error(`[runtime-location] ${chat.id}: move of the chat files failed:`, e?.message || e);
  }
}
