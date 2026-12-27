// The ways a turn begins, goes on or ends that hold for a turn on this server hold for one on a connected machine too, also when a new server
// found its process again: other settings of the chat end a process that waits, a hint is read once, a message the model never got is not lost,
// a limit and a session that is gone are told of, and nobody says a turn runs again whose process simply went on.
//
// SABOTAGE (each seen red; what waits for a turn that never comes hangs, see machine-adopt.test.js):
//   machines/run.js      `mcpThere` left out for a turn found again; runs/do-run.js no folder for it → "codex: the message behind a turn …"
//   runs/do-run.js pins the settings of now instead of `adopt.settings` → "over a restart of the server too", "waits for a command"
//   runs/do-run.js without `withSettings` → "over a restart …" (the booked model)
//   runs/do-run.js `ids: []` for an adopted turn → "a hint is read once", "after a usage limit"
//   runs/do-run.js without `hintsConsumed` at `goOn`, machines/adopt.js without it → "… lost with its process"
//   runs/resume.js `earmarkRestart` for every row → "an order that never arrived whole"
//   runs/resume.js without `inputOfClosedTurn` → "stopped while its machine is away"
//   runs/do-run.js `takenUp` always false → "lost again and again"
//   runs/turn-session.js `sessionAfterLoss` always with the named session → "the memory still stands elsewhere"
//   runs/do-run.js `onward?.order` instead of `anew` → "the session is gone as well"
//   runs/resume.js without `heldForMachine` → "a step of a graph workflow"; runs/hints.js `withdrawHints` does nothing → "after /clear"
//   runs/turn-settings.js `turnSettingsDifferent` always false → "the settings the chat has now", "waits for a command"
import assert from "node:assert/strict";
import test from "node:test";
import { GO_ON, ONCE_MORE } from "../electron/server/machines/go-on.js";
import { withChatThere } from "./machine-bench.mjs";

const OTHER = { claude: "claude-sonnet-5", codex: "gpt-5.6-terra" };
const SESSION = { claude: "session-one", codex: "thread-one" };
const modelOf = (o) => o.argv[Math.max(o.argv.indexOf("--model"), o.argv.indexOf("-m")) + 1];
const hint = (b, source, text) => b.change("INSERT INTO chat_hints (chat_id, source, text, created_at) VALUES (?, ?, ?, 1)", b.chat.id, source, text);
const hints = (b) => b.query("SELECT source FROM chat_hints WHERE chat_id = ? ORDER BY id", b.chat.id).map((h) => h.source);
const settings = (b, fields) => b.call("PATCH", `/api/chats/${b.chat.id}`, fields);
const away = async (b) => { b.wire.cut(); await b.crash(); await b.waitForTruthy(b.running, "the chat waits for its machine"); };
const lose = async (b, n) => { process.kill(b.orders()[n - 1].pid, "SIGKILL"); await b.machine.wiped(); };

