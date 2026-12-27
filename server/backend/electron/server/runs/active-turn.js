// What a restart runs again: the turn that is running NOW. doRun writes the `active_runs` row for the turn it starts with — but a
// process can carry several turns: the queue's bundle handed over at the `result`, a subagent's report, a wakeup. If the row kept
// naming the first, a crash in the second would run the first, finished one again and lose the message of the second (its queue
// entry is gone with the handover).
//
//   handOver(chatId, child, text, { synthetic, digest, begins | picks, write })
//                                 the ONE way of a message into the running process. `begins`: it begins a turn there — the row names its
//                                 prompt, attachments and announcements, and what stands in the history until now is no partial output of it.
//                                 The cause stays that of the run (store/runs.js). On a connected machine the row also names where the turn
//                                 begins in the output of its process (machines/run.js). `picks`: it goes into the MIDDLE of the running turn
//                                 (tool boundary): the turn keeps its own prompt, the input is added — a repetition begins with both. `write`:
//                                 what else belongs to it (queue, history row). → did the process take it?
//                                 `null` = the database refused to write it down, so it was not given: whoever asked tries again.
//   processBegins(chatId, turn)   what the process that starts now has in hand (`InHand`, below): asked by do-run.js at every result and at its end
//   turnComes(chatId, turn)       a turn that is about to begin in a process of its own: its row, in the same commit as its message
//   runningTurn(chatId)           the turn the row names, or null
//   inputFromOf(row)              the history row the turn's input begins with, 0 = unknown: when it is sent again, a message before it
//                                 that nobody answered stays in the history (providers/transcript.js `inputFrom`).
//
// WHAT THE PROCESS HAS IN HAND. The row names exactly what no model has answered yet, and what a process ends without having answered goes to the next
// one. For the first turn and for Codex and the loop engine that is simple: one input, one result. The Claude CLI reads a line that comes in the middle of a
// turn at the next tool boundary, and one that comes too late for that in a turn of its own, begun by itself right behind the result, all such lines
// together (measured at 2.1.323 and 2.1.335, also with its input closed). It says which: every line carries an id, and `command_lifecycle`
// names it as `started` when a turn takes it up (providers/connectors/claude.js). So at a result
//   · what was read within the turn is answered with it: it belongs to that turn, and to its repetition as long as there is no result;
//   · what stands at the usage limit is not answered either. It waits until the process ends, which can be long if that has work of its own, and a turn that
//     is given to it meanwhile is another one: the row then has the limited ones beside it (`limited`), and names them again once that turn is answered;
//   · what was not is the turn that comes next: the row names it alone, nothing else is handed over before it, and if the process ends before that, it
//     is told again.
// A CLI that names no line as `started` is taken at the word of its events: a turn it begins by itself has what went into the one before. The names may come
// in any order, twice, or late: `completed` says as much as `started`, and what is said of a turn that is over begins none.
//
// WHAT A SERVER THAT DIES HERE LEAVES. All of it is written in ONE commit BEFORE the process gets the first byte (`first`, called by its handle).
//   · Before the commit: nothing has happened, the message stands in the queue or where it came from, and goes out after the start.
//   · Behind it, before or while it is handed over: the queue does not have it any more, the row does. The restart gives it, once: on this server the
//     process has ended with the server and the turn is repeated; on a machine the row says how much of the input makes it whole
//     (machines/adopt.js placeOfTurn).
//   So no message is lost. What remains possible is that the model reads one TWICE: on this server, when the process had taken it up and stored it in its
//   session before the server died and the turn is repeated, with the word that it may meet its own half-done work (runs/resume.js); on a machine only
//   when that lost its power and no longer knows what had arrived. The other order, handed over and then written down, does the finished turn before
//   it again and leaves the message without its row or loses it: nobody can tell a message nobody wrote down from none.
// What cannot be written is not handed over: it waits where it is. A chat without a row (no run) stays without one.
import crypto from "node:crypto";
import * as store from "../store.js";
import { announcementsFrom } from "./human-input.js";
import { runsThere } from "./machine-run.js";

const fields = ({ prompt, attachments = null, inputs = [] }) => ({ prompt, attachments: attachments?.length ? attachments : null, announcements: announcementsFrom(inputs) });

