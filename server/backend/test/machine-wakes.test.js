// What begins a turn by itself while the machine of its chat is away or has no place: it waits, and begins
// once when it can. Only what a person has just typed is answered at once.
//
// SABOTAGE (each seen red; what never comes hangs):
//   machines/gate.js answers "error" to everything while the machine is away → "… whatever wakes it", "… after a usage limit", "a workflow …"
//   runs/project-lock.js `forTyped` always the first → "what a person types"
//   machines/gate.js `machineWoken` only rows with the reason "machine" → "… after a usage limit"
//   runs/queue.js without `parked` for a machine → "… whatever wakes it" (the other chat is told "delivered")
//   providers/monitor-runtime.js without `stands` → "the time limit of a monitor" (it is over while the machine is away); without the clock at "there" →
//   "… and strikes behind it" (hangs)
//   machines/gate.js without `wakeAtRunEnds` → "one place, three chats", "… a new server"
//   machines/gate.js `waitsOn` with the row of the chat (store.chatInstance) instead of its place → "a workflow an agent starts …" (hangs);
//   the same in machines/place.js `machineOf`, in machines/routes.js `machineRunNow`, in machines/belongings.js `worksThere` (hangs) → the same test
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { mock } from "node:test";
import { sendToChat } from "../electron/server/communication/target-chat.js";
import { machineOnline } from "../electron/server/machines/channel.js";
import { machineWoken, machinesExpected } from "../electron/server/machines/gate.js";
import { machineNameOf } from "../electron/server/machines/place.js";
import { machineRunNow } from "../electron/server/machines/routes.js";
import { fireAutoContinue } from "../electron/server/runs/auto-continue.js";
import { liveMonitors } from "../electron/server/runs/monitors.js";
import { deliverUserPrompt } from "../electron/server/runs/queue.js";
import { machineMirror } from "../electron/server/runs/session-location.js";
import * as store from "../electron/server/store.js";
import { MACHINE, withChatThere } from "./machine-bench.mjs";

const away = async (b) => { machinesExpected(0); b.wire.cut(); await b.waitForTruthy(() => !machineOnline(MACHINE), "the machine is away"); };
const back = async (b) => { b.wire.mend(); await b.waitForTruthy(() => machineOnline(MACHINE), "the machine is back"); };
const LIMIT = 7_654_321; // of a monitor, in ms: no other clock has it
const row = (id) => store.getPendingResume(id);
/** Another chat in a folder of its own on the machine. */
async function another(b, n) {
  const chat = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude", model: "claude-haiku-4-5-20251001", permissionMode: "bypassPermissions" });
  const folder = path.join(b.machine.home, `work-${n}`);
  fs.mkdirSync(folder);
  await b.call("POST", `/api/chats/${chat.id}/place`, { place: MACHINE, folder: b.machine.remoteOf(folder) });
  return { id: chat.id, send: (text) => b.call("POST", `/api/chats/${chat.id}/message`, { text }) };
}

for (const provider of ["claude", "codex"]) {
  test(`${provider}: whatever wakes it while the machine is away is there when the machine is back, once`, () => withChatThere(provider, async (b) => {
    for (const n of [1, 2, 3, 4, 5]) b.open(n);
    await b.send("Hello");
    await b.over();
    await away(b);
    const wake = (text, cause) => deliverUserPrompt(store.getChat(b.chat.id), { prompt: text, display: text, cause, silent: cause === "wakeup" });
    assert.equal(wake("IT-IS-TIME", "wakeup").parked, true);
    assert.equal(row(b.chat.id).evidence, "MACHINE_OFFLINE");
    wake("THE-BUILD-IS-DONE", "agent");
    wake("EVERY-MORNING", "schedule");
    const child = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude", model: "claude-haiku-4-5-20251001" });
    store.updateChat(child.id, { parentChatId: b.chat.id });
    const told = await sendToChat({ from: store.getChat(child.id), role: "coding", chatId: b.chat.id, text: "THE-CHILD-IS-DONE" });
    assert.deepEqual([told.status, told.body.state], [200, "parked"]);
    await back(b);
    await b.waitForTruthy(() => b.orders().length === 5, "all four");
    await b.over();
    const texts = b.orders().map((o) => o.text);
    for (const word of ["IT-IS-TIME", "THE-BUILD-IS-DONE", "EVERY-MORNING", "THE-CHILD-IS-DONE"]) assert.equal(texts.filter((t) => t.includes(word)).length, 1, word);
    assert.equal(row(b.chat.id), null);
  }, { inProcess: true }));

  test(`${provider}: what goes on after a usage limit waits for the machine and stays what it is`, () => withChatThere(provider, async (b) => {
    await b.send("LIMITED Build it");
    await b.said("part 1.1");
    b.open(1);
    const { reason } = await b.waitForTruthy(() => row(b.chat.id), "it waits for the limit");
    await b.over();
    await away(b);
    assert.equal((await fireAutoContinue(b.chat.id, { manual: true })).reason, "machine");
    assert.equal(row(b.chat.id).reason, reason, "still the limit");
    mock.timers.enable({ apis: ["Date"], now: Date.now() + 2 * 3_600_000 });
    try {
      assert.equal(machineWoken(MACHINE), 1, "whoever asks for those that wait for this machine finds it");
      await back(b);
      await b.reached(2);
    } finally { mock.timers.reset(); }
    assert.match(b.orders()[1].text, /source="turn-limited"/);
    b.open(2);
    await b.over();
    assert.deepEqual([b.orders().length, row(b.chat.id)], [2, null]);
  }, { inProcess: true }));
}

