// Child chats an agent starts (chats/child-chats.js, MCP cbase_child_chat; spec KC1–KC17) and the column they hang on
// (`chats.parent_chat_id`, store/child-chats.js) — on the real server with the fake CLI.
//
// The guards:
//   (1) schema: the column is backfilled from the background rows of graph_starts in the migration; the archive triggers exist
//   (2) start through the REAL MCP server: the child inherits provider, model, effort, ultracode, project, folder and instance,
//       carries `parentChatId` (GET and the list), its first message is a <cbase-message> from chat:<parent>, it ran a turn;
//       it is no graph child (isChildChat false, archivable, in the list)
//   (3) report: what a child reports goes to its DIRECT parent (address chat:<child>) and the idle parent runs a turn; a grandchild
//       reports to the child, never to the grandparent; an archived parent gets nothing. The end of a turn alone is not reported — when
//       and how the parent wakes: chat-tree-reports.test.js, chat-tree-restart.test.js
//   (4) refusals: role (subagent, workflow agent) 403, task missing/too long, title of 60 characters, unknown field, non-boolean
//       fork 400; list and stop reach only descendants; an agent's title stays, without one the title model names the child
//   (5) fork: true copies the parent's history before the task, but not the parent's goal; a silent child's last
//       answer is one of its own newest input — never the copied parent answer; a graph child is not forked (400)
//   (6) archive: a running child is open work of the parent (409 reason "children"); the precheck names `children`; archiving
//       takes every descendant along (same timestamp); the human's restore brings them back, an individually archived child
//       stays; work in the parent (fetchBack) does not resurrect them; restoring a child brings its parent back; auto-archive
//       skips a parent with an active child; a graph run's child under the same parent is not archived with it
//   (7) delete: 409 HAS_CHILDREN with the number of descendants, `children=detach` moves the children up one level,
//       `children=delete` deletes the family, another value 400
//   (8) folder: moving the parent moves its descendants; moving a child on its own (folder or project) detaches it; a working
//       descendant outside the folder holds the folder's archive
//   (9) visibility: only the main run of a coding chat is offered cbase_child_chat (not a subagent, a workflow agent, the outer
//       loop, a special run)
//   (10) worktree: `worktree: true` creates `cbase/child-<id>` in the project's repo, the chat works in it (cwd), the report
//        names the branch
//
// Counter-tests (which sabotage turns which test red):
//   store/child-chats.js: backfill statement emptied                             => (1) red (parent_chat_id stays NULL)
//   chats/child-chats.js createFresh: model/effort not inherited                  => (2) red
//   chats/child-chats.js: buildMessage address `chat:<parent>` dropped            => (2) red (no reply address)
//   chats/child-reports.js reportFromChild: a report without a running turn not closed => (3) red (no report at the parent)
//   chats/child-reports.js settleParent: the top of the tree instead of the direct parent => (3) red (the grandchild's report misses it)
//   chats/child-chats.js roleRefusal: always null                                 => (4) red (subagent gets 201)
//   chats/child-chats.js: maybeAutoTitle not called                               => (4) red (the untitled child keeps its line)
//   chats/archive.js archiveOpenWork: descendants not asked                       => (6) red (archived despite the running child)
//   store/child-chats.js trigger chats_archive_takes_children removed             => (6) red (child stays active)
//   store/chats.js fetchChatBack: `children` ignored (way down always)            => (6) red (fetchBack resurrects the child)
//   chats/routes.js DELETE: HAS_CHILDREN check removed                            => (7) red (200 instead of 409)
//   store/chats.js deleteChat: childChatsMoveUp removed                           => (7) red (detached child names a missing parent)
//   chats/routes.js PATCH: descendants not moved                                  => (8) red
//   chats/fork.js: the goal copied into a child                                  => (5) red
//   chats/child-reports.js silentPart: newest assistant row of the history       => (5) red (stale answer in the message)
//   store/child-chats.js descendantsSql: NOT_GRAPH_CHILD dropped                 => (6) red (the graph child is archived)
//   chats/routes.js PATCH: projectMoved not detaching                            => (8) red
//   chats/routes.js folderLocks: openWork instead of archiveOpenWork             => (8) red (folder archived over the child)
//   mcp/visibility.js: cbase_child_chat out of alwaysLocked                       => (9) red (a subagent sees it)
//   chats/child-chats.js: createGraphWorktree with kind "graph"                   => (10) red (branch cbase/graph-…)
// The creation of a graph child with `parentChatId` is held by graph-background.test.js ("main seam": GET …/parentChatId).
// No timers: every wait is for an event or a state (waitFor, waitForQuiet).

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { STOPPED_TURN } from "../electron/server/runs/hints.js";
import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { initChildChatSchema } from "../electron/server/store/child-chats.js";
import { isChildChat, archivable } from "../electron/server/chats/genus.js";
import { settleSoon } from "../electron/server/chats/child-reports.js";
import { fetchBack } from "../electron/server/runs/archive.js";
import { running } from "../electron/server/runs/state.js";
import { resolveCwd } from "../electron/server/runs/system-prompt.js";
import { offeringNames } from "../electron/mcp/offering.js";
import { isMessage, readMessage } from "../electron/server/runs/message-marker.js";
import { T } from "../electron/server/i18n.js";
import { json, makeChat, makeProject, makeWorkspace, ok, waitFor, withMcp, withServer } from "./server-harness.mjs";

