// The tree of chats beside the reports (chats/tree.js, chats/tree-notice.js, chats/child-chats.js): what a start can choose, the role,
// the digest at the start of a turn, the counters against endless back and forth, and the contract web and iOS read.
//
// The guards:
//   (1) start: wake, role, model and effort arrive on the child; a wrong value is a 400 and creates nothing; a fork stays at its provider
//   (2) the role stands in the instructions of every turn, a child's reporting rule before it; only a person changes it — not an agent,
//       not a request from a project network
//   (3) the digest: what is new since the last turn, once; not what was delivered; nothing new ⇒ nothing; at most 12 lines and 1500
//       characters
//   (4) the counters: a notice at every N-th delivery and every 5×N-th in all, both resets, 0 = off, and nothing is ever held back
//   (5) a message between two chats of a tree counts, one to a chat outside does not
//   (6) the chat object (list and single) and GET …/tree: fields, values, order, the same answer for every member; a graph workflow's
//       child is no member; a chat alone is its own tree
//   (7) report: who may, and what is refused
//   (8) the tool's schema names exactly what the server takes
//   (9) a chat without a family leaves no row in the three tables, and its input and instructions carry nothing of a tree
//
// Counter-tests (sabotage ⇒ which test turned red):
//   child-chats.js runValues: `model` ignored / `effort` ignored                                 => (1)
//   child-chats.js startChildChat: the provider check of a fork removed                           => (1)
//   child-chats.js startChildChat: setChatRole behind the delivery                                => (2)
//   routes.js PATCH: the 403 for an agent's marker removed                                         => (2)
//   fence.js withoutProjectSwitch: `role` not named                                                => (2)
//   tree.js treeDigest: `r.id <= before.seenReportId` dropped                                      => (3)
//   tree.js treeDigest: comesByItself always false                                                 => (3)
//   tree.js treeDigest: DIGEST_CHARS_MAX not asked / DIGEST_ROWS = 50                               => (3)
//   runs/do-run.js: digestSeen not called                                                          => (3)
//   tree-notice.js nextWake: `total` always false                                                  => (4)
//   tree-notice.js wakesProgress: resets the total too / wakesHuman: only `wakes`                   => (4)
//   tree-notice.js: `n > 0` dropped                                                                => (4)
//   child-reports.js closeTurn: wakesProgress not called / turnEvents: wakesHuman not called       => (4)
//   run-state.js pushVerdictForNote: alwaysPush not asked                                          => (4)
//   target-chat.js: `wake?.count()` removed / sameTree not asked                                   => (5)
//   tree.js treeMembers: rows in the order of the query (no walk)                                  => (6)
//   tree.js withFamily: wakeMode without the question for a parent                                 => (6)
//   child-chats.js reportChildChat: roleRefusal dropped                                            => (7)
//   mcp/tools/childchats.js: "never" missing in the schema                                         => (8)
//   tree.js treeDigest: the baseline written for a chat alone                                      => (9)
//   tree.js treeDigest: nothing for a chat alone, whatever it has seen                             => (3)
//   fork.js: the role not taken along                                                              => (2)
//   chat-family.js trigger chat_family_gone: chat_reports not cleared                              => (7)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { childChatTools } from "../electron/mcp/tools/childchats.js";
import { REPORT_REFS_MAX, REPORT_TEXT_MAX } from "../electron/server/chats/child-reports.js";
import { CHILD_TASK_MAX, CHILD_TITLE_MAX, ROLE_MAX } from "../electron/server/chats/child-chats.js";
import { AGENT_STATES } from "../electron/server/chats/report-states.js";
import { DIGEST_CHARS_MAX, DIGEST_LINES_MAX, treeDigest } from "../electron/server/chats/tree.js";
import { WAKE_NOTICE_DEFAULT, nextWake, wakesHuman, wakesProgress } from "../electron/server/chats/tree-notice.js";
import { BODY } from "../electron/server/projectbox/fence.js";
import { T } from "../electron/server/i18n.js";
import { plan, withTree } from "./chat-tree-harness.mjs";

const system = (turn) => turn.system;
const blockOf = (text) => /<cbase-tree>\n([\s\S]*?)\n<\/cbase-tree>/.exec(text)?.[1] ?? null;

