// A chat of OpenRouter on a connected machine whose connection breaks, whose server restarts or whose service crashes: the command that runs ends there,
// its result counts once, nothing begins before the machine is back, and nothing runs twice.
//
// SABOTAGE (each seen red):
//   · engine.js atMachine that does not wait: a tool is announced while the machine is away
//   · channel.js that does not keep the commands of a tool: a new server ends them
//   · engine-again.js that does not look for the command of a call: no result · that leaves an open call open: the call has no answer
//   · engine-run.js that forgets a command at its end, not after its row: the result of the first of two is lost
//   · adopt.js that sends the message again, not the sentence to go on · without the look whether the chat is still there
//   · adopt.js whose Stop does not end the waiting for a command · tools-there.js without the word for a lost command
//   · gate.js that lets a turn begin without its machine: the model is asked while it is away
//   · server.js without loadRunInputs: neither the queued message nor the report of the agent reaches the model after the restart
//   · git-run.js that takes a begun file tool back when the connection breaks · whose stop waits for the machine
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { machineOnline } from "../electron/server/machines/channel.js";
import { GO_ON } from "../electron/server/machines/go-on.js";
import { instanceOfChat } from "../electron/server/runs/instance.js";
import { commandRun } from "../electron/server/runtime/git-run.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { bash, resultsIn, systemOf, withEngineThere } from "./machine-openrouter-bench.mjs";

/** A command that notes that it ran, stands at its gate and says its word. */
const counted = (b, name, word = name) => bash(`echo ran >> ${name}.count; ${b.gate(name)}; echo ${word} | tee ${name}.over`);
const ran = (b, name) => { try { return fs.readFileSync(path.join(b.folder, `${name}.count`), "utf8").trim().split("\n").length; } catch { return 0; } };
const overThere = (b, name) => waitForTruthy(() => fs.existsSync(path.join(b.folder, `${name}.over`)), `${name} has ended there`);
const away = (b) => waitForTruthy(async () => (await b.call("GET", "/api/runs/active")).machineTurns.length === 1, "the server knows that the machine is away");
const said = (request) => request.messages.filter((m) => m.role === "user").map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n");
const shells = (b) => b.machine.frames().filter((f) => f.t === "start" && f.program === "shell").length;

test("the connection breaks: the command ends there, its result comes once, and nothing begins before", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [counted(b, "one"), counted(b, "two")] });
    await b.send("Work");
    await b.reached("one");
    b.wire.cut();
    b.open("one");
    b.open("two");
    if (!fs.existsSync(path.join(b.folder, "two.count"))) await b.reached("two"); // both of one round run side by side
    await overThere(b, "one");
    await overThere(b, "two");
    await away(b);
    assert.equal(b.seen.length, 1, "the model is not asked without the machine");
    b.wire.mend();
    await b.ended();
    assert.deepEqual((await b.calls()).map((c) => c.result), ["one", "two"]);
    assert.deepEqual([ran(b, "one"), ran(b, "two")], [1, 1]);
    assert.equal(b.seen.length, 2);
    assert.deepEqual(Object.values(resultsIn(b.seen[1])), ["one", "two"]);
    await b.machine.forgotten();
  });
});

test("the answer of the model comes while the machine is away: no tool begins before it is back", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    const answer = Promise.withResolvers();
    rounds.push(() => answer.promise);
    await b.send("Work");
    await b.asked(1);
    b.wire.cut();
    await away(b);
    answer.resolve({ tools: [["Write", { file_path: "w.txt", content: "x" }], bash("echo ran >> b.count")] });
    await b.send("Something for later"); // after an answer of the server the loop has had its turn
    assert.deepEqual(await b.calls(), [], "no call is announced");
    b.wire.mend();
    await b.ended();
    assert.deepEqual((await b.calls()).map((c) => c.isError), [false, false]);
    assert.equal(ran(b, "b"), 1);
  });
});

