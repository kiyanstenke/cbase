// A folder on a person's own machine is trusted by a person, once: until then no language server, no Python and no formatter starts there, and the editor
// opens and saves all the same. An agent cannot give the answer; its turn there does not ask for it.
//
// SABOTAGE (each seen red):
//   machines/language.js   `untrusted` not asked → "before the answer …"
//   machines/routes.js     nobody told of the answer → "a no is kept …" (hangs), "before the answer …" (hangs)
//   lsp/interpreter.js     asked only when a program starts → "before the answer …" (a choice is kept); lsp/run.js without its look → "taken back while …"
//   devtools/routes.js     the words for a person given to an agent → "claude/codex/openrouter: an agent …"
//   store/machines.js      a clone answers for a folder, or a folder for another one → "who shares …"; the answer kept with a folder that is gone, with the
//                          machine or with the project → "forgotten …"
//   machine/files.js       a worktree believed what it says of itself → "who shares …"
//   machines/routes.js     the folder that was shown not compared → "an answer about another folder …"
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { withServersThere } from "./machine-lsp-bench.mjs";

const FILES = { "a.ts": "FAILED;\n", "x.py": "x = 1\n" };
const script = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text, { mode: 0o755 }); };
/** `run(b, lsp, { say, started })`: `say(answer)` as the person at the editor; `started()`: how many programs began there for the language service. */
const untrusted = (run, o = {}) => withServersThere((b, lsp) => run(b, lsp, {
  say: (answer, folder = store.getMachineCopy(store.getChat(b.chat.id).instance.slice("machine-".length)).root) => b.call("POST", `/api/chats/${b.chat.id}/machine/trust`, { folder, answer }),
  started: () => b.machine.frames().filter((f) => f.t === "start" && f.purpose === "lsp").length,
}), { files: FILES, trusted: false, ...o });
const asked = (r) => [r.status, r.code, r.trust?.answer];

for (const paths of ["posix", "win32"]) test(`${paths}: before the answer nothing starts there, the file opens and saves; after a yes every open view asks again`, () => untrusted(async (b, lsp, { say, started }) => {
  const ran = path.join(b.machine.home, "ran.txt");
  script(path.join(b.folder, "node_modules", ".bin", "prettier"), `#!/usr/bin/env node\nrequire("fs").appendFileSync(${JSON.stringify(ran)}, "prettier\\n");process.stdin.pipe(process.stdout);\n`);
  for (const n of ["python", "ruff"]) script(path.join(b.folder, ".venv", "bin", n), `#!/bin/sh\necho ${n} >> "${ran}"\necho 3.9.9\n`);
  for (const [action, body] of [["status", { file: "a.ts" }], ["status", {}], ["diagnostics", { file: "a.ts" }], ["diagnostics", { file: "x.py" }], ["format", { file: "a.ts" }], ["format", { file: "x.py" }], ["interpreter", {}],
    ["interpreter", { set: null }], ["interpreter", { set: b.there(".venv/bin/python") }], ["restart", { language: "ts", file: "a.ts" }]]) {
    const r = await lsp(action, body);
    assert.deepEqual(asked(r), [409, "MACHINE_UNTRUSTED", null], `${action} ${JSON.stringify(r)}`);
    assert.deepEqual([r.trust.folder, r.trust.name], [b.copy.root, "Fake machine"]);
  }
  store.setSetting(`lsp.python.~/machine-${b.copy.id}`, "/kept");
  await lsp("interpreter", { set: null });
  assert.equal(store.getSetting(`lsp.python.~/machine-${b.copy.id}`, ""), "/kept", "nothing is changed by the way");
  store.setSetting(`lsp.python.~/machine-${b.copy.id}`, "");
  assert.equal((await b.view()("GET", "/files/read?path=a.ts")).content, FILES["a.ts"]);
  assert.equal((await b.view()("PUT", "/files/write", { path: "a.ts", content: "FAILED; // mine\n" })).status, 200);
  assert.equal(b.is("a.ts"), "FAILED; // mine\n");
  assert.deepEqual([started(), fs.existsSync(ran)], [0, false]);

  const leaves = new AbortController();
  const stream = await fetch(`${b.base}/api/events`, { signal: leaves.signal });
  let told = "";
  const listening = (async () => { for await (const part of stream.body.pipeThrough(new TextDecoderStream())) told += part; })().catch(() => {});
  assert.deepEqual(await say("yes"), { trust: "yes" });
  await waitForTruthy(() => told.includes("lsp/diagnostic_refresh") && told.includes("lsp/status"), "the views are told");
  leaves.abort();
  await listening;
  assert.equal((await lsp("diagnostics", { file: "a.ts" })).diagnostics?.length, 1);
  assert.equal((await b.state("a.ts")).trusted, b.copy.root);
  if (paths === "posix") assert.equal((await lsp("format", { file: "a.ts" })).formatter, "prettier");
}, { paths }));