for (const provider of ["claude", "codex"]) {
  for (const restart of [false, true]) {
    test(`${provider}: a message that waited runs with the settings the chat has now${restart ? ", over a restart of the server too" : ""}`, () => withChatThere(provider, async (b) => {
      await b.send("Build it");
      await b.reached(1);
      await b.said("part 1.1");
      const before = modelOf(b.orders()[0]);
      if (restart) await away(b);
      await settings(b, { model: OTHER[provider] });
      await b.send("And then?");
      if (restart) b.wire.mend();
      b.open(1);
      await b.reached(2);
      const [first, second] = b.orders();
      assert.notEqual(first.pid, second.pid, "not in the process with the old settings");
      assert.deepEqual([modelOf(second), second.resume], [OTHER[provider], SESSION[provider]]);
      b.open(2);
      await b.over();
      assert.deepEqual(await b.texts(), ["part 1.1", "part 1.2", "part 2.1", "part 2.2"]);
      if (provider === "codex") {
        const booked = await b.waitForTruthy(() => { const r = b.query("SELECT model FROM usage_events WHERE chat_id = ? ORDER BY id", b.chat.id); return r.length === 2 ? r : null; }, "both turns are booked");
        assert.deepEqual(booked.map((r) => r.model), [before, OTHER.codex], "each under the model that ran");
      }
      await b.machine.forgotten();
    }));
  }

  test(`${provider}: a hint is read once, and a new server that goes on in the process says nothing of a turn that runs again`, () => withChatThere(provider, async (b) => {
    hint(b, "test", "HINT-MARK");
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    await b.crash();
    b.open(1);
    await b.said("part 1.2");
    await b.over();
    assert.deepEqual(hints(b), [], "it went in with the order of the process that was found again");
    await b.send("And then?");
    await b.reached(2);
    b.open(2);
    await b.over();
    const [first, second] = b.orders().map((o) => o.text);
    assert.ok(first.includes("HINT-MARK"));
    assert.ok(!/HINT-MARK|turn-restarted/.test(second), second.slice(0, 600));
  }));

  for (const restart of [false, true]) {
    test(`${provider}: a hint is read once also when the turn is lost with its process${restart ? " during a restart" : ""}`, () => withChatThere(provider, async (b) => {
      hint(b, "test", "HINT-MARK");
      await b.send("Build it");
      await b.reached(1);
      await b.said("part 1.1");
      if (restart) { await away(b); await lose(b, 1); b.wire.mend(); } else await b.machine.crashNoted();
      await b.reached(2);
      assert.ok(b.orders()[1].text.endsWith(GO_ON));
      assert.ok(!/HINT-MARK|turn-restarted/.test(b.orders()[1].text), b.orders()[1].text.slice(0, 600));
      b.open(2);
      await b.over();
      assert.deepEqual(hints(b), []);
    }));
  }

  test(`${provider}: an order that never arrived whole begins with its hints and without a word about half-done work`, () => withChatThere(provider, async (b) => {
    hint(b, "test", "HINT-MARK");
    await b.send("Build it");
    await b.reached(1);
    await away(b);
    b.change("UPDATE active_runs SET machine_in = machine_in + 1 WHERE chat_id = ?", b.chat.id);
    b.wire.mend();
    await b.reached(2);
    assert.ok(b.orders()[1].text.includes("HINT-MARK"));
    assert.ok(!b.orders()[1].text.includes("turn-restarted"));
    b.open(2);
    await b.over();
    assert.deepEqual(hints(b), []);
  }));

  test(`${provider}: a message stopped while its machine is away, before the CLI took it up: the next turn learns of it`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    b.open(1);
    await b.said("part 1.2");
    await b.over();
    hint(b, "test", "HINT-MARK");
    await b.send("NOT-TAKEN And then?");
    await b.reached(2);
    await away(b);
    await b.call("POST", `/api/chats/${b.chat.id}/stop`);
    b.wire.mend();
    await b.machine.forgotten(); // it is back, and its process has ended
    await b.send("Go on");
    await b.reached(3);
    const { text, resume } = b.orders()[2];
    assert.equal(resume, SESSION[provider]);
    for (const said of ['source="turn-lost"', 'source="turn-stopped"', "HINT-MARK"]) assert.ok(text.includes(said), `${said}: ${text.slice(0, 1500)}`);
    b.open(3);
    await b.over();
  }));

  test(`${provider}: the first message of a chat stopped like that comes along as text`, () => withChatThere(provider, async (b) => {
    await b.send("NOT-TAKEN Build it");
    await b.reached(1);
    await away(b);
    await b.call("POST", `/api/chats/${b.chat.id}/stop`);
    b.wire.mend();
    await b.machine.forgotten(); // it is back, and its process has ended
    await b.send("Go on");
    // Codex has named a thread by then, and nobody knows what it holds: there the notice stands in place of the text.
    b.open(2);
    await b.said("part 2.2");
    const { text } = b.orders()[1];
    assert.ok(text.includes("NOT-TAKEN Build it") || text.includes('source="turn-lost"'), text.slice(0, 1500));
    assert.ok(text.endsWith("Go on"));
    await b.over();
  }));

  test(`${provider}: after /clear nothing goes along of a turn that was stopped there`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    await b.call("POST", `/api/chats/${b.chat.id}/stop`);
    await b.over();
    assert.deepEqual(hints(b), ["turn-stopped"]);
    await b.call("POST", `/api/chats/${b.chat.id}/clear`);
    await b.send("Go on");
    await b.reached(2);
    const { text, resume } = b.orders()[1];
    assert.equal(resume, "");
    assert.ok(!/Build it|source="turn-/.test(text), text.slice(0, 1500));
    b.open(2);
    await b.over();
  }));

  for (const restart of [false, true]) {
    test(`${provider}: lost before the CLI took it up while the memory still stands elsewhere${restart ? ", over a restart too" : ""}: the turn begins once more with it`, () => withChatThere(provider, async (b) => {
      b.change("UPDATE chats SET context_summary = 'SUMMARY-MARK' WHERE id = ?", b.chat.id);
      await b.send("NOT-TAKEN Build it");
      await b.reached(1);
      if (restart) { await away(b); await lose(b, 1); b.wire.mend(); } else await b.machine.crashNoted();
      await b.waitForTruthy(() => b.orders().length === 2, "the order once more");
      const { text, resume } = b.orders()[1];
      assert.equal(resume, "", "a session that never got the summary is not gone on with");
      assert.ok(text.includes("SUMMARY-MARK") && text.endsWith("NOT-TAKEN Build it"), text.slice(0, 1500));
      b.open(2);
      await b.said("part 2.2");
      await b.over();
      assert.equal(b.query("SELECT context_summary AS s FROM chats WHERE id = ?", b.chat.id)[0].s, "");
    }));
  }

  test(`${provider}: lost again and again after the CLI took the message up, without a word of the model: it is in the session, and nobody says it is missing`, () => withChatThere(provider, async (b) => {
    b.silent();
    await b.send("Build it");
    for (const n of [1, 2, 3]) { await b.reached(n); await b.machine.crashNoted(); }
    await b.over();
    b.silent(false);
    await b.send("Go on");
    await b.reached(4);
    const last = b.orders()[3];
    assert.equal(last.resume, SESSION[provider]);
    assert.ok(!last.text.includes("turn-lost"), last.text.slice(0, 1500));
    b.open(4);
    await b.over();
  }));

  test(`${provider}: the CLI there no longer has the session: the conversation goes along as text`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    b.open(1);
    await b.said("part 1.2");
    await b.over();
    b.noSession();
    await b.send("And then?");
    b.open(3);
    await b.said("part 3.2");
    await b.over();
    const [, second, third] = b.orders();
    assert.deepEqual([second.resume, third.resume], [SESSION[provider], ""]);
    for (const said of ["Build it", "part 1.2", "And then?"]) assert.ok(third.text.includes(said), said);
    await b.machine.forgotten();
  }));

  test(`${provider}: the process is lost and the session is gone as well: the order comes with a word in front, behind the conversation`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    b.noSession();
    await b.machine.crashNoted();
    b.open(3);
    await b.said("part 3.2");
    await b.over();
    const third = b.orders()[2];
    assert.equal(third.resume, "");
    assert.ok(third.text.includes("part 1.1") && third.text.endsWith(`${ONCE_MORE}\n\nBuild it`), third.text.slice(-600));
  }));
}

