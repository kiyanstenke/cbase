// Agent communication, chat <-> chat on the real server: POST /api/chats/:id/agent/send to `chat:<id>` from a coding main agent
// (also the node agent of a graph child chat) goes STRAIGHT into the target chat — no connection object in between
// (communication/target-chat.js). Plus the fence across project boundaries and the search binding.
//
// The guards:
//   (1) A -> B -> A: the target gets the `<cbase-message … address="chat:<sender>">` row and a turn, the sender a `message_out`
//       card; no channel table exists any more
//   (2) the target is running: the message goes INTO its running turn (Claude, next tool boundary) — "delivered"
//   (3) an open question card in the target does NOT hold the message: a turn starts, the card stays open and unanswered;
//       a queued message from a chat is never held, one from a subagent still is (communication/input-holds.js)
//   (4) a workflow chat waiting at its gate: the message waits in the queue, nothing starts, the run keeps waiting
//   (4b) the human cancels that workflow instead of answering: the queued message goes in as a turn
//   (4c) the target is parked at the usage limit: the answer is "parked" with the time, not "after its current turn"
//   (5) refusals without a trace: files, archived target, foreign workspace, own chat, a subagent as sender, `channel:<id>`
//   (6b) binding: CHAT_SEARCH_EXEMPT carries FINISHED_MARKER and MESSAGE_MARKER (the search itself: communication-search.test.js)
//   (8) from a project network one reads and writes across project boundaries (fence context and BODY.agentSendInScope)
//   (10) a reply to a graph child chat: open run => the node path ("earmarked"); ended run => 409, nothing stored, no turn;
//        a chat the node agent never wrote to => 403 without the workflow's name, the run's starting chat may write
//   (12) no run in the archive from a machine delivery; a silent agent message is an error; the marker at the human input
//        is defused
//
// Counter-tests (which sabotage turns which test red):
//   target-chat.js: without writeSentCard                              => (1) red (no message_out at the sender)
//   target-chat.js: deliverUserPrompt without `toolLimit`              => (2) red ("after_turn" instead of "delivered")
//   input-holds.js: without the `chat:` exception                      => (3) red (the queued message waits for the answer)
//   queue.js: without the gate wait for cause "message"                => (4) red (a turn starts next to the waiting gate)
//   runs/routes.js openWork: count a message behind the gate as open   => (4) red (open.queue 1)
//   target-chat.js: without the files refusal                          => (5) red (200)
//   target-chat.js: without the archive refusal                        => (5) red (200 instead of 409)
//   target-chat.js: without the child-chat branch                      => (10) red (403 instead of "earmarked")
//   target-chat.js: without the sender check in the child branch       => (10) red (200 for the stranger)
//   workflows/driver.js finishWorkflow: without drainQueue after waiting => (4b) red (the message stays queued)
//   communication/delivery-answer.js: without the `parked` branch      => (4c) red ("after_turn")
//   projectbox/fence.js: chat branch "only this instance" again        => (8) red

import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { readView } from "../electron/server/communication/read.js";
import { sendMessage } from "../electron/server/communication/send.js";
import { deliveryAnswer } from "../electron/server/communication/delivery-answer.js";
import { clockText } from "../electron/server/i18n.js";
import { messageInputHolds } from "../electron/server/communication/input-holds.js";
import { BODY } from "../electron/server/projectbox/fence.js";
import { FENCE_TABLE } from "../electron/server/projectbox/fence-table.js";
import { FINISHED_MARKER } from "../electron/server/runs/completionNotice.js";
import { pendingRunInputs, running } from "../electron/server/runs/state.js";
import { deliverUserPrompt } from "../electron/server/runs/queue.js";
import { startRun } from "../electron/server/runs/do-run.js";
import { openAskOf } from "../electron/server/runs/ask.js";
import { buildMessage, isMessage, readMessage } from "../electron/server/runs/message-marker.js";
import { json, makeChat, makeWorkspace, ok, waitFor, withServer } from "./server-harness.mjs";

