// What was said yes to is what a child chat gets, and whoever is not there any more gets none (chats/child-chats.js, machines/child-place.js, machines/folders.js):
// the folder and the machine of the card, a parent that was stopped in the middle, a crash, and folders that are cbase's own. With a parent of each provider.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/folders.js       `folderApproved` without the comparison → "… the folder and the machine of the card …", "a chat that moves …"
//                             `notOurs` empty → "nobody begins in a folder of cbase itself …"
//   machines/child-place.js   `placeStands` by the name → "… the folder and the machine of the card …"
//   chats/child-chats.js      `gone` without the turn → "… stopped while its child gets a folder …"; the archive not asked → "a parent in the archive …"
//   workflows/half-tree.js    `dropTree` without the removal → both; `clearHalfTrees` empty → "a crash while …"
//   machines/copies.js        `worksWithin` always false → "a copy stays …"; `codeInto` without the signal → "whoever ends the call …" (hangs)
//   machines/trash.js         `worksWithin` not asked → "a copy stays …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { machineOnline } from "../electron/server/machines/channel.js";
import { stepOf } from "../electron/server/machines/copies.js";
import { insideThere } from "../electron/server/machines/folders.js";
import { trashNoted, trashOf } from "../electron/server/machines/trash.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE, withChatThere } from "./machine-bench.mjs";
import { NOTHING, PROVIDERS, STUDIO, TOOL, knows, machineRow, real, secondMachine, standIn, withParent } from "./machine-child-bench.mjs";
import { PROJECT, commit, git, newRepo, withProject, write } from "./machine-code-bench.mjs";

const start = (b, body) => b.ask("POST", `/api/chats/${b.here.id}/child-chats`, { task: "Sort the notes", wake: "never", ...body });

for (const provider of PROVIDERS) test(`${provider}: a child gets the folder and the machine of the card, whatever has taken their place or their name meanwhile`, () => withParent(provider, (b) => secondMachine(b, async () => {
  const { dir, folder } = b.notes(), secret = b.notes("secret");
  let asked = b.wants({ folder, machine: "MacBook" });
  assert.equal((await b.card()).input.folder, folder);
  fs.rmdirSync(dir);
  fs.symlinkSync(secret.dir, dir);
  await b.decide("allow");
  const no = await asked;
  assert.ok(no.text.includes("is not the same any more") && no.text.includes(secret.folder), no.text);
  assert.deepEqual([b.children(), store.listMachineCopies({ projectId: PROJECT })], [[], []]);
  await b.rest();

  fs.unlinkSync(dir);
  fs.mkdirSync(dir);
  asked = b.wants({ folder, machine: "MacBook" });
  await b.card();
  await knows(b, machineRow(b, MACHINE, "Old one"), machineRow(b, STUDIO, "MacBook"));
  await b.decide("allow");
  const yes = await asked;
  assert.ok(yes.text.includes("Old one"), yes.text);
  const copy = b.copyOf(b.children()[0]);
  assert.deepEqual([copy.machineId, copy.root], [MACHINE, folder]);
  await b.rest();
})));

test("a chat that moves with cbase_machine gets the folder of the card too, or stays", () => withProject(async (b) => {
  const dir = path.join(b.machine.home, "notes"), secret = path.join(b.machine.home, "secret");
  for (const d of [dir, secret]) fs.mkdirSync(d);
  const folder = b.machine.remoteOf(real(dir));
  await b.call("POST", `/api/chats/${b.here.id}/message`, { text: "Work" });
  await b.server.reached(1);
  const asked = b.ask("POST", `/api/chats/${b.here.id}/agent-machine`, { action: "move", folder });
  const { openRequests } = await import("../electron/server/runs/permissions.js");
  const { requestId } = await waitForTruthy(() => openRequests(b.here.id)[0], "the card");
  fs.rmdirSync(dir);
  fs.symlinkSync(secret, dir);
  await b.call("POST", `/api/chats/${b.here.id}/permission-decision`, { requestId, behavior: "allow" });
  assert.equal((await asked).body.code, "FOLDER_INVALID");
  assert.deepEqual([b.now().instance ?? null, store.listMachineCopies({ projectId: PROJECT })], [null, []]);
  b.server.open(1);
  await b.over();
}, { both: true }));

