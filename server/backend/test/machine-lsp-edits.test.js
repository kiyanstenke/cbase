// What a language server on a connected machine leads to there: edits through several files, a formatter and a Python of the folder, the set-up of the
// packages. All or nothing, and nothing outside the folder. That nothing of a folder runs before a person trusts it: machine-lsp-trust.test.js.
//
// SABOTAGE (each seen red):
//   lsp/limit.js             `staysThere` without its refusal → "an edit that leads out …" (the editor); file by file instead of one process → "the
//                            connection breaks …"
//   runtime/fileAccess.js    `writeSeveral` without the look at the real path → "an edit that leads out …" (the agent)
//   machines/process.js      a start that had arrived, taken back while the connection was gone, counted as never begun: nobody ends or forgets it
//                            there → both "the connection breaks …" (hang)
//   lsp/agents.js            the refusal of the machine wrapped as a mistake of the caller → "the connection breaks …"; lsp/limit.js: `checkClosed`
//                            takes it for a file that is gone → "the connection breaks while …"
//   lsp/interpreter.js       the state asks a Python for its version → "the formatter …"; the Python of the PATH counts for formatting → the same; the choice kept for the project → "the Python …", kept after the folder (machines/language.js) → the same
//   lsp/look-there.js        what stands in taken for a Python (in the PATH, chosen, in a virtual environment, beside a formatter), lsp/table.js: the server left to
//                            look for one itself, machine/service.js: git asked for through a shell, machines/channel.js: the shell named as missing,
//                            machine/checks.js: its version asked, machines/code-program.js: git by its name → "a Python and a git that only stand in …"
//   lsp/sessions.js          the Python not told to the server → "the formatter …"; an end by itself told as one of the machine → "a server that dies …"
//   devtools/code-route.js   `folderTouched` without the instance, lsp/table.js: no bundle → "what the code view writes …"
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { uriOfPath } from "../electron/server/lsp/text.js";
import { ask } from "../electron/server/machines/code-way.js";
import { commandRun } from "../electron/server/runtime/git-run.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { withServersThere } from "./machine-lsp-bench.mjs";

const at = (line, character) => ({ line, character });
const FILES = { "a.ts": "const item = 1;\nitem;\n", "b.ts": "item;\n" };
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const script = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode: 0o755 }); };
const rename = { action: "rename", line: 1, column: 7, newName: "thing" };

test("a rename through files that are open and changed, and one that is not: each by the text it has", () => withServersThere(async (b, lsp) => {
  b.scenario({ closed: [b.there("b.ts")], renameAlongside: [{ path: b.there("c.ts"), range: { start: at(0, 0), end: at(0, 4) } }] });
  const mine = "const x = 0;\nconst item = 1;\n", other = "// unsaved\nitem;\n";
  await lsp("diagnostics", { file: "b.ts", buffer: "two", version: 1, text: other });
  const r = await lsp("rename", { file: "a.ts", buffer: "one", version: 1, text: mine, position: at(1, 7), newName: "thing" });
  assert.deepEqual(r.edit?.changes.map((c) => [c.file, c.edits[0].range.start, c.sha ?? null]).sort(), [["a.ts", at(1, 6), null], ["b.ts", at(1, 0), null], ["c.ts", at(0, 0), sha("item = 2;\n")]], JSON.stringify(r));
  assert.deepEqual([b.is("a.ts"), b.is("b.ts")], [FILES["a.ts"], FILES["b.ts"]], "the editor carries it out");
}, { files: { ...FILES, "c.ts": "item = 2;\n" } }));

