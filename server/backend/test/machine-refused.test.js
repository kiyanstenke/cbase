// A turn whose input the provider refuses, on a connected machine (runs/turn-session.js "REFUSED FOR GOOD"), and what a turn there was told of its tree and its
// board (runs/tree.js): both hold over everything that breaks around it, the process, the connection, the server. With both CLIs (machine-bench.mjs).
//
// SABOTAGE (each seen red; what waits for a turn that never comes hangs, see machine-adopt.test.js):
//   machines/adopt.js without `attempt`, runs/resume.js `attemptOpen` without `settled` → "a new server goes on in the attempt"
//   machines/adopt.js without `resumed` → "refused after a restart"
//   runs/do-run.js `attempt: null` at `goOn` → "the attempt is lost with its process"
//   machines/adopt.js `attemptOpen` always false → "the attempt is lost while …"
//   runs/do-run.js `lost` without the look at a refusal → "the service crashes behind a refusal"
//   runs/do-run.js without `digestTaken` → "what its turn was told is told once, … found again"; without `inputAccepted` at `goOn` → "… lost before a word"
//   runs/resume.js `orderRead` without `digestRead` → "… lost while the server was away", "… stopped"
//   machines/run.js `noteAgain` does nothing → "compacted"
//   runs/do-run.js without `staysHere`, there or there → "has moved"
//   providers/input-refused.js: a session that is gone counts as a refusal → machine-turn-ways.test.js "the session is gone as well"
import assert from "node:assert/strict";
import test from "node:test";
import { DE } from "../electron/server/i18n-de.js";
import { GO_ON } from "../electron/server/machines/go-on.js";
import { withChatThere } from "./machine-bench.mjs";

const BAD = "NOT-THIS-WORD";
const SESSION = { claude: "session-", codex: "thread-" };
const GIVEN_UP = Object.entries(DE).find(([en]) => en.startsWith("The provider refused messages in a row."))[1];
const markers = (b) => b.query("SELECT text FROM messages WHERE chat_id = ? AND role = 'input' AND text LIKE '{\"refused\":%' ORDER BY id", b.chat.id).map((r) => JSON.parse(r.text));
const notices = (b, text) => b.query("SELECT id FROM messages WHERE chat_id = ? AND role = 'hint' AND text = ?", b.chat.id, text).length;
const chatRow = (b) => b.query("SELECT claude_session_id AS session, fork_pending AS fork FROM chats WHERE id = ?", b.chat.id)[0];
const kill = (b, n) => { process.kill(b.orders()[n - 1].pid, "SIGKILL"); return b.machine.wiped(); };

/** The session has a refused message, and the one behind it is refused as well: order 4 is the first attempt, in a new session, and has not said a word yet. */
async function attempt(b) {
  await b.send("First");
  b.open(1);
  await b.over();
  b.refuses(BAD);
  await b.send(`Look at ${BAD}`);
  await b.over();
  b.silent();
  await b.send("And now?");
  await b.reached(4);
  b.silent(false);
  assert.deepEqual(b.orders().map((o) => o.resume), ["", `${SESSION[b.chat.provider]}one`, `${SESSION[b.chat.provider]}one`, ""]);
}
/** Order `n` answers, and the chat has gone on without what was refused, once. */
async function answered(b, n) {
  b.open(n); b.open(`${n}.end`);
  await b.said(`part ${n}.2`);
  await b.over();
  const order = b.orders()[n - 1], session = `${SESSION[b.chat.provider]}${n}`;
  assert.equal(b.orders().length, n);
  assert.equal(order.resume, "");
  assert.ok(order.text.includes("First") && order.text.includes("part 1.2") && order.text.endsWith("And now?") && !order.text.includes(BAD), order.text.slice(-1500));
  assert.deepEqual((await b.texts()).filter((t) => t.startsWith("part ")), ["part 1.1", "part 1.2", `part ${n}.1`, `part ${n}.2`]);
  assert.deepEqual(markers(b).map((m) => Boolean(m.open)), [false], "the message before is left out for good, this one was answered");
  assert.equal(notices(b, GIVEN_UP), 1, "the person reads it once");
  assert.deepEqual({ ...chatRow(b) }, { session, fork: 0 });
  await b.send("And then?");
  await b.reached(`${n + 1}.end`);
  assert.equal(b.orders()[n].resume, session);
  b.open(`${n + 1}.end`);
  await b.over();
}

