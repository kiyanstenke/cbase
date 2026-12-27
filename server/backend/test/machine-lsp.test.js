// The language servers on a connected machine: they run there, the core stays here, and editor and agents get what they get in a copy on the server.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   lsp/text.js              `uriOfPath` with the rules of the server → "win32: the editor …"
//   lsp/actions.js           the disk of this server read for a file without a buffer → "posix/win32: the editor …"
//   mcp/tools/workspace.js   the chat not named, mcp/visibility.js: the tools locked there → "claude/codex: an agent …"
//   lsp/sessions.js          `away` not heard, and no news of the machine either (machines/routes.js) → "the connection breaks …" (hangs); no end when
//                            unused → "ten minutes …", the same although a question is open → the same; PROGRAM_MISSING as an error → "the packages …"; a
//                            refused start not remembered → "the folder is gone …"
//   machines/routes.js       `languageNews` not told → "agents stopped …" (hangs)
//   machines/language.js     the permission not asked → "agents stopped …"; the chats of the folder not asked → "two chats …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { cleanEverything, sessionsThere } from "../electron/server/lsp/sessions.js";
import { THERE_IDLE_MS } from "../electron/server/lsp/there.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { alive, withServersThere } from "./machine-lsp-bench.mjs";
import { watchBackend } from "./machine-harness.mjs";

const at = (line, character) => ({ line, character });
const FILES = { "src/a.ts": "const item = 1;\nitem + FAILED;\n", "src/b.ts": "import { item } from './a';\nitem;\n" };

for (const paths of ["posix", "win32"]) test(`${paths}: the editor gets everything it gets in a copy, from a server that runs there`, () => withServersThere(async (b, lsp) => {
  const watch = watchBackend({ machine: b.machine });
  const buffer = { file: "src/a.ts", buffer: "one", version: 1, text: FILES["src/a.ts"] };
  const got = {};
  try {
    got.before = await b.state("src/a.ts");
    got.diagnostics = await lsp("diagnostics", buffer);
    got.definition = await lsp("definition", { ...buffer, position: at(1, 1) });
    got.hover = await lsp("hover", { ...buffer, position: at(1, 1) });
    got.rename = await lsp("rename", { ...buffer, position: at(1, 1), newName: "thing" });
    got.format = await lsp("format", buffer);
    got.outline = await lsp("outline", buffer);
    got.file = await lsp("diagnostics", { file: "src/a.ts" }); // without a buffer: what lies there
    got.ready = await b.state("src/a.ts");
    got.outside = await lsp("diagnostics", { file: "../other.ts" });
  } finally { watch.restore(); }
  assert.deepEqual(watch.violations, []);
  assert.equal(got.before.state, "off", JSON.stringify(got.before));
  assert.deepEqual(got.diagnostics.diagnostics?.map((d) => d.range.start), [at(1, 7)], JSON.stringify(got.diagnostics));
  assert.deepEqual(got.definition.locations?.map((l) => [l.file, l.range.start]), [["src/a.ts", at(0, 6)]], JSON.stringify(got.definition));
  assert.match(got.hover.contents, /item/);
  assert.deepEqual(got.rename.edit?.changes.map((c) => [c.file, c.edits.length]), [["src/a.ts", 2]], JSON.stringify(got.rename));
  assert.deepEqual([got.format.formatter, got.format.edits?.length], ["server", 1], JSON.stringify(got.format));
  assert.ok(got.outline.symbols.length);
  assert.equal(got.file.diagnostics?.length, 1, JSON.stringify(got.file));
  assert.deepEqual([got.ready.state, got.ready.version, got.outside.status], ["ready", "fake-lsp 1.0.0", 400], JSON.stringify(got.ready));
  assert.ok(got.ready.features.includes("rename"));
  const [server] = b.begun();
  assert.equal(server.cwd, fs.realpathSync(b.folder));
  assert.equal(b.heard().filter((x) => x.m === "textDocument/didOpen")[0].p.textDocument?.uri ?? b.heard().find((x) => x.m === "textDocument/didOpen").p.uri, paths === "win32" ? "file:///C:/cbase-fake/work/src/a.ts" : `file://${b.there("src/a.ts")}`);
}, { files: FILES, paths }));