for (const provider of ["claude", "codex"]) test(`${provider}: the time limit of a monitor stands while its machine is away, and strikes behind it`, () => withChatThere(provider, async (b) => {
  const monitor = (args) => ({ server: "cbase", tool: "cbase_monitor", args: { report: "end", timeout_ms: LIMIT, ...args } });
  for (const n of [1, 2, 3]) b.open(n);
  const real = globalThis.setTimeout;
  const clocks = []; // of the two monitors: they strike when the test says so
  mock.method(globalThis, "setTimeout", (fn, ms, ...more) => {
    if (ms > LIMIT || ms <= LIMIT - 1_000_000) return real(fn, ms, ...more);
    const t = real(() => {}, 0);
    clocks.push({ fn, t });
    return t;
  });
  const cleared = mock.method(globalThis, "clearTimeout");
  const living = () => clocks.filter(({ t }) => !cleared.mock.calls.some((c) => c.arguments[0] === t));
  try {
    await b.send(`USE-TOOLS ${JSON.stringify([monitor({ command: "until [ -f go ]; do sleep 0.05; done; echo BUILD-DONE", description: "the build" }), monitor({ command: "until [ -f never ]; do sleep 0.05; done", description: "the other" })])}`);
    await b.waitForTruthy(() => liveMonitors(b.chat.id).length === 2, "both watch");
    await b.over();
    assert.equal(living().length, 2);
    await away(b);
    assert.equal(living().length, 0, "nobody can hear them: no clock runs");
    fs.writeFileSync(path.join(b.folder, "go"), "");
    await back(b);
    await b.waitForTruthy(() => b.orders().length === 2, "the report");
    assert.match(b.orders()[1].text, /BUILD-DONE/);
    await b.waitForTruthy(() => living().length === 1, "the clock of the other runs again");
    living()[0].fn();
    await b.waitForTruthy(() => b.orders().length === 3, "its limit has struck");
    assert.match(b.orders()[2].text, /the other/);
    await b.over();
  } finally { mock.restoreAll(); }
}, { inProcess: true }));

test("a workflow that begins while the machine is away goes through its steps when it is back", () => withChatThere("claude", async (b) => {
  await away(b);
  const flow = await b.call("POST", `/api/workspaces/${b.ws.id}/workflows`, { name: "Two steps", graph: {
    nodes: [{ id: "s", type: "start", title: "Start" }, { id: "one", type: "instruction", title: "One", text: "STEP-ONE" }, { id: "two", type: "instruction", title: "Two", text: "STEP-TWO" }, { id: "e", type: "end", title: "End" }],
    edges: [{ from: "s", to: "one" }, { from: "one", to: "two" }, { from: "two", to: "e" }] } });
  await b.call("PUT", `/api/workspaces/${b.ws.id}/workflows/${flow.id}`, { run: { doneAll: false }, lock: { scope: "off" } });
  await b.call("POST", `/api/chats/${b.chat.id}/workflow`, { workflowId: flow.id, input: "Go" });
  await b.waitForTruthy(() => row(b.chat.id)?.reason === "machine", "its first step waits");
  assert.equal(store.getWorkflowRun(b.chat.id).status, "running");
  await back(b);
  b.open(1); b.open(2);
  await b.waitForTruthy(() => store.getWorkflowRun(b.chat.id)?.endedAt, "it is through");
  assert.deepEqual([b.orders().length, store.getWorkflowRun(b.chat.id).status], [2, "done"]);
}, { inProcess: true }));