const TOOL = "cbase_child_chat";
const start = (base, parentId, body) => json(`${base}/api/chats/${parentId}/child-chats`, { method: "POST", body: JSON.stringify(body) });
const list = (base, parentId) => json(`${base}/api/chats/${parentId}/child-chats`);
const stop = (base, parentId, childId) => json(`${base}/api/chats/${parentId}/child-chats/${childId}/stop`, { method: "POST", body: "{}" });
const log = (base, chatId) => ok(`${base}/api/chats/${chatId}/log`);
const archive = (base, chatId, archived = true) => json(`${base}/api/chats/${chatId}/archive`, { method: "PUT", body: JSON.stringify({ archived }) });
const precheck = (base, chatId) => ok(`${base}/api/chats/${chatId}/archive`);
const patch = (base, chatId, body) => json(`${base}/api/chats/${chatId}`, { method: "PATCH", body: JSON.stringify(body) });
const erase = (base, chatId, q = "") => json(`${base}/api/chats/${chatId}${q}`, { method: "DELETE" });
// The messages a chat got from `chat:<from>` (agent communication form).
const reportsFrom = async (base, chatId, from) => (await log(base, chatId))
  .filter((z) => z.role === "user" && isMessage(z.text) && readMessage(z.text).address === `chat:${from}`).map((z) => readMessage(z.text));
// The child's report, as its MCP server sends it — the fake CLI here calls no tools.
const report = (base, childId, body = {}) => ok(`${base}/api/chats/${childId}/child-chats/report`, { method: "POST", body: JSON.stringify({ state: "done", text: "REPORTED", ...body }) });
// A child that the test sets up through the route with the parent's run as caller (role "coding").
async function child(base, parentId, body = {}) {
  const r = await start(base, parentId, { task: "child task", title: "Kid", ...body });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.chat;
}

test("(1) schema: parent_chat_id is backfilled from the background rows of graph_starts; the archive triggers stand", async () => {
  await withServer(async ({ base, wsPath }) => {
    const ws = await makeWorkspace(base, "Schema", wsPath);
    const orch = await makeChat(base, ws.id);
    const kid = await makeChat(base, ws.id);
    const fore = await makeChat(base, ws.id);
    // Back to the state before the migration: no column, no triggers, no index — then a background and a foreground row.
    db.exec("DROP TRIGGER IF EXISTS chats_archive_takes_children; DROP TRIGGER IF EXISTS chats_active_restores_parent; DROP TRIGGER IF EXISTS chats_active_restores_parent_new; DROP TRIGGER IF EXISTS chat_family_detached; DROP TRIGGER IF EXISTS chat_family_archived; DROP INDEX IF EXISTS idx_chats_parent; ALTER TABLE chats DROP COLUMN parent_chat_id");
    const row = { workflowId: "w", workflowName: "W", shortName: "w", status: "stopped" };
    store.createGraphStart({ id: "gs-back", chatId: orch.id, childChatId: kid.id, background: true, ...row });
    store.createGraphStart({ id: "gs-fore", chatId: fore.id, background: false, ...row });
    initChildChatSchema();
    assert.equal(store.getChat(kid.id).parentChatId, orch.id, "the background child names its orchestrator");
    assert.equal(store.getChat(orch.id).parentChatId, null);
    assert.equal(store.getChat(fore.id).parentChatId, null, "a foreground row makes nobody a child");
    const triggers = db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'chats_%'").all().map((r) => r.name);
    for (const n of ["chats_archive_takes_children", "chats_active_restores_parent", "chats_active_restores_parent_new"]) assert.ok(triggers.includes(n), n);
  });
});