for (const provider of ["claude", "codex"]) {
  for (const lost of [false, true]) {
    test(`${provider}: a restart in a step of a graph workflow: the step goes on ${lost ? "with its session, its process is gone" : "in its process"}, and the next one follows once`, () => withChatThere(provider, async (b) => {
      const flow = await b.call("POST", `/api/workspaces/${b.ws.id}/workflows`, { name: "Two steps", graph: {
        nodes: [{ id: "s", type: "start", title: "Start" }, { id: "one", type: "instruction", title: "One", text: "STEP-ONE" }, { id: "two", type: "instruction", title: "Two", text: "STEP-TWO" }, { id: "e", type: "end", title: "End" }],
        edges: [{ from: "s", to: "one" }, { from: "one", to: "two" }, { from: "two", to: "e" }] } });
      await b.call("PUT", `/api/workspaces/${b.ws.id}/workflows/${flow.id}`, { run: { doneAll: false }, lock: { scope: "off" } });
      await b.call("POST", `/api/chats/${b.chat.id}/workflow`, { workflowId: flow.id, input: "START-INPUT" });
      await b.reached(1);
      await b.said("part 1.1");
      await away(b);
      if (lost) await lose(b, 1);
      b.wire.mend();
      const last = lost ? 3 : 2;
      for (let n = 1; n <= last; n++) b.open(n);
      await b.said(`part ${last}.2`);
      await b.waitForTruthy(() => b.query("SELECT status FROM workflow_runs WHERE chat_id = ?", b.chat.id)[0].status === "done", "the workflow is through");
      await b.over();
      const told = b.orders().map((o) => (o.text.endsWith(GO_ON) ? "go on" : ["STEP-ONE", "STEP-TWO"].filter((x) => o.text.includes(x)).join()));
      assert.deepEqual(told, lost ? ["STEP-ONE", "go on", "STEP-TWO"] : ["STEP-ONE", "STEP-TWO"]);
      assert.ok(b.orders()[0].text.includes("START-INPUT"));
      assert.ok(!b.orders().some((o) => o.text.includes("turn-restarted")));
    }));
  }
}

