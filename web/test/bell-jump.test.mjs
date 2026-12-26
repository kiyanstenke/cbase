// The bell at the top right (components/NotificationBell.tsx), mounted (fixtures/component-bench.mjs): a click on a notice leads to its chat
// from every page. Its sibling, the notice that slides in, is held by login-card.test.mjs (25).
//   (1) on a page outside Coding the address of the chat is loaded, with its workspace
//   (2) in Coding with ANOTHER workspace open too: the chat never opens inside the wrong one
//   (3) in its own workspace the page stays, the event opens the chat; a notice of old that names no workspace takes the event too
//   (1) (2) (3) a notice about an entry of the board leads to the chat in the same way, and names the entry
//   (4) the app: a tap in its notification center opens the chat in the chat's own workspace too (by source)
//   (5) the badge counts what is newer than the number seen, unless the backend counts anew (`seq` below it); behind the gateway each account
//       has its own number, and the one for all from before goes to the first
// Counter-tests: each sabotage (in memory) is caught by its check.
//
// Run:  node --test web/test/bell-jump.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { cases } from "./fixtures/chat-bench.mjs";
import { bench } from "./fixtures/component-bench.mjs";

const BELL = "components/NotificationBell.tsx", JUMP = "lib/chat-jump.ts";
const ENTRY = `export { NotificationBell } from "@/components/NotificationBell";
export { useDisplayedWorkspace } from "@/lib/active-scope";
export { GatewayContext } from "@/lib/gateway-user";`;

