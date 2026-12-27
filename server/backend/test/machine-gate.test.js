// May a turn begin on its machine now: every no comes before anything happens there, a place belongs to the chat until its turn is over, and what
// waits begins by itself when the reason is gone.
//
// SABOTAGE (each seen red; a turn that never begins hangs):
//   machines/gate.js `machineLock` without `refusalAt`, `signedIn` or `leftOverOf` → "every no"; without the places → "two turns at a time"
//   machines/gate.js without `wakeAtRunEnds` → "two turns at a time"; machines/routes.js without `machineWoken` on "known" → "another number of places"
//   machines/gate.js ARRIVAL_MS = 0 → "a server that has just started"; `begun` never moved → the same
//   machines/channel.js without `this.update` → "a version of cbase"
//   runs/limit-gate.js without `measuredAs` → "another account" (gateVerdict, limitWindowsFor and limitFreeByMeasurement each for itself);
//   gateVerdictHook without `identifier` → the same (an agent there of a chat that works here), without `here` → the same (the other way round)
// What begins by itself while the machine is away: machine-wakes.test.js. A new version of cbase there: machine-update.test.js.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { mock } from "node:test";
import WebSocket from "ws";
import { ARRIVAL_MS, accountHere, holdersOf, machineLock, machinesExpected } from "../electron/server/machines/gate.js";
import { startGateVerdict } from "../electron/server/providers/index.js";
import { fetchUsageLimits } from "../electron/server/account/usage.js";
import { creditGateHolds, limitFreeByMeasurement, limitWindowsFor } from "../electron/server/runs/limit-gate.js";
import { forTyped } from "../electron/server/runs/project-lock.js";
import * as store from "../electron/server/store.js";
import { MACHINE, withChatThere } from "./machine-bench.mjs";

/** What a message a person has just typed is told. */
const verdict = (b, now) => { const v = forTyped(machineLock(b.chat.id, "turn", null, now), true); return v && `${v.kind} ${v.state}`; };
const long = () => Date.now() + ARRIVAL_MS;
/** Another chat in a folder of its own on the machine. */
async function another(b, n) {
  const chat = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude", model: "claude-haiku-4-5-20251001", permissionMode: "bypassPermissions" });
  await b.call("PATCH", `/api/chats/${chat.id}`, { title: `Chat ${n}` });
  const folder = path.join(b.machine.home, `work-${n}`);
  fs.mkdirSync(folder);
  await b.call("POST", `/api/chats/${chat.id}/place`, { place: MACHINE, folder: b.machine.remoteOf(folder) });
  return { ...chat, send: (text) => b.call("POST", `/api/chats/${chat.id}/message`, { text }), rows: async () => (await b.call("GET", `/api/chats/${chat.id}/log`)).map((m) => m.text) };
}

