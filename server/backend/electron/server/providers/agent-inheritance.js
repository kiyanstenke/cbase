// The history a subagent inherits (subagent_type "fork") at a provider without sessions, frozen at its start. Such a provider gets the
// whole conversation anew with every turn: read again later, the parent's newer messages would leak in; left out, the agent would have
// forgotten in its second turn what it was started with. It stands as ONE row of the agent's own history (role INHERITED), so a restart and
// a parked agent begin with the same bytes. Agents of an older server have no such row; they go on as before.
import { transcriptBudgetChars } from "./transcript.js";

const INHERITED = "inherited";
/** The agent's own rows, without the inherited one. */
export const ownRows = (rows) => rows.filter((r) => r.role !== INHERITED);

/**
 * The inherited messages. `read`: reads the parent's history — only given in the first turn; `remember(row)` keeps what it read.
 */
export function inheritedHistory(rec, { read = null, remember }) {
  if (!rec.inheritContext) return [];
  const row = rec.rows.find((r) => r.role === INHERITED);
  if (row) { try { return JSON.parse(row.text); } catch { return []; } }
  const messages = typeof read === "function" ? read(rec.provider) : [];
  if (messages.length) remember({ role: INHERITED, text: JSON.stringify(messages) });
  return messages;
}

/** The context window that leaves the agent's own history what the inherited one does not use of the ordinary budget (transcript.js keeps a minimum). */
export function windowBeside(inherited) {
  if (!inherited.length) return 0;
  const left = transcriptBudgetChars(0) - JSON.stringify(inherited).length;
  return Math.max(1, Math.floor(left / (transcriptBudgetChars(1e6) / 1e6)));
}