const send = (base, chatId, body) => json(`${base}/api/chats/${chatId}/agent/send`, { method: "POST", body: JSON.stringify(body) });
const write = (base, from, target, message, extra = {}) => send(base, from, { to: target, message, from: "agent", ...extra });
const log = (base, chatId) => ok(`${base}/api/chats/${chatId}/log`);
const inbound = async (base, chatId, marker) => (await log(base, chatId)).filter((z) => z.role === "user" && isMessage(z.text) && z.text.includes(marker));
const outbound = async (base, chatId, marker) => (await log(base, chatId)).filter((z) => z.role === "message_out").map((z) => JSON.parse(z.text)).filter((k) => k.text.includes(marker));
const archive = (base, chatId, archived = true) => ok(`${base}/api/chats/${chatId}/archive`, { method: "PUT", body: JSON.stringify({ archived }) });
const ask = (chatId) => {
  const requestId = `rq-${crypto.randomUUID()}`;
  store.addMessage(chatId, "ask", JSON.stringify({ requestId, questions: [{ question: "Which color?", header: "Color", options: [] }] }));
  return requestId;
};

test("(1) A -> B -> A: straight into the target (message row with the reply address, a turn), a message_out card at the sender, no channel table", async () => {
  await withServer(async ({ base, wsPath, waitForQuiet, turns }) => {
    const ws = await makeWorkspace(base, "Ping", wsPath);
    const a = await makeChat(base, ws.id);
    const b = await makeChat(base, ws.id);

    const r1 = await write(base, a.id, `chat:${b.id}`, "MARKER-PING");
    assert.equal(r1.status, 200, JSON.stringify(r1.body));
    assert.equal(r1.body.state, "delivered", JSON.stringify(r1.body));
    assert.equal(r1.body.channelId, undefined, "no connection object");
    await waitForQuiet();
    const [row] = await inbound(base, b.id, "MARKER-PING");
    assert.ok(row, "B has the message");
    assert.equal(readMessage(row.text).address, `chat:${a.id}`, "the reply address is the sender");
    assert.ok(turns().some((t) => String(t.text).includes("MARKER-PING")), "B ran a turn with it");
    const [card] = await outbound(base, a.id, "MARKER-PING");
    assert.deepEqual(card.to, { chatId: b.id, name: (store.getChat(b.id).title || "Chat").trim() });

    const r2 = await write(base, b.id, `chat:${a.id}`, "MARKER-PONG");
    assert.equal(r2.status, 200, JSON.stringify(r2.body));
    await waitForQuiet();
    assert.equal((await inbound(base, a.id, "MARKER-PONG")).length, 1, "A has the reply");
    assert.equal((await outbound(base, b.id, "MARKER-PONG")).length, 1, "B has its card");

    for (const t of ["channels", "channel_participants", "channel_messages"]) {
      assert.equal(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(t), undefined, t);
    }
  });
});

test("(2) the target is running: the message goes into its running turn — \"delivered\", no turn of its own", async () => {
  await withServer(async ({ base, wsPath, waitForQuiet, turns }) => {
    const ws = await makeWorkspace(base, "Running", wsPath);
    const a = await makeChat(base, ws.id);
    const b = await makeChat(base, ws.id);
    await ok(`${base}/api/chats/${b.id}/message`, { method: "POST", body: JSON.stringify({ text: "STAY-OPEN" }) });
    await waitFor(() => turns().some((t) => String(t.text).includes("STAY-OPEN")), "the turn of B runs");
    const r = await write(base, a.id, `chat:${b.id}`, "MARKER-MIDTURN");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.state, "delivered", JSON.stringify(r.body));
    assert.equal((pendingRunInputs.get(b.id) || []).length, 0, "nothing waits in the queue");
    await ok(`${base}/api/chats/${b.id}/stop`, { method: "POST", body: "{}" });
    await waitForQuiet();
  });
});

