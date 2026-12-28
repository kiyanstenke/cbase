// The end of a process group (runtime/process-group.js): KILL is sent until the group is empty. And the clean-up of the tests
// (agent-harness.mjs, process-group.mjs `isAnother`): a number handed out again is left alone. Counter-test: without `isAnother` ⇒ red.
//
// On macOS a KILL to a group can miss a child that is forked in that very moment (152 of 467 tries with a shell that forks all the time).
// Sent once, that child stayed for good and `endGroup` never came back. Here the first KILL reaches nobody.
// Counter-test: a `groupGone` that sends it once ⇒ red ("asked only once"), told by counted looks, not by time.
// The same for `killGroup`, which every other place uses that ends a group at once: nobody else sends a KILL to one (read from the sources).
//
// Run:  node --test --test-reporter=tap server/backend/test/process-group.test.js
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { endChildrenAndWait } from "./agent-harness.mjs";
import { endGroup, killGroup, trackGroup } from "../electron/server/runtime/process-group.js";
import { endGroup as endShell } from "../electron/server/providers/tool-runtime.js";
import { processAlive } from "./process-group.mjs";

test("a KILL that missed somebody is sent again until the group is empty", async (t) => {
  const proc = trackGroup(spawn("/bin/sh", ["-c", "trap '' TERM; echo up; sleep 3600 & wait"], { detached: true, stdio: ["ignore", "pipe", "ignore"] }));
  const pgid = proc.pid, real = process.kill;
  t.after(() => { process.kill = real; try { real.call(process, -pgid, "SIGKILL"); } catch { /* gone */ } });
  await new Promise((r) => proc.stdout.once("data", r)); // the trap stands
  const awake = setInterval(() => {}, 1_000); // the looks of `endGroup` keep no process alive; nothing waits for this one
  t.after(() => clearInterval(awake));
  let kills = 0, looks = 0;
  const once = new Promise((_, no) => {
    process.kill = (pid, sig) => {
      if (pid !== -pgid) return real.call(process, pid, sig);
      if (sig === "SIGKILL" && ++kills === 1) return true; // it reaches nobody
      if (sig === 0 && kills === 1 && ++looks > 20) no(new Error("asked only once"));
      return real.call(process, pid, sig);
    };
  });
  await Promise.race([endGroup(proc, { graceMs: 0 }), once]);
  assert.ok(kills > 1, String(kills));
  assert.throws(() => real.call(process, -pgid, 0), { code: "ESRCH" });
});

for (const [name, end] of [["killGroup", (child) => killGroup(child.pid)], ["a shell of an agent (tool-runtime.js)", (child) => endShell(child)]]) test(`${name}: who was forked while the group was hit is hit again`, async (t) => {
  // The leader forks and is gone; its child is the one the first KILL did not see.
  const child = spawn("/bin/sh", ["-c", "sleep 3600 & echo $!; wait"], { detached: true, stdio: ["ignore", "pipe", "ignore"] }), pgid = child.pid, real = process.kill;
  t.after(() => { process.kill = real; try { real.call(process, -pgid, "SIGKILL"); } catch { /* gone */ } });
  const missed = Number(String(await new Promise((r) => child.stdout.once("data", r))));
  let kills = 0;
  process.kill = (pid, sig) => real.call(process, pid === -pgid && sig === "SIGKILL" && ++kills === 1 ? pgid : pid, sig);
  const over = new Promise((r) => child.once("close", r)); // its child holds the pipe: whoever asks only once waits here for ever
  end(child);
  await over;
  assert.equal(processAlive(missed), false);
});
test("a group of nobody is told, and one is never taken for this very process", () => {
  assert.deepEqual([killGroup(0), killGroup(1), killGroup(-5), killGroup(undefined)], [null, null, null, null]);
});
test("nobody sends a single KILL to a group", () => {
  const server = path.join(import.meta.dirname, "..", "electron"), files = fs.readdirSync(server, { recursive: true }).filter((f) => f.endsWith(".js"));
  const single = files.filter((f) => f !== path.join("server", "runtime", "process-group.js") && fs.readFileSync(path.join(server, f), "utf8").split("\n").some((l) => !/^\s*(\/\/|\*)/.test(l) && /process\.kill\([^)]*-[^)]*["']SIGKILL["']/.test(l)));
  assert.ok(files.length > 500);
  assert.deepEqual(single, []);
});

test("the clean-up of a test ends who it wrote down, not who has the number now", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-numbers-")), started = [];
  // Not a child of this process: the clean-up ends its own children anyway.
  const stranger = () => {
    const pid = Number(execFileSync("/bin/sh", ["-c", "set -m; sleep 3600 >/dev/null 2>&1 </dev/null & echo $!"], { encoding: "utf8" }));
    started.push(pid);
    return pid;
  };
  t.after(() => { for (const pid of started) { try { process.kill(-pid, "SIGKILL"); } catch { /* gone */ } } fs.rmSync(root, { recursive: true, force: true }); });
  fs.mkdirSync(path.join(root, "pids"));
  const old = new Date(Date.now() - 60_000), enter = (name, at) => { const f = path.join(root, "pids", name); fs.writeFileSync(f, ""); if (at) fs.utimesSync(f, at, at); };
  const [mine, mineGroup, another, anotherGroup] = [stranger(), stranger(), stranger(), stranger()];
  enter(String(mine)); enter(`g${mineGroup}`);
  enter(String(another), old); enter(`g${anotherGroup}`, old); // written down a minute ago; who has the number now is younger
  await endChildrenAndWait(root);
  assert.deepEqual([mine, mineGroup, another, anotherGroup].map(processAlive), [false, false, true, true]);
});
