// What a turn on a connected machine still has to answer (runs/active-turn.js, "What the process has in hand") across the ends of this server and of the
// machine: a finished turn is not given again, what the CLI has read is not told twice, and a database that refuses a moment holds nothing up for good.
//
// SABOTAGE (each seen red):
//   · active-turn.js `#name` that notes nothing on a machine, or adopt.js without `unanswered`: the finished turn begins once more with the notice
//   · active-turn.js `whole` that names the answered turn as well: the same, when the session is gone
//   · run.js without `arrived`, or active-turn.js that does not call it: a service that ended hard no longer knows its input, and what was read comes again
//   · run.js picksUp without the `id`, or store/runs.js that drops it: after a restart what was read is given a second time
//   · run.js picksUp that keeps what could not be written: it is told twice · adopt.js holdForMachine without `tryAgain`: the turn stands for ever
//   · adopt.js without queueWhatNeverArrived: the process waits for a message it has never been given, and is ended
//   · resume.js closeTurn without earmarkUnread: nobody hears of the notice again
//   · engine-run.js takesOver that notes nothing: the model is told to go on with a message it has never been asked
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { waitForTruthy } from "./agent-harness.mjs";
import { withChatThere } from "./machine-bench.mjs";
import { withEngineThere } from "./machine-openrouter-bench.mjs";

const DIES = { execArgv: ["--import", path.join(path.dirname(fileURLToPath(import.meta.url)), "dies-at-handover.mjs")] };
const dead = (b) => waitForTruthy(() => fetch(`${b.base}/api/runs/active`, { headers: { Connection: "close" } }).then(() => false, () => true), "the server is dead");
const deliver = (b, text) => b.ask("deliver", { chatId: b.chat.id, text, cause: "agent" });
const told = (o) => o.text.split("</cbase-history>").at(-1);
const given = (b) => JSON.parse(b.row()?.machine_given || "{}");
const openFrom = (b, n) => { for (let i = n; i <= 9; i++) b.open(i); };
/** From now on no row of `table` with this text in `column` is taken. → ends that */
function refuse(b, table, column, word) {
  for (const w of ["INSERT", "UPDATE"]) b.change(`CREATE TRIGGER no_${w} BEFORE ${w} ON ${table} WHEN NEW.${column} LIKE '%${word}%' BEGIN SELECT RAISE(ABORT, 'the disk is full'); END`);
  return () => { for (const w of ["INSERT", "UPDATE"]) b.change(`DROP TRIGGER no_${w}`); };
}

// The machine still knows how the process ended, or nothing of it.
const LOST = { crashNoted: "loses the process", wiped: "forgets the process" };
for (const [loss, words] of Object.entries(LOST)) for (const session of ["gone as well", "still there"]) {
  test(`a notice has a turn of its own, the server ends, and the machine ${words}, its session ${session}: the finished turn is not given again`, () => withChatThere("claude", async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await deliver(b, "THE-NOTICE");
    b.open(1);
    await b.reached(2);
    await b.said("part 2.1");
    assert.match(b.row().prompt, /Build it[^]*THE-NOTICE/, "a process that is still there is read again from the beginning of both");
    if (session === "gone as well") b.noSession();
    b.wire.cut();
    await b.crash();
    await b.machine[loss]();
    b.wire.mend();
    openFrom(b, 3);
    await waitForTruthy(() => b.orders().some((o) => o.n > 2 && (session === "still there" || !o.resume)), "it goes on");
    await b.over();
    const later = b.orders().slice(2).map(told);
    assert.equal(later.length, session === "still there" ? 1 : 2, JSON.stringify(later)); // the second when a CLI had to say that it does not know the session
    assert.doesNotMatch(later.join(), /Build it/);
    if (session === "still there") assert.match(later[0], /Check the current state first/); else assert.match(later.at(-1), /THE-NOTICE/);
    assert.equal((await b.texts()).filter((t) => t === "part 1.2").length, 1, "the answer of the finished turn stays");
  }));
}

for (const [loss, words] of Object.entries(LOST)) for (const session of ["gone as well", "still there"]) test(`a notice that no turn has taken up yet, and the machine ${words}, its session ${session}: it is given once more, alone`, () => withChatThere("claude", async (b) => {
  b.change("UPDATE chats SET context_summary = 'What was before' WHERE id = ?", b.chat.id); // the session of this turn is not that of the chat yet
  await b.send("Build it");
  await b.reached(1);
  await deliver(b, "THE-NOTICE NOT-TAKEN");
  b.open(1);
  await b.reached(2);
  await waitForTruthy(() => given(b).left, "what is left is noted");
  if (session === "gone as well") b.noSession();
  b.wire.cut();
  await b.crash();
  await b.machine[loss]();
  b.wire.mend();
  openFrom(b, 3);
  await waitForTruthy(() => b.orders().some((o) => o.n > 2 && (session === "still there" || !o.resume)), "it goes on");
  await b.over();
  const later = b.orders().slice(2).map(told);
  assert.equal(later.length, session === "still there" ? 1 : 2, JSON.stringify(later));
  assert.equal(b.orders()[2].resume, "session-one", "the session has the answered turn");
  for (const t of later) assert.match(t, /THE-NOTICE/);
  assert.doesNotMatch(later.join(), /Build it/);
}));

