// Who hears of a change of the board, when, and how often (server/board/wakes.js, chats/child-reports.js, chats/wake.js). Every promise
// about agents runs at Claude, Codex and OpenRouter: real processes and a real endpoint, their calls go through the real MCP server
// (chat-tree-harness.mjs). What the message says in detail: board-message.test.js.
//
//   (1) what a chat causes in its turn goes at the turn's end and not before: ONE message, and it is read in one turn
//   (2) … also when the turn was stopped or failed; (3) also at a usage limit, where the turn goes on much later
//   (4) a child's report and what else happened on the board arrive in the parent as ONE message, together with what others did
//   (5) the person's word goes at once, marked as the person's: to a chat at rest, and to one at work, past an open question card
//   (6) a task becomes free with the last one it waits for; opened again before that was read it takes the `free` back, and the word comes
//       again when it is done again; a task given on in the same turn calls only the last one
//   (7) an answer is held by nothing: it arrives although a chat closed the entry in between; followed changes of a held report do not
//       announce it
//   (8) one tree of all three providers: down, up and across
//   (9) the four permission modes: the board never asks, and its message arrives
//   (10) after a crash in the middle of a turn: nothing is lost, nothing comes twice
//   (11) a task from the parent makes the child owe a result, one from the person does not; the net counts a word to the parent as heard
//   (13) a task of the parent that lies unread is newer than a stop: the child still owes its result
//   (12) what the person does counts as no automatic message, what chats do counts once per message
//
// Sabotages, each seen red:
//   child-reports.js turnEvents: "begins" of a turn that follows not asked                          => (1) "of THAT turn"
//   child-reports.js runOver: boardTurnOver left out / only behind the return for a parked turn     => (1), (2), (3)
//   wakes.js boardPartsDelivered: the rows not marked                                               => (1)
//   child-reports.js settleChat: reports and board in two messages                                  => (4)
//   input-holds.js: the kind "board" held at an open card                                           => (5)
//   child-reports.js settleSoon: recheckUnread left out / wake.js recheckUnread: the emptied message stays => (6)
//   wakes.js holds: the assignee not looked at / what the task waits for not looked at              => (6)
//   wakes.js holds: an answer falls with the entry / with a reply another chat deleted              => (7)
//   child-reports.js settleChat: the change of an entry a held report names is told                 => (7)
//   child-reports.js settleSoon: boardTargetsDue not asked                                          => (8)
//   wakes.js boardPartsDelivered: nobody owes / everybody owes                                      => (8), (11)
//   child-reports.js heardByMessage: the board not asked                                            => (11)
//   wake.js wakeChat: the person's doing counted / adding to an unread message counted              => (12)
//   child-reports.js boardChanged: the person's doing is no word of the person                      => (12)
//   child-reports.js fromParent: the kind "board" not known / every such message is the parent's    => (13)
//   wakes.js boardAsksChild: a freed task in another form than board-message.js writes it           => (13)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import test from "node:test";

