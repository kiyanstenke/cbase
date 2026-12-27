// transcript.js — persisted chat history → neutral messages for the loop engine.
//
// Stateless providers (all third parties) have no `--resume`: their memory IS this transcript. It is therefore
// reconstructed COMPLETELY, including `tool_use`/`tool_result` — otherwise a chat would not know from its second
// message on which files it had read and which commands it had run.
//
// PURE: no DB, no I/O — input are the rows from store.listMessages, output are messages in the neutral engine format
// ({role, content: string | Block[]}). That makes it testable.

import { askAnswerPrompt, cardClosedSentence, cardsHistory } from "../runs/question-history.js";

export const TRANSCRIPT_TEXT_CAP = 40_000;   // per SINGLE text message (against monster entries)
export const TRANSCRIPT_MIN_CHARS = 60_000;  // lower bound, even with a tiny context window
const CHARS_PER_TOKEN = 3.5;                 // rough estimate, rather conservative for code
const DEFAULT_CONTEXT_WINDOW = 128_000;

/**
 * Character budget of the lookback. Depends on the model's CONTEXT WINDOW, not on a fixed number: otherwise a 1M model
 * would get the same lookback as a 128k model, and the engine's autocompact could never kick in because the history
 * always stayed tiny. Half the window leaves room for system prompt, tool catalog and the new run.
 */
export function transcriptBudgetChars(contextWindow) {
  const win = Number(contextWindow) > 0 ? Number(contextWindow) : DEFAULT_CONTEXT_WINDOW;
  return Math.max(TRANSCRIPT_MIN_CHARS, Math.floor(win * 0.5 * CHARS_PER_TOKEN));
}

/** Stands in front whenever something was left out — also as the user message that has to come first where the rest begins with an answer.
 *  A chat says more there: what is missing and how to read it (runs/fork-history.js lookBack). */
export const CONTINUATION_ROW = "[Continuation of an earlier conversation — the older part was left out for lack of space.]";

/** What stands in the place of an input the provider refused, and of what belongs to it (runs/turn-session.js). */
export const REFUSED_NOTE = "[cbase — a message stood here that your provider refused. You never read it, and it is not sent to you again; the human still sees it in the chat. "
  + "If a later message refers to it, say so and ask what it was about — do not guess.]";
export const REFUSED_AGAIN_NOTE = "[cbase — here stood the message that what follows was done for. Your provider refused it when it was sent once more, so it is not sent to you again; the human still sees it "
  + "in the chat. The work on it was not finished. If a later message refers to it, say so and ask what it was about — do not guess.]";
export const REFUSED_TURN_NOTE = "[cbase — a turn stood here that your provider refused in the middle: a message to you and what you had said and done for it until then. None of it is sent to you again; the "
  + "human still sees it in the chat. Part of that work may be done: file changes, commands, messages you sent. Check the state before you do a step a second time, and if a later message refers to it, say so and ask — do not guess.]";
/** The `session` of a marker at the loop engine, whose memory is the look-back: its next request still has the input. */
export const LOOK_BACK = "look-back";

const isResult = (it) => it.role === "user" && it.blocks.some((b) => b.type === "tool_result");

const SHORTENED_MIN = 200; // characters a shortened text keeps in any case
const shortenedNote = (n) => `\n… [shortened for lack of space: ${n} characters left out here] …\n`;
export function shortenText(text, cap) {
  if (text.length <= cap) return text;
  const keep = Math.max(SHORTENED_MIN, cap - shortenedNote(text.length).length);
  if (keep >= text.length) return text;
  const tail = Math.floor(keep / 3);
  // Not in the middle of a surrogate pair.
  const head = text.slice(0, keep - tail).replace(/[\uD800-\uDBFF]$/, "");
  const end = text.slice(text.length - tail).replace(/^[\uDC00-\uDFFF]/, "");
  return `${head}${shortenedNote(text.length - head.length - end.length)}${end}`;
}
// Shortens the entries to about `max` characters together: only the longest texts (messages, results, texts in the input of a call)
// are cut, all to the same length, and each says so in its place. Calls and results stay paired.
function shorten(entries, max) {
  const lengths = [];
  const mapTexts = (v, fn) => (typeof v === "string" ? fn(v)
    : Array.isArray(v) ? v.map((x) => mapTexts(x, fn))
    : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapTexts(x, fn)])) : v);
  const mapBlock = (b, fn) => (b.type === "text" ? { ...b, text: fn(b.text) } : b.type === "tool_result" ? { ...b, content: fn(b.content) }
    : b.type === "tool_use" ? { ...b, input: mapTexts(b.input, fn) } : b);
  for (const it of entries) for (const b of it.blocks) mapBlock(b, (t) => { lengths.push(t.length); return t; });
  // The common length: what the short ones do not use goes to the long ones.
  lengths.sort((a, b) => a - b);
  let left = max;
  let cap = max;
  for (let i = 0; i < lengths.length; i++) {
    cap = Math.floor(left / (lengths.length - i));
    if (lengths[i] > cap) break;
    left -= lengths[i];
  }
  for (const it of entries) {
    it.blocks = it.blocks.map((b) => mapBlock(b, (t) => shortenText(t, cap)));
    it.chars = it.blocks.reduce((n, b) => n + (b.type === "text" ? b.text.length : b.type === "tool_result" ? b.content.length + 64 : JSON.stringify(b).length), 0);
    it.beginning = false; // what stood at its beginning may be cut: the run sends it again
  }
}

