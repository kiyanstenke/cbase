// The server never calculates with a machine's paths as if they were its own, and never asks which system the machine runs.
// And the watch over the backend (machine-harness.mjs `watchBackend`) sees what it is there for.
//
// SABOTAGE (each seen red): `path` instead of `pathOf` in `relIn` → "paths of a machine"; `m.platform.os === "darwin"` in store/machines.js →
// "nothing on the server"; `toRel` in files-in-copy.js or `inside` in terminal-folder.js with the rules of the server → "the code view of …";
// `isAbsolute` in runtime/fileAccess.js with them → the same; `watchBackend` without `syncBuiltinESMExports` → "the watch".
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs, { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { absIn, fileUrlOf, pathOf, pathOfFileUrl, relIn } from "../electron/server/runtime/machine-paths.js";
import * as filesThere from "../electron/server/files-in-copy.js";
import { terminalFolder } from "../electron/server/devtools/terminal-folder.js";
import { gitDiscard } from "../electron/server/git.js";
import { setMachineSeam } from "../electron/server/runtime/onMachine.js";
import { PROGRAMS } from "../electron/server/machines/protocol.js";
import { WINDOWS_HOME, watchBackend } from "./machine-harness.mjs";

const machine = (paths) => ({ kind: "machine", paths, identifier: "p/machine-x" });

test("paths of a machine follow its own rules, relative names always have /", () => {
  const win = machine("win32"), mac = machine("posix");
  assert.equal(relIn(win, "C:\\work\\shop", "C:\\work\\shop\\src\\a b.ts"), "src/a b.ts");
  assert.equal(relIn(mac, "/work/shop", "/work/shop/src/a\\b.ts"), "src/a\\b.ts", "there \\ is a letter");
  for (const [inst, root, outside] of [[win, "C:\\work\\shop", ["C:\\work\\shop2\\a", "C:\\work", "D:\\work\\shop\\a"]], [mac, "/work/shop", ["/work/shop2/a", "/work", "/"]]]) {
    assert.equal(relIn(inst, root, root), "");
    for (const o of outside) assert.equal(relIn(inst, root, o), null, o);
  }
  assert.equal(relIn(mac, "/w", "/w/..a/b"), "..a/b", "a name that only begins with two dots is inside");
  assert.equal(absIn(win, "C:\\work", "src/a.ts"), "C:\\work\\src\\a.ts");
  assert.equal(absIn(mac, "/work", "src/a.ts"), "/work/src/a.ts");
  for (const rel of ["../x", "a/../../x", "/x"]) for (const [inst, root] of [[win, "C:\\work"], [mac, "/work"]]) assert.throws(() => absIn(inst, root, rel), /Not a name below/, rel);
  assert.throws(() => absIn(win, "C:\\work", "..\\x"), /Not a name below/);
  assert.equal(fileUrlOf(win, "C:\\work\\a b\\\u00e4.ts"), "file:///C:/work/a%20b/%C3%A4.ts");
  assert.equal(pathOfFileUrl(win, "file:///C:/work/a%20b/%C3%A4.ts"), "C:\\work\\a b\\\u00e4.ts");
  assert.equal(pathOfFileUrl(mac, fileUrlOf(mac, "/work/a b/#1.ts")), "/work/a b/#1.ts");
  assert.equal(pathOf(null), path, "the server's own places keep the server's rules");
  assert.throws(() => pathOf(machine(undefined)), /did not say/);
});

/** A machine whose programs answer with what `say(frame)` returns: text, or an object of the file access. */
async function answering(say, run) {
  const starts = [];
  setMachineSeam({
    programs: PROGRAMS, tmp: () => "C:\\cbase\\tmp", refusal: () => null,
    start(_inst, frame) {
      starts.push(frame);
      const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill() {} });
      const answer = say(frame);
      child.stdin.resume();
      child.stdout.on("end", () => child.emit("close", answer === null ? 1 : 0, null));
      child.stdout.end(answer === null ? "" : typeof answer === "string" ? answer : JSON.stringify({ ok: true, ...answer }));
      return child;
    },
  });
  try { await run(starts); } finally { setMachineSeam(null); }
}

