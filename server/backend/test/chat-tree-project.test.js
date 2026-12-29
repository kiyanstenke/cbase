// A child chat in another project of the workspace (cbase_child_chat, `project`; chats/child-chats.js `base`): what it gets by its project it gets by its own,
// and nothing of its parent's folder goes along. Its place on a machine: machine-child-project.test.js.
//
//   (1) at every provider the tool starts one, from a chat in a project and from one without: the child stands in that project, in its main folder, in no
//       list folder, its instructions name that project; it reports to its parent, and the answer says what does not go along
//   (2) a name nobody has, one that several have, a project of another workspace, a fork: an error that says what there is, and no chat. The id decides
//       between two of the same name, and the parent's own project named is no other one
//   (3) `worktree`: made in the repository of the child's project; without a project of the parent too
//   (4) the project is deleted while the folder is made: no child, and no folder is left
//
// Counter-tests (sabotage ⇒ red): createFresh with `parent` for `base` => (1); projectNamed: the first of several taken => (2); the fork not refused => (2);
// focusedProject(parent) for the worktree => (3); `gone` without the question for the project => (4)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { T } from "../electron/server/i18n.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MODEL, PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";
import { standIn } from "./machine-child-bench.mjs";

const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" }).trim();
/** `project(name)`: a project of the workspace with a repository → its row. */
const projectsIn = ({ root, ws, call }) => async (name, { wsId = ws.id, dir = name } = {}) => {
  const at = path.join(root, "projects", dir);
  fs.mkdirSync(at, { recursive: true });
  git(at, "init", "-q");
  fs.writeFileSync(path.join(at, "a.txt"), `${dir}\n`);
  git(at, "add", "."); git(at, "commit", "-qm", "one");
  const r = await call("POST", `/api/workspaces/${wsId}/projects`, { path: at, name });
  assert.ok(r.status < 300, JSON.stringify(r));
  return store.getProject(r.body.id);
};

for (const [n, p] of PROVIDERS.entries()) test(`(1) ${p}: a child in another project, from a chat in a project and from one without`, () => withProviders(async (ctx) => {
  const { chatAt, write, reports, calls, turns, waitForQuiet } = ctx, project = projectsIn(ctx), other = PROVIDERS[(n + 1) % 3];
  const alpha = await project("Alpha"), beta = await project("Beta");
  const inAlpha = await chatAt(p, { projectId: alpha.id }), free = await chatAt(p, { title: "Free" });
  for (const lead of [inAlpha, free]) {
    await write(lead.id, [["tool", "cbase_child_chat", { action: "start", title: "Kid", project: "beta", model: MODEL[other], task: plan([["report", "done", "IN-BETA"], ["say", "x"]]) }], ["say", "x"]]);
    await waitForQuiet();
    const [kid] = store.childChatIds(lead.id).map((id) => store.getChat(id));
    assert.deepEqual([kid.projectId, kid.workspaceId, kid.folderId, kid.instance, kid.provider, kid.permissionMode], [beta.id, lead.workspaceId, null, null, other, "bypassPermissions"]);
    const said = calls().findLast((c) => c.a === "cbase_child_chat");
    assert.ok(!said.error && said.text.includes("Beta"), said.text);
    assert.equal(/Nothing of your folder/.test(said.text), lead === inAlpha, said.text);
    const turn = turns().findLast((t) => t.p === other && t.text.includes("PLAN="));
    const seen = `${turn.system || ""}${turn.text}`;
    assert.ok(seen.includes(beta.path) && !seen.includes(alpha.path), "its instructions are those of its own project");
    assert.deepEqual((await reports(lead.id)).map((r) => [r.address, r.state, r.text]), [[`chat:${kid.id}`, "done", `IN-BETA\n${T`Project: ${"Beta"} — its paths and branches are those of that project.`}`]]);
  }
}));

