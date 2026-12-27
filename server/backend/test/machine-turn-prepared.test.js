// A turn on a connected machine that has not begun yet: its folder is asked for, its files go there. That takes as long as the machine and the network
// take. A stop does not wait for it, and a connection that breaks in the middle is no end: nothing has begun, so the turn waits and begins once.
//
// SABOTAGE (each seen red):
//   · state.js stopRun that does not end the preparation: the turn stands until the machine moves
//   · do-run.js that ends such a turn as failed: the message is lost, after a restart too · that only looks whether it was prepared: the same right before the start
//   · codex.js that makes a result of a first process nobody could reach: the same for Codex
//   · run.js or engine-run.js that does not look at the signal: what was stopped notes itself in the row of the next turn
//   · channel.js dismissRunsOf that waits for the hooks of the turn before: the next one stands
import assert from "node:assert/strict";
import test from "node:test";
import { waitForTruthy } from "./agent-harness.mjs";
import { withChatThere } from "./machine-bench.mjs";
import { bash, resultsIn, withEngineThere } from "./machine-openrouter-bench.mjs";

const HALF_WAY = 1_000_000;
const attach = async (b) => {
  const r = await fetch(`${b.base}/api/chats/${b.chat.id}/attachments?name=big.bin`, { method: "POST", headers: { "Content-Type": "application/octet-stream", Connection: "close" }, body: Buffer.alloc(12_000_000, 7) });
  return r.json();
};
const hints = async (b) => (await b.messages()).filter((m) => m.role === "hint").map((m) => m.text).join("\n");
/** One chat of each provider; `asked()`: how often a model was given something. */
const chatOf = (provider, run) => (provider === "openrouter"
  ? withEngineThere([], (b) => run({ ...b, asked: () => b.seen.length, answered: b.ended }))
  : withChatThere(provider, (b) => run({ ...b, asked: () => b.orders().length, answered: async () => { await b.reached(1); b.open(1); await b.said("part 1.2"); await b.over(); } })));

for (const provider of ["claude", "codex", "openrouter"]) {
  test(`${provider}: Stop while its files are on their way ends the turn, although the machine does not move`, () => chatOf(provider, async (b) => {
    const attachments = [await attach(b)];
    const half = b.wire.passed(HALF_WAY, () => b.wire.hold());
    await b.call("POST", `/api/chats/${b.chat.id}/message`, { text: "Work", attachments });
    await half;
    await b.call("POST", `/api/chats/${b.chat.id}/stop`, {});
    await b.over();
    assert.equal(b.row(), undefined);
    assert.equal(b.asked(), 0);
    assert.ok((await b.messages()).some((m) => m.role === "meta" && JSON.parse(m.text).aborted), "it counts as stopped, not as failed");
    b.wire.flow();
    await b.send("Next");
    await b.answered();
    assert.equal(b.asked(), 1);
  }));

  test(`${provider}: the connection breaks while its files are on their way: the turn begins once, when the machine is back`, () => chatOf(provider, async (b) => {
    const attachments = [await attach(b)];
    const half = b.wire.passed(HALF_WAY, () => b.wire.cut());
    await b.call("POST", `/api/chats/${b.chat.id}/message`, { text: "Work", attachments });
    await half;
    await waitForTruthy(async () => /nicht verbunden/.test(await hints(b)), "the history says what it waits for");
    assert.equal(b.asked(), 0);
    b.wire.mend();
    await b.answered();
    assert.equal(b.asked(), 1);
    assert.equal((await b.messages()).filter((m) => m.role === "user").length, 1);
    assert.doesNotMatch(await hints(b), /fehlgeschlagen/);
  }));
}

test("the machine comes back after a restart of the server, only for a moment: the turn is not given up, and goes on when it stays", () => {
  const rounds = [{ tools: [bash("echo first")] }, () => new Promise(() => {})];
  return withEngineThere(rounds, async (b) => {
    await b.send("Work on it");
    await b.asked(2);
    await attach(b); // goes along with whatever begins next
    b.wire.cut();
    await b.crash();
    const half = b.wire.passed(HALF_WAY, () => b.wire.cut());
    b.wire.mend();
    await half;
    await waitForTruthy(async () => /nicht verbunden/.test(await hints(b)), "the history says what it waits for");
    b.wire.mend();
    await b.ended();
    assert.equal(b.seen.length, 3);
    assert.equal(Object.values(resultsIn(b.seen[2]))[0], "first");
    assert.doesNotMatch(await hints(b), /fehlgeschlagen/);
  });
});