test("(2)+(3) start through the MCP server: inherits run values and place, a <cbase-message> from the parent, a turn; reports go to the DIRECT parent", async () => {
  await withServer(async ({ base, wsPath, projPath, waitForQuiet, turns }) => {
    const ws = await makeWorkspace(base, "Kids", wsPath);
    const proj = await makeProject(base, ws.id, projPath);
    const folder = await ok(`${base}/api/chat-folders`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, projectId: proj.id, name: "F" }) });
    const parent = await makeChat(base, ws.id);
    await ok(`${base}/api/chats/${parent.id}`, { method: "PATCH", body: JSON.stringify({ projectId: proj.id, folderId: folder.id, effort: "high", ultracode: true, title: "Parent" }) });
    store.addMessage(parent.id, "user", "the human's message"); // the parent is in the list on its own, not through the report
    let created;
    await withMcp({ CBASE_BASE_URL: base, CBASE_CHAT_ID: parent.id, CBASE_WORKSPACE_ID: ws.id }, async ({ listTools, call }) => {
      assert.ok((await listTools()).includes(TOOL), "the main run is offered the tool");
      const r = await call(TOOL, { action: "start", task: "Find MARKER-TASK", title: "Research" });
      assert.equal(r.isError, false, r.text);
      created = r.data.chat;
      assert.match(r.data.hint, new RegExp(`chat:${created.id}`), "the hint names the address for follow-ups");
    });
    const p = store.getChat(parent.id);
    const c = store.getChat(created.id);
    for (const k of ["workspaceId", "projectId", "folderId", "provider", "model", "effort", "ultracode", "profile", "permissionMode", "instance"]) {
      assert.deepEqual(c[k], p[k], `inherits ${k}`);
    }
    assert.equal(c.ultracode, true);
    assert.equal(c.title, "Research");
    assert.equal(c.parentChatId, parent.id);
    assert.equal((await ok(`${base}/api/chats/${c.id}`)).parentChatId, parent.id, "GET carries the column");
    assert.equal((await ok(`${base}/api/chats/${c.id}`)).instancePinned, false, "an agent's child switches instance like any chat");
    assert.equal(isChildChat(c), false, "an agent's child is no graph child");
    assert.ok(!store.graphStartOfChild(c.id), "no graph row names it");
    assert.equal(archivable(c), true);

    await waitForQuiet();
    const first = (await log(base, c.id)).find((z) => z.role === "user");
    assert.ok(first && isMessage(first.text), "the first message is an agent message");
    assert.equal(readMessage(first.text).address, `chat:${parent.id}`, "with the parent as reply address");
    assert.match(readMessage(first.text).text, /MARKER-TASK/);
    const listed = await ok(`${base}/api/chats?workspaceId=${ws.id}`);
    assert.equal(listed.find((x) => x.id === c.id)?.parentChatId, parent.id, "the list carries parentChatId");
    assert.equal(listed.find((x) => x.id === parent.id)?.parentChatId, null);

    // (3) the child reported nothing and rests: the net brings its last answer ("OK" from the fake CLI) once, and the idle parent ran a
    // turn with it; a report of its own comes with its text.
    const [silent] = await waitFor(async () => { const r = await reportsFrom(base, parent.id, c.id); return r.length ? r : null; }, "the net at the parent");
    assert.match(silent.text, /OK/);
    await report(base, c.id);
    const second = await waitFor(async () => { const r = await reportsFrom(base, parent.id, c.id); return r.length > 1 ? r[1] : null; }, "report at the parent");
    assert.match(second.text, /REPORTED/);
    assert.ok(turns().some((t) => String(t.text).includes(`address="chat:${c.id}"`)), "the parent was woken with the report");

    // A grandchild reports to its parent (the child), never to the grandparent.
    const g = await child(base, c.id, { task: "grand task", title: "Grand" });
    await waitForQuiet();
    assert.equal((await reportsFrom(base, c.id, g.id)).length >= 1, true, "the grandchild reports to the child");
    assert.deepEqual(await reportsFrom(base, parent.id, g.id), [], "never to the grandparent");

    // An archived parent gets nothing (the child goes into the archive with it — what is still open is asked anyway).
    assert.equal((await archive(base, c.id)).status, 200);
    const before = (await log(base, c.id)).length;
    store.addReport(g.id, { state: "done", text: "TOO-LATE", due: true });
    settleSoon();
    await waitForQuiet();
    assert.equal((await log(base, c.id)).length, before, "nothing delivered into the archived parent");
  });
});

