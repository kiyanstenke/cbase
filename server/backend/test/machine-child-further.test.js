// Child chats with the code of a parent that works in a copy on a machine (machines/child-place.js), further on: what goes with a child that is deleted, machines
// and accounts that are not its parent's, a restart of the server while its copy on a second machine is being made.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/child-place.js   `begins` without the hint → "the folder of a child …"
//   machines/home.js          `stillGiven` always false → "the folder of a child …"; always true → the same
//   workflows/worktree.js     (runtime/worktree-work.js) `asGiven` for commits too → "the folder of a child …"
//   machines/place.js         `machineForAgent` over every machine → "a machine of another workspace …"
//   machines/copies.js        `machineIsBack` without the copies being made → "… after a restart …" (hangs: it never begins)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createAccountFolders, loginFile } from "../electron/server/providers/account-folders.js";
import { newAccountId } from "../electron/server/providers/accounts.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE, claudeThere, codexThere, wireTo, withChatThere, wordsOf } from "./machine-bench.mjs";
import { NOTHING, STUDIO, TOOL, grantOf, machineRow, real, secondMachine, standIn, withParent } from "./machine-child-bench.mjs";
import { commit, git, newRepo, read, write } from "./machine-code-bench.mjs";
import { startFakeMachine } from "./machine-harness.mjs";

const start = async (b, body) => (await b.ask("POST", `/api/chats/${b.here.id}/child-chats`, { task: "Sort the notes", wake: "never", ...body })).body;

test("the folder of a child that did nothing goes with it, although it was given open changes; with anything of its own in it, it stays", () => withParent("claude", (b) => secondMachine(b, async (studio) => {
  for (const n of ["api", "web"]) newRepo(path.join(b.project, n), { "a.txt": `${n}\n` });
  await b.go();
  const { dir } = await b.ready();
  write(dir, "api/a.txt", "staged\n"); git(path.join(dir, "api"), "add", "a.txt"); write(dir, "api/a.txt", "open\n"); write(dir, "api/new.txt", "new\n");
  const child = async (machine) => { const { chat, error } = await start(b, { machine }); assert.equal(error, undefined); return { id: chat.id, tree: store.chatWorktree(chat.id) }; };
  const log = console.log, said = [];
  console.log = (...a) => { said.push(a.join(" ")); };
  try {
    const gone = async ({ id, tree }) => { assert.equal((await b.ask("DELETE", `/api/chats/${id}`)).status, 200); return waitForTruthy(() => (!fs.existsSync(tree.dir) ? "gone" : said.some((x) => x.includes(id) && x.includes("carries work")) && "stays"), "decided"); };
    const works = [(d) => write(d, "api/a.txt", "open, and more\n"), (d) => write(d, "web/new.txt", "new\n"), (d) => commit(path.join(d, "web"), "a.txt", "2\n"), (d) => { commit(path.join(d, "web"), "a.txt", "3\n"); git(path.join(d, "web"), "reset", "-q", "--hard", "HEAD~1"); }, (d) => newRepo(path.join(d, "own"), { "a.txt": "1\n" })];
    const [idle, ...busy] = await Promise.all([null, ...works].map(() => child("server")));
    assert.equal(read(tree(idle), "api/a.txt"), "open\n");
    await b.rest();
    works.forEach((does, i) => does(tree(busy[i])));
    assert.deepEqual(await Promise.all([idle, ...busy].map(gone)), ["gone", ...works.map(() => "stays")]);
    assert.deepEqual([git(path.join(b.project, "api"), "branch", "--list", "cbase/*").split("\n").length, git(path.join(b.project, "api"), "branch", "--list", idle.tree.branch), read(dir, "api/a.txt")], [works.length, "", "open\n"]);
    // One that went on to another machine: its folder here only was on the way.
    newRepo(path.join(dir, "lib"), { "x.txt": "x\n" });
    const further = await child("Studio");
    await studio.words.reached(1);
    assert.match(studio.words.orders()[0].text, /made from that of the chat that started you[^<]*no such repository: lib/);
    studio.words.open(1);
    await b.over();
    assert.equal(await gone(further), "gone");
  } finally { console.log = log; }
})));
const tree = (c) => c.tree.dir;

