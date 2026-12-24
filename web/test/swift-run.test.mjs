// The runner of the compiled Swift cases (lib/swift-run.mjs, macOS only: xcrun) leaves nothing behind.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** The case never ends and holds a pipe open: it says its process id there, and the pipe ends exactly when the case does. */
test("a case that never ends goes with the test process that waits for it", { timeout: 45_000 }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-swift-gone-")), pipe = path.join(dir, "pipe");
  execFileSync("mkfifo", [pipe]);
  const lib = new URL("./lib/swift-run.mjs", import.meta.url).href;
  const spin = `import Foundation\nlet pipe = open(${JSON.stringify(pipe)}, O_WRONLY), own = String(getpid()); write(pipe, own, own.utf8.count); while true {}`;
  const runner = spawn(process.execPath, ["--input-type=module", "-e", `import { runSwift } from ${JSON.stringify(lib)}; runSwift({}, ${JSON.stringify(spin)});`], { stdio: "ignore" });
  // A runner that ends before its case began would leave the reader below waiting for somebody to write.
  runner.once("exit", () => { try { fs.closeSync(fs.openSync(pipe, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK)); } catch { /* nobody reads any more */ } });
  const said = fs.createReadStream(pipe, "utf8"), ended = once(said, "end");
  let pid = 0;
  said.on("data", (text) => { pid = Number(text); });
  t.after(() => {
    if (pid) try { process.kill(pid, "SIGKILL"); } catch { /* gone, as it should be */ }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await Promise.race([once(said, "data"), ended]);
  assert.ok(pid > 1, "the case did not start");
  runner.kill("SIGKILL");
  await ended;
});
