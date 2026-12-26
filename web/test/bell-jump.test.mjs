// The bell at the top right (components/NotificationBell.tsx), mounted (fixtures/component-bench.mjs): a click on a notice leads to its chat
// from every page. Its sibling, the notice that slides in, is held by login-card.test.mjs (25).
//   (1) on a page outside Coding the address of the chat is loaded, with its workspace
//   (2) in Coding with ANOTHER workspace open too: the chat never opens inside the wrong one
//   (3) in its own workspace the page stays, the event opens the chat; a notice of old that names no workspace takes the event too
// Counter-tests: each sabotage (in memory) is caught by its check.
//
// Run:  node --test web/test/bell-jump.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases } from "./fixtures/chat-bench.mjs";
import { bench } from "./fixtures/component-bench.mjs";

const BELL = "components/NotificationBell.tsx", JUMP = "lib/chat-jump.ts";
const ENTRY = `export { NotificationBell } from "@/components/NotificationBell";
export { useDisplayedWorkspace } from "@/lib/active-scope";`;

/** `shown`: the workspace the page shows. → where the click went: an address, or the event. */
const click = async (replace, { page, shown, notice }) => {
  const b = await bench({ entry: ENTRY, url: `http://localhost${page}`, replace: { ...replace, [JUMP]: [["window.location.href = `", "(window as unknown as { went: string }).went = `"]] } });
  try {
    b.on("GET", /^\/api\/services\/events/, () => ({ events: [{ id: 1, at: 1, kind: "question", title: "A question", body: "Which one?", chatId: "c1", ...notice }] }));
    b.render(b.h(function Page() { b.M.useDisplayedWorkspace(shown, [{ id: "w1" }, { id: "w2" }]); return b.h(b.M.NotificationBell); }));
    b.click(await b.until(() => b.doc.querySelector("button"), "the bell"));
    const row = await b.until(() => [...b.doc.querySelectorAll("div")].reverse().find((x) => x.textContent === "Open chat →"), "the notice");
    let event = null;
    b.w.addEventListener("cbase-open-chat", (e) => { event = e.detail; });
    b.click(row);
    await b.settle();
    assert.ok(!/Which one/.test(b.doc.body.textContent), "the list closes");
    return { went: b.w.went ?? null, event };
  } finally { await b.close(); }
};
const elsewhere = async (r) => assert.deepEqual(await click(r, { page: "/apps/", shown: "w2", notice: { workspaceId: "w2" } }), { went: "/workspaces/?ws=w2&chat=c1", event: null });
const wrongOne = async (r) => assert.deepEqual(await click(r, { page: "/workspaces/", shown: "w1", notice: { workspaceId: "w2" } }), { went: "/workspaces/?ws=w2&chat=c1", event: null });
const sameOne = async (r) => assert.deepEqual(await click(r, { page: "/workspaces/", shown: "w2", notice: { workspaceId: "w2" } }), { went: null, event: "c1" });
const ofOld = async (r) => assert.deepEqual(await click(r, { page: "/workspaces/", shown: "w2", notice: {} }), { went: null, event: "c1" });

const onlyTheEvent = { [BELL]: [["if (e.chatId && e.workspaceId) openCodingChat(e.chatId, e.workspaceId);\n                    else if", "if"]] };
cases(test, assert, {
  "(1) from another page": [elsewhere, onlyTheEvent],
  "(2) never inside another workspace": [wrongOne, onlyTheEvent],
  "(3) in its own workspace the page stays": [sameOne, { [BELL]: [["openCodingChat(e.chatId, e.workspaceId);", "openCodingChat(e.chatId, `${e.workspaceId}x`);"]] }],
  "(3) a notice without a workspace": [ofOld, { [BELL]: [["else if (e.chatId) window.dispatchEvent", "else if (false) window.dispatchEvent"]] }],
});
