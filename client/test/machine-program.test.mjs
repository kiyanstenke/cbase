// One command of the service as the app starts it (client/machine/program.js), with a program of the test: its answers, its refusals, its end with everything it has started.
//
// SABOTAGE (each seen red): `detached: true` out, or only the child killed → "stopped"; the environment passed on whole → "nothing of the app"; a line that is no JSON kills
// it → "answers"; the size not asked, no KILL after the deadline (hangs) → "without end"; `error` not told apart from an answer → "a refusal"; "error" of the child not heard → "not there".
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { machineProgram } from "../machine/program.js";

/** `js`: what the program does. → run, and the folder it can write to as `process.env.HOME`. */
async function withProgram(js, run, env = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-program-"));
  const file = path.join(home, "program");
  fs.writeFileSync(path.join(home, "program.cjs"), js);
  fs.writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${home}/program.cjs" "$@"\n`, { mode: 0o755 });
  try { await run(machineProgram({ file, home, env: { ...process.env, ...env } }), home); } finally { fs.rmSync(home, { recursive: true, force: true }); }
}
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const came = async (check) => { for (;;) { const v = check(); if (v) return v; await new Promise((r) => { setImmediate(r); }); } };

test("answers come line by line, what is none is passed over, and what goes in reaches it", () => withProgram(`
  let s = ""; process.stdin.on("data", (d) => { s += d; }).on("end", () => { console.log("a warning"); console.log(JSON.stringify({ first: s })); console.log(JSON.stringify({ args: process.argv.slice(2) })); process.exitCode = 1; });
`, async (run) => {
  const lines = [];
  const r = await run(["stop", "x"], { input: "secret-placeholder", line: (x) => lines.push(x) }).over;
  assert.deepEqual(lines, [{ first: "secret-placeholder" }, { args: ["stop", "x", "--json"] }]);
  assert.deepEqual([r.last, r.code, r.error], [{ args: ["stop", "x", "--json"] }, 1, null], "an exit code is part of the answer, not a refusal");
}));

test("a refusal, a crash and a program that is not there", () => withProgram(`
  if (process.argv[2] === "refuse") { console.log(JSON.stringify({ error: "no", code: "NOT_CONFIRMED" })); process.exitCode = 1; } else if (process.argv[2] === "crash") { console.error("it broke"); process.exit(3); }
`, async (run, home) => {
  assert.deepEqual((await run(["refuse"]).over).error, { code: "NOT_CONFIRMED", text: "no" });
  assert.deepEqual((await run(["crash"]).over).error, { code: null, text: "it broke" });
  assert.equal((await run(["quiet"]).over).error, null, "a log without an entry says nothing");
  assert.equal((await machineProgram({ file: path.join(home, "missing"), home })(["x"]).over).error.code, "MISSING");
}));

test("stopped: it ends with everything it has started, also the question on the screen", () => withProgram(`
  const c = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
  console.log(JSON.stringify({ child: c.pid })); setInterval(() => {}, 1000);
`, async (run) => {
  let child = null;
  const call = run(["x"], { line: (x) => { child = x.child; } });
  await came(() => child);
  call.stop();
  assert.equal((await call.over).error.code, "CANCELLED");
  await came(() => !alive(child));
  call.stop(); // once more changes nothing
}));

test("one that talks without end is ended, and one that says nothing when only a look was wanted", () => withProgram(`
  if (process.argv[2] === "talk") { const more = () => { while (process.stdout.write("x".repeat(65536))); process.stdout.once("drain", more); }; more(); } else { if (process.argv[2] === "deaf") process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); }
`, async (run) => {
  assert.equal((await run(["talk"]).over).error.code, "TOO_LONG");
  assert.equal((await run(["sit"], { deadlineMs: 1 }).over).error.code, "SILENT");
  // One that does not hear the end either, as one that is held still, is killed: the deadline is one.
  assert.equal((await run(["deaf"], { deadlineMs: 1_500 }).over).error.code, "SILENT");
}));

test("nothing of the app goes along in the environment, and nothing that changes what a program is", () => withProgram(`console.log(JSON.stringify(Object.keys(process.env)));`, async (run, home) => {
  const { last } = await run(["x"]).over;
  for (const n of ["NODE_OPTIONS", "ELECTRON_RUN_AS_NODE", "CBASE_MACHINE_STARTER", "DYLD_INSERT_LIBRARIES", "SOME_TOKEN"]) assert.ok(!last.includes(n), n);
  assert.ok(last.includes("PATH") && last.includes("HOME"));
  assert.ok(fs.existsSync(home));
}, { NODE_OPTIONS: "--no-warnings", ELECTRON_RUN_AS_NODE: "1", CBASE_MACHINE_STARTER: "/x", DYLD_INSERT_LIBRARIES: "", SOME_TOKEN: "placeholder" }));
