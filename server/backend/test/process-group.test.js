// The end of a process group (runtime/process-group.js): KILL is sent until the group is empty.
//
// On macOS a KILL to a group can miss a child that is forked in that very moment (152 of 467 tries with a shell that forks all the time).
// Sent once, that child stayed for good and `endGroup` never came back. Here the first KILL reaches nobody.
// Counter-test: a `groupGone` that sends it once ⇒ red ("asked only once"), told by counted looks, not by time.
//
// Run:  node --test --test-reporter=tap server/backend/test/process-group.test.js
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import test from "node:test";
import { endGroup, trackGroup } from "../electron/server/runtime/process-group.js";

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