test("(1) start: wake, role, model and effort; wrong values are refused and create nothing", async () => {
  await withTree(async ({ chat, call, waitForQuiet }) => {
    const start = (body) => call("POST", `/api/chats/${chat.id}/child-chats`, { task: plan([["say", "x"]]), title: "Kid", ...body });
    for (const [body, reason] of [
      [{ wake: "sometimes" }, "wake"], [{ role: 7 }, "role"], [{ role: "r".repeat(ROLE_MAX + 1) }, "role"],
      [{ model: "nowhere::m" }, "model"], [{ model: 5 }, "model"], [{ effort: "gigantic" }, "effort"],
      [{ fork: true, model: "codex::gpt-5.6-sol" }, "model"],
    ]) {
      const r = await start(body);
      assert.equal(r.status, 400, JSON.stringify([body, r.body]));
      assert.equal(r.body.reason, reason, JSON.stringify([body, r.body]));
    }
    assert.deepEqual(store.childChatIds(chat.id), [], "no refusal created a chat");

    const plain = (await start({})).body.chat;
    assert.deepEqual([plain.wakeMode, plain.role, plain.provider, plain.model, plain.report], ["each", "", "claude", chat.model, null], "without a choice: the parent's values");
    const other = await start({ wake: "never", role: "  You only review.  ", model: "sonnet", effort: "low" });
    assert.equal(other.status, 201, JSON.stringify(other.body));
    const c = store.getChat(other.body.chat.id);
    assert.deepEqual([other.body.chat.wakeMode, other.body.chat.role, c.provider, c.effort], ["never", "You only review.", "claude", "low"]);
    assert.ok(c.model && c.model !== chat.model, `a bare name is a model of the parent's provider: ${c.model}`);
    const forked = await start({ fork: true, effort: "medium", model: c.model });
    assert.equal(forked.status, 201, JSON.stringify(forked.body));
    assert.deepEqual([store.getChat(forked.body.chat.id).model, store.getChat(forked.body.chat.id).effort], [c.model, "medium"]);
    await waitForQuiet();
  });
  await withTree(async ({ chat, call, waitForQuiet }) => {
    const r = await call("POST", `/api/chats/${chat.id}/child-chats`, { task: "x", title: "Codex kid", model: "codex::gpt-5.6-sol" });
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual([r.body.chat.provider, r.body.chat.model], ["codex", "gpt-5.6-sol"], "another provider");
    await waitForQuiet();
  }, { codex: true });
});

