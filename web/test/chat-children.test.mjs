// Child chats on the web: what a chat an agent started has reported, on its row in the chat list, in the section "Child chats" of the
// right bar (the whole tree, the role of the open chat), on the card of a delivered report, and the setting `treeWakeNotice`. The REAL
// components run in jsdom (fixtures/component-bench.mjs), the bar inside the whole ChatPane (fixtures/chat-bench.mjs); the test answers
// for the server. Not proven here: how it looks.
//
// Counter-tests: every case runs once more with the sabotage that stands beside it (in memory) and has to fail at a check:
//   the row   a state without a sign gets one · the sign stays while the chat works · the tooltip without the report ·
//             no "Fork" in the menu of a Codex chat
//   the bar   a button for one chat · a chat without a family asked for · its first child overlooked · no family shown as "Loading" ·
//             a child overlooked that the list does not carry · an older server read as a failure · a failure without a button · "not read" shown as "none" ·
//             the level lost · every chat marked as the open one · the rows gone while the same tree is read · the click opens nothing ·
//             "Show more" opens the chat · no reading after the list, after a run, after a gap · a foreign run read as well
//   the role  a refusal closes the field · an archived chat offers it · the change not sent
//   the card  no state · the word of a line left as it came · an unknown word lost · an address in a title taken for the child's · the lines not taken apart · another kind taken apart · a line without an address lost
//   setting   an invalid number sent · a refused number kept · an older server shows the row
//
// Run:  node --test web/test/chat-children.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { bench, held } from "./fixtures/component-bench.mjs";
import { cases, down, run } from "./fixtures/chat-bench.mjs";

const FAMILY = "components/chat/chatFamily.ts", PANEL = "components/chat/ChatTreePanel.tsx", WORDS = "lib/chat-report.ts", API = "lib/api/chat-tree.ts",
  LIST = "components/chat/ChatListPane.tsx", ROWS = "components/chat/ChatListRows.tsx", CARD = "components/chat/AgentMessageCard.tsx", MESSAGE = "lib/agents-message.ts", SETTINGS = "components/settings/ChatSettings.tsx";

/** Never a node in an assertion itself: printing one walks the whole page. */
const none = (node, what) => assert.ok(!node, `there is one: ${what}`);
const report = (state, text = "", more = {}) => ({ state, text, refs: [], at: 5, ...more });
const member = (id, parentChatId = null, more = {}) => ({ id, title: `Chat ${id}`, parentChatId, depth: 0, state: "idle", report: null, role: "", provider: "claude", model: "m", branch: null, archived: false, updatedAt: 1, ...more });
const tree = (...members) => ({ rootId: members[0].id, members, wakes: 0, noticeAt: 30 });
const TREE = () => tree(member("A", null, { state: "running" }), member("B", "A", { report: report("done", "Page is built.") }), member("C", "B", { state: "waiting_for_human" }),
  member("D", "C", { report: report("blocked", "No key.") }), member("E", "A", { state: "parked" }),
  member("F", "A", { archived: true, report: report("done") }), member("G", "A"), member("H", "A", { state: "running", report: report("done", "Before.") }));
const chat = (id, more = {}) => ({ id, workspaceId: "w1", projectId: null, folderId: null, title: `Chat ${id}`, model: "claude-opus-5-6", permissionMode: "default", effort: "medium", provider: "claude",
  contextTokens: 0, goal: "", contextSummary: "", claudeSessionId: null, pinned: false, createdAt: 1, updatedAt: 1, ...more });

