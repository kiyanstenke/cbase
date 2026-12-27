// A move that is on its way meets another word: Stop, its agent that thinks better of it, a person and an agent who both ask, a second chat in the same copy.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   runs/state.js        moveStopped left out → "stop takes back …" (both), "a folder that was allowed …"
//   workflows/stop-chat.js   the same → "… also of a chat at rest"
//   machines/place.js    turnStopped without the look at `by` → "a place a person chose …"; `stopping` not asked → the same (its own stop takes the wake away);
//                        `news` not taken from the queue → "a folder that was allowed …"; mayGoThere empty → "nobody is asked …"
//   machines/move.js     `stays` answered without a look at the way out, at the copy → "it thinks better of it …"; `moving` left out → the same
//   machines/copies.js   `leaving` kept per copy instead of per chat → "two chats in one copy …"; stillWanted left out → "who asks for a place the person has chosen …"
//                        `together` takes the newer word alone → "a person and an agent …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { openRequests } from "../electron/server/runs/permissions.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { commit, newRepo, withProject } from "./machine-code-bench.mjs";

const say = (b, text, id = b.here.id) => b.call("POST", `/api/chats/${id}/message`, { text });
const stop = (b) => b.ask("POST", `/api/chats/${b.here.id}/stop`, {});
const tool = (b, body) => b.ask("POST", `/api/chats/${b.here.id}/agent-machine`, body);
const move = (args) => `USE-TOOLS ${JSON.stringify([{ server: "cbase", tool: "cbase_machine", args: { action: "move", ...args } }])}`;
const copies = (b) => store.listMachineCopies({ chatId: b.here.id }).filter((c) => c.kind === "copy");
const wish = (id, chatId) => store.getMachineCopy(id).about.leaving?.[chatId];
const real = (p) => fs.realpathSync(p);

for (const provider of ["claude", "codex"]) test(`${provider}: stop takes back the move its agent had asked for, there and back; it reads of it with its next turn`, () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  await say(b, `Build it there\n${move({ machine: "macbook" })}`);
  assert.equal((await b.server.answered("cbase_machine")).isError, false);
  await b.server.reached(1);
  assert.equal(copies(b).length, 1);
  assert.equal((await stop(b)).status, 200);
  await b.over();
  await waitForTruthy(() => copies(b).length === 0, "nothing is made any more");
  assert.equal(b.now().instance ?? null, null);
  assert.match(b.hints().find((t) => t.includes("MacBook")), /bleibt hier/);
  await say(b, "Then here");
  await b.server.reached(2);
  assert.ok(b.server.orders()[1].text.includes("taken back when your turn was stopped"), b.server.orders()[1].text);
  b.server.open(2);
  await b.over();
  assert.equal(b.orders().length, 0, "nothing began there");

  assert.equal((await b.go()).status, 200);
  const { copy } = await b.ready();
  await say(b, `And back\n${move({ machine: "server" })}`);
  await b.answered("cbase_machine");
  await b.reached(1);
  assert.equal(wish(copy.id, b.here.id).by, "agent");
  await stop(b);
  await b.over();
  assert.deepEqual([wish(copy.id, b.here.id), b.now().instance], [undefined, `machine-${copy.id}`]);
  await say(b, "Go on");
  await b.reached(2);
  assert.ok(b.orders()[1].text.includes("taken back when your turn was stopped"), b.orders()[1].text);
  b.open(2);
  await b.over();
  assert.equal(b.server.orders().length, 2);
}, { provider, both: true }));

test("stop takes back the move of its agent also of a chat at rest: its turn is over, its copy not yet made", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  b.wire.hold();
  try {
    await say(b, `Build it there\n${move({ machine: "macbook" })}`);
    await b.server.reached(1);
    b.server.open(1);
    await b.over();
    assert.equal(copies(b)[0].state, "building");
    const r = await stop(b);
    assert.deepEqual([r.status, r.body.ok], [200, true], JSON.stringify(r.body));
    await waitForTruthy(() => copies(b).length === 0, "nothing is made any more");
  } finally { b.wire.flow(); }
  assert.equal(b.now().instance ?? null, null);
  assert.equal((await stop(b)).body.ok, false, "there is nothing left to take back");
}, { both: true }));

