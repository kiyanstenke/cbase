// The start script of the streamed browsers (server/backend/cbase-display-run) with `--cdp-pipe` — the real script, with a stand-in for
// Xvfb and openbox on the PATH, so it runs everywhere.
//
//   (1) `--cdp-pipe`: the program reads on descriptor 3 what comes in on the script's stdin and writes on 4 what goes out on its stdout;
//       its own stdin and stdout are empty, so what it prints does not get between the messages. Its exit code is the script's.
//   (2) The end reaches both sides: a closed stdin is the end of descriptor 3, a closed 4 the end of stdout, although script, Xvfb and
//       openbox still run.
//   (3) Without the switch as before: stdin and stdout are the program's (an MCP server), `--display-file` names the display.
//   (4) Nothing else comes out on stdout, the announcement of the display stands on stderr.
//
// Sabotages (each red): `3<&3 4>&4` without `</dev/null >/dev/null` (1); the shell keeps its descriptors (2); `pipe=1` always (3);
// the announcement without `>&2`, openbox with the script's stdout (4).
// Run:  node --test --test-reporter=tap server/backend/test/cbase-display-run.test.js
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("../cbase-display-run", import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-display-run-"));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const bin = path.join(root, "bin");
fs.mkdirSync(bin);
const program = (name, text) => { const p = path.join(bin, name); fs.writeFileSync(p, text, { mode: 0o755 }); return p; };
program("Xvfb", "#!/bin/sh\necho 47 >&5\nexec sleep 600\n");
program("openbox", "#!/bin/sh\necho openbox-was-here\nexec sleep 600\n");

function run(args) {
  const p = spawn("sh", [SCRIPT, ...args], { stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}` } });
  const got = { out: "", err: "" };
  p.stdout.on("data", (d) => { got.out += d; });
  p.stderr.on("data", (d) => { got.err += d; });
  const code = new Promise((r) => p.on("exit", r));
  const outEnd = new Promise((r) => p.stdout.on("end", r));
  return { p, got, code, outEnd };
}

// Echoes descriptor 3 on 4 and ends with 7 at its end; prints where it must not matter.
const ECHO = program("echo-34.mjs", `import fs from "node:fs";
console.log("printed by the program");
if (fs.readFileSync(0, "utf8") !== "") process.exit(9);
fs.writeSync(4, "display=" + process.env.DISPLAY + "\\0");
fs.createReadStream(null, { fd: 3 }).on("data", (d) => fs.writeSync(4, d)).on("end", () => fs.closeSync(4));
process.on("SIGTERM", () => process.exit(7));
setInterval(() => {}, 1000);
`);

test("(1)(2)(4) --cdp-pipe: stdin and stdout are the program's descriptors 3 and 4, nothing else gets in between, the end passes", async () => {
  const r = run(["--cdp-pipe", process.execPath, ECHO]);
  r.p.stdin.write("one\0two\0");
  await new Promise((done) => { const see = () => { if (r.got.out.endsWith("two\0")) done(); }; r.p.stdout.on("data", see); r.p.once("exit", done); see(); });
  assert.equal(r.got.out, "display=:47\0one\0two\0");
  assert.match(r.got.err, /^cbase-display :47$/m);
  r.p.stdin.end();
  await r.outEnd; // the program saw the end of its input and closed 4; nobody else holds the stream, though all still run
  assert.equal(r.p.exitCode, null);
  r.p.kill("SIGTERM");
  assert.equal(await r.code, 7, "the signal is passed on; the program's exit code is the script's");
  assert.equal(r.got.out, "display=:47\0one\0two\0");
});

test("(3) without --cdp-pipe the program keeps stdin and stdout, --display-file carries the display", async () => {
  const file = path.join(root, "profile", "cbase-display");
  const cat = program("cat-01.mjs", `import fs from "node:fs"; process.stdout.write(fs.readFileSync(process.argv[2], "utf8") + fs.readFileSync(0, "utf8"));\n`);
  const r = run(["--display-file", file, process.execPath, cat, file]);
  r.p.stdin.end("a question");
  assert.equal(await r.code, 0);
  await r.outEnd;
  assert.equal(r.got.out, ":47\na question");
  assert.equal(fs.existsSync(file), false, "removed at the end");
});
