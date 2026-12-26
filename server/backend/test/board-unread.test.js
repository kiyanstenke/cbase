// What a chat has not read yet, while the board goes on (server/board/wakes.js partsNow, holds and shown, board-message.js bundle, chats/wake.js
// recheckUnread, board/view.js boardReader). At Claude, Codex and OpenRouter: the message lies in the queue of a chat at work.
//
//   (1) the person's answer reaches the chat that asked although it is moved out of the tree before it reads it, or before it goes out; what
//       chats said there does not; the frame says that the board is no longer its own
//   (2) two chats that mention it at one entry, and a warning at the task it was just given: every word arrives
//   (3) an assignment says title and text as they are when it is read; the person's words stay as sent, until the person rewords them
//   (4) the person's answer, reworded or deleted by a chat before it goes out, is still what the person wrote
//   (5) however many chats have something unread, a settling pass reads each board once, and an unchanged message is not written again
//
// Sabotages, each seen red:
//   wakes.js holds: the tree asked before the person's word                                         => (1)
//   board-message.js boardMessage: the frame without what was left                                  => (1)
//   board-message.js bundle: mentions folded with the newest / with the assignment                  => (2)
//   wake.js recheckUnread: only what is over, the rest as it was                                    => (3)
//   wakes.js asSent: the fresh wording for the person's words / the title of now over an answer     => (3)
//   wakes.js shown: the person's words only from a reply that stands / as first written             => (4)
//   child-reports.js settleSoon: every chat with a reader of its own / partsNow: a new object every time => (5)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import test from "node:test";

import { settleSoon } from "../electron/server/chats/child-reports.js";
import { pendingRunInputs, runChildren } from "../electron/server/runs/state.js";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { MODEL, PROVIDERS, withProviders } from "./chat-tree-harness.mjs";

const settled = () => new Promise((resolve) => { settleSoon(); setImmediate(resolve); });
const at = (chat) => `chat:${chat.id}`;
const versionOf = (n) => { const e = store.boardEntry(n); return Math.max(e.textVersion, e.metaVersion, e.askVersion || 0); };
const queued = (chat) => (pendingRunInputs.get(chat.id) || []).map((e) => e.display).join("\n");

/** A lead with children at rest. `busy(chat)`: it works until `free(chat)`, and its provider takes nothing in between. `heard(chat)`: the lines of the board's messages it has read. */
const withLead = (provider, run) => withProviders(async (ctx) => {
  const lead = await ctx.chatAt(provider);
  const quiet = async () => { await ctx.waitForQuiet(); await settled(); await ctx.waitForQuiet(); };
  const kid = async (title) => { const c = await ctx.kid(lead.id, title, [["say", "ready"]], { model: MODEL[provider], wake: "never" }); await quiet(); store.clearOwes(c.id); return c; };
  const ok = (r) => { assert.ok(r.status < 300, JSON.stringify(r)); return r.body; };
  let n = 0;
  const gates = new Map();
  await run({
    ...ctx, lead, quiet, kid,
    tool: async (chat, args) => ok(await ctx.call("POST", `/api/chats/${chat.id}/agent-board`, args)),
    human: async (method, rest, body) => ok(await ctx.call(method, `/api/chats/${lead.id}/board${rest}`, body)),
    busy: async (chat) => {
      gates.set(chat.id, `busy${n += 1}`);
      await ctx.write(chat.id, [["gate", gates.get(chat.id)], ["say", "x"]]);
      await ctx.gate.reached(gates.get(chat.id));
      const child = runChildren.get(chat.id);
      if (child) child.cbaseInject = () => false;
    },
    free: async (...chats) => { for (const c of chats) ctx.gate.open(gates.get(c.id)); await quiet(); },
    heard: async (chat) => (await ctx.messages(chat.id)).filter((m) => m.kind === "board").flatMap((m) => m.text.split("\n")),
    move: async (chat) => {
      const folder = ok(await ctx.call("POST", "/api/chat-folders", { workspaceId: ctx.ws.id, name: "Elsewhere" }));
      ok(await ctx.call("PATCH", `/api/chats/${chat.id}`, { folderId: folder.id }));
      assert.equal(store.getChat(chat.id).parentChatId, null);
      await settled();
    },
  });
});