/** Messages for a request ABOUT them (the engine's compaction): text, calls and results only, together at most about `max` characters. */
export function fitMessages(messages, max) {
  const text = (c) => (typeof c === "string" ? c : (Array.isArray(c) ? c : []).map((b) => (b?.type === "text" ? b.text : `[${b?.type || "block"}]`)).join("\n"));
  const entries = messages.map((m) => ({
    role: m.role,
    blocks: typeof m.content === "string" ? [{ type: "text", text: m.content }]
      : (m.content || []).filter((b) => ["text", "tool_use", "tool_result"].includes(b?.type)).map((b) => (b.type === "tool_result" ? { ...b, content: text(b.content) } : b)),
  }));
  if (entries.reduce((n, e) => n + JSON.stringify(e.blocks).length, 0) > max) shorten(entries, max);
  return entries.map(({ role, blocks }) => ({ role, content: blocks }));
}

// Roles without a word for the model that background work writes, at any time.
const ASIDE = new Set(["sub_text", "login", "workflow_marker", "capture", "approval", "approval_ruling"]);
/**
 * The rows of the input that is sent now, as indexes: the user rows at the end. Rows that background agents write meanwhile can already stand
 * behind them (their calls and texts, a card, the report added to the call that started one) — they say nothing here and end nothing.
 * A turn that is sent AGAIN (after a restart, at a usage limit) or that a workflow's command step sends has rows of that behind its
 * message: `behind`, as long as no message was found — further back they belong to an earlier one, and that one stays. The same for a
 * `hint` for the person (a scheduled run that closes what was open), and for a marker behind an input that is sent once more (runs/turn-session.js).
 * `from`: the row the input begins with, if the caller knows it — a message before it that nobody answered (its turn failed, or still runs
 * in the chat this one was forked from) is no part of the input and stays.
 */
function rowsOfTheInput(list, from = 0) {
  const json = (r) => { try { return JSON.parse(r.text) || {}; } catch { return {}; } };
  const calls = new Set(); // of the main thread, still without a result
  const answers = new Set(); // the index of the result that answers one: a later one with the same id is an addition
  list.forEach((r, i) => {
    if (r.role === "tool") { const b = json(r); if (b.id && b.name && !b.parent) calls.add(b.id); }
    else if (r.role === "tool_result" && calls.delete(json(r).id)) answers.add(i);
  });
  const aside = (r, i) => ASIDE.has(r.role) || ((r.role === "tool" || r.role === "thinking") && Boolean(json(r).parent)) || (r.role === "tool_result" && !answers.has(i))
    || (r.role === "monitor" && json(r).event !== "fired");
  const behind = (r) => r.role === "hint" || r.role === "limit" || (r.role === "meta" && json(r).resumed === true)
    || (r.role === "workflow" && json(r).kind === "command" && json(r).native === false) || (from > 0 && r.role === "input" && !isInput(r));
  const input = new Set();
  for (let i = list.length - 1; i >= 0; i--) {
    if (from && list[i].id < from) break;
    if (list[i].role === "user") input.add(i);
    else if (!aside(list[i], i) && (input.size || !behind(list[i]))) break;
  }
  return input;
}