test("Stop ends the turn at once while the machine is away, and the command there at its next contact", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [counted(b, "one")] });
    await b.send("Work");
    await b.reached("one");
    b.wire.cut();
    await away(b);
    await b.call("POST", `/api/chats/${b.chat.id}/stop`, {});
    await b.over();
    assert.equal(b.seen.length, 1);
    assert.equal(b.row(), undefined);
    b.wire.mend();
    await b.machine.forgotten();
    assert.equal(fs.existsSync(path.join(b.folder, "one.over")), false, "it did not come to its end");
    await b.send("Again");
    await b.ended();
    assert.equal(ran(b, "one"), 1);
  });
});

for (const when of ["still runs", "ends meanwhile", "ends meanwhile, and the machine is away as well", "still runs, in order as for a new version"]) {
  test(`the server restarts beneath a command that ${when}: its result is taken over, once`, () => {
    const rounds = [];
    return withEngineThere(rounds, async (b) => {
      rounds.push({ text: "", tools: [["Write", { file_path: "before.txt", content: "x" }]] }, { tools: [counted(b, "one", "THE-RESULT")] });
      await b.send("Work on it");
      await b.reached("one");
      if (when.endsWith("as well")) b.wire.cut();
      if (!when.startsWith("still")) { b.open("one"); await overThere(b, "one"); }
      await b.crash({ orderly: when.includes("in order") });
      await waitForTruthy(b.running, "the chat goes on after the restart");
      assert.equal(b.seen.length, 2, "nothing is asked before the result is there");
      if (when.startsWith("still")) { b.open("one"); }
      b.wire.mend();
      await b.ended();
      const calls = await b.calls();
      assert.deepEqual(calls.map((c) => [c.name, c.result?.includes("THE-RESULT")]), [["Write", false], ["Bash", true]]);
      assert.equal(ran(b, "one"), 1);
      assert.equal(shells(b), 1);
      assert.equal(b.seen.length, 3);
      const last = b.seen[2];
      assert.equal(Object.values(resultsIn(last)).at(-1), "THE-RESULT");
      assert.ok(said(last).trimEnd().endsWith(GO_ON), said(last).slice(-300));
      assert.equal(said(last).split("Work on it").length - 1, 1, "the order stands in the history and is not given again");
      await b.machine.forgotten();
    });
  });
}

test("the server restarts while a file is written: the answer says that nobody knows, and it is not done again", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    const answer = Promise.withResolvers();
    rounds.push(() => answer.promise);
    await b.send("Work");
    await b.asked(1);
    b.wire.hold();
    answer.resolve({ tools: [["Write", { file_path: "w.txt", content: "x" }]] });
    await waitForTruthy(async () => (await b.calls()).length === 1, "the call stands in the history");
    await b.crash();
    b.wire.flow();
    await b.ended();
    const [write] = await b.calls();
    assert.equal(write.isError, true);
    assert.match(write.result, /restarted while Write ran.*look at the current state/);
    assert.match(Object.values(resultsIn(b.seen.at(-1)))[0], /restarted while Write ran/);
  });
});

test("the server restarts while the model thinks: the turn goes on with one sentence", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [bash("echo first")] }, () => new Promise(() => {}));
    await b.send("Work on it");
    await b.asked(2);
    await b.crash();
    await b.ended();
    assert.equal(b.seen.length, 3);
    assert.equal(Object.values(resultsIn(b.seen[2]))[0], "first");
    assert.ok(said(b.seen[2]).trimEnd().endsWith(GO_ON));
    assert.equal(shells(b), 1);
  });
});

test("Stop after a restart waits for no command, and ends it there", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [counted(b, "one")] });
    await b.send("Work");
    await b.reached("one");
    await b.crash();
    await waitForTruthy(() => b.machine.frames().filter((f) => f.t === "start" && f.key.includes(":bash-")).length === 2, "the new server has taken the command up");
    await b.call("POST", `/api/chats/${b.chat.id}/stop`, {});
    await b.over();
    assert.equal(b.row(), undefined);
    await b.machine.forgotten();
    assert.equal(fs.existsSync(path.join(b.folder, "one.over")), false);
    assert.equal(b.seen.length, 1);
  });
});