test("(4) refusals and the reach of list and stop", async () => {
  await withServer(async ({ base, wsPath, waitForQuiet }) => {
    const ws = await makeWorkspace(base, "Refuse", wsPath);
    const parent = await makeChat(base, ws.id);
    const other = await makeChat(base, ws.id);
    for (const [body, status, what] of [
      [{ task: "x", ofProfile: "agent-1" }, 403, "a subagent"],
      [{ task: "x", workflowAgent: "wf-1" }, 403, "a workflow agent"],
      [{ title: "x" }, 400, "task missing"],
      [{ task: "x".repeat(16001) }, 400, "task too long"],
      [{ task: "x", title: "t".repeat(60) }, 400, "a title of 60 characters"],
      [{ task: "x", fork: "yes" }, 400, "fork not a boolean"],
      [{ task: "x", colour: "red" }, 400, "unknown field"],
    ]) {
      const r = await start(base, parent.id, body);
      assert.equal(r.status, status, `${what}: ${JSON.stringify(r.body)}`);
    }
    assert.equal(store.childChatIds(parent.id).length, 0, "no refusal created a chat");
    const kid = await child(base, parent.id, { title: "t".repeat(59) });
    await waitForQuiet();
    const l = await list(base, parent.id);
    assert.equal(l.status, 200);
    assert.deepEqual(l.body.children.map((x) => [x.chatId, x.state, x.address]), [[kid.id, "idle", `chat:${kid.id}`]]);
    assert.equal((await stop(base, other.id, kid.id)).status, 404, "a foreign chat does not stop it");
    const s = await stop(base, parent.id, kid.id);
    assert.equal(s.status, 200);
    assert.equal(s.body.stopped, false, "nothing was running");
    // KC16: the agent's title stays (titled), without one the task's first line stands until the title model names it.
    assert.equal(store.getChat(kid.id).titled, true, "an agent's title is not renamed later");
    const r = await start(base, parent.id, { task: "First line of the task\nmore" });
    assert.equal(r.status, 201);
    assert.equal(r.body.chat.title, "First line of the task");
    await waitFor(() => store.getChat(r.body.chat.id).title === "Title", "the title model names the untitled child");
  });
});

