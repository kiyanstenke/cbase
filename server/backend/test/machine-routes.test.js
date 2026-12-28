// Choosing the place of a chat, and the routes around it: every no has its code and leaves the chat where it is, a yes binds it, tells everybody,
// and what was open goes on there.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/place.js     `allowed` without `confirmed` → "every no …"; the wake call left out → "a running turn …"; `openWorkOf` empty →
//                         "work in the background …"; the second look behind `folderApproved` left out → "what changes while …"
//   machines/routes.js    the word of the machine not asked → "what the gateway says …"; `removed` passed over → the same
//   machines/channel.js   `refusalOf` without the halt → "every no …"; `disconnect` without the give-up → "a machine that is removed …"
//   machines/routes.js    `forget` without `endChatTerminals` → "a machine that is removed …"; `backOnServer` → null there → "a chat goes back …"
//   machines/folders.js   `fromInstance` only of a copy → "a chat goes back …"; LIST without `disk` → "two spellings …"
//   machines/place.js     `state` "now" for every `when: "now"` → "a turn that does not end …"
//   runs/instance-switch.js   `placePinned` empty → "an older client …"; the guard in chatInstanceSet out → the same
//   machines/routes.js    `scopeAsked` without the workspace, without the look whether there is one, or a project's permission taken for it → "a chat that is not made yet …"
//   server.js             `announceMachines` not called → "everybody hears …"
//   stacks/inset.js       the line for machines in deadBindingsBack out → "a restart …"
//   projectbox/fence-table.js   a row out → "no project container …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { WebSocket } from "ws";
import { rowFor } from "../electron/server/projectbox/fence-table.js";
import { startOnMachine } from "../electron/server/machines/channel.js";
import { machineForAgent } from "../electron/server/machines/place.js";
import { encodeData } from "../electron/server/machines/protocol.js";
import { drainQueue } from "../electron/server/runs/auto-continue.js";
import { chatInstanceSet, instanceChoice } from "../electron/server/runs/instance-switch.js";
import { startMonitor, stopMonitor } from "../electron/server/runs/monitors.js";
import { abortedRuns, running } from "../electron/server/runs/state.js";
import { countTerminalsByTag, subscribeTerminal } from "../electron/server/terminal.js";
import { copiesWakeRestartGrace } from "../electron/server/stacks/inset.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE, withChatThere } from "./machine-bench.mjs";

const PROJECT = "5a0b";
const grant = (kind, ref, confirmed = true, id = `${kind}-${ref}`) => ({ grant: id, kind, ref, name: ref, confirmed, approved: false });
const named = (more = {}) => ({ id: MACHINE, name: "MacBook", platform: { os: "darwin", arch: "arm64", name: "macOS" }, version: "1", maxChats: 3, state: "ok", stopId: null, lastSeenAt: 1, createdAt: 1, grants: [], ...more });