import { settleSoon } from "../electron/server/chats/child-reports.js";
import { T } from "../electron/server/i18n.js";
import { postAsk } from "../electron/server/runs/ask.js";
import { pendingPermissions } from "../electron/server/runs/permissions.js";
import { pendingRunInputs, runChildren, runWaiting, running } from "../electron/server/runs/state.js";
import * as store from "../electron/server/store.js";
import { MODEL, PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

const settled = () => new Promise((resolve) => { settleSoon(); setImmediate(resolve); });
const at = (chat) => `chat:${chat.id}`;
const board = (args) => ["tool", "cbase_board", args];
/** Its provider takes nothing in the middle of a turn: what comes in waits in the queue. */
const deaf = (chat) => { const child = runChildren.get(chat.id); if (child) child.cbaseInject = () => false; };
const versionOf = (n) => { const e = store.boardEntry(n); return Math.max(e.textVersion, e.metaVersion); };
const LIMIT = "You've hit your session limit · resets 11pm (Europe/Berlin)";

/** A lead with children at rest: `kids(...titles)`. `heard(chat)`: the texts of the board's messages in it. */
const withBoard = (run, opts) => withProviders(async (ctx) => {
  const quiet = async () => { await ctx.waitForQuiet(); await settled(); await ctx.waitForQuiet(); };
  const heard = async (chat) => (await ctx.messages(chat.id)).filter((m) => m.kind === "board").map((m) => m.text);
  const kids = async (lead, provider, ...titles) => {
    const all = [];
    for (const title of titles) all.push(await ctx.kid(lead.id, title, [["say", "ready"]], { model: MODEL[provider], wake: "never" }));
    await quiet();
    for (const c of all) store.clearOwes(c.id); // nobody is told of `never`, so it would still owe its first turn
    return all;
  };
  const human = (chat, method, rest, body) => ctx.call(method, `/api/chats/${chat.id}/board${rest}`, body);
  const errors = () => ctx.calls().filter((c) => c.error);
  await run({ ...ctx, quiet, heard, kids, human, errors });
}, opts);
const turnsOf = (ctx, part) => ctx.turns().filter((t) => t.text.includes(part));

for (const p of PROVIDERS) {
  test(`(1) ${p}: at the end of the turn, as one message`, () => withBoard(async (ctx) => {
    const lead = await ctx.chatAt(p);
    const [anna] = await ctx.kids(lead, p, "Anna");
    await ctx.write(lead.id, [
      board({ action: "create", title: "Build the list", text: "With paging.", assignee: at(anna) }),
      board({ action: "create", title: "Which colour", text: "Look at this too.", assignee: at(anna) }),
      ["gate", "lead"], ["say", "given"],
    ]);
    await ctx.gate.reached("lead");
    await settled();
    assert.deepEqual([await ctx.heard(anna), store.openBoardWakes({ target: anna.id }).map((w) => w.held)], [[], [true, true]], "nothing in the middle of the turn");
    ctx.gate.open("lead");
    await ctx.quiet();
    assert.deepEqual(ctx.errors(), []);
    const [text, ...more] = await ctx.heard(anna);
    assert.deepEqual(more, [], "one message");
    assert.deepEqual(text.split("\n"), [
      `- [b1] assigned by "Lead" (${at(lead)}) — "Build the list": With paging.`,
      `- [b2] assigned by "Lead" (${at(lead)}) — "Which colour": Look at this too.`,
    ]);
    const read = turnsOf(ctx, "[b1] assigned by");
    assert.deepEqual([read.map((t) => t.p), read[0].text.includes("[b2] assigned by"), read[0].text.includes("[cbase — message for you]")], [[p], true, true], "read once, in one turn, behind its frame");
  }));

  for (const [how, last] of [["failed", ["fail", "BROKEN"]], ["stopped", ["gate", "never"]]]) {
    test(`(2) ${p}: … also of a turn that was ${how}`, () => withBoard(async (ctx) => {
      const lead = await ctx.chatAt(p);
      const [anna] = await ctx.kids(lead, p, "Anna");
      await ctx.write(lead.id, [board({ action: "create", title: "Build it", assignee: at(anna) }), last]);
      if (how === "stopped") {
        await ctx.gate.reached("never");
        await settled();
        assert.deepEqual(await ctx.heard(anna), []);
        await ctx.call("POST", `/api/chats/${lead.id}/stop`);
      }
      await ctx.waitForTruthy(async () => (await ctx.heard(anna)).length, "Anna hears of it");
      await ctx.quiet();
      assert.equal((await ctx.heard(anna)).length, 1);
      assert.deepEqual(store.openBoardWakes({ target: anna.id }), []);
    }));
  }

  test(`(1) ${p}: … of THAT turn, although the run goes on with the next message`, () => withBoard(async (ctx) => {
    const lead = await ctx.chatAt(p);
    const [anna] = await ctx.kids(lead, p, "Anna");
    await ctx.write(lead.id, [["gate", "one"], board({ action: "create", title: "First", assignee: at(anna) }), ["say", "one"]]);
    await ctx.gate.reached("one");
    await ctx.write(lead.id, [["gate", "two"], ["say", "two"]]);
    ctx.gate.open("one");
    await ctx.gate.reached("two");
    await ctx.waitForTruthy(async () => (await ctx.heard(anna)).length === 1, "Anna hears of the first turn while the second runs");
    ctx.gate.open("two");
    await ctx.quiet();
  }));

  test(`(4) ${p}: report and board are one message to the parent`, () => withBoard(async (ctx) => {
    const lead = await ctx.chatAt(p);
    await ctx.write(lead.id, [board({ action: "create", title: "Colours", text: "Which ones?", status: "open" }), ["say", "ok"]]);
    await ctx.quiet();
    const [anna] = await ctx.kids(lead, p, "Anna");
    store.setWakeMode(anna.id, "each");
    await ctx.write(anna.id, [
      board({ action: "reply", id: "b1", text: "Blue, or green?", mention: [at(lead)] }),
      ["report", "done", "LIST-BUILT", ["src/list.js"]], ["say", "bye"],
    ]);
    await ctx.quiet();
    assert.deepEqual(ctx.errors(), []);
    const got = await ctx.messages(lead.id);
    assert.equal(got.length, 1, JSON.stringify(got));
    assert.deepEqual([got[0].kind, got[0].address, got[0].text.split("\n")], ["board", at(anna), [
      `- "Anna" (${at(anna)}) — done: LIST-BUILT · ${T("References")}: src/list.js`,
      `- [b1] mentioned by "Anna" (${at(anna)}) — "Colours": Blue, or green?`,
    ]]);
    assert.equal(turnsOf(ctx, "LIST-BUILT").length, 1, "read in one turn");
  }));

  test(`(5) ${p}: the person's word goes at once, as the person's`, () => withBoard(async (ctx) => {
    const lead = await ctx.chatAt(p);
    await ctx.write(lead.id, [board({ action: "create", title: "Keep the old data?", text: "All of it?", mention: ["human"] }), ["say", "asked"]]);
    await ctx.quiet();
    assert.deepEqual(ctx.errors(), []);
    assert.equal((await ctx.human(lead, "POST", "/b1/replies", { text: "Yes, keep it.\nAll of it." })).status, 201);
    await ctx.quiet();
    assert.deepEqual(await ctx.heard(lead), [`- [b1] answer from the person — "Keep the old data?" (title by "Lead"), to your question "All of it?"\n> Yes, keep it.\n> All of it.`]);
    const [read] = turnsOf(ctx, "answer from the person —");
    assert.ok(read.text.includes("&gt; Yes, keep it."), "in front of the model");

    // At work, and with a question card open: it waits for the card no more than for anything else.
    await ctx.write(lead.id, [board({ action: "create", title: "And the logs?", mention: ["human"] }), ["gate", "work"], ["say", "on"]]);
    await ctx.gate.reached("work");
    postAsk(lead.id, [{ question: "Red?", options: [{ label: "Yes" }, { label: "No" }] }]);
    await ctx.human(lead, "POST", "/b2/replies", { text: "Drop the logs." });
    await settled();
    ctx.gate.open("work");
    await ctx.waitForTruthy(async () => (await ctx.heard(lead)).length === 2, "the second answer");
    assert.ok((await ctx.heard(lead))[1].endsWith("\n> Drop the logs."));
  }));

  test(`(6) ${p}: free, taken back, and free again`, () => withBoard(async (ctx) => {
    const lead = await ctx.chatAt(p);
    const [anna, bert] = await ctx.kids(lead, p, "Anna", "Bert");
    await ctx.write(lead.id, [
      board({ action: "create", title: "Interface", assignee: "me", status: "in_progress" }),
      board({ action: "create", title: "Surface", assignee: at(anna), after: ["b1"] }),
      board({ action: "create", title: "Given on", assignee: at(anna) }),
      board({ action: "change", id: "b3", version: 3, assignee: at(bert) }),
      ["say", "planned"],
    ]);
    await ctx.quiet();
    assert.deepEqual(ctx.errors(), []);
    assert.deepEqual([(await ctx.heard(anna)).length, (await ctx.heard(bert)).length], [0, 1], "one waits, the other went to Bert");
    // Anna is at work, so the word lies in her queue unread: the provider takes nothing in the middle of a turn.
    await ctx.write(anna.id, [["gate", "anna"], ["say", "x"]]);
    await ctx.gate.reached("anna");
    deaf(anna);
    const status = async (to) => { const r = await ctx.human(lead, "PATCH", "/b1", { version: versionOf(1), status: to }); assert.equal(r.status, 200, JSON.stringify(r)); };
    await status("done");
    await settled();
    assert.match(pendingRunInputs.get(anna.id)?.[0]?.display || "", /\[b2\] free/, "it lies there");
    await status("in_progress");
    await settled();
    assert.equal(pendingRunInputs.get(anna.id)?.length || 0, 0, "taken back, and no empty message left");
    await status("done");
    await settled();
    ctx.gate.open("anna");
    await ctx.quiet();
    assert.deepEqual(await ctx.heard(anna), ['- [b2] free, by the person — "Surface" (title by "Lead")'], "once, for the last time it became free");
  }));

  test(`(11) ${p}: who gave the task decides whether the child owes a result`, () => withBoard(async (ctx) => {
    const lead = await ctx.chatAt(p);
    const [anna] = await ctx.kids(lead, p, "Anna");
    store.setWakeMode(anna.id, "each");
    assert.equal((await ctx.human(lead, "POST", "", { title: "From the person", assignee: at(anna) })).status, 201);
    await ctx.quiet();
    assert.deepEqual([(await ctx.heard(anna)).length, (await ctx.messages(lead.id)).length], [1, 0], "she rests without a report, and nobody is told");
    await ctx.write(lead.id, [board({ action: "create", title: "From the lead", assignee: at(anna) }), ["say", "given"]]);
    await ctx.quiet();
    const net = await ctx.reports(lead.id);
    assert.deepEqual([net.length, net[0].address, net[0].text.includes(T("It has stopped working."))], [1, at(anna), true], "the net");
    // A word to the parent on the board is one it has heard.
    const steps = plan([board({ action: "reply", id: "b2", text: "Half of it stands.", mention: [at(lead)] }), ["say", "bye"]]);
    await ctx.write(lead.id, [["tool", "cbase_agent_send", { to: at(anna), message: steps }], ["say", "again"]]);
    await ctx.quiet();
    assert.deepEqual(ctx.errors(), []);
    const word = await ctx.heard(lead);
    assert.deepEqual([word.length, word[0].includes(T("It has stopped working.")), (await ctx.reports(lead.id)).length, ctx.owes(anna.id)], [1, false, 1, false], "no net beside or behind it");
  }));
}

test("(3) a usage limit: what was held goes, although the turn is not over", () => withBoard(async (ctx) => {
  const lead = await ctx.chatAt("claude");
  const [anna] = await ctx.kids(lead, "claude", "Anna");
  await ctx.write(lead.id, [board({ action: "create", title: "Build it", assignee: at(anna) }), ["background", "bg"], ["failstay", LIMIT]]);
  await ctx.waitForTruthy(() => runWaiting.has(lead.id), "the limit, with the process still there");
  await ctx.waitForTruthy(async () => (await ctx.heard(anna)).length === 1, "Anna works on");
  await ctx.call("POST", `/api/chats/${lead.id}/stop`);
  // … and parked, the process gone.
  const other = await ctx.chatAt("claude", { title: "Other" });
  const [bert] = await ctx.kids(other, "claude", "Bert");
  await ctx.write(other.id, [board({ action: "create", title: "Build that", assignee: at(bert) }), ["fail", LIMIT]]);
  await ctx.waitForTruthy(async () => (await ctx.heard(bert)).length === 1, "Bert works on");
  assert.equal(store.getPendingResume(other.id)?.kind, "run", "parked");
}));

test("(7) an answer is held by nothing; a held report is not told apart", () => withBoard(async (ctx) => {
  const lead = await ctx.chatAt("claude");
  const [anna, bert] = await ctx.kids(lead, "claude", "Anna", "Bert");
  for (const c of [anna, bert]) store.setWakeMode(c.id, "all");
  await ctx.write(anna.id, [board({ action: "create", title: "Red?", mention: ["human"] }), ["gate", "a"], ["say", "x"]]);
  await ctx.gate.reached("a");
  deaf(anna);
  await ctx.human(lead, "POST", "/b1/replies", { text: "Red." });
  await ctx.write(lead.id, [
    board({ action: "delete", id: "b1", reply: 1, version: store.boardReply(1, 1).version }), board({ action: "delete", id: "b1", version: versionOf(1) }), ["say", "tidied"],
  ]);
  await ctx.waitForTruthy(() => ctx.calls().length === 3 && !running.has(lead.id), "the lead has deleted it");
  assert.deepEqual([ctx.errors(), Boolean(store.boardEntry(1).deletedAt)], [[], true]);
  await settled();
  ctx.gate.open("a");
  await ctx.quiet();
  assert.match((await ctx.heard(anna)).join("\n"), /answer from the person — "Red\?"[^\n]*\n> Red\./, "a chat threw away the reply and the entry; the word was given");

  await ctx.write(lead.id, [
    board({ action: "create", title: "A", assignee: at(anna), status: "in_progress" }), board({ action: "create", title: "B", assignee: at(bert), status: "in_progress" }),
    board({ action: "follow", id: "b2" }), ["say", "given"],
  ]);
  await ctx.quiet();
  const before = (await ctx.messages(lead.id)).length;
  store.setOwes(bert.id);
  await ctx.write(bert.id, [["gate", "b"], ["report", "done", "RESULT-B"], ["say", "b"]]);
  await ctx.gate.reached("b");
  store.setOwes(anna.id);
  await ctx.write(anna.id, [["report", "done", "RESULT-A"], ["say", "a"]]);
  await ctx.waitForTruthy(() => store.dueReports(anna.id).length && !running.has(anna.id), "Anna is done");
  await settled();
  assert.equal(store.boardEntry(2).status, "done");
  assert.equal((await ctx.messages(lead.id)).length, before, "her report waits for Bert, and so does the news of her entry");
  ctx.gate.open("b");
  await ctx.quiet();
  const got = (await ctx.messages(lead.id)).slice(before);
  assert.deepEqual([got.length, got[0].text.includes("RESULT-A"), got[0].text.includes("RESULT-B"), /followed/.test(got[0].text)], [1, true, true, false], got[0].text);
}));

test("(8) one tree of three providers: down, up and across", () => withBoard(async (ctx) => {
  const lead = await ctx.chatAt("claude");
  const [cody] = await ctx.kids(lead, "codex", "Cody");
  const [ora] = await ctx.kids(cody, "openrouter", "Ora");
  const [clara] = await ctx.kids(lead, "claude", "Clara");
  await ctx.write(cody.id, [
    board({ action: "create", title: "Down", assignee: at(ora) }), board({ action: "create", title: "Up", mention: [at(lead)] }),
    board({ action: "create", title: "Across", mention: [at(clara)] }), ["say", "said"],
  ]);
  await ctx.quiet();
  assert.deepEqual(ctx.errors(), []);
  const heard = Object.fromEntries(await Promise.all([lead, cody, ora, clara].map(async (c) => [c.title, await ctx.heard(c)])));
  const by = `by "Cody" (${at(cody)})`;
  assert.deepEqual(heard, { Lead: [`- [b2] mentioned ${by} — "Up"`], Cody: [], Ora: [`- [b1] assigned ${by} — "Down"`], Clara: [`- [b3] mentioned ${by} — "Across"`] });
  assert.deepEqual(ctx.turns().filter((t) => /\[b[123]\] (assigned|mentioned)/.test(t.text)).map((t) => t.p).sort(), ["claude", "claude", "openrouter"]);
  assert.deepEqual([ctx.owes(ora.id), ctx.owes(clara.id)], [true, false], "a task of the own parent, a word of another chat");
}));

test("(9) the four permission modes: no card, and the message arrives", () => withBoard(async (ctx) => {
  for (const p of PROVIDERS) {
    for (const permissionMode of ["plan", "default", "acceptEdits", "bypassPermissions"]) {
      const lead = await ctx.chatAt(p, { title: `Lead ${permissionMode}`, permissionMode });
      const [kid] = await ctx.kids(lead, p, "Anna");
      const before = ctx.calls().length;
      await ctx.write(lead.id, [board({ action: "create", title: "Build it", assignee: at(kid), status: "open" }), board({ action: "read" }), ["say", "x"]]);
      await ctx.waitForTruthy(async () => pendingPermissions.size || (await ctx.heard(kid)).length, `${p}, ${permissionMode}`);
      assert.equal(pendingPermissions.size, 0, `${p}, ${permissionMode}: no card`);
      await ctx.quiet();
      assert.deepEqual([store.getChat(kid.id).permissionMode, ctx.calls().slice(before).map((c) => c.error)], [permissionMode, [false, false]], `${p}, ${permissionMode}`);
    }
  }
}));

test("(10) a crash in the middle of the turn: nothing lost, nothing twice", () => withBoard(async (ctx) => {
  const lead = await ctx.chatAt("claude");
  const anna = await ctx.kid(lead.id, "Anna", [["say", "ready"]], { wake: "never" });
  await ctx.waitForTruthy(async () => (await ctx.call("GET", `/api/chats/${lead.id}/tree`)).body.members.find((m) => m.id === anna.id).state === "idle", "Anna rests");
  await ctx.write(lead.id, [board({ action: "create", title: "ONLY-ONE", assignee: at(anna) }), ["gate", "g"], ["say", "x"]]);
  await ctx.gate.reached("g");
  assert.equal(ctx.calls().length, 1);
  await ctx.crash();
  ctx.gate.open("g");
  await ctx.waitForTruthy(async () => (await ctx.heard(anna)).length, "Anna hears of it");
  await ctx.waitForQuiet();
  // The turn is repeated from its beginning, so the second run creates an entry of its own; each is told once.
  const lines = (await ctx.heard(anna)).join("\n").split("\n");
  assert.equal(new Set(lines).size, lines.length, lines.join("\n"));
  assert.equal(lines.filter((l) => l.startsWith("- [b1] assigned")).length, 1, lines.join("\n"));
}, { childProcess: true }));

test("(12) counted: once per message of chats, never for the person", () => withBoard(async (ctx) => {
  const lead = await ctx.chatAt("claude");
  const [anna] = await ctx.kids(lead, "claude", "Anna");
  const wakes = () => store.treeWakes(lead.id).wakes;
  await ctx.write(lead.id, [["say", "hello"]]); // begins anew
  await ctx.quiet();
  assert.equal(wakes(), 0);
  await ctx.write(lead.id, [board({ action: "create", title: "A", assignee: at(anna) }), board({ action: "create", title: "B", assignee: at(anna) }), ["say", "x"]]);
  await ctx.quiet();
  assert.deepEqual([(await ctx.heard(anna)).length, wakes()], [1, 1], "two things, one message");
  await ctx.human(lead, "POST", "/b1/replies", { text: "Look.", mentions: [at(anna)] });
  await ctx.quiet();
  assert.deepEqual([(await ctx.heard(anna)).length, wakes()], [2, 0], "the person's word is progress and no automatic message");
  await ctx.write(anna.id, [["gate", "a"], ["say", "a"]]);
  await ctx.gate.reached("a");
  deaf(anna);
  for (const title of ["C", "D"]) {
    assert.equal((await ctx.call("POST", `/api/chats/${lead.id}/agent-board`, { action: "create", title, assignee: at(anna) })).status, 200);
    await settled();
  }
  assert.deepEqual([pendingRunInputs.get(anna.id).length, wakes()], [1, 1], "added to the message she has not read yet");
  ctx.gate.open("a");
  await ctx.quiet();
  // A status is what the person did, not what they said: nobody puts words into their mouth.
  await ctx.write(lead.id, [board({ action: "create", title: "Drop it?", text: "Or not?", mention: ["human"] }), ["say", "x"]]);
  await ctx.quiet();
  await ctx.human(lead, "PATCH", "/b5", { version: versionOf(5), status: "done" });
  await ctx.quiet();
  assert.deepEqual(await ctx.heard(lead), ['- [b5] answer from the person — "Drop it?" (text by cbase), to your question "Or not?": status is now done']);
}));

for (const from of ["parent", "other", "parent, set free by another"]) {
  test(`(13) stopped, with a task of the ${from}, unread behind it`, () => withBoard(async (ctx) => {
    const lead = await ctx.chatAt("claude");
    const [anna, bert] = await ctx.kids(lead, "claude", "Anna", "Bert");
    store.setWakeMode(anna.id, "each");
    await ctx.write(lead.id, [["tool", "cbase_agent_send", { to: at(anna), message: plan([["gate", "a"], ["say", "a"]]) }], ["say", "sent"]]);
    await ctx.gate.reached("a");
    deaf(anna);
    const text = plan([["gate", "b"], ["report", "done", "THE-RESULT"], ["say", "b"]]);
    const tool = async (chat, args) => assert.equal((await ctx.call("POST", `/api/chats/${chat.id}/agent-board`, args)).status, 200);
    const freed = from.includes("free");
    if (freed) await tool(bert, { action: "create", title: "Before", assignee: "me", status: "in_progress" });
    await tool(from === "other" ? bert : lead, { action: "create", title: "Next", text, assignee: at(anna), ...(freed ? { after: ["b1"] } : {}) });
    if (freed) {
      await tool(bert, { action: "change", id: "b1", version: versionOf(1), status: "done" });
      await settled();
      assert.match(pendingRunInputs.get(anna.id)?.[0]?.display || "", /\[b2\] free, by &quot;Bert&quot; \(chat:/);
    }
    await settled();
    assert.equal(ctx.owes(anna.id), true);
    await ctx.call("POST", `/api/chats/${anna.id}/stop`, {});
    await ctx.gate.reached("b");
    await settled();
    assert.equal(ctx.owes(anna.id), from !== "other");
    ctx.gate.open("b");
    await ctx.quiet();
    assert.equal((await ctx.messages(lead.id)).filter((m) => m.text.includes("THE-RESULT")).length, 1);
  }));
}
