// "The request does not fit into the model's context window" — the wordings of all providers, read in ONE place (leaf): the
// compaction shortens on it (../runs/compaction-baseline.js), and every connector reports such an end of a turn as a cause of its
// own (contract.js RunResult `tooLong`), because repeating the same request never helps there, unlike after a provider error.
export const PROMPT_TOO_LONG = "Prompt is too long";
const TOO_LONG_PATTERN = [
  /prompt is too long/i,                                // Anthropic / Claude-CLI
  /context_length_exceeded/i,                           // OpenAI (Codex)
  /maximum context length/i,                            // OpenAI-compatible (OpenRouter)
  /exceeds the context window/i,                        // OpenAI (Codex)
  /ran out of room in the model.s context window/i,     // Codex-CLI
  /input exceeds the maximum length of \d+/i,           // Codex-CLI, before anything is sent
  /input (?:is )?too long|too many (?:input )?tokens/i, // further OpenAI-compatible providers
];
// "Too many tokens per minute" is a rate: the same request goes through later.
const RATE = /rate.?limit|\bper (?:second|min|minute|hour|day)\b|\bquota\b/i;

export function isPromptTooLong(error) {
  const t = String(error?.message ?? error ?? "");
  return TOO_LONG_PATTERN.some((re) => re.test(t)) && !RATE.test(t);
}

/** The same for an error of a completion connector ("HTTP <status> …", connectors/openai-chat.js): only the two statuses with
 *  which a provider refuses the request itself — a gateway error or a limit may quote anything. */
export const isRequestTooLong = (error) => /^HTTP (?:400|413)\b/.test(String(error?.message ?? error ?? "")) && isPromptTooLong(error);