/** The bench with a chat that is still on the server, and the calls of a client → { status, body }. */
const onServer = (run) => withChatThere("claude", async (b) => {
  const ask = async (method, p, body) => {
    const r = await fetch(`${b.base}${p}`, { method, headers: { "Content-Type": "application/json", Connection: "close" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: r.status, body: await r.json() };
  };
  const known = (...machines) => ask("PUT", "/api/machines/known", { machines });
  const chat = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude", model: "claude-haiku-4-5-20251001", permissionMode: "bypassPermissions" });
  await b.call("PATCH", `/api/chats/${chat.id}`, { title: "Here" });
  const place = (body, id = chat.id) => ask("POST", `/api/chats/${id}/place`, body);
  const now = () => store.getChat(chat.id);
  const hints = (id = chat.id) => store.listMessages(id).filter((m) => m.role === "hint").map((m) => m.text);
  const project = path.join(b.root, "workspace", "shop");
  fs.mkdirSync(project, { recursive: true });
  store.addProject(b.ws.id, { id: PROJECT, name: "Shop", path: project, createdAt: 1 });
  await run({ ...b, ask, known, here: chat, place, now, hints, ws: b.ws, allow: () => known(named({ grants: [grant("workspace", b.ws.id)] })) });
}, { inProcess: true, grants: false });

/** A machine that says only what the test tells it: hello, then an answer per operation. Asked for the folders below one, it has none. */
async function talker(port, id, about, answers = {}) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/api/machines/channel`, { headers: { "x-cbase-machine": id } });
  await new Promise((r, j) => { ws.once("open", r); ws.once("error", j); });
  ws.on("message", (raw, binary) => {
    if (binary) return;
    const f = JSON.parse(raw.toString("utf8"));
    if (f.t === "start") {
      const list = Buffer.from(JSON.stringify({ path: f.args.at(-2), parent: null, folders: [], more: false }));
      ws.send(JSON.stringify({ t: "started", ch: f.ch, again: false, in: "0", out: "0", err: "0" }));
      ws.send(encodeData("out", f.ch, 0, list));
      ws.send(JSON.stringify({ t: "exit", ch: f.ch, code: 0, ended: "self" }));
    }
    if (f.t === "op") ws.send(JSON.stringify({ t: "result", id: f.id, ok: true, body: answers[f.op]?.(f.args) ?? {} }));
  });
  const welcome = new Promise((r) => { ws.once("message", r); });
  ws.send(JSON.stringify({ t: "hello", v: 1, version: "1", platform: { os: "linux", arch: "x64", name: "Linux" }, paths: "posix", can: ["node"], roots: { copies: "/c", chats: "/h/chats", tmp: "/t" }, confirmed: [], checks: {}, boot: "b", procs: [], ...about }));
  await welcome;
  return { can: (more) => ws.send(JSON.stringify({ t: "can", can: ["node"], checks: {}, ...more })), close: () => new Promise((r) => { ws.once("close", r); ws.close(); }) };
}

test("what the gateway says is what applies; whether the machine has noted it, its own word knows better", () => onServer(async (b) => {
  const { can, ...rest } = store.getMachine(MACHINE);
  assert.equal(rest.grants.length, 0);
  assert.deepEqual((await b.known(named({ name: " Mac\u202eBook\n ", grants: [grant("project", PROJECT), { kind: "other" }] }))).body, { ok: true });
  assert.deepEqual([store.getMachine(MACHINE).name, store.getMachine(MACHINE).maxChats, store.getMachine(MACHINE).grants.length], ["MacBook", 3, 1]);
  assert.deepEqual(store.getMachine(MACHINE).can, can, "what the machine measured stays");
  for (const wrong of [{}, { machines: {} }, { machines: [{ id: "../x", state: "ok", grants: [] }] }, { machines: [{ id: "a", state: "?", grants: [] }] }]) assert.equal((await b.ask("PUT", "/api/machines/known", wrong)).status, 400);

  const other = "box00001";
  const two = [grant("workspace", b.ws.id, true, "one"), grant("workspace", b.ws.id, true, "two")];
  await b.known(named({ id: other, name: "Box", grants: two }));
  const box = await talker(b.port, other, { machine: { name: "Box", maxChats: 2, grants: [{ ...two[0], confirmed: false }, two[1]], update: null } });
  try {
    const flags = () => store.getMachine(other).grants.map((g) => [g.grant, g.confirmed]);
    assert.deepEqual(flags(), [["one", false], ["two", true]]);
    await b.known(named({ id: other, name: "Box", grants: two }));
    assert.deepEqual(flags(), [["one", false], ["two", true]], "the gateway heard an older word");
    await b.known(named({ id: other, name: "Box", grants: [two[0]] }));
    box.can({ machine: { name: "Box", maxChats: 2, grants: two, update: null } });
    await waitForTruthy(() => flags()[0][1], "the machine noted it");
    assert.deepEqual(flags(), [["one", true]], "a permission taken away does not come back with an old list of the machine");
  } finally { await box.close(); }

  await b.allow();
  assert.equal((await b.place({ place: MACHINE, folder: b.folder })).status, 200);
  await b.known(named({ state: "removed" }));
  assert.deepEqual([store.getMachine(MACHINE), b.now().instance ?? null], [null, null]);
  assert.match(b.hints().at(-1), /main/);
}));

test("every no has its code and its text, and the chat stays where it is", () => onServer(async (b) => {
  const wish = { place: MACHINE, folder: b.folder };
  const cases = [
    ["MACHINE_NOT_ALLOWED", [named()], /MacBook/],
    ["MACHINE_NOT_ALLOWED", [named({ grants: [grant("project", PROJECT), grant("workspace", "other")] })], /MacBook/],
    ["MACHINE_NOT_CONFIRMED", [named({ grants: [grant("workspace", b.ws.id, false)] })], /MacBook/],
    ["MACHINE_STOPPED", [named({ state: "stopped", grants: [grant("workspace", b.ws.id)] })], /MacBook/],
  ];
  for (const [code, machines, text] of cases) {
    await b.known(...machines);
    const r = await b.place(wish);
    assert.deepEqual([r.status, r.body.code], [409, code]);
    assert.match(r.body.error, text);
  }
  await b.allow();
  const no = async (body, status, code, id) => { const r = await b.place(body, id); assert.deepEqual([r.status, r.body.code], [status, code], JSON.stringify([body, r.body])); assert.ok(r.body.error); };
  await no({ place: "nobody", folder: "/x" }, 409, "MACHINE_GONE");
  await no({ place: MACHINE }, 409, "MACHINE_PLACE"); // a chat without a project has nothing to copy
  await no({ place: MACHINE, folder: path.join(b.folder, "none") }, 400, "FOLDER_INVALID");
  await no({ place: MACHINE, folder: "relative" }, 400, "FOLDER_INVALID");
  await no({ place: "server", folder: "/x" }, 400, "FOLDER_INVALID");
  for (const body of [{}, { place: 1 }, { ...wish, when: "later" }, { ...wish, endWork: "yes" }, { ...wish, more: 1 }]) await no(body, 400, "PLACE_INVALID");
  const away = "away0001";
  await b.known(named({ id: away, name: "Away", grants: [grant("workspace", b.ws.id)] }));
  await no({ place: away, folder: "/x" }, 409, "MACHINE_OFFLINE");
  await b.call("PUT", `/api/chats/${b.here.id}/archive`, { archived: true });
  await no(wish, 409, "MACHINE_PLACE");
  assert.equal((await b.place(wish, "00000000-0000-0000-0000-000000000000")).status, 404);
  assert.deepEqual([b.now().instance ?? null, b.hints().filter((t) => /MacBook/.test(t))], [null, []]);
}));

test("a chat goes to a folder on a machine and back, and its next turn runs there", () => onServer(async (b) => {
  await b.allow();
  const r = await b.place({ place: MACHINE, folder: b.folder });
  assert.deepEqual([r.status, r.body.state, r.body.place, r.body.chat.id], [200, "now", MACHINE, b.here.id]);
  assert.match(b.now().instance, /^machine-[a-z0-9]{10}$/);
  assert.match(b.hints().at(-1), /MacBook.*work/);
  assert.deepEqual((await b.place({ place: MACHINE, folder: b.folder })).body.state, "now", "the same place again changes nothing");
  assert.equal(b.hints().filter((t) => /MacBook/.test(t)).length, 1);
  const listed = await b.ask("GET", `/api/machines?chatId=${b.here.id}`);
  const [{ id, name, connected, stopped, allowed, slots, isDefault }] = listed.body.machines;
  assert.deepEqual({ id, name, connected, stopped, allowed, slots, isDefault }, { id: MACHINE, name: "MacBook", connected: true, stopped: false, allowed: "yes", slots: { used: 0, max: 3 }, isDefault: false });
  await b.call("POST", `/api/chats/${b.here.id}/message`, { text: "first" });
  await b.reached(1);
  const [order] = b.orders();
  assert.equal(fs.realpathSync(order.cwd), fs.realpathSync(b.folder));
  assert.match(order.text, /on the human's machine "MacBook" in .*work; before, it worked on the server, in main/);
  assert.equal((await b.ask("GET", "/api/machines")).body.machines[0].slots.used, 1);
  b.open(1);
  await b.over();
  const back = await b.place({ place: "server" });
  assert.deepEqual([back.status, back.body.state, b.now().instance ?? null], [200, "now", null]);
  assert.match(b.hints().at(-1), /main/);
}));

test("a running turn ends where it began, and the chat goes on at the new place by itself", () => onServer(async (b) => {
  await b.allow();
  // The chat of the bench stands in its folder; a second folder is the new place.
  const second = path.join(b.machine.home, "second");
  fs.mkdirSync(second);
  await b.send("one");
  await b.reached(1);
  const r = await b.place({ place: MACHINE, folder: second }, b.chat.id);
  assert.deepEqual([r.status, r.body.state], [200, "afterTurn"]);
  b.open(1);
  await b.reached(2);
  let orders = b.orders();
  assert.deepEqual(orders.map((o) => path.basename(o.cwd)), ["work", "second"]);
  assert.match(orders[1].text, /place.*was open when the human changed|was open when the human changed the place/);
  const now = await b.place({ place: MACHINE, folder: b.folder, when: "now" }, b.chat.id);
  assert.deepEqual([now.status, now.body.state], [200, "now"]);
  await b.reached(3);
  orders = b.orders();
  assert.equal(path.basename(orders[2].cwd), "work");
  b.open(3);
  await b.over();
  assert.ok(!(await b.texts()).includes("part 2.2"), "the turn before was stopped, not finished");
}));

test("a turn that does not end is not said to be over: the chat goes on when it is", () => onServer(async (b) => {
  await b.allow();
  running.add(b.here.id); // a turn that no stop reaches
  try {
    const r = await b.place({ place: MACHINE, folder: b.folder, when: "now" });
    assert.deepEqual([r.status, r.body.state], [200, "afterTurn"]);
    assert.equal(b.orders().length, 0);
  } finally { running.delete(b.here.id); abortedRuns.delete(b.here.id); } // as at the end of every turn
  drainQueue(b.here.id);
  await b.reached(1);
  assert.equal(fs.realpathSync(b.orders()[0].cwd), fs.realpathSync(b.folder));
  b.open(1);
  await b.over();
}));

test("two spellings of one folder are one place", () => onServer(async (b) => {
  await b.allow();
  const other = path.join(path.dirname(b.folder), "WORK");
  const same = fs.existsSync(other); // the disk of this computer decides
  assert.equal((await b.place({ place: MACHINE, folder: b.folder })).status, 200);
  const second = await b.place({ place: MACHINE, folder: other }, b.chat.id);
  if (!same) { assert.equal(second.body.code, "FOLDER_INVALID"); return; }
  assert.deepEqual([second.status, store.getChat(b.chat.id).instance], [200, b.now().instance]);
  const [row, ...more] = store.listMachineCopies({ machineId: MACHINE });
  assert.deepEqual([row.root, row.caseSensitive, more], [b.folder, false, []]);
}));

test("a chat goes back to the copy it came from, over several folders and when the machine is removed; one that is gone is no way back", () => onServer(async (b) => {
  await b.allow();
  store.createProjectInstance({ projectId: PROJECT, state: "ready", convertedAt: Date.now() });
  store.createProjectInstance({ projectId: PROJECT, instance: "copy-k1", state: "ready" });
  const copy = store.createStackCopy({ projectId: PROJECT, name: "k1", state: "ready" });
  try {
    const second = path.join(b.machine.home, "second");
    fs.mkdirSync(second);
    store.updateChat(b.here.id, { projectId: PROJECT });
    store.updateChat(b.here.id, { instance: "copy-k1" });
    const to = async (folder) => { const r = await b.place(folder ? { place: MACHINE, folder } : { place: "server" }); assert.deepEqual([r.status, r.body.state], [200, "now"], JSON.stringify(r.body)); return b.now().instance; };
    const first = await to(b.folder);
    const said = b.hints().length;
    assert.equal(await to(b.folder), first, "the same folder again");
    assert.equal(b.hints().length, said, "is no change");
    assert.notEqual(await to(second), first);
    assert.equal(await to(null), "copy-k1");
    await to(b.folder);
    await b.known(named({ state: "removed" }));
    assert.equal(b.now().instance, "copy-k1");
    assert.match(b.hints().at(-1), /copy-k1/);
    assert.match(store.openHints(b.here.id).at(-1).text, /It now works on the server, in copy-k1; before, it worked on the human's machine "MacBook"/, "its agent learns it too");
    await waitForTruthy(() => store.getMachine(MACHINE), "it connects again");
    await b.allow();
    await to(b.folder);
    store.changeStackCopy(copy.id, { state: "removed" });
    assert.equal(await to(null), null);
  } finally { for (const i of ["copy-k1", "main"]) store.deleteProjectInstance(PROJECT, i); }
}));

test("a machine that is removed takes along what is open there: the terminals of its chats and every process", () => onServer(async (b) => {
  await b.allow();
  await b.place({ place: MACHINE, folder: b.folder });
  const t = await b.ask("POST", `/api/chats/${b.here.id}/code/terminal`, {});
  assert.deepEqual([t.status, countTerminalsByTag(`chat:${b.here.id}`)], [201, 1]);
  let shown = "";
  subscribeTerminal(t.body.id, { write(d) { shown += d; return true; }, end() {}, on() {} });
  const scope = { chatId: null, runId: null, projectId: null, workspaceId: b.ws.id };
  const p = startOnMachine(MACHINE, { ...scope, key: "tool:1", purpose: "tool", program: "node", args: ["-e", "setInterval(() => {}, 1000)"], cwd: b.folder, env: {}, pty: null, deadlineMs: null, low: false, out: "0", err: "0" });
  const over = new Promise((r) => { p.once("close", r); });
  for (const s of [p.stdout, p.stderr]) s.resume();
  await new Promise((r) => { p.once("spawn", r); });
  b.wire.cut(); // no word of it comes any more
  await b.known(named({ state: "removed" }));
  assert.equal(countTerminalsByTag(`chat:${b.here.id}`), 0);
  assert.match(shown, /Der Chat hat seinen Ort gewechselt/);
  await over;
}));

test("work in the background is named and holds the chat, or ends with it", () => onServer(async (b) => {
  await b.allow();
  const logs = path.join(b.root, "logs");
  fs.mkdirSync(logs, { recursive: true });
  const m = startMonitor(b.here.id, { command: "cat", description: "the watch", persistent: true, stdin: "open" }, { cwd: b.root, outputLocation: logs, deliver() {} });
  try {
    const no = await b.place({ place: MACHINE, folder: b.folder });
    assert.deepEqual([no.status, no.body.code, no.body.open], [409, "OPEN_WORK", [{ kind: "monitor", name: "the watch" }]]);
    assert.equal(b.now().instance ?? null, null);
    assert.equal((await b.place({ place: MACHINE, folder: b.folder, endWork: true })).status, 200);
    assert.match(b.now().instance, /^machine-/);
    assert.equal((await b.place({ place: "server" })).status, 200, "nothing is open any more");
  } finally { stopMonitor(b.here.id, m?.taskId, { through: "human" }); }
}));

test("what changes while the machine is asked counts: a permission taken back, the project of the chat", () => onServer(async (b) => {
  const id = "box00001";
  const allowed = named({ id, name: "Box", grants: [grant("workspace", b.ws.id)] });
  await b.known(allowed);
  let meanwhile = () => {};
  const box = await talker(b.port, id, {}, { place: () => { meanwhile(); return { root: "/work", caseSensitive: true }; } });
  try {
    meanwhile = () => store.saveMachine(id, { grants: [] });
    assert.equal((await b.place({ place: id, folder: "/work" })).body.code, "MACHINE_NOT_ALLOWED");
    await b.known(allowed);
    meanwhile = () => store.updateChat(b.here.id, { projectId: PROJECT });
    assert.equal((await b.place({ place: id, folder: "/work" })).body.code, "MACHINE_PLACE");
    assert.equal(b.now().instance ?? null, null);
    meanwhile = () => {};
    assert.equal((await b.place({ place: id, folder: "/work" })).status, 200);
  } finally { await box.close(); }
}));

test("an older client cannot move such a chat unnoticed, nor can a copy that becomes ready", () => onServer(async (b) => {
  await b.allow();
  await b.place({ place: MACHINE, folder: b.folder });
  const { instance } = b.now();
  const patch = (body) => b.ask("PATCH", `/api/chats/${b.here.id}`, body);
  for (const body of [{ instance: null }, { instance: "main" }, { instance: "copy-x" }, { instance: "machine-abcdefghij" }, { projectId: PROJECT }, { title: "New", projectId: PROJECT }]) {
    const r = await patch(body);
    assert.deepEqual([r.status, r.body.code], [409, "MACHINE_PLACE"], JSON.stringify(body));
  }
  assert.equal((await b.ask("POST", `/api/chats/${b.here.id}/instance`, { instance: "main" })).body.code, "MACHINE_PLACE");
  assert.equal((await patch({ title: "New", projectId: null, instance })).status, 200, "its own values are no change");
  assert.equal(chatInstanceSet(b.here.id, "copy-x"), false);
  assert.deepEqual([b.now().instance, b.now().title, b.now().projectId ?? null], [instance, "New", null]);
  assert.throws(() => instanceChoice(PROJECT, "machine-abcdefghij"), { code: "MACHINE_PLACE" }, "nor does a new chat begin there this way");
}));

test("everybody hears when a machine comes, goes, is halted or is forgotten", () => onServer(async (b) => {
  const stream = await fetch(`${b.base}/api/events`);
  const reader = stream.body.pipeThrough(new TextDecoderStream()).getReader();
  let read = "";
  const next = async (want) => { // the next event of a machine that says so; the stream itself is what is waited for
    for (;;) {
      const lines = read.split("\n");
      read = lines.pop();
      const events = lines.filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6))).filter((e) => e.type === "machine" && e.id === MACHINE);
      const hit = events.find((e) => Object.entries(want).every(([k, v]) => e[k] === v));
      if (hit) return hit;
      const { value, done } = await reader.read();
      assert.ok(!done, "the stream ended");
      read += value;
    }
  };
  try {
    await b.known(named({ state: "stopped", maxChats: 5 }));
    const halted = await next({ stopped: true });
    assert.deepEqual([halted.connected, halted.slots, Array.isArray(halted.can)], [true, { used: 0, max: 5 }, true]);
    b.wire.cut();
    await next({ connected: false });
    b.wire.mend();
    await next({ connected: true });
    await b.known(named({ state: "removed" }));
    await next({ connected: false, stopped: false });
  } finally { await reader.cancel(); }
}));

test("a restart leaves the binding of a chat on a machine alone", () => onServer(async (b) => {
  await b.allow();
  await b.place({ place: MACHINE, folder: b.folder });
  const { instance } = b.now();
  const hints = store.openHints(b.here.id).map((h) => h.text);
  copiesWakeRestartGrace();
  assert.equal(b.now().instance, instance);
  assert.deepEqual(store.openHints(b.here.id).map((h) => h.text), hints, "nobody tells it that its copy is gone");
}));

test("an agent gets the one allowed machine, the project's default, or a list to ask with; what is not allowed is not named", () => onServer(async (b) => {
  const chat = () => b.now();
  const code = (name) => { try { return machineForAgent(chat(), name).id; } catch (e) { return [e.code, e.message]; } };
  await b.known(named());
  assert.equal(code()[0], "MACHINE_NOT_ALLOWED");
  assert.doesNotMatch(code()[1], /MacBook/);
  await b.allow();
  assert.equal(code(), MACHINE);
  await b.known(named({ id: "box00001", name: "Box", grants: [grant("workspace", b.ws.id)] }), named({ id: "box00002", name: "Secret" }));
  assert.equal(code()[0], "MACHINE_CHOOSE");
  assert.match(code()[1], /"Box" \(not connected\), "MacBook"\. Ask the human with cbase_ask/);
  assert.doesNotMatch(code("secret")[1], /Secret/);
  assert.equal(code("macbook"), MACHINE);
  assert.equal(code("Box")[0], "MACHINE_OFFLINE");
  store.updateChat(b.here.id, { projectId: PROJECT });
  assert.deepEqual((await b.ask("PUT", `/api/projects/${PROJECT}/machine`, { defaultMachine: MACHINE, extraFiles: [".env"] })).body, { defaultMachine: MACHINE, extraFiles: [".env"], whenAway: "wait", awayMinutes: null, backMinutes: null });
  assert.equal(code(), MACHINE);
  assert.equal((await b.ask("GET", `/api/machines?projectId=${PROJECT}`)).body.machines.find((m) => m.id === MACHINE).isDefault, true);
  for (const wrong of [{ defaultMachine: "nobody" }, { extraFiles: ["../x"] }, { extraFiles: ["/etc"] }, { extraFiles: "x" }, { other: 1 }]) assert.ok((await b.ask("PUT", `/api/projects/${PROJECT}/machine`, wrong)).status >= 400, JSON.stringify(wrong));
}));

test("the folders to choose from come from the machine, and only for whom it is allowed", () => onServer(async (b) => {
  const at = (q) => b.ask("GET", `/api/machines/${MACHINE}/folders?${new URLSearchParams(q)}`);
  assert.equal((await at({ chatId: b.here.id })).body.code, "MACHINE_NOT_ALLOWED");
  await b.allow();
  const nobody = await at({});
  assert.deepEqual([nobody.status, nobody.body.code], [400, "BODY"]);
  assert.doesNotMatch(nobody.body.error, /`|[a-z]Id\b/, "a person reads this in an app from before");
  fs.mkdirSync(path.join(b.folder, "inner")); fs.writeFileSync(path.join(b.folder, "file"), "");
  const { status, body } = await at({ chatId: b.here.id, path: b.folder });
  assert.deepEqual([status, body.path, body.parent, body.folders, body.more], [200, b.folder, path.dirname(b.folder), [{ name: "inner", path: path.join(b.folder, "inner") }], false]);
  assert.equal((await at({ chatId: b.here.id })).body.path, path.join(b.machine.home, "person"), "without a path: the home there");
  assert.equal((await at({ chatId: b.here.id, path: path.join(b.folder, "none") })).body.code, "FOLDER_INVALID");
}));

