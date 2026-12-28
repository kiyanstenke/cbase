// Two coding chats A and B for chat-gap.test.mjs and chat-switch.test.mjs: the REAL ChatPane in the component bench, against a small
// server that holds rows, a workflow and a wait per chat. `connected(id, more)` is the server's first event of a stream; sent once more on
// the same stream it is a re-entry after a gap.
import { bench, held } from "./component-bench.mjs";

// The guard for input methods comes first, as in the layout: it stands on the window when this module loads.
const ENTRY = `export { ComposingGuard } from "@/components/ComposingGuard";
export { PromptProvider } from "@/components/Prompts";
export { openBoardTab } from "@/lib/chat-tabs";
export { NotificationBell } from "@/components/NotificationBell";
export { ServiceToasts } from "@/components/ServiceToasts";
export { rememberWorkspace } from "@/lib/active-scope";
export { codingChatAddress } from "@/lib/chat-jump";
export { GatewayContext } from "@/lib/gateway-user";
export { ChatPane } from "@/components/chat/ChatPane";`;
export const PANE = "components/chat/ChatPane.tsx", AROUND = "components/chat/chatAround.ts", CACHE = "components/chat/chatCache.ts",
  BUBBLES = "components/chat/chatBubbles.ts", FILES = "components/chat/chatAttachments.ts", PLACES = "components/chat/chatPlaces.ts", TOLD = "lib/told.ts";
export { held };

const chat = (id, more = {}) => ({ id, workspaceId: "w1", projectId: null, folderId: null, title: `Chat ${id}`, model: "claude-opus-5-6", permissionMode: "default",
  effort: "medium", provider: "claude", contextTokens: 0, goal: "", contextSummary: "", claudeSessionId: null, pinned: false, createdAt: 1, updatedAt: 1, ...more });
export const down = { status: 502, json: { error: "container is starting" } };
export const workflow = (more = {}) => ({ id: "run1", chatId: "A", workflowId: "f1", name: "Release", status: "running", step: 1, total: 3, approx: false, nodeId: "n1", nodeTitle: "Build",
  question: "", note: "", pending: "", loop: null, startedAt: 1, updatedAt: 10, endedAt: 0, ...more });
export const wait = (more = {}) => ({ chatId: "A", kind: "run", provider: "claude", group: "session", label: "session", limitText: "Session limit", reason: "reset", gate: false,
  resetsAt: Date.now() + 3_600_000, dueAt: Date.now() + 3_600_000, attempts: 0, probes: 0, createdAt: 1, updatedAt: 10, ...more });
export const request = (requestId, command) => ({ requestId, toolName: "Bash", input: { command }, toolUseId: null, suggestedRule: "Bash(ls:*)" });