test("(2) unknown, ambiguous, of another workspace, a fork: an error, and no chat", () => withProviders(async (ctx) => {
  const { chatAt, call, ws, root, waitForQuiet } = ctx, project = projectsIn(ctx);
  const alpha = await project("Alpha"), one = await project("Twin", { dir: "t1" }), two = await project("Twin", { dir: "t2" });
  fs.mkdirSync(path.join(root, "ws2"), { recursive: true });
  const elsewhere = (await call("POST", "/api/workspaces", { name: "Second", path: path.join(root, "ws2") })).body;
  const foreign = await project("Foreign", { wsId: elsewhere.id });
  const lead = await chatAt("claude", { projectId: alpha.id });
  const start = (body, id = lead.id) => call("POST", `/api/chats/${id}/child-chats`, { task: plan([["say", "x"]]), title: "Kid", ...body });
  for (const [body, reason, names] of [
    [{ project: "Gamma" }, "project", ["Alpha", "Twin"]], [{ project: "Foreign" }, "project", ["Alpha"]], [{ project: foreign.id }, "project", ["Alpha"]],
    [{ project: "twin" }, "project", [one.id, two.id]], [{ project: 5 }, "project", []], [{ project: "Twin", fork: true }, "project", []], [{ project: one.id, fork: true }, "fork", ["task"]],
  ]) {
    const r = await start(body);
    assert.deepEqual([r.status, r.body.reason], [400, reason], JSON.stringify([body, r.body]));
    for (const x of names) assert.ok(r.body.error.includes(x), `${x}: ${r.body.error}`);
    assert.ok(!r.body.error.includes(foreign.path));
  }
  assert.deepEqual(store.childChatIds(lead.id), []);
  const chosen = await start({ project: two.id });
  assert.deepEqual([chosen.status, chosen.body.project, store.getChat(chosen.body.chat.id).projectId], [201, { id: two.id, name: "Twin" }, two.id]);
  const own = await start({ project: "Alpha", fork: true });
  assert.deepEqual([own.status, store.getChat(own.body.chat.id).projectId], [201, alpha.id], JSON.stringify(own.body));
  const listed = (await call("GET", `/api/chats/${lead.id}/child-chats`)).body.children;
  assert.deepEqual(listed.map((c) => c.project ?? null), ["Twin", null]);
  await waitForQuiet();
  assert.equal(ws.id, lead.workspaceId);
}));

test("(3) (4) a worktree is made in the project of the child, and a project that goes meanwhile leaves nothing", () => withProviders(async (ctx) => {
  const { chatAt, call, waitForQuiet } = ctx, project = projectsIn(ctx);
  const alpha = await project("Alpha"), beta = await project("Beta");
  for (const lead of [await chatAt("claude", { projectId: alpha.id }), await chatAt("claude")]) {
    const start = () => call("POST", `/api/chats/${lead.id}/child-chats`, { task: plan([["say", "x"]]), title: "Kid", project: "Beta", worktree: true });
    const r = await start();
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.ok(git(beta.path, "branch", "--list", "cbase/*").includes(r.body.branch));
    assert.equal(git(alpha.path, "branch", "--list", "cbase/*"), "");
    assert.equal(store.chatWorktree(r.body.chat.id).projectId, beta.id);
    await waitForQuiet();
  }
  const lead = await chatAt("claude", { projectId: alpha.id });
  const before = git(beta.path, "worktree", "list");
  const stands = standIn(beta.path);
  const asked = call("POST", `/api/chats/${lead.id}/child-chats`, { task: "x", project: "Beta", worktree: true });
  await stands.reached();
  assert.ok((await call("DELETE", `/api/projects/${beta.id}`)).status < 300);
  stands.open();
  const r = await asked;
  assert.deepEqual([r.status, r.body.reason], [409, "project"], JSON.stringify(r.body));
  assert.deepEqual(store.childChatIds(lead.id), []);
  await waitForTruthy(() => git(beta.path, "worktree", "list") === before, "its folder is gone");
}));
