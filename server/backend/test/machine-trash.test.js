// The copies of a deleted workspace in the trash of their machine (machines/trash.js, the tick of the deletion), on the real server with a real service.
//   (1) asked for, the copy goes to the trash with the work in it, the folder of the person stays, what was kept of the repositories goes; answer and event
//       name only what stays. Not asked for, nothing goes: machine-workspace.test.js
//   (2) a machine that is away does it at its next contact, and the answer says so; nobody is told of it once more
//   (3) what cannot get there is named: in the answer, or in the bell when the machine was away. Databases that stay in Docker likewise
//   (4) a note from a deletion that never came to its end takes nothing from a workspace that stands; a removed machine takes its notes along
//
// SABOTAGE (each seen red): workspaces/erase.js `trashNoted` for every kind of folder → (1); the copies left in `onMachines` → (1); `trashed.has(id)` without
// its state → (2), (3); server.js without `onArrival(trashOn)` → (2) hangs; machines/trash.js "later" that drops the note → (2) hangs; the notice left out →
// (3) hangs; the look at the row left out → (4); `mirrors` never sent → (1). store/machines.js forgetMachine without `machine_trash` → (4)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { T } from "../electron/server/i18n.js";
import { machineOnline } from "../electron/server/machines/channel.js";
import { getMonitorEvents } from "../electron/server/services.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { commit, read, withProject } from "./machine-code-bench.mjs";
import { openStream } from "./server-harness.mjs";

const erase = (b, more = { machineCopies: true }) => b.ask("DELETE", `/api/workspaces/${b.ws.id}`, { name: b.ws.name, ...more });
const away = async (b) => { b.wire.cut(); await waitForTruthy(() => !machineOnline(MACHINE), "the machine is away"); };
const back = async (b) => { b.wire.mend(); await waitForTruthy(() => machineOnline(MACHINE), "it is there again"); };
const trash = (b) => path.join(b.machine.home, "trash");
const settled = () => waitForTruthy(() => store.listMachineTrash(MACHINE).length === 0, "the machine has answered");
const notices = () => getMonitorEvents().filter((e) => e.title.startsWith(T`Deleted workspace: ${""}`));

test("(1) the copy goes to the trash there, and the folder of the person stays", () => withProject(async (b) => {
  const { copy, dir } = await b.copied();
  commit(dir, "a.txt", "only there\n");
  const mirrors = path.join(b.machine.local(path.dirname(path.dirname(copy.root))), ".mirror");
  assert.equal(fs.readdirSync(mirrors).length, 1);
  const stream = await openStream(`${b.base}/api/events`);
  try {
    assert.equal((await erase(b, { machineCopies: "yes" })).status, 400);
    const r = await erase(b);
    const stays = [{ machine: "MacBook", root: b.copy.root, projectName: null, unfetched: null, data: [] }];
    assert.deepEqual([r.status, r.body.onMachines], [200, stays], JSON.stringify(r.body));
    assert.deepEqual((await waitForTruthy(() => stream.events.find((e) => e.type === "workspace_deleted"), "the event")).onMachines, stays);
  } finally { stream.close(); }
  assert.deepEqual([fs.existsSync(dir), read(path.join(trash(b), path.basename(dir)), "a.txt"), fs.existsSync(b.folder), fs.readdirSync(mirrors)], [false, "only there\n", true, []]);
  assert.equal(store.listMachineTrash(MACHINE).length, 0);
}));

test("(2) a machine that is away does it at its next contact", () => withProject(async (b) => {
  const { copy, dir } = await b.copied();
  await away(b);
  const r = await erase(b);
  assert.deepEqual(r.body.onMachines.map((f) => [f.root, f.trash]), [[b.copy.root, undefined], [copy.root, "later"]]);
  assert.ok(fs.existsSync(dir));
  const before = notices().length;
  await back(b);
  await settled();
  assert.deepEqual([fs.existsSync(dir), fs.existsSync(path.join(trash(b), path.basename(dir))), fs.existsSync(b.folder), notices().length], [false, true, true, before]);
}));

test("(3) what cannot get into the trash is named, in the answer or in the bell", { skip: process.getuid?.() === 0 && "root moves everything" }, async () => {
  for (const connected of [true, false]) {
    await withProject(async (b) => {
      const { copy, dir } = await b.copied();
      store.saveMachineService(copy.id, "data:db", { state: "there", data: "copied" });
      fs.chmodSync(path.dirname(dir), 0o500);
      try {
        if (!connected) await away(b);
        const { onMachines } = (await erase(b)).body;
        assert.deepEqual([onMachines[1].root, onMachines[1].trash, onMachines[1].data], [copy.root, connected ? "left" : "later", ["db"]]);
        const before = notices().length;
        if (!connected) await back(b);
        await settled();
        if (!connected) assert.equal((await waitForTruthy(() => notices()[before], "the notice")).body, T`Could not be moved to the trash on ${"MacBook"}: ${copy.root}`);
        else assert.equal(notices().length, before, "the answer has said it");
        assert.ok(fs.existsSync(dir));
      } finally { fs.chmodSync(path.dirname(dir), 0o700); }
    });
  }
});

test("(4) a note without a deletion takes nothing, and goes with its machine", () => withProject(async (b) => {
  const { copy, dir } = await b.copied();
  const note = (id) => store.saveMachineTrash(id, { machineId: MACHINE, workspaceName: "w", root: copy.root, data: [], projectId: String(copy.projectId), mirrors: [] });
  note(copy.id);
  await away(b);
  await back(b);
  await settled();
  assert.deepEqual([fs.existsSync(dir), store.getMachineCopy(copy.id).state], [true, "ready"]);
  await away(b);
  note("gone000000");
  assert.equal((await b.ask("DELETE", `/api/machines/${MACHINE}`)).status, 200);
  assert.equal(store.listMachineTrash(MACHINE).length, 0);
}));