// ── The bar, inside the whole ChatPane ──────────────────────────────────────────────────────────
const TREE_OF = /^\/api\/chats\/(\w+)\/tree$/;
const button = (b) => b.doc.querySelector('[data-bar-section="children"]');
const rows = (b) => [...b.doc.querySelectorAll("[data-tree-member]")];
const reads = (b) => b.calls.filter((c) => c.method === "GET" && TREE_OF.test(c.path)).length;
const global = (b, evt) => b.stream("/api/events").emit(evt);
/** The chat list as the server has it from now on; back when the last of the rows is nested or listed as told. */
const family = async (b, ...chats) => {
  b.on("GET", /^\/api\/chats\?/, () => chats);
  await b.until(() => b.stream("/api/events"), "the event stream");
  global(b, { type: "chat_meta", chatId: chats[0].id });
  const last = chats.at(-1);
  await b.until(() => b.doc.querySelector(`[data-tooltip-row="${last.id}"][data-tree-depth="${last.parentChatId ? 1 : 0}"]`), "the new list");
};
/** Chat A open, its tree answered by `answer(id)`, the section open. */
const inBar = (answer, check) => run(async (s, b) => {
  b.on("GET", TREE_OF, (m) => answer(m[1]));
  await family(b, chat("A"), chat("B", { parentChatId: "A" }));
  await s.go("B");
  await s.go("A");
  await b.until(() => button(b), "the button of the section");
  b.click(button(b));
  await check(s, b);
});