test("(5) fork: true begins with the parent's history; a graph child is not forked", async () => {
  await withServer(async ({ base, wsPath, waitForQuiet }) => {
    const ws = await makeWorkspace(base, "Fork", wsPath);
    const parent = await makeChat(base, ws.id);
    store.addMessage(parent.id, "user", "PARENT-HISTORY");
    store.addMessage(parent.id, "assistant", "PARENT-ANSWER");
    store.updateChat(parent.id, { goal: "PARENT-GOAL" });
    const kid = await child(base, parent.id, { fork: true, task: "continue FORK-TASK" });
    await waitForQuiet();
    assert.equal(store.getChat(kid.id).goal || "", "", "a forked child does not take the parent's goal (its task is its own)");
    const rows = (await log(base, kid.id)).map((z) => z.text);
    assert.ok(rows.indexOf("PARENT-HISTORY") >= 0 && rows.indexOf("PARENT-HISTORY") < rows.findIndex((t) => t.includes("FORK-TASK")), "history first, then the task");
    assert.equal(store.getChat(kid.id).parentChatId, parent.id);
    // A child that rests without an answer to its newest input: the net says so — never the previous one, never the parent's copied one.
    const seen = (await reportsFrom(base, parent.id, kid.id)).length;
    store.addMessage(kid.id, "user", "NEXT-INPUT");
    store.setOwes(kid.id);
    settleSoon();
    const silent = (await waitFor(async () => { const r = await reportsFrom(base, parent.id, kid.id); return r.length > seen ? r : null; }, "the net")).at(-1).text;
    assert.ok(silent.includes(T("It gave no final answer.")), silent);
    assert.doesNotMatch(silent, /PARENT-ANSWER|\bOK\b/, "no stale answer");
    await waitForQuiet();
    // A graph child (a background row names it) is refused.
    const g = await makeChat(base, ws.id);
    store.createGraphStart({ id: "gs-x", chatId: parent.id, childChatId: g.id, background: true, workflowId: "w", workflowName: "W", shortName: "w", status: "stopped" });
    const r = await start(base, g.id, { task: "x", fork: true });
    assert.equal(r.status, 400, JSON.stringify(r.body));
  });
});

test("(6) archive: a running child holds it, archiving takes the family, the human's restore brings it back, work does not", async () => {
  await withServer(async ({ base, wsPath, waitForQuiet }) => {
    const ws = await makeWorkspace(base, "Arch", wsPath);
    const parent = await makeChat(base, ws.id);
    store.addMessage(parent.id, "user", "hello");
    const busy = await child(base, parent.id, { task: "STAY-OPEN", title: "Busy" });
    await waitFor(() => running.has(busy.id), "the child runs");
    const pre = await precheck(base, parent.id);
    assert.equal(pre.children, 1);
    assert.deepEqual(pre.open.map((o) => [o.reason, o.chatId]), [["children", busy.id]], "the running child is open work of the parent");
    const held = await archive(base, parent.id);
    assert.equal(held.status, 409, JSON.stringify(held.body));
    assert.equal(store.getChat(busy.id).archivedAt, null);
    assert.equal((await stop(base, parent.id, busy.id)).body.stopped, true);
    await waitForQuiet();
    assert.deepEqual(store.openHints(busy.id).map((h) => h.text), [STOPPED_TURN.parent], "the child's next turn learns who cut it off");

    const solo = await child(base, parent.id, { title: "Solo" });
    const grand = await child(base, busy.id, { title: "Grand" });
    await waitForQuiet();
    // A candidate of the auto-archive? Not while a child is active.
    assert.equal(store.autoArchiveCandidate(parent.id, Date.now() + 86_400_000), null, "a parent with an active child is no auto-archive candidate");
    assert.equal((await archive(base, solo.id)).status, 200, "a child can be archived on its own");
    const soloAt = store.getChat(solo.id).archivedAt;
    // A graph run's child under the same parent: it follows its orchestrator by its own rules and is never archived.
    const graphKid = await makeChat(base, ws.id);
    store.updateChat(graphKid.id, { parentChatId: parent.id });
    store.createGraphStart({ id: "gs-arch", chatId: parent.id, childChatId: graphKid.id, background: true, workflowId: "w", workflowName: "W", shortName: "w", status: "stopped" });
    assert.equal((await archive(base, parent.id)).status, 200);
    const at = store.getChat(parent.id).archivedAt;
    assert.equal(store.getChat(graphKid.id).archivedAt, null, "the archive trigger does not take a graph child");
    assert.equal(store.getChat(busy.id).archivedAt, at, "the child goes with the same timestamp");
    assert.equal(store.getChat(grand.id).archivedAt, at, "the grandchild too");
    assert.equal(store.getChat(solo.id).archivedAt, soloAt, "the one archived before keeps its own");
    assert.equal((await precheck(base, parent.id)).children, 2, "the precheck of the archived parent names what comes back");

    // Work in the parent brings back only the parent.
    assert.equal(fetchBack(parent.id), true);
    assert.equal(store.getChat(busy.id).archivedAt, at, "work does not resurrect the children");
    // A child restored on its own brings its archived ancestors back — the parent is active already; restore the grandchild.
    assert.equal((await archive(base, parent.id)).status, 200);
    assert.equal((await archive(base, grand.id, false)).status, 200);
    assert.equal(store.getChat(busy.id).archivedAt, null, "the grandchild brought its parent back");
    assert.equal(store.getChat(parent.id).archivedAt, null, "and its grandparent");
    // The human's restore of the parent brings the rest that went with it; the individually archived one stays.
    assert.equal((await archive(base, parent.id)).status, 200);
    const back = await archive(base, parent.id, false);
    assert.equal(back.status, 200);
    assert.deepEqual(new Set(back.body.chatIds), new Set([parent.id, busy.id, grand.id]));
    assert.notEqual(store.getChat(solo.id).archivedAt, null, "the individually archived child stays in the archive");
  });
});