test("every no comes with its reason, before anything begins there", () => withChatThere("claude", async (b) => {
  const grants = [{ grant: "all", kind: "workspace", ref: b.ws.id, name: "all", confirmed: false }];
  assert.equal(verdict(b), null);
  await b.known({ grants: [] });
  assert.equal(verdict(b), "error MACHINE_NOT_ALLOWED");
  await b.known({ grants });
  assert.equal(verdict(b), "error MACHINE_NOT_CONFIRMED");
  await b.known();
  store.saveMachine(MACHINE, { checks: { cli: { claude: { signedIn: false }, codex: { signedIn: null } } } });
  assert.equal(verdict(b), "error MACHINE_SIGNIN");
  await b.send("Build it");
  await b.waitForTruthy(async () => (await b.messages()).some((m) => m.role === "hint" && /niemand bei Claude Code angemeldet/.test(m.text)), "the reason in the history");
  await b.over();
  store.saveMachine(MACHINE, { checks: {} });
  assert.deepEqual([machineLock(b.chat.id, "oneshot"), machineLock(b.chat.id, "between"), machineLock("nobody", "turn")], [null, null, null], "what runs beside the backend is not asked");
  await b.known({ state: "stopped" });
  assert.equal(verdict(b, long()), "error MACHINE_STOPPED");
  assert.equal(machineLock(b.chat.id, "agent", { projectId: null, identifier: `~/machine-${b.copy.id}` }).code, "MACHINE_STOPPED", "an agent of the chat is asked too");
  assert.deepEqual(b.machine.frames().filter((f) => f.t === "start"), []);

  // A machine whose service crashed: it cannot say whether a process of this chat still lives.
  const box = "box00001", all = { machines: [{ id: box, name: "Box", state: "ok", maxChats: 2, grants }] };
  await b.call("PUT", "/api/machines/known", all);
  const ws = new WebSocket(`ws://127.0.0.1:${b.port}/api/machines/channel`, { headers: { "x-cbase-machine": box } });
  await new Promise((r, j) => { ws.once("open", r); ws.once("error", j); });
  const welcome = new Promise((r) => { ws.once("message", r); });
  const procs = [{ key: `${b.chat.id}:1:1`, ch: 1, purpose: "run", state: "unknown", in: "0", out: "0", err: "0", exit: null }];
  ws.send(JSON.stringify({ t: "hello", v: 1, version: "1", platform: { os: "linux", arch: "x64", name: "Linux" }, paths: "posix", can: ["node"], roots: { copies: "/c", chats: "/h", tmp: "/t" }, confirmed: [], checks: {}, boot: null, procs,
    machine: { name: "Box", maxChats: 2, grants: grants.map((g) => ({ ...g, confirmed: true })), update: null } }));
  await welcome;
  const { id } = store.createMachineCopy({ machineId: box, workspaceId: b.ws.id, kind: "folder", root: "/c/work", state: "ready" });
  const there = (chatId) => machineLock(chatId, "turn", { projectId: null, identifier: `~/machine-${id}` })?.code;
  assert.equal(there(b.chat.id), "MACHINE_LEFTOVER");
  const other = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude", model: "claude-haiku-4-5-20251001", permissionMode: "bypassPermissions" });
  assert.equal(there(other.id), undefined, "nobody else is held by it");
  await new Promise((r) => { ws.once("close", r); ws.close(); });
}, { inProcess: true }));

test("two turns at a time by default: the third waits, says for what, and begins when one is over", () => withChatThere("claude", async (b) => {
  const [second, third] = [await another(b, 2), await another(b, 3)];
  await b.send("one");
  await b.reached(1);
  await second.send("two");
  await b.reached(2);
  assert.deepEqual(holdersOf(MACHINE).sort(), [b.chat.id, second.id].sort());
  await third.send("three");
  await b.waitForTruthy(async () => (await third.rows()).some((t) => /Fake machine \(2 \w+ 2\)/.test(t)), "what it waits for");
  assert.equal(machineLock(b.chat.id, "agent"), null, "an agent of a chat takes no place");
  assert.equal(b.orders().length, 2);
  b.open(1);
  await b.reached(3);
  assert.equal(b.orders()[2].text.includes("three"), true);
  b.open(2); b.open(3);
  await b.over();
}, { inProcess: true }));

test("another number of places lets a turn begin that waits", () => withChatThere("claude", async (b) => {
  await b.known({ maxChats: 1 });
  const second = await another(b, 2);
  await b.send("one");
  await b.reached(1);
  await second.send("two");
  await b.waitForTruthy(() => store.getPendingResume(second.id)?.reason === "machine", "it waits");
  await b.known({ maxChats: 2 });
  await b.reached(2);
  b.open(1); b.open(2);
  await b.over();
}, { inProcess: true }));

test("a version of cbase the machine is about to take goes first", () => withChatThere("claude", async (b) => {
  const says = { name: "MacBook", maxChats: 2, grants: [{ grant: "all", kind: "workspace", ref: b.ws.id, name: "all", confirmed: true }] };
  b.machine.says({ ...says, update: "0.19.1" });
  await b.machine.restart();
  await b.waitForTruthy(() => verdict(b, long()) === "wait update", "it says so");
  await b.send("Build it");
  await b.waitForTruthy(() => store.getPendingResume(b.chat.id)?.reason === "machine", "it waits");
  b.machine.says({ ...says, update: null });
  await b.machine.restart();
  await b.reached(1);
  b.open(1);
  await b.over();
}, { inProcess: true }));