const alone = run(async (s, b) => {
  b.on("GET", TREE_OF, (m) => tree(member(m[1])));
  await family(b, chat("A"), chat("B", { parentChatId: "A" })); // the child chat of a graph workflow: a parent, no tree
  await s.go("B");
  await b.until(() => reads(b) > 0, "the tree asked for");
  await b.settle();
  none(button(b), "a chat without a family has no section");
});
const older = run(async (s, b) => {
  b.on("GET", TREE_OF, () => ({ status: 404, json: { error: "not found" } }));
  await family(b, chat("A"), chat("B", { parentChatId: "A" }));
  await s.go("B");
  await b.until(() => reads(b) > 0, "the tree asked for");
  await b.settle();
  none(button(b), "an older server has no tree, and that is no failure");
});
const childless = run(async (s, b) => {
  b.on("GET", TREE_OF, () => down);
  await s.go("B");
  await s.go("A");
  await b.settle();
  assert.equal(reads(b), 0, "no request for a chat without a family");
  none(button(b), "also when a request would fail");
});
const first = inBar((id) => (id === "Z" ? tree(member("Z"), member("Y", "Z")) : TREE()), async (s, b) => {
  await b.until(() => rows(b).length === 8, "the rows of A");
  const others = [chat("A"), chat("B", { parentChatId: "A" })];
  await family(b, ...others, chat("Z"));
  b.click(b.doc.querySelector('[data-tooltip-row="Z"]'));
  await b.until(() => s.stream("Z"), "the stream of Z");
  await b.until(() => /has no child chats/.test(b.doc.body.textContent), "the sentence, without asking");
  none(button(b), "no button without a family");
  assert.ok(!b.calls.some((c) => c.path === "/api/chats/Z/tree"), "nothing asked");
  await family(b, ...others, chat("Z"), chat("Y", { parentChatId: "Z" }));
  await b.until(() => rows(b).length === 2 && button(b), "the section with the first child, the chat still open");
});
const archivedChild = run(async (_s, b) => {
  b.on("GET", TREE_OF, () => tree(member("A"), member("X", "A", { archived: true })));
  b.on("GET", /^\/api\/chats\/X$/, () => chat("X", { parentChatId: "A", archivedAt: 5, kind: "normal" }));
  b.w.dispatchEvent(new b.w.CustomEvent("cbase-open-chat", { detail: "X" }));
  await b.until(() => button(b), "the section of a chat the list does not carry");
});
let broken = true;
const failure = async (replace) => {
  broken = true;
  await inBar(() => (broken ? down : TREE()), async (_s, b) => {
    const told = await b.until(() => b.doc.querySelector('[data-unread="chat-tree"]'), "the reason");
    assert.match(told.textContent, /container is starting/);
    assert.doesNotMatch(b.doc.body.textContent, /has no child chats/, "not read is not none");
    broken = false;
    b.click([...told.querySelectorAll("button")].find((x) => x.textContent === "Try again"));
    await b.until(() => rows(b).length === 8, "the rows after another try");
    none(b.doc.querySelector('[data-unread="chat-tree"]'), "nothing expected here");
  })(replace);
};
const loading = async (replace) => {
  const late = held();
  await inBar((id) => (id === "A" ? TREE() : late.promise), async (s, b) => {
    await b.until(() => rows(b).length === 8, "the rows of A");
    b.on("GET", TREE_OF, () => late.promise);
    b.on("GET", /^\/api\/chats\?/, () => [chat("A"), chat("B", { parentChatId: "A" }), chat("Z"), chat("Y", { parentChatId: "Z" })]);
    global(b, { type: "chat_created", chatId: "Z" });
    await b.until(() => b.doc.querySelector('[data-tooltip-row="Z"]'), "a chat outside the tree");
    b.click(b.doc.querySelector('[data-tooltip-row="Z"]'));
    await b.until(() => s.stream("Z"), "the stream of Z");
    await b.settle();
    assert.equal(rows(b).length, 0, "the rows of another tree are gone");
    assert.doesNotMatch(b.doc.body.textContent, /has no child chats/, "nothing is claimed while the answer is on its way");
    assert.match(b.doc.querySelector("[data-bar-panel]").textContent, /Loading/);
    late.give(tree(member("Z")));
    await b.until(() => /has no child chats/.test(b.doc.body.textContent), "the sentence once it is known");
  })(replace);
};
const shown = inBar(TREE, async (_s, b) => {
  await b.until(() => rows(b).length === 8, "the rows");
  assert.deepEqual(rows(b).map((r) => [r.dataset.treeMember, r.style.marginLeft, r.querySelector("[data-tree-state]").textContent]),
    [["A", "", "Running"], ["B", "14px", "Done"], ["C", "28px", "Waiting for you"], ["D", "28px", "Blocked"], ["E", "14px", "At the limit"],
     ["F", "14px", "Archived"], ["G", "14px", "Idle"], ["H", "14px", "Running"]], "what it does now comes before what it reported");
  assert.deepEqual(rows(b).filter((r) => r.querySelector('[aria-current="true"]')).map((r) => r.dataset.treeMember), ["A"], "the open chat is marked");
  assert.equal(rows(b)[1].querySelector("[data-tree-report]").textContent, "Page is built.");
  none(b.button("Child chats").querySelector("[data-bar-badge]"), "no number on the button");
});
const opens = async (replace) => {
  let late = null;
  await inBar(() => late?.promise ?? TREE(), async (s, b) => {
    await b.until(() => rows(b).length === 8, "the rows");
    late = held();
    b.click(rows(b)[1].querySelector("button"));
    await b.until(() => s.stream("B"), "the stream of B");
    await b.settle();
    assert.deepEqual(rows(b).filter((r) => r.querySelector('[aria-current="true"]')).map((r) => r.dataset.treeMember), ["B"], "the same rows in every chat of the tree, at once");
    late.give(TREE());
  })(replace);
};
const long = async (replace) => {
  const text = "A long report. ".repeat(130);
  await inBar(() => tree(member("A"), member("B", "A", { report: report("done", text, { refs: ["docs/a.md"] }) }), member("C", "A", { report: report("done", "Short.") })), async (s, b) => {
    b.click(button(b)); // closed and opened again: measured with a layout (jsdom has none)
    const height = (n) => ({ configurable: true, get() { return this.textContent.length > 100 ? n : 10; } });
    Object.defineProperty(b.w.HTMLElement.prototype, "scrollHeight", height(400));
    Object.defineProperty(b.w.HTMLElement.prototype, "clientHeight", height(34));
    await b.until(() => rows(b).length === 3, "the rows");
    const [, one, two] = rows(b);
    assert.match(one.querySelector("[data-tree-report]").className, /line-clamp-2/);
    none(two.querySelector("[data-tree-more]"), "nothing hidden, no button");
    const before = s.stream("A");
    b.click(await b.until(() => one.querySelector("[data-tree-more]"), "Show more"));
    await b.until(() => !/line-clamp/.test(one.querySelector("[data-tree-report]").className), "the whole text");
    assert.equal(one.querySelector("[data-tree-report]").textContent, text);
    assert.equal(one.querySelector("[data-tree-refs]").textContent, "docs/a.md");
    await b.settle();
    assert.ok(s.stream("A") === before, "the chat did not change");
    assert.ok(!!rows(b)[0].querySelector('[aria-current="true"]'));
  })(replace);
};
/** What makes the section read again. The bundled readings (300 ms) are held back and let go by hand: each has one cause then. */
const again = (happens, more = true) => async (replace) => {
  const bundled = [], real = globalThis.setTimeout;
  globalThis.setTimeout = (f, ms, ...a) => (ms === 300 ? bundled.push(f) : real(f, ms, ...a));
  try {
    await inBar(TREE, async (_s, b) => {
      await b.until(() => rows(b).length === 8, "the rows");
      global(b, { type: "init", running: [] });
      await b.settle();
      bundled.length = 0;
      const before = reads(b);
      happens(b);
      if (more) {
        await b.until(() => bundled.length > 0, "a reading on its way");
        bundled.at(-1)();
        await b.until(() => reads(b) > before, "the tree read again");
      } else {
        await b.settle();
        assert.equal(bundled.length, 0, "nothing to read");
      }
    })(replace);
  } finally { globalThis.setTimeout = real; }
};
const list = again((b) => { b.on("GET", /^\/api\/chats\?/, () => [chat("A"), chat("B", { parentChatId: "A" })]); global(b, { type: "chat_meta", chatId: "B" }); });
const runs = again((b) => global(b, { type: "run", chatId: "C", running: true }));
const gap = again((b) => global(b, { type: "init", running: [] }));
const foreign = again((b) => global(b, { type: "run", chatId: "nobody", running: true }), false);

