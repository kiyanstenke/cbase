// What a chat of OpenRouter on a connected machine promises at its edges: the moments between two steps, in which the machine goes, somebody says stop, or
// this server ends. machine-openrouter-away.test.js has the steps themselves.
//
// SABOTAGE (each seen red):
//   · engine.js without the wait at the head of the loop: the model is asked while the machine is away · without the one behind a yes: a command nobody
//     started counts as begun · without the signal for its hooks: a stop waits for them · index.js that runs it without a prepared machine
//   · engine-run.js without `turnWorks`: the machine may sleep or take another version between two commands · without `dismissRunsOf`: a turn begins beside
//     what an earlier one left · whose tracks do not hear "paused" or "unproved" · `carried` without `without`: the answer promises a file that is not there
//     · whose `there` does not ask for the permission: the turn goes on without it · without `translates`: a message names a path of this server · an agent that brings nothing home
//   · engine-again.js without `endCommands`: a hook of the server before runs on beside the turn
//   · adopt.js without `gone` behind the open calls: the turn goes on at a place the chat has left · without `settling.has`: two results for one call ·
//     that never gives up
//   · process.js that ends a taken over command because of its long output · permissions.js placeOfCall without one of its two special cases
//   · channel.js `restGone` or `disconnect` without `goings`: a turn waits for a machine that never comes · fileAccess.js without the word for a lost tool
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { GO_ON } from "../electron/server/machines/go-on.js";
import { prepareRun } from "../electron/server/machines/run.js";
import { openFolder } from "../electron/server/machines/belongings.js";
import { runChat } from "../electron/server/providers/index.js";
import { runsThere } from "../electron/server/runs/machine-run.js";
import { instanceOfChat } from "../electron/server/runs/instance.js";
import { createOutputLocation } from "../electron/server/runs/outputs.js";
import { placeOfCall } from "../electron/server/runs/permissions.js";
import { running } from "../electron/server/runs/state.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { bash, resultsIn, systemOf, withEngineThere } from "./machine-openrouter-bench.mjs";

const at = (b, name) => path.join(b.folder, name);
const lines = (b, name) => { try { return fs.readFileSync(at(b, name), "utf8").trim().split("\n").length; } catch { return 0; } };
const ofAgent = (r) => systemOf(r).includes("You are a SUBAGENT");
const away = (b) => waitForTruthy(async () => (await b.call("GET", "/api/runs/active")).machineTurns.length === 1, "the server knows that the machine is away");
const some = async (b, n = 30) => { for (let i = 0; i < n; i++) await b.call("GET", "/api/machines"); };
const hook = (b, event, command, matcher = "") => b.call("PUT", "/api/agent-hooks", { hooks: [{ event, matcher, command }] });
const stop = (b) => b.call("POST", `/api/chats/${b.chat.id}/stop`, {});
const ofTurn = (b) => b.machine.frames().filter((f) => f.t === "turn").map((f) => f.on);
const INSIDE = { inProcess: true };

test("a call is answered while the machine is away, by the no of a person: the model is asked when that is back, not before", () => {
  const rounds = [{ tools: [bash("echo ran >> once")] }];
  return withEngineThere(rounds, async (b) => {
    await b.call("PATCH", `/api/chats/${b.chat.id}`, { permissionMode: "default" });
    await b.send("Work");
    const { requestId } = await b.card();
    b.wire.cut();
    await away(b);
    await b.call("POST", `/api/chats/${b.chat.id}/permission-decision`, { requestId, behavior: "deny" });
    await waitForTruthy(async () => (await b.calls())[0].result, "the call has its answer");
    await some(b);
    assert.equal(b.seen.length, 1);
    b.wire.mend();
    await b.ended();
    assert.deepEqual([b.seen.length, lines(b, "once")], [2, 0]);
  });
});

test("the yes comes while the machine is away: the command has not begun, and a new server knows that", () => {
  const rounds = [{ tools: [bash("echo ran >> once; echo one")] }];
  return withEngineThere(rounds, async (b) => {
    await b.call("PATCH", `/api/chats/${b.chat.id}`, { permissionMode: "default" });
    await b.send("Work");
    const { requestId } = await b.card();
    b.wire.cut();
    await away(b);
    await b.call("POST", `/api/chats/${b.chat.id}/permission-decision`, { requestId, behavior: "allow" });
    await some(b);
    await b.crash();
    b.wire.mend();
    await b.ended();
    assert.match((await b.calls())[0].result, /did not run/);
    assert.equal(lines(b, "once"), 0);
  });
});

