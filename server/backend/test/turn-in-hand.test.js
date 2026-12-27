// What a process of a provider was given and has not answered yet has one owner (runs/active-turn.js, "What the process has in hand"): the row of the
// running turn names exactly that, and whatever the process ends without having answered goes to a model once more, or into the next turn. Real server
// as a process of its own, a fake Claude that names the lines it takes up as the real one does (agent-harness.mjs).
//
// SABOTAGE (each seen red):
//   · active-turn.js InHand.result without `#name` (a crash before the first word of the next turn), or works() without it (a CLI that names no line):
//     the finished turn is done again
//   · … result() that answers false: the queue goes into the process beside the turn that begins by itself (and `comes` in do-run.js without effect)
//   · … line() that does not mark, or `unread` without `#tells`: a notice that was read counts as unread and is given twice
//   · do-run.js `again` empty: a message the process never took up is lost · `hand.cutOff` false: a CLI that ends in the middle of a turn says nothing
//   · do-run.js endAborted or the error branch without earmarkUnread: the notice of a turn that was stopped is lost
//   · state.js changeRunInputs without `aside`: the first of two steered messages is lost with the server
//   · queue.js injectNextRunInput that does not ask whether the workflow waits: its answer becomes a turn beside it
//   · gates.js or routes.js that release the answer before it is read
//   · do-run.js goOn with `order: text`: a turn whose machine lost process and session begins again with the first message
//   · codex.js turnOver without `unread`: a message no Codex took up is lost
//   · claude.js without the `uuid`: no line is named, and the queue goes into the process beside the turn that begins by itself
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import test from "node:test";
import { LOCATION, fakeClaude, json, waitForTruthy, withAgentsServer } from "./agent-harness.mjs";
import { withChatThere } from "./machine-bench.mjs";

