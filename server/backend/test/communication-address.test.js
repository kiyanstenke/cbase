// Agent communication, the three leaves without a server: the address of a `cbase_agent_send` (communication/address.js), role and
// write permission of the sender (communication/sender.js) and the ONE visibility predicate (communication/visibility.js).
//
// OWN file with its own `initStore` (like archive-store.test.js): the module-wide `db` is bound here - in a file with running
// test servers that would be a bet that nobody is writing right now.
//
// Counter-tests (which sabotage turns which test red):
//   address.js: prefix "chat" removed from the prefix list                   => "address" red (chat:<id> would be a subagent)
//   sender.js: `if (ofProfile) return "subagent"` removed                     => "sender" red (a subagent in a coding chat would be coding)
//   sender.js: WRITE_PERMISSION_CODING = "no"                                 => "write permission" red
//   address.js: the "channel" branch removed                                  => "address" red (channel:k-1 would be a chat/wf)
//   visibility.js: isChildChat branch removed                                  => "visibility: child chat" red
// The role `manager`, the write permission `approval` and the visibility exceptions for manager chats are gone; the tests check
// the opposite: an old manager chat is "special", never writes and is never readable. Channels are gone too — `channel:<id>` is
// still read as its own kind so that it never lands at a subagent named "channel:…" (send.js refuses it, 400).

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { readAddress } from "../electron/server/communication/address.js";
import { ROLES, WRITE_PERMISSIONS, WRITE_PERMISSION_CODING, senderOf, writePermissionToChats } from "../electron/server/communication/sender.js";
import { readable, readableReason } from "../electron/server/communication/visibility.js";

test("address: no prefix is a subagent, otherwise wf/graph/channel/chat - a known prefix without rest keeps its kind", () => {
  assert.deepEqual(readAddress("a1b2"), { kind: "subagent", id: "a1b2" });
  assert.deepEqual(readAddress("  reviewer "), { kind: "subagent", id: "reviewer" });
  assert.deepEqual(readAddress("foreign:x"), { kind: "subagent", id: "foreign:x" }, "an unknown prefix is a label");
  // Channels are gone; the prefix stays a kind of its own so that send.js refuses it instead of looking for a subagent.
  assert.deepEqual(readAddress("channel:k-1"), { kind: "channel", channelId: "k-1" });
  assert.deepEqual(readAddress("chat:c-9"), { kind: "chat", chatId: "c-9" });
  assert.deepEqual(readAddress("graph:g7"), { kind: "graph", startId: "g7" });
  // The sender address of an outer-loop card - never a subagent "outerloop:..." (as a target send.js rejects it, 400).
  assert.deepEqual(readAddress("outerloop:a-1"), { kind: "outerloop", agentId: "a-1" });
  assert.deepEqual(readAddress("wf:run-3:2"), { kind: "wf", runId: "run-3", n: 2 });
  // Without a number: every agent the script starts from now on; a non-number names an agent by label (also one not called yet).
  assert.deepEqual(readAddress("wf:run-3"), { kind: "wf", runId: "run-3", n: null, all: true });
  assert.deepEqual(readAddress("wf:run-3:reviewer"), { kind: "wf", runId: "run-3", n: null, label: "reviewer" });
  assert.deepEqual(readAddress("chat:"), { kind: "chat", chatId: "" });
  assert.deepEqual(readAddress(undefined), { kind: "subagent", id: "" });
});

