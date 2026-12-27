// Why did OpenRouter not answer? A leaf. The wire (openai-chat.js) asks here for the error of a refused request, of an error chunk in
// a stream that began with 200, and of a 200 that carries nothing but an error.
//
// OUT OF MONEY has no wording of its own that could be recognised by a sentence: it is the STATUS. 402 = the credit of the account is
// used up; 403 with `error.metadata.limit_source` (or the documented sentence "Key/Budget limit exceeded") = the limit of this key or a
// budget. Any other 403 is something else (moderation, a model that is not allowed). The field stands behind the message and may lie
// beyond the characters kept of the body, so it is read before the cut.
//
// Such an error begins with words the limit detection of every caller knows (../../limits.js), and carries `limit`: with a reset it is a
// limit that ends by itself (the turn waits for it), without one it is used-up credit. Everything else keeps the text it always had.
const NAMED = /\b(?:key|budget) limit exceeded\b/i;
const RESET = /\bresets?(?: at)? (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))/i;

/**
 * @param {{ status: number|string, head: string, body?: string, cut?: number }} o  `head`: what the text begins with (the status line),
 *   `body`: the answer as it came, `cut`: how many characters of it are kept
 * @returns {Error & { limit?: { source: string, resetAt: number|null } }}
 */
export function refusalError({ status, head, body = "", cut = 400 }) {
  let error = null;
  try { error = JSON.parse(body)?.error || null; } catch { /* no JSON: the text alone */ }
  const said = typeof error?.message === "string" ? error.message : String(body || "");
  const source = String(error?.metadata?.limit_source || "");
  const text = `${head}${body ? String(body).slice(0, cut) : ""}`;
  const credit = Number(status) === 402;
  if (!credit && !(Number(status) === 403 && (source || NAMED.test(said)))) return new Error(text);
  const at = Date.parse(RESET.exec(said)?.[1] || "");
  const resetAt = Number.isFinite(at) ? at : null;
  const first = resetAt ? `OpenRouter usage limit reached, resets ${new Date(resetAt).toISOString()}`
    : credit ? "The OpenRouter account is out of credits" : "OpenRouter spend limit reached";
  return Object.assign(new Error(`${first} — ${text}`), { limit: { source: source || (credit ? "credits" : "key"), resetAt } });
}

/** The error an answer with status 200 carries instead of an answer: `{ error: { code, message, metadata } }`. */
export function errorInAnswer(error, cut = 400) {
  const status = Number(error?.code);
  return refusalError({ status, head: `${Number.isInteger(status) ? `HTTP ${status}` : "The provider reported an error"} — `, body: JSON.stringify({ error }), cut });
}
