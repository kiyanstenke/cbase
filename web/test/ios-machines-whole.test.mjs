// The iPhone and a connected machine with nothing in between played: the app's store (lib/machines-phone.mjs), the real gateway, the real server and
// the program `cbase-machine` (server/backend/test/machine-whole-bench.mjs). What each promises the other is held in its own tests; here only that they
// mean the same by it: the code typed on the phone connects, the code scanned there makes it one that confirms, its signature is taken for exactly the
// permission that was shown and for exactly the stop that holds, and a chat goes to the machine and comes back with its work.
//
// SABOTAGE (each seen red; what waits for something that never comes hangs, the gate ends the suite and names it):
//   Kit/MachineApproval.swift    `start` signs another field than `stopId` → the start is refused
//   Kit/MachineApproval.swift    the proof made over the name before its key → the phone is never taken up
//   Models/MachinesStore.swift   `confirm` signs the name of the machine in place of its id → the signature is refused
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-machines-whole.test.mjs
import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { waitForTruthy } from "../../server/backend/test/agent-harness.mjs";
import { newRepo, write } from "../../server/backend/test/machine-code-bench.mjs";
import { cleanName } from "../../server/gateway/machines.js";
import { withAll } from "../../server/backend/test/machine-whole-bench.mjs";
import { phone } from "./lib/machines-phone.mjs";

test("an iPhone connects a machine, confirms for it, starts it again, and takes a chat there and back", () => withAll(async (a) => {
  const cookie = `cbase_gw=${a.gw.users.createSession(a.gw.ada.id)}`;
  await phone({ base: a.gw.base, cookie }, async (say) => {
    const own = (r) => r.state.own[0];
    const until = (check, what) => waitForTruthy(async () => { const r = await say("read"); return Array.isArray(r.state.own) && r.state.own.length && check(own(r)) && r; }, what);
    await say("attach");
    assert.deepEqual((await say("read")).state.own.map((m) => m.phone), ["none"]);
    const id = a.machineId, folder = path.join(a.ctx.root, "shop");
    newRepo(folder, { "a.txt": "one\n" });
    const project = await a.ctx.projectWithoutInstance({ name: "Shop \"é/\" 👩‍👩‍👧", path: folder });

    // A code that a newer one has replaced: nobody refuses it, the machine passes over it, and this iPhone waits.
    let old = null, code = null;
    void a.m.ask({ do: "phone" }, (c) => { old = c.text; }).catch(() => {});
    await waitForTruthy(() => old, "the first code at the machine");
    // The code on its screen, scanned; the program there ends once it has taken the phone up.
    const shown = a.m.ask({ do: "phone" }, (c) => { code = c.text; });
    await waitForTruthy(() => code, "the code at the machine");
    assert.equal((await say("addPhone", { id, text: old, name: "Too late" })).no, undefined);
    await until((m) => m.connected, "the machine has heard of it");
    assert.equal(own(await say("read")).phone, "waiting");
    assert.equal((await say("addPhone", { id, text: code, name: "  Ada's\tphone " })).no, undefined);
    assert.equal((await shown).phone, "Ada's phone");
    assert.deepEqual(own(await until((m) => m.phone === "ready", "this iPhone is taken up")).phones, ["Ada's phone"], "in place of the one that waited");

    // Wished for here, signed here, and only then allowed: in the server, too.
    // The gateway keeps the name on one line without anything invisible: that is what is shown, signed and compared there.
    const kept = cleanName(project.name);
    assert.notEqual(kept, project.name);
    const wished = await say("grant", { id, kind: "project", ref: project.id, name: project.name, on: true });
    assert.deepEqual([wished.no, own(wished).grants], [undefined, [`project ${kept} wished`]]);
    // Signed is not allowed yet: the machine has to hear of it first.
    const signed = await say("confirm", { id });
    assert.deepEqual([signed.no, own(signed).grants], [undefined, [`project ${kept} approved`]]);
    await until((m) => m.grants[0] === `project ${kept} on`, "confirmed by the machine");

    // Exactly the stop that holds is lifted.
    assert.equal((await say("stop", { id })).no, undefined);
    const stopped = await until((m) => m.stopId, "it has heard of the stop");
    assert.equal((await say("start", { id, text: "another-stop" })).no.code, "STOP_OTHER");
    assert.equal(own(stopped).state, "stopped");
    assert.equal((await say("start", { id })).no, undefined);
    await until((m) => m.state === "ok" && m.connected, "it runs again");

    // A chat goes there as a copy and comes back with what was made there.
    const chat = await a.chat("claude");
    await a.as("PATCH", `/api/chats/${chat.id}`, { projectId: project.id });
    await waitForTruthy(async () => (await a.inServer(`?chatId=${chat.id}`))?.allowed === "yes", "the server knows that it is allowed");
    assert.equal((await say("move", { chat: chat.id, place: id, way: "afterTurn" })).is.state, "building");
    const copy = await waitForTruthy(async () => (await a.as("GET", "/api/machines/copies")).json.copies.find((c) => c.chats.some((x) => x.id === chat.id)), "the chat works in its copy");
    await say("readAgain");
    assert.equal((await say("on", { text: `machine-${copy.id}` })).is, `Laptop true ${copy.root}`);
    write(copy.root, "made.txt", "made there\n");
    const back = await say("move", { chat: chat.id, place: "server", way: "afterTurn" });
    assert.deepEqual([back.no, back.is.state, back.is.instance, back.is.came.length], [undefined, "now", "", 1]);
    assert.deepEqual((await say("bring", { id: copy.id, way: "open" })).is, [" done"]);

    assert.equal((await say("remove", { id })).no, undefined);
    assert.deepEqual((await say("read")).state.own, []);
    assert.equal(await a.m.over, 4, "the service has nobody to serve any more");
  });
}));
