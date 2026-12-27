// The calls of tools of a chat of OpenRouter on a connected machine, one by one: each has its own answer, also when the server restarts between its
// announcement and its result, and the answer says what is known. A command never answers for another, and what waited for a person did not run.
//
// SABOTAGE (each seen red):
//   · engine.js that keeps the ids of the provider: a command nobody allowed gets the result of an older one
//   · engine-run.js that does not note what a call waits for: "it is not certain" for a command that never began
//   · engine.js that writes the results when the whole round is over: a file that was written counts as lost
//   · engine-again.js without the PostToolUse hooks · that does not look whether they have begun already: they run twice
//   · do-run.js or agent-runtime.js without `onUsage`: only the last request is booked · booking.js that leaves it in the row: it is booked twice
//   · engine.js that stores the paths of the machine: the server does not find what was attached · adopt.js without the attachments: the image is gone
//   · hook-run.js that does not tell a deadline from an answer: nobody reads that the tool ran without its hook
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { bash, resultsIn, systemOf, withEngineThere } from "./machine-openrouter-bench.mjs";

const at = (b, name) => path.join(b.folder, name);
const lines = (b, name) => { try { return fs.readFileSync(at(b, name), "utf8").trim().split("\n").length; } catch { return 0; } };
const asks = async (b, ...allowed) => {
  await b.call("PUT", "/api/permission-rules", { rules: allowed.map((c) => `Bash(${c}) @machine:${MACHINE}`), base: [] });
  await b.call("PATCH", `/api/chats/${b.chat.id}`, { permissionMode: "default" });
};
const hook = (b, event, command, matcher = "") => b.call("PUT", "/api/agent-hooks", { hooks: [{ event, matcher, command }] });

for (const orderly of [false, true]) {
  test(`a provider numbers its calls anew, and the server ${orderly ? "ends in order" : "crashes"} while the next command waits for its yes: that one did not run, and says so`, () => {
    const rounds = [];
    return withEngineThere(rounds, async (b) => {
      const first = `${b.gate("one")}; echo RESULT-OF-THE-FIRST`;
      await asks(b, first);
      rounds.push({ tools: [bash(first)] }, { tools: [bash("touch danger; echo removed")] });
      await b.send("Work");
      await b.reached("one");
      b.wire.deaf(); // that its result was taken does not reach the machine: it still knows the command
      b.open("one");
      await b.card();
      b.wire.cut();
      b.wire.mend();
      await b.crash({ orderly });
      await b.ended();
      const [one, two] = await b.calls();
      assert.equal(one.result, "RESULT-OF-THE-FIRST");
      assert.match(two.result, /did not run/);
      assert.equal(two.isError, true);
      assert.equal(fs.existsSync(at(b, "danger")), false);
      assert.match(Object.values(resultsIn(b.seen.at(-1)))[1], /did not run/);
    }, { anew: true });
  });
}

test("the server restarts beside a long command when another call of the round is through: that one has its answer", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    rounds.push({ tools: [bash(`${b.gate("one")}; echo LONG`), ["Write", { file_path: "w.txt", content: "x" }]] });
    await b.send("Work");
    await b.reached("one");
    await waitForTruthy(async () => (await b.calls()).find((c) => c.name === "Write")?.result, "the answer of Write stands in the history");
    await b.crash();
    b.open("one");
    await b.ended();
    const calls = await b.calls();
    assert.equal(calls.find((c) => c.name === "Write").isError, false);
    assert.equal(calls.find((c) => c.name === "Bash").result, "LONG");
    assert.deepEqual(Object.values(resultsIn(b.seen[1])).map((r) => r === "LONG"), [true, false], "in the order of the calls");
  });
});

test("the hooks behind a command that a new server takes over run, once, and the model reads what they say", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    await hook(b, "PostToolUse", "cat > hooked.json; echo ran >> hooks; echo WORD-OF-THE-HOOK", "Bash");
    rounds.push({ tools: [bash(`${b.gate("one")}; echo one`)] });
    await b.send("Work");
    await b.reached("one");
    await b.crash();
    b.open("one");
    await b.ended();
    assert.equal((await b.calls())[0].result, "one\n\n[Hook context]\nWORD-OF-THE-HOOK");
    assert.equal(lines(b, "hooks"), 1);
    const { hook_event_name, tool_name, tool_response } = JSON.parse(fs.readFileSync(at(b, "hooked.json"), "utf8"));
    assert.deepEqual([hook_event_name, tool_name, tool_response], ["PostToolUse", "Bash", "one"]);
  });
});

test("the server restarts while such a hook runs: it does not run again, and the answer of the command says so", () => {
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    await hook(b, "PostToolUse", `echo ran >> hooks; ${b.gate("hook")}`, "Bash");
    rounds.push({ tools: [bash("echo one")] });
    await b.send("Work");
    await b.reached("hook");
    await b.crash();
    b.open("hook");
    await b.ended();
    assert.match((await b.calls())[0].result, /^one\n.*PostToolUse.*not run again/s);
    assert.equal(lines(b, "hooks"), 1);
  });
});