test("sender: role - marks before the chat row; special chats, app agents and every old manager chat are \"special\"", () => {
  const coding = { kind: "normal", specialRole: "" };
  const manager = { kind: "manager", specialRole: "", agentId: "ag" };
  assert.equal(senderOf(coding), "coding");
  assert.equal(senderOf(manager), "special", "a manager chat with an agent is \"special\" too");
  assert.equal(senderOf({ kind: "manager", specialRole: "", agentId: null }), "special", "manager chat without agent");
  assert.equal(senderOf({ kind: "manager", specialRole: "administrator", agentId: null }), "special");
  assert.equal(senderOf({ kind: "manager", specialRole: "pipeline", agentId: null }), "special");
  for (const kind of ["service", "context"]) assert.equal(senderOf({ kind, specialRole: "" }), "special", kind);
  assert.equal(ROLES.includes("manager"), false, "the role manager is gone");
  assert.equal(senderOf(manager, { ofProfile: "c-agent-a1" }), "subagent", "the mark takes precedence over the chat row");
  assert.equal(senderOf(coding, { ofProfile: "c-agent-a1" }), "subagent");
  assert.equal(senderOf(coding, { workflowAgent: "w1" }), "workflow");
  assert.equal(senderOf(coding, { outerLoop: "o1" }), "outer_loop");
  assert.equal(senderOf(null), "special");
});

test("write permission: the coding main agent is free, all others never - the former manager too", () => {
  assert.equal(WRITE_PERMISSION_CODING, "free", "exactly this constant opens writing for coding");
  assert.deepEqual([...WRITE_PERMISSIONS], ["free", "no"], "the write permission \"approval\" is gone");
  assert.equal(writePermissionToChats("coding"), "free");
  for (const r of ["manager", "outer_loop", "subagent", "workflow", "special", "", undefined]) assert.equal(writePermissionToChats(r), "no", String(r));
});

test("visibility: same workspace, coding chats without child chats - an old manager chat never, not even as run of the same schedule", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-comment-"));
  try {
    store.initStore(dir);
    const t = Date.now();
    store.createWorkspace({ id: "w1", name: "W1", path: path.join(dir, "w1"), createdAt: t });
    store.createWorkspace({ id: "w2", name: "W2", path: path.join(dir, "w2"), createdAt: t });
    const chat = (id, fields = {}) => store.createChat({ id, workspaceId: "w1", createdAt: t, updatedAt: t, ...fields });
    const reader = chat("reader");
    const other = chat("other");
    const foreign = store.createChat({ id: "foreign", workspaceId: "w2", createdAt: t, updatedAt: t });
    const mgrChat = chat("mgr", { kind: "manager" });
    const administrator = chat("admin", { kind: "manager" });
    store.updateChat("admin", { specialRole: "administrator" });
    const service = chat("service", { kind: "service" });
    const kind = chat("kind");
    store.createGraphStart({ id: "g1", chatId: "other", childChatId: "kind", workflowId: "wf", workflowName: "WF", shortName: "wf", status: "running" });
    // The predicate takes no third argument; a passed one changes nothing.
    const opts = { scheduleId: "s1" };
    assert.equal(readable(reader, other, opts), true, "coding chat of the same workspace");
    assert.equal(readableReason(reader, foreign, opts), "This chat belongs to another workspace.", "English in every UI language: only agents read it");
    assert.equal(readable(reader, store.getChat("admin"), opts), false, "special chat administrator");
    assert.equal(readable(reader, service, opts), false, "app-agent chat");
    assert.equal(readable(reader, administrator, opts), false);
    // visibility: child chat
    assert.match(readableReason(reader, store.getChat("kind"), opts), /child chat is only readable through its run/, "a graph child chat appears only under its run");
    // An old manager chat - never.
    assert.equal(readable(reader, mgrChat, opts), false, "manager chat");
    assert.match(readableReason(reader, mgrChat, opts), /no coding chat/);
    // A run of an old schedule no longer reads an earlier run of the same schedule.
    const run1 = chat("run1", { kind: "manager", agentId: null, scheduleId: "s1" });
    const run2 = chat("run2", { kind: "manager", agentId: null, scheduleId: "s1" });
    assert.equal(readable(run2, run1, { scheduleId: "s1" }), false, "same schedule");
    assert.equal(readable(reader, run1, opts), false, "a schedule run for a coding chat");
    assert.equal(readable(reader, null, opts), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
