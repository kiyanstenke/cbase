// "The provider refused this INPUT" — as opposed to a request that failed for a reason of its own (overload, network, sign-in, a model
// that does not exist). Read in ONE place (leaf): the connectors and the loop engine report it as `inputRefused` (contract.js RunResult). The chat
// decides on it what becomes of a session that holds nothing but that input, and when a turn begins once more without what may be the reason
// (../runs/turn-session.js): resumed, it would fail for good; and the board, which of its words the chat is not given again (../board/digest.js).
// So wording nobody knows counts as refused, for a session that holds nothing but a refused input fails for good. But it proves nothing, and a disturbance that passes may come in
// such words: what gives something up for good (the history, a notice, words of the board) asks `inputRefusedStated`. Usage limits are not told apart here (../limits.js): the caller asks that first.
import { isCreditCase } from "../limits.js";
import { isPromptTooLong } from "./too-long.js";

// Sound input, wrong model, setting or account — some providers answer that with a 400 too.
const SETTING = /^(?![\s\S]*\b(?:messages|input|content))[\s\S]*\bunsupported[_ ](?:parameter|value)\b/i;
const MODEL = /\bmodel\b[^\n]{0,120}\b(?:not (?:supported|found|exist|available)|does(?:n't| not) exist|may not exist|no access|requires a newer version)|\bmodel\b[^\n]{0,120}\bdoes(?:n't| not) support\b(?![^\n]{0,60}\b(?:images?|files?|documents?|pdf|audio|video|inputs?|content)\b)|\b(?:organization|account)\b[^\n]{0,60}\bdisabled/i;
// A safety filter. OpenRouter answers its own with a 403 (metadata: `flagged_input`, `content_policy_violation`, `refusal`); Codex calls an answer that ends
// with it a broken stream ("stream disconnected before completion: Incomplete response returned, reason: content_filter").
const FILTER = /\bflagged(?:_input)?\b|\bmoderation\b|content[_ ](?:policy|filter)|violat\w* [^\n]{0,20}\busage polic|request blocked|"refusal"/i;
const STATUS = /(?:^|(?:API Error|\bHTTP|\bstatus(?:[ _]code)?)["']?\s*[:=(]?\s*["']?)(\d{3})\b/i;
const REFUSED = new Set(["400", "413", "422"]);
const SOUND = /overloaded|high demand|at capacity|rate.?limit|server (?:had an )?error|(?:service|temporarily) unavailable|bad gateway|try again later|time[d-]?\s?out|connection|network|socket|\bE(?:CONN|NOTFOUND|AI_AGAIN|PIPE|TIMEDOUT)|fetch failed|stream (?:disconnected|closed|error)|\bdisconnected\b|\bstalled\b|\bterminated\b|other side closed|unable to connect|reconnect|retry your request|request was aborted|authenticat|unauthori[sz]ed|user not found|not have access|\/login|\blog(?:ged)? ?(?:in|out)\b|\bsign(?:ed)?[ -]?(?:in|out)\b|\b(?:access|refresh) token\b|api key|\btoken (?:has )?expired|no space left|disk quota|too many open files|no (?:conversation|rollout) found|MCP servers? failed|maximum budget|^unknown error$/i;

/**
 * Does the CLI take the refused input out of its session by itself? Measured with Claude Code 2.1.354: an answer that ends with the stop reason
 * "refusal" (the safety stop) is replaced by a reminder in every later request. After every other refusal the input stays and is sent again; Codex
 * takes nothing out at all. `result`: the `result` event of the turn.
 */
export const droppedByTheCli = (result) => result?.stop_reason === "refusal";

/** `said`: the wording of the failed turn. "" = nobody said anything (the process died): no refusal. */
export function isInputRefused(said) {
  const t = String(said ?? "").trim();
  if (!t) return false;
  if (isPromptTooLong(t)) return true;
  if (MODEL.test(t) || SETTING.test(t) || isCreditCase(t)) return false;
  if (FILTER.test(t)) return true;
  const status = STATUS.exec(t)?.[1];
  if (status) return REFUSED.has(status);
  if (/invalid_request|invalid_prompt/i.test(t)) return true;
  return !SOUND.test(t);
}

// OpenRouter passes a failure of the provider behind it on with that one's status. Without a word of it, nobody knows what a 400 was for.
const PASSED_ON = /\bprovider returned error\b(?![\s\S]*"raw"\s*:\s*"[^"])/i;
/** … and does it SAY so: a status only the request itself can be the reason for, a filter, a request that is too long? */
export function inputRefusedStated(said) {
  const t = String(said ?? "").trim();
  if (!isInputRefused(t)) return false;
  return isPromptTooLong(t) || FILTER.test(t) || /invalid_request|invalid_prompt/i.test(t) || (REFUSED.has(STATUS.exec(t)?.[1]) && !PASSED_ON.test(t));
}
/** The two fields of a RunResult (contract.js) for a turn that failed with these words. */
export const refusalIn = (said) => (isInputRefused(said) ? { inputRefused: true, ...(inputRefusedStated(said) ? { refusalStated: true } : {}) } : {});
