// A new version of cbase for the service on a machine: it is taken while nothing works there, so new turns wait for it — but never for something that
// may go on for hours, and a monitor that never ends stands still for it.
//
// SABOTAGE (each seen red; what never comes hangs):
//   machines/update.js: `long` always false → "a build it watches"; without `look` → "a persistent monitor", "a version that is not taken"
//   machines/update.js HOLD_MS without an end → "not longer than"; without the timer → "a version that is not taken" (hangs)
//   machines/update.js without `goOn` in `arrived` → "a persistent monitor" (hangs)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test, { mock } from "node:test";
import { waitingUpdate, workOn } from "../electron/server/machines/channel.js";
import { machineLock } from "../electron/server/machines/gate.js";
import { HOLD_MS, PAUSE_MS } from "../electron/server/machines/update.js";
import { closeMonitors, liveMonitors } from "../electron/server/runs/monitors.js";
import { deliverUserPrompt } from "../electron/server/runs/queue.js";
import * as store from "../electron/server/store.js";
import { MACHINE, withChatThere } from "./machine-bench.mjs";

const row = (id) => store.getPendingResume(id);
const cbase = (tool, args) => `USE-TOOLS ${JSON.stringify([{ server: "cbase", tool, args }])}`;
const says = (b, update) => ({ name: "MacBook", maxChats: 2, grants: [{ grant: "all", kind: "workspace", ref: b.ws.id, name: "all", confirmed: true }], update });
const verdict = (b, now) => machineLock(b.chat.id, "turn", null, now)?.state ?? null;
const works = () => workOn(MACHINE).map((p) => p.purpose);
/** A turn that starts a monitor of the chat and is over again. */
async function watching(b, args) {
  await b.send(cbase("cbase_monitor", { command: "until [ -f go ]; do sleep 0.05; done; echo SOMETHING; until [ -f end ]; do sleep 0.05; done", description: "the watch", ...args }));
  await b.answered("cbase_monitor");
  b.open(1);
  await b.over();
  await b.waitForTruthy(() => works().join() === "tool", "only the monitor works there");
}

for (const provider of ["claude", "codex"]) test(`${provider}: a persistent monitor stands still for a new version and works again behind it`, () => withChatThere(provider, async (b) => {
  await watching(b, { report: "rows", persistent: true });
  const [{ taskId }] = liveMonitors(b.chat.id);
  b.machine.tells(says(b, "0.19.1"));
  await b.waitForTruthy(() => waitingUpdate(MACHINE) && works().length === 0, "nothing works there any more, so the service takes it");
  assert.equal(verdict(b), "update", "a turn waits for that");
  assert.deepEqual(liveMonitors(b.chat.id).map((m) => [m.taskId, m.resuming]), [[taskId, true]], "it is still the chat's");
  deliverUserPrompt(store.getChat(b.chat.id), { prompt: "MEANWHILE", display: "MEANWHILE", cause: "agent" });
  assert.equal(row(b.chat.id).evidence, "update");
  b.machine.says(says(b, null));
  await b.machine.restart(); // as the service does it
  await b.reached(2);
  assert.match(b.orders()[1].text, /MEANWHILE/);
  await b.waitForTruthy(() => works().includes("tool"), "it works again");
  assert.deepEqual(liveMonitors(b.chat.id).map((m) => [m.taskId, Boolean(m.resuming)]), [[taskId, false]]);
  b.open(2);
  await b.over();
  closeMonitors(b.chat.id);
}, { inProcess: true }));

test("a version that is not taken: the monitor works again after a while, and turns begin", () => withChatThere("claude", async (b) => {
  await watching(b, { report: "rows", persistent: true });
  const real = globalThis.setTimeout;
  let fire = null; // the clock of the pause
  mock.method(globalThis, "setTimeout", (fn, ms, ...more) => { if (ms === PAUSE_MS && !fire) { fire = fn; return real(() => {}, 0); } return real(fn, ms, ...more); });
  try {
    b.machine.tells(says(b, "0.19.1"));
    await b.waitForTruthy(() => fire && works().length === 0, "it stands still");
  } finally { mock.restoreAll(); }
  assert.equal(verdict(b), "update");
  fire();
  await b.waitForTruthy(() => works().join() === "tool", "it works again");
  assert.equal(verdict(b), null);
  closeMonitors(b.chat.id);
}, { inProcess: true }));

test("a build it watches may take hours: the version waits, not the chats", () => withChatThere("claude", async (b) => {
  await watching(b, { report: "end", timeout_ms: 3_600_000 });
  b.machine.tells(says(b, "0.19.1"));
  await b.waitForTruthy(() => waitingUpdate(MACHINE), "a version is ready");
  assert.equal(verdict(b), null);
  fs.writeFileSync(path.join(b.folder, "go"), "");
  b.open(2);
  fs.writeFileSync(path.join(b.folder, "end"), "");
  await b.waitForTruthy(() => works().length === 0, "the build is through");
  assert.equal(verdict(b), "update", "now nothing stands in its way");
  assert.equal(row(b.chat.id)?.evidence, "update", "its report waits for that moment");
  b.machine.says(says(b, null));
  await b.machine.restart();
  await b.reached(2);
  await b.over();
}, { inProcess: true }));

test("turns wait for a version not longer than a while", () => withChatThere("claude", async (b) => {
  b.machine.tells(says(b, "0.19.1"));
  await b.waitForTruthy(() => waitingUpdate(MACHINE), "a version is ready");
  const now = Date.now();
  assert.deepEqual([verdict(b, now), verdict(b, now + HOLD_MS - 1), verdict(b, now + HOLD_MS)], ["update", "update", null]);
}, { inProcess: true }));