// Every input goes into turns.jsonl. The n-th waits at the gate "g<n>" as long as the text of the first says GATE; at the gate behind that
// ("b<n>", BOUNDARY) it reads what has arrived, as at a tool call. `ends`: a file that says how the process ends behind its first result.
const claude = fakeClaude({ main: `
  const file = path.join(LOCATION, "turns.jsonl"), way = (name) => fs.existsSync(path.join(LOCATION, name));
  const n = (fs.existsSync(file) ? fs.readFileSync(file, "utf8").trim().split("\\n").length : 0) + 1;
  const note = (o) => fs.appendFileSync(file, JSON.stringify(o) + "\\n");
  if (way("slow")) process.on("SIGTERM", () => {}); // a CLI that takes its time to end
  // What came too late for the turn before is one turn: all of it together.
  const all = [text, ...(n > 1 ? anTheLimit() : [])].join("\\n");
  if (way("late") && n === 2) { fs.rmSync(path.join(LOCATION, "late")); await gate("late"); }
  note({ pid: process.pid, text: all });
  say({ type: "system", subtype: "init", session_id: arg("--resume") || "s-1" });
  if (way("cut") && n === 2) process.exit(0);
  await gate("g" + n);
  if (all.includes("BOUNDARY") && n === 1) { const read = anTheLimit(); fs.writeFileSync(path.join(LOCATION, "read"), read.join("\\n")); say({ type: "assistant", message: { content: [{ type: "text", text: "I read on" }] } }); await gate("b"); }
  if (way("breaks") && n === 1) process.exit(1);
  if (way("limited") && n === 2) { process.stderr.write("Claude usage limit reached|" + (Math.floor(Date.now() / 1000) + 2) + "\\n"); process.exit(1); }
  say({ type: "assistant", message: { content: [{ type: "text", text: "ANSWER-" + n }] } });
  finished();
  if (n === 1 && (way("ends-0") || way("ends-1"))) {
    fs.writeSync(1, JSON.stringify({ type: "result", result: "ANSWER-1", session_id: "s-1" }) + "\\n");
    process.exit(way("ends-0") ? 0 : 1);
  }
  say({ type: "result", result: "ANSWER-" + n, session_id: "s-1" });
`, oneshot: `
  fs.appendFileSync(path.join(LOCATION, "oneshots.jsonl"), JSON.stringify(prompt) + "\\n");
  if (fs.existsSync(path.join(LOCATION, "judge-stands"))) gate("judge").then(() => respond('{"approval":true}')); else respond('{"approval":true}');
` });
const withChat = (ways, fn) => withAgentsServer(async (ctx) => {
  const { base, chat, gate, root } = ctx;
  for (const w of ways) fs.writeFileSync(`${root}/${w}`, "");
  const query = (sql, ...v) => { const db = ctx.db(); try { return db.prepare(sql).all(...v); } finally { db.close(); } };
  const lines = (name) => { try { return fs.readFileSync(`${root}/${name}`, "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } };
  const turns = () => lines("turns.jsonl");
  await fn({
    ...ctx, query, lines, turns,
    post: (p, body = {}) => json(`${base}/api/chats/${chat.id}/${p}`, { method: "POST", body: JSON.stringify(body) }),
    send: (text) => json(`${base}/api/chats/${chat.id}/message`, { method: "POST", body: JSON.stringify({ text }) }),
    notice: (text) => ctx.ask("deliver", { chatId: chat.id, text, cause: "agent" }),
    openAll: () => { for (let n = 1; n < 9; n++) gate.open(`g${n}`); gate.open("b"); },
    rows: (role) => query("SELECT text FROM messages WHERE role = ? ORDER BY id", role).map((r) => r.text),
    row: () => query("SELECT prompt FROM active_runs")[0]?.prompt ?? null,
    quiet: () => waitForTruthy(async () => (await json(`${base}/api/runs/active`)).runs === 0 && !query("SELECT * FROM run_inputs").length && !query("SELECT * FROM pending_resumes").length && !query("SELECT * FROM active_runs").length, "nothing is left to do"),
  });
}, { claude, childProcess: true });
const has = (list, word) => list.filter((t) => t.includes(word)).length;
/** What the chat says of a turn that failed. */
const failures = (rows) => rows("hint").filter((t) => /exit \d/i.test(t)).length;
const texts = (turns) => turns().map((t) => t.text);

for (const way of ["names its lines", "names none"]) {
  const ways = way === "names none" ? ["names-no-line"] : [];
  test(`a CLI that ${way}: a notice that came too late for the running turn is a turn of its own, and a crash in it repeats that alone`, () => withChat(ways, async ({ send, notice, gate, turns, row, crash, openAll, quiet, rows }) => {
    await send("FIRST-TASK");
    await gate.reached("g1");
    assert.equal((await notice("THE-NOTICE")).injected, true);
    assert.match(row(), /FIRST-TASK[^]*THE-NOTICE/, "until the turn has its result, a repetition begins with both");
    gate.open("g1");
    await gate.reached("g2");
    await waitForTruthy(() => row() === "THE-NOTICE", "the row names what no model has answered");
    await crash();
    openAll();
    await waitForTruthy(() => turns().length >= 3, "it is repeated");
    await quiet();
    assert.deepEqual([has(texts(turns), "FIRST-TASK"), has(texts(turns), "THE-NOTICE"), turns().length], [1, 2, 3]);
    assert.equal(has(rows("assistant"), "ANSWER-1"), 1);
  }));
}

test("… and a crash before the first word of that turn repeats it alone as well", () => withChat(["late"], async ({ send, notice, gate, turns, row, crash, openAll, quiet }) => {
  await send("FIRST-TASK");
  await gate.reached("g1");
  await notice("THE-NOTICE");
  gate.open("g1");
  await gate.reached("late");
  await waitForTruthy(() => row() === "THE-NOTICE", "the row names what no model has answered");
  await crash();
  openAll();
  await waitForTruthy(() => turns().length >= 2, "it is repeated");
  await quiet();
  assert.deepEqual([has(texts(turns), "FIRST-TASK"), has(texts(turns), "THE-NOTICE")], [1, 1]);
}));

test("… and at the usage limit that alone waits", () => withChat(["limited"], async ({ send, notice, gate, turns, query, openAll, quiet }) => {
  await send("FIRST-TASK");
  await gate.reached("g1");
  await notice("THE-NOTICE");
  gate.open("g1");
  await gate.reached("g2");
  openAll();
  const [waits] = await waitForTruthy(() => { const r = query("SELECT prompt FROM pending_resumes"); return r.length ? r : null; }, "it waits");
  assert.doesNotMatch(waits.prompt, /FIRST-TASK/);
  assert.match(waits.prompt, /THE-NOTICE/);
  await waitForTruthy(() => turns().length >= 3, "it goes on");
  await quiet();
  assert.equal(has(texts(turns), "FIRST-TASK"), 1);
}));

test("a notice that was read within the running turn belongs to it: a crash repeats both, and nothing is told a second time when all goes well", () => withChat([], async ({ send, notice, gate, turns, row, root, crash, openAll, quiet }) => {
  await send("FIRST-TASK BOUNDARY");
  await gate.reached("g1");
  await notice("THE-NOTICE");
  gate.open("g1");
  await gate.reached("b");
  assert.match(fs.readFileSync(`${root}/read`, "utf8"), /THE-NOTICE/, "the instrument: read at the tool boundary");
  assert.match(row(), /FIRST-TASK[^]*THE-NOTICE/);
  await crash();
  openAll();
  await waitForTruthy(() => turns().length >= 2, "it is repeated");
  await quiet();
  assert.match(turns()[1].text, /FIRST-TASK[^]*THE-NOTICE/);
  assert.equal(turns().length, 2);
}));

test("… and the next message goes into the same process as ever", () => withChat([], async ({ send, notice, gate, turns, openAll, quiet, rows }) => {
  await send("FIRST-TASK BOUNDARY");
  await gate.reached("g1");
  await notice("THE-NOTICE");
  gate.open("g1");
  await gate.reached("b");
  await send("NEXT-ONE");
  openAll();
  await waitForTruthy(() => turns().length >= 2, "the next turn");
  await quiet();
  assert.deepEqual(turns().map((t) => [has([t.text], "THE-NOTICE"), has([t.text], "NEXT-ONE"), t.pid === turns()[0].pid]), [[0, 0, true], [0, 1, true]]);
  assert.deepEqual([has(rows("user"), "NEXT-ONE"), failures(rows)], [1, 0]);
}));

test("a queued message waits behind the turn the CLI begins by itself", () => withChat([], async ({ send, notice, gate, turns, openAll, quiet, query }) => {
  await send("FIRST-TASK");
  await gate.reached("g1");
  await notice("THE-NOTICE");
  await send("NEXT-ONE");
  gate.open("g1");
  await gate.reached("g2");
  assert.equal(query("SELECT * FROM run_inputs").length, 1, "it stands in the queue while the notice is worked on");
  openAll();
  await waitForTruthy(() => turns().length >= 3, "then it goes");
  await quiet();
  assert.deepEqual(texts(turns).map((t) => (t.match(/FIRST-TASK|THE-NOTICE|NEXT-ONE/g) || []).join("+")), ["FIRST-TASK", "THE-NOTICE", "NEXT-ONE"]);
}));

for (const how of ["steer", "stop"]) {
  test(`${how} right behind a notice: the turn it went into is gone, and the next one has it`, () => withChat([], async ({ send, post, notice, gate, turns, openAll, quiet }) => {
    await send("FIRST-TASK");
    await gate.reached("g1");
    assert.equal((await notice("THE-NOTICE")).injected, true);
    if (how === "steer") { await send("NEXT-ONE"); await post("control"); } else { await post("stop"); await quiet(); await send("NEXT-ONE"); }
    openAll();
    await waitForTruthy(() => turns().length >= 2, "the next turn");
    await quiet();
    assert.match(turns()[1].text, /THE-NOTICE/);
    assert.match(turns()[1].text, /NEXT-ONE/);
  }));
}

for (const way of ["names its lines", "names none"]) {
  test(`a CLI that ${way} breaks off in the turn a notice went into: ${way === "names none" ? "the next turn has it" : "a turn of its own begins with it"}`, () => withChat(way === "names none" ? ["breaks", "names-no-line"] : ["breaks"], async ({ send, notice, gate, turns, openAll, quiet, rows }) => {
    await send("FIRST-TASK");
    await gate.reached("g1");
    await notice("THE-NOTICE");
    openAll();
    if (way === "names none") {
      await quiet();
      assert.equal(turns().length, 1, "whether it was read nobody can say: nothing begins because of it");
      await send("NEXT-ONE");
    }
    await waitForTruthy(() => turns().length >= 2, "the next turn");
    await quiet();
    assert.deepEqual([failures(rows), has(texts(turns), "THE-NOTICE"), turns().length], [1, 1, 2]);
  }));
}

for (const how of ["ends-0", "ends-1"]) {
  test(`the CLI ends (${how}) while the next message is handed over: a new process gets it, and it stands in the history once`, () => withChat([how], async ({ send, gate, turns, openAll, quiet, rows }) => {
    await send("FIRST-TASK");
    await gate.reached("g1");
    await send("NEXT-ONE");
    openAll();
    await waitForTruthy(() => has(texts(turns), "NEXT-ONE") > 0, "a model has it");
    await quiet();
    assert.deepEqual([has(texts(turns), "NEXT-ONE"), has(texts(turns), "FIRST-TASK"), has(rows("user"), "NEXT-ONE")], [1, 1, 1]);
    assert.notEqual(turns()[0].pid, turns()[1].pid);
  }));
}
test("a Codex that ends with 0 without a word of the next message: a new one gets it, once", () => withAgentsServer(async (ctx) => {
  const { base, ws, root } = ctx;
  const post = (p, body) => json(`${base}/api/${p}`, { method: "POST", body: JSON.stringify(body) });
  const chat = await post("chats", { workspaceId: ws.id, provider: "codex", model: "gpt-5.6-sol", permissionMode: "bypassPermissions" });
  await json(`${base}/api/chats/${chat.id}`, { method: "PATCH", body: JSON.stringify({ title: "Codex" }) });
  await post(`chats/${chat.id}/message`, { text: "FIRST-TASK" });
  await ctx.gate.reached("g1");
  await post(`chats/${chat.id}/message`, { text: "NEXT-ONE" });
  ctx.gate.open("g1");
  const asked = () => fs.readFileSync(`${root}/codex.jsonl`, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  await waitForTruthy(async () => asked().length >= 3 && (await json(`${base}/api/runs/active`)).runs === 0, "a model has it");
  assert.deepEqual(asked().map((t) => [has([t], "NEXT-ONE"), t.split("NEXT-ONE").length - 1]), [[0, 0], [1, 1], [1, 1]]);
  const db = ctx.db();
  try {
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND role = 'user' AND text = 'NEXT-ONE'").get(chat.id).n, 1);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND role = 'assistant'").get(chat.id).n, 2);
  } finally { db.close(); }
}, { childProcess: true, codex: `#!/usr/bin/env node
const fs = require("node:fs"), path = require("node:path"), LOCATION = ${JSON.stringify(LOCATION)};
if (process.argv[2] !== "exec") process.exit(0);
let text = "";
process.stdin.on("data", (d) => { text += d; }).on("end", async () => {
  const file = path.join(LOCATION, "codex.jsonl"), gate = path.join(LOCATION, "gates", "g1"), say = (o) => console.log(JSON.stringify(o));
  fs.appendFileSync(file, JSON.stringify(text || process.argv.at(-1)) + "\\n");
  const n = fs.readFileSync(file, "utf8").trim().split("\\n").length;
  if (n === 2) process.exit(0);
  say({ type: "thread.started", thread_id: "t-1" }); say({ type: "turn.started" });
  if (n === 1) { fs.writeFileSync(gate + ".waiting", ""); await new Promise((r) => { const t = setInterval(() => { if (fs.existsSync(gate)) { clearInterval(t); r(); } }, 20); }); }
  say({ type: "item.completed", item: { id: "i" + n, type: "agent_message", text: "ANSWER-" + n } });
  say({ type: "turn.completed", usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1 } });
});
` }));
test("a CLI that takes the next message up and ends with 0 in the middle of it: the chat says so", () => withChat(["cut"], async ({ send, gate, turns, openAll, quiet, rows }) => {
  await send("FIRST-TASK");
  await gate.reached("g1");
  await send("NEXT-ONE");
  openAll();
  await waitForTruthy(() => turns().length >= 2, "it takes it up");
  await quiet();
  assert.equal(failures(rows), 1);
}));
test("a CLI that ends with 0 after it answered everything stays clean", () => withChat(["ends-0"], async ({ send, turns, openAll, quiet, rows }) => {
  openAll();
  await send("FIRST-TASK");
  await waitForTruthy(() => turns().length === 1, "it works");
  await quiet();
  assert.deepEqual([failures(rows), turns().length], [0, 1]);
}));

test("two messages steered one after the other while the turn takes its time to end, and the server dies: both arrive", () => withChat(["slow"], async ({ base, send, post, gate, turns, query, crash, openAll, quiet, rows }) => {
  await send("FIRST-TASK");
  await gate.reached("g1");
  const waiting = () => query("SELECT json FROM run_inputs ORDER BY seq").map((r) => JSON.parse(r.json).display);
  for (const word of ["MESSAGE-A", "MESSAGE-B"]) {
    await send(word);
    post("control").catch(() => {}); // it answers when the turn has ended
    await waitForTruthy(async () => (await json(`${base}/api/runs/active`)).open.queue === 0, "it is taken out for the steer");
  }
  await waitForTruthy(() => waiting().length === 2, "both stand in the table");
  await crash();
  openAll();
  await waitForTruthy(() => has(texts(turns), "MESSAGE-A") && has(texts(turns), "MESSAGE-B"), "a model has both");
  await quiet();
  assert.deepEqual([has(rows("user"), "MESSAGE-A"), has(rows("user"), "MESSAGE-B")], [1, 1]);
}));

for (const way of ["from the queue", "from the queue, behind a turn the restart repeats", "sent directly"]) {
  test(`the answer to a waiting workflow, ${way}, is read by a model, and the server dies meanwhile: it is read again`, () => withChat(["judge-stands"], async (ctx) => {
    const { base, chat, ws, gate, query, lines, crash, openAll, root } = ctx;
    const call = (m, p, body) => json(`${base}${p}`, { method: m, body: JSON.stringify(body) });
    const flow = await call("POST", `/api/workspaces/${ws.id}/workflows`, { name: "Rev", graph: {
      nodes: [{ id: "s", type: "start", title: "Start" }, { id: "one", type: "instruction", title: "One", text: "FIRST-TASK" }, { id: "r", type: "review", title: "Review", text: "Look at it" }, { id: "two", type: "instruction", title: "Two", text: "SECOND" }, { id: "e", type: "end", title: "End" }],
      edges: [{ from: "s", to: "one" }, { from: "one", to: "r" }, { from: "r", to: "two", when: "ok" }, { from: "r", to: "one", when: "issues" }, { from: "two", to: "e" }] } });
    await call("PUT", `/api/workspaces/${ws.id}/workflows/${flow.id}`, { run: { doneAll: false }, lock: { scope: "off" } });
    await call("POST", `/api/chats/${chat.id}/workflow`, { workflowId: flow.id, input: "Go" });
    const status = () => query("SELECT status FROM workflow_runs")[0].status;
    openAll();
    await waitForTruthy(() => status() === "waiting" && !query("SELECT * FROM active_runs").length, "it waits for the review");
    const TEXT = "Well, the second paragraph of it reads rather curiously to me";
    if (way !== "sent directly") { // what stood in it when the server before this one ended
      await crash({ env: { CBASE_RESTART_GRACE_MS: "86400000" } });
      const db = new DatabaseSync(`${ctx.dataRoot}/data/automater.db`, { timeout: 60_000 });
      db.prepare("INSERT INTO run_inputs (chat_id, seq, json) VALUES (?, 0, ?)").run(chat.id, JSON.stringify({ id: "11111111-1111-4111-8111-111111111111", prompt: TEXT, display: TEXT, attachments: [], cause: "user", causeSpecified: "user", silent: false }));
      // The server died between the end of the step and the end of its turn.
      if (way !== "from the queue") db.prepare("INSERT INTO active_runs (chat_id, kind, prompt, started_at) VALUES (?, 'chat', 'the turn of the step', ?)").run(chat.id, Date.now());
      db.close();
      await crash();
    } else await ctx.send(TEXT);
    await gate.reached("judge");
    const asked = () => lines("oneshots.jsonl").filter((p) => p.includes("reads rather curiously")).length;
    assert.deepEqual([status(), asked(), query("SELECT * FROM run_inputs").length], ["waiting", 1, 1]);
    fs.rmSync(`${root}/judge-stands`);
    await crash();
    await waitForTruthy(() => status() === "done", "the workflow goes on with it");
    await ctx.quiet();
    assert.deepEqual([asked(), has(ctx.rows("user"), "reads rather curiously")], [2, 1]);
  }));
}

for (const restart of [false, true]) {
  test(`a later message is worked on on the machine, whose process and session are gone${restart ? ", over a restart" : ""}: the chat goes on with that message`, () => withChatThere("claude", async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.send("NEXT-ONE");
    b.open(1);
    await b.reached(2);
    await b.said("part 2.1");
    b.noSession();
    if (restart) { b.wire.cut(); await b.crash(); }
    await b.machine.crashNoted();
    if (restart) b.wire.mend();
    for (let n = 3; n <= 9; n++) b.open(n);
    await waitForTruthy(() => b.orders().some((o) => o.n > 2 && !o.resume), "it begins in a new session");
    await b.over();
    const asked = b.orders().at(-1).text.split("</cbase-history>").at(-1);
    assert.match(asked, /NEXT-ONE/);
    assert.doesNotMatch(asked, /Build it/);
  }));
}