test("Stop waits for no hook of the tool that is about to run, and the tool does not run", () => {
  const rounds = [{ tools: [["Write", { file_path: "w.txt", content: "x" }]] }];
  return withEngineThere(rounds, async (b) => {
    await b.crash({ env: { CBASE_HOOK_DEADLINE_MS: "3600000" } }); // its deadline is not what ends it
    await hook(b, "PreToolUse", `${b.gate("hook")}; echo over > hook.over`, "Write");
    await b.send("Work");
    await b.reached("hook");
    await stop(b);
    await b.over();
    await b.machine.forgotten();
    assert.deepEqual([fs.existsSync(at(b, "hook.over")), fs.existsSync(at(b, "w.txt"))], [false, false]);
  });
});

test("the loop does not begin for a machine nobody has prepared", () => withEngineThere([], async (b) => {
  const { run: _run, ...instance } = instanceOfChat(store.getChat(b.chat.id));
  assert.throws(() => runChat({ providerId: "openrouter", spec: { instance, cwd: instance.root, input: "Work", systemPrompt: "", model: "m1" }, onEvent() {} }), { code: "MACHINE_PLACE" });
  assert.equal(b.seen.length, 0);
}, INSIDE));

test("the machine knows from the beginning of a turn to its end that somebody works there, across a restart of the server too", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [bash(b.gate("one"))] });
    await b.send("Work");
    await b.reached("one");
    assert.deepEqual(ofTurn(b), [true]);
    await b.crash();
    await waitForTruthy(b.running, "the chat goes on");
    await waitForTruthy(() => ofTurn(b).length === 2, "the new server says so before the command is over");
    b.open("one");
    await b.ended();
    await waitForTruthy(() => ofTurn(b).at(-1) === false, "and when it is over");
  });
});

test("a turn does not begin beside a command an earlier one left behind", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [bash(b.gate("one"))] });
    await b.send("Work");
    await b.reached("one");
    const chat = store.getChat(b.chat.id), instance = instanceOfChat(chat);
    let ready = false;
    const mine = runsThere.get(chat.id);
    const next = prepareRun({ instance, input: "Next", mcpServers: {} }, { chat, providerId: "openrouter", startedAt: 1, given: {}, folder: await openFolder(chat, instance) }).then((run) => { ready = true; return run; });
    await some(b);
    assert.equal(ready, false);
    b.open("one");
    (await next).close();
    runsThere.set(chat.id, mine);
    await b.ended();
  }, INSIDE);
});

test("the history says when the disk there is full, and when something may still run there", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [bash(b.gate("one"))] });
    await b.send("Work");
    await b.reached("one");
    const child = Object.assign(new EventEmitter(), { giveUp() {}, forget() {}, end: {} });
    runsThere.get(b.chat.id).began(child);
    child.emit("paused", "disk");
    child.emit("unproved");
    child.emit("exit");
    const hints = (await b.messages()).filter((m) => m.role === "hint").map((m) => m.text).join("\n");
    assert.match(hints, /(Platte|disk).*(voll|full)/i);
    assert.match(hints, /Fake machine/);
    b.open("one");
    await b.ended();
  }, INSIDE);
});

test("a tool of cbase names a file that cannot be brought there: its answer says so", () => {
  let first = true, file;
  const full = Promise.withResolvers();
  return withEngineThere(async (r) => {
    if (ofAgent(r)) { await full.promise; return { text: `Look at ${file}` }; }
    if (!first) return null;
    first = false;
    return { tools: [["mcp__cbase__cbase_agent", { description: "Look", prompt: "Look", run_in_background: false }]] };
  }, async (b) => {
    file = path.join(createOutputLocation(b.chat.id), "report.txt");
    await b.send("Work");
    await b.asked(2);
    fs.writeFileSync(file, "REPORT");
    await b.machine.fullDisk(true);
    full.resolve();
    await b.ended();
    await b.machine.fullDisk(false);
    const [answer] = Object.values(resultsIn(b.seen.at(-1)));
    assert.match(answer, /could not copy to this machine[^]*report\.txt/);
    assert.ok(!answer.includes(file), "and names no path of the server");
  }, INSIDE);
});

