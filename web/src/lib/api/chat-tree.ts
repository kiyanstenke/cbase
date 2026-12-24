// The tree of a chat: its topmost chat and every chat an agent started below it, with what each of them reported to its parent.
// `GET /api/chats/:id/tree` answers the same for every chat of the tree; a chat without a family comes alone. Not in it: the child
// chats of graph workflows. Only what the client shows is read here.
// Beside it the two fields of the same subject that travel on every chat object (`report`, `role`, lib/api/events.ts `Chat`) and the
// setting `treeWakeNotice`. An older server knows none of this: no field, no route (404).
import { api } from "./core.js";

/** What a child reports: `working` to `question` by its agent, `error` and `stopped` by the server. */
export const REPORT_STATES = ["working", "done", "blocked", "question", "error", "stopped"] as const;
export type ReportState = (typeof REPORT_STATES)[number];
export interface ChatReport { state: ReportState; text: string; refs: string[]; at: number }

/** When a child's report wakes its parent; `null` on a chat that is no child. */
export type ChatWakeMode = "each" | "all" | "never";

export const TREE_MEMBER_STATES = ["running", "waiting_for_human", "parked", "idle"] as const;
export type TreeMemberState = (typeof TREE_MEMBER_STATES)[number];
export interface ChatTreeMember {
  id: string;
  title: string;
  parentChatId: string | null;
  /** What the server sees; `null` = a word this client does not know. */
  state: TreeMemberState | null;
  report: ChatReport | null;
  role: string;
  archived: boolean;
}

/** The longest role the server takes. */
export const CHAT_ROLE_MAX = 2000;

const str = (v: unknown): string => (typeof v === "string" ? v : "");
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => list.find((x) => x === v) ?? null;

/** A report as it came, or `null`: none, or one in a state this client does not know (then it claims nothing). */
export function normReport(raw: unknown): ChatReport | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const state = oneOf(REPORT_STATES, r.state);
  if (!state) return null;
  return {
    state, text: str(r.text), at: typeof r.at === "number" && Number.isFinite(r.at) ? r.at : 0,
    refs: Array.isArray(r.refs) ? r.refs.filter((x): x is string => typeof x === "string" && x !== "") : [],
  };
}

/** The members in the server's order (every child below its parent). An answer without them is no empty tree: it throws. */
export function normChatTree(raw: unknown): ChatTreeMember[] {
  const members = (raw as { members?: unknown } | null)?.members;
  if (!Array.isArray(members)) throw new Error("/tree: unexpected response");
  return (members as Record<string, unknown>[]).filter((m) => str(m?.id)).map((m) => ({
    id: str(m.id), title: str(m.title), parentChatId: str(m.parentChatId) || null, state: oneOf(TREE_MEMBER_STATES, m.state),
    report: normReport(m.report), role: str(m.role), archived: m.archived === true,
  }));
}

const missing = (e: unknown): boolean => (e as { httpStatus?: unknown } | null)?.httpStatus === 404;

/** The tree of a chat. Empty when the server has no such route (older) or no such chat: there is nothing to show then, and no failure. */
export const loadChatTree = (chatId: string): Promise<ChatTreeMember[]> =>
  api<unknown>(`/api/chats/${encodeURIComponent(chatId)}/tree`).then(normChatTree, (e) => { if (missing(e)) return []; throw e; });

// ── Notice when chats keep waking each other ────────────────────────────────────────────────────
// After how many automatic wake-ups in one tree without progress the person is told; 0 = never.

export const TREE_WAKE_NOTICE = { min: 0, max: 500 } as const;
const NOTICE_ROUTE = "/api/tree-wake-notice";
function readNotice(r: unknown): number {
  const n = (r as { treeWakeNotice?: unknown } | null)?.treeWakeNotice;
  if (typeof n !== "number" || !Number.isInteger(n)) throw new Error(`${NOTICE_ROUTE}: unexpected response`);
  return n;
}
/** `null` = this server does not have the setting. */
export const loadTreeWakeNotice = (): Promise<number | null> =>
  api<unknown>(NOTICE_ROUTE).then(readNotice, (e) => { if (missing(e)) return null; throw e; });
export const setTreeWakeNotice = (treeWakeNotice: number): Promise<number> =>
  api<unknown>(NOTICE_ROUTE, { method: "PUT", body: JSON.stringify({ treeWakeNotice }) }).then(readNotice);
