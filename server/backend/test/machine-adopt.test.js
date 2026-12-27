// A turn on a connected machine and everything that breaks around it: the connection, the server. With both CLIs, because one keeps a process
// open for several turns and the other starts one per turn (machine-bench.mjs).
//
// SABOTAGE (each seen red; what waits for a turn that never comes hangs, the gate ends the suite and names it):
//   runs/resume.js `heldForMachine` out; machines/adopt.js `wantedKey` answers no; stacks/inset.js without the exception for a machine;
//   connectors/claude.js writes the order to an attached process → "a new server goes on in the same process"
//   runs/active-turn.js without `takesOver` → "in the middle of the second turn"
//   machines/adopt.js without `running.add`, runs/do-run.js uses the hints up → "the machine is away while the server starts anew"
//   machines/adopt.js takes every order for arrived, or without `dismiss` → "an order that never arrived whole"
//   store/runs.js loses the process of an adopted turn → "two new servers one after the other"
//   machines/adopt.js `halted` empty, or without the look into `waiting` → "everything on the machine is stopped while …"; `decide` without the state of
//   the machine → "a server that starts anew after …"
//   machines/run.js `bringBack` does nothing, runs/do-run.js without `done` → "a chat works in a folder there"
import assert from "node:assert/strict";
import test from "node:test";
import { MACHINE, withChatThere } from "./machine-bench.mjs";

const once = async (b, ...texts) => assert.deepEqual(await b.texts(), texts, "every part stands in the history exactly once");

