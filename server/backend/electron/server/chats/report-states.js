// The states of a child chat's report (store/chat-family.js `chat_reports.state`). A leaf.

/** What an agent reports itself (cbase_child_chat action 'report'). */
export const AGENT_STATES = Object.freeze(["working", "done", "blocked", "question"]);
/** The states that go to the parent; `working` and `stopped` are only shown. `error` and `stopped` come from the server. */
export const WAKING = new Set(["done", "blocked", "question", "error"]);

/** The entry of the board a report belongs to, "board:b3" — its first reference, which only the server writes — or "": it speaks for the chat. */
export const reportEntry = (r) => (r.refs?.[0]?.startsWith("board:") ? r.refs[0] : "");
/**
 * Which of the reports not delivered yet count (`open`: oldest first, `due` null = of the turn that ends now): the last one of EVERY entry,
 * and the last one without an entry. So a `blocked` on one task is not lost behind a `done` on another.
 */
export function reportsThatCount(open) {
  const falls = (r, later) => (reportEntry(r) === reportEntry(later)
    ? reportEntry(r) !== "" || r.due === null || WAKING.has(later.state) // progress takes nothing back that waits from an earlier turn
    : reportEntry(r) === "" && r.due === null && r.state === later.state); // said once more, with its entry
  return open.filter((r, i) => !open.slice(i + 1).some((later) => falls(r, later)));
}

/** What a report can hold: characters of its text, references, characters of one. */
export const REPORT_TEXT_MAX = 2000;
export const REPORT_REFS_MAX = 10;
export const REPORT_REF_MAX = 500;