/** `chats`: { A: { … } } more of a chat; `projects` of the workspace; `gateway`: behind one, signed in; `prepare(b)`: more answers before the mount. */
async function start(replace, { chats = {}, projects = [], gateway = false, prepare = () => {} } = {}) {
  const b = await bench({ entry: ENTRY, replace, url: "http://localhost/workspaces/" });
  const rows = { A: [{ id: 1, chatId: "A", role: "user", text: "question in A", ts: 1 }], B: [{ id: 2, chatId: "B", role: "user", text: "question in B", ts: 1 }] };
  const state = (id) => ({ total: rows[id].length, lastId: rows[id].at(-1)?.id ?? 0 });
  let next = 100;
  const add = (id, role, text) => { const row = { id: ++next, chatId: id, role, text, ts: next }; rows[id].push(row); return row; };
  b.on("GET", /^\/api\//, () => ({ status: 404, json: { error: "not found" } }));
  b.on("GET", /^\/api\/providers/, () => [{ id: "claude", label: "Claude", connected: true, models: [{ id: "claude-opus-5-6", label: "Opus 5.6", efforts: ["medium"] }], caps: { effort: true } }]);
  b.on("GET", /^\/api\/chat-folders/, () => []);
  b.on("GET", /^\/api\/chats\?/, () => ["A", "B"].map((id) => chat(id, chats[id])));
  b.on("GET", /^\/api\/chats\/(\w+)$/, (m) => chat(m[1], chats[m[1]]));
  b.on("GET", /^\/api\/chats\/\w+\/(workflows|skills|artifacts)$/, () => []);
  b.on("GET", /^\/api\/chats\/\w+\/workflow$/, () => ({ run: null }));
  b.on("GET", /^\/api\/chats\/\w+\/auto-continue$/, () => ({ wait: null }));
  b.on("GET", /^\/api\/chats\/(\w+)\/log\?/, (m) => ({ ...state(m[1]), older: false, rows: rows[m[1]] }));
  b.on("GET", /^\/api\/chats\/(\w+)\/log\/delta\?.*since=(\d+)/, (m) => ({ ...state(m[1]), rows: rows[m[1]].filter((r) => r.id > Number(m[2])) }));
  const stream = (id) => b.stream(`/api/chats/${id}/stream`);
  const text = () => b.doc.body.textContent;
  const column = () => b.doc.querySelector("[data-history-column]")?.textContent ?? "";
  const field = () => b.doc.querySelector("form textarea");
  const s = {
    b, rows, add, stream, text, column, field,
    harness: (id, subtype, more = {}) => stream(id).emit({ type: "harness", subtype, ...more }),
    connected: (id, more = {}) => stream(id).emit({ type: "harness", subtype: "connected", ...state(id), running: false, compacting: false, waiting: false, monitors: [], agents: [], tasks: [],
      wakeupAt: 0, contextTokens: 0, streamText: "", streamTextTruncated: false, queued: [], approvals: [], workflow: null, limitWait: null, runStartedAt: 0, now: Date.now(), runTokens: null, goal: "", goalPaused: false, ...more }),
    delta: (id, chunk) => stream(id).emit({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: chunk } } }),
    /** Click a chat in the list, wait for its stream; `more`: its "connected" (false: it does not come yet). */
    go: async (id, more = {}) => {
      const before = stream(id);
      b.click(await b.until(() => [...b.doc.querySelectorAll("span.block")].find((x) => x.textContent === `Chat ${id}` && !x.closest("[role=tab]")), `chat ${id} in the list`));
      await b.until(() => stream(id) && stream(id) !== before, `the stream of ${id}`);
      if (more) s.connected(id, more);
      await b.settle();
    },
    /** The same ChatPane for another workspace, as the header's switch does it, or with its projects as they are `now`: not mounted anew. */
    mountWorkspace: (id, now = projects) => b.render(b.h(b.M.GatewayContext.Provider, { value: gateway ? { user: { username: "ada", role: "user" }, logout() {}, info: {} } : null },
      b.h(b.M.PromptProvider, null, b.h(b.M.ChatPane, { workspace: { id, name: "WS", path: "/w", createdAt: 1, projects: now } })))),
    mount: async () => {
      s.mountWorkspace("w1");
      await b.until(() => /Chat A/.test(text()) && /Chat B/.test(text()), "the chat list");
    },
    send: async (words) => {
      b.type(field(), words);
      await b.until(() => field().value === words, "the text in the field");
      field().closest("form").dispatchEvent(new b.w.Event("submit", { bubbles: true, cancelable: true }));
    },
    posts: (re) => b.calls.filter((c) => c.method !== "GET" && re.test(c.path)),
    file: (name) => new File(["x"], name, { type: "text/plain" }), // Node's: jsdom's knows no arrayBuffer()
    attach: (name) => {
      const input = b.doc.querySelector('form input[type="file"]');
      Object.defineProperty(input, "files", { configurable: true, value: [s.file(name)] });
      input.dispatchEvent(new b.w.Event("change", { bubbles: true }));
    },
    /** The names of the waiting attachments above the field. */
    waiting: () => [...b.doc.querySelectorAll('form button[title="Remove"]')].map((x) => x.parentElement.textContent.trim()),
  };
  prepare(b);
  await s.mount();
  return s;
}
/** Registers every case `[check, sabotage]` twice: as it is, and with the sabotage, which has to fail at a check, not at its anchor. A list of sabotages:
 *  with each of them alone. */
export function cases(test, assert, all) {
  const caught = (e) => e.code === "ERR_ASSERTION" || /^never happened/.test(e.message) || assert.fail(e);
  for (const [name, [check, sabotage]] of Object.entries(all)) {
    test(name, () => check());
    [sabotage].flat().forEach((one, i, { length }) => test(`counter-test ${length > 1 ? `${i + 1} ` : ""}${name}`, () => assert.rejects(check(one), caught)));
  }
}
export const run = (check, world) => async (replace) => { const s = await start(replace, typeof world === "function" ? world() : world); try { await check(s, s.b); } finally { await s.b.close(); } };