// ── The role ────────────────────────────────────────────────────────────────────────────────────
const role = async (replace) => {
  let own = "", refuse = true;
  await inBar(() => tree(member("A", null, { role: own }), member("B", "A")), async (_s, b) => {
    b.on("PATCH", /^\/api\/chats\/A$/, (_m, body) => { if (refuse) return down; own = body.role; return chat("A", { role: own }); });
    b.click(await b.until(() => b.button("Add role"), "Add role"));
    const box = await b.until(() => b.doc.querySelector("[data-chat-role] textarea"), "the field");
    assert.equal(box.maxLength, 2000);
    b.type(box, " You only review. ");
    b.click(b.button("Save"));
    await b.until(() => /The role was not saved: container is starting/.test(b.doc.querySelector("[data-chat-role]").textContent), "the reason");
    assert.equal(b.doc.querySelector("[data-chat-role] textarea").value, " You only review. ", "what was typed stays");
    refuse = false;
    b.click(b.button("Save"));
    await b.until(() => b.doc.querySelector("[data-chat-role-text]")?.textContent === "You only review.", "the role as stored");
    assert.deepEqual(b.calls.filter((c) => c.method === "PATCH").at(-1).body, { role: "You only review." });
    await b.settle();
    b.click(b.button("Edit"));
    b.type(await b.until(() => b.doc.querySelector("[data-chat-role] textarea"), "the field"), "");
    b.click(b.button("Save"));
    await b.until(() => b.button("Add role"), "no role any more");
    assert.equal(own, "");
  })(replace);
};

// ── Single components ───────────────────────────────────────────────────────────────────────────
const on = (entry, check) => async (replace) => { const b = await bench({ entry, replace }); try { await check(b, b.M); } finally { await b.close(); } };
const ARCHIVED = 'export { ChatTreePanel } from "@/components/chat/ChatTreePanel";';
const locked = on(ARCHIVED, async (b, M) => {
  const panel = (own) => b.render(b.h(M.ChatTreePanel, { t: (k) => k, chatId: "A", archived: true, tree: { value: [member("A", null, { role: own }), member("B", "A")], reason: "", byHand: false } }));
  panel("You only review.");
  await b.until(() => b.doc.querySelector("[data-chat-role-text]"), "the role");
  none(b.button("Edit"), "an archived chat is read-only");
  panel("");
  await b.until(() => !b.doc.querySelector("[data-chat-role]"), "nothing to add");
});

