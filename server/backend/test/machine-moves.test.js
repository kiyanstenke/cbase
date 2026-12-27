// A person moves a chat to the server while its turn works on a connected machine. The turn ends where it began, whatever happens meanwhile — a
// restart of the server, a machine that is away or is removed —, and the chat goes on at its new place; nobody waits for a machine for ever.
//
// SABOTAGE (each seen red; what waits for a turn that never comes hangs, the gate ends the suite and names it):
//   machines/adopt.js   `decide` compares with the place the chat has now, or `adopt` without `place` → "after this turn …"
//                       `goOnHere` without its look at the place of the chat → "an order that never arrived whole …"
//                       `released` for every turn of the chats named → "a folder that goes …"
//   store/machines.js   `dropCopies` without the turns in `active_runs` → "… removed …", with and without a restart
//   machines/place.js   `letGo` not called → "stopped at once …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { MACHINE, withChatThere } from "./machine-bench.mjs";

const gone = (pid) => assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, "its process does not work on");
const known = (b, state) => b.call("PUT", "/api/machines/known", { machines: [{ id: MACHINE, name: "MacBook", state, maxChats: 3, grants: [{ grant: "g", kind: "workspace", ref: b.ws.id, name: "w", confirmed: true, approved: false }] }] });
const move = async (b, wish = { place: "server" }) => (await b.call("POST", `/api/chats/${b.chat.id}/place`, wish)).state;
const away = (b) => b.waitForTruthy(async () => (await b.call("GET", "/api/runs/active")).machineTurns.length === 1, "the server knows that the machine is away");
/** The history from the wake call on: what the chat did at its new place. */
const goesOnHere = async (b, place = /now works on the server, in main/) => {
  const all = await b.waitForTruthy(async () => { const m = await b.messages(); const i = m.findIndex((x) => x.role === "user" && x.text.includes("place</task-id>")); return i >= 0 && m.slice(i).some((x) => x.role === "assistant") ? m.slice(i) : null; }, "it goes on at its new place");
  assert.match(all[0].text, place);
  await b.over();
  assert.equal(b.orders().length, 1, "nothing more happened on the machine");
};
const begun = async (b) => { await known(b, "ok"); await b.send("Build it"); await b.reached(1); await b.said("part 1.1"); };
const partsThere = async (b) => (await b.texts()).filter((t) => t.startsWith("part "));

for (const provider of ["claude", "codex"]) {
  test(`${provider}: after this turn means after this turn, also when the server starts anew in between`, () => withChatThere(provider, async (b) => {
    await begun(b);
    assert.equal(await move(b), "afterTurn");
    await b.crash();
    b.open(1);
    await goesOnHere(b);
    assert.deepEqual(await partsThere(b), ["part 1.1", "part 1.2"], "it was not cut off, and nothing came twice");
    await b.machine.forgotten();
  }));

  test(`${provider}: an order that never arrived whole is not given again at a place the chat has left`, () => withChatThere(provider, async (b) => {
    await begun(b);
    b.wire.cut();
    await away(b);
    assert.equal(await move(b), "afterTurn");
    await b.crash();
    await b.waitForTruthy(b.running, "the chat waits for its machine");
    b.change("UPDATE active_runs SET machine_in = machine_in + 1 WHERE chat_id = ?", b.chat.id);
    b.wire.mend();
    await goesOnHere(b);
    assert.ok((await b.messages()).some((m) => m.role === "hint" && /verbundenen Maschine/.test(m.text)), "it says what became of the turn");
    await b.machine.forgotten();
    gone(b.orders()[0].pid);
  }));

  test(`${provider}: stopped at once, a chat does not wait for the machine it leaves`, () => withChatThere(provider, async (b) => {
    await begun(b);
    b.wire.cut();
    await away(b);
    assert.equal(await move(b, { place: "server", when: "now" }), "now");
    await goesOnHere(b);
    assert.deepEqual(await partsThere(b), ["part 1.1"]);
    b.wire.mend();
    await b.machine.forgotten();
    gone(b.orders()[0].pid);
  }));

  for (const restart of [false, true]) {
    test(`${provider}: the machine a chat has left is removed while its last turn is still there${restart ? ", after a restart" : ""}`, () => withChatThere(provider, async (b) => {
      await begun(b);
      b.wire.cut();
      await away(b);
      assert.equal(await move(b), "afterTurn");
      if (restart) { await b.crash(); await away(b); }
      await known(b, "removed");
      await goesOnHere(b);
      assert.deepEqual(await partsThere(b), ["part 1.1"]);
    }));
  }
}

test("a folder that goes ends no turn that works in another one", () => withChatThere("claude", async (b) => {
  const store = await import("../electron/server/store.js");
  await begun(b);
  const second = path.join(b.machine.home, "second");
  fs.mkdirSync(second);
  assert.equal(await move(b, { place: MACHINE, folder: second }), "afterTurn");
  // The folder it moves to is one of a project that is deleted: only that row goes.
  store.addProject(b.ws.id, { id: "5a0b", name: "Shop", path: second, createdAt: 1 });
  store.changeMachineCopy(store.getChat(b.chat.id).instance.slice("machine-".length), { projectId: "5a0b" });
  store.deleteProject(b.ws.id, "5a0b");
  const messages = await b.messages(); // behind everything the deletion set off
  assert.ok(messages.every((m) => !/verbundenen Maschine/.test(m.text)), "nobody ended it");
  b.open(1);
  await goesOnHere(b, /now works on the human's machine .*second/);
  assert.deepEqual(await partsThere(b), ["part 1.1", "part 1.2"]);
}, { inProcess: true }));