test("a chat that is not made yet and has no project: its workspace opens the folders, then it is made and works there, whoever its provider is", () => onServer(async (b) => {
  const at = (q) => b.ask("GET", `/api/machines/${MACHINE}/folders?${new URLSearchParams({ path: b.folder, ...q })}`);
  const shown = async (q) => (await b.ask("GET", `/api/machines?${new URLSearchParams(q)}`)).body.machines.find((m) => m.id === MACHINE).allowed;
  const cases = [[[], "MACHINE_NOT_ALLOWED", "no"], [[grant("project", PROJECT)], "MACHINE_NOT_ALLOWED", "no"], [[grant("workspace", "other")], "MACHINE_NOT_ALLOWED", "no"], [[grant("workspace", b.ws.id, false)], "MACHINE_NOT_CONFIRMED", "unconfirmed"]];
  for (const [grants, code, allowed] of cases) {
    await b.known(named({ grants }));
    const r = await at({ workspaceId: b.ws.id });
    assert.deepEqual([r.status, r.body.code, await shown({ workspaceId: b.ws.id })], [409, code, allowed], JSON.stringify(grants));
  }
  // Allowed for a workspace nobody here has: no more than for none.
  await b.known(named({ grants: [grant("workspace", "other"), grant("workspace", b.ws.id)] }));
  for (const workspaceId of ["other", "../x"]) assert.deepEqual([(await at({ workspaceId })).status, (await at({ workspaceId })).body.code], [404, "NOT_FOUND"], workspaceId);
  // What is named more closely counts: the workspace beside it opens nothing.
  await b.known(named({ grants: [grant("workspace", b.ws.id)] }));
  assert.equal((await at({ workspaceId: b.ws.id, projectId: "gone" })).status, 404);
  assert.equal((await at({ workspaceId: b.ws.id, chatId: "gone" })).status, 404);
  fs.mkdirSync(path.join(b.folder, "inner"));
  assert.equal(await shown({ workspaceId: b.ws.id }), "yes");
  for (const [provider, model] of [["claude", "claude-haiku-4-5-20251001"], ["codex", "gpt-5.6-sol"], ["openrouter", "openrouter::m1"]]) {
    const list = await at({ workspaceId: b.ws.id });
    assert.deepEqual([list.status, list.body.folders.map((f) => f.name)], [200, ["inner"]], provider);
    const made = await b.ask("POST", "/api/chats", { workspaceId: b.ws.id, projectId: null, provider, model, permissionMode: "bypassPermissions" });
    assert.equal(made.status, 201, provider);
    const moved = await b.place({ place: MACHINE, folder: list.body.folders[0].path, when: "afterTurn" }, made.body.id);
    const { instance } = store.getChat(made.body.id);
    assert.deepEqual([moved.status, moved.body.state, store.getMachineCopy(instance.replace("machine-", ""))?.root], [200, "now", path.join(b.folder, "inner")], provider);
  }
}));

