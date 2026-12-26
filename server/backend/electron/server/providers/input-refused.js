// "The provider refused this INPUT" — as opposed to a request that failed for a reason of its own (overload, network, sign-in, a model
// that does not exist). Read in ONE place (leaf): both CLI connectors report it as `inputRefused` (contract.js RunResult), and the chat
// decides on it what becomes of a session that holds nothing but that input (../runs/do-run.js): resumed, it would fail for good.
// So wording nobody knows counts as refused. Usage limits are not told apart here (../limits.js): the caller asks that first.
import { isCreditCase } from "../limits.js";
import { isPromptTooLong } from "./too-long.js";

// Sound input, wrong model or account — some providers answer that with a 400 too.
const MODEL = /\bmodel\b[^\n]{0,120}\b(?:not (?:supported|found|exist|available)|does(?:n't| not) exist|may not exist|no access|requires a newer version)|\borganization\b[^\n]{0,60}\bdisabled/i;
const STATUS = /(?:^|(?:API Error|\bHTTP|\bstatus(?:[ _]code)?)["']?\s*[:=(]?\s*["']?)(\d{3})\b/i;
const REFUSED = new Set(["400", "413", "422"]);
const SOUND = /overloaded|high demand|at capacity|rate.?limit|internal server error|service unavailable|bad gateway|time[d-]?\s?out|connection|network|socket|\bE(?:CONN|NOTFOUND|AI_AGAIN|PIPE|TIMEDOUT)|fetch failed|stream (?:disconnected|closed|error)|unable to connect|reconnect|retry your request|request was aborted|authenticat|unauthori[sz]ed|\/login|log ?in|api key|\btoken (?:has )?expired/i;

/** `said`: the wording of the failed turn. "" = nobody said anything (the process died): no refusal. */
export function isInputRefused(said) {
  const t = String(said ?? "").trim();
  if (!t) return false;
  if (isPromptTooLong(t)) return true;
  if (MODEL.test(t) || isCreditCase(t)) return false;
  const status = STATUS.exec(t)?.[1];
  if (status) return REFUSED.has(status);
  if (/invalid_request|invalid_prompt/i.test(t)) return true;
  return !SOUND.test(t);
}