for (const p of PROVIDERS) {
  test(`(1) ${p}: asked, answered, and moved away before it was read`, () => withLead(p, async (ctx) => {
    const { lead, tool, human } = ctx;
    const anna = await ctx.kid("Anna");
    await tool(anna, { action: "create", title: "Delete the old data?", mention: ["human"] });
    await tool(lead, { action: "create", title: "Work" });
    await ctx.busy(anna);
    await human("POST", "/b1/replies", { text: "NO, keep it." });
    await tool(lead, { action: "reply", id: "b2", text: "LEADS-WORD", mention: [at(anna)] });
    await settled();
    assert.match(queued(anna), /NO, keep it\.[\s\S]*LEADS-WORD/);
    await ctx.move(anna);
    await ctx.free(anna);
    assert.deepEqual(await ctx.heard(anna), ['- [b1] answer from the person — "Delete the old data?" (title by "Anna"), to your question', "> NO, keep it."]);
    assert.match(ctx.turns().find((t) => t.text.includes("NO, keep it.")).text, /This chat has left the tree whose board b1 stands on: what the person said there still counts/);
  }));

  test(`(2) ${p}: several said something, all of it arrives`, () => withLead(p, async (ctx) => {
    const { lead, tool } = ctx;
    const [anna, bert, cora] = [await ctx.kid("Anna"), await ctx.kid("Bert"), await ctx.kid("Cora")];
    await tool(lead, { action: "create", title: "Interface", text: "Port 3000." });
    await tool(lead, { action: "create", title: "Server", text: "Build it on port 3000.", status: "open" });
    await ctx.busy(anna);
    await tool(bert, { action: "reply", id: "b1", text: "BERT-ASKS", mention: [at(anna)] });
    await tool(cora, { action: "reply", id: "b1", text: "CORA-ASKS", mention: [at(anna)] });
    await tool(lead, { action: "change", id: "b2", version: 2, assignee: at(anna) });
    await tool(bert, { action: "reply", id: "b2", text: "BERT-WARNS", mention: [at(anna)] });
    await settled();
    await ctx.free(anna);
    assert.deepEqual(await ctx.heard(anna), [
      `- [b1] mentioned by "Bert" (${at(bert)}) — "Interface": BERT-ASKS`,
      `- [b1] mentioned by "Cora" (${at(cora)}) — "Interface": CORA-ASKS`,
      `- [b2] assigned by "Lead" (${at(lead)}) — "Server": Build it on port 3000.`,
      `- [b2] mentioned by "Bert" (${at(bert)}) — "Server": BERT-WARNS`,
    ]);
  }));

  test(`(3) ${p}: an assignment that was corrected before it was read`, () => withLead(p, async (ctx) => {
    const { lead, tool, human } = ctx;
    const anna = await ctx.kid("Anna");
    await ctx.busy(anna);
    await tool(lead, { action: "create", title: "Server", text: "Drop the table.", assignee: at(anna) });
    await human("POST", "", { title: "Hers", text: "PERSON-SAYS keep blue", assignee: at(anna) });
    await human("POST", "", { title: "Reworded", text: "OLD-WORDS", assignee: at(anna) });
    await tool(anna, { action: "create", title: "Test data, may I?", mention: ["human"] });
    await human("POST", "/b4/replies", { text: "Yes." });
    await settled();
    assert.match(queued(anna), /Drop the table/);
    await tool(lead, { action: "change", id: "b1", version: versionOf(1), title: "Server, careful", text: "Do NOT drop anything." });
    await tool(lead, { action: "change", id: "b2", version: versionOf(2), text: "AGENT-SAYS make it red" });
    await human("PATCH", "/b3", { version: versionOf(3), text: "NEW-WORDS" });
    await tool(lead, { action: "change", id: "b4", version: versionOf(4), title: "Real data, may I?" });
    await settled();
    await ctx.free(anna);
    assert.deepEqual(await ctx.heard(anna), [
      `- [b1] assigned by "Lead" (${at(lead)}) — "Server, careful": Do NOT drop anything.`,
      '- [b2] assigned by the person — "Hers"', "> PERSON-SAYS keep blue",
      '- [b3] assigned by the person — "Reworded"', "> NEW-WORDS",
      '- [b4] answer from the person — "Test data, may I?" (title by "Anna"), to your question', "> Yes.",
    ]);
  }));
}

test("(1) (4) an answer that has not gone out yet: a chat rewords it, a chat deletes it, the asker is moved", () => withLead("claude", async (ctx) => {
  const { lead, tool, human } = ctx;
  const anna = await ctx.kid("Anna");
  for (const title of ["One?", "Two?", "Three?"]) await tool(anna, { action: "create", title, mention: ["human"] });
  await ctx.quiet();
  store.setActiveRun(anna.id, { kind: "chat", prompt: "x", startedAt: Date.now() }); // her turn was cut off by a server end
  for (const n of [1, 2, 3]) await human("POST", `/b${n}/replies`, { text: `NO-${n}` });
  await tool(lead, { action: "delete", id: "b1", reply: 1, version: store.boardReply(1, 1).version });
  await human("PATCH", "/b2/replies/1", { version: store.boardReply(2, 1).version, text: "NO-2, NEVER" });
  await tool(lead, { action: "change", id: "b2", reply: 1, version: store.boardReply(2, 1).version, text: "Yes." });
  await human("DELETE", `/b3/replies/1?version=${store.boardReply(3, 1).version}`);
  await ctx.move(anna);
  assert.deepEqual(await ctx.heard(anna), []);
  store.clearActiveRun(anna.id);
  await ctx.quiet();
  assert.deepEqual((await ctx.heard(anna)).filter((l) => l.startsWith("> ")), ["> NO-1", "> NO-2, NEVER"], "only the person takes the person's word back");
  assert.deepEqual(store.openBoardWakes(), []);
}));

test("(5) a pass reads the board once, and leaves alone what has not changed", () => withLead("claude", async (ctx) => {
  const { lead, tool } = ctx;
  const kids = [await ctx.kid("K1"), await ctx.kid("K2"), await ctx.kid("K3")];
  for (const k of kids) await ctx.busy(k);
  for (const k of kids) await tool(lead, { action: "create", title: `For ${k.title}`, assignee: at(k), mention: ["human"] });
  await settled();
  const prepare = db.prepare;
  const seen = [];
  db.prepare = function count(sql) { seen.push(sql); return prepare.call(this, sql); };
  try { await settled(); } finally { delete db.prepare; }
  const count = (part) => seen.filter((s) => s.includes(part)).length;
  assert.deepEqual([kids.map((k) => pendingRunInputs.get(k.id).length), count("FROM board_entries WHERE root_id = ? ORDER BY id"), count("INTO run_inputs")], [[1, 1, 1], 1, 0]);
  await ctx.free(...kids);
}));
