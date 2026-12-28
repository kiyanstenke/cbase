// Whatever a person chooses while a chat is on the server because its machine is away counts, and nothing brings it back by itself after that (machines/away.js).
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/away.js          setWhenAway("wait") without endAway → "the choice taken back: …"; a stopped turn taken for one that is cut off → "stopped while …"
//   machines/copies.js        newCopy without the word of the project → "the default of a project …"
import assert from "node:assert/strict";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { AGAIN_MS } from "../electron/server/machines/away.js";
import { AWAY_MS, BACK_MS, withAway } from "./machine-away-bench.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { commit, git } from "./machine-code-bench.mjs";

/** The machine is there long enough, and nothing goes back. */
async function stays(b) {
  await b.comes();
  b.clock.pass(BACK_MS * 5);
  await b.quiet();
  assert.deepEqual([b.now().instance ?? null, b.copy().about.away], [null, undefined]);
}

test("the server chosen by hand is no loan any more: the chat stays", () => withAway(async (b) => {
  await b.cutOff();
  assert.equal((await b.ask("POST", `/api/chats/${b.here.id}/place`, { place: "server" })).status, 200);
  assert.equal((await b.shown()), null);
  await b.finish();
  await stays(b);
}));

test("the choice taken back: the chat stays where it is now; on its machine it waits there", () => withAway(async (b) => {
  await b.cutOff();
  assert.equal((await b.choose("wait")).status, 200);
  await b.finish();
  await stays(b);
}));

test("the choice taken back before the time is over: the turn waits for its machine and goes on there", () => withAway(async (b) => {
  await b.say("Work");
  await b.reached(1);
  await b.goes();
  await b.choose("wait");
  b.clock.pass(AWAY_MS * 2);
  await b.quiet();
  assert.equal(b.now().instance, `machine-${b.copyId}`);
  await b.comes();
  b.open(1);
  await b.over();
  assert.equal(b.server.orders().length, 0);
}));

test("stopped while its machine is away: there is nothing to do any more, so nothing moves", () => withAway(async (b) => {
  await b.say("Work");
  await b.reached(1);
  await b.goes();
  await b.ask("POST", `/api/chats/${b.here.id}/stop`, {});
  b.clock.pass(AWAY_MS * 2);
  await b.quiet();
  assert.equal(b.now().instance, `machine-${b.copyId}`);
  assert.equal(b.server.orders().length, 0);
  // A new message is something to do again: the chat goes on here with that, not with what was stopped.
  await b.say("Something else");
  b.clock.pass(AWAY_MS);
  await b.onServer();
  await b.server.reached(1);
  const [{ text }] = b.server.orders();
  assert.ok(text.includes("Something else") && !text.includes("was cut off"), text);
  await b.finish();
}));

test("archived here: it stays in the archive and on the server, and goes back when it is taken out again", () => withAway(async (b) => {
  await b.cutOff();
  await b.finish();
  const r = await b.ask("PUT", `/api/chats/${b.here.id}/archive`, { archived: true });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  await b.comes();
  b.clock.pass(BACK_MS * 5);
  await b.quiet();
  assert.equal(b.now().instance ?? null, null);
  assert.equal((await b.ask("PUT", `/api/chats/${b.here.id}/archive`, { archived: false })).status, 200);
  b.clock.pass(AGAIN_MS);
  await b.back();
}));

test("deleted here: the copy goes the way of every other whose chats are gone", () => withAway(async (b) => {
  await b.cutOff();
  await b.finish();
  assert.equal((await b.ask("DELETE", `/api/chats/${b.here.id}`)).status, 200);
  await b.comes();
  b.clock.pass(BACK_MS);
  await waitForTruthy(() => !b.copy() || b.copy().state === "removed" || !b.copy().about.away, "nobody is waited for");
}));

test("its machine chosen by hand: back at once, with what was done here; the minutes are not waited for", () => withAway(async (b) => {
  const home = await b.cutOff();
  const oid = commit(home, "here.txt", "1\n");
  await b.finish();
  assert.equal((await b.go()).status, 409, "not while it is away");
  await b.comes();
  const r = await b.go();
  assert.deepEqual([r.status, r.body.copy?.id], [200, b.copyId], JSON.stringify(r.body));
  await b.back();
  assert.equal(git(b.dir, "rev-parse", "HEAD"), oid);
  assert.equal(store.listMachineCopies({ machineId: MACHINE }).filter((c) => c.kind === "copy").length, 1);
}));

test("a message typed while it goes back begins there, and the stop of a turn here ends no move", () => withAway(async (b) => {
  await b.cutOff();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.say("Queued meanwhile");
  await b.ask("POST", `/api/chats/${b.here.id}/stop`, {});
  await b.back();
  await b.reached(3);
  assert.ok(b.orders()[2].text.includes("Queued meanwhile"), b.orders()[2].text);
  assert.equal(b.server.orders().length, 1);
  b.open(3);
  await b.over();
}));

test("the default of a project is what its new copies begin with; the words of the routes are checked", () => withAway(async (b) => {
  const put = (body) => b.ask("PUT", "/api/projects/5a0b/machine", body);
  assert.deepEqual((await b.ask("GET", "/api/projects/5a0b/machine")).body, { defaultMachine: null, extraFiles: null, whenAway: "wait", awayMinutes: null, backMinutes: null });
  for (const bad of [{ whenAway: "never" }, { awayMinutes: 0 }, { backMinutes: 1.5 }, { awayMinutes: "5" }]) assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
  assert.equal((await b.ask("PUT", `/api/chats/${b.here.id}/machine/away`, {})).status, 400);
  assert.equal((await put({ whenAway: "server", awayMinutes: 1, backMinutes: 7 })).body.whenAway, "server");
  const other = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, projectId: "5a0b", provider: "claude", permissionMode: "bypassPermissions" });
  assert.equal((await b.ask("PUT", `/api/chats/${other.id}/machine/away`, { whenAway: "server" })).status, 409, "it works in no copy");
  await b.go({}, other.id);
  const id = await waitForTruthy(() => store.getChat(other.id).instance, "its copy stands");
  assert.equal((await b.shown(other.id)).whenAway, "server");
  assert.equal((await b.shown()).whenAway, "wait", "a chat that is there keeps its own");
  await b.goes();
  await b.say("Work", other.id);
  b.clock.pass(60_000 - 1);
  await b.quiet();
  assert.equal(store.getChat(other.id).instance, id);
  b.clock.pass(1);
  await waitForTruthy(() => store.getChat(other.id).instance === null, "after the minute of the project");
  await b.server.reached(1);
  await b.finish();
}, { choose: null }));