for (const provider of ["claude", "codex"]) {
  test(`${provider}: refused twice in a row, the turn begins once more in a new session there, and a new server goes on in the attempt`, () => withChatThere(provider, async (b) => {
    await attempt(b);
    await b.crash();
    b.open(4);
    await b.said("part 4.1");
    await b.crash(); // now it is answered: nothing is given up a second time
    await answered(b, 4);
  }));

  test(`${provider}: the attempt is lost with its process: nothing is done yet, so the same attempt begins once more`, () => withChatThere(provider, async (b) => {
    await attempt(b);
    b.silent();
    await b.machine.crashNoted();
    await b.reached(5);
    b.silent(false);
    assert.deepEqual({ ...chatRow(b) }, { session: `${SESSION[provider]}one`, fork: 0 }, "nothing is given up before an answer");
    await answered(b, 5);
  }));

  test(`${provider}: the attempt is lost while the server was away: the turn begins where the chat still stands, and the attempts with it`, () => withChatThere(provider, async (b) => {
    await attempt(b);
    b.wire.cut();
    await b.crash();
    await b.waitForTruthy(b.running, "the chat waits for its machine");
    await kill(b, 4);
    b.wire.mend();
    await b.reached("6.end");
    assert.equal(b.orders()[4].resume, `${SESSION[provider]}one`);
    assert.ok(!b.orders()[4].text.startsWith(GO_ON), "its session never had the message");
    await answered(b, 6);
  }));

  test(`${provider}: the attempt is stopped while its machine is away: nothing is given up, and no message is missing`, () => withChatThere(provider, async (b) => {
    await attempt(b);
    b.wire.cut();
    await b.crash();
    await b.waitForTruthy(b.running, "the chat waits for its machine");
    await b.call("POST", `/api/chats/${b.chat.id}/stop`);
    await b.over();
    assert.deepEqual({ ...chatRow(b) }, { session: `${SESSION[provider]}one`, fork: 0 });
    assert.equal(notices(b, GIVEN_UP), 0);
    assert.deepEqual(b.query("SELECT source FROM chat_hints WHERE chat_id = ?", b.chat.id).filter((h) => h.source === "turn-lost"), []);
  }));

  test(`${provider}: the service crashes behind a refusal: the turn is over, and nothing goes on in a session that refuses everything`, () => withChatThere(provider, async (b) => {
    b.refuses(BAD);
    await b.send(`Look at ${BAD} and SERVES`);
    await b.waitForTruthy(() => markers(b).length === 1, "the refusal is noted");
    await b.machine.crashNoted();
    await b.over();
    assert.equal(b.orders().length, 1);
  }));

  test(`${provider}: the first message of a chat is refused after a restart: the session it opened is not the chat's`, () => withChatThere(provider, async (b) => {
    b.refuses(BAD);
    await b.send(`LATE ${BAD}`);
    await b.reached(1);
    await b.waitForTruthy(() => chatRow(b).session, "the session is named");
    await b.crash();
    b.open(1);
    await b.over();
    assert.deepEqual([chatRow(b).session || "", b.orders().length], ["", 1]);
    b.open("2.end");
    await b.send("Something else");
    await b.said("part 2.2");
    assert.equal(b.orders()[1].resume, "");
    await b.over();
  }));

  test(`${provider}: the chat has moved when its turn is refused again: no attempt begins there`, () => withChatThere(provider, async (b) => {
    await b.send("First");
    b.open(1);
    await b.over();
    b.refuses(BAD);
    await b.send(`Look at ${BAD}`);
    await b.over();
    await b.send("NOT-TAKEN And now?");
    await b.reached(3);
    b.change("UPDATE chats SET instance = NULL WHERE id = ?", b.chat.id);
    b.open(3);
    await b.over();
    assert.equal(b.orders().length, 3);
    assert.equal(notices(b, GIVEN_UP), 0);
  }));

  test(`${provider}: the chat has moved when the CLI there does not know its session: it does not begin anew there`, () => withChatThere(provider, async (b) => {
    await b.send("First");
    b.open(1);
    await b.over();
    b.noSession();
    await b.send("LATE And now?");
    await b.reached(2);
    b.change("UPDATE chats SET instance = NULL WHERE id = ?", b.chat.id);
    b.open(2);
    await b.over();
    assert.deepEqual([await b.texts(), b.orders().length], [["part 1.1", "part 1.2"], 2], "nor on the server");
    assert.match(b.query("SELECT text FROM messages WHERE chat_id = ? AND role = 'hint' ORDER BY id DESC LIMIT 1", b.chat.id)[0].text, /verbundenen Maschine/);
  }));

  const RULE = "THE-RULE-OF-THE-PERSON";
  const ways = {
    "found again": async (b) => { await b.crash(); b.open(1); },
    lost: async (b) => { await b.machine.crashNoted(); b.open(2); },
    "lost before a word of the model": async (b) => { await b.machine.crashNoted(); b.open(2); },
    "lost while the server was away": async (b) => { b.wire.cut(); await b.crash(); await b.waitForTruthy(b.running, "the chat waits"); await kill(b, 1); b.wire.mend(); b.open(2); },
    stopped: async (b) => { b.wire.cut(); await b.crash(); await b.waitForTruthy(b.running, "the chat waits"); await b.call("POST", `/api/chats/${b.chat.id}/stop`); b.wire.mend(); await b.machine.forgotten(); },
  };
  for (const [name, way] of Object.entries(ways)) {
    test(`${provider}: what its turn was told of the board is told once, also when its process is ${name}`, () => withChatThere(provider, async (b) => {
      await b.call("POST", `/api/chats/${b.chat.id}/board`, { title: "Rule", text: RULE, pinned: true });
      const silent = name.includes("before a word");
      b.silent(silent);
      await b.send("Build it");
      await b.reached(1);
      if (!silent) await b.said("part 1.1");
      await way(b);
      await b.over();
      const n = b.orders().length + 1;
      b.open(n);
      await b.send("And then?");
      await b.reached(n);
      await b.over();
      const orders = b.orders();
      assert.equal(n, name.startsWith("lost") ? 3 : 2);
      assert.deepEqual(orders.map((o) => o.text.includes(RULE)), orders.map((o, i) => i === 0), JSON.stringify(orders.map((o) => o.text)));
      assert.equal(orders.at(-1).resume, `${SESSION[provider]}one`);
    }));
  }
}

test("claude: the turn was compacted after it was told: lost with its process, it is told again", () => withChatThere("claude", async (b) => {
  await b.call("POST", `/api/chats/${b.chat.id}/board`, { title: "Rule", text: "THE-RULE", pinned: true });
  await b.send("COMPACTS Build it");
  await b.reached(1);
  await b.waitForTruthy(() => b.query("SELECT source FROM chat_hints WHERE chat_id = ?", b.chat.id).length, "the compaction is noted");
  b.wire.cut();
  await b.crash();
  await b.waitForTruthy(b.running, "the chat waits");
  await kill(b, 1);
  b.wire.mend();
  b.open(2);
  await b.over();
  const [, second] = b.orders();
  assert.ok(second.text.includes("THE-RULE") && second.text.endsWith(GO_ON), second.text);
}));