test("a notice was read within the turn, and a new server takes the process over: it belongs to that turn and is not told again", () => withChatThere("claude", async (b) => {
  await b.send("Build it READS-ON");
  await b.reached(1);
  await deliver(b, "THE-NOTICE");
  b.open(1);
  await b.reached("1.read");
  await b.crash();
  b.open("1.read");
  openFrom(b, 2);
  await b.said("part 1.2");
  await b.over();
  assert.equal(b.orders().length, 1);
  assert.deepEqual(b.query("SELECT * FROM run_inputs"), []);
}));

test("a turn that waits for its machine is stopped with a notice in it: the next turn hears of that", () => withChatThere("claude", async (b) => {
  await b.send("Build it");
  await b.reached(1);
  await deliver(b, "THE-NOTICE");
  b.wire.cut();
  await b.crash();
  await b.call("POST", `/api/chats/${b.chat.id}/stop`);
  await b.over();
  const hints = b.query("SELECT text FROM chat_hints WHERE chat_id = ? AND source = 'turn-unread'", b.chat.id);
  assert.equal(hints.length, 1);
  assert.match(hints[0].text, /THE-NOTICE/);
}));

test("what never reached the machine cannot be put back into the queue: it is tried again, and the turn goes on", () => withChatThere("claude", async (b) => {
  await b.crash(DIES);
  await b.send("Build it");
  await b.reached(1);
  deliver(b, "THE-NOTICE DIES-BEFORE").catch(() => {});
  await dead(b);
  const relent = refuse(b, "run_inputs", "json", "THE-NOTICE");
  await b.crash({ env: { CBASE_AGAIN_MS: "50" } });
  await waitForTruthy(async () => (await b.call("GET", "/api/machines")).machines.some((m) => m.connected), "the machine is back");
  for (let i = 0; i < 50; i++) await b.call("GET", "/api/runs/active");
  assert.equal(given(b).picked.length, 1, "the turn stands as it was");
  relent();
  openFrom(b, 1);
  await waitForTruthy(() => b.orders().length === 2, "the notice comes");
  await b.over();
  assert.deepEqual(b.orders().map((o) => [o.text.includes("Build it"), o.text.includes("THE-NOTICE")]), [[true, false], [false, true]]);
  assert.equal(b.orders()[1].pid, b.orders()[0].pid, "at once, in the process that is still there");
}));

test("a notice that could not be written down did not go into the turn: the way on names it once", () => withChatThere("claude", async (b) => {
  await b.crash({ env: { CBASE_AGAIN_MS: "50" } });
  await b.send("Build it");
  await b.reached(1);
  const relent = refuse(b, "active_runs", "machine_given", "THE-NOTICE");
  await deliver(b, "THE-NOTICE").catch(() => {});
  relent();
  await deliver(b, "ANOTHER-ONE");
  await waitForTruthy(() => given(b).picked?.some((p) => p.prompt.includes("ANOTHER-ONE")), "the second is in");
  await b.machine.crashNoted();
  openFrom(b, 2);
  await waitForTruthy(() => b.orders().length >= 2, "it goes on");
  await b.over();
  const all = b.orders().slice(1).map((o) => o.text).join("\n");
  assert.deepEqual([all.split("THE-NOTICE").length - 1, all.split("ANOTHER-ONE").length - 1], [1, 1]);
}));

test("openrouter: the server dies when the next message has left the queue and before anything of it was asked: it is asked as it is", () => {
  const first = Promise.withResolvers();
  return withEngineThere([() => first.promise], async (b) => {
    await b.crash({ ...DIES, env: { CBASE_TEST_DIES_UNWRITTEN: '"input".*NEXT-ONE' } });
    await b.send("Build it");
    await waitForTruthy(() => b.seen.length === 1, "the model works");
    await b.send("NEXT-ONE");
    first.resolve({ text: "built" });
    await dead(b);
    assert.deepEqual([b.seen.length, b.row().prompt], [1, "NEXT-ONE"]);
    await b.crash();
    await b.over();
    assert.equal(b.seen.length, 2);
    const last = JSON.stringify(b.seen[1].messages.at(-1));
    assert.match(last, /NEXT-ONE/);
    assert.doesNotMatch(last, /Check the current state first/);
  });
});