for (const provider of PROVIDERS) test(`${provider}: a parent that is stopped while its child gets a folder has no child, its task is free, and nothing is left`, () => withParent(provider, async (b) => {
  const { dir } = await b.copied({ "a.txt": "1\n" });
  commit(dir, "a.txt", "2\n");
  const { entry } = await b.call("POST", `/api/chats/${b.here.id}/board`, { title: "Sort", text: "", status: "open" });
  const way = b.standAt();
  await b.asks({ machine: "server", entry: String(entry.id) });
  await way.reached();
  assert.deepEqual([b.children(), store.worktreesWithoutChat().length], [[], 1], "the folder comes first");
  b.wire.hold(); // the end of the call there is not heard here: only the turn says so
  assert.equal((await b.ask("POST", `/api/chats/${b.here.id}/stop`, {})).status, 200);
  way.open();
  await waitForTruthy(() => store.worktreesWithoutChat().length === 0, "its folder is cleared away");
  assert.deepEqual(b.left(), NOTHING);
  b.wire.flow();
  await b.rest();
  assert.deepEqual(b.left(), NOTHING);
  const [task] = (await b.ask("GET", `/api/chats/${b.here.id}/board`)).body.entries;
  assert.deepEqual([task.status, task.assignee ?? null], ["open", null]);
}));

test("a parent in the archive, and one whose machine was taken from it, gets no child any more, with a worktree of the project too", () => withParent("claude", (b) => secondMachine(b, async () => {
  const { dir } = await b.copied({ "a.txt": "1\n" });
  write(dir, "open.txt", "open\n");
  let way = b.standAt(), asked = start(b, { machine: "Studio" });
  await way.reached();
  await knows(b, machineRow(b, MACHINE, "MacBook"), machineRow(b, STUDIO, "Studio", { grants: [] }));
  way.open();
  assert.equal((await asked).body.code, "MACHINE_NOT_ALLOWED");
  assert.deepEqual(b.left(), NOTHING);

  const other = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude", model: "claude-haiku-4-5-20251001", permissionMode: "bypassPermissions" });
  store.updateChat(other.id, { projectId: PROJECT });
  for (const [id, body] of [[other.id, { worktree: true }], [b.here.id, { machine: "server" }]]) {
    way = b.standAt();
    asked = b.ask("POST", `/api/chats/${id}/child-chats`, { task: "Sort the notes", ...body });
    await way.reached();
    assert.equal((await b.ask("PUT", `/api/chats/${id}/archive`, { archived: true })).status, 200);
    way.open();
    const { body: said } = await asked;
    assert.ok(said.reason === "parent" && !said.chat, JSON.stringify(said));
    assert.deepEqual([b.left(), store.childChatIds(other.id)], [NOTHING, []]);
  }
})));

test("whoever ends the call ends the way of the code too, also when the machine cannot be reached", () => withProject(async (b) => {
  const { copy } = await b.copied({ "a.txt": "1\n" });
  const call = new AbortController();
  b.wire.hold(); // the question goes out, its answer does not come
  const asked = fetch(`${b.base}/api/chats/${b.here.id}/child-chats`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ task: "Sort the notes", machine: "server" }), signal: call.signal }).then((r) => r.text());
  asked.catch(() => {});
  await waitForTruthy(() => stepOf(copy.id), "the fetch is on");
  b.wire.cut();
  await waitForTruthy(() => !machineOnline(MACHINE), "the machine is away");
  call.abort();
  await waitForTruthy(() => !stepOf(copy.id), "nothing waits for it any more");
  assert.deepEqual([store.childChatIds(b.here.id), machineOnline(MACHINE)], [[], false]);
}, { both: true }));

