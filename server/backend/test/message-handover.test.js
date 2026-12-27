// A message on its way into a turn, and the server dies at exactly that moment (dies-at-handover.mjs): it is not lost, its row stands in the history
// once, and what was finished before is not done again (runs/active-turn.js handOver).
//
// SABOTAGE (each seen red):
//   · claude.js or codex.js without `first`, so the message is written down behind the hand-over: the finished turn is done again
//   · active-turn.js handOver whose `write` is not in the commit, or missing: the message is given from the queue as well
//   · run.js takesOver without the `bytes`: a message that never left counts as arrived · without `next`: the process of the turn before is looked for
//   · adopt.js without giveAgain, or one that does not look at what arrived: the notice is lost, or comes twice
//   · go-on.js alsoGiven that says nothing
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { waitForTruthy } from "./agent-harness.mjs";
import { withChatThere } from "./machine-bench.mjs";
import { modelOf } from "./machine-openrouter-bench.mjs";

const DIES = { execArgv: ["--import", path.join(path.dirname(fileURLToPath(import.meta.url)), "dies-at-handover.mjs")] };
const dead = (b) => waitForTruthy(() => fetch(`${b.base}/api/runs/active`, { headers: { Connection: "close" } }).then(() => false, () => true), "the server is dead");
const rows = (b, role, word) => b.query("SELECT text FROM messages WHERE chat_id = ? AND role = ?", b.chat.id, role).filter((m) => m.text.includes(word)).length;
const count = (list, word) => list.filter((o) => o.text.includes(word)).length;
const toServer = async (b) => { await b.call("POST", `/api/chats/${b.chat.id}/place`, { place: "server" }); await b.over(); };
/** Everything the CLI is given from now on goes through its gates. */
const openAll = (words, n = 9) => { for (let i = 1; i <= n; i++) words.open(i); };

for (const provider of ["claude", "codex"]) {
  for (const when of ["BEFORE", "BEHIND"]) {
    for (const place of ["server", "machine"]) {
      test(`${provider} on the ${place}: the next message is handed over, and the server dies ${when === "BEFORE" ? "before its first byte" : "right behind it"}`, () => withChatThere(provider, async (b) => {
        const there = place === "machine" ? b : b.server;
        if (place === "server") await toServer(b);
        await b.crash(DIES);
        await b.send("Build it");
        await there.reached(1);
        await b.send(`NEXT-ONE DIES-${when}`);
        there.open(1);
        await dead(b);
        openAll(there);
        await b.crash();
        await waitForTruthy(() => count(there.orders(), "NEXT-ONE") > 0, "the model has it");
        await b.over();
        assert.deepEqual([rows(b, "user", "Build it"), rows(b, "user", "NEXT-ONE")], [1, 1], "each stands in the history once");
        assert.equal(count(there.orders(), "Build it"), 1, "what was finished is not done again");
        const given = count(there.orders(), "NEXT-ONE");
        if (place === "machine" || when === "BEFORE") assert.equal(given, 1);
        else assert.ok(given <= 2, "on this server it may have reached the process that ended with the server"); // see runs/active-turn.js
        assert.deepEqual(b.query("SELECT * FROM run_inputs"), []);
      }, { both: true }));
    }
  }
}

test("codex on the machine: the server dies before the process of the next message is asked for", () => withChatThere("codex", async (b) => {
  await b.crash({ ...DIES, env: { CBASE_TEST_DIES_AT: '"t":"start".*"resume"' } });
  await b.send("Build it");
  await b.reached(1);
  await b.send("NEXT-ONE");
  b.open(1);
  await dead(b);
  openAll(b);
  await b.crash();
  await waitForTruthy(() => count(b.orders(), "NEXT-ONE") > 0, "the model has it");
  await b.over();
  assert.deepEqual([rows(b, "user", "NEXT-ONE"), count(b.orders(), "NEXT-ONE"), count(b.orders(), "Build it")], [1, 1, 1]);
}));

for (const when of ["BEFORE", "BEHIND"]) {
  test(`openrouter: the next message is handed over, and the server dies ${when === "BEFORE" ? "before the request" : "right behind it"}`, () => {
    const first = Promise.withResolvers();
    const { seen, engine } = modelOf([() => first.promise]);
    const said = (r) => JSON.stringify(r.messages.at(-1));
    return withChatThere("openrouter", async (b) => {
      await toServer(b);
      await b.crash(DIES);
      await b.send("Build it");
      await waitForTruthy(() => seen.length === 1, "the model works");
      await b.send(`NEXT-ONE DIES-${when}`);
      first.resolve({ text: "built" });
      await dead(b);
      await b.crash();
      await waitForTruthy(async () => (await b.texts()).includes("done"), "it is answered");
      await b.over();
      assert.deepEqual([rows(b, "user", "Build it"), rows(b, "user", "NEXT-ONE"), rows(b, "assistant", "built")], [1, 1, 1]);
      assert.equal(seen.filter((r) => said(r).includes("Build it")).length, 1);
      assert.equal(JSON.stringify(seen.at(-1).messages).split("NEXT-ONE").length, 2, "the model reads it once");
    }, { both: true, engine });
  });
}

for (const when of ["BEFORE", "BEHIND"]) {
  test(`claude on a machine: a notice goes into the middle of a turn, and the server dies ${when === "BEFORE" ? "before its first byte" : "right behind it"}: the turn goes on, and the notice comes once`, () => withChatThere("claude", async (b) => {
    await b.crash(DIES);
    await b.send("Build it");
    await b.reached(1);
    b.ask("deliver", { chatId: b.chat.id, text: `THE-NOTICE DIES-${when}`, cause: "agent" }).catch(() => {});
    await dead(b);
    await b.crash();
    openAll(b);
    await waitForTruthy(() => count(b.orders(), "THE-NOTICE") > 0, "the model has it");
    await b.over();
    assert.deepEqual(b.orders().map((o) => [o.text.includes("Build it"), o.text.includes("THE-NOTICE")]), [[true, false], [false, true]], "one turn each, nothing twice");
    assert.equal(rows(b, "user", "THE-NOTICE"), 1);
  }));
}

test("the machine is gone for good with a notice in the middle of its turn: the way on names it, for nobody knows whether it was read", () => withChatThere("claude", async (b) => {
  await b.send("Build it");
  await b.reached(1);
  await b.ask("deliver", { chatId: b.chat.id, text: "THE-NOTICE", cause: "agent" });
  await b.machine.crashNoted();
  for (let i = 2; i <= 9; i++) b.open(i); // the first one stands at its gate until it is ended
  await waitForTruthy(() => b.orders().length === 2, "it goes on");
  assert.match(b.orders()[1].text, /Check the current state first[\s\S]*may have read it already[\s\S]*THE-NOTICE/);
  await b.over();
}));