test("a machine of another workspace is not named, and none begins there; a provider nobody is signed in to there is refused before the code travels", () => withParent("claude", (b) => secondMachine(b, async () => {
  const { dir } = await b.copied({ "a.txt": "1\n" });
  write(dir, "open.txt", "open\n");
  for (const body of [{ machine: "Studio" }, { machine: "Studio", folder: "/" }]) {
    const { code, error } = await start(b, body);
    assert.ok(code === "MACHINE_CHOOSE" && !error.includes("Studio"), error);
  }
  store.saveMachine(STUDIO, { grants: [grantOf(b)], checks: { cli: { codex: { version: "1", signedIn: false } } } });
  const { code, error } = await start(b, { machine: "Studio", model: "codex::gpt-5.6-sol" });
  assert.ok(code === "MACHINE_SIGNIN" && /nobody is signed in to Codex/.test(error), error);
  assert.deepEqual(b.left(), NOTHING);
}, { grants: [{ grant: "g", kind: "workspace", ref: "another", name: "other", confirmed: true, approved: false }] })));

test("a child runs with the account of its workspace on the server, and with the sign-in of the machine there", () => withParent("claude", (b) => secondMachine(b, async (studio) => {
  const { dir } = await b.copied({ "a.txt": "1\n" });
  write(dir, "open.txt", "open\n");
  const id = newAccountId("codex");
  store.addProviderAccount({ id, name: "Work" });
  createAccountFolders(id);
  fs.writeFileSync(loginFile(id), JSON.stringify({ tokens: { access_token: "placeholder" } }));
  store.setWorkspaceAccount(b.ws.id, "codex", id);
  for (const [machine, words, own] of [["server", b.server, true], ["Studio", studio.words, false]]) {
    const { error } = await start(b, { machine, model: "codex::gpt-5.6-sol" });
    assert.equal(error, undefined);
    await words.reached(1);
    const { env } = words.orders()[0];
    assert.equal(env.CODEX_HOME.includes(id), own, env.CODEX_HOME);
    words.open(1);
    await b.over();
  }
})));

for (const provider of ["claude", "codex"]) test(`${provider}: the copy of a child on a second machine is made after a restart of the server, and it begins there with the open changes of its parent`, () => withChatThere(provider, async (b) => {
  const wire = await wireTo(b.port);
  const studio = await startFakeMachine({ url: `ws://127.0.0.1:${wire.port}/api/machines/channel`, headers: { "x-cbase-machine": STUDIO }, limits: { retryFirstMs: 20 }, scripts: { claude: (home) => claudeThere(home), codex: codexThere } });
  try {
    const dir = path.join(b.root, "workspace", "shop");
    newRepo(dir, { "a.txt": "1\n" });
    const project = await b.projectWithoutInstance({ name: "Shop", path: dir });
    const chat = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider, model: b.chat.model, permissionMode: "bypassPermissions" });
    await b.call("PATCH", `/api/chats/${chat.id}`, { title: "New cart", projectId: project.id });
    await b.call("PUT", "/api/machines/known", { machines: [machineRow(b, MACHINE, "MacBook"), machineRow(b, STUDIO, "Studio")] });
    await waitForTruthy(async () => (await b.call("GET", "/api/machines")).machines.find((m) => m.id === STUDIO)?.connected, "the second machine is there");
    await b.call("POST", `/api/chats/${chat.id}/place`, { place: MACHINE });
    const at = (id) => b.query("SELECT instance FROM chats WHERE id = ?", id)[0]?.instance;
    const copy = (id) => b.query("SELECT * FROM machine_copies WHERE chat_id = ? AND state != 'removed'", id)[0];
    await waitForTruthy(() => at(chat.id), "the copy of the parent stands");
    write(b.machine.local(copy(chat.id).root), "open.txt", "open\n");
    const way = standIn(dir);
    await b.call("POST", `/api/chats/${chat.id}/message`, { text: `Have it reviewed\nUSE-TOOLS ${JSON.stringify([{ server: "cbase", tool: TOOL, args: { action: "start", task: "Review", machine: "Studio", wake: "never" } }])}` });
    await way.reached();
    wire.hold(); // online, but nothing arrives any more
    way.open();
    const child = await waitForTruthy(() => b.query("SELECT id FROM chats WHERE parent_chat_id = ?", chat.id)[0]?.id, "the child");
    await waitForTruthy(() => copy(child), "its copy is wanted");
    await b.crash();
    wire.flow();
    assert.deepEqual([copy(child).state, at(child) ?? null], ["building", null]);
    const words = wordsOf(studio.home);
    await words.reached(1);
    const [order] = words.orders(), there = studio.local(copy(child).root);
    assert.deepEqual([real(order.cwd), read(there, "open.txt"), order.text.includes("Review"), b.server.orders().length], [real(there), "open\n", true, 0]);
    words.open(1); b.open(1); b.open(2);
    await b.over();
  } finally {
    wire.mend();
    await b.ask("forget-machine", { machineId: STUDIO }).catch(() => {});
    await studio.close();
    await wire.close();
  }
}, { both: true }));