/** What a restart gives a turn that had no input of the chat: the CLI had begun it by itself, for a command that had ended. */
export const GO_ON_WITH_IT = "Please continue the interrupted task.";
const joined = (parts) => parts.map((p) => p.prompt).filter(Boolean).join("\n\n");
/** Several inputs as one: what the row or the wait row says of them. */
const together = (parts) => ({ prompt: joined(parts), attachments: parts.flatMap((p) => p.attachments), announcements: parts.flatMap((p) => p.announcements), inputFrom: parts[0]?.inputFrom || 0 });
// One input of the process. `entries`: as queue entries, if it has to be given again. `taken`: the process has it in a turn; `begun`: the model has answered in it.
const part = ({ prompt = "", attachments = null, announcements = [], inputFrom = 0, entries = [], id = "" }) => ({ prompt, attachments: attachments || [], announcements, inputFrom, entries, id, taken: false, begun: false });

class InHand {
  #first; #limited = []; #words = []; // what stood at the usage limit, turn by turn, and what the provider said
  #over = false; #failed = false; // the result of the running turn has come
  #tells = false; // this CLI says which line it takes up
  #early = false; // a result came while the turn handed over last had not been named: that of one the CLI had begun just before, or its own, named late
  #late = false; // … and now it is named: it was its own, unless the process works on
  constructor(chatId, first, picked, limited) {
    this.chatId = chatId;
    if (limited) { this.#limited.push(limited); this.#words.push(...(limited.words || [])); }
    // `order`: what the person had asked for, where the process itself was started with less (machines/go-on.js).
    this.turn = this.#first = { ...part(first), order: first.order, begun: Boolean(first.begun) };
    this.picks = picked.map((p) => part({ prompt: p.prompt, id: p.id, entries: [{ prompt: p.prompt, display: p.prompt, cause: p.cause, causeSpecified: p.cause }] }));
    // The row of a turn a new server found again on a machine has all of it in one text.
    for (const p of [...this.picks].reverse()) if (this.turn.prompt.endsWith(`\n\n${p.prompt}`)) this.turn.prompt = this.turn.prompt.slice(0, -p.prompt.length - 2);
  }
  /** The CLI says what became of the line `id`. → "begins": the turn that was handed over does, with it · "over": what the process was waited for is through · "" */
  line(id, state) {
    if (state === "started") this.#tells = true;
    const pick = this.picks.find((p) => p.id === id);
    if (pick && !pick.there) {
      pick.there = true;
      try { runsThere.get(this.chatId)?.arrived?.(id); } catch (e) { console.error(`[run] ${this.chatId}: not noted that a message arrived:`, e?.message || e); }
    }
    if (state !== "started" && state !== "completed") return "";
    if (pick && state === "completed" && this.#over) { // read in the turn that is answered
      this.picks = this.picks.filter((p) => p !== pick);
      return pick.taken || this.picks.length ? "" : "over";
    }
    if (pick) pick.taken = true;
    if (!id || this.turn.id !== id || (this.turn.taken && !this.#late)) return "";
    const begins = !this.turn.taken;
    this.turn.taken = true;
    if (!this.#early) return begins && !this.#over ? "begins" : "";
    this.#over = true;
    this.#late = state !== "completed";
    if (this.#late) return "";
    this.#early = false;
    return "over";
  }
  /** The loop engine shows what it gives the model: the turn's own input first, then what came into its middle. */
  input(text) { for (const p of [this.turn, ...this.picks]) if (p === this.turn || text.includes(p.prompt)) p.taken = true; }
  /** Given to the process and not taken up, as it says itself: a turn with it comes, or it was never read. */
  get unread() { return this.#tells ? this.picks.filter((p) => !p.taken) : []; }
  begins(next) { this.picks = this.unread; this.turn = next; this.#over = this.#failed = this.#early = this.#late = false; }
  /** The process works (`init`, an answer): with a result behind it and nothing given since, it has begun a turn by itself. → has it? */
  works({ answers = false } = {}) {
    const named = this.#late; // the turn that was named after a result begins only now
    if (named) this.#over = this.#early = this.#late = false;
    const itself = this.#over;
    if (itself) {
      const its = this.#tells ? this.picks.filter((p) => p.taken) : this.picks;
      this.picks = this.picks.filter((p) => !its.includes(p));
      this.turn = { ...part({ ...together(its), entries: its.flatMap((p) => p.entries) }), inputFrom: store.newestRowId(this.chatId) + 1 };
      this.#over = this.#failed = false;
      this.#name([this.turn], true);
    }
    // A turn that stands in line behind one the CLI had begun by itself just before: that one works, not this.
    if (itself || !this.#tells || !this.turn.id) this.turn.taken = true;
    if (answers && this.turn.taken) this.turn.begun = true;
    return itself || named;
  }
  /** The result of the running turn. → does another come by itself, for what this one did not read? */
  result({ failed = false, limit = false } = {}) {
    if (this.#over) this.works(); // the only event of a turn it began by itself
    if (this.turn.id && !this.turn.taken && this.#tells) return (this.#early = true); // of one it had begun by itself just before this was handed over
    this.#early = false;
    const next = this.unread;
    const beside = this.beside;
    if (limit) {
      this.#limited.push({ ...together([this.turn, ...this.picks.filter((p) => !next.includes(p))]), begun: this.turn.begun });
      if (typeof limit === "string") this.#words.push(limit);
    }
    this.#over = true;
    this.#failed = failed && !limit;
    if (this.#tells) this.picks = next;
    if (next.length && !failed) this.#name(next);
    else if (beside && !failed) this.#limitedAgain(beside);
    return next.length > 0;
  }
  // On a machine the row goes on naming the whole of it: a new server reads the output again from where it says, and comes here once more. What is left of
  // it is noted beside that, for one that finds no process there any more (machines/run.js `leaves`). `begun`: the process has taken these up.
  #name(parts, begun = false) {
    const run = runsThere.get(this.chatId), { prompt, attachments, announcements, inputFrom } = together(parts), limited = this.beside;
    try {
      if (run) run.leaves?.({ prompt, attachments, announcements, inputFrom, begun, limited });
      else store.inOneTransaction(() => { store.setActiveRunTurn(this.chatId, { prompt, attachments: attachments.length ? attachments : null, announcements }); store.setActiveRunLimited(this.chatId, limited); });
    } catch (e) { console.error(`[run] ${this.chatId}: the running turn not noted, a restart repeats the one before with it:`, e?.message || e); }
  }
  // The turn beside them is answered: what no model has answered is theirs again. On a machine the row stays (above), it has them beside that turn.
  #limitedAgain({ prompt, attachments, announcements }) {
    if (runsThere.get(this.chatId)) return;
    try { store.inOneTransaction(() => { store.setActiveRunTurn(this.chatId, { prompt: prompt || GO_ON_WITH_IT, attachments: attachments.length ? attachments : null, announcements }); store.setActiveRunLimited(this.chatId, null); }); }
    catch (e) { console.error(`[run] ${this.chatId}: what waits for the limit not noted alone, a restart repeats the turn after it too:`, e?.message || e); }
  }
  get limited() { return this.#limited.length > 0; }
  /** … as the row has it beside a turn (store/runs.js setActiveRunLimited), and the next process of the same run. */
  get beside() { return this.limited ? { ...together(this.#limited), begun: this.#limited.some((t) => t.begun), words: this.#words } : null; }
  get words() { return this.#words; }
  /** The process ended at the limit: that has whatever is unanswered. */
  endedAtLimit() {
    const rest = this.#over && !this.#failed ? (this.#tells ? this.picks : []) : [this.turn, ...this.picks];
    if (rest.length || !this.limited) this.#limited.push({ ...together(rest.length ? rest : [this.turn]), begun: this.turn.begun });
  }
  /** What waits for the limit, in one. */
  get waiting() { const all = together(this.#limited); return { ...all, prompt: all.prompt || GO_ON_WITH_IT, begun: this.#limited.some((t) => t.begun) }; }
  /** The running turn and everything that went into it: what a model that remembers nothing of it is to be given. Not a turn that is answered already, if
   *  something came too late for it. */
  whole(prompt = this.turn.order ?? this.turn.prompt) { return joined(this.#unanswered.map((p) => (p === this.turn ? { prompt } : p))); }
  get #unanswered() { return this.#over && !this.#failed && this.#tells && this.picks.length ? this.picks : [this.turn, ...this.picks]; }
  get all() { return together(this.#unanswered); }
  get isFirst() { return this.turn === this.#first; }
  /** The process has ended by itself and never took up what it was given last. */
  get neverTaken() { return this.#over || this.turn.taken || !this.turn.entries.length ? [] : [this.turn]; }
  /** … or it took it up and ended without a result. */
  get cutOff() { return this.#over ? this.#tells && this.picks.some((p) => p.taken) : this.turn.taken && (this.#tells || this.turn.entries.length > 0); }
  /** Of one that does not say what it read: what went into the turn it broke off in. */
  get doubtful() { return this.#tells || this.#over ? [] : this.picks.filter((p) => !p.taken); }
  /** A turn comes that the process begins without another word from here. */
  get comes() { return this.unread.length > 0 || (this.#tells && this.neverTaken.length > 0); }
}
const inHand = new Map(); // chatId → what its process has in hand
/** `turn`: the input the process starts with; `picked`: what went into its middle already, of a process found again on a machine; `limited`: what of the
 *  run stands at the usage limit since before (`beside`). */
export function processBegins(chatId, turn, picked = [], limited = null) {
  const it = new InHand(chatId, turn, picked, limited);
  inHand.set(chatId, it);
  return it;
}
export const processOver = (chatId, it) => { if (inHand.get(chatId) === it) inHand.delete(chatId); };

export function handOver(chatId, child, text, { synthetic = false, digest = null, begins = null, picks = null, write = () => {} }) {
  if (typeof child?.cbaseInject !== "function") return false;
  let written = false, then = null;
  const id = crypto.randomUUID(), it = inHand.get(chatId), given = begins || picks;
  const first = (how) => {
    digest?.carried();
    const next = part({ prompt: given.prompt, attachments: given.attachments, announcements: announcementsFrom(given.inputs || []), id });
    then = store.inOneTransaction(() => {
      store.writeHeldRows(chatId); // of the turn before: this one begins behind them
      next.inputFrom = store.newestRowId(chatId) + 1;
      if (begins) { const all = together([...(it?.unread || []), next]); store.setActiveRunTurn(chatId, { ...all, attachments: all.attachments.length ? all.attachments : null }); store.setActiveRunLimited(chatId, it?.beside || null); } else store.extendActiveRunTurn(chatId, fields(picks));
      const run = runsThere.get(chatId);
      const after = begins ? run?.takesOver(how) : run?.picksUp?.(how, { ...picks, id });
      const entries = write();
      next.entries = Array.isArray(entries) ? entries : [{ prompt: given.prompt, display: given.prompt, cause: given.cause || "agent", causeSpecified: given.cause || "agent" }];
      return after || null;
    });
    written = true;
    if (begins) it?.begins(next); else it?.picks.push(next);
  };
  try {
    const taken = child.cbaseInject(text, { synthetic, first, id });
    if (taken && !written) { console.error(`[run] ${chatId}: a message was taken before it was written down`); first({}); }
    then?.();
    return Boolean(taken) || written; // written down and then not given: the process has it in hand, and does not take it up
  } catch (e) {
    console.error(`[run] ${chatId}: message ${written ? "written down, and then" : "not handed over:"}`, e?.message || e);
    if (written) { then?.(); return true; } // the process has it in hand: if it never takes it up, it is given again
    return null;
  }
}

/** In the transaction of the caller. doRun writes the row again when the turn begins, or takes it away. */
export function turnComes(chatId, { prompt, attachments = null, cause = "user", inputs = [], inputFrom = 0 }) {
  store.setActiveRun(chatId, { ...fields({ prompt, attachments, inputs }), kind: runKindOf(cause), inputFrom });
}
/** The kind of the row for the cause of a run (runs/resume.js causeFromRunKind reads it back). */
export const runKindOf = (cause) => (cause === "user" ? "chat" : `chat:${cause}`);

export const inputFromOf = (row) => (row?.turnAfter ? row.turnAfter + 1 : row?.inputFrom || 0);

export function runningTurn(chatId) {
  try {
    const r = store.getActiveRun(chatId);
    return r ? { prompt: r.prompt, attachments: r.attachments || [], announcements: r.announcements, inputFrom: inputFromOf(r) } : null;
  } catch (e) { console.error(`[run] ${chatId}: running turn not readable:`, e?.message || e); return null; }
}