test("the service there crashes beneath a command: the model is told that it is lost, and it does not run again", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [counted(b, "one")] });
    await b.send("Work");
    await b.reached("one");
    await b.machine.crashNoted();
    await b.ended();
    const [call] = await b.calls();
    assert.equal(call.isError, true);
    assert.match(call.result, /cbase on Fake machine ended while this command ran/);
    assert.equal(ran(b, "one"), 1);
    assert.equal(b.seen.length, 2);
  });
});

test("the machine is removed while the chat waits for it: the turn ends with the reason", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [counted(b, "one")] });
    await b.send("Work");
    await b.reached("one");
    b.wire.cut();
    await away(b);
    await b.forgetMachine();
    await b.over();
    assert.equal(b.seen.length, 1);
    assert.equal(b.row(), undefined);
  });
});

test("the connection breaks beneath a file that is written: it is written once, and the answer is that of the machine", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    const answer = Promise.withResolvers();
    rounds.push(() => answer.promise);
    await b.send("Work");
    await b.asked(1);
    b.wire.hold();
    answer.resolve({ tools: [["Write", { file_path: "w.txt", content: "x" }]] });
    await waitForTruthy(async () => (await b.calls()).length === 1, "the call stands in the history");
    b.wire.cut();
    await away(b);
    b.wire.mend();
    await b.ended();
    const [write] = await b.calls();
    assert.equal(write.isError, false, write.result);
    assert.equal(fs.readFileSync(path.join(b.folder, "w.txt"), "utf8"), "x");
  });
});

test("the program of a file tool that has begun is waited for as well, and a stop is answered at once", () => withEngineThere([], async (b) => {
  const there = { ...instanceOfChat(b.chat.id), holds: true };
  const program = "let t = ''; process.stdin.on('data', (d) => t += d).on('end', () => { const f = require('node:fs'), [n] = process.argv.slice(1); f.appendFileSync(n + '.count', 'ran'); const i = setInterval(() => { if (f.existsSync(n + '.go')) { clearInterval(i); console.log(t + '!'); } }, 10); })";
  const begun = (n) => waitForTruthy(() => fs.existsSync(path.join(b.folder, `${n}.count`)), `${n} has begun`);
  const first = commandRun(there, there.root, process.execPath, ["-e", program, "a"], { stdin: "told" });
  await begun("a");
  b.wire.cut();
  await waitForTruthy(() => !machineOnline(MACHINE), "away");
  fs.writeFileSync(path.join(b.folder, "a.go"), "");
  b.wire.mend();
  assert.equal((await first).stdout, "told!\n");
  assert.equal(fs.readFileSync(path.join(b.folder, "a.count"), "utf8"), "ran");
  const stop = new AbortController();
  const second = commandRun(there, there.root, process.execPath, ["-e", program, "b"], { stdin: "told", signal: stop.signal });
  await begun("b");
  b.wire.cut();
  await waitForTruthy(() => !machineOnline(MACHINE), "away");
  stop.abort();
  assert.equal((await second).aborted, true);
  b.wire.mend();
  await b.machine.forgotten();
}, { inProcess: true }));

test("the server restarts when one command of a round has ended and the other has not: both results count", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [counted(b, "one", "FIRST"), counted(b, "two", "SECOND")] });
    await b.send("Work");
    await b.reached("one");
    await b.reached("two");
    b.open("one");
    await overThere(b, "one");
    for (let i = 0; i < 200; i++) await b.call("GET", "/api/machines"); // its end has come here
    await b.crash();
    await waitForTruthy(b.running, "the chat goes on");
    b.open("two");
    await b.ended();
    assert.deepEqual((await b.calls()).map((c) => c.result).sort(), ["FIRST", "SECOND"]);
    assert.deepEqual([ran(b, "one"), ran(b, "two"), b.seen.length], [1, 1, 2]);
  });
});

