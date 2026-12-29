// A child chat is there as a whole or not at all (chats/child-chats.js childBegins): its row, its place, what it owes and its first message are ONE commit. Here the database
// refuses the first message, the last thing that is written: what a server that dies in the middle leaves behind is the same.
//   (1) every kind of start: fresh, beside itself, with a worktree, in another project, forked, for a task of the board: no chat, no worktree, the task free, the parent as before;
//       the next start goes through, and its first turn runs
//   (2) with a copy on a machine, and in a folder there: no copy and no row either
// Counter-tests (sabotage ⇒ red): childBegins outside of inOneTransaction => (1) (2); deliverUserPrompt starting the turn before the commit => (1)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { running } from "../electron/server/runs/state.js";
import { plan, withProviders } from "./chat-tree-harness.mjs";
import { knows, machineRow, withParent } from "./machine-child-bench.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { newRepo } from "./machine-code-bench.mjs";

const HALF = "TASK-HALFWAY";
const refuses = () => {
  db.exec(`CREATE TEMP TRIGGER halfway_m BEFORE INSERT ON messages WHEN (SELECT title FROM chats WHERE id = NEW.chat_id) = 'Half' BEGIN SELECT RAISE(ABORT, 'the server is gone'); END;
    CREATE TEMP TRIGGER halfway_q BEFORE INSERT ON run_inputs WHEN (SELECT title FROM chats WHERE id = NEW.chat_id) = 'Half' BEGIN SELECT RAISE(ABORT, 'the server is gone'); END;`);
  return () => db.exec("DROP TRIGGER halfway_m; DROP TRIGGER halfway_q;");
};
const count = (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
const state = () => Object.fromEntries(["chats", "chat_family", "chat_worktrees", "machine_copies", "active_runs", "run_inputs", "chat_hints", "board_log"].map((t) => [t, count(t)]));
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" }).trim();

test("(1) every kind of start on this server", () => withProviders(async (ctx) => {
  const { root, ws, call, chatAt, write, turns, waitForQuiet } = ctx;
  const repo = async (name) => {
    const at = path.join(root, "projects", name);
    fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, "a.txt"), "1\n");
    git(at, "init", "-q"); git(at, "add", "."); git(at, "commit", "-qm", "one");
    return store.getProject((await call("POST", `/api/workspaces/${ws.id}/projects`, { path: at, name })).body.id);
  };
  const alpha = await repo("Alpha"); await repo("Beta");
  const top = await chatAt("claude", { projectId: alpha.id }), lead = await chatAt("claude", { projectId: alpha.id });
  for (const c of [top, lead]) await write(c.id, [["say", "x"]]);
  await waitForQuiet();
  assert.equal((await call("PUT", `/api/chats/${lead.id}/parent`, { parentId: top.id })).status, 200);
  await write(lead.id, [["say", "x"]]); await waitForQuiet();
  for (const [kind, more] of Object.entries({ fresh: {}, sibling: { sibling: true }, worktree: { worktree: true }, project: { project: "Beta" }, "project and worktree": { project: "Beta", worktree: true }, fork: { fork: true }, entry: { entry: "" } })) {
    const entry = kind === "entry" ? (await call("POST", `/api/chats/${top.id}/board`, { title: "Sort", text: "", status: "open" })).body.entry : null;
    const start = () => call("POST", `/api/chats/${lead.id}/child-chats`, { task: `${HALF} ${plan([["say", "BEGUN"]])}`, title: "Half", wake: "never", ...more, ...(entry ? { entry: entry.id } : {}) });
    const before = state(), seen = store.familyOf(lead.id), heads = git(alpha.path, "worktree", "list"), n = turns().length;
    const again = refuses();
    const r = await start();
    again();
    assert.equal(r.status, 500, `${kind}: ${JSON.stringify(r.body)}`);
    assert.deepEqual([state(), store.familyOf(lead.id), git(alpha.path, "worktree", "list")], [before, seen, heads], kind);
    if (entry) assert.deepEqual([store.boardEntry(Number(entry.id.slice(1))).assignee, store.boardEntry(Number(entry.id.slice(1))).status], [null, "open"]);
    const yes = await start();
    assert.equal(yes.status, 201, `${kind}: ${JSON.stringify(yes.body)}`);
    await waitForQuiet();
    assert.ok(turns().length > n && store.newestMessage(yes.body.chat.id, ["assistant"])?.text.includes("BEGUN"), kind);
  }
  // What comes behind the first message fails too: the word to the parent of a sibling. No turn may have begun for a chat that is not there.
  const before = state(), n = turns().length;
  db.exec(`CREATE TEMP TRIGGER halfway_p BEFORE INSERT ON messages WHEN NEW.chat_id = '${top.id}' BEGIN SELECT RAISE(ABORT, 'the server is gone'); END;`);
  const r = await call("POST", `/api/chats/${lead.id}/child-chats`, { task: `${HALF} ${plan([["say", "GHOST"]])}`, title: "Half", wake: "never", sibling: true });
  assert.deepEqual([r.status, running.size], [500, 0]);
  db.exec("DROP TRIGGER halfway_p");
  await waitForQuiet();
  assert.deepEqual([state(), turns().length], [before, n]);
}));

test("(2) with a copy on a machine, and in a folder there", () => withParent("claude", async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  await knows(b, machineRow(b, MACHINE, "MacBook"));
  const { folder } = b.notes();
  for (const [kind, more] of Object.entries({ copy: {}, folder: { folder } })) {
    const wish = { task: HALF, title: "Half", wake: "never", machine: "MacBook", ...more };
    const before = state(), copies = store.listMachineCopies({}).length, n = b.children().length;
    const again = refuses();
    const answer = b.wants(wish);
    if (kind === "folder") await b.decide("allow");
    const no = await answer;
    again();
    assert.match(no.text, /the server is gone/);
    await b.rest();
    assert.deepEqual([b.children().length, store.listMachineCopies({}).length, state().chats, state().chat_family], [n, copies, before.chats, before.chat_family], kind);
    const well = b.wants(wish);
    if (kind === "folder") await b.decide("allow");
    assert.ok(!(await well).isError, kind);
    await b.rest();
    assert.equal(b.children().length, n + 1);
  }
}));