const cbase = (calls) => `USE-TOOLS ${JSON.stringify(calls.map(([tool, args]) => ({ server: "cbase", tool, args })))}`;
for (const provider of ["claude", "codex"]) test(`${provider}: an agent there asks and changes with cbase_lsp and cbase_lsp_edit`, () => withServersThere(async (b) => {
  b.scenario({ closed: [b.there("src/b.ts")] });
  b.open(1);
  await b.send(cbase([
    ["cbase_lsp", { file: b.there("src/a.ts") }], ["cbase_lsp", { file: b.there("src/a.ts"), action: "definition", line: 2, column: 2 }],
    ["cbase_lsp", { file: "/etc/other.ts" }],
    ["cbase_lsp_edit", { file: b.there("src/a.ts"), action: "rename", line: 2, column: 2, newName: "thing" }],
  ]));
  const [errors, definition, outside, renamed] = await waitForTruthy(() => { const all = b.mcp().filter((m) => m.tool); return all.length === 4 && all; }, "all have answered");
  await b.over();
  assert.match(errors.text, /FAILED found/);
  assert.ok(definition.text.includes(b.there("src/a.ts")), definition.text);
  assert.equal(outside.isError, true);
  assert.equal(renamed.isError, false, renamed.text);
  assert.deepEqual(JSON.parse(renamed.text).changed.map((c) => c.file ?? c).sort(), [b.there("src/a.ts"), b.there("src/b.ts")], renamed.text);
  assert.equal(b.is("src/a.ts"), "const thing = 1;\nthing + FAILED;\n");
  assert.equal(b.is("src/b.ts"), "import { thing } from './a';\nthing;\n");
}, { files: FILES, provider }));

test("the way of the tools asks for the chat alone: the same for a chat of OpenRouter, whose agent works on this server", () => withServersThere(async (b) => {
  store.updateChat(b.chat.id, { provider: "openrouter", model: "vendor/model" });
  const [asked, wrote] = [await b.agent({ file: b.there("src/a.ts") }), await b.agent({ file: b.there("src/a.ts"), action: "format" })];
  assert.equal(asked.diagnostics?.length, 1, JSON.stringify(asked));
  assert.deepEqual([wrote.changed?.length, b.is("src/a.ts").startsWith("// formatiert")], [1, true], JSON.stringify(wrote));
  const relative = await b.agent({ file: "src/a.ts" });
  assert.equal(relative.status, 403, "no folder of this server is meant by a relative name");
}, { files: FILES }));

/** A question that stays open there, until the scenario changes nothing any more: the tokens are never answered. */
const held = (b, lsp) => {
  b.scenario({ semantics: "holds" });
  return lsp("semantic_tokens", { file: "src/a.ts", buffer: "one", version: 1, text: FILES["src/a.ts"] });
};
test("the connection breaks: the open question is answered at once, the server there ends, the next question after the return starts a new one", () => withServersThere(async (b, lsp) => {
  const answer = held(b, lsp);
  await waitForTruthy(() => b.heard().some((x) => x.m === "textDocument/semanticTokens/full"), "it was asked");
  b.wire.cut();
  const { status, code } = await answer;
  assert.deepEqual([status, code], [409, "MACHINE_OFFLINE"]);
  const meanwhile = [await lsp("diagnostics", { file: "src/a.ts" }), await b.state("src/a.ts"), await b.agent({ file: b.there("src/a.ts") })];
  assert.deepEqual(meanwhile.map((r) => [r.status, r.code]), [[409, "MACHINE_OFFLINE"], [409, "MACHINE_OFFLINE"], [409, "MACHINE_OFFLINE"]]);
  await b.ended(b.begun()[0].pid);
  b.wire.mend();
  b.scenario({});
  await waitForTruthy(async () => (await b.state("src/a.ts")).state === "off", "it is back, without an error and without a pause");
  assert.equal(b.begun().length, 1, "being looked at starts none");
  assert.equal((await lsp("diagnostics", { file: "src/a.ts" })).diagnostics?.length, 1);
  assert.equal(b.begun().length, 2);
}, { files: FILES }));

test("agents stopped, the permission withdrawn, the machine forgotten: the server ends and says why", () => withServersThere(async (b, lsp) => {
  const grant = { grant: "all", kind: "workspace", ref: b.ws.id, name: "Workspace", confirmed: true };
  let n = 0;
  for (const [change, code, back] of [
    [{ state: "stopped" }, "MACHINE_STOPPED", { state: "ok", grants: [grant] }],
    [{ grants: [] }, "MACHINE_NOT_ALLOWED", { grants: [grant] }],
  ]) {
    assert.equal((await lsp("diagnostics", { file: "src/a.ts" })).diagnostics?.length, 1, code);
    const { pid } = b.begun()[n++];
    await b.known(change);
    await b.ended(pid);
    const r = await lsp("diagnostics", { file: "src/a.ts" });
    assert.deepEqual([r.status, r.code], [409, code]);
    await b.known(back);
    assert.equal((await b.state("src/a.ts")).state, "off");
  }
  await lsp("diagnostics", { file: "src/a.ts" });
  const { pid } = b.begun()[n];
  await b.forgetMachine();
  await b.ended(pid);
}, { files: FILES }));

