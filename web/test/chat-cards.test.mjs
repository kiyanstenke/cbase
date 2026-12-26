// Things beside the field that lost what the person did or did what they did not ask for (fixtures/chat-bench.mjs, the real ChatPane):
//   (1) a question card a workflow waits for can be answered after a reload, also when the start of the run lies before the loaded rows: the
//       server names the open card with every "connected" (`openAsk`; server side: chat-stream-reconcile.test.js N4)
//   (2) "Paste text as an artifact": what was not stored (a failure, "no" to overwriting) stays in the form
//   (3) the letters of a chat's menu: alone, never with Cmd/Ctrl/Alt, and used up (no "r" in the rename field)
// Counter-tests: each sabotage (in memory, the code as it was) is caught by its check. Never hand a DOM element to `assert.equal`.
//
// Run:  node --test web/test/chat-cards.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { BUBBLES, cases, down, run, workflow } from "./fixtures/chat-bench.mjs";

const SIDEBAR = "components/chat/ChatRightSidebar.tsx", ROWS = "components/chat/ChatListRows.tsx";
const question = { requestId: "q1", questions: [{ question: "Which branch?", options: [{ label: "main" }, { label: "next" }] }] };

const openCard = run(async (s, b) => {
  s.add("A", "ask", JSON.stringify(question));
  s.add("A", "user", "what is the difference?");
  const option = () => b.button("main") ?? [...b.doc.querySelectorAll("[data-history-column] button")].find((x) => /^main/.test(x.textContent.trim()));
  const live = () => Boolean(option()) && !option().disabled && !/skipped/.test(s.column());
  await s.go("A", { workflow: workflow({ status: "waiting", pending: "agent_ask" }), openAsk: "q1" });
  await b.until(() => /Which branch/.test(s.column()), "the card");
  assert.ok(live(), "the run waits for a card nobody can click");
  s.connected("A", { workflow: null, openAsk: "" });
  await b.settle();
  assert.ok(!live(), "closed on the server: closed here");
  await s.go("B");
  await s.go("A", { workflow: workflow({ status: "waiting" }), openAsk: "q1" });
  assert.ok(live(), "from the cache too");
  s.connected("A", { workflow: null });
  await b.settle();
  assert.ok(!live(), "an older server does not name it: the rows decide, as before");
});

const NAME = /^\/api\/chats\/A\/artifacts\/upload\?path=notes\.md$/;
const pastedText = run(async (s, b) => {
  await s.go("A");
  b.click(await b.until(() => b.doc.querySelector('[data-bar-rail] button[aria-label^="Artifacts"]') ?? b.doc.querySelector('[data-bar-rail] button[title^="Artifacts"]'), "the section Artifacts"));
  b.click(await b.until(() => b.button("Paste text as an artifact"), "the button"));
  const title = () => b.doc.querySelector('[aria-label="Title of the artifact"]'), body = () => b.doc.querySelector('[aria-label="Content of the artifact"]');
  const save = async () => { b.click(await b.until(() => (b.button("Save")?.disabled === false ? b.button("Save") : null), "Save")); };
  await b.until(title, "the form");
  b.type(title(), "notes"); b.type(body(), "all of my notes");
  b.on("POST", NAME, () => down);
  await save();
  await b.until(() => /Upload failed/.test(s.column()), "the failure");
  await b.settle();
  assert.equal(body()?.value, "all of my notes", "the text is gone with a failed upload");
  b.on("POST", NAME, () => ({ status: 409, json: { error: "exists", exists: true, path: "notes.md" } }));
  await save();
  const no = await b.until(() => [...b.doc.querySelectorAll("[aria-modal] button")].find((x) => x.textContent === "Cancel"), "the question");
  b.click(no);
  await b.settle();
  assert.equal(body()?.value, "all of my notes", "the text is gone with a \"no\" to overwriting");
  assert.equal(title().value, "notes");
  b.on("POST", NAME, () => ({ path: "notes.md", name: "notes.md", size: 1, own: true }));
  await save();
  await b.until(() => !title(), "stored: the form closes");
});

const menuLetters = run(async (s, b) => {
  const row = await b.until(() => [...b.doc.querySelectorAll("span.block")].find((x) => x.textContent === "Chat A"), "the row");
  const openMenu = async () => { row.dispatchEvent(new b.w.MouseEvent("contextmenu", { bubbles: true, cancelable: true })); await b.until(() => b.button("Rename") ?? [...b.doc.querySelectorAll(".cb-pop button")].find((x) => /Rename/.test(x.textContent)), "the menu"); };
  const press = (key, more) => { const e = new b.w.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }); b.doc.body.dispatchEvent(e); return e; };
  b.on("PATCH", /^\/api\/chats\/A$/, () => ({ id: "A" }));
  b.on("POST", /^\/api\/chats\/A\/fork$/, () => ({ id: "B" }));
  await openMenu();
  for (const [key, more] of [["f", { metaKey: true }], ["p", { ctrlKey: true }], ["r", { metaKey: true }], ["d", { altKey: true }]]) {
    assert.equal(press(key, more).defaultPrevented, false, `${key} with a modifier is the browser's`);
  }
  await b.settle();
  assert.equal(s.posts(/chats\/A/).length, 0, "Cmd+F forked the chat");
  assert.ok(!b.doc.querySelector("[aria-modal]"), "nothing asks");
  assert.equal(press("r").defaultPrevented, true, "the same press would land in the field that opens");
  await b.until(() => b.doc.querySelector("[aria-modal] input"), "the rename field");
});

cases(test, assert, {
  "(1) the card a workflow waits for can be answered after a reload": [openCard, { [BUBBLES]: [["if (typeof evt.openAsk === \"string\")", "if (evt === null)"]] }],
  "(2) a text that was not stored stays in the form": [pastedText, { [SIDEBAR]: [["      stored = false;\n      addError(", "      addError("]] }],
  "(2) … also after a \"no\" to overwriting": [pastedText, { [SIDEBAR]: [["{ stored = false; continue; }", "continue;"]] }],
  "(3) a menu's letters are its own only without a modifier": [menuLetters, { [ROWS]: [["e.metaKey || e.ctrlKey || e.altKey ? undefined : ", ""]] }],
  "(3) … and are used up": [menuLetters, { [ROWS]: [["  e.preventDefault();\n  action();", "  action();"]] }],
});
