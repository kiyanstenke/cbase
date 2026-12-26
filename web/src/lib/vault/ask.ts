// Every request of the vault and of signing in goes through here: with a time limit, so that no step waits for ever for a server that went
// silent. What runs out counts as a lost answer (fault.ts, `unanswered`): the server may have done it, and the step finds out.
import { api as request } from "../api/core.js";

/** Longer than the slowest answer: a sign-in the browser of an agent has to take. */
export const ANSWER_MS = 60_000;
export const api = <T>(path: string, opts?: RequestInit): Promise<T> => request<T>(path, { signal: AbortSignal.timeout?.(ANSWER_MS), ...opts });