test("another account on the machine: what this server knows of limits says nothing about its turns", () => withChatThere("claude", async (b) => {
  const home = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = path.join(b.root, "signed-in");
  try {
    fs.mkdirSync(process.env.CLAUDE_CONFIG_DIR);
    const chat = store.getChat(b.chat.id);
    const there = (account) => { store.saveMachine(MACHINE, { checks: { cli: { claude: { signedIn: true, account, org: "team" } } } }); return accountHere(MACHINE, "claude"); };
    assert.equal(there("a@example.com"), "", "nobody is signed in here");
    fs.writeFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, ".claude.json"), JSON.stringify({ oauthAccount: { accountUuid: "1", emailAddress: "A@example.com", organizationUuid: "team" } }));
    assert.deepEqual([there("a@example.com"), there("b@example.com"), there(null)], ["claude", "", ""]);
    store.setSetting("credit_gate", "1");
    const real = globalThis.fetch;
    const asked = mock.method(globalThis, "fetch", async () => { throw new Error("nobody asks"); });
    process.env.CLAUDE_CODE_OAUTH_TOKEN = "of nobody"; // so that somebody would ask
    try {
      assert.equal(await creditGateHolds(chat, "x"), false);
      assert.deepEqual(await limitWindowsFor("claude", chat), []);
      assert.equal(asked.mock.callCount(), 0);
      // The account here is at its limit, then free again: neither says anything about an agent there. One on this server is held and let go by it.
      const at = (utilization) => asked.mock.mockImplementation(async (url, o) => {
        if (!String(url).includes("anthropic")) return real(url, o);
        const w = { utilization, resets_at: new Date(Date.now() + 3_600_000).toISOString() };
        return new Response(JSON.stringify({ five_hour: w, seven_day: w }), { status: 200 });
      });
      at(100);
      const here = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude", model: chat.model });
      const identifier = `~/machine-${b.copy.id}`;
      const starts = async (chatId, more = {}) => (await startGateVerdict({ provider: "claude", model: chat.model, chatId, purpose: "agent", ...more })).ok;
      const free = (more = {}) => limitFreeByMeasurement({ provider: "claude", model: chat.model, measured: true, since: 1, ...more });
      await fetchUsageLimits({ force: true });
      assert.deepEqual([await starts(here.id), await starts(chat.id), await starts(chat.id, { identifier }), await starts(here.id, { identifier }), await starts(chat.id, { here: true })], [false, true, true, true, false]);
      at(1);
      await fetchUsageLimits({ force: true });
      assert.deepEqual([await free(), await free({ account: `claude@${MACHINE}` })], [true, false]);
    } finally { asked.mock.restore(); delete process.env.CLAUDE_CODE_OAUTH_TOKEN; }
  } finally { store.setSetting("credit_gate", "0"); if (home === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = home; }
}, { inProcess: true }));

test("a server that has just started waits for the machine, later it says at once that it is not there", () => withChatThere("claude", async (b) => {
  b.wire.cut();
  await b.waitForTruthy(() => verdict(b, long()) === "error MACHINE_OFFLINE", "the machine is away");
  machinesExpected(long());
  assert.equal(verdict(b, long() + 1000), "wait MACHINE_OFFLINE", "counted from the start of the server");
  machinesExpected();
  assert.equal(verdict(b), "wait MACHINE_OFFLINE");
  assert.equal(machineLock(b.chat.id, "agent", null, long() + 60_000).kind, "wait", "what works beside a turn has time");
  await b.send("Build it");
  await b.waitForTruthy(() => store.getPendingResume(b.chat.id)?.reason === "machine", "it waits");
  assert.ok(store.getPendingResume(b.chat.id).dueAt <= long(), "not longer than that");
  b.wire.mend();
  await b.reached(1);
  b.open(1);
  await b.over();
}, { inProcess: true }));
