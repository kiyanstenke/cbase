// The wakeup for scheduled jobs (schedule-wakeup.js, the tick in index.js).
//   (1) a start that fails keeps the occurrence and is tried again after 1, 2, 4 … ticks, one start at a time; after TRIES it ends
//   (2) a start that succeeded drops it, but not one the container reported meanwhile; a running container, a locked user and an
//       occurrence far ahead start nothing
//   (3) the REAL gateway (gateway-harness.mjs): docker cannot start the container, later it can — the job's container runs then
// COUNTER-TESTS (each red): drop the occurrence before the start, as it was ⇒ (1), (3) · `t.pause = 0` ⇒ (1) · no `starting` ⇒ (1) · the count
// forgotten while the container is seen running ⇒ (1) · the count kept for another `nextAt` ⇒ (1) ·
// `last` never ⇒ (1) · drop without comparing `nextAt` ⇒ (2).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { prepareSetup } from "./gateway-harness.mjs";
import { TRIES, WAKEUP_LEAD_TIME_MS, scheduleWakeup } from "./schedule-wakeup.js";

const turn = () => new Promise((r) => setImmediate(r));
function setup(at) {
  const s = { at: new Map(Object.entries(at)), starts: [], errors: [], locked: new Set(), answer: () => Promise.resolve() };
  s.tick = scheduleWakeup({
    occurrences: () => [...s.at].map(([userId, nextAt]) => ({ userId, nextAt })), drop: (id) => s.at.delete(id), mayStart: (id) => !s.locked.has(id),
    start: (id) => { s.starts.push(id); return s.answer(id); }, now: () => 1_000_000, log: { log() {}, error: (...a) => s.errors.push(a.join(" ")) },
  });
  return s;
}

test("(1) a failed start keeps the occurrence and is tried again, ever more rarely, and not for ever", async () => {
  const s = setup({ u: 999_000 });
  s.answer = () => Promise.reject(new Error("no space left on device"));
  const at = [];
  for (let i = 0; i < 200; i++) {
    const before = s.starts.length;
    s.tick(new Set());
    if (s.starts.length > before) at.push(i);
    await turn();
    if (at.length < TRIES) assert.ok(s.at.has("u"), `kept after tick ${i}`);
  }
  assert.deepEqual(at, [0, 1, 3, 7, 15, 31, 63]);
  assert.ok(!s.at.has("u"), "given up");
  assert.match(s.errors.at(-1), /no space left on device.*given up/);

  // A container that comes up, runs for two ticks without answering and falls again: counted like any other failed start.
  const falling = setup({ u: 999_000 }), begun = [];
  let up = false, fall;
  falling.answer = () => { up = true; return new Promise((_, reject) => { fall = () => { up = false; reject(new Error("not ready")); }; }); };
  for (let i = 0; i < 400; i++) {
    const before = falling.starts.length;
    falling.tick(new Set(up ? ["u"] : []));
    if (falling.starts.length > before) begun.push(i);
    await turn();
    if (up && i > begun.at(-1)) fall();
    await turn();
  }
  assert.equal(begun.length, TRIES);
  assert.ok(begun.every((at, i) => i < 2 || at - begun[i - 1] > begun[i - 1] - begun[i - 2]), `ever more rarely: ${begun}`);
  assert.ok(!falling.at.has("u"), "given up");

  // Another occurrence is counted anew.
  const other = setup({ u: 999_000 });
  other.answer = () => Promise.reject(new Error("no"));
  for (let i = 0; i < 2; i++) { other.tick(new Set()); await turn(); }
  assert.equal(other.starts.length, 2, "the next tick would be a pause");
  other.at.set("u", 999_500);
  other.tick(new Set());
  assert.equal(other.starts.length, 3);

  // One start at a time, however long it takes.
  const slow = setup({ u: 999_000 });
  slow.answer = () => new Promise(() => {});
  for (let i = 0; i < 5; i++) { slow.tick(new Set()); await turn(); }
  assert.equal(slow.starts.length, 1);
});

test("(2) after a start the container reports for itself; nothing is started that need not be", async () => {
  const s = setup({ u: 999_000, soon: 1_000_000 + WAKEUP_LEAD_TIME_MS, far: 1_000_001 + WAKEUP_LEAD_TIME_MS, awake: 999_000, locked: 999_000 });
  s.locked.add("locked");
  s.answer = async (id) => { if (id === "soon") s.at.set("soon", 5_000_000); };
  s.tick(new Set(["awake"]));
  await turn();
  assert.deepEqual(s.starts, ["u", "soon"]);
  assert.deepEqual([...s.at.keys()], ["soon", "far", "awake", "locked"], "dropped after the start");
  assert.equal(s.at.get("soon"), 5_000_000, "the one reported meanwhile stays");
});

test("(3) the real gateway starts the container once docker can again", async () => {
  const gw = await prepareSetup({ env: { GW_TICK_MS: "50" } });
  try {
    const U = gw.users.createUser({ username: "ute", password: "correct-123" });
    gw.users.setScheduleOccurrence(U.id, Date.now() - 1_000);
    gw.marker("run-fails");
    gw.container(`cbase-u-${U.id}`, { gone: true });
    const started = () => fs.existsSync(path.join(gw.state, `gone-cbase-u-${U.id}`)) === false;
    await gw.start();
    assert.ok(await gw.waitForLog(new RegExp(`Schedule wakeup ${U.id} The environment could not be started`)), gw.log());
    assert.ok(gw.users.getScheduleOccurrence(U.id) > 0, "the occurrence is still known");
    assert.ok(!started());
    fs.rmSync(path.join(gw.state, "run-fails"));
    assert.ok(await gw.waitUntil(() => started() && gw.users.getScheduleOccurrence(U.id) === 0), gw.log());
  } finally { await gw.end(); }
});
