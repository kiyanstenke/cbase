// Where a chat works when it works on a connected machine: the rows (store/machines.js), the instance object (machines/instance.js) and
// the resolution (runs/instance.js). Without a machine that is connected and without a run: only WHERE is asked.
//
// SABOTAGE (each seen red): the project asked before the machine in `instanceForChat` → "a chat without a project"; a missing row answers
// "main" instead of locked → "never the main"; `turnInstanceDifferent` with the project question first → "a turn without a project"; the
// graph pin not asked → "a child of a graph run"; `setMachineSource` taken out of server.js → "the server asks the rows"; `dropCopies`
// without the chats → "deleting a project frees"; `releaseMachineCopies` out of chats/erase.js → "deleting a chat".
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { machineInstance, machineSource } from "../electron/server/machines/instance.js";
import {
  CopyLocked, instanceForChat, instanceFromIdentifier, instanceIdentifierOf, instanceNameForChat, instanceOfChat, pinTurn, placeOf, projectFromIdentifier, releaseTurn,
  setCopySource, setInstanceSource, setMachineSource, turnInstanceDifferent,
} from "../electron/server/runs/instance.js";
import * as store from "../electron/server/store.js";
import { makeChat, makeWorkspace, ok, withServer } from "./server-harness.mjs";

const DARWIN = { os: "darwin", arch: "arm64", name: "MacBook" };