for (const paths of ["posix", "win32"]) test(`${paths}: an edit that leads out of the folder, by its name or through a link, changes nothing anywhere`, () => withServersThere(async (b, lsp) => {
  const beside = path.join(b.folder, "..", "beside.ts");
  fs.writeFileSync(beside, "item;\n");
  fs.symlinkSync(beside, path.join(b.folder, "link.ts"));
  for (const way of [b.machine.remoteOf(path.join(b.machine.home, "beside.ts")), b.there("link.ts")]) {
    b.scenario({ renameAlongside: [{ path: uriOfPath(way, b.instance()), range: { start: at(0, 0), end: at(0, 4) } }] });
    const editor = await lsp("rename", { file: "a.ts", buffer: "one", version: 1, text: FILES["a.ts"], position: at(0, 7), newName: "thing" });
    const agent = await b.agent({ file: b.there("a.ts"), ...rename });
    assert.deepEqual([editor.status, editor.code, agent.status, agent.code], [403, "OUTSIDE", 403, "OUTSIDE"], `${way} ${JSON.stringify([editor, agent])}`);
  }
  assert.deepEqual([b.is("a.ts"), fs.readFileSync(beside, "utf8")], [FILES["a.ts"], "item;\n"]);
}, { files: FILES, paths }));

for (const deaf of [false, true]) test(`a turn changes a file while the server runs: ${deaf ? "it did not take that in, and nothing is written" : "the next edit counts on the new text"}`, () => withServersThere(async (b, lsp) => {
  b.scenario({ closed: [b.there("b.ts")], deaf });
  if (deaf) for (let i = 0; i < 2; i++) await b.agent({ file: b.there("a.ts"), action: "references", line: 1, column: 1 }); // it has read b.ts itself
  else await lsp("references", { file: "a.ts", position: at(0, 7) });
  fs.writeFileSync(path.join(b.folder, "b.ts"), "// first\nitem;\n");
  const r = await b.agent({ file: b.there("a.ts"), ...rename });
  assert.deepEqual([r.status, r.changed?.length], deaf ? [409, undefined] : [200, 2], JSON.stringify(r));
  assert.deepEqual([b.is("a.ts"), b.is("b.ts")], deaf ? [FILES["a.ts"], "// first\nitem;\n"] : ["const thing = 1;\nthing;\n", "// first\nthing;\n"]);
}, { files: FILES }));

test("a file that cannot be written: none of the others is", () => withServersThere(async (b) => {
  b.scenario({ closed: [b.there("b.ts")] });
  fs.chmodSync(path.join(b.folder, "b.ts"), 0o444);
  const r = await b.agent({ file: b.there("a.ts"), ...rename });
  assert.ok(r.status >= 400, JSON.stringify(r));
  assert.deepEqual([b.is("a.ts"), b.is("b.ts")], [FILES["a.ts"], FILES["b.ts"]]);
}, { files: FILES }));

test("the connection breaks at every step of an edit: the answer says so, and both files are changed or none", () => withServersThere(async (b) => {
  b.scenario({ closed: [b.there("b.ts")] });
  let broken = 0, whole = null;
  for (let n = 1; !whole; n++) {
    for (const [name, text] of Object.entries(FILES)) fs.writeFileSync(path.join(b.folder, name), text);
    const still = b.machine.standsAt(n);
    let over = false;
    const answer = b.agent({ file: b.there("a.ts"), ...rename }).then((r) => { over = true; return r; });
    await waitForTruthy(() => over || still.reached(), `step ${n}`);
    if (!over) b.wire.cut();
    const r = await answer;
    still.on();
    b.wire.mend();
    await waitForTruthy(async () => (await b.call("GET", "/api/machines")).machines[0].connected, "it is back");
    if (r.status === 200) { whole = r; break; }
    broken += 1;
    assert.deepEqual([r.status, r.code], [409, "MACHINE_OFFLINE"], JSON.stringify(r));
    await b.machine.forgotten();
    const now = [b.is("a.ts"), b.is("b.ts")];
    assert.ok(now.every((t) => t.includes("thing")) || now.every((t) => !t.includes("thing")), JSON.stringify(now));
  }
  assert.ok(broken >= 3, `${broken} steps`);
  assert.deepEqual([b.is("a.ts"), b.is("b.ts")], ["const thing = 1;\nthing;\n", "thing;\n"]);
}, { files: FILES }));