test("(3) an open question card does not hold the message: a turn starts, the card stays open and unanswered; a subagent's queued message still waits", async () => {
  await withServer(async ({ base, wsPath, waitForQuiet, turns }) => {
    const ws = await makeWorkspace(base, "Card", wsPath);
    const a = await makeChat(base, ws.id);
    const b = await makeChat(base, ws.id);
    const requestId = ask(b.id);
    const r = await write(base, a.id, `chat:${b.id}`, "MARKER-CARD");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.state, "delivered", JSON.stringify(r.body));
    await waitForQuiet();
    assert.ok(turns().some((t) => String(t.text).includes("MARKER-CARD")), "B ran a turn with it");
    assert.equal((await log(base, b.id)).some((z) => z.role === "ask_answer"), false, "the card is NOT answered");
    assert.equal(openAskOf(b.id)?.requestId, requestId, "the card stays open for the human");

    // Queued entries: a chat's message is never held, a subagent's message (address = its agentId) waits for the answer.
    const fromChat = buildMessage({ from: "Alpha", kind: "agent", address: `chat:${a.id}`, text: "x" });
    const fromSub = buildMessage({ from: "helper", kind: "agent", address: "agent-1", text: "y" });
    assert.equal(messageInputHolds(b.id, { cause: "message", display: fromChat }), false);
    assert.equal(messageInputHolds(b.id, { cause: "message", display: fromSub }), true);
    assert.equal(messageInputHolds(b.id, { cause: "user", display: "z" }), false);
  });
});

test("(4) a workflow chat waiting at its gate: the message waits in the queue, nothing starts, the run keeps waiting", async () => {
  await withServer(async ({ base, wsPath, waitForQuiet, turns }) => {
    const ws = await makeWorkspace(base, "Gate", wsPath);
    const a = await makeChat(base, ws.id);
    const b = await makeChat(base, ws.id);
    store.startWorkflowRun({ id: `wr-${crypto.randomUUID()}`, chatId: b.id, workflowId: "wf", workflowName: "Review", workspaceId: ws.id });
    store.updateWorkflowRun(b.id, { status: "waiting", question: "Approve?" });
    const r = await write(base, a.id, `chat:${b.id}`, "MARKER-GATE");
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.state, "after_turn", JSON.stringify(r.body));
    // The queued message waits for the HUMAN, not for the server: /api/runs/active reports quiet (runs/routes.js openWork).
    const active = await ok(`${base}/api/runs/active`);
    assert.equal(active.open.queue, 0, JSON.stringify(active.open));
    await waitForQuiet();
    assert.equal(running.has(b.id), false, "no turn next to the waiting gate");
    assert.equal(turns().some((t) => String(t.text).includes("MARKER-GATE")), false, "no turn");
    assert.equal((pendingRunInputs.get(b.id) || []).filter((e) => e.cause === "message").length, 1, "queued");
    assert.equal(store.getWorkflowRun(b.id).status, "waiting", "the gate still waits for the human");
  });
});

test("(4b) the human cancels the waiting workflow instead of answering: the queued message goes in as a turn", { timeout: 120_000 }, async () => {
  await withServer(async ({ base, wsPath, waitForQuiet, turns }) => {
    const ws = await makeWorkspace(base, "Cancel", wsPath);
    const a = await makeChat(base, ws.id);
    const b = await makeChat(base, ws.id);
    store.startWorkflowRun({ id: `wr-${crypto.randomUUID()}`, chatId: b.id, workflowId: "wf", workflowName: "Review", workspaceId: ws.id });
    store.updateWorkflowRun(b.id, { status: "waiting", question: "Approve?" });
    const r = await write(base, a.id, `chat:${b.id}`, "MARKER-CANCEL");
    assert.equal(r.body.state, "after_turn", JSON.stringify(r.body));
    await json(`${base}/api/chats/${b.id}/workflow/cancel`, { method: "POST", body: "{}" });
    await waitFor(() => turns().some((t) => String(t.text).includes("MARKER-CANCEL")), "the message reaches the chat after the cancel");
    await waitForQuiet();
    assert.equal((pendingRunInputs.get(b.id) || []).length, 0, "nothing left in the queue");
    assert.equal(store.getWorkflowRun(b.id).status, "cancelled");
  });
});