test("the code view of a folder that writes its paths differently: names with / go out, its own paths go there", () => answering((f) => {
  const [op, , first] = f.args.slice(3);
  if (f.program === "git") return f.args.includes("--show-toplevel") ? "C:/work/shop/api\n" : null;
  if (op === "list") return { entries: [{ name: "src", kind: "folder", size: 0, chain: ["deep"] }, { name: "a.txt", kind: "file", size: 1 }] };
  if (op === "stat") return { kind: "folder", size: 0, real: first };
  if (op === "search") return { results: [], files: 0 };
  if (op === "repos") return { repos: [{ rel: "", config: "" }] };
  return {};
}, async (starts) => {
  const inst = { ...machine("win32"), root: "C:\\work\\shop", workspaceId: "ws", projectId: null };
  const there = () => starts.at(-1).args.at(-1);
  const list = await filesThere.listDir(inst, inst.root, "api/lib");
  assert.equal(there(), "C:\\work\\shop\\api\\lib");
  assert.deepEqual(list.entries.map((e) => [e.path, e.chain?.[0].path]), [["api/lib/src", "api/lib/src/deep"], ["api/lib/a.txt", undefined]]);
  assert.deepEqual(await filesThere.createEntry(inst, inst.root, "api/x.txt", "file"), { ok: true, path: "api/x.txt", type: "file" });
  assert.equal(there(), "C:\\work\\shop\\api\\x.txt");
  const before = starts.length;
  for (const out of ["..\\..\\x", "../shop2/x", "D:\\x"]) {
    await assert.rejects(filesThere.createEntry(inst, inst.root, out, "file"), undefined, out);
    await assert.rejects(terminalFolder(inst.root, out, inst), { code: "TERMINAL_FOLDER" }, out);
  }
  assert.equal(starts.length, before, "a name that leads out asks nobody there");
  assert.equal(await terminalFolder(inst.root, "api\\lib", inst), "C:\\work\\shop\\api\\lib");
  await gitDiscard(inst.root, "api", "new.txt", { untracked: true, instance: inst });
  assert.equal(there(), "C:\\work\\shop\\api\\new.txt", "git writes C:/…, the machine C:\\…");
  await assert.rejects(gitDiscard(inst.root, "api", "..\\x", { untracked: true, instance: inst }));
  assert.ok(starts.every((f) => f.cwd.startsWith("C:\\")), JSON.stringify(starts.map((f) => f.cwd)));
}));

test("nothing on the server, in the web or on iOS asks which system a machine runs", () => {
  const repo = fileURLToPath(new URL("../../..", import.meta.url));
  const roots = { "server/backend/electron/server": /\.js$/, "server/backend/electron/mcp": /\.js$/, "server/gateway": /\.js$/, "web/src": /\.tsx?$/, "mobile/CbaseMobile": /\.swift$/ };
  const asks = /\bplatform\??\.os\b|\bplatform\["os"\]/;
  assert.match("if (m.platform?.os === x)", asks);
  let seen = 0;
  const hits = [];
  for (const [root, kind] of Object.entries(roots)) {
    for (const rel of fs.readdirSync(path.join(repo, root), { recursive: true })) {
      if (!kind.test(rel) || rel.includes("node_modules") || rel.endsWith(".test.js")) continue; // the gateway's tests lie beside it
      seen++;
      if (asks.test(fs.readFileSync(path.join(repo, root, rel), "utf8"))) hits.push(`${root}/${rel}`);
    }
  }
  assert.ok(seen > 500, `only ${seen} files read`);
  assert.deepEqual(hits, [], "ask a capability, `paths` or `caseSensitive` instead");
});

test("the watch over the backend notes a look at the machine's disk and a signal to a foreign number", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-watch-"));
  const file = path.join(home, "a.txt");
  fs.writeFileSync(file, "x");
  const watch = watchBackend({ machine: { home, remote: WINDOWS_HOME } });
  const noted = async (what) => { watch.violations.length = 0; await what(); return watch.violations.length > 0; };
  try {
    assert.ok(await noted(() => fs.readFileSync(file)));
    assert.ok(await noted(() => readFileSync(file)), "by its name");
    assert.ok(await noted(() => readFile(file)), "as a promise");
    assert.ok(await noted(() => fs.existsSync(`${WINDOWS_HOME}\\a.txt`)), "the machine's own text, too");
    assert.ok(await noted(() => fs.realpathSync.native(file)));
    assert.ok(await noted(() => { try { process.kill(-2147483000, "SIGTERM"); } catch { /* nobody there */ } }));
    assert.equal(await noted(() => fs.readFileSync(fileURLToPath(import.meta.url))), false, "everything else is free");
    const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e6)"]);
    const gone = new Promise((r) => child.once("exit", r));
    assert.equal(await noted(() => process.kill(child.pid, "SIGKILL")), false, "its own child is no foreign number");
    await gone;
  } finally { watch.restore(); fs.rmSync(home, { recursive: true, force: true }); }
  assert.equal(await noted(() => fs.existsSync(file)), false, "afterwards nothing is watched any more");
});
