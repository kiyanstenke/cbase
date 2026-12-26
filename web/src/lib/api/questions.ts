// Questions about the code map (spec "Fragen zur Codekarte", FK1–FK16): the web's seam to the server. A question thread IS a chat of
// its own kind (`question`), bound to a project and the instance the map showed at the first question; it lives only in the code map.
//
//   GET    /api/projects/:pid/questions?archived=0|1&q=&fn=   -> { threads }  pinned first, then by last activity
//   GET    /api/projects/:pid/questions/marks                 -> { counts: { [functionId]: n } }  (FK13)
//   POST   /api/projects/:pid/questions  { text, context, instance, provider?, model?, effort? } -> { thread }
//   POST   /api/projects/:pid/questions/warm { instance, provider, model, effort } -> { ok, warmed }  (FK14)
//   POST   /api/questions/:id/ask   { text, context }  -> { ok }  (409 while running)
//   PATCH  /api/questions/:id       { title?, pinned?, archived?, provider?, model?, effort? } -> { thread }
//   DELETE /api/questions/:id       -> 204 (409 unless archived)
//   GET    /api/questions/:id/turns -> { turns: [{ question, context, answer, at, status, note? }] }
//   POST   /api/questions/:id/stop
//   GET|PUT /api/questions/prefs    -> { provider, model, effort }
//
// The ONE place that knows these paths and shapes: every answer goes through a `norm*` with a default per field (a thread without an
// id drops out, an unknown status is "failed", a chip without its identity drops). A leaf in lib/api: it imports only `./core.js`
// (web/test/codemap-questions.test.mjs compiles it alone and binds the paths to the contract).
import { api } from "./core.js";

// ── Contract ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type QuestionChip =
  | { kind: "function"; id: string; label: string; file: string; line: number; detail?: string; callers: string[]; callees: string[] }
  | { kind: "file"; file: string; label: string; functions: string[] }
  | { kind: "flow"; label: string; entry?: string; ids: string[] };

export type QuestionThread = {
  id: string; title: string; pinned: boolean; archived: boolean; updatedAt: string; createdAt: string;
  provider: string; model: string; effort: string; instance: string | null;
  /** The functions the thread's answers rest on (the box mark and the filter). */
  fns: string[];
  /** A function the answers rest on changed since (FK3). */
  stale: boolean;
  running: boolean;
  /** The first question, at most 160 characters. */
  preview: string;
};
export const QUESTION_TURN_STATES = ["running", "done", "failed", "stopped"] as const;
export type QuestionTurnState = (typeof QUESTION_TURN_STATES)[number];
/** `note` (the server's words, else ""): why a failed answer failed; for a running one that waits at a limit, for what and until when. */
export type QuestionTurn = { question: string; context: QuestionChip[]; answer: string; at: string; status: QuestionTurnState; note: string };
export type QuestionPrefs = { provider: string; model: string; effort: string };
/** The server's default when nothing is stored (FK8): a fast model, low effort. */
export const QUESTION_PREFS_DEFAULT: QuestionPrefs = { provider: "claude", model: "", effort: "low" };
/** While a turn runs, its answer is read again this often (the contract's polling fallback). */
export const QUESTION_POLL_MS = 800;
/** How long the list waits after the last keystroke of a search before it asks the server. */
export const QUESTION_SEARCH_PAUSE_MS = 250;
/** How often the list is read again while a thread other than the open one is still answering. */
export const QUESTION_LIST_POLL_MS = 2500;
/** Warming the agent (FK14) at most this often per field. */
export const QUESTION_WARM_GAP_MS = 60_000;
export type QuestionListQuery = { archived: boolean; q?: string; fn?: string };

// ── Normalisers ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : []);

export function normQuestionChip(raw: unknown): QuestionChip | null {
  if (!isObj(raw)) return null;
  if (raw.kind === "function") {
    const id = str(raw.id), file = str(raw.file);
    if (!id || !file) return null;
    const line = typeof raw.line === "number" && Number.isFinite(raw.line) ? raw.line : 0;
    return { kind: "function", id, label: str(raw.label) || id, file, line, ...(typeof raw.detail === "string" && raw.detail ? { detail: raw.detail } : {}), callers: strs(raw.callers), callees: strs(raw.callees) };
  }
  if (raw.kind === "file") {
    const file = str(raw.file);
    if (!file) return null;
    return { kind: "file", file, label: str(raw.label) || file, functions: strs(raw.functions) };
  }
  if (raw.kind === "flow") {
    const ids = strs(raw.ids);
    if (!ids.length) return null;
    return { kind: "flow", label: str(raw.label) || ids[0], ...(typeof raw.entry === "string" && raw.entry ? { entry: raw.entry } : {}), ids };
  }
  return null;
}
const chips = (v: unknown): QuestionChip[] => (Array.isArray(v) ? v.map(normQuestionChip).filter((c): c is QuestionChip => c !== null) : []);