test("(4c) the target cannot take the message for hours: the sender learns that it is parked and until when; not ready and compacting say so", async () => {
  await withServer(async ({ base, wsPath }) => {
    const ws = await makeWorkspace(base, "Parked", wsPath);
    const a = await makeChat(base, ws.id);
    const b = await makeChat(base, ws.id);
    const until = Date.now() + 9 * 3_600_000;
    store.setPendingResume(b.id, { kind: "run", prompt: "go on", resetsAt: until, dueAt: until });
    const r = await write(base, a.id, `chat:${b.id}`, "MARKER-PARKED");
    assert.equal(r.body.state, "parked", JSON.stringify(r.body));
    assert.ok(r.body.text.includes(clockText(until)), r.body.text);
    store.setPendingResume(b.id, { kind: "run", prompt: "go on", resetsAt: 0, dueAt: until, reason: "project" });
    const project = deliveryAnswer(b.id, { ok: true, queued: true, parked: true });
    pendingRunInputs.delete(b.id);
    store.clearPendingResume(b.id);
    const locked = deliveryAnswer(b.id, { ok: true, queued: true, locked: true });
    assert.equal(locked.state, "parked");
    assert.deepEqual(project, locked, "a wait row of the project lock is no usage limit");
    assert.equal(deliveryAnswer(b.id, { ok: true, queued: true, compacting: true }).state, "after_turn");
    assert.ok(deliveryAnswer(b.id, { ok: true, queued: true, compacting: true }).text);
    assert.deepEqual(deliveryAnswer(b.id, { ok: true, queued: true }), { state: "after_turn", text: "" });
  });
});

test("(5) refusals leave no trace: files, archived target, foreign workspace, own chat, a subagent as sender, channel:<id>", async () => {
  await withServer(async ({ base, wsPath, waitForQuiet, turns }) => {
    const ws = await makeWorkspace(base, "Refuse", wsPath);
    const other = await makeWorkspace(base, "Other", wsPath);
    const a = await makeChat(base, ws.id);
    const b = await makeChat(base, ws.id);
    const foreign = await makeChat(base, other.id);

    const files = await write(base, a.id, `chat:${b.id}`, "MARKER-FILES", { files: [{ path: "x.md" }] });
    assert.equal(files.status, 400, JSON.stringify(files.body));
    assert.equal((await write(base, a.id, `chat:${foreign.id}`, "MARKER-FOREIGN")).status, 403);
    assert.equal((await write(base, a.id, `chat:${a.id}`, "MARKER-SELF")).status, 400);
    const sub = await write(base, a.id, `chat:${b.id}`, "MARKER-SUB", { ofProfile: "sub-1" });
    assert.equal(sub.status, 403, JSON.stringify(sub.body));
    const old = await write(base, a.id, "channel:k1", "MARKER-CHANNEL");
    assert.equal(old.status, 400, JSON.stringify(old.body));
    assert.match(old.body.error, /chat:<id>/);

    await archive(base, b.id);
    const arch = await write(base, a.id, `chat:${b.id}`, "MARKER-ARCHIVED");
    assert.equal(arch.status, 409, JSON.stringify(arch.body));
    await waitForQuiet();
    assert.ok(store.getChat(b.id).archivedAt, "stays in the archive");
    for (const m of ["MARKER-FILES", "MARKER-FOREIGN", "MARKER-SELF", "MARKER-SUB", "MARKER-CHANNEL", "MARKER-ARCHIVED"]) {
      assert.equal((await outbound(base, a.id, m)).length, 0, `no card at the sender: ${m}`);
      assert.equal(turns().some((t) => String(t.text).includes(m)), false, `no turn: ${m}`);
    }
    assert.equal(pendingRunInputs.get(b.id), undefined, "nothing queued");
  });
});

test("(6b) binding: CHAT_SEARCH_EXEMPT carries FINISHED_MARKER and MESSAGE_MARKER", async () => {
  assert.ok(store.CHAT_SEARCH_EXEMPT.includes(FINISHED_MARKER), FINISHED_MARKER);
  const { MESSAGE_MARKER } = await import("../electron/server/runs/message-marker.js");
  assert.ok(store.CHAT_SEARCH_EXEMPT.includes(MESSAGE_MARKER), MESSAGE_MARKER);
});

