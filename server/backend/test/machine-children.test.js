// A child chat an agent starts on a machine (cbase_child_chat, field `machine`): it begins there, with the code of the chat that started it, and its report
// names what came back. Nothing of it runs on the server instead.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/gate.js          `beginsIn` not asked → "a child begins there …" (its task runs on the server)
//   machines/copies.js        `from` not read → "a child gets the code …"; `settle` never called after making → "a child whose copy …" (hangs: nobody tells it); the state "error" left out of `beginsIn` → "a child whose copy …"
//   machines/place.js         without `beginsHere` → "a person who wants it here …"
//   chats/child-chats.js      `machineForChild` without a check → "what is refused …"
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { reportFromChild } from "../electron/server/chats/child-reports.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { commit, git, newRepo, read, withProject, write } from "./machine-code-bench.mjs";

const start = (b, body, id = b.here.id) => b.ask("POST", `/api/chats/${id}/child-chats`, { task: "Build the app", ...body });
const users = (id) => store.listMessages(id).filter((m) => m.role === "user");
const copyOf = (id, state) => waitForTruthy(() => store.listMachineCopies({ chatId: id }).find((c) => c.state === state), `its copy is ${state}`);

for (const provider of ["claude", "codex"]) test(`${provider}: a child begins there with the open changes of the chat that started it, and its report names its branches`, () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  write(b.project, "open.txt", "of the parent\n");
  const args = { action: "start", task: "Build the app", title: "App", machine: "MacBook" };
  await b.call("POST", `/api/chats/${b.here.id}/message`, { text: `Have it built\nUSE-TOOLS ${JSON.stringify([{ server: "cbase", tool: "cbase_child_chat", args }])}` });
  const said = await b.server.answered("cbase_child_chat");
  assert.equal(said.isError, false, said.text);
  assert.match(said.text, /begins on MacBook/);
  await b.reached(1); // while its parent still works
  const [child] = store.childChatIds(b.here.id).map((id) => store.getChat(id));
  const copy = store.getMachineCopy(child.instance.slice("machine-".length));
  const dir = b.dirOf(copy);
  const [order] = b.orders();
  assert.equal(fs.realpathSync(order.cwd), fs.realpathSync(dir));
  assert.ok(order.text.includes("Build the app") && order.text.includes("The chat that started you chose this place"), order.text);
  assert.equal(read(dir, "open.txt"), "of the parent\n");
  assert.equal(b.server.orders().length, 1, "only its parent works on the server");
  b.server.open(1);
  commit(dir, "a.txt", "built\n");
  assert.equal(reportFromChild(store.getChat(child.id), { state: "done", text: "Built." }).status, 200);
  b.open(1);
  const report = await waitForTruthy(() => users(b.here.id).find((m) => m.text.includes("Built.")), "the parent hears of it");
  const branch = `machine/macbook/${child.id.slice(0, 8)}/main`;
  assert.ok(report.text.includes(branch), report.text);
  assert.equal(git(b.project, "show", `${branch}:a.txt`), "built");
  assert.equal(read(b.project, "a.txt"), "1\n");
  await b.server.reached(2);
  b.server.open(2);
  await b.over();
}, { provider, both: true }));

test("a child whose copy cannot be made ends with the reason, and its parent hears it; nothing runs on the server", () => withProject(async (b) => {
  const r = await start(b, { machine: "MacBook" }); // the project has no repository
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const id = r.body.chat.id;
  const told = await waitForTruthy(() => users(b.here.id)[0], "the parent hears of it");
  assert.match(told.text, /MacBook/);
  assert.equal(store.getChat(id).instance ?? null, null);
  await b.server.reached(1);
  assert.equal(b.server.orders().length, 1, "the turn of the parent");
  b.server.open(1);
  await b.over();
  await b.call("POST", `/api/chats/${id}/message`, { text: "And now?" });
  assert.match(store.listMessages(id).at(-1).text, /MacBook/, "not on the server, as long as nobody says so");
  assert.equal((await b.ask("POST", `/api/chats/${id}/place`, { place: "server" })).status, 200);
  await b.call("POST", `/api/chats/${id}/message`, { text: "Then here" });
  const { n } = await waitForTruthy(() => b.server.orders().find((o) => o.text.includes("Then here")), "it works here");
  for (let i = 2; i <= n + 1; i++) b.server.open(i); // its parent has heard of both failures
  await b.over();
}, { both: true }));