const cbase = (calls) => `USE-TOOLS ${JSON.stringify(calls.map(([tool, args]) => ({ server: "cbase", tool, args })))}`;
for (const provider of ["claude", "codex"]) test(`${provider}: an agent there works as before, and its language tools say that only the human decides`, () => untrusted(async (b, lsp, { started }) => {
  b.open(1);
  await b.send(cbase([["cbase_lsp", { file: b.there("a.ts") }], ["cbase_lsp_edit", { file: b.there("a.ts"), action: "format" }]]));
  const answers = await waitForTruthy(() => { const all = b.mcp().filter((m) => m.tool); return all.length === 2 && all; }, "both have answered");
  await b.over();
  for (const a of answers) { assert.equal(a.isError, true, a.text); assert.match(a.text, /Das sagt nur der Mensch, im Editor von cbase/); }
  assert.deepEqual([started(), b.is("a.ts")], [0, FILES["a.ts"]]);
  assert.equal(store.machineTrust(b.copy), null);
}, { provider }));
test("openrouter: an agent that works in the folder from this server hears the same", () => untrusted(async (b, lsp, { started }) => {
  store.updateChat(b.chat.id, { provider: "openrouter", model: "vendor/model" });
  for (const action of ["diagnostics", "format"]) {
    const r = await b.agent({ file: b.there("a.ts"), action });
    assert.deepEqual(asked(r), [409, "MACHINE_UNTRUSTED", null]);
    assert.match(r.error, /Das sagt nur der Mensch, im Editor von cbase/);
  }
  assert.equal(started(), 0);
}));

test("a no is kept like a yes and can be changed; taken back, what runs there ends and the question comes again", () => untrusted(async (b, lsp, { say }) => {
  await say("no");
  assert.deepEqual(asked(await b.state("a.ts")), [409, "MACHINE_UNTRUSTED", "no"]);
  for (const [i, back] of [() => say(null), () => b.call("DELETE", `/api/machines/copies/${b.copy.id}/trust`), () => say("no")].entries()) {
    await say("yes");
    assert.equal((await lsp("diagnostics", { file: "a.ts" })).diagnostics?.length, 1);
    assert.equal((await b.call("GET", "/api/machines/copies")).copies.find((c) => c.id === b.copy.id).trust, "yes");
    await back();
    await b.ended(b.begun()[i].pid);
    assert.deepEqual(asked(await lsp("diagnostics", { file: "a.ts" })), [409, "MACHINE_UNTRUSTED", i === 2 ? "no" : null]);
  }
}));

test("taken back while a formatter is being looked for: it does not start any more", () => untrusted(async (b, lsp, { say }) => {
  const ran = path.join(b.machine.home, "ran.txt");
  script(path.join(b.folder, "node_modules", ".bin", "prettier"), `#!/usr/bin/env node\nrequire("fs").appendFileSync(${JSON.stringify(ran)}, "prettier\\n");process.stdin.pipe(process.stdout);\n`);
  await say("yes");
  await lsp("diagnostics", { file: "a.ts" });
  // At every process there up to the formatter itself. Nobody sweeps: what is refused is the next start.
  for (let n = 1; ; n++) {
    store.setMachineTrust(b.copy, "yes");
    await waitForTruthy(async () => (await lsp("diagnostics", { file: "a.ts" })).diagnostics?.length, "a server runs"); // the refusal ended the last one
    const still = b.machine.standsAt(n);
    let over = false;
    const answer = lsp("format", { file: "a.ts" }).then((r) => { over = true; return r; });
    await waitForTruthy(() => over || still.reached(), `step ${n}`);
    assert.ok(!over, "it formatted, and was never seen to");
    const formats = b.machine.frames().filter((f) => f.t === "start").at(-1).args.includes("--stdin-filepath");
    store.setMachineTrust(b.copy, null);
    still.on();
    const r = await answer;
    if (formats) { assert.ok(n > 1); break; }
    assert.deepEqual([...asked(r), fs.existsSync(ran)], [409, "MACHINE_UNTRUSTED", null, false], `step ${n}`);
  }
}));

