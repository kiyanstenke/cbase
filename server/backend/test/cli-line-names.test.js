// A Claude CLI says which line of its input it takes up (`command_lifecycle`, runs/active-turn.js). How it says it is its own affair and may change with a
// version: in any order, twice, behind the result, only half of it, or not at all. Whatever it says, every message has one turn, and the process ends
// with the last of them: the time it is waited for after that (CBASE_AGENT_DRAIN_MS) is longer here than any test.
//
// SABOTAGE (each seen red):
//   · active-turn.js `line` that takes `queued` for a promise to name (#tells): a CLI that never says `started` gets the message twice
//   · … without #early, or do-run.js without turnThrough for "over": behind a name that comes after the result the chat runs for ever
//   · … without #late: a turn named behind the result of another counts as over when it begins, or has no owner while it works
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { handOver, processBegins, processOver } from "../electron/server/runs/active-turn.js";
import { withAgentsServer } from "./agent-harness.mjs";
import { LOCATION, waitForTruthy, withChat } from "./turn-bench.mjs";

// Every line of the input is a turn of its own. The file life-<how> says when its names come.
const claude = `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path"), LOCATION = ${JSON.stringify(LOCATION)};
if (!process.argv.includes("--input-format")) { process.stdin.resume(); process.stdin.on("end", () => { console.log(JSON.stringify({ type: "result", result: "ok" })); process.exit(0); }); } else {
fs.writeFileSync(path.join(LOCATION, "pids", String(process.pid)), "claude");
const how = fs.readdirSync(LOCATION).find((f) => f.startsWith("life-")).slice(5);
const say = (o) => console.log(JSON.stringify(o)), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const name = (id, ...states) => { for (const state of states) if (id && how !== "none") say({ type: "command_lifecycle", command_uuid: id, state }); };
let work = Promise.resolve(), n = 0;
require("node:readline").createInterface({ input: process.stdin }).on("line", (l) => {
  const m = JSON.parse(l); if (m.type !== "user") return;
  if (how !== "all-late") name(m.uuid, "queued");
  work = work.then(async () => {
    const text = m.message.content[0].text, turn = ++n;
    fs.appendFileSync(path.join(LOCATION, "turns.jsonl"), JSON.stringify({ pid: process.pid, text }) + "\\n");
    if (["first", "twice"].includes(how)) name(m.uuid, "started");
    say({ type: "system", subtype: "init", session_id: "s-1" });
    if (turn === 1) { fs.writeFileSync(path.join(LOCATION, "gates", "g1.waiting"), ""); while (!fs.existsSync(path.join(LOCATION, "gates", "g1"))) await wait(20); }
    if (how === "twice") name(m.uuid, "started", "started");
    say({ type: "assistant", message: { content: [{ type: "text", text: "ANSWER-" + turn }] } });
    if (how === "all-late") name(m.uuid, "queued", "started");
    if (how === "completed-first") name(m.uuid, "completed", "started");
    say({ type: "result", result: "ok", session_id: "s-1" });
    if (how === "behind-the-result") { await wait(30); name(m.uuid, "started"); }
    if (how !== "completed-first" && how !== "queued-only") name(m.uuid, "completed");
  });
}).on("close", () => { work.then(() => process.exit(0)); });
}
`;
for (const how of ["first", "twice", "all-late", "completed-first", "never-started", "queued-only", "behind-the-result", "none"]) for (const way of ["send", "notice"]) {
  test(`its names come "${how}", and a ${way === "send" ? "message waits for the end of the turn" : "notice goes into the turn"}: each has one turn, and the chat ends`, () => withChat(async (ctx) => {
    fs.writeFileSync(`${ctx.root}/life-${how}`, "");
    await ctx.send("FIRST-TASK");
    await ctx.gate.reached("g1");
    await ctx[way]("NEXT-ONE");
    ctx.gate.open("g1");
    await waitForTruthy(() => ctx.turns().length === 2, "the next turn");
    await ctx.quiet();
    await ctx.send("LAST-ONE");
    await waitForTruthy(() => ctx.turns().length >= 3, "the chat goes on");
    await ctx.quiet();
    assert.deepEqual([ctx.turns(), ctx.rows("assistant").length, ctx.rows("hint")], [["FIRST-TASK", "NEXT-ONE", "LAST-ONE"], 3, []]);
  }, { claude, env: { CBASE_AGENT_DRAIN_MS: "86400000" } }));
}

test("the result of a turn the CLI had begun by itself comes before the name of the one handed over last: that one is not over, it begins", () => withAgentsServer(async ({ chat }) => {
  let id = "";
  const child = { cbaseInject: (_, o) => { id = o.id; o.first({}); return true; } };
  const hand = processBegins(chat.id, { prompt: "FIRST-TASK", id: "one" });
  assert.equal(hand.line("one", "started"), "begins");
  hand.works({ answers: true });
  assert.equal(hand.result(), false);
  assert.equal(handOver(chat.id, child, "NEXT-ONE", { begins: { prompt: "NEXT-ONE" } }), true);
  assert.equal(hand.result(), true, "a turn comes: this was not its result");
  assert.equal(hand.line(id, "started"), "", "it begins");
  assert.equal(hand.works(), true);
  assert.deepEqual([hand.all.prompt, hand.neverTaken.length], ["NEXT-ONE", 0], "it works on that");
  assert.equal(hand.result(), false);
  assert.deepEqual([hand.comes, hand.cutOff], [false, false]);
  processOver(chat.id, hand);
}));