test("the service on the machine dies at every step of an edit: both files are changed or none, and the answer fits", () => withServersThere(async (b) => {
  b.scenario({ closed: [b.there("b.ts")] });
  for (let n = 1, whole = false; !whole; n++) {
    await waitForTruthy(async () => (await b.call("GET", "/api/machines")).machines[0].connected, "it is back");
    for (const [name, text] of Object.entries(FILES)) fs.writeFileSync(path.join(b.folder, name), text);
    const still = b.machine.standsAt(n);
    let over = false;
    const answer = b.agent({ file: b.there("a.ts"), ...rename }).then((r) => { over = true; return r; });
    await waitForTruthy(() => over || still.reached(), `step ${n}`);
    whole = over;
    still.on();
    if (!over) await b.machine.crash(); // whatever it began in that moment is ended by the next one
    const r = await answer;
    if (!whole) await b.machine.forgotten();
    const now = [b.is("a.ts"), b.is("b.ts")];
    assert.ok(now.every((t) => t.includes("thing")) || now.every((t) => !t.includes("thing")), JSON.stringify([n, now]));
    if (r.status === 200) assert.ok(now[0].includes("thing"), JSON.stringify([n, r, now]));
    else assert.ok(r.status >= 400 && r.error, JSON.stringify(r));
    if (whole) assert.equal(r.status, 200, JSON.stringify(r));
  }
}, { files: FILES }));

test("the connection breaks while an edit of the editor is checked: the machine is away, not the file changed", () => withServersThere(async (b, lsp) => {
  b.scenario({ closed: [b.there("b.ts")] });
  const said = new Set();
  for (let n = 1, whole = false; !whole; n++) {
    for (let i = 0; i < 2; i++) await lsp("references", { file: "a.ts", position: at(0, 0) }); // it has read b.ts itself: that one is checked, and not open
    const still = b.machine.standsAt(n);
    let over = false;
    const answer = lsp("rename", { file: "a.ts", buffer: "one", version: n, text: FILES["a.ts"], position: at(0, 7), newName: "thing" }).then((r) => { over = true; return r; });
    await waitForTruthy(() => over || still.reached(), `step ${n}`);
    if (!over) b.wire.cut();
    const r = await answer;
    still.on();
    b.wire.mend();
    await waitForTruthy(async () => (await b.call("GET", "/api/machines")).machines[0].connected, "it is back");
    whole = r.status === 200;
    if (!whole) said.add(`${r.status} ${r.code}`);
  }
  assert.deepEqual([...said], ["409 MACHINE_OFFLINE"]);
}, { files: FILES }));

test("the formatter of a folder a person trusts formats, when somebody asks for it; that cbase looks for one and for a Python starts neither", () => withServersThere(async (b, lsp) => {
  const ran = path.join(b.machine.home, "ran.txt");
  const note = (name) => `require("fs").appendFileSync(${JSON.stringify(ran)}, ${JSON.stringify(name)} + "\\n");`;
  script(path.join(b.folder, "node_modules", ".bin", "prettier"), `#!/usr/bin/env node\n${note("prettier")}let t = ""; process.stdin.on("data", (c) => { t += c; }).on("end", () => process.stdout.write("// pretty\\n" + t));\n`);
  for (const name of ["typescript-language-server/lib/cli.mjs", "typescript/lib/tsserver.js"]) script(path.join(b.folder, "node_modules", name), note(name));
  const wrong = `#!/bin/sh\necho python >> "${ran}"\necho 3.9.9\n`;
  script(path.join(b.folder, "sub", ".venv", "bin", "python"), wrong);
  script(path.join(b.folder, "python3"), wrong);
  await lsp("diagnostics", { file: "a.ts" });
  await lsp("diagnostics", { file: "sub/x.py" });
  const [state, python] = [await b.state("a.ts"), await b.state("sub/x.py")];
  assert.deepEqual([state.formatter, python.interpreter], ["prettier", b.there("sub/.venv/bin/python")], JSON.stringify([state, python]));
  assert.ok(!fs.existsSync(ran), "cbase itself started nothing of the folder"); // a real server may: it is what the trust is for (machine-lsp-trust.test.js)
  const told = b.heard().filter((x) => x.language === "python" && x.response === "workspace/configuration").at(-1).result;
  assert.ok(JSON.stringify(told).includes(b.there("sub/.venv/bin/python")), JSON.stringify(told));
  const f = await lsp("format", { file: "a.ts" });
  assert.deepEqual([f.formatter, f.edits?.[0]?.newText.startsWith("// pretty")], ["prettier", true], JSON.stringify(f));
  assert.equal(fs.readFileSync(ran, "utf8"), "prettier\n");
}, { files: { ...FILES, "sub/x.py": "x = 1\n" } }));