const ROW = 'export { ChatRow } from "@/components/chat/ChatListRows";';
const sign = on(ROW, async (b, M) => {
  const row = async (more, props = {}) => {
    b.render(b.h(M.ChatRow, { key: Math.random(), chat: chat("B", { parentChatId: "A", ...more }), active: false, running: false, unread: false, onOpen() {}, onMenu() {}, tooltip: {}, ...props }));
    await b.settle();
    return b.doc.querySelector("[data-row-report]");
  };
  for (const [state, word] of [["done", "Done"], ["blocked", "Blocked"], ["question", "Question"], ["error", "Error"]]) {
    const el = await row({ report: report(state, "Because.") });
    assert.equal(el?.dataset.rowReport, state);
    assert.equal(el.getAttribute("role"), "img");
    assert.equal(el.getAttribute("aria-label"), `${word}: Because.`);
    assert.equal(el.textContent, "", "a sign, no words and no number");
    assert.ok(b.doc.querySelector("span.block").compareDocumentPosition(el) & 4, "after the title: it starts where it always does");
  }
  assert.ok((await row({ report: report("done", "x".repeat(2000)) })).getAttribute("aria-label").length < 220, "a long text does not become a long name");
  for (const state of ["working", "stopped", "a state of tomorrow"]) none(await row({ report: report(state, "x") }), state);
  none(await row({ report: report("done") }, { running: true }), "running wins");
  assert.ok(b.doc.querySelector("[data-row-running]"));
  none(await row({}), "an older server sends no report");
  none(await row({ report: null }), "nothing expected here");
  none(await row({ report: report("done"), parentChatId: null }), "only on a child");
});
const tooltip = run(async (_s, b) => {
  b.on("GET", /^\/api\/chats\?/, () => [chat("A"), chat("B", { parentChatId: "A", report: report("blocked", "The key is missing.") })]);
  await b.until(() => b.stream("/api/events"), "the event stream");
  global(b, { type: "chat_meta", chatId: "B" });
  const row = await b.until(() => b.doc.querySelector("[data-row-report]")?.closest("[data-tooltip-row]"), "the sign");
  row.dispatchEvent(new b.w.MouseEvent("pointerover", { bubbles: true }));
  const text = await b.until(() => b.doc.querySelector("[data-tooltip-report]"), "the report in the tooltip of the row");
  assert.equal(text.textContent, "Blocked: The key is missing.");
});