test("codex: the message behind a turn a new server found again begins with the same prompt and the same tools: nothing of the server is on its command line", () => withChatThere("codex", async (b) => {
  await b.send("Build it");
  await b.reached(1);
  await b.said("part 1.1");
  await b.send("And then that");
  await b.crash();
  await b.said("part 1.1");
  b.open(1);
  await b.reached(2);
  const [first, second] = b.orders().map(({ argv, text }) => ({ tools: argv.filter((a) => a.startsWith("mcp_servers.")), dirs: argv.filter((_, i) => argv[i - 1] === "--add-dir"), prompt: /^\[SYSTEM-DEFAULTS \(revision (\w+)\)[^]*?\[END SYSTEM-DEFAULTS\]/.exec(text)?.[0] }));
  assert.ok(second.tools.some((a) => a.startsWith("mcp_servers.cbase.args=") && a.includes("mcp-relay.cjs")), "its relays");
  assert.deepEqual([second.tools, second.dirs], [first.tools, first.dirs]);
  assert.ok(first.prompt.includes("# Where you work"));
  assert.equal(second.prompt, first.prompt);
  b.open(2);
  await b.over();
}));

for (const provider of ["claude", "codex"]) test(`${provider}: after a usage limit the agent learns that the turn goes on, once, and a restart during it changes nothing`, () => withChatThere(provider, async (b) => {
  await b.send("LIMITED Build it");
  await b.reached(1);
  await b.said("part 1.1");
  b.open(1);
  const [row] = await b.waitForTruthy(() => { const r = b.query("SELECT payload FROM pending_resumes WHERE chat_id = ?", b.chat.id); return r.length ? r : null; }, "the turn waits for the limit");
  assert.equal(JSON.parse(row.payload).begun, true);
  await b.over();
  await b.call("POST", `/api/chats/${b.chat.id}/auto-continue/now`, { anyway: true });
  await b.reached(2);
  assert.match(b.orders()[1].text, /source="turn-limited"[\s\S]*LIMITED Build it$/);
  await b.said("part 2.1");
  await b.crash();
  b.open(2);
  await b.said("part 2.2");
  await b.over();
  assert.deepEqual([b.query("SELECT 1 FROM pending_resumes WHERE chat_id = ?", b.chat.id).length, hints(b), b.orders().length], [0, [], 2]);
  await b.send("And then?");
  await b.reached(3);
  assert.ok(!b.orders()[2].text.includes("turn-limited"));
  b.open(3);
  await b.over();
}));

for (const restart of [false, true]) {
  test(`claude: a process that waits for a command of its own yields to other settings${restart ? ", also one a new server found again" : ""}`, () => withChatThere("claude", async (b) => {
    await b.send("SERVES Build it");
    await b.reached(1);
    b.open(1);
    await b.said("part 1.2");
    if (restart) { await away(b); await settings(b, { model: OTHER.claude }); b.wire.mend(); await b.said("part 1.2"); } else await settings(b, { model: OTHER.claude });
    assert.equal(await b.running(), true, "the change alone ends nothing");
    await b.send("And then?");
    await b.reached(2);
    const [first, second] = b.orders();
    assert.notEqual(first.pid, second.pid);
    assert.equal(modelOf(second), OTHER.claude);
    assert.match(second.text, /source="settings-switch"[\s\S]*npm run dev/);
    b.open(2);
    await b.over();
    await b.machine.forgotten();
    assert.throws(() => process.kill(first.pid, 0), { code: "ESRCH" });
  }));
}

test("claude: an input the provider refuses there is taken back with its session, and the next turn learns of it", () => withChatThere("claude", async (b) => {
  await b.send("REFUSED Build it");
  await b.waitForTruthy(() => b.orders().length === 1 && b.row() === undefined, "the turn failed");
  await b.over();
  await b.send("Go on");
  await b.reached(2);
  const { text, resume } = b.orders()[1];
  assert.equal(resume, "");
  assert.match(text, /source="turn-lost"[\s\S]*Go on$/);
  b.open(2);
  await b.over();
}));