test("the Python of a folder there: found, chosen for this folder alone, and a new choice begins its server anew", () => withServersThere(async (b, lsp) => {
  for (const [n, v] of [[".venv", "3.11.1"], ["other", "3.12.2"]]) script(path.join(b.folder, n, "bin", "python"), `#!/bin/sh\necho ${v}\n`);
  await lsp("diagnostics", { file: "x.py" });
  const found = await lsp("interpreter", {});
  assert.deepEqual([found.selected, found.effective, found.candidates.find((c) => c.source === "venv")], [null, b.there(".venv/bin/python"), { path: b.there(".venv/bin/python"), version: "3.11.1", source: "venv" }], JSON.stringify(found));
  for (const bad of ["other/bin/python", b.there("none")]) assert.equal((await lsp("interpreter", { set: bad })).status, 400, bad);
  const chosen = await lsp("interpreter", { set: b.there("other/bin/python") });
  assert.deepEqual([chosen.selected, chosen.effective], [b.there("other/bin/python"), b.there("other/bin/python")]);
  await b.ended(b.begun()[0].pid);
  await lsp("diagnostics", { file: "x.py" });
  assert.equal((await b.state("x.py")).interpreter, b.there("other/bin/python"));
  assert.equal(b.begun().length, 2);
  const kept = () => store.getSetting(`lsp.python.~/machine-${b.copy.id}`, "");
  assert.equal(kept(), b.there("other/bin/python"));
  await b.call("POST", `/api/chats/${b.chat.id}/place`, { place: "server" });
  await b.call("DELETE", `/api/machines/copies/${b.copy.id}`);
  assert.equal(kept(), "", "forgotten with the folder");
}, { files: { "x.py": "x = 1\n" } }));

test("without one of its own the folder has the Python of the PATH there; the programs beside it format nothing", async () => {
  const bin = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-bin-")));
  try {
    script(path.join(bin, "python3"), "#!/bin/sh\necho 3.10.4\n");
    script(path.join(bin, "ruff"), "#!/bin/sh\ncat\n");
    await withServersThere(async (b, lsp) => {
      const python = path.join(bin, "python3");
      await lsp("diagnostics", { file: "x.py" });
      const state = await b.state("x.py");
      assert.deepEqual([state.interpreter, state.formatter], [python, "server"], JSON.stringify(state));
      const { effective, candidates } = await lsp("interpreter", {});
      assert.deepEqual([effective, candidates[0]], [python, { path: python, version: "3.10.4", source: "path" }]);
    }, { files: { "x.py": "x = 1\n" }, bin });
  } finally { fs.rmSync(bin, { recursive: true, force: true }); }
});