test("a workflow an agent starts in the background works in a chat of its own, which waits for the place the agent holds and begins when that is free", () => withChatThere("claude", async (b) => {
  await b.known({ maxChats: 1 });
  const flow = await b.call("POST", `/api/workspaces/${b.ws.id}/workflows`, { name: "One step", graph: {
    nodes: [{ id: "s", type: "start", title: "Start" }, { id: "one", type: "instruction", title: "One", text: "STEP-ONE" }, { id: "e", type: "end", title: "End" }], edges: [{ from: "s", to: "one" }, { from: "one", to: "e" }] } });
  await b.call("PUT", `/api/workspaces/${b.ws.id}/workflows/${flow.id}`, { run: { doneAll: false }, lock: { scope: "off" } });
  await b.send(`Please run /workflow:one-step in the background\nUSE-TOOLS ${JSON.stringify([{ server: "cbase", tool: "cbase_workflow_start", args: { workflow: "one-step", input: "Go", background: true } }])}`);
  const { chatId } = await b.waitForTruthy(() => store.listPendingResumes().find((r) => r.reason === "machine" && r.chatId !== b.chat.id), "its step waits for the place");
  assert.deepEqual([b.orders().length, machineNameOf(chatId), machineRunNow(chatId)?.reachable], [1, "Fake machine", true], "it is known to work there, also by who writes to it and by who opens it");
  b.open(1); b.open(2);
  await b.waitForTruthy(() => store.getWorkflowRun(chatId)?.endedAt, "it is through");
  assert.deepEqual([store.getWorkflowRun(chatId).status, b.orders()[1].cwd], ["done", b.folder]);
  await b.waitForTruthy(() => JSON.parse(fs.readFileSync(path.join(machineMirror(MACHINE, "chats"), `${chatId}.json`), "utf8")).session === "home", "its session is home");
  await b.reached(3);
  assert.match(b.orders()[2].text, /completed<\/summary>/);
  b.open(3);
  await b.over();
}, { inProcess: true }));

test("what a person types while the machine is away is answered at once, and nothing of it waits", () => withChatThere("claude", async (b) => {
  await away(b);
  await b.send("Build it");
  await b.waitForTruthy(async () => (await b.messages()).some((m) => m.role === "hint" && m.text === "Fake machine ist nicht verbunden."), "the reason");
  assert.equal(row(b.chat.id), null);
  await back(b);
  b.open(1);
  await b.send("Now");
  await b.over();
  await b.waitForTruthy(() => b.orders().length === 1, "the second message");
  assert.match(b.orders()[0].text, /Now$/);
}, { inProcess: true }));

test("one place, three chats: the end of the second lets the third begin", () => withChatThere("claude", async (b) => {
  await b.known({ maxChats: 1 });
  const [second, third] = [await another(b, 2), await another(b, 3)];
  await b.send("one");
  await b.reached(1);
  await second.send("two");
  await third.send("three");
  await b.waitForTruthy(() => row(second.id)?.evidence === "places" && row(third.id)?.evidence === "places", "both wait");
  for (const n of [1, 2, 3]) { b.open(n); await b.reached(n); }
  assert.deepEqual(b.orders().map((o) => /one|two|three/.exec(o.text.slice(-20))[0]), ["one", "two", "three"]);
  await b.over();
}, { inProcess: true }));

test("a chat that waits for a place begins behind the turn a new server found again", () => withChatThere("claude", async (b) => {
  await b.known({ maxChats: 1 });
  await b.send("one");
  await b.reached(1);
  const second = await another(b, 2);
  await second.send("two");
  await b.waitForTruthy(() => b.query("SELECT 1 FROM pending_resumes WHERE chat_id = ? AND evidence = 'places'", second.id).length, "it waits");
  await b.crash();
  b.open(1);
  await b.reached(2);
  b.open(2);
  await b.over();
}));