test("(8) fence: from a project network one reads and writes across project and instance boundaries; the old row chat-history stays in the project", async () => {
  await withServer(async ({ base, wsPath, waitForQuiet }) => {
    const ws = await makeWorkspace(base, "Fence", wsPath);
    const a = await makeChat(base, ws.id);
    const b = await makeChat(base, ws.id);
    store.addMessage(b.id, "assistant", "Tool state from project B");
    // The fence context as projectbox/fence.js gives it to the route: a is in the project, b is not.
    const fence = { identifier: "p/main", chatInProject: (id) => id === a.id };
    const url = (q) => new URL(`${base}/x?${new URLSearchParams(q)}`);
    const reader = store.getChat(a.id);
    assert.deepEqual((await readView(reader, url({}), fence)).body.chats.map((c) => c.id), [b.id]);
    assert.deepEqual((await readView(reader, url({ view: "chats" }), fence)).body.chats.map((c) => c.id), [b.id]);
    assert.equal((await readView(reader, url({ view: "chat", chatId: b.id, includeTools: "1" }), fence)).status, 200);
    assert.equal((await readView(reader, url({ view: "channel" }), fence)).status, 400, "the view channel is gone");
    const r = await sendMessage({ chat: reader, body: { to: `chat:${b.id}`, message: "across the border", from: "agent" }, fence });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    await waitForQuiet();

    // The table: "chat-communication" no longer checks ?chatId against the project; "chat-history" stays with the project; the body
    // of "chat-agent-send" lets chat:<id> of any instance through (the route checks the workspace).
    const row = (f) => FENCE_TABLE.find((z) => z.family === f);
    assert.equal(row("chat-communication").query?.chatId, undefined);
    assert.match(row("chat-history").pattern, /:chatInProject/);
    assert.equal(BODY.agentSendInScope({}, { to: "chat:anywhere", from: "agent" }, { params: { chat: "c1" } }), null);
    assert.equal(row("chat-channels"), undefined, "no channel row");
    assert.equal(row("channel-send"), undefined, "no channel row");
    for (const f of ["project-accesses", "workspace-accesses"]) assert.ok(row(f), f);
    assert.equal(row("workspace-accesses").rule, "rejected");
  });
});

test("(10) a reply to a graph child chat: open run => the node path (\"earmarked\"); ended run => 409, nothing stored, no turn", async () => {
  await withServer(async ({ base, wsPath, waitForQuiet, turns }) => {
    const ws = await makeWorkspace(base, "Ended", wsPath);
    const parent = await makeChat(base, ws.id);
    const other = await makeChat(base, ws.id);
    const child = await makeChat(base, ws.id);
    const startId = crypto.randomUUID();
    store.createGraphStart({ id: startId, chatId: parent.id, childChatId: child.id, workflowId: "wf", workflowName: "WF-ended", shortName: "wfk", background: true, status: "earmarked" });
    // The node agent writes to another chat — that chat replies to chat:<child>.
    const r1 = await write(base, child.id, `chat:${other.id}`, "MARKER-FROM-NODE");
    assert.equal(r1.status, 200, JSON.stringify(r1.body));
    await waitForQuiet();

    // The run is open, no node turn runs => earmarked, and the answer says exactly that.
    const r2 = await write(base, other.id, `chat:${child.id}`, "MARKER-EARMARKED");
    assert.equal(r2.status, 200, JSON.stringify(r2.body));
    assert.equal(r2.body.state, "earmarked", JSON.stringify(r2.body));
    assert.match(r2.body.text, /geht an den nächsten Node/);
    const earmarked = store.graphMessages(child.id, { status: "earmarked" });
    assert.equal(earmarked.length, 1);
    assert.equal(earmarked[0].ofChatId, other.id, "the sender gets the note if it lapses");
    assert.equal((await outbound(base, other.id, "MARKER-EARMARKED")).length, 1, "the sender's card");

    // A chat the node agent never wrote to (and not the run's starting chat) cannot write into the child chat: 403, no name.
    const stranger = await makeChat(base, ws.id);
    const before = store.graphMessages(child.id).length;
    const rs = await write(base, stranger.id, `chat:${child.id}`, "MARKER-STRANGER");
    assert.equal(rs.status, 403, JSON.stringify(rs.body));
    assert.doesNotMatch(String(rs.body.error), /WF-ended/);
    assert.equal(store.graphMessages(child.id).length, before, "nothing earmarked from a stranger");
    // The chat that started the run may write without an exchange.
    const rp = await write(base, parent.id, `chat:${child.id}`, "MARKER-PARENT");
    assert.equal(rp.status, 200, JSON.stringify(rp.body));

    // The run ends (started without an open run = finished) => 409 with the sentence of the graph target, nothing stored.
    store.changeGraphStart(startId, { status: "started" });
    const remembered = store.graphMessages(child.id).length;
    const r3 = await write(base, other.id, `chat:${child.id}`, "MARKER-AFTER-END");
    assert.equal(r3.status, 409, JSON.stringify(r3.body));
    assert.equal(r3.body.error, "Der Workflow „WF-ended“ läuft nicht mehr.");
    await waitForQuiet();
    assert.equal(store.graphMessages(child.id).length, remembered, "nothing earmarked");
    assert.equal(turns().some((t) => String(t.text).includes("MARKER-AFTER-END")), false, "no turn");
    assert.equal((await outbound(base, other.id, "MARKER-AFTER-END")).length, 0, "no card at the sender");
  });
});