test("(7) delete: HAS_CHILDREN, detach moves the children up one level, delete takes the family", async () => {
  await withServer(async ({ base, wsPath, waitForQuiet }) => {
    const ws = await makeWorkspace(base, "Del", wsPath);
    const top = await makeChat(base, ws.id);
    const mid = await child(base, top.id, { title: "Mid" });
    const a = await child(base, mid.id, { title: "A" });
    const b = await child(base, a.id, { title: "B" });
    await waitForQuiet();
    const r = await erase(base, mid.id);
    assert.equal(r.status, 409);
    assert.deepEqual([r.body.code, r.body.children], ["HAS_CHILDREN", 2]);
    assert.equal((await erase(base, mid.id, "?children=yes")).status, 400);
    assert.ok(store.getChat(mid.id), "nothing deleted");
    assert.equal((await erase(base, mid.id, "?children=detach")).status, 200);
    assert.ok(!store.getChat(mid.id), "the chat is gone");
    assert.equal(store.getChat(a.id).parentChatId, top.id, "the direct child moves up to the deleted chat's parent");
    assert.equal(store.getChat(b.id).parentChatId, a.id, "the grandchild keeps its parent");
    const d = await erase(base, top.id, "?children=delete");
    assert.equal(d.status, 200, JSON.stringify(d.body));
    for (const k of [top, a, b]) assert.ok(!store.getChat(k.id), `${k.title || k.id} deleted`);
  });
});

test("(8) folder: the parent's move takes its descendants, a child's own move (folder or project) detaches it", async () => {
  await withServer(async ({ base, wsPath, projPath, waitForQuiet }) => {
    const ws = await makeWorkspace(base, "Fold", wsPath);
    const f1 = await ok(`${base}/api/chat-folders`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, name: "One" }) });
    const f2 = await ok(`${base}/api/chat-folders`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, name: "Two" }) });
    const parent = await makeChat(base, ws.id);
    const kid = await child(base, parent.id);
    const grand = await child(base, kid.id);
    await waitForQuiet();
    assert.equal((await patch(base, parent.id, { folderId: f1.id })).status, 200);
    assert.deepEqual([kid, grand].map((x) => store.getChat(x.id).folderId), [f1.id, f1.id], "the descendants follow");
    assert.equal((await patch(base, kid.id, { folderId: f2.id })).status, 200);
    assert.equal(store.getChat(kid.id).parentChatId, null, "moved on its own: detached");
    assert.equal(store.getChat(grand.id).folderId, f2.id, "its own child follows it");
    assert.equal(store.getChat(grand.id).parentChatId, kid.id);
    // Moved into another project: it leaves its family too.
    const proj = await makeProject(base, ws.id, projPath);
    assert.equal((await patch(base, grand.id, { projectId: proj.id })).status, 200);
    assert.equal(store.getChat(grand.id).parentChatId, null, "a project move detaches the child");
    // A descendant OUTSIDE the folder (the parent moved into another project, its child stayed) still holds the folder's
    // archive while it works — archiving the parent would take it along through the trigger.
    const p2 = await makeChat(base, ws.id);
    const busy = await child(base, p2.id, { task: "STAY-OPEN", title: "Busy" });
    await waitFor(() => running.has(busy.id), "the child runs");
    const pf = await ok(`${base}/api/chat-folders`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, projectId: proj.id, name: "P" }) });
    assert.equal((await patch(base, p2.id, { projectId: proj.id, folderId: pf.id })).status, 200);
    assert.equal(store.getChat(busy.id).folderId, null, "precondition: the child is outside the folder");
    store.addMessage(p2.id, "user", "hello");
    const held = await json(`${base}/api/chat-folders/${pf.id}/archive`, { method: "PUT", body: JSON.stringify({ archived: true }) });
    assert.equal(held.status, 409, JSON.stringify(held.body));
    assert.equal(store.getChat(busy.id).archivedAt, null, "the running child is not archived");
    assert.equal((await stop(base, p2.id, busy.id)).body.stopped, true);
    await waitForQuiet();
  });
});