const parsed = (s) => { try { return JSON.parse(s); } catch { return null; } };
/** The wording of an input as it went out, not one of the markers that share its role. */
const isInput = (r) => r.role === "input" && typeof parsed(r.text)?.text === "string";
/**
 * The inputs the provider refused (runs/turn-session.js refused): a marker stands behind their rows. Sent again, the request would fail again. `answers`: how many
 * rows of answers go with one, counted from the marker: the error the Claude CLI wrote as one, or (`begun`) all of the turn that was refused in the middle.
 * `withoutRefused`, `doubtful`: see buildTranscript. `inputFrom`: what stands from that row on is sent now, so nothing is said in its place.
 * → `left`: the indexes of all these rows; `notes`: index of the first row of each → what stands there instead.
 */
export function refusedRows(list, { withoutRefused = true, doubtful = false, inputFrom = 0 } = {}) {
  const left = new Set(), notes = new Map();
  list.forEach((r, i) => {
    const mark = r.role === "input" ? parsed(r.text) : null;
    if (typeof mark?.refused !== "number" || (mark.open && ((mark.session === LOOK_BACK && !withoutRefused) || (mark.doubt && doubtful)))) return;
    let { refused: messages, answers = 0 } = mark;
    let first = -1, others = false, j = i - 1;
    for (; j >= 0 && (messages > 0 || answers > 0); j--) {
      const { role } = list[j];
      if (role === "user" && messages > 0) { messages--; left.add(j); first = j; }
      else if (role === "assistant" || (role === "tool" && (mark.begun || !parsed(list[j].text)?.parent))) {
        if (answers > 0 && (mark.begun || role === "assistant")) { answers--; left.add(j); if (mark.begun) first = j; } else others = true;
      } else if (isInput(list[j]) || (mark.begun && ["ask", "ask_answer", "monitor"].includes(role))) left.add(j); // a result without its call says nothing by itself
    }
    if (!mark.refused) for (; j >= 0 && isInput(list[j]); j--) left.add(j); // no row of the person: its wording stands alone
    if (first >= 0 && !(inputFrom && list[first].id >= inputFrom)) notes.set(first, mark.begun ? REFUSED_TURN_NOTE : others ? REFUSED_AGAIN_NOTE : REFUSED_NOTE);
  });
  return { left, notes };
}

/**
 * @param {Array<{role:string,text:string}>} rows  rows from store.listMessages (chronological)
 * @param {{contextWindow?:number, dropTrailingUser?:boolean, attachmentDir?:string}} opts
 *   dropTrailingUser — leave out the trailing stored user rows (doRun appends the current prompt separately as
 *   spec.input). inputFrom — the id of the first of them (0 = unknown: all unanswered ones at the end).
 *   attachmentDir — folder of the chat attachments. Earlier image attachments cannot be restored as an image block
 *   (they are not in the history), but their PATH can: the model can look at them again via `Read` when needed — just
 *   like on the CLI path via --add-dir.
 *   attachmentPath — instead of the folder a function file name → path (runs/system-prompt.js, the reader with the
 *   project-container fallback: an attachment may still lie in the old runtime folder). It takes precedence.
 *   budgetChars — the budget in characters itself, instead of the one computed from the window (runs/fork-history.js).
 *   forked — the history of ANOTHER run, taken while its last calls may still be running (one of them started the reader): they did not fail.
 *   withoutRefused — also what the provider refused only now and the look-back would still have (`LOOK_BACK`). A text leaves out every refused input.
 *   doubtful — but not what was only refused beside another refused input (`doubt`, runs/refused-attempts.js).
 *   keepFirst — the first message stays in front of a cut: a subagent's task (providers/agent-runtime.js).
 * @returns {Array<{role:string, content:string|Array}>}  Plus (non-enumerable) `beginningPreserved`: does the lookback
 *   contain the `input` row that carried the preambles from the start of the session (runs/do-run.js `preambleResumed`)?
 *   And `omitted`: how many messages the budget left out at the front.
 *
 * The role `input`: the wording with which the loop engine REALLY sent a user message out — including agenda, hint and
 * ultracode preamble, summary, hook context and date line. In the replay it replaces what the human (or the system)
 * left as a row for it: all user-side rows (`user`, `ask_answer`, `monitor`) of the same GAP — between two model-side
 * rows (`assistant`, `tool`, `tool_result`, `ask`) — are dropped, the `input` rows of the gap stand in their place,
 * UNSHORTENED and UNTRIMMED: only then does the first request of the next run begin with the bytes of the last one
 * (prompt cache), and the model sees in the follow-up turn what it saw in the turn before (the agenda!). A gap without
 * `input` (Claude/Codex turns, older chats, a silent abort before sending) stays as it was. The order within the gap
 * does not matter — an injection writes its user row sometimes before, sometimes after the input.
 */