/** `shown`: the workspace the page shows. → where the click went: an address, or the event. */
const click = async (replace, { page, shown, notice }) => {
  const b = await bench({ entry: ENTRY, url: `http://localhost${page}`, replace: { ...replace, [JUMP]: [["window.location.href = codingChatAddress(", "(window as unknown as { went: string }).went = codingChatAddress("]] } });
  try {
    b.on("GET", /^\/api\/services\/events/, () => ({ events: [{ id: 1, at: 1, kind: "question", title: "A question", body: "Which one?", chatId: "c1", ...notice }] }));
    b.render(b.h(function Page() { b.M.useDisplayedWorkspace(shown, [{ id: "w1" }, { id: "w2" }]); return b.h(b.M.NotificationBell); }));
    b.click(await b.until(() => b.doc.querySelector("button"), "the bell"));
    const row = await b.until(() => [...b.doc.querySelectorAll("div")].reverse().find((x) => ["Open chat →", "Open on the board →"].includes(x.textContent)), "the notice");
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
const entry = { workspaceId: "w2", boardEntry: "b3" };
const toEntry = async (r) => {
  for (const [page, shown] of [["/apps/", "w2"], ["/workspaces/", "w1"]]) assert.deepEqual(await click(r, { page, shown, notice: entry }), { went: "/workspaces/?ws=w2&chat=c1&board=b3", event: null });
  assert.deepEqual(await click(r, { page: "/workspaces/", shown: "w2", notice: entry }), { went: null, event: "c1" });
};
const ofOld = async (r) => assert.deepEqual(await click(r, { page: "/workspaces/", shown: "w2", notice: {} }), { went: null, event: "c1" });

/** The badge with entries 1–2 of a backend that gave `seq` numbers, after entry `seen` was seen in this browser. */
const badge = (seen, seq, expected) => async (replace) => {
  const b = await bench({ entry: ENTRY, url: "http://localhost/workspaces/", replace });
  try {
    b.w.localStorage.setItem("cbase-notif-seen", String(seen));
    let asked = 0;
    b.on("GET", /^\/api\/services\/events/, () => { asked++; return { events: [1, 2].map((id) => ({ id, at: 1, kind: "up", title: `Entry ${id}`, body: "" })), ...(seq === null ? {} : { seq }) }; });
    b.render(b.h(b.M.NotificationBell));
    await b.until(() => asked > 0, "the first look");
    await b.settle();
    const bell = b.doc.querySelector("button");
    assert.equal(bell.textContent, expected);
    b.click(bell);
    await b.settle();
    assert.equal(b.doc.querySelector("button").textContent, "", "opened: everything is read");
    assert.equal(b.w.localStorage.getItem("cbase-notif-seen"), expected ? "2" : String(seen));
  } finally { await b.close(); }
};

/** Two accounts take turns in one browser, each with its own backend: ada's entries stand at 901, bob's at 2. */
const accounts = async (replace) => {
  const b = await bench({ entry: ENTRY, url: "http://localhost/workspaces/", replace });
  try {
    b.w.localStorage.setItem("cbase-notif-seen", "900"); // from before, ada's
    let top = 0, asked = 0;
    b.on("GET", /^\/api\/services\/events/, () => { asked++; return { events: [top - 1, top].map((id) => ({ id, at: 1, kind: "up", title: `Entry ${id}`, body: "" })), seq: top }; });
    const signedIn = async (username, highest) => {
      const before = asked;
      top = highest;
      b.render(b.h(b.M.GatewayContext.Provider, { key: username, value: { user: { username, role: "user" }, logout() {}, info: {} } }, b.h(b.M.NotificationBell)));
      await b.until(() => asked > before, "the first look");
      await b.settle();
      const bell = b.doc.querySelector("button"), badge = bell.textContent;
      b.click(bell);
      await b.settle();
      return badge;
    };
    assert.deepEqual([await signedIn("ada", 901), await signedIn("bob", 2), await signedIn("ada", 902), await signedIn("bob", 2)], ["1", "2", "1", ""]);
    assert.equal(b.w.localStorage.getItem("cbase-notif-seen"), null);
  } finally { await b.close(); }
};

const onlyTheEvent = { [BELL]: [["if (e.chatId && e.workspaceId) openCodingChat(e.chatId, e.workspaceId, { board: entry });\n                    else if", "if"]] };
cases(test, assert, {
  "(1) from another page": [elsewhere, onlyTheEvent],
  "(2) never inside another workspace": [wrongOne, onlyTheEvent],
  "(3) in its own workspace the page stays": [sameOne, { [BELL]: [["openCodingChat(e.chatId, e.workspaceId, {", "openCodingChat(e.chatId, `${e.workspaceId}x`, {"]] }],
  "(3) a notice without a workspace": [ofOld, { [BELL]: [["else if (e.chatId) {", "else if (false) {"]] }],
  "(1) (2) (3) a notice about an entry of the board": [toEntry, { [BELL]: [[", { board: entry }", ""]] }],
  "(5) another account's number hides nothing": [badge(900, 2, "2"), { [BELL]: [["d.seq < seenRef.current", "d.seq < 0"]] }],
  "(5) … the own number still counts": [badge(1, 2, "1"), { [BELL]: [["d.seq < seenRef.current", "d.seq > seenRef.current"]] }],
  "(5) … and an older server that names none says nothing": [badge(900, null, ""), { [BELL]: [['typeof d.seq === "number" && d.seq < seenRef.current', "(d.seq ?? 0) < seenRef.current"]] }],
  "(5) … and each account keeps its own": [accounts, { [BELL]: [["account ? `${SEEN_KEY}:${account}` : SEEN_KEY", "SEEN_KEY"]] }],
  "(5) … the old number goes to the first alone": [accounts, { [BELL]: [["      localStorage.removeItem(SEEN_KEY);\n", ""]] }],
});

test("(4) the app opens the chat of a notice in its own workspace", () => {
  const swift = (f) => fs.readFileSync(new URL(`../../mobile/CbaseMobile/${f}`, import.meta.url), "utf8");
  const tap = (s) => {
    const at = s.indexOf("if let chatId = event.chatId, !chatId.isEmpty {"), end = s.indexOf("} label:", at);
    assert.ok(at > 0 && end > at, "the tap on a notice; adjust this anchor");
    const body = s.slice(at, end);
    return /await state\.openOtherChat\(chatId\)/.test(body) && !/state\.openChat\(/.test(body);
  };
  const view = swift("Shell/NotificationsView.swift");
  assert.ok(tap(view));
  assert.ok(!tap(view.replace("Task { await state.openOtherChat(chatId) }", "state.openChat(chatId)")), "the old form is seen");
  assert.match(swift("Chat/AgentMessageCard.swift"), /func openOtherChat\([\s\S]*?await openCodingChat\(chatId, workspaceId: chat\.workspaceId, projectId: chat\.projectId \?\? ""\)/);
});