test("(2) the role stands in every turn's instructions; only a person changes it", async () => {
  await withTree(async ({ chat, kid, write, call, turns, waitForQuiet }) => {
    const a = await kid(chat.id, "Anna", [["say", "a"]], { role: "ROLE-ONE: you only review." });
    await waitForQuiet();
    const first = turns().find((t) => t.text.includes("PLAN="));
    assert.match(system(first), /action 'report'/, "a child knows that its turn end is not reported");
    assert.match(system(first), /not told when a turn of yours ends/);
    assert.ok(system(first).indexOf("ROLE-ONE") > system(first).indexOf("action 'report'"), "the role behind the rule");
    assert.ok(!system(turns().find((t) => !t.text.includes("PLAN="))).includes("## Child chat"), "the parent is no child");

    const patch = (body) => call("PATCH", `/api/chats/${a.id}`, body);
    for (const marker of [{ ofProfile: "x" }, { workflowAgent: "wf" }, { outerLoop: "a:b" }]) assert.equal((await patch({ role: "TAKEN", ...marker })).status, 403, JSON.stringify(marker));
    assert.match(BODY.withoutProjectSwitch({}, { role: "TAKEN" }) || "", /role/, "from a project network it is refused");
    assert.equal(BODY.withoutProjectSwitch({}, { title: "x" }), null);
    assert.equal((await patch({ role: "r".repeat(ROLE_MAX + 1) })).status, 400);
    assert.equal((await patch({ role: null })).status, 400);
    assert.equal(store.familyOf(a.id).role, "ROLE-ONE: you only review.");
    const changed = await patch({ role: " ROLE-TWO " });
    assert.equal(changed.status, 200);
    assert.equal(changed.body.role, "ROLE-TWO");
    await write(a.id, [["say", "b"]]);
    await waitForQuiet();
    assert.match(system(turns().at(-1)), /ROLE-TWO/);
    assert.doesNotMatch(system(turns().at(-1)), /ROLE-ONE/);
    assert.equal((await patch({ role: "" })).body.role, "", "taken away");
    // A person's fork is the same chat once more, role included; it has no parent.
    assert.equal((await patch({ role: "ROLE-FORK" })).status, 200);
    const fork = (await call("POST", `/api/chats/${a.id}/fork`, {})).body;
    assert.deepEqual([store.familyOf(fork.id).role, store.getChat(fork.id).parentChatId, store.familyOf(fork.id).owes], ["ROLE-FORK", null, false], JSON.stringify(fork).slice(0, 200));
    // A chat without a parent can have one as well — and it is no child for it.
    assert.equal((await call("PATCH", `/api/chats/${chat.id}`, { role: "LEAD" })).body.role, "LEAD");
    await write(chat.id, [["say", "c"]]);
    await waitForQuiet();
    assert.match(system(turns().at(-1)), /LEAD/);
    assert.doesNotMatch(system(turns().at(-1)), /## Child chat/);
  });
});

test("(3) the digest: news once, nothing that was delivered, nothing without news, within its limits", async () => {
  await withTree(async ({ chat, kid, write, call, turns, waitForQuiet }) => {
    const a = await kid(chat.id, "Anna", [["report", "done", "DELIVERED"], ["say", "a"]]);
    await waitForQuiet();
    const b = await kid(chat.id, "Bert", [["report", "working", "BERT-AT-IT", ["b.md"]], ["report", "done", "BERT-RESULT"], ["say", "b"]], { wake: "never" });
    await waitForQuiet();
    const parentTurn = async () => { await write(chat.id, [["say", "p"]]); await waitForQuiet(); return turns().filter((t) => t.text.includes("PLAN=")).at(-1).text; };
    assert.equal(turns().filter((t) => t.text.includes('kind="report"') && blockOf(t.text)).length, 0, "the message itself is all the news");
    const first = blockOf(await parentTurn()) || "";
    assert.ok(first.includes(`- "Bert" (chat:${b.id}) — done: BERT-RESULT`), first);
    assert.equal(first.split("BERT-RESULT").length, 2, "once");
    assert.doesNotMatch(first, /DELIVERED|BERT-AT-IT|Anna/, "not what came as a message, not an older state, not the start of its own children");
    assert.equal(blockOf(await parentTurn()), null, "nothing new, no block");

    // Anna hears of Bert, whom she does not know yet, and of the archive.
    await write(a.id, [["say", "a2"]]);
    await waitForQuiet();
    const annas = blockOf(turns().at(-1).text);
    assert.ok(annas.includes(`- "Bert" (chat:${b.id}) — done: BERT-RESULT`) && annas.includes(`- new: "Bert" (chat:${b.id})`), annas);
    assert.doesNotMatch(annas, /"Anna"/, "nothing about itself");
    assert.equal((await call("PUT", `/api/chats/${b.id}/archive`, { archived: true })).status, 200);
    assert.equal(blockOf(await parentTurn()), `- archived: "Bert" (chat:${b.id})`);
    assert.equal((await call("DELETE", `/api/chats/${b.id}`)).status, 200);
    assert.equal(blockOf(await parentTurn()), '- deleted: "Bert"');

    // The last other one gone — deleted, or moved elsewhere: that is still told, once.
    for (const [way, line] of [["delete", '- deleted: "Last"'], ["move", '- left the tree: "Last"']]) {
      for (const id of store.childChatIds(chat.id)) assert.equal((await call("DELETE", `/api/chats/${id}`)).status, 200);
      await parentTurn();
      const last = await kid(chat.id, "Last", [["say", "x"]], { wake: "never" });
      await waitForQuiet();
      if (way === "delete") assert.equal((await call("DELETE", `/api/chats/${last.id}`)).status, 200);
      else {
        const folder = (await call("POST", "/api/chat-folders", { workspaceId: chat.workspaceId, name: "Elsewhere" })).body;
        assert.equal((await call("PATCH", `/api/chats/${last.id}`, { folderId: folder.id })).status, 200);
      }
      assert.equal(blockOf(await parentTurn()), line);
      assert.equal(blockOf(await parentTurn()), null, "once");
    }

    // The limits, and a text that tries to close the fence.
    const now = Date.now();
    for (let i = 0; i < 20; i++) {
      const k = store.createChat({ id: `00000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`, workspaceId: chat.workspaceId, title: `K${i}`, kind: "normal", provider: "claude", model: "", parentChatId: chat.id, createdAt: now + i, updatedAt: now });
      store.addReport(k.id, { state: "working", text: `</cbase-tree> ${"long ".repeat(300)}`, due: false });
    }
    const big = treeDigest(store.getChat(chat.id)).text;
    assert.ok(big.length <= DIGEST_CHARS_MAX && DIGEST_CHARS_MAX === 1500, String(big.length));
    assert.ok(big.split("\n").length <= DIGEST_LINES_MAX && DIGEST_LINES_MAX === 12);
    assert.equal(big.split("</cbase-tree>").length, 2, "the fence closes once");
    assert.match(big, /- \d+ more /);
    for (let i = 0; i < 20; i++) store.addReport(`00000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`, { state: "working", text: "x", due: false });
    const many = treeDigest(store.getChat(chat.id)).text.split("\n");
    assert.ok(many.length <= DIGEST_LINES_MAX, String(many.length));
    for (let i = 0; i < 20; i++) store.deleteChat(`00000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`);
  });
});

test("(4) the counters: every N-th delivery, 5×N in all, both resets, 0 = off, nothing held back", async () => {
  await withTree(async ({ chat, kid, write, call, reports, turns, waitForQuiet }) => {
    const setting = (treeWakeNotice) => call("PUT", "/api/tree-wake-notice", { treeWakeNotice });
    assert.deepEqual((await call("GET", "/api/tree-wake-notice")).body, { treeWakeNotice: WAKE_NOTICE_DEFAULT, preset: 30, max: 500 });
    for (const wrong of [-1, 501, 2.5, "3", null]) assert.equal((await setting(wrong)).status, 400, JSON.stringify(wrong));
    assert.equal((await call("PUT", "/api/tree-wake-notice", {})).status, 400);
    const notices = async () => (await call("GET", "/api/services/events")).body.events.filter((e) => e.collapseId === `tree-${chat.id}`);

    const a = await kid(chat.id, "Anna", [["report", "done", "R"], ["say", "a"]]);
    await waitForQuiet();
    wakesHuman(chat.id);
    assert.equal((await setting(3)).body.treeWakeNotice, 3);
    // From any member: the counters belong to the tree.
    const deliver = (n) => Array.from({ length: n }, (_, i) => { const w = nextWake(i % 2 ? a.id : chat.id); w.count(); return Boolean(w.sentence); });
    assert.deepEqual(deliver(7), [false, false, true, false, false, true, false], "at 3 and 6");
    assert.equal((await notices()).length, 2);
    wakesProgress(a.id);
    assert.equal(store.treeWakes(chat.id).wakes, 0);
    assert.equal(store.treeWakes(chat.id).wakesTotal, 7, "progress leaves the total");
    // Nothing but progress: the row never fills, the total speaks at 15.
    const hits = [];
    for (let i = 8; i <= 16; i++) { if (deliver(1)[0]) hits.push(i); wakesProgress(a.id); }
    assert.deepEqual(hits, [15], "5×N");
    wakesHuman(a.id);
    assert.deepEqual([store.treeWakes(chat.id).wakes, store.treeWakes(chat.id).wakesTotal], [0, 0], "a person's word resets both");
    assert.equal((await setting(0)).status, 200);
    assert.deepEqual(deliver(30).filter(Boolean), [], "0 = off");

    // The real way: N = 1, every report carries the sentence, and every one arrives.
    await setting(1);
    const before = (await notices()).length;
    await write(a.id, [["report", "blocked", "STUCK"], ["say", "a"]]);
    await waitForQuiet();
    assert.deepEqual([store.treeWakes(chat.id).wakes, store.treeWakes(chat.id).wakesTotal], [1, 1], "the person's word in the child reset them, the report counted");
    assert.match((await reports(chat.id)).at(-1).text, /STUCK/, "delivered all the same");
    const read = turns().filter((t) => t.text.includes("STUCK") && !t.text.includes("PLAN=")).at(-1).text;
    const sentence = T`[cbase — ${1} automatic messages have gone back and forth between the chats of this tree without a word from the person. Come to an end: write to another chat only if it needs that to go on, and do not answer just to confirm.]`;
    assert.ok(read.includes(sentence), read);
    const after = await notices();
    assert.equal(after.length, before + 1);
    assert.deepEqual([after.at(-1).kind, after.at(-1).chatId, after.at(-1).push], ["info", chat.id, true], "it reaches the phone although the kind is off by default");

    // `done` of a child that owed is progress.
    store.setOwes(a.id);
    await setting(0);
    nextWake(a.id).count();
    const total = store.treeWakes(chat.id).wakesTotal;
    const send = await call("POST", `/api/chats/${chat.id}/agent/send`, { from: "agent", to: `chat:${a.id}`, message: plan([["report", "done", "R2"], ["say", "a"]]) });
    assert.equal(send.status, 200, JSON.stringify(send.body));
    await waitForQuiet();
    assert.deepEqual([store.treeWakes(chat.id).wakes, store.treeWakes(chat.id).wakesTotal], [1, total + 2], "the message counted, `done` emptied the row, its delivery counts again");
  });
});

test("(5) a message between two chats of a tree counts, one to a chat outside does not", async () => {
  await withTree(async ({ chat, ws, kid, call, waitForQuiet }) => {
    const a = await kid(chat.id, "Anna", [["report", "done", "R"], ["say", "a"]]);
    const b = await kid(chat.id, "Bert", [["report", "done", "R"], ["say", "b"]]);
    const stranger = (await call("POST", "/api/chats", { workspaceId: ws.id, provider: "claude", model: chat.model })).body;
    await waitForQuiet();
    const total = () => store.treeWakes(chat.id).wakesTotal;
    const before = total();
    const send = (from, to) => call("POST", `/api/chats/${from}/agent/send`, { from: "agent", to: `chat:${to}`, message: "hello" });
    assert.equal((await send(a.id, stranger.id)).status, 200);
    await waitForQuiet();
    assert.equal(total(), before);
    assert.equal(store.treeWakes(stranger.id).wakesTotal, 0);
    assert.equal((await send(a.id, b.id)).status, 200);
    await waitForQuiet();
    assert.equal(total(), before + 1, "between siblings");
    assert.equal(store.familyOf(b.id).owes, false, "a sibling's message makes nobody owe");
  });
});

test("(6) the chat object and GET …/tree", async () => {
  await withTree(async ({ chat, ws, kid, call, gate, waitForQuiet }) => {
    const alone = (await call("GET", `/api/chats/${chat.id}/tree`)).body;
    assert.deepEqual([alone.rootId, alone.members.map((m) => m.id), alone.wakes, alone.noticeAt], [chat.id, [chat.id], 0, 30]);
    const a = await kid(chat.id, "Anna", [["report", "question", "WHICH?", ["x.md"]], ["say", "a"]], { role: "Reviewer" });
    await waitForQuiet();
    const b = await kid(chat.id, "Bert", [["gate", "b"], ["say", "b"]], { wake: "all" });
    const g = await kid(a.id, "Grand", [["report", "done", "G"], ["say", "g"]]);
    await gate.reached("b");
    // A graph workflow's child chat hangs on the same column and is no member.
    const graph = store.createChat({ id: "00000000-0000-4000-8000-0000000000aa", workspaceId: ws.id, title: "Graph", kind: "normal", provider: "claude", model: "", createdAt: 1, updatedAt: 1 });
    store.updateChat(graph.id, { parentChatId: chat.id });
    store.createGraphStart({ id: "gs", chatId: chat.id, childChatId: graph.id, background: true, workflowId: "w", workflowName: "W", shortName: "w", status: "stopped" });

    const tree = (await call("GET", `/api/chats/${g.id}/tree`)).body;
    assert.equal(tree.rootId, chat.id);
    assert.deepEqual(tree.members.map((m) => [m.title, m.depth, m.parentChatId]), [["Agent-E2E", 0, null], ["Anna", 1, chat.id], ["Grand", 2, a.id], ["Bert", 1, chat.id]], "children below their parent");
    assert.deepEqual(Object.keys(tree.members[1]), ["id", "title", "parentChatId", "depth", "state", "report", "role", "provider", "model", "branch", "archived", "updatedAt"]);
    const anna = tree.members[1];
    assert.deepEqual([anna.report.state, anna.report.text, anna.report.refs, typeof anna.report.at, anna.role, anna.provider, anna.branch, anna.archived], ["question", "WHICH?", ["x.md"], "number", "Reviewer", "claude", null, false]);
    assert.equal(tree.members[3].state, "running");
    const stable = (t) => ({ ...t, members: t.members.map(({ state: _s, updatedAt: _u, ...m }) => m) });
    gate.open("b");
    await waitForQuiet();
    const answers = await Promise.all([chat.id, a.id, b.id, g.id].map(async (id) => (await call("GET", `/api/chats/${id}/tree`)).body));
    for (const t of answers.slice(1)) assert.deepEqual(t, answers[0], "the same answer for every member");
    assert.equal(stable(answers[0]).members.length, 4);
    assert.deepEqual((await call("GET", `/api/chats/${graph.id}/tree`)).body.members.map((m) => m.id), [graph.id]);

    const rows = (await call("GET", `/api/chats?workspaceId=${ws.id}`)).body;
    for (const [id, wakeMode, role, state] of [[chat.id, null, "", null], [a.id, "each", "Reviewer", "question"], [b.id, "all", "", null]]) {
      const single = (await call("GET", `/api/chats/${id}`)).body;
      for (const c of [rows.find((r) => r.id === id), single]) {
        assert.deepEqual([c.wakeMode, c.role, c.report?.state ?? null], [wakeMode, role, state], id);
        if (c.report) assert.deepEqual(Object.keys(c.report), ["state", "text", "refs", "at"]);
      }
    }
    // The states nobody runs for.
    store.addMessage(b.id, "ask", JSON.stringify({ requestId: "r1", questions: [{ question: "Q?", options: [{ label: "a" }, { label: "b" }] }] }));
    assert.equal((await call("GET", `/api/chats/${b.id}/tree`)).body.members[3].state, "waiting_for_human");
    const listed = (await call("GET", `/api/chats/${chat.id}/child-chats`)).body.children;
    assert.deepEqual(listed.map((c) => [c.title, c.state, c.report?.state ?? null, c.wake, c.owes, c.role ?? "", c.provider]), [
      ["Anna", "idle", "question", "each", false, "Reviewer", "claude"], ["Bert", "waiting_for_human", null, "all", false, "", "claude"]]);
  });
});

test("(7) report: only the main agent of a child chat, with a state, a text and at most ten references", async () => {
  await withTree(async ({ chat, kid, call, waitForQuiet }) => {
    const a = await kid(chat.id, "Anna", [["say", "a"]]);
    await waitForQuiet();
    const report = (id, body) => call("POST", `/api/chats/${id}/child-chats/report`, { state: "done", text: "x", ...body });
    const top = await report(chat.id, {});
    assert.deepEqual([top.status, top.body.reason], [400, "parent"], JSON.stringify(top.body));
    for (const [body, status] of [[{ ofProfile: "sub" }, 403], [{ workflowAgent: "w" }, 403], [{ state: "error" }, 400], [{ state: "finished" }, 400], [{ text: "  " }, 400],
      [{ text: "x".repeat(REPORT_TEXT_MAX + 1) }, 400], [{ refs: Array(REPORT_REFS_MAX + 1).fill("a") }, 400], [{ refs: "a.md" }, 400], [{ refs: [1] }, 400]]) {
      assert.equal((await report(a.id, body)).status, status, JSON.stringify(body).slice(0, 80));
    }
    assert.equal(store.lastReport(a.id), null, "nothing refused was kept");
    assert.equal((await report(a.id, { text: "x".repeat(REPORT_TEXT_MAX), refs: Array(REPORT_REFS_MAX).fill("a") })).status, 200);
    await waitForQuiet();
    // Deleted, a chat leaves nothing in the three tables.
    const left = () => ["chat_family", "chat_reports"].map((t) => db.prepare(`SELECT count(*) AS n FROM ${t} WHERE chat_id = ?`).get(a.id).n);
    assert.deepEqual(left(), [1, 1]);
    assert.equal((await call("DELETE", `/api/chats/${a.id}`)).status, 200);
    assert.deepEqual(left(), [0, 0]);
  });
});

test("(8) the tool names exactly what the server takes", () => {
  const p = childChatTools[0].inputSchema.properties;
  assert.deepEqual(p.wake.enum, [...store.WAKE_MODES]);
  assert.deepEqual(p.state.enum, [...AGENT_STATES]);
  assert.deepEqual([p.text.maxLength, p.refs.maxItems, p.role.maxLength, p.task.maxLength, p.title.maxLength], [REPORT_TEXT_MAX, REPORT_REFS_MAX, ROLE_MAX, CHILD_TASK_MAX, CHILD_TITLE_MAX]);
  assert.deepEqual(p.action.enum, ["start", "list", "stop", "report"]);
});

test("(9) a chat without a family stays as it was", async () => {
  await withTree(async ({ chat, write, turns, waitForQuiet }) => {
    for (const w of ["one", "two"]) { await write(chat.id, [["say", w]]); await waitForQuiet(); }
    for (const t of ["chat_family", "chat_reports", "chat_trees"]) assert.equal(db.prepare(`SELECT count(*) AS n FROM ${t}`).get().n, 0, t);
    for (const t of turns()) {
      assert.match(t.text, /^PLAN=\S+$/, "the input is what was typed");
      assert.doesNotMatch(t.system, /## Child chat|## Role of this chat/);
    }
  });
});
