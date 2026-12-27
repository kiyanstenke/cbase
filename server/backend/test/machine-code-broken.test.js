// The way of the code when something breaks in the middle: the connection, the service on the machine, this server.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/copies.js        no second try after a service that is back already → "the service there breaks …"; `machineIsBack` without the rows in
//                             "building" or without `about.leaving` → "a restart of the server …"
//   machines/code-way.js      the packed file not dropped → "the connection breaks …"
//   machines/code-program.js  `had` always 0, the checksum not compared → "what has arrived …"; `clear` without `.cbase-copy` → "a folder with the name …"
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { machineOnline, machineRoots } from "../electron/server/machines/channel.js";
import { mirrorKey, placeThere } from "../electron/server/machines/code-out.js";
import { ask, carry } from "../electron/server/machines/code-way.js";
import { stepOf } from "../electron/server/machines/copies.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { PROJECT, git, newRepo, read, withProject, write } from "./machine-code-bench.mjs";

const MiB = 1024 * 1024;
/** A repository whose pack is about as large as this: more than the window of a stream, so it is on its way for a while. */
function large(dir, size) {
  newRepo(dir, { "a.txt": "a\n" });
  fs.writeFileSync(path.join(dir, "large.bin"), crypto.randomBytes(size));
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "large");
}
const sameLarge = (a, b) => fs.readFileSync(path.join(a, "large.bin")).equals(fs.readFileSync(path.join(b, "large.bin")));
const away = () => waitForTruthy(() => !machineOnline(MACHINE), "the machine is away");

for (const [what, breaks] of [["the connection", async (b) => { b.wire.cut(); await away(); b.wire.mend(); }], ["the service there", (b) => b.machine.crash()]]) {
  test(`${what} breaks in the middle of the way out and of the way back: it goes on, and what arrives is whole`, () => withProject(async (b) => {
    large(b.project, 24 * MiB);
    const { id } = (await b.go()).body.copy;
    await waitForTruthy(() => stepOf(id)?.done > 0 || store.getMachineCopy(id).state !== "building", "bytes are on their way");
    assert.equal(stepOf(id)?.step, "send", store.getMachineCopy(id).error);
    await breaks(b);
    const { copy, dir } = await b.ready();
    assert.equal(copy.error, "");
    assert.ok(sameLarge(b.project, dir));
    assert.equal(git(dir, "status", "--porcelain"), "");

    fs.writeFileSync(path.join(dir, "large.bin"), crypto.randomBytes(24 * MiB));
    store.changeMachineCopy(id, { dirty: true });
    const answer = b.fetchNow();
    await waitForTruthy(() => stepOf(id)?.done > 0, "bytes are on their way back");
    await breaks(b);
    await answer;
    await waitForTruthy(() => !store.getMachineCopy(id).dirty, "it was made up for");
    const open = `machine-open/macbook/${b.here.id.slice(0, 8)}`;
    git(b.project, "cat-file", "-e", `${open}:large.bin`);
    assert.equal(git(b.project, "rev-parse", `${open}:large.bin`), git(dir, "hash-object", "large.bin"));
    assert.equal(fs.readdirSync(path.join(b.project, ".git", "cbase-transfer")).length, 0, "nothing of a transfer is left");
  }));
}

test("what has arrived is not sent again, and what arrived wrong is not taken", () => withProject(async (b) => {
  large(b.project, 3 * MiB);
  const { copies } = machineRoots(MACHINE);
  const there = placeThere(store.getMachine(MACHINE), { copyId: "x", workspaceId: b.ws.id, projectId: PROJECT }, copies);
  const from = { inst: null, cwd: b.project, repo: b.project };
  const repo = path.join(copies, ".mirror", "m");
  const oid = git(b.project, "rev-parse", "HEAD");
  await ask(there, { do: "mirror", dir: repo, format: "sha1", shallow: [] });
  const { size, sha256 } = await ask(from, { do: "pack", repo: b.project, name: "t", wants: [oid], haves: [], max: 1e9 });
  const part = path.join(repo, "cbase-transfer", `in-${sha256}.part`);
  fs.mkdirSync(path.dirname(part), { recursive: true });
  const whole = fs.readFileSync(path.join(b.project, ".git", "cbase-transfer", "t.pack"));
  // Its beginning came wrong: refused by its checksum, and the next try begins anew.
  fs.writeFileSync(part, Buffer.alloc(MiB, 7));
  const send = () => carry({ from, to: { ...there, repo }, name: "t", wants: [oid], haves: [] });
  await assert.rejects(send(), (e) => e.reason === "CHECKSUM");
  assert.equal(fs.existsSync(part), false);
  fs.writeFileSync(part, whole.subarray(0, 2 * MiB));
  assert.deepEqual(await send(), { sent: size - 2 * MiB, refused: [] });
  assert.equal(git(repo, "cat-file", "-t", oid), "commit");
}));

test("a restart of the server goes on from the rows: a copy half made is made, a chat on its way out leaves", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  // As an earlier run of the server left it: the row, half a folder, no process.
  const copy = store.createMachineCopy({ machineId: MACHINE, workspaceId: b.ws.id, projectId: PROJECT, chatId: b.here.id, kind: "copy", root: "", about: { names: { machine: "macbook", chat: b.here.id.slice(0, 8), folder: { project: "shop", chat: "old-title" } } } });
  const half = path.join(b.machine.home, "copies", "shop", `old-title-${copy.id.slice(0, 6)}`);
  write(half, ".cbase-copy", JSON.stringify({ copyId: copy.id }));
  write(half, "rest.txt", "of the first try\n");
  const again = async () => { b.wire.cut(); await away(); b.wire.mend(); };
  await again();
  const { dir } = await b.ready();
  assert.equal(dir, half);
  assert.deepEqual([read(dir, "a.txt"), fs.existsSync(path.join(dir, "rest.txt")), b.now().instance], ["1\n", false, `machine-${copy.id}`]);

  write(dir, "a.txt", "2\n");
  store.changeMachineCopy(copy.id, { about: { ...store.getMachineCopy(copy.id).about, leaving: { [b.here.id]: { by: "human" } } } });
  await again();
  await waitForTruthy(() => !b.now().instance, "the chat is back");
  assert.equal(git(b.project, "show", `machine-open/macbook/${b.here.id.slice(0, 8)}:a.txt`), "2");
  assert.equal(store.getMachineCopy(copy.id).about.leaving, undefined);
}));

test("a folder with the name of a copy that is not this copy is not touched", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  const copy = store.createMachineCopy({ machineId: MACHINE, workspaceId: b.ws.id, projectId: PROJECT, chatId: b.here.id, kind: "copy", root: "", about: { names: { machine: "macbook", chat: "x", folder: { project: "shop", chat: "new-cart" } } } });
  const foreign = path.join(b.machine.home, "copies", "shop", `new-cart-${copy.id.slice(0, 6)}`);
  write(foreign, "mine.txt", "of the person\n");
  b.wire.cut(); await away(); b.wire.mend();
  assert.equal((await b.ready()).copy.state, "error");
  assert.deepEqual(fs.readdirSync(foreign), ["mine.txt"]);
  await waitForTruthy(() => !fs.existsSync(path.join(b.machine.home, "copies", ".mirror", mirrorKey(PROJECT, ""))), "nor is a mirror nobody uses left");
}));