test("the chat left the machine before the server restarted: nothing begins there any more, and the command ends", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [counted(b, "one")] });
    await b.send("Work");
    await b.reached("one");
    await b.call("POST", `/api/chats/${b.chat.id}/place`, { place: "server" });
    await b.crash();
    await waitForTruthy(async () => (await b.messages()).some((m) => m.text.includes("verbundenen Maschine") || m.text.includes("connected machine")), "it says why");
    await b.machine.forgotten();
    assert.equal(fs.existsSync(path.join(b.folder, "one.over")), false);
    assert.equal(shells(b), 1);
    for (const r of b.seen.slice(1)) assert.ok(!said(r).includes(GO_ON) && !systemOf(r).includes("the human's own machine"), "what begins now begins on the server");
  });
});

for (const cut of [false, true]) {
  test(`everything on the machine is stopped${cut ? " while it is away" : ""}: the turn ends, and its command with it`, () => {
    const rounds = [];
    return withEngineThere(rounds, async (b) => {
      rounds.push({ tools: [counted(b, "one")] });
      await b.send("Work");
      await b.reached("one");
      if (cut) { b.wire.cut(); await away(b); }
      await b.known({ state: "stopped" });
      await b.over();
      assert.equal(b.seen.length, 1);
      assert.equal(b.row(), undefined);
    });
  });
}

test("a message sent while the machine is away waits, and is worked on once when it is back", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [counted(b, "one")] });
    b.wire.cut();
    await waitForTruthy(async () => !(await b.call("GET", "/api/machines")).machines.find((m) => m.id === MACHINE).connected, "away");
    await b.send("Work");
    for (let i = 0; i < 20; i++) await b.call("GET", "/api/machines");
    assert.equal(b.seen.length, 0, "the model is not asked without the machine");
    b.wire.mend();
    await b.reached("one");
    b.open("one");
    await b.ended();
    assert.deepEqual([ran(b, "one"), b.seen.length], [1, 2]);
    assert.equal((await b.messages()).filter((m) => m.role === "user").length, 1);
  });
});

test("a message queued beneath a command survives the restart of the server: the model has it once, after the result", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [counted(b, "one")] });
    await b.send("Work");
    await b.reached("one");
    await b.send("SECOND-THING as well");
    await b.crash();
    await waitForTruthy(b.running, "the chat goes on");
    b.open("one");
    await waitForTruthy(() => b.seen.some((r) => said(r).includes("SECOND-THING")), "the model has it");
    await b.over();
    assert.equal(ran(b, "one"), 1);
    assert.equal(said(b.seen.at(-1)).split("SECOND-THING").length, 2, "once");
    assert.equal((await b.messages()).filter((m) => m.role === "user" && m.text.includes("SECOND-THING")).length, 1);
    assert.ok(b.seen.slice(1).every((r) => Object.values(resultsIn(r))[0] === "one"), "no request without the result");
  });
});

test("an agent that ended beneath a command of its chat, whose report the model does not have yet: it has it after the restart of the server", () => {
  const rounds = (r) => {
    if (systemOf(r).includes("SUBAGENT")) return { text: "REPORT-OF-THE-AGENT" };
    if (Object.keys(resultsIn(r)).length) return null;
    return first;
  };
  let first;
  return withEngineThere(rounds, async (b) => {
    first = { tools: [["mcp__cbase__cbase_agent", { description: "Look around", prompt: "Look" }], counted(b, "one")] };
    await b.send("Work");
    await b.reached("one");
    await waitForTruthy(() => b.query("SELECT state FROM subagents").some((a) => a.state !== "running"), "the agent has ended");
    await b.crash();
    b.open("one");
    await b.ended();
    assert.ok(said(b.seen.at(-1)).includes("REPORT-OF-THE-AGENT"), "the model has it");
    assert.equal(ran(b, "one"), 1);
  });
});