test("an answer about another folder than the one the chat works in counts for none", () => untrusted(async (b, lsp, { say }) => {
  await assert.rejects(say("yes", b.machine.home), (e) => e.status === 409 && e.answer.code === "MACHINE_PLACE");
  await assert.rejects(say("maybe"), (e) => e.status === 400);
  await assert.rejects(b.call("POST", `/api/chats/${b.chat.id}/machine/trust`, { answer: "yes" }), (e) => e.status === 400);
  assert.equal(store.machineTrust(b.copy), null);
}));

const git = (cwd, ...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, stdio: "pipe" });
test("who shares an answer: the worktrees of the repository, the clones of its project; no other folder, whatever it says of itself", () => untrusted(async (b, lsp, { say }) => {
  git(b.folder, "init", "-q"); git(b.folder, "add", "a.ts"); git(b.folder, "commit", "-qm", "one");
  const beside = (name) => path.join(b.machine.home, name);
  git(b.folder, "worktree", "add", "-q", beside("tree"));
  git(b.folder, "worktree", "add", "-q", beside("claimed"));
  fs.mkdirSync(beside("forged")); fs.copyFileSync(path.join(beside("claimed"), ".git"), path.join(beside("forged"), ".git"));
  fs.mkdirSync(path.join(b.folder, "part")); fs.mkdirSync(beside("other"));
  const project = { id: "5a0b" };
  store.addProject(b.ws.id, { id: project.id, name: "Shared", path: path.join(b.ws.path, "shared"), createdAt: 1 });
  store.updateChat(b.chat.id, { projectId: project.id });
  const clone = (projectId, root) => store.createMachineCopy({ machineId: b.MACHINE, workspaceId: b.ws.id, projectId, kind: "copy", root, state: "ready" });
  const [mine, foreign] = [clone(project.id, "/clones/one"), clone(null, "/clones/two")];
  const into = async (folder) => { await b.call("POST", `/api/chats/${b.chat.id}/place`, { place: b.MACHINE, folder: b.machine.remoteOf(folder) }); return (await b.state("a.ts")).trust === undefined ? "yes" : "asked"; };

  store.setMachineTrust(mine, "yes");
  assert.equal(await into(b.folder), "asked", "a clone answers for no folder of the person");
  store.setMachineTrust(mine, null);
  await say("yes");
  const got = {};
  for (const folder of [beside("tree"), beside("forged"), beside("other"), path.join(b.folder, "part"), b.folder]) got[path.basename(folder)] = await into(folder);
  assert.deepEqual(got, { tree: "yes", forged: "asked", other: "asked", part: "asked", work: "yes" });
  assert.deepEqual([store.machineTrust(mine), store.machineTrust(foreign)], ["yes", null]);
  store.setMachineTrust(mine, null);
  assert.equal(store.machineTrust(mine), null, "taken back at the clone, it does not come from the folder again");
  await into(beside("tree"));
  await say("yes");
  assert.equal(await into(b.folder), "yes", "asked at a worktree it counts for the repository");
}));

test("forgotten with the folder, with the machine and with the project", () => untrusted(async (b, lsp, { say }) => {
  const rows = () => { const db = new DatabaseSync(path.join(b.dataRoot, "data", "automater.db"), { readOnly: true }); try { return db.prepare("SELECT place FROM machine_trust").all().map((r) => r.place); } finally { db.close(); } };
  await say("yes");
  const project = { id: "5a0b" };
  store.addProject(b.ws.id, { id: project.id, name: "Shared", path: path.join(b.ws.path, "shared"), createdAt: 1 });
  const clone = () => store.createMachineCopy({ machineId: b.MACHINE, workspaceId: b.ws.id, projectId: project.id, kind: "copy", root: "/clones/one", state: "ready" });
  const first = clone();
  store.setMachineTrust(first, "yes");
  store.changeMachineCopy(first.id, { state: "removed" });
  assert.equal(store.machineTrust(clone()), "yes", "one clone goes, the next chat is not asked");
  await b.call("POST", `/api/chats/${b.chat.id}/place`, { place: "server" });
  assert.equal(rows().length, 2);
  await b.call("DELETE", `/api/machines/copies/${b.copy.id}`);
  assert.deepEqual(rows(), [`copies:${project.id}`]);
  store.deleteProject(b.ws.id, project.id);
  assert.deepEqual(rows(), []);
  store.setMachineTrust(store.createMachineCopy({ machineId: b.MACHINE, workspaceId: b.ws.id, projectId: null, kind: "folder", root: "/again", state: "ready" }), "no");
  store.addProject(b.ws.id, { ...project, name: "Shared", path: path.join(b.ws.path, "shared"), createdAt: 1 });
  store.setMachineTrust(clone(), "yes");
  assert.equal(rows().length, 2);
  await b.forgetMachine();
  assert.deepEqual(rows(), []);
}));
