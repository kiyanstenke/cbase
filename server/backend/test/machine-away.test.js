// A turn on a connected machine that is out of reach when something is decided about it: a message, a stop, a restart, its folder taken away, a
// newer server. One process per chat works in the folder, a stop is never forgotten, nothing goes on on the server, nobody waits for ever.
//
// SABOTAGE (each seen red; some hang, see machine-adopt.test.js):
//   server.js without `holdMachineTurns` → "a message right after the restart"
//   runs/state.js without `setActiveRunStop` → "a stop the machine never heard of"
//   runs/state.js without `stopHeld` → "stopped while it waits"; runs/routes.js counts every run as busy → the same
//   machines/run.js `goOn` without its look at the place → "the chat has another place when …"
//   machines/adopt.js without `released` → "the machine is forgotten". What a chat does that is moved on purpose: machine-moves.test.js
//   machines/adopt.js `released` without `giveUp` → "… while the turn runs, out of reach"; without `stopRun` → "… connected"
//   machines/channel.js asks `mayStart` for an attaching start → "a newer server"
//   machines/adopt.js deletes the partial output at once → "the output there no longer reaches back"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { GO_ON } from "../electron/server/machines/go-on.js";
import { withChatThere } from "./machine-bench.mjs";

const gone = (pid) => assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, "its process does not work on");
const hints = async (b) => (await b.messages()).filter((m) => m.role === "hint").map((m) => m.text);
const aborted = async (b) => (await b.messages()).filter((m) => m.role === "meta" && JSON.parse(m.text).aborted).length;
const active = (b) => b.call("GET", "/api/runs/active");
/** A server whose protocol is one version ahead of the machine's. */
const NEWER = (root) => {
  const file = path.join(root, "newer.mjs");
  fs.writeFileSync(file, `import { registerHooks } from "node:module";
registerHooks({ load(url, ctx, next) { const r = next(url, ctx); if (url.endsWith("/server/machines/protocol.js")) r.source = String(r.source).replace("export const VERSION = 1;", "export const VERSION = 2;"); return r; } });`);
  return ["--import", file];
};

for (const provider of ["claude", "codex"]) {
  test(`${provider}: a message right after the restart joins the turn there, it starts no second one beside it`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    await b.crash({ env: { CBASE_RESTART_GRACE_MS: "2500" } });
    assert.equal(await b.running(), true, "from the first answer of the new server on");
    await b.send("And then?");
    b.open(1); b.open(2);
    await b.said("part 2.2");
    await b.over();
    assert.deepEqual(await b.texts(), ["part 1.1", "part 1.2", "part 2.1", "part 2.2"]);
    assert.equal(b.orders().length, 2);
    await b.machine.forgotten();
  }));

  test(`${provider}: a stop the machine never heard of outlives the server`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    b.wire.cut();
    await b.call("POST", `/api/chats/${b.chat.id}/stop`);
    await b.crash();
    await b.over();
    assert.equal(await aborted(b), 1);
    b.wire.mend();
    await b.machine.forgotten();
    gone(b.orders()[0].pid);
    assert.deepEqual([await b.texts(), b.orders().length, b.row()], [["part 1.1"], 1, undefined]);
  }));

  test(`${provider}: stopped while it waits for a machine that may never come back, it ends at once`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    b.wire.cut();
    await b.crash();
    await b.waitForTruthy(b.running, "the chat waits for its machine");
    const a = await active(b);
    assert.deepEqual([a.busy, a.runs, a.machineTurns.map((t) => [t.chatId, t.title, t.machineId, t.since > 0])], [false, 1, [[b.chat.id, "On the machine", "mac00001", true]]], "it holds no swap of the server");
    await b.call("POST", `/api/chats/${b.chat.id}/stop`);
    assert.deepEqual([await b.running(), await aborted(b), b.row()], [false, 1, undefined]);
    await b.call("PUT", `/api/chats/${b.chat.id}/archive`, { archived: true });
    b.wire.mend();
    await b.machine.forgotten();
    gone(b.orders()[0].pid);
    assert.deepEqual([await b.texts(), b.orders().length], [["part 1.1"], 1]);
    assert.equal(b.query("SELECT text FROM chat_hints WHERE chat_id = ? AND source = 'turn-stopped'", b.chat.id).length, 1, "the next turn learns of it");
  }));

  test(`${provider}: the machine is forgotten while the turn waits for it: the turn ends, and never goes on on the server`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    b.wire.cut();
    await b.crash();
    await b.waitForTruthy(b.running, "the chat waits for its machine");
    await b.forgetMachine();
    await b.over();
    assert.match((await hints(b)).at(-1), /verbundenen Maschine/);
    b.wire.mend();
    await b.machine.forgotten();
    gone(b.orders()[0].pid);
    assert.deepEqual([await b.texts(), b.orders().length, b.row()], [["part 1.1"], 1, undefined]);
  }));

  for (const away of [true, false]) {
    test(`${provider}: the machine is forgotten while the turn runs, ${away ? "out of reach" : "connected"}`, () => withChatThere(provider, async (b) => {
      await b.send("Build it");
      await b.reached(1);
      await b.said("part 1.1");
      if (away) {
        b.wire.cut();
        await b.waitForTruthy(async () => (await active(b)).machineTurns.length === 1, "the server knows that the machine is away");
      }
      await b.forgetMachine();
      await b.over();
      assert.match((await hints(b)).at(-1), /verbundenen Maschine/);
      b.wire.mend();
      await b.machine.forgotten();
      gone(b.orders()[0].pid);
      assert.deepEqual([await b.texts(), b.orders().length], [["part 1.1"], 1]);
    }));
  }

  test(`${provider}: the chat has another place when its process is lost: it does not go on there`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    b.change("UPDATE chats SET instance = NULL WHERE id = ?", b.chat.id);
    await b.machine.crashNoted();
    await b.over();
    assert.match((await hints(b)).at(-1), /verbundenen Maschine/);
    assert.deepEqual([await b.texts(), b.orders().length, b.row()], [["part 1.1"], 1, undefined]);
  }));

  test(`${provider}: a newer server goes on with the turn of a machine that is not updated yet, only a new one waits for the update`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    await b.crash({ execArgv: NEWER(b.root) });
    b.open(1);
    await b.said("part 1.2");
    await b.over();
    assert.deepEqual([await b.texts(), b.orders().length], [["part 1.1", "part 1.2"], 1]);
    await b.machine.forgotten();
    await b.send("And then?");
    await b.over();
    assert.equal(b.orders().length, 1);
  }));
}

test("after a restart the output there no longer reaches back to the turn: what was written stays, the session goes on", () => withChatThere("claude", async (b) => {
  await b.send("Build it");
  await b.reached(1);
  await b.send("And then?");
  b.open(1);
  await b.reached(2);
  await b.said("part 2.1");
  b.wire.cut();
  await b.crash();
  await b.waitForTruthy(b.running, "the chat waits for its machine");
  // The computer lost its power: the end of the journal is not on the disk.
  await b.machine.crashNoted({ between: (run) => fs.truncateSync(path.join(run, fs.readdirSync(run)[0], "out.0"), 10) });
  b.wire.mend();
  await b.reached(3);
  assert.ok(b.orders()[2].text.endsWith(GO_ON), b.orders()[2].text.slice(-300));
  b.open(3);
  await b.over();
  assert.deepEqual(await b.texts(), ["part 1.1", "part 1.2", "part 2.1", "part 3.1", "part 3.2"]);
}));