test("(9) visibility: only the main run of a coding chat is offered cbase_child_chat", () => {
  assert.ok(offeringNames({}).includes(TOOL), "main run");
  for (const env of [{ CBASE_AGENT_DEPTH: "1" }, { CBASE_AGENT_DEPTH: "2" }, { CBASE_WORKFLOW_AGENT: "wf-1" }, { CBASE_OUTER_LOOP: "a:b", CBASE_TOOLS: JSON.stringify([TOOL]) }, { CBASE_ONLY_SUBAGENTS: "1" }]) {
    assert.equal(offeringNames(env).includes(TOOL), false, JSON.stringify(env));
  }
});

const GIT_ENV = {
  GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_COUNT: "5",
  GIT_CONFIG_KEY_0: "user.name", GIT_CONFIG_VALUE_0: "Test",
  GIT_CONFIG_KEY_1: "user.email", GIT_CONFIG_VALUE_1: "test@example.com",
  GIT_CONFIG_KEY_2: "core.excludesFile", GIT_CONFIG_VALUE_2: "/dev/null",
  GIT_CONFIG_KEY_3: "core.attributesFile", GIT_CONFIG_VALUE_3: "/dev/null",
  GIT_CONFIG_KEY_4: "init.defaultBranch", GIT_CONFIG_VALUE_4: "main",
};

test("(10) worktree: an own branch cbase/child-…, the chat works in it, the report names the branch", async () => {
  const prior = Object.fromEntries(Object.keys(GIT_ENV).map((k) => [k, process.env[k]]));
  Object.assign(process.env, GIT_ENV);
  try {
    await withServer(async ({ base, wsPath, projPath, waitForQuiet }) => {
      const git = (args, cwd) => {
        const r = spawnSync("git", args, { cwd, encoding: "utf8" });
        assert.equal(r.status, 0, `git ${args.join(" ")}: ${r.stderr}`);
        return r.stdout.trim();
      };
      const repo = path.join(projPath, "code");
      fs.mkdirSync(repo, { recursive: true });
      fs.writeFileSync(path.join(repo, "a.txt"), "one\n");
      git(["init", "-q"], repo);
      git(["add", "-A"], repo);
      git(["commit", "-qm", "start"], repo);
      const ws = await makeWorkspace(base, "Tree", wsPath);
      const proj = await makeProject(base, ws.id, projPath);
      const parent = await makeChat(base, ws.id);
      await ok(`${base}/api/chats/${parent.id}`, { method: "PATCH", body: JSON.stringify({ projectId: proj.id }) });
      const without = await makeChat(base, ws.id);
      assert.equal((await start(base, without.id, { task: "x", worktree: true })).status, 400, "no project ⇒ 400");
      const r = await start(base, parent.id, { task: "build it", title: "Builder", worktree: true });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const kid = r.body.chat;
      assert.equal(r.body.branch, `cbase/child-${kid.id.slice(0, 8)}`);
      const info = store.chatWorktree(kid.id);
      assert.ok(info && fs.existsSync(info.dir), "the worktree stands");
      assert.ok(git(["branch", "--list", "--format=%(refname:short)"], repo).split("\n").includes(r.body.branch), "the branch is in the repo");
      assert.equal(resolveCwd(store.getChat(kid.id)), info.dir, "the chat works in its worktree");
      await waitForQuiet();
      const [report] = await waitFor(async () => { const x = await reportsFrom(base, parent.id, kid.id); return x.length ? x : null; }, "report");
      assert.ok(report.text.includes(r.body.branch), `the report names the branch: ${report.text}`);
    });
  } finally {
    for (const [k, v] of Object.entries(prior)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
});