test("a message into the middle of a turn brings its attachment along, and names it by its place there", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [bash(b.gate("one"))] });
    await b.send("Work");
    await b.reached("one");
    const r = await fetch(`${b.base}/api/chats/${b.chat.id}/attachments?name=late.txt`, { method: "POST", headers: { "Content-Type": "text/plain", Connection: "close" }, body: "LATE" });
    await b.call("POST", `/api/chats/${b.chat.id}/message`, { text: "THIS-TOO", attachments: [await r.json()] });
    b.open("one");
    await waitForTruthy(() => b.seen.some((q) => JSON.stringify(q.messages).includes("THIS-TOO")), "the model has it");
    await b.over();
    const [file] = /[^\s"\\]+late[^\s"\\]*\.txt/.exec(JSON.stringify(b.seen.find((q) => JSON.stringify(q.messages).includes("THIS-TOO")).messages));
    assert.ok(file.startsWith(b.machine.home), file);
    assert.equal(fs.readFileSync(file, "utf8"), "LATE");
  });
});

test("what an agent made for the person comes home when it is through, also behind the turn of its chat", () => {
  const go = Promise.withResolvers();
  const woken = Promise.withResolvers();
  let begun = 0, looked = false;
  return withEngineThere(async (r) => {
    if (ofAgent(r)) { if (looked) return { text: "REPORT" }; looked = true; await go.promise; return { tools: [bash(`echo made > '${/[^\s"'\\`]*\/outputs/.exec(systemOf(r))?.[0]}/made.txt'`)] }; }
    if (begun++) return begun > 2 ? woken.promise : null; // the turn its report begins would bring the file as well
    return { tools: [["mcp__cbase__cbase_agent", { description: "Make", prompt: "Make" }]] };
  }, async (b) => {
    await b.send("Work");
    await b.ended();
    await waitForTruthy(() => looked, "the agent works");
    go.resolve();
    await waitForTruthy(() => fs.existsSync(path.join(createOutputLocation(b.chat.id), "made.txt")), "the file is here");
    woken.resolve({ text: "done" });
    await b.over();
  }, INSIDE);
});

test("a hook that ran when the server ended does not run on beside the turn", () => {
  const rounds = [{ tools: [["Write", { file_path: "w.txt", content: "x" }]] }, () => new Promise(() => {})];
  return withEngineThere(rounds, async (b) => {
    await hook(b, "PreToolUse", `${b.gate("hook")}; echo over > hook.over`, "Write");
    await b.send("Work");
    await b.reached("hook");
    await b.crash();
    await b.asked(2);
    const { ch } = b.machine.frames().find((f) => f.t === "start" && f.key?.includes(":hook-"));
    await waitForTruthy(() => b.machine.frames().some((f) => f.t === "stop" || f.t === "kill" || (f.t === "forget" && f.key?.includes(":hook-"))) || ch === undefined, "it is ended there");
    b.open("hook");
    await some(b);
    assert.equal(fs.existsSync(at(b, "hook.over")), false);
    assert.match((await b.calls())[0].result, /did not run/);
    await stop(b);
    await b.over();
  });
});

test("the chat is sent elsewhere while a new server waits for its command: the turn does not go on there", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [bash(`${b.gate("one")}; echo one`)] });
    await b.send("Work");
    await b.reached("one");
    await b.crash();
    await waitForTruthy(b.running, "the chat goes on");
    await waitForTruthy(() => ofTurn(b).length === 2, "it waits for the command");
    const other = path.join(b.machine.home, "other");
    fs.mkdirSync(other);
    await b.call("POST", `/api/chats/${b.chat.id}/place`, { place: MACHINE, folder: b.machine.remoteOf(other) });
    b.open("one");
    await b.over();
    for (const r of b.seen.slice(1)) assert.ok(!JSON.stringify(r.messages.at(-1)).includes(GO_ON), "it is no turn of that folder any more");
    assert.equal(b.machine.frames().filter((f) => f.t === "start" && f.program === "shell").length, 1);
  });
});

test("the connection breaks again and again while a new server waits for a command: it has one result", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [bash(`${b.gate("one")}; echo one`)] });
    await b.send("Work");
    await b.reached("one");
    await b.crash();
    await waitForTruthy(() => ofTurn(b).length === 2, "it waits for the command");
    const welcomes = () => b.machine.frames().filter((f) => f.t === "welcome").length;
    for (let i = 0; i < 2; i++) { const n = welcomes(); b.wire.cut(); await away(b); b.wire.mend(); await waitForTruthy(() => welcomes() > n, "it is back"); }
    b.open("one");
    await b.ended();
    assert.equal((await b.messages()).filter((m) => m.role === "tool_result").length, 1);
    assert.equal(b.seen.length, 2);
  });
});

test("a turn that brought the server down again and again is given up, and says so", () => {
  const rounds = [{ tools: [bash("echo one")] }, () => new Promise(() => {})];
  return withEngineThere(rounds, async (b) => {
    await b.send("Work");
    await b.asked(2);
    b.change("UPDATE active_runs SET attempts = 99");
    await b.crash();
    await waitForTruthy(async () => (await b.messages()).some((m) => m.role === "meta" && JSON.parse(m.text).gaveUp), "it says so");
    await b.over();
    assert.equal(b.seen.length, 2);
  });
});