export function normQuestionThread(raw: unknown): QuestionThread | null {
  if (!isObj(raw)) return null;
  const id = str(raw.id);
  if (!id) return null;
  return {
    id, title: str(raw.title), pinned: raw.pinned === true, archived: raw.archived === true,
    updatedAt: str(raw.updatedAt), createdAt: str(raw.createdAt),
    provider: str(raw.provider), model: str(raw.model), effort: str(raw.effort),
    instance: typeof raw.instance === "string" && raw.instance ? raw.instance : null,
    fns: strs(raw.fns), stale: raw.stale === true, running: raw.running === true, preview: str(raw.preview),
  };
}
export function normQuestionThreads(raw: unknown): QuestionThread[] {
  const list = isObj(raw) && Array.isArray(raw.threads) ? raw.threads : [];
  return list.map(normQuestionThread).filter((x): x is QuestionThread => x !== null);
}
export function normQuestionTurns(raw: unknown): QuestionTurn[] {
  const list = isObj(raw) && Array.isArray(raw.turns) ? raw.turns : [];
  return list.filter(isObj).map((x) => ({
    question: str(x.question), context: chips(x.context), answer: str(x.answer), at: str(x.at),
    // an unknown status is no answer that is still coming: it ends the polling
    status: (QUESTION_TURN_STATES as readonly string[]).includes(str(x.status)) ? (x.status as QuestionTurnState) : "failed",
    note: str(x.note),
  }));
}
export function normQuestionMarks(raw: unknown): Map<string, number> {
  const out = new Map<string, number>();
  const o = isObj(raw) && isObj(raw.counts) ? raw.counts : {};
  for (const [k, v] of Object.entries(o)) if (k && typeof v === "number" && Number.isFinite(v) && v > 0) out.set(k, Math.floor(v));
  return out;
}
export function normQuestionPrefs(raw: unknown): QuestionPrefs {
  const o = isObj(raw) ? raw : {};
  return { provider: str(o.provider) || QUESTION_PREFS_DEFAULT.provider, model: str(o.model), effort: str(o.effort) || QUESTION_PREFS_DEFAULT.effort };
}

// ── Calls ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type QuestionsTransport = <T = unknown>(url: string, opts?: RequestInit) => Promise<T>;
let transport: QuestionsTransport = api;
/** Tests only: replace the way to the server (null = `api` again). */
export function setQuestionsTransport(t: QuestionsTransport | null): void { transport = t ?? api; }

const enc = encodeURIComponent;
const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export function questionsListPath(projectId: string, query: QuestionListQuery): string {
  const p = new URLSearchParams({ archived: query.archived ? "1" : "0" });
  if (query.q?.trim()) p.set("q", query.q.trim());
  if (query.fn) p.set("fn", query.fn);
  return `/api/projects/${enc(projectId)}/questions?${p.toString()}`;
}
export async function questionsList(projectId: string, query: QuestionListQuery): Promise<QuestionThread[]> {
  return normQuestionThreads(await transport(questionsListPath(projectId, query)));
}
export async function questionsMarks(projectId: string): Promise<Map<string, number>> {
  return normQuestionMarks(await transport(`/api/projects/${enc(projectId)}/questions/marks`));
}
/** A new thread with its first question; provider/model/effort only when chosen (else the server takes the user's prefs). */
export async function questionsCreate(projectId: string, body: { text: string; context: QuestionChip[]; instance: string | null } & Partial<QuestionPrefs>): Promise<QuestionThread> {
  const send = { text: body.text, context: body.context, instance: body.instance, ...(body.provider ? { provider: body.provider } : {}), ...(body.model ? { model: body.model } : {}), ...(body.effort ? { effort: body.effort } : {}) };
  const r = await transport<unknown>(`/api/projects/${enc(projectId)}/questions`, json("POST", send));
  const thread = normQuestionThread(isObj(r) ? r.thread : null);
  if (!thread) throw new Error("no thread in the answer");
  return thread;
}
export async function questionsAsk(id: string, body: { text: string; context: QuestionChip[] }): Promise<void> {
  await transport(`/api/questions/${enc(id)}/ask`, json("POST", { text: body.text, context: body.context }));
}
export type QuestionPatch = Partial<Pick<QuestionThread, "title" | "pinned" | "archived" | "provider" | "model" | "effort">>;
export async function questionsPatch(id: string, patch: QuestionPatch): Promise<QuestionThread | null> {
  return normQuestionThread(await transport<unknown>(`/api/questions/${enc(id)}`, json("PATCH", patch)).then((r) => (isObj(r) ? r.thread : null)));
}
export async function questionsDelete(id: string): Promise<void> {
  await transport(`/api/questions/${enc(id)}`, { method: "DELETE" });
}
export async function questionsTurns(id: string): Promise<QuestionTurn[]> {
  return normQuestionTurns(await transport(`/api/questions/${enc(id)}/turns`));
}
export async function questionsStop(id: string): Promise<void> {
  await transport(`/api/questions/${enc(id)}/stop`, { method: "POST", body: "{}" });
}
export async function questionsPrefsGet(): Promise<QuestionPrefs> {
  return normQuestionPrefs(await transport("/api/questions/prefs"));
}
export async function questionsPrefsPut(p: QuestionPrefs): Promise<QuestionPrefs> {
  return normQuestionPrefs(await transport("/api/questions/prefs", json("PUT", { provider: p.provider, model: p.model, effort: p.effort })));
}
/** FK14: start the agent ahead of the question (`warmed: false` = this provider cannot). */
export async function questionsWarm(projectId: string, body: { instance: string | null } & QuestionPrefs): Promise<boolean> {
  const r = await transport<unknown>(`/api/projects/${enc(projectId)}/questions/warm`, json("POST", { instance: body.instance, provider: body.provider, model: body.model, effort: body.effort }));
  return isObj(r) && r.warmed === true;
}