test("a person who wants it here instead gets it here, with its task", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  b.wire.hold(); // nothing arrives there: its copy is still being made
  try {
    const { id } = (await start(b, { machine: "MacBook" })).body.chat;
    await copyOf(id, "building");
    await waitForTruthy(() => store.getPendingResume(id), "its task waits");
    assert.equal(b.server.orders().length, 0);
    b.wire.flow();
    assert.equal((await b.ask("POST", `/api/chats/${id}/place`, { place: "server" })).status, 200);
    await b.server.reached(1);
    assert.ok(b.server.orders()[0].text.includes("Build the app"));
    assert.equal(store.getChat(id).instance ?? null, null);
    b.server.open(1);
    b.server.open(2); // its parent hears that it is done
    await b.over();
  } finally { b.wire.flow(); }
}, { both: true }));

test("a child gets the code of the folder its parent works in, not that of the project", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  await b.go();
  const { dir } = await b.ready();
  commit(dir, "a.txt", "2\n");
  assert.equal((await b.back()).status, 200);
  write(store.chatWorktree(b.here.id).dir, "open.txt", "open\n");
  const { id } = (await start(b, { machine: "MacBook", wake: "never" })).body.chat;
  await b.reached(1);
  const theirs = b.dirOf(await copyOf(id, "ready"));
  assert.deepEqual([read(theirs, "a.txt"), read(theirs, "open.txt"), read(b.project, "a.txt")], ["2\n", "open\n", "1\n"]);
  b.open(1);
  await b.over();
}));

for (const provider of ["claude", "codex"]) test(`${provider}: a child that is a fork begins there with the memory of the chat that started it`, () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  await b.call("POST", `/api/chats/${b.here.id}/message`, { text: "Remember the plan" });
  await b.server.reached(1);
  b.server.open(1);
  await b.over();
  assert.equal((await start(b, { machine: "MacBook", wake: "never", fork: true })).status, 201);
  await b.reached(1);
  const [order] = b.orders();
  // Claude branches the session itself; Codex cannot, so its child reads the history as text.
  if (provider === "claude") assert.deepEqual([order.resume, order.argv.includes("--fork-session")], ["session-one", true]);
  else assert.ok(order.text.includes("Remember the plan"), order.text);
  b.open(1);
  await b.over();
}, { provider, both: true }));

test("a tree may be mixed: an OpenRouter chat and one of Claude start a child of Codex there", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  const open = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "openrouter", model: "vendor/model", permissionMode: "bypassPermissions" });
  store.updateChat(open.id, { projectId: b.now().projectId });
  for (const [n, parent] of [open.id, b.here.id].entries()) {
    const r = await start(b, { machine: "MacBook", model: "codex::gpt-5.6-sol", wake: "never" }, parent);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    await b.reached(n + 1);
    const chat = store.getChat(r.body.chat.id);
    assert.deepEqual([chat.provider, chat.instance.startsWith("machine-"), b.orders()[n].argv[0]], ["codex", true, "exec"]);
    b.open(n + 1);
  }
  await b.machine.forgotten();
}));

test("what is refused is said before anything is created", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  const no = async (body, id) => { const r = await start(b, body, id); return [r.status, r.body.reason, r.body.code ?? null]; };
  assert.deepEqual(await no({ machine: "MacBook", worktree: true }), [400, "machine", null]);
  assert.deepEqual(await no({ machine: 5 }), [400, "machine", null]);
  assert.deepEqual(await no({ machine: "Laptop" }), [409, "machine", "MACHINE_CHOOSE"]);
  assert.deepEqual(await no({ machine: "MacBook" }, b.chat.id), [400, "machine", null], "a chat without a project");
  store.saveMachine(MACHINE, { checks: { cli: { claude: { version: "2", signedIn: false } } } });
  assert.deepEqual(await no({ machine: "MacBook" }), [409, "machine", "MACHINE_SIGNIN"]);
  store.saveMachine(MACHINE, { checks: {} });
  await b.go();
  const { copy } = await b.ready();
  assert.deepEqual(await no({ machine: "MacBook" }), [409, "machine", "MACHINE_PLACE"]);
  assert.deepEqual([store.childChatIds(b.here.id), store.listMachineCopies({ projectId: b.now().projectId }).map((c) => c.id)], [[], [copy.id]]);

  const shared = await start(b, {});
  assert.equal(store.getChat(shared.body.chat.id).instance, `machine-${copy.id}`, "without it, the folder of its parent");
  await b.reached(1);
  b.open(1);
  await b.over();
}));