test("a place a person chose stays chosen when the turn is stopped, and nothing begins there by itself; stopped for the move itself it goes on there", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  await say(b, "Work");
  await b.server.reached(1);
  assert.equal((await b.go()).body.state, "building");
  await stop(b);
  const { copy } = await b.ready();
  await waitForTruthy(() => b.now().instance === `machine-${copy.id}`, "it is there");
  await b.over();
  assert.deepEqual([b.orders().length, store.openHints(b.here.id).some((h) => h.text.includes("The human changed the place"))], [0, true]);
  await say(b, "Go on there");
  await b.reached(1);
  assert.equal((await b.back()).body.state, "afterTurn");
  await stop(b);
  await waitForTruthy(() => !b.now().instance, "it is back");
  await b.over();
  assert.equal(b.server.orders().length, 1);

  await say(b, "Work here");
  await b.server.reached(2);
  assert.equal((await b.go({ when: "now" })).status, 200);
  await b.reached(2);
  assert.ok(b.orders()[1].text.includes("the human changed the place"), b.orders()[1].text);
  b.open(2);
  await b.over();
}, { both: true }));

test("a folder that was allowed on the card stays the place of the chat when the turn is stopped, and nothing begins there by itself", () => withProject(async (b) => {
  const dir = path.join(b.machine.home, "notes");
  fs.mkdirSync(dir);
  await say(b, `Sort my notes\n${move({ folder: b.machine.remoteOf(real(dir)) })}`);
  const card = await waitForTruthy(() => openRequests(b.here.id)[0], "the card");
  await b.call("POST", `/api/chats/${b.here.id}/permission-decision`, { requestId: card.requestId, behavior: "allow" });
  assert.equal((await b.server.answered("cbase_machine")).isError, false);
  await b.server.reached(1);
  await stop(b);
  await b.over();
  assert.equal(store.getMachineCopy(b.now().instance.slice("machine-".length)).kind, "folder");
  assert.equal(b.orders().length, 0);
  await say(b, "Now sort them");
  await b.reached(1);
  assert.deepEqual([b.orders()[0].text.includes("as you asked"), b.orders()[0].text.includes("<task-id>"), real(b.orders()[0].cwd)], [true, false, real(dir)], b.orders()[0].text);
  b.open(1);
  await b.over();
}, { both: true }));

test("it thinks better of it in the same turn: told so, and nothing moves; the list names where the chat goes", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  await say(b, "Work");
  await b.server.reached(1);
  assert.equal((await tool(b, { action: "list" })).body.moving, undefined);
  assert.equal((await tool(b, { action: "move", machine: "macbook" })).body.changed, true);
  assert.deepEqual((await tool(b, { action: "list" })).body.moving, { to: "MacBook" });
  const here = (await tool(b, { action: "move", machine: "server" })).body;
  assert.deepEqual([here.changed, /taken back/.test(here.hint), copies(b).length], [true, true, 0], JSON.stringify(here));
  assert.equal((await tool(b, { action: "move", machine: "server" })).body.changed, false);
  b.server.open(1);
  await b.over();
  assert.equal(b.now().instance ?? null, null);

  await b.go();
  const { copy } = await b.ready();
  await say(b, "Work there");
  await b.reached(1);
  assert.equal((await tool(b, { action: "move", machine: "server" })).body.changed, true);
  assert.deepEqual((await tool(b, { action: "list" })).body.moving, { to: "server" });
  const there = (await tool(b, { action: "move", machine: "macbook" })).body;
  assert.deepEqual([there.changed, /taken back/.test(there.hint), wish(copy.id, b.here.id)], [true, true, undefined], JSON.stringify(there));
  b.open(1);
  await b.over();
  assert.deepEqual([b.now().instance, b.server.orders().length], [`machine-${copy.id}`, 1]);
}, { both: true }));