for (const provider of ["claude", "codex"]) test(`${provider}: a crash while a child gets its folder leaves no chat, and the next start clears the folder`, () => withChatThere(provider, async (b) => {
  const dir = path.join(b.root, "workspace", "shop");
  newRepo(dir, { "a.txt": "1\n" });
  const project = await b.projectWithoutInstance({ name: "Shop", path: dir });
  const chat = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider, model: b.chat.model, permissionMode: "bypassPermissions" });
  await b.call("PATCH", `/api/chats/${chat.id}`, { title: "New cart", projectId: project.id });
  await b.known({ maxChats: 3 });
  await b.call("POST", `/api/chats/${chat.id}/place`, { place: MACHINE });
  const at = () => b.query("SELECT instance FROM chats WHERE id = ?", chat.id)[0].instance;
  await waitForTruthy(at, "its copy stands");
  const { root } = b.query("SELECT root FROM machine_copies WHERE id = ?", at().slice("machine-".length))[0];
  write(b.machine.local(root), "open.txt", "open\n");
  const way = standIn(dir), of = () => b.query("SELECT id FROM chats WHERE parent_chat_id = ?", chat.id), rows = () => b.query("SELECT chat_id FROM chat_worktrees");
  await b.call("POST", `/api/chats/${chat.id}/message`, { text: `Have it reviewed\nUSE-TOOLS ${JSON.stringify([{ server: "cbase", tool: TOOL, args: { action: "start", task: "Review", machine: "server" } }])}` });
  await way.reached();
  assert.deepEqual([of().length, rows().length, git(dir, "worktree", "list").split("\n").length], [0, 1, 2]);
  await b.crash();
  way.open();
  await waitForTruthy(() => rows().length === 0, "the folder is cleared away");
  assert.deepEqual([of().length, git(dir, "worktree", "list").split("\n").length, git(dir, "branch", "--list", "cbase/*")], [0, 1, ""]);
  b.open(1); b.open(2);
  await b.over();
}));

test("nobody begins in a folder of cbase itself: not a child, not a chat that moves, not by the word of a person; nobody is asked", () => withProject(async (b) => {
  const { copy } = await b.copied({ "a.txt": "1\n" });
  const { machineRoots } = await import("../electron/server/machines/channel.js");
  const { copies, chats } = machineRoots(MACHINE);
  const link = path.join(b.machine.home, "link");
  fs.symlinkSync(b.machine.local(copy.root), link);
  const other = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude", model: "claude-haiku-4-5-20251001", permissionMode: "bypassPermissions" });
  for (const folder of [copy.root, copies, chats, b.machine.remoteOf(path.dirname(b.machine.local(chats))), b.machine.remoteOf(link)]) {
    const said = [await start(b, { folder }), await b.ask("POST", `/api/chats/${other.id}/agent-machine`, { action: "move", folder }), await b.go({ folder }, other.id)];
    for (const { body } of said) assert.ok(body.code === "FOLDER_INVALID" && (/belongs to cbase/.test(body.error) || /gehört auf MacBook cbase/.test(body.error)), JSON.stringify(body));
    assert.match(said[0].body.error, /without `machine` and `folder`/);
    assert.match(said[2].body.error, /Wähle einen anderen Ordner/);
  }
  assert.deepEqual([store.childChatIds(b.here.id), store.listMachineCopies({ machineId: MACHINE }).filter((c) => c.kind === "folder" && c.projectId === PROJECT), store.getChat(other.id).instance ?? null], [[], [], null]);
  assert.deepEqual([["/h/Cbase/x", false], ["/h/Cbase/x", true], ["/h/Cbase/x", null], ["/h/cbase-2", false], ["/h", false], ["/h/cbase/x", true]].map(([p, tells]) => insideThere(MACHINE, "/h/cbase", p, tells)), [true, false, false, false, false, true]);
  const stays = await b.ask("POST", `/api/chats/${b.here.id}/agent-machine`, { action: "move", folder: copy.root });
  assert.deepEqual([stays.body.changed, stays.body.state], [false, "now"], "where it works already");
}));

test("a copy stays while a chat works in a folder inside it that was chosen before, also when its workspace goes", () => withProject(async (b) => {
  const { dir, copy } = await b.copied({ "a.txt": "1\n" });
  const { openFolder } = await import("../electron/server/machines/folders.js");
  fs.mkdirSync(path.join(dir, "docs"));
  const inner = await openFolder(b.chat, MACHINE, `${copy.root}/docs`);
  assert.equal((await b.back()).status, 200);
  assert.equal((await b.ask("DELETE", `/api/machines/copies/${copy.id}`, { force: true })).body.code, "COPY_IN_USE");
  // As the deletion of the workspace does it: noted, then the rows go.
  const ids = trashNoted(store.getWorkspace(b.ws.id), (c) => c.root);
  store.changeMachineCopy(copy.id, { state: "removed" });
  const { db } = await import("../electron/server/store/db.js");
  db.prepare("DELETE FROM machine_copies WHERE id = ?").run(copy.id);
  assert.deepEqual([[...(await trashOf(ids)).values()], fs.existsSync(dir), store.chatsInMachineCopy(inner.id)], [["left"], true, [b.chat.id]]);
  assert.equal(machineOnline(MACHINE), true);
}));