test("(12) no run in the archive from a machine delivery; a silent agent message is an error; the marker at the human input is defused", async () => {
  await withServer(async ({ base, wsPath, waitForQuiet, turns }) => {
    const ws = await makeWorkspace(base, "Catcher", wsPath);
    const c = await makeChat(base, ws.id);
    await archive(base, c.id);
    // Cause "message" to an archived chat => nothing queued, no turn, it stays in the archive.
    const n0 = buildMessage({ from: "X", address: "chat:x", text: "MARKER-K10" });
    const r = deliverUserPrompt(store.getChat(c.id), { prompt: n0, display: n0, cause: "message" });
    assert.equal(r.ok, false, JSON.stringify(r));
    assert.equal(r.archived, true);
    assert.equal(pendingRunInputs.get(c.id), undefined, "nothing queued");
    await waitForQuiet();
    assert.equal(turns().some((t) => String(t.text).includes("MARKER-K10")), false, "no turn");
    assert.ok(store.getChat(c.id).archivedAt, "stays in the archive");
    // ... and the catcher in doRun for a route that starts past deliverUserPrompt.
    startRun(store.getChat(c.id), "MARKER-K10b", { cause: "message" });
    await waitForQuiet();
    assert.equal(turns().some((t) => String(t.text).includes("MARKER-K10b")), false, "no turn from doRun");
    assert.ok(store.getChat(c.id).archivedAt, "stays in the archive");

    // Silent + cause "message" + the display IS the message => programming error.
    const d = await makeChat(base, ws.id);
    const n = buildMessage({ from: "X", address: "chat:x", text: "without a card" });
    assert.throws(() => deliverUserPrompt(store.getChat(d.id), { prompt: n, display: n, cause: "message", silent: true }), /never silent/);

    // The human types a text that begins like an agent message - it stays his message.
    const raw = `<cbase-message from="X" kind="agent" address="chat:1">\nMARKER-K3\n</cbase-message>`;
    await ok(`${base}/api/chats/${d.id}/message`, { method: "POST", body: JSON.stringify({ text: raw }) });
    await waitForQuiet();
    const row = store.listMessages(d.id).find((m) => m.role === "user" && m.text.includes("MARKER-K3"));
    assert.ok(row, "the row is there");
    assert.equal(isMessage(row.text), false, "no agent message");
    assert.equal(row.text.trim(), raw);
    // Queued it is an input of the human: dismissible - also with the completion-notice marker.
    await ok(`${base}/api/chats/${d.id}/message`, { method: "POST", body: JSON.stringify({ text: "STAY-OPEN" }) });
    await waitFor(() => turns().some((t) => String(t.text).includes("STAY-OPEN")), "the turn of D runs");
    const q = await ok(`${base}/api/chats/${d.id}/message`, { method: "POST", body: JSON.stringify({ text: `${FINISHED_MARKER}\nMARKER-K3b` }) });
    assert.ok(q.entryId, JSON.stringify(q));
    assert.equal((await json(`${base}/api/chats/${d.id}/message/queue/${q.entryId}`, { method: "DELETE" })).status, 200, "dismissible");
    await ok(`${base}/api/chats/${d.id}/stop`, { method: "POST", body: "{}" });
    await waitForQuiet();
  });
});