test("two chats in one copy both go back, each with its own wish", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  await b.go();
  const { copy, dir } = await b.ready();
  const child = (await b.ask("POST", `/api/chats/${b.here.id}/child-chats`, { task: "Beside you", wake: "never" })).body.chat;
  await b.reached(1);
  await say(b, "Work");
  await b.reached(2);
  const oid = commit(dir, "a.txt", "of both\n");
  assert.equal((await tool(b, { action: "move", machine: "server" })).body.state, "afterTurn");
  assert.equal((await b.ask("POST", `/api/chats/${child.id}/place`, { place: "server" })).body.state, "afterTurn");
  assert.deepEqual([wish(copy.id, b.here.id).by, wish(copy.id, child.id).by], ["agent", "human"]);
  b.open(1);
  await waitForTruthy(() => !store.getChat(child.id).instance, "the child is back");
  assert.equal(b.now().instance, `machine-${copy.id}`, "the other still works there");
  b.open(2);
  await waitForTruthy(() => !b.now().instance, "and so is the other");
  for (const n of [1, 2]) { await b.server.reached(n); b.server.open(n); }
  await b.over();
  assert.ok(b.server.orders().every((o) => /You moved this chat|the human changed the place|The human changed the place/.test(o.text)));
  assert.ok(oid);
}, { both: true }));

test("a person and an agent who ask for the same way back get it once, and the agent is woken", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  await b.go();
  const { copy } = await b.ready();
  await say(b, "Work");
  await b.reached(1);
  await tool(b, { action: "move", machine: "server" });
  b.wire.hold();
  try {
    b.open(1);
    b.wire.flow();
    await b.over();
    await b.back();
  } finally { b.wire.flow(); }
  await waitForTruthy(() => !b.now().instance, "it is back");
  await b.server.reached(1);
  b.server.open(1);
  await b.over();
  assert.deepEqual([b.server.orders().length, wish(copy.id, b.here.id)], [1, undefined]);
}, { both: true }));

for (const provider of ["claude", "codex"]) test(`${provider}: who asks for a place the person has chosen already is woken there like everybody who asks, and told when it fails`, () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  b.wire.hold();
  try {
    assert.equal((await b.go()).body.state, "building"); // no turn runs: nobody is to be woken
    await say(b, `Build it there\n${move({ machine: "macbook" })}`);
    const said = await b.server.answered("cbase_machine");
    assert.match(said.text, /End it now: you are woken there/);
    b.server.open(1);
    await b.over();
  } finally { b.wire.flow(); }
  await b.reached(1);
  assert.equal(copies(b).length, 1);
  b.open(1);
  await b.over();
  assert.equal((await b.back()).status, 200);
  await b.over();

  // The same, and it cannot be made.
  const had = b.server.orders().length;
  b.wire.hold();
  try {
    assert.equal((await b.go()).body.state, "building");
    await say(b, `Once more\n${move({ machine: "macbook" })}`);
    await b.server.reached(had + 1);
    b.server.open(had + 1);
    await b.over();
    fs.rmSync(path.join(b.project, ".git"), { recursive: true });
  } finally { b.wire.cut(); b.wire.mend(); }
  await b.server.reached(had + 2);
  assert.match(b.server.orders()[had + 1].text, /did not/);
  b.server.open(had + 2);
  await b.over();
}, { provider, both: true }));

test("nobody is asked about a folder the chat cannot go to now", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  await b.go();
  await b.ready();
  const dir = path.join(b.machine.home, "notes");
  fs.mkdirSync(dir);
  process.env.CBASE_AIRLOCK_DEADLINE_MS = "1"; // a card would end by itself, with another answer
  try {
    const { body } = await tool(b, { action: "move", folder: b.machine.remoteOf(real(dir)) });
    assert.deepEqual([body.code, store.listMessages(b.here.id).filter((m) => m.role === "approval").length], ["MACHINE_PLACE", 0], JSON.stringify(body));
  } finally { delete process.env.CBASE_AIRLOCK_DEADLINE_MS; }
}));