for (const provider of ["claude", "codex"]) {
  test(`${provider}: the same while its process goes on there: it is taken up when the machine stays, and nothing is ordered twice`, () => withChatThere(provider, async (b) => {
    await b.send("Work on it");
    await b.reached(1);
    b.wire.cut();
    await b.crash();
    const greeted = b.wire.passed(400, () => b.wire.cut());
    b.wire.mend();
    await greeted;
    for (let i = 0; i < 30; i++) await b.call("GET", "/api/machines");
    assert.equal(await b.running(), true);
    b.wire.mend();
    b.open(1);
    await b.said("part 1.2");
    await b.over();
    assert.equal(b.orders().length, 1);
    assert.doesNotMatch(await hints(b), /fehlgeschlagen/);
  }));
}

test("the hook at the end of a stopped turn does not hold up the next one", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    await b.crash({ env: { CBASE_HOOK_DEADLINE_MS: "3600000" } }); // its deadline is not what ends it
    await b.call("PUT", "/api/agent-hooks", { hooks: [{ event: "SessionEnd", command: b.gate("end") }] });
    rounds.push({ tools: [bash(b.gate("one"))] });
    await b.send("Work");
    await b.reached("one");
    await b.call("POST", `/api/chats/${b.chat.id}/stop`, {});
    await b.over();
    await b.reached("end");
    await b.send("Next");
    await b.asked(2);
    b.open("end");
    await b.ended();
  });
});

for (const provider of ["claude", "codex", "openrouter"]) {
  test(`${provider}: what was stopped in its preparation leaves the next turn alone`, () => chatInProcess(provider, async (b) => {
    const store = await import("../electron/server/store.js");
    const { runsThere } = await import("../electron/server/runs/machine-run.js");
    const { instanceOfChat } = await import("../electron/server/runs/instance.js");
    const { openFolder } = await import("../electron/server/machines/belongings.js");
    const { prepareRun } = await import("../electron/server/machines/run.js");
    const chat = store.getChat(b.chat.id), instance = instanceOfChat(chat);
    const folder = await openFolder(chat, instance);
    const stop = new AbortController();
    const spec = { instance, cwd: instance.root, input: "Work", systemPrompt: "", mcpServers: {}, workspaceId: chat.workspaceId };
    const prepared = prepareRun(spec, { chat, providerId: provider, startedAt: 1, given: {}, folder, signal: stop.signal });
    stop.abort();
    store.setActiveRun(chat.id, { prompt: "Next", startedAt: 2 });
    await assert.rejects(prepared, { name: "AbortError" });
    assert.equal(runsThere.has(chat.id), false);
    assert.equal(store.listActiveRuns().find((r) => r.chatId === chat.id).machineKey, "");
    store.clearActiveRun(chat.id);
  }));
}
const chatInProcess = (provider, run) => (provider === "openrouter" ? withEngineThere([], run, { inProcess: true }) : withChatThere(provider, run, { inProcess: true }));
for (const provider of ["claude", "codex"]) {
  test(`${provider}: the connection breaks between the preparation and the start: the turn begins once`, () => withChatThere(provider, async (b) => {
    const { noFromMachine, setMachineSeam } = await import("../electron/server/runtime/onMachine.js");
    const { machineRoots, refusalOf, startOnMachine } = await import("../electron/server/machines/channel.js");
    const { PROGRAMS } = await import("../electron/server/machines/protocol.js");
    let starts = 0;
    const start = (inst, frame, o) => {
      if (frame.purpose === "run" && !starts++) throw noFromMachine("MACHINE_OFFLINE", "Fake machine is not connected.");
      return startOnMachine(inst.machineId, frame, o);
    };
    setMachineSeam({ start, programs: PROGRAMS, tmp: (inst) => machineRoots(inst.machineId).tmp, refusal: (inst) => refusalOf(inst.machineId) }); // the server of the next test sets its own
    await b.send("Work");
    await b.reached(1);
    b.open(1);
    await b.said("part 1.2");
    await b.over();
    assert.deepEqual([starts, b.orders().length], [2, 1]);
    assert.doesNotMatch(await hints(b), /fehlgeschlagen/);
  }, { inProcess: true }));
}
