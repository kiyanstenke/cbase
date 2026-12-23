// Older page and live history: the history window loads older pages (`loadOlder`, chat/chatCache.ts), when scrolling up and BY ITSELF as
// long as the bubbles do not fill the scroll area (chat/chatOlder.ts). A page that arrived while a turn was running rebuilt the history
// from the cache entry, which holds the rows of the last LOAD: the message just sent and the turn's tools came live and were not in it.
// Now the page is put before what stands there.
//
// What runs is the REAL hook with the REAL reducer (fixtures/history-hook.mjs). Counter-test: built in.
//
// Run:  node --test web/test/window-live.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { historyHook } from "./fixtures/history-hook.mjs";

const CHAT = "c-orbit";
const tool = (id, tid, ts) => ({ id, role: "tool", text: JSON.stringify({ name: "Bash", detail: "echo", id: tid, input: { command: "echo" }, parent: null }), ts });
const result = (id, tid, ts) => ({ id, role: "tool_result", text: JSON.stringify({ id: tid, result: "ok", isError: false }), ts });
// Older page (before row 10), the window on opening (from 10), then the turn the user just starts (from 20).
const OLDER = [{ id: 1, role: "user", text: "first question", ts: 1 }, { id: 2, role: "assistant", text: "first answer", ts: 2 }];
const WINDOW = [{ id: 10, role: "user", text: "/status", ts: 10 }, tool(11, "t11", 11), result(12, "t11", 12), { id: 13, role: "assistant", text: "Scan running.", ts: 13 }];
const TURN = [{ id: 20, role: "user", text: "/status", ts: 20 }, tool(21, "t21", 21), result(22, "t21", 22)];

/** An in-memory server: the written rows, the window (`before`/`from`) and the delta; contract like server chats/log-window.js. */
function server(H) {
  const s = { rows: [...OLDER, ...WINDOW], open: 0 };
  H.serve(async (p) => {
    s.open++;
    try { await Promise.resolve(); } finally { s.open--; }
    const u = new URL(p, "http://x"), state = { total: s.rows.length, lastId: s.rows.at(-1).id };
    if (u.pathname.endsWith("/log/delta")) return { ...state, rows: s.rows.filter((r) => r.id > Number(u.searchParams.get("since"))) };
    if (!u.pathname.endsWith("/log")) return null;
    const before = Number(u.searchParams.get("before")) || Infinity;
    const rows = s.rows.filter((r) => r.id < before && (before !== Infinity || r.id >= 10));
    return { ...state, older: rows[0].id > 1, rows };
  });
  return s;
}
/** The chat opened on its window. `until`: render until `p` is done and nothing is on the way (the state, not a number of ticks). */
async function opened(H, s) {
  const c = H.chat(CHAT);
  c.until = async (p) => { let over = false; p.finally(() => { over = true; }); do { c.render(); await new Promise((f) => setImmediate(f)); } while (!over || s.open || c.queue.length); };
  await c.until(c.hook.loadChat(CHAT));
  return c;
}
const userTexts = (bs) => bs.filter((b) => b.role === "user").map((b) => b.blocks[0].text);

async function midTurn(replace) {
  const H = await historyHook(replace), s = server(H), c = await opened(H, s);
  // The user sends: the server writes the rows, the stream reports them (user_message, run_started, a tool).
  s.rows.push(...TURN);
  c.event({ type: "harness", subtype: "user_message", text: "/status", attachments: [] });
  c.event({ type: "harness", subtype: "run_started" });
  c.event({ type: "assistant", message: { content: [{ type: "tool_use", id: "t21", name: "Bash", input: { command: "echo" } }] } });
  c.event({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t21", content: "ok", is_error: false }] } });
  c.render();
  assert.deepEqual(userTexts(c.state), ["/status", "/status"], "before the older page: the sent message is there live");
  await c.until(c.hook.loadOlder());
  assert.deepEqual(userTexts(c.state), ["first question", "/status", "/status"], "the older page is in front, the sent message stays");
  const last = c.state.at(-1);
  assert.equal(last.role, "assistant", "the answer of the running turn is at the end");
  assert.ok(last.blocks.some((bl) => bl.kind === "tool" && bl.id === "t21"), "… including the tool that came live");
}
test("older page in the middle of a turn: the message just sent and the live tools stay", () => midTurn());
test("counter-test: a page that rebuilds the history from the entry loses them", () => assert.rejects(
  midTurn({ "components/chat/chatCache": [["setBubbles((prev) => olderBefore(prev, all, page));", "setBubbles(() => buildBubbles(rows));"]] }), { code: "ERR_ASSERTION" }));

test("older page without a run: the same bubbles as the window in one piece", async () => {
  const H = await historyHook(), c = await opened(H, server(H));
  await c.until(c.hook.loadOlder());
  assert.deepEqual(c.state.map((b) => b.role), H.buildBubbles([...OLDER, ...WINDOW]).map((b) => b.role));
  assert.equal(c.hook.windowOf(CHAT).older, false, "the chat's first row is loaded");
});