test("a hook that does not answer in time holds nothing up, and the history says that the tool ran without it", async () => {
  process.env.CBASE_HOOK_DEADLINE_MS = "1500";
  try {
    const rounds = [{ tools: [["Write", { file_path: "w.txt", content: "x" }]] }];
    await withEngineThere(rounds, async (b) => {
      await hook(b, "PreToolUse", b.gate("never"), "Write");
      await b.send("Work");
      await b.ended();
      const [write] = await b.calls();
      assert.equal(write.isError, false);
      assert.match(write.result, /The PreToolUse hook .* did not answer in time.* ran without/s);
      assert.equal(fs.readFileSync(at(b, "w.txt"), "utf8"), "x");
    });
  } finally { delete process.env.CBASE_HOOK_DEADLINE_MS; }
});

for (const orderly of [false, true]) test(`what a turn has consumed is booked once, also when the server ${orderly ? "ends" : "dies"} in the middle of it, with that of its agent`, () => {
  const usage = { prompt_tokens: 1000, completion_tokens: 100, cost: 0.5 };
  const held = Promise.withResolvers();
  let first, own = 0;
  return withEngineThere((r) => {
    if (systemOf(r).includes("You are a SUBAGENT")) return own++ ? held.promise : { ...first.agent, usage };
    const next = first.main.shift();
    return next && { ...next, usage };
  }, async (b) => {
    first = { agent: { tools: [bash("echo look")] }, main: [{ tools: [["mcp__cbase__cbase_agent", { description: "Look", prompt: "Look" }]] }, { tools: [bash("echo one")] }, { tools: [bash(b.gate("one"))] }] };
    await b.send("Work");
    await b.reached("one");
    await waitForTruthy(() => own === 2, "the agent has asked twice");
    await b.crash({ orderly });
    const booked = (kind) => b.query("SELECT input, cost_usd AS cost FROM usage_events WHERE kind = ?", kind);
    const sum = (rows) => [rows.reduce((n, r) => n + r.input, 0), rows.reduce((n, r) => n + r.cost, 0)];
    await waitForTruthy(() => booked("main").length === 1 && booked("sub").length === 1, "what was paid for stands there");
    assert.deepEqual([sum(booked("main")), sum(booked("sub"))[0]], [[3000, 1.5], 1000]);
    b.open("one");
    await b.ended();
    await waitForTruthy(() => booked("main").length > 1, "the rest of the turn");
    const all = sum(booked("main"));
    await b.crash();
    await waitForTruthy(async () => (await b.call("GET", "/api/health")).ok !== false, "the next server");
    assert.deepEqual([booked("main")[0].input, sum(booked("main"))], [3000, all], "nothing twice");
  });
});

test("a turn that is booked while its row still stands is not booked a second time from there", () => withEngineThere([], async (b) => {
  const { bookSpent, bookTurn, rememberSpent } = await import("../electron/server/runs/booking.js");
  const turn = { assignment: { chatId: b.chat.id }, providerId: "openrouter", runBegin: 7 }, spent = { input: 10, output: 1 };
  const row = () => store.listActiveRuns().find((r) => r.chatId === b.chat.id);
  store.setActiveRun(b.chat.id, { prompt: "Work", startedAt: 7 });
  rememberSpent(turn)(spent);
  assert.equal(row().spent.usage.input, 10);
  bookTurn({ ...turn, res: { usage: spent } });
  assert.equal(bookSpent(row()), false);
  store.clearActiveRun(b.chat.id);
}, { inProcess: true }));

test("the history names what was attached by its place on this server: the chat finds it there again, and an image comes along when the turn goes on", () => {
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
  const rounds = [];
  return withEngineThere(rounds, async (b) => {
    const attach = async (name, type, body) => (await fetch(`${b.base}/api/chats/${b.chat.id}/attachments?name=${name}`, { method: "POST", headers: { "Content-Type": type, Connection: "close" }, body })).json();
    const attachments = [await attach("plan.txt", "text/plain", "THE-PLAN"), await attach("p.png", "image/png", png)];
    rounds.push({ tools: [bash(b.gate("one"))] });
    await b.call("POST", `/api/chats/${b.chat.id}/message`, { text: "Look", attachments });
    await b.reached("one");
    await b.crash();
    b.open("one");
    await b.ended();
    const image = (r) => JSON.stringify(r.messages).includes(png.toString("base64"));
    assert.deepEqual(b.seen.map(image), [true, true], "before and after the restart");
    const named = (r) => /[^\s"\\]+plan[^\s"\\]*\.txt/.exec(JSON.stringify(r.messages))?.[0];
    const there = named(b.seen[1]);
    assert.ok(there.startsWith(b.machine.home), there);
    await b.call("POST", `/api/chats/${b.chat.id}/place`, { place: "server" });
    const n = b.seen.length;
    rounds.push((r) => ({ tools: [["Read", { file_path: named(r) }]] }));
    await b.send("Read the plan again");
    await b.asked(n + 2);
    await b.over();
    assert.match(Object.values(resultsIn(b.seen.at(-1))).at(-1), /THE-PLAN/);
  });
});