test("a Python and a git that only stand in for one are never started: there is none, also not through a link, a choice or a virtual environment of it", async () => {
  const bin = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-bin-")));
  const ran = path.join(bin, "ran.txt");
  try {
    const doors = ["python3", "git"].map((n) => path.join(bin, n));
    for (const file of doors) script(file, `#!/bin/sh\necho "$0 $@" >> "${ran}"\necho 3.9.6\n`);
    await withServersThere(async (b, lsp) => {
      for (const profile of [".zprofile", ".zshrc", ".bash_profile", ".profile"]) fs.writeFileSync(path.join(b.machine.home, "person", profile), `export PATH="${bin}"\n`); // nothing else
      const { checks } = await b.call("POST", `/api/machines/${b.MACHINE}/checks`); // the login shell is asked anew
      const venv = path.join(b.folder, ".venv", "bin");
      fs.mkdirSync(venv, { recursive: true });
      fs.symlinkSync(doors[0], path.join(venv, "python"));
      script(path.join(venv, "black"), `#!/bin/sh\necho black >> "${ran}"\ncat\n`);
      await lsp("diagnostics", { file: "x.py" });
      const state = await b.state("x.py");
      assert.deepEqual([state.state, state.interpreter, state.formatter], ["ready", null, "server"], JSON.stringify(state));
      const told = JSON.stringify(b.heard().filter((x) => x.response === "workspace/configuration").at(-1).result);
      assert.match(told, /"pythonPath":"no-python-found-by-cbase"/);
      const { effective, candidates } = await lsp("interpreter", {});
      assert.deepEqual([effective, candidates], [null, []]);
      assert.equal((await lsp("interpreter", { set: doors[0] })).status, 400);
      store.setSetting(`lsp.python.~/machine-${b.copy.id}`, doors[0]); // chosen while there was one
      assert.equal((await b.state("x.py")).interpreter, null);
      assert.equal((await lsp("format", { file: "x.py" })).formatter, "server");
      const git = await b.view()("GET", "/git");
      assert.deepEqual([git.status, git.code], [409, "PROGRAM_MISSING"], JSON.stringify(git));
      assert.match(git.error, /git fehlt auf/);
      await assert.rejects(commandRun(b.instance(), b.copy.root, "sh", ["-c", "git --version"]), (e) => e.code === "PROGRAM_MISSING" && /^git fehlt auf/.test(e.message), "a shell that asks for it");
      fs.mkdirSync(path.join(b.folder, ".git"));
      await assert.rejects(ask({ inst: b.instance(), cwd: b.copy.root }, { do: "haves", repo: b.copy.root }), (e) => e.code === "CODE_GIT_MISSING", "the program that carries code");
      assert.deepEqual(checks.tools.filter((t) => t.name.startsWith("git")).map((t) => t.found), [false, false]);
      assert.ok(!fs.existsSync(ran), fs.existsSync(ran) ? fs.readFileSync(ran, "utf8") : "");
    }, { files: { "x.py": "x = 1\n" }, bin, standIns: doors });
  } finally { fs.rmSync(bin, { recursive: true, force: true }); }
});

test("what the code view writes there the running server hears of; its messages speak the language of the interface", () => withServersThere(async (b, lsp) => {
  await lsp("diagnostics", { file: "a.ts" });
  await lsp("diagnostics", { file: "s.css" });
  const [bundle] = fs.readFileSync(path.join(b.machine.home, "l10n.txt"), "utf8").trim().split("\n").filter((l) => l.startsWith("file:"));
  assert.match(fs.readFileSync(new URL(bundle), "utf8"), /[\u00e4\u00f6\u00fc]/, "a file of the machine, in German");
  assert.equal((await b.view()("PUT", "/files/write", { path: "b.ts", content: "item; item;\n" })).status, 200);
  await waitForTruthy(() => b.heard().some((x) => x.m === "workspace/didChangeWatchedFiles" && JSON.stringify(x.p).includes("/b.ts")), "it is told");
}, { files: { ...FILES, "s.css": "a { }\n" }, more: "require('fs').appendFileSync(process.env.FAKE_LSP_LOG.replace('lsp.jsonl', 'l10n.txt'), (process.env.VSCODE_L10N_BUNDLE_LOCATION || '-') + '\\n');" }));

test("a server that dies is an error with its reason, not a machine that is away; its other processes are not left behind", () => withServersThere(async (b, lsp) => {
  b.scenario({ crashAt: "textDocument/hover" });
  const r = await lsp("hover", { file: "a.ts", position: at(1, 1) });
  assert.equal(r.status, 502, JSON.stringify(r));
  const state = await b.state("a.ts");
  assert.equal(state.state, "error", JSON.stringify(state));
  assert.match(state.error, /crash at textDocument\/hover/);
}, { files: FILES }));