test("two chats in one folder have one server; it ends when the last of them leaves", () => withServersThere(async (b, lsp) => {
  const other = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude", model: "claude-haiku-4-5-20251001", permissionMode: "bypassPermissions" });
  store.updateChat(other.id, { instance: `machine-${b.copy.id}` });
  const text = "const item = 2;\nitem;\n";
  const [mine, theirs] = await Promise.all([
    lsp("diagnostics", { file: "src/a.ts", buffer: "one", version: 1, text: FILES["src/a.ts"] }), lsp("diagnostics", { file: "src/b.ts", buffer: "two", version: 1, text }, other.id)]);
  assert.deepEqual([mine.diagnostics?.length, theirs.diagnostics?.length], [1, 0]);
  assert.equal(b.begun().length, 1);
  await b.call("POST", `/api/chats/${other.id}/place`, { place: "server" });
  assert.equal((await lsp("definition", { file: "src/a.ts", position: at(1, 1) })).locations?.length, 1, "the one who stays keeps it");
  assert.equal(b.begun().length, 1);
  await b.call("POST", `/api/chats/${b.chat.id}/place`, { place: "server" });
  await b.ended(b.begun()[0].pid);
  assert.equal((await lsp("diagnostics", { file: "src/a.ts" })).code, "MACHINE_PLACE");
}, { files: FILES }));

test("ten minutes without a question end it, a question that is open does not; it takes no place of a chat", () => withServersThere(async (b, lsp) => {
  const answer = held(b, lsp);
  await waitForTruthy(() => b.heard().some((x) => x.m === "textDocument/semanticTokens/full"), "it was asked");
  assert.equal((await b.call("GET", "/api/machines")).machines[0].slots.used, 0);
  cleanEverything(Date.now() + THERE_IDLE_MS + 60_000);
  assert.equal(sessionsThere(b.instance()).length, 1, "somebody waits for its answer");
  b.scenario({});
  await lsp("restart", { file: "src/a.ts", language: "ts" });
  await answer;
  await lsp("diagnostics", { file: "src/a.ts" });
  const { pid } = b.begun().at(-1);
  cleanEverything(Date.now() + THERE_IDLE_MS - 60_000);
  assert.ok(alive(pid));
  cleanEverything(Date.now() + THERE_IDLE_MS + 60_000);
  await b.ended(pid);
  assert.equal((await b.state("src/a.ts")).state, "off");
  assert.equal((await lsp("diagnostics", { file: "src/a.ts" })).diagnostics?.length, 1);
}, { files: FILES }));

test("the packages are not there: said as such, to a person with the way to them, to an agent with what it means; nothing is set up by itself", () => withServersThere(async (b, lsp) => {
  const first = await lsp("diagnostics", { file: "src/a.ts" });
  assert.deepEqual([first.reason, first.machine?.name], ["missing", "Fake machine"], JSON.stringify(first));
  const checks = (lsp2) => store.saveMachine(b.MACHINE, { checks: { cli: { lsp: lsp2 } } });
  checks({ installed: false, offered: "abc", bytes: 9e6, download: 3e7 });
  const state = await b.state("src/a.ts");
  assert.deepEqual([state.state, state.machine], ["missing", { id: b.MACHINE, name: "Fake machine", offered: true, download: 3e7, setup: null }]);
  const agent = await b.agent({ file: b.there("src/a.ts") });
  assert.match(agent.error, /Fake machine.*(Mensch|human)/);
  assert.equal(b.machine.frames().filter((f) => f.op === "setup").length, 0);
}, { files: FILES, scripts: {} }));

test("the folder is gone there: an error with that reason, until it is back", () => withServersThere(async (b, lsp) => {
  const body = { file: "src/a.ts", buffer: "one", version: 1, text: FILES["src/a.ts"] };
  fs.renameSync(b.folder, `${b.folder}-away`);
  const r = await lsp("diagnostics", body);
  assert.deepEqual([r.status, r.code], [409, "CWD_MISSING"], JSON.stringify(r));
  const state = await b.state("src/a.ts");
  assert.deepEqual([state.state, state.error], ["error", r.error]);
  fs.renameSync(`${b.folder}-away`, b.folder);
  assert.equal((await lsp("diagnostics", body)).diagnostics?.length, 1, "without a pause");
  assert.equal((await b.state("src/a.ts")).state, "ready");
}, { files: FILES }));
