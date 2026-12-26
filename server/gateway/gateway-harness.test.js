// The harness that starts the real gateway for the tests (gateway-harness.mjs) leaves none behind: one whose test process is killed goes, too.
// Sabotage, seen red: without `--import WITH_ITS_PARENT` in `start()` the gateway runs on.
//
// Run:  node --test server/gateway/gateway-harness.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";

test("a gateway goes with the test process that started it", { timeout: 45_000 }, async (t) => {
  const lib = new URL("./gateway-harness.mjs", import.meta.url).href;
  const starts = `import { prepareSetup } from ${JSON.stringify(lib)}; const gw = await prepareSetup(); await gw.start(); console.log(JSON.stringify({ pid: gw.pid(), tmp: gw.tmp }));`;
  const runner = spawn(process.execPath, ["--input-type=module", "-e", starts], { stdio: ["ignore", "pipe", "ignore"] });
  let pid = 0, tmp = "";
  const alive = () => { try { process.kill(pid, 0); return true; } catch { return false; } };
  t.after(() => {
    if (pid && alive()) process.kill(pid, "SIGKILL");
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  });
  let said = "";
  runner.stdout.setEncoding("utf8").on("data", (text) => { said += text; });
  while (!said.includes("\n")) await Promise.race([once(runner.stdout, "data"), once(runner, "exit").then(() => { throw new Error("the gateway did not start"); })]);
  ({ pid, tmp } = JSON.parse(said));
  assert.ok(alive());
  runner.kill("SIGKILL");
  while (alive()) await new Promise((r) => setTimeout(r, 20));
});