function withStore(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-place-"));
  try {
    store.initStore(dir);
    setMachineSource(machineSource);
    store.createWorkspace({ id: "ws", name: "Workspace", path: "/w", createdAt: 1 });
    store.addProject("ws", { id: "shop", name: "Shop", path: "/w/shop", createdAt: 1 });
    store.addProject("ws", { id: "other", name: "Other", path: "/w/other", createdAt: 1 });
    store.saveMachine("mac00001", { name: "MacBook", platform: DARWIN });
    run();
  } finally {
    setMachineSource(null); setInstanceSource(null); setCopySource(null);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const copy = (more = {}) => store.createMachineCopy({ machineId: "mac00001", workspaceId: "ws", projectId: "shop", kind: "copy", root: "/Users/someone/cbase/shop/a", state: "ready", ...more });
const chat = (id, projectId, instance) => { store.createChat({ id, workspaceId: "ws", projectId, instance, createdAt: "2026-01-01", updatedAt: "2026-01-01" }); return store.getChat(id); };
const on = (c) => `machine-${c.id}`;

test("two chats of one project on one machine have two identifiers", () => withStore(() => {
  const [a, b] = [copy(), copy({ root: "/Users/someone/cbase/shop/b" })];
  assert.match(a.id, /^[a-z0-9]{10}$/);
  const [ia, ib] = [chat("c1", "shop", on(a)), chat("c2", "shop", on(b))].map((c) => instanceOfChat(c));
  assert.deepEqual(ia, {
    kind: "machine", machineId: "mac00001", copyId: a.id, workspaceId: "ws", projectId: "shop", instance: on(a), identifier: `shop/${on(a)}`, root: "/Users/someone/cbase/shop/a", paths: "posix", caseSensitive: null,
  });
  assert.notEqual(ia.identifier, ib.identifier);
  assert.equal(placeOf(ia), "machine");
  assert.equal(instanceIdentifierOf(ia), ia.identifier);
  assert.deepEqual(instanceFromIdentifier(ia.identifier), ia, "a subagent and a monitor find the same folder again");
  assert.equal(projectFromIdentifier(ia.identifier), "shop");
  assert.equal(instanceNameForChat("c1", "shop"), on(a));
}));

test("a chat without a project works on the machine too, and its identifier names no project", () => withStore(() => {
  const folder = copy({ projectId: null, kind: "folder", root: "C:\\Work", caseSensitive: false });
  store.saveMachine("mac00001", { paths: "win32" });
  const r = instanceForChat(chat("c1", null, on(folder)), { projectId: null });
  assert.equal(r.locked, false);
  assert.equal(r.identifier, `~/${on(folder)}`);
  assert.deepEqual([r.projectId, r.kind, r.instance.root, r.instance.paths, r.instance.caseSensitive], [null, "machine", "C:\\Work", "win32", false]);
  assert.equal(projectFromIdentifier(r.identifier), null);
  assert.deepEqual(instanceFromIdentifier(r.identifier), r.instance);
}));

test("what cannot be resolved is locked, never the main and never “no instance”", () => withStore(() => {
  setInstanceSource((projectId, instance) => ({ projectId, instance, identifier: `${projectId}/${instance}` })); // the project would have a main
  const c = copy();
  const bound = chat("c1", "shop", on(c));
  const locked = (why, id = "c1") => {
    const r = instanceForChat(store.getChat(id));
    assert.deepEqual([r.locked, r.instance, r.name], [true, null, store.getChat(id).instance], why);
    assert.match(r.notice, /machine|Maschine/);
    assert.throws(() => instanceOfChat(store.getChat(id)), (e) => e instanceof CopyLocked && e.status === 409 && e.identifier === r.identifier, why);
  };
  for (const state of ["building", "error", "removed"]) { store.changeMachineCopy(c.id, { state }); locked(state); }
  store.changeMachineCopy(c.id, { state: "ready" });
  assert.equal(instanceOfChat(bound).copyId, c.id);
  chat("c2", null, "machine-0000000000");
  locked("no such row, no project", "c2");
  setMachineSource({ ...machineSource, copy: () => { throw new Error("database unreadable"); } });
  assert.throws(() => instanceForChat(bound), /unreadable/, "not readable is not “no machine”");
}));

test("a chat that works elsewhere is not touched by the machines", () => withStore(() => {
  setInstanceSource((projectId, instance) => ({ projectId, instance, identifier: `${projectId}/${instance}` }));
  setCopySource(() => ({ projectId: "shop", instance: "copy-k1" }));
  assert.equal(placeOf(instanceOfChat(chat("c1", "shop", "copy-k1"))), "copy");
  setCopySource(() => null);
  assert.equal(placeOf(instanceOfChat(chat("c2", "shop", null))), "main");
  assert.equal(instanceOfChat(chat("c3", null, null)), null);
}));

test("a turn without a project knows that its chat moved to the machine, and away from it", () => withStore(() => {
  const [a, b] = [copy({ projectId: null }), copy({ projectId: null })];
  chat("c1", null, null);
  pinTurn("c1", {});
  assert.equal(turnInstanceDifferent("c1"), false);
  store.updateChat("c1", { instance: on(a) });
  assert.equal(turnInstanceDifferent("c1"), true, "from the server to the machine");
  pinTurn("c1", { instance: machineInstance(a.id) });
  assert.equal(turnInstanceDifferent("c1"), false);
  store.updateChat("c1", { instance: on(b) });
  assert.equal(turnInstanceDifferent("c1"), true, "into another folder of the same machine");
  store.updateChat("c1", { instance: null });
  assert.equal(turnInstanceDifferent("c1"), true, "back to the server");
  releaseTurn("c1");
}));

test("a child of a graph run stays where its run began", () => withStore(() => {
  const [began, now] = [copy(), copy()];
  const child = chat("c1", "shop", on(now));
  setCopySource(() => null, { kind: () => ({ identifier: `shop/${on(began)}` }) });
  assert.equal(instanceOfChat(child).copyId, began.id);
  setCopySource(() => null, { kind: () => ({ identifier: "" }) });
  assert.equal(instanceForChat(child).name, "main", "it began on the server");
}));

test("rows: only what is given changes, an unknown field throws, null and [] stay apart", () => withStore(() => {
  store.saveMachine("mac00001", { can: ["terminal", "docker"], lastSeenAt: 7 });
  assert.deepEqual(store.saveMachine("mac00001", { maxChats: 3 }), {
    id: "mac00001", name: "MacBook", platform: DARWIN, paths: "posix", can: ["terminal", "docker"], version: "", maxChats: 3, grants: [], state: "ok", checks: {}, lastSeenAt: 7,
  });
  assert.throws(() => store.saveMachine("mac00001", { os: "darwin" }), /unknown field "os"/);
  assert.throws(() => copy({ state: "done" }), /CHECK/);
  assert.equal(store.changeMachineCopy("0000000000", { state: "ready" }), null);

  const nothing = { projectId: "shop", defaultMachine: null, extraFiles: null, whenAway: null, awayMinutes: null, backMinutes: null };
  assert.deepEqual(store.machineProject("shop"), nothing, "never asked");
  assert.deepEqual(store.saveMachineProject("shop", { extraFiles: [] }), { ...nothing, extraFiles: [] }, "asked: none");
  assert.deepEqual(store.saveMachineProject("shop", { defaultMachine: "mac00001" }).extraFiles, []);

  const c = copy();
  store.saveMachineService(c.id, "db", { state: "running", runKey: `service:${c.id}:db:1`, port: 5432 });
  assert.deepEqual(store.saveMachineService(c.id, "db", { state: "stopped" }), { copyId: c.id, serviceId: "db", state: "stopped", data: "", port: 5432, runKey: `service:${c.id}:db:1`, startedAt: null });
  assert.equal(store.listMachineServices(c.id).length, 1);
}));

test("deleting a project frees the chats bound to its folders and takes its rows, no others", () => withStore(() => {
  const [gone, stays] = [copy(), copy({ projectId: "other" })];
  chat("c1", "shop", on(gone)); chat("c2", "other", on(stays));
  store.saveMachineService(gone.id, "db", { state: "running" }); store.saveMachineService(stays.id, "db", { state: "running" });
  store.saveMachineProject("shop", { defaultMachine: "mac00001" });
  assert.equal(store.deleteProject("ws", "shop"), true);
  assert.deepEqual([store.getChat("c1").instance, store.getChat("c2").instance], [null, on(stays)]);
  assert.deepEqual([store.getMachineCopy(gone.id), store.listMachineServices(gone.id), store.machineProject("shop").defaultMachine], [null, [], null]);
  assert.equal(store.listMachineServices(stays.id).length, 1);

  store.saveMachineProject("other", { defaultMachine: "mac00001" });
  assert.equal(store.forgetMachine("mac00001"), true);
  assert.deepEqual([store.getChat("c2").instance, store.listMachineCopies(), store.listMachineServices(stays.id), store.machineProject("other").defaultMachine], [null, [], [], null]);
}));

test("the server asks the rows, and deleting a chat leaves its folder without a creator", async () => {
  await withServer(async ({ base, wsPath }) => {
    const ws = await makeWorkspace(base, "Workspace", wsPath);
    store.saveMachine("mac00001", { name: "MacBook", platform: DARWIN });
    const c = await makeChat(base, ws.id);
    const folder = store.createMachineCopy({ machineId: "mac00001", workspaceId: ws.id, chatId: c.id, kind: "folder", root: "/Users/someone/work", state: "ready" });
    store.updateChat(c.id, { instance: on(folder) });
    assert.equal(instanceOfChat(store.getChat(c.id)).copyId, folder.id);
    await ok(`${base}/api/chats/${c.id}`, { method: "DELETE" });
    assert.ok(!store.getChat(c.id));
    assert.deepEqual([store.getMachineCopy(folder.id).chatId, store.getMachineCopy(folder.id).state], [null, "ready"]);
  });
});