for (const provider of ["claude", "codex"]) {
  test(`${provider}: a chat works in a folder there, and its turn outlives the connection`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    assert.equal(b.orders()[0].cwd, b.folder);
    b.wire.cut();
    b.open(1);
    await b.machine.wrote("part 1.2");
    assert.deepEqual(await b.texts(), ["part 1.1"], "nothing comes over a cut wire");
    assert.equal(await b.running(), true, "the turn is not over because nobody hears of it");
    b.wire.mend();
    await b.over();
    await once(b, "part 1.1", "part 1.2");
    assert.equal(b.orders().length, 1);
    assert.equal(b.row(), undefined);
    await b.machine.forgotten();
    if (provider !== "codex") return;
    // What Codex used is in its session file on the machine; its event stream counts the whole thread.
    const [used] = await b.waitForTruthy(() => { const r = b.query("SELECT input, output FROM usage_events WHERE chat_id = ?", b.chat.id); return r.length ? r : null; }, "the turn is booked");
    assert.deepEqual({ ...used }, { input: 1000, output: 7 });
  }));

  for (const orderly of [false, true]) {
    test(`${provider}: a new server goes on in the same process (${orderly ? "orderly end" : "crash"} of the old one)`, () => withChatThere(provider, async (b) => {
      await b.send("Build it");
      await b.reached(1);
      await b.said("part 1.1");
      await b.crash({ orderly });
      await b.said("part 1.1");
      b.open(1);
      await b.over();
      await once(b, "part 1.1", "part 1.2");
      assert.equal(b.orders().length, 1, "nothing is done twice");
      const channels = (purpose) => b.machine.frames().filter((f) => f.t === "start" && f.purpose === purpose).map((f) => f.ch);
      assert.deepEqual(b.machine.frames().filter((f) => f.t === "welcome").map((f) => f.end), [[], channels("mcp").slice(0, 1)], "the new server ends nothing it still wants, only what carried the tools to the old one");
      assert.equal((await b.messages()).filter((m) => m.role === "user").length, 1);
      await b.machine.forgotten();
    }));
  }

  test(`${provider}: the machine is away while the server starts anew, and the turn ends meanwhile`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    b.wire.cut();
    await b.crash();
    await b.waitForTruthy(b.running, "the chat counts as running");
    b.open(1);
    await b.machine.wrote("part 1.2");
    b.change("INSERT INTO chat_hints (chat_id, source, text, created_at) VALUES (?, 'test', 'News since the restart.', 1)", b.chat.id);
    await b.send("And then?");
    assert.deepEqual(await b.texts(), ["part 1.1"], "what was written stays until the machine is back");
    b.wire.mend();
    await b.reached(2);
    b.open(2);
    await b.said("part 2.2");
    await b.over();
    await once(b, "part 1.1", "part 1.2", "part 2.1", "part 2.2");
    assert.equal(b.orders().length, 2, "the first order once, then the message that waited");
    assert.match(b.orders()[1].text, /And then\?/);
    assert.equal(b.query("SELECT id FROM chat_hints WHERE chat_id = ?", b.chat.id).length, 1, "the turn found again could not carry it, so it was not used up");
  }));

  test(`${provider}: a new server in the middle of the second turn of a run`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.send("And then?");
    b.open(1);
    await b.reached(2);
    await b.said("part 2.1");
    await b.crash();
    b.open(2);
    await b.over();
    await once(b, "part 1.1", "part 1.2", "part 2.1", "part 2.2");
    const [first, second] = b.orders();
    assert.equal(b.orders().length, 2);
    assert.equal(first.pid === second.pid, provider === "claude", "Codex has a process per turn, Claude one for both");
    assert.deepEqual((await b.messages()).filter((m) => m.role === "user").map((m) => m.text), ["Build it", "And then?"]);
    await b.machine.forgotten();
  }));

  test(`${provider}: two new servers one after the other`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    await b.crash();
    await b.waitForTruthy(() => b.row()?.started_at > 0 && b.query("SELECT id FROM messages WHERE chat_id = ? AND role = 'meta'", b.chat.id).length === 1, "the first new server goes on");
    await b.said("part 1.1");
    await b.crash();
    await b.said("part 1.1");
    b.open(1);
    await b.over();
    await once(b, "part 1.1", "part 1.2");
    assert.equal(b.orders().length, 1);
  }));

  test(`${provider}: an order that never arrived whole is given again, and its process ends`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    b.wire.cut();
    await b.crash();
    await b.waitForTruthy(b.running, "the chat waits for its machine");
    b.change("UPDATE active_runs SET machine_in = machine_in + 1 WHERE chat_id = ?", b.chat.id);
    b.wire.mend();
    await b.reached(2);
    const [first, second] = b.orders();
    assert.ok(second.text.endsWith("Build it"));
    b.open(2);
    await b.over();
    await once(b, "part 2.1", "part 2.2");
    await b.machine.forgotten();
    assert.throws(() => process.kill(first.pid, 0), { code: "ESRCH" });
  }));

  for (const anew of [false, true]) {
    test(`${provider}: everything on the machine is stopped while it is away: its turn ends at once${anew ? ", also one that waits after a restart" : ""}`, () => withChatThere(provider, async (b) => {
      await b.send("Build it");
      await b.reached(1);
      await b.said("part 1.1");
      b.wire.cut();
      if (anew) { await b.crash(); await b.waitForTruthy(b.running, "the chat waits for its machine"); }
      await b.call("PUT", "/api/machines/known", { machines: [{ id: MACHINE, name: "Laptop", state: "stopped", grants: [] }] });
      await b.over();
      await once(b, "part 1.1");
      assert.equal(b.row(), undefined);
      const told = (await b.messages()).filter((m) => m.role === "hint" && m.text.includes("Laptop"));
      assert.equal(told.length, 1, "it says why, once");
      // Whoever starts the machine again gets nothing of it back.
      await b.call("PUT", "/api/machines/known", { machines: [{ id: MACHINE, name: "Laptop", state: "ok", grants: [] }] });
      b.wire.mend();
      await b.machine.forgotten();
      assert.equal(await b.running(), false);
      await once(b, "part 1.1");
    }));
  }

  test(`${provider}: a server that starts anew after everything was stopped takes no turn up again`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    b.wire.cut();
    b.change("UPDATE machines SET state = 'stopped' WHERE id = ?", MACHINE); // it died before it could end the turn
    await b.crash();
    await b.waitForTruthy(() => !b.row(), "the turn is closed");
    await b.over();
    await once(b, "part 1.1");
  }));

  test(`${provider}: stopped while the machine is away, it ends at the next contact`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    b.wire.cut();
    await b.call("POST", `/api/chats/${b.chat.id}/stop`);
    assert.equal(await b.running(), true);
    b.wire.mend();
    await b.over();
    await once(b, "part 1.1");
    assert.throws(() => process.kill(b.orders()[0].pid, 0), { code: "ESRCH" });
    await b.machine.forgotten();
  }));
}
