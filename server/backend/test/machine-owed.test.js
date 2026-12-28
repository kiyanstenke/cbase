// What a model still owes goes with its chat: to a connected machine and back, and across the ends of the server in between. A move waits for the end of the
// turn, what was given meanwhile follows at the new place, once and in its order; what stood at the usage limit beside a turn there is not forgotten.
//
// SABOTAGE (each seen red):
//   · runs/queue.js nextFromTheQueue or deliverUserPrompt without the look at the row: after the crash the second message overwrites the first turn
//   · runs/do-run.js waitPhaseYield without `!session.live`: the message goes into a process that does not know its session, and ends with it
//   · machines/adopt.js unanswered without `limited`, or active-turn.js that does not give it to `leaves`: the limited turn is lost with its machine
//   · active-turn.js handOver without setActiveRunLimited: the same when the later turn has not been answered
import assert from "node:assert/strict";
import test from "node:test";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE, withChatThere } from "./machine-bench.mjs";

const WORDS = /\b(?:FIRST|SECOND|THIRD|FOURTH)-ONE\b/g;
const told = (list) => list.map((o) => [...new Set(o.text.split("</cbase-history>").at(-1).match(WORDS) || [])].join("+"));
const move = async (b, wish) => (await b.call("POST", `/api/chats/${b.chat.id}/place`, wish)).state;
const users = async (b) => (await b.messages()).filter((m) => m.role === "user").map((m) => m.text.match(WORDS)?.join("+")).filter(Boolean);
const quiet = (b) => waitForTruthy(() => !b.query("SELECT 1 FROM active_runs").length && !b.query("SELECT 1 FROM run_inputs").length, "nothing is owed");
const openAll = (cli) => { for (let i = 1; i <= 9; i++) cli.open(i); };

for (const provider of ["claude", "codex"]) for (const crash of [false, true]) {
  test(`${provider}: to the server and back with messages in hand${crash ? ", and a crash at each place" : ""}: each is answered once`, () => withChatThere(provider, async (b) => {
    await b.send("FIRST-ONE");
    await b.reached(1);
    assert.equal(await move(b, { place: "server" }), "afterTurn");
    await b.send("SECOND-ONE");
    if (crash) await b.crash();
    openAll(b);
    await b.server.reached(1);
    await b.send("THIRD-ONE");
    if (crash) await b.crash();
    openAll(b.server);
    await waitForTruthy(async () => (await users(b)).length >= 3, "the queue goes on");
    await quiet(b);
    await b.over();
    assert.equal(await move(b, { place: MACHINE, folder: b.machine.remoteOf(b.folder) }), "now");
    await b.send("FOURTH-ONE");
    await waitForTruthy(() => told(b.orders()).some((t) => t.includes("FOURTH-ONE")), "it works there again");
    await quiet(b);
    await b.over();
    const [there, here] = [told(b.orders()), told(b.server.orders())];
    assert.deepEqual(there.filter(Boolean), ["FIRST-ONE", "FOURTH-ONE"], JSON.stringify([there, here]));
    assert.equal(here.filter(Boolean).join("+"), "SECOND-ONE+THIRD-ONE", JSON.stringify([there, here]));
    assert.deepEqual(await users(b), ["FIRST-ONE", "SECOND-ONE", "THIRD-ONE", "FOURTH-ONE"]);
  }, { both: true }));
}

for (const next of ["takes another", "takes another and answers it", "begins what came too late for it"]) {
  const answered = next.endsWith("answers it"), itself = next.startsWith("begins");
  test(`a turn stands at the usage limit, its process ${next}, and the machine forgets both: the first is still owed`, () => withChatThere("claude", async (b) => {
    await b.send("FIRST-ONE SERVES WITHOUT-QUOTA");
    await b.reached(1);
    if (itself) await b.ask("deliver", { chatId: b.chat.id, text: "SECOND-ONE", cause: "agent" });
    b.open(1);
    if (!itself) {
      await waitForTruthy(async () => (await b.call("GET", "/api/runs/active")).open.waitPhase === 1, "the process waits for its command");
      await b.send("SECOND-ONE");
    }
    await b.reached(2);
    // Its process may be further than what the server has read of it: before the limit is noted, the turn is one that was interrupted, and goes on in its session.
    if (itself) await waitForTruthy(() => JSON.parse(b.query("SELECT machine_given FROM active_runs")[0]?.machine_given || "{}").left?.limited, "the server knows of the limit");
    if (answered) {
      b.open(2);
      await b.said("part 2.2");
    }
    b.wire.cut();
    await b.crash();
    await b.machine.wiped();
    b.wire.mend();
    openAll(b);
    const waits = () => b.query("SELECT prompt FROM pending_resumes WHERE chat_id = ?", b.chat.id)[0]?.prompt || "";
    await waitForTruthy(() => waits(), "it waits for the limit");
    await b.over();
    assert.match(waits(), /FIRST-ONE/);
    assert.equal(b.orders().slice(2).some((o) => told([o])[0].includes("FIRST-ONE")), false, "it is not given before that");
    assert.equal((await b.texts()).filter((t) => t === "part 2.2").length, answered ? 1 : 0);
  }));
}