test("a command a new server takes over may say more than the machine keeps: its end counts", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [bash(`i=0; while [ $i -lt 400 ]; do printf '%01000d\\n' $i; i=$((i+1)); done; ${b.gate("one")}; echo THE-END`)] });
    await b.send("Work");
    await b.reached("one");
    await b.crash();
    b.open("one");
    await b.ended();
    const [call] = await b.calls();
    assert.equal(call.isError, false, call.result.slice(-200));
    assert.match(call.result, /THE-END/);
  }, { limits: { journal: { tool: 100_000 } } });
});

test("whose rules hold for a call: where its turn runs, and nobody's where that is not known", () => withEngineThere([], async (b) => {
  assert.equal(placeOfCall(b.chat.id).machineId, MACHINE);
  running.add(b.chat.id);
  try { assert.equal(placeOfCall(b.chat.id), null, "a turn on this server, whatever place the chat has by now"); } finally { running.delete(b.chat.id); }
  store.updateChat(b.chat.id, { instance: "machine-gone" });
  assert.deepEqual(placeOfCall(b.chat.id), { kind: "machine", machineId: "-" });
}, INSIDE));

test("the service there crashes beneath a file tool: the answer says that nobody knows, and the tool does not run again", () => {
  const rounds = [{ tools: [["Write", { file_path: "w.txt", content: "x".repeat(4_000_000) }]] }];
  return withEngineThere(rounds, async (b) => {
    const half = b.wire.passed(1_500_000, () => b.wire.hold()); // the tool has begun, and waits for the rest of its text
    await b.send("Work");
    await half;
    await b.machine.crashNoted();
    await b.ended();
    assert.match((await b.calls())[0].result, /ended while it ran.*look before you do it again/);
    assert.equal(b.machine.frames().filter((f) => f.t === "start" && f.args?.includes("write")).length, 1);
    assert.equal(fs.existsSync(at(b, "w.txt")), false);
  });
});

test("the service there dies with a command in its hands that it has not started: the command runs once", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [bash("echo looked")] }, () => { still = b.machine.standsAt(1); return { tools: [bash("echo ran >> once; echo THE-END")] }; });
    let still;
    await b.send("Work");
    await waitForTruthy(() => still?.reached(), "it has the start");
    await b.machine.crash({ between: () => still.on() });
    await b.ended();
    const [, call] = await b.calls();
    assert.deepEqual([lines(b, "once"), call.isError], [1, false], call.result);
    assert.match(call.result, /THE-END/);
  });
});

test("the permission is taken back in the middle of a turn: nothing begins there any more, no request goes out, and the chat says why", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [bash(b.gate("one"))] }, { tools: [bash("echo ran >> once")] });
    await b.send("Work");
    await b.reached("one");
    await b.known({ grants: [] });
    b.open("one");
    await b.over();
    assert.deepEqual([b.seen.length, lines(b, "once")], [1, 0]);
    assert.match(JSON.stringify(await b.messages()), /Auf Fake machine hat niemand diesen Workspace freigegeben/);
    assert.equal((await b.messages()).filter((m) => m.role === "tool_result").length, 1, "what was done until then stands there");
  });
});

for (const gone of ["removed", "stopped"]) {
  test(`an agent waits for the machine to do its next step, and the machine is ${gone}: the agent ends, and its chat hears of it`, () => {
    const answer = Promise.withResolvers();
    let first = true;
    return withEngineThere((r) => {
      if (ofAgent(r)) return answer.promise;
      if (!first) return null;
      first = false;
      return { tools: [["mcp__cbase__cbase_agent", { description: "Look", prompt: "Look" }]] };
    }, async (b) => {
      await b.send("Work");
      await b.ended();
      await waitForTruthy(() => b.seen.some(ofAgent), "the agent works");
      b.wire.cut();
      await waitForTruthy(async () => !(await b.call("GET", "/api/machines")).machines.find((m) => m.id === MACHINE).connected, "the machine is away");
      answer.resolve({ tools: [bash("echo ran >> once")] });
      await some(b);
      const state = () => b.query("SELECT state FROM subagents WHERE chat_id = ?", b.chat.id)[0].state;
      assert.equal(state(), "running");
      if (gone === "removed") await b.forgetMachine(); else await b.known({ state: "stopped" });
      await waitForTruthy(() => state() !== "running", "it has ended");
      assert.equal(lines(b, "once"), 0);
    });
  });
}