/** Every provider can fork (the server hands the conversation over as text where a session cannot be branched off). */
const fork = run(async (_s, b) => {
  const PROVIDERS = ["claude", "codex", "openrouter"];
  b.on("GET", /^\/api\/chats\?/, () => PROVIDERS.map((p) => chat(`f-${p}`, { provider: p })));
  b.on("POST", /^\/api\/chats\/[\w-]+\/fork$/, () => chat("forked"));
  await b.until(() => b.stream("/api/events"), "the event stream");
  global(b, { type: "chat_meta", chatId: "f-codex" });
  const forks = () => b.calls.filter((c) => c.method === "POST" && /\/fork$/.test(c.path)).length;
  let n = 0;
  for (const p of PROVIDERS) {
    const row = await b.until(() => b.doc.querySelector(`[data-tooltip-row="f-${p}"]`), `the row of ${p}`);
    const menu = async () => {
      row.dispatchEvent(new b.w.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      return b.until(() => [...b.doc.querySelectorAll("button")].find((x) => /^Rename/.test(x.textContent.trim())), "the menu");
    };
    await menu();
    const item = [...b.doc.querySelectorAll("button")].find((x) => /^Fork/.test(x.textContent.trim()));
    assert.ok(item, `${p}: "Fork" in the menu`);
    b.click(item);
    n += 1;
    await b.until(() => forks() === n, `${p}: forked by click`);
    await menu();
    b.w.dispatchEvent(new b.w.KeyboardEvent("keydown", { key: "f", bubbles: true }));
    n += 1;
    await b.until(() => forks() === n, `${p}: forked by its key`);
  }
});

const MESSAGES = 'export { AgentMessageCard } from "@/components/chat/AgentMessageCard"; export { messageCard } from "@/lib/agents-message";';
const wrap = (head, body) => `<cbase-message ${head}>\n${body}\n</cbase-message>`;
const card = on(MESSAGES, async (b, M) => {
  const opened = [];
  b.w.addEventListener("cbase-open-chat", (e) => opened.push(e.detail));
  const show = async (text) => { b.render(b.h(M.AgentMessageCard, { key: Math.random(), message: M.messageCard(text) })); await b.settle(); return b.doc.querySelector("[data-agent-message]"); };
  const lines = (el) => [...el.querySelectorAll("[data-agent-message-line]")];

  let el = await show(wrap('from="Page" kind="report" address="chat:c-1" state="blocked"', "The **key** is missing, see (chat:c-9)."));
  assert.equal(el.querySelector("[data-agent-message-state]")?.textContent, "Blocked");
  assert.match(el.textContent, /Message from Page.*The key is missing, see \(chat:c-9\)\./s, "one child: otherwise the card as today");
  assert.equal(el.querySelector("strong")?.textContent, "key");
  b.click(el.querySelector("[data-agent-message-open]"));
  assert.deepEqual(opened.splice(0), ["c-1"]);

  // The form in which the server builds it: - "<title>" (chat:<id>) — <state>: <text>
  el = await show(wrap('from="2 child chats" kind="report" address=""', ["Two of your chats are done.", "- &quot;Page of chat:c-9&quot; (chat:c-1) — done: On (chat:c-8) · Branch: page",
    "- &quot;Mail&quot; (chat:c-2) — blocked: no key", "- &quot;Old&quot; (chat:c-4) — No report: it has stopped working.", "- &quot;New&quot; (chat:c-5) — constructor: soon", "That was all."].join("\n")));
  assert.deepEqual(lines(el).map((l) => [l.dataset.agentMessageLine, l.querySelector("span").textContent, l.querySelector("[data-agent-message-state]")?.dataset.agentMessageState]),
    [["", "Two of your chats are done.", undefined], ["c-1", '"Page of chat:c-9" — Done: On (chat:c-8) · Branch: page', "done"], ["c-2", '"Mail" — Blocked: no key', "blocked"],
      ["c-4", '"Old" — No report: it has stopped working.', undefined], ["c-5", '"New" — constructor: soon', undefined], ["", "That was all.", undefined]]);
  assert.match(el.textContent, /Message from 2 child chats/);
  b.click(lines(el)[2].querySelector("button"));
  assert.deepEqual(opened.splice(0), ["c-2"], "every line leads to its own chat");
  el = await show(wrap('from="2 child chats" kind="report"', "chat:c-3 done"));
  assert.deepEqual(lines(el).map((l) => l.dataset.agentMessageLine), ["c-3"], "an address without brackets");

  // Everything else stays the plain card, with its whole text.
  for (const [what, text, part] of [
    ["no address anywhere", wrap('from="X" kind="report"', "Something."), "Something."],
    ["a state of tomorrow", wrap('from="X" kind="report" address="chat:c-1" state="constructor"', "Something."), "Something."],
    ["no state", wrap('from="X" kind="report" address="chat:c-1"', "Something else."), "Something else."],
    ["another kind", wrap('from="X" kind="agent" state="done"', "Ask chat:c-1 about it."), "Ask chat:c-1 about it."],
    ["without an end", '<cbase-message from="X" kind="report" address="">\nchat:c-1 done', "chat:c-1 done"],
  ]) {
    el = await show(text);
    assert.ok(el, `${what}: a card`);
    assert.equal(lines(el).length, 0, what);
    none(el.querySelector("[data-agent-message-state]"), what);
    assert.ok(el.textContent.includes(part), `${what}: ${el.textContent}`);
  }
});

const PAGE = 'export { ChatSettings } from "@/components/settings/ChatSettings";';
const NOTICE = /^\/api\/tree-wake-notice$/;
const setting = on(PAGE, async (b, M) => {
  let refuse = false, first = true;
  b.on("GET", /^\/api\/chat-auto-archive$/, () => ({ enabled: false, days: 30 }));
  b.on("GET", NOTICE, () => { if (!first) return { treeWakeNotice: 30 }; first = false; return down; });
  b.on("PUT", NOTICE, (_m, body) => (refuse ? down : body));
  b.render(b.h(M.ChatSettings));
  const box = () => b.doc.querySelector("[data-tree-wake-notice] input");
  await b.until(() => /container is starting/.test(b.doc.body.textContent), "the reason");
  assert.equal(box().disabled, true, "locked until read");
  b.click(b.button("Try again"));
  await b.until(() => box().value === "30" && !box().disabled, "the number");
  const puts = () => b.calls.filter((c) => c.method === "PUT").map((c) => c.body);
  const enter = async (v) => { box().focus(); b.type(box(), v); await b.until(() => box().value === v, v); box().blur(); await b.settle(); };
  for (const v of ["501", "-1", "2.5", ""]) { await enter(v); assert.equal(box().value, "30", `"${v}" is taken back`); }
  assert.deepEqual(puts(), []);
  await enter("0");
  assert.deepEqual(puts(), [{ treeWakeNotice: 0 }], "0 = off is a value");
  assert.equal(box().value, "0");
  refuse = true;
  await enter("12");
  assert.equal(box().value, "0", "a refused number does not stay");
  assert.match(b.doc.body.textContent, /container is starting/);
});
const settingOlder = on(PAGE, async (b, M) => {
  b.on("GET", /^\/api\/chat-auto-archive$/, () => ({ enabled: false, days: 30 }));
  b.render(b.h(M.ChatSettings));
  await b.until(() => b.calls.some((c) => NOTICE.test(c.path)), "the setting asked for");
  await b.settle();
  none(b.doc.querySelector("[data-tree-wake-notice]"), "an older server does not have the row");
  assert.ok(b.doc.querySelector("[data-chat-auto-archive]"));
});

cases(test, assert, {
  "a row: the sign of four states, and of nothing else": [sign, { [WORDS]: [['r.state !== "stopped" ?', "true ?"]] }],
  "a row: running wins": [sign, { [WORDS]: [["if (running || !chat.parentChatId)", "if (!chat.parentChatId)"]] }],
  "a row: its menu forks a chat of every provider": [fork, { [ROWS]: [["label={t(\"Fork\")}", "label={chat.provider === \"codex\" ? \"\" : t(\"Fork\")}"]] }],
  "a row: the text in its tooltip": [tooltip, { [LIST]: [["report: rowReport(c, chatWorking(id, runningChats, workflowChats)),", ""]] }],
  "the bar: one chat alone has no section": [alone, { [FAMILY]: [["tree.value.length > 1", "tree.value.length > 0"]] }],
  "the bar: a chat without a family is not asked for": [childless, { [FAMILY]: [["row?.parentChatId || chats.some((c) => c.parentChatId === chatId) ? chatId : null", "chatId"]] }],
  "the bar: the first child brings the section": [first, { [FAMILY]: [["chats.some((c) => c.parentChatId === chatId)", "false"]] }],
  "the bar: no family is known without asking": [first, { [FAMILY]: [["(row ? NONE : null)", "null"]] }],
  "the bar: a child the list does not carry": [archivedChild, { [FAMILY]: [["row?.parentChatId ||", ""]] }],
  "the bar: an older server has no section": [older, { [API]: [["if (missing(e)) return [];", ""]] }],
  "the bar: a failure has its button and its reason": [failure, { [FAMILY]: [['tree.reason !== ""', "false"]] }],
  "the bar: not read is not none (failure)": [failure, { [PANEL]: [["const members = tree.value;", "const members = tree.value ?? [];"]] }],
  "the bar: not read is not none (on its way)": [loading, { [PANEL]: [["const members = tree.value;", "const members = tree.value ?? [];"]] }],
  "the bar: order, level, words, the open chat": [shown, { [PANEL]: [["depth={depth} chatId={chatId}", "depth={0} chatId={chatId}"]] }],
  "the bar: only the open chat is marked": [shown, { [PANEL]: [["const here = member.id === chatId;", "const here = true;"]] }],
  "the bar: a click opens the chat": [opens, { [PANEL]: [['new CustomEvent("cbase-open-chat", { detail: member.id })', 'new CustomEvent("x")']] }],
  "the bar: the rows stand while the same tree is read": [opens, { [FAMILY]: [["read.value ?? (read.old?.some((m) => m.id === chatId) ? read.old : null)", "read.value"]] }],
  "the bar: a long text whole, without opening the chat": [long, { [PANEL]: [["onClick={(e) => { e.stopPropagation(); setOpen(!open); }}", "onClick={() => setOpen(!open)}"]] }],
  "the bar: read again with the list": [list, { [FAMILY]: [["before.place === place) reload.nudge();", "before.place === place) void 0;"]] }],
  "the bar: read again when a member runs": [runs, { [FAMILY]: [['evt.type === "run" && members.length > 1', "false"]] }],
  "the bar: read again after a gap": [gap, { [FAMILY]: [["? !replayed :", "? false :"]] }],
  "the bar: a foreign run reads nothing": [foreign, { [FAMILY]: [[" && members.some((m) => m.id === evt.chatId)", ""]] }],
  "the role: what was typed survives a refusal": [role, { [PANEL]: [["setError)()) { onSaved(text); close(); }", "setError)() || true) { onSaved(text); close(); }"]] }],
  "the role: the change is sent": [role, { [PANEL]: [["patchChat(chatId, { role: text })", "patchChat(chatId, {})"]] }],
  "the role: an archived chat is read-only": [locked, { [PANEL]: [["{!locked && <button", "{<button"]] }],
  "the card: the address in brackets counts, not one in a title": [card, { [MESSAGE]: [["/\\s*\\(chat:([A-Za-z0-9_-]+)\\)/.exec(line) ??", ""]] }],
  "the card: the state of one child": [card, { [CARD]: [["<StateWord state={message.state} />", ""]] }],
  "the card: only a report has a state": [card, { [MESSAGE]: [["...(kind === REPORT_KIND && state ?", "...(state ?"]] }],
  "the card: the state of each line": [card, { [CARD]: [["<StateWord state={l.state} raw={l.state} />", "{l.state}"]] }],
  "the card: an unknown word stays": [card, { [CARD]: [[" raw={l.state} />", " />"]] }],
  "the card: one line per child": [card, { [CARD]: [["const lines = board ?? reportLines(message)", "const lines = (null as ReturnType<typeof reportLines>)"]] }],
  "the card: only a report is taken apart": [card, { [MESSAGE]: [["if (n.kind !== REPORT_KIND || chatOfAddress(n.address)) return null;", "if (chatOfAddress(n.address)) return null;"]] }],
  "the card: a line without an address is not lost": [card, { [MESSAGE]: [["else if (line.trim()) lines.push({ chatId: null, before: \"\", state: \"\", text: line });", ""]] }],
  "the setting: only a whole number from 0 to 500": [setting, { [SETTINGS]: [["|| n > TREE_WAKE_NOTICE.max", ""]] }],
  "the setting: a refused number goes back": [setting, { [SETTINGS]: [["setError)())) show(stored);", "setError)())) void 0;"]] }],
  "the setting: an older server has no row": [settingOlder, { [SETTINGS]: [["if (loaded && stored === null) return null;", ""]] }],
});