test("copies are listed with their chats; one in use, unfetched or not wholly gone stays", () => onServer(async (b) => {
  await b.allow();
  const mineAlone = path.join(b.machine.home, "alone");
  fs.mkdirSync(mineAlone);
  await b.place({ place: MACHINE, folder: mineAlone });
  const list = async () => (await b.ask("GET", `/api/machines/copies?machineId=${MACHINE}`)).body.copies;
  const mine = (await list()).find((c) => c.chats.some((x) => x.id === b.here.id));
  assert.deepEqual([mine.kind, mine.chats.find((x) => x.id === b.here.id).title], ["folder", "Here"]);
  assert.equal((await b.ask("DELETE", `/api/machines/copies/${mine.id}`)).body.code, "COPY_IN_USE");
  await b.place({ place: "server" });
  assert.equal((await b.ask("DELETE", `/api/machines/copies/${mine.id}`)).status, 200);
  assert.ok(fs.existsSync(mineAlone), "a folder of the person is only forgotten");

  const id = "box00001";
  await b.known(named({ id, name: "Box", grants: [grant("workspace", b.ws.id)] }));
  let left = [{ kind: "folder", name: "/c/x" }];
  const box = await talker(b.port, id, {}, { remove: () => ({ left }), checks: () => ({ checks: { git: true } }) });
  try {
    const copy = store.createMachineCopy({ machineId: id, workspaceId: b.ws.id, projectId: PROJECT, kind: "copy", root: "/c/x", state: "ready" });
    const drop = (body) => b.ask("DELETE", `/api/machines/copies/${copy.id}`, body);
    assert.equal((await drop({})).body.code, "NOT_FETCHED");
    assert.deepEqual((await drop({ force: true })).body.left, left);
    assert.equal(store.getMachineCopy(copy.id).state, "ready");
    left = [];
    assert.equal((await drop({ force: true })).status, 200);
    assert.equal(store.getMachineCopy(copy.id).state, "removed");
    assert.deepEqual((await b.ask("POST", `/api/machines/${id}/checks`, {})).body, { checks: { git: true } });
    assert.equal((await b.ask("DELETE", `/api/machines/${id}`)).body.code, "MACHINE_CONNECTED");
  } finally { await box.close(); }
  await waitForTruthy(async () => (await b.ask("DELETE", `/api/machines/${id}`)).status === 200, "it is gone, so it can be forgotten");
  assert.equal(store.getMachine(id), null);
}));

test("no project container reaches any of these routes", () => {
  for (const [method, p] of [["GET", "/api/machines"], ["PUT", "/api/machines/known"], ["GET", "/api/machines/a/folders"], ["DELETE", "/api/machines/copies/a"], ["PUT", `/api/projects/${PROJECT}/machine`], ["POST", "/api/chats/a/place"], ["GET", "/api/chats/a/code/git"],
    ["GET", `/api/projects/${PROJECT}/machine-files`], ["POST", "/api/chats/a/machine/fetch"], ["POST", "/api/machines/copies/a/bring"], ["POST", "/api/chats/a/machine/trust"], ["DELETE", "/api/machines/copies/a/trust"]]) {
    assert.equal(rowFor(method, p)?.row?.rule, "rejected", `${method} ${p}`);
  }
});