export function buildTranscript(rows, { contextWindow = 0, budgetChars = 0, keepFirst = false, forked = false, withoutRefused = false, doubtful = false, dropTrailingUser = true, inputFrom = 0, attachmentDir = "", attachmentPath: attachmentPath2 = null } = {}) {
  const attachmentPath = typeof attachmentPath2 === "function" ? attachmentPath2 : attachmentDir ? (f) => `${attachmentDir}/${f}` : null;
  const list = Array.isArray(rows) ? rows : [];
  const end = list.length;
  const json = parsed;
  const left = dropTrailingUser ? rowsOfTheInput(list, inputFrom) : new Set();

  const refused = refusedRows(list, { withoutRefused, doubtful, inputFrom }), { notes } = refused;
  for (const i of refused.left) left.add(i);

  // Start boundary: after /clear (hard boundary), after a compaction (doRun prepends its summary once), or where the conversation went on without what stood before.
  let start = 0;
  for (let i = 0; i < end; i++) {
    if (list[i].role === "clear") { start = i + 1; continue; }
    if (list[i].role === "input") { // the provider refused what stood before (store/chats.js lostHistoryEnd)
      let n = json(list[i].text)?.lost;
      if (typeof n !== "number") continue;
      start = i;
      if (!n) while (start > 0 && isInput(list[start - 1])) start--;
      for (let j = i - 1; j >= 0 && n > 0; j--) if (list[j].role === "user") { n--; start = j; }
      continue;
    }
    if (list[i].role !== "meta") continue;
    try { if (JSON.parse(list[i].text).compacted) start = i + 1; } catch { /* run metas and the like */ }
  }

  const clip = (s) => (s.length > TRANSCRIPT_TEXT_CAP ? s.slice(0, TRANSCRIPT_TEXT_CAP) + "\n… [truncated]" : s);

  // ── Pass 1: rows → messages with blocks ──────────────────────────────────────
  // The order in the DB IS the order of the run (assistant text → tool → tool_result → …), so sequential appending is
  // enough. Subagent rows (parent set) stay out: their calls belong to the subagent's conversation, which no longer
  // exists — as tool_use in the main thread they would have no matching result.
  let items = []; // { role, blocks:[], chars }
  const callsOf = new Map(); // tool_use_id → the entry with its latest call (some providers number their calls anew in every round)
  const pushText = (role, text) => {
    const t = String(text || "").trim();
    if (!t) return;
    items.push({ role, blocks: [{ type: "text", text: clip(t) }], chars: Math.min(t.length, TRANSCRIPT_TEXT_CAP) });
  };
  const openToolUses = new Set(); // tool_use_id while the result is still missing
  // Where a question card closed WITHOUT a selection — by the rule of openAskOf (runs/question-history.js), the run
  // window of the workflow exception taken from the history rows. Computed over the WHOLE history: the card can stand
  // before the start boundary. Claude and Codex keep the hint "card closed" in their session; here it is not a row
  // (runs/hints.js) and has to stand where the card closed — otherwise the model says "the card is above" again in the
  // follow-up turn.
  const cardsTo = cardsHistory(list).closedCards;
  const cardTo = (z) => `[Question card closed, without a selection]\n${cardClosedSentence(z.card, z.reason)}`;
  // cbase_ask writes its card DURING the tool call — the `ask` row stands between `tool` and `tool_result`. As its own
  // assistant message there it would separate call and result, and the OpenAI format requires the tool message right
  // after the call. The text therefore waits until the results of this round are in.
  let waiting = null; // { ids: Set<tool_use_id>, texts: string[] }
  const handIn = () => { if (waiting) for (const t of waiting.texts) pushText("assistant", t); waiting = null; };

  // The user-side gap (see header: role `input`): from which entry it begins and whether it already carries an input.
  const USER_SIDE = new Set(["user", "ask_answer", "monitor", "input"]);
  const MODEL_SIDE = new Set(["assistant", "tool", "tool_result", "ask"]);
  let gapFrom = 0;
  let gapWithInput = false;

  // Whether a model-side row really contributed something: a subagent row (parent) or an orphaned result does NOT end
  // the gap — a background agent also writes its rows between the user row and the input of a turn.
  const state = () => `${items.length}:${items.at(-1)?.blocks.length ?? 0}:${openToolUses.size}:${waiting ? waiting.texts.length : -1}`;

  for (let i = start; i < end; i++) {
    const r = list[i];
    if (notes.has(i)) { pushText("user", notes.get(i)); gapFrom = items.length; gapWithInput = false; } // no input of the gap covers it
    if (left.has(i)) continue;
    if (r.role === "input") {
      const b = json(r.text);
      const text = typeof b?.text === "string" ? b.text : "";
      if (!text) continue;
      if (!gapWithInput) { items.splice(gapFrom); gapWithInput = true; }
      items.push({ role: "user", blocks: [{ type: "text", text }], chars: text.length, beginning: b.beginning === true });
      continue;
    }
    if (gapWithInput && USER_SIDE.has(r.role)) continue; // covered by the input of this gap
    const prior = state();
    process(r, i);
    if (MODEL_SIDE.has(r.role) && state() !== prior) { gapFrom = items.length; gapWithInput = false; }
  }

  function process(r, i) {
    if (r.role === "user") {
      const files = attachmentPath && Array.isArray(r.attachments)
        ? r.attachments.map((a) => a?.file).filter(Boolean).map(attachmentPath)
        : [];
      const text = files.length ? `${r.text}\n[Attachments of this message: ${files.join(", ")}]` : r.text;
      // This human message bypassed an open card: the sentence the agent read in its turn before the input.
      const closed = cardsTo.get(i);
      pushText("user", closed ? `${cardTo(closed)}\n\n---\n\n${text}` : text);
      return;
    }
    if (r.role === "assistant") { pushText("assistant", r.text); return; }
    if (r.role === "tool") {
      const b = json(r.text);
      if (!b || b.parent || !b.id || !b.name) return;
      const last = items[items.length - 1];
      const block = { type: "tool_use", id: b.id, name: b.name, input: b.input && typeof b.input === "object" ? b.input : {} };
      const chars = JSON.stringify(block).length;
      if (last && last.role === "assistant") { last.blocks.push(block); last.chars += chars; }
      else items.push({ role: "assistant", blocks: [block], chars });
      openToolUses.add(b.id);
      callsOf.set(b.id, items[items.length - 1]);
      return;
    }
    if (r.role === "tool_result") {
      const b = json(r.text);
      if (!b || !b.id || !openToolUses.has(b.id)) return; // result of a subagent call or the like
      openToolUses.delete(b.id);
      const last = items[items.length - 1];
      const block = { type: "tool_result", tool_use_id: b.id, content: String(b.result ?? ""), is_error: Boolean(b.isError) };
      const chars = block.content.length + 64;
      (callsOf.get(b.id).results ??= []).push(block);
      if (last && last.role === "user" && last.blocks.every((x) => x.type === "tool_result")) { last.blocks.push(block); last.chars += chars; }
      else items.push({ role: "user", blocks: [block], chars });
      if (waiting && ![...waiting.ids].some((id) => openToolUses.has(id))) handIn();
      return;
    }
    // Question cards are real conversation content (the model asked, the user answered).
    if (r.role === "ask") {
      const b = json(r.text);
      const qs = Array.isArray(b?.questions) ? b.questions.map((q) => String(q?.question || "").trim()).filter(Boolean) : [];
      if (!qs.length) return;
      const text = `[Question to the user]\n${qs.join("\n")}`;
      const last = items[items.length - 1];
      const open = last?.role === "assistant" ? last.blocks.filter((x) => x.type === "tool_use" && openToolUses.has(x.id)).map((x) => x.id) : [];
      if (!open.length) { pushText("assistant", text); return; }
      waiting ??= { ids: new Set(), texts: [] };
      for (const id of open) waiting.ids.add(id);
      waiting.texts.push(text);
      return;
    }
    if (r.role === "ask_answer") {
      // `answers` is an ARRAY of {header, question, selected, text} (runs/ask.js normalizeAskAnswers). Literally the
      // input with which the answer reached the agent (askAnswerPrompt). Without answers the server dismissed the card
      // (dismissAsk: step skipped, workflow start/end, archive) — then the sentence of its silent hint.
      const b = json(r.text);
      const answers = Array.isArray(b?.answers) ? b.answers.filter((a) => a && typeof a === "object").map((a) => ({
        header: String(a.header || ""),
        question: String(a.question || ""),
        selected: Array.isArray(a.selected) ? a.selected.map(String) : [],
        text: String(a.text || ""),
      })) : [];
      if (answers.length) pushText("user", askAnswerPrompt(answers));
      else if (cardsTo.has(i)) pushText("user", cardTo(cardsTo.get(i)));
      return;
    }
    if (r.role === "monitor") {
      const b = json(r.text);
      if (b?.event === "fired") pushText("user", `[Monitor event: ${b.description || b.taskId}]`);
      return;
    }
    // thinking/goal/limit/workflow/meta/clear: no model context (thinking blocks without a signature cannot be replayed
    // anyway, the rest is app bookkeeping).
  }

  handIn(); // a card from a round whose result never came
  // Every entry with calls is followed by ONE entry with exactly their results, whatever stood in between (a message sent into the
  // round) and however many there are: no result without its call, no call without a result — the providers reject the whole
  // request otherwise. A run aborted in the middle of a tool leaves a call WITHOUT a result → it is supplied.
  const branchedAt = forked ? items.findLast((it) => !isResult(it)) : null;
  items = items.filter((it) => !isResult(it)).flatMap((it) => {
    const missing = it.blocks.filter((b) => b.type === "tool_use" && !it.results?.some((r) => r.tool_use_id === b.id))
      .map((b) => ({ type: "tool_result", tool_use_id: b.id, ...(it === branchedAt
        ? { content: "(No result here: the call was still running where this history ends.)", is_error: false }
        : { content: "(The run ended before the result)", is_error: true }) }));
    // In the order of the calls, whichever was through first: so the next request begins like the last one of the run.
    const asked = it.blocks.map((b) => (b.type === "tool_use" ? b.id : ""));
    const blocks = [...(it.results || []), ...missing].sort((a, b) => asked.indexOf(a.tool_use_id) - asked.indexOf(b.tool_use_id));
    return blocks.length ? [it, { role: "user", blocks, chars: blocks.reduce((n, b) => n + b.content.length + 64, 0) }] : [it];
  });

  // ── Pass 2: trim to the budget from the end ──────────────────────────────────
  // The last entry always stays. Alone too long for the budget (many results of one round, a pasted log of a stopped turn), it is
  // shortened to half of it, so that something from before still fits — dropped, the model would get nothing at all.
  const budget = budgetChars > 0 ? budgetChars : transcriptBudgetChars(contextWindow);
  let lastEntry = items.length - 1;
  if (lastEntry > 0 && isResult(items[lastEntry])) lastEntry--; // results only together with their calls
  if (lastEntry >= 0 && items.slice(lastEntry).reduce((n, it) => n + it.chars, 0) > budget) shorten(items.slice(lastEntry), Math.floor(budget / 2));
  // It moves in steps of a quarter of the budget, counted from the front: a cut that moved with every turn would give every request
  // another beginning, and none would hit the provider's prompt cache. A budget of its own is for ONE input — there every character counts.
  const step = budgetChars > 0 ? 1 : Math.floor(budget / 4);
  const over = items.reduce((n, it) => n + it.chars, 0) - budget;
  let cut = 0;
  for (let gone = 0, goal = Math.ceil(over / step) * step; gone < goal && cut < items.length; cut++) gone += items[cut].chars;
  // The cut must not land on a result message — its tool_use would lie before it.
  while (cut < items.length && isResult(items[cut])) cut++;
  cut = Math.min(cut, Math.max(0, lastEntry));
  const kept = items.slice(cut);
  const beginningPreserved = kept.some((it) => it.beginning === true);
  const withBeginning = (arr) => Object.defineProperties(arr, { beginningPreserved: { value: beginningPreserved }, omitted: { value: cut } });
  if (!kept.length) return withBeginning([]);

  // ── Pass 3: neutral messages ─────────────────────────────────────────────────
  const out = kept.map((it) => ({
    role: it.role,
    // Plain text stays a string (the connectors prefer that over a one-block array).
    content: it.blocks.length === 1 && it.blocks[0].type === "text" ? it.blocks[0].text : it.blocks,
  }));
  // A short line says that older content is missing. Anthropic requires a user message as the first entry: it also stands there where
  // the history itself begins with an answer (behind a compaction).
  if (cut > 0 || out[0].role === "assistant") out.unshift({ role: "user", content: CONTINUATION_ROW });
  if (keepFirst && cut > 0 && items[0].role === "user" && !isResult(items[0])) out.unshift({ role: "user", content: items[0].blocks[0].text });
  return withBeginning(out);
}
