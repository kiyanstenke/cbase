// The states of a child chat's report (store/chat-family.js `chat_reports.state`). A leaf.

/** What an agent reports itself (cbase_child_chat action 'report'). */
export const AGENT_STATES = Object.freeze(["working", "done", "blocked", "question"]);
/** The states that go to the parent; `working` and `stopped` are only shown. `error` and `stopped` come from the server. */
export const WAKING = new Set(["done", "blocked", "question", "error"]);
