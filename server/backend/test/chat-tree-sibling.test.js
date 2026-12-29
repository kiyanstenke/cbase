// A chat started beside the one that starts it (cbase_child_chat, `sibling`; chats/child-chats.js, child-reports.js siblingStarted): it belongs to the parent of the starter.
//
//   (1) at every provider, mixed: the parent is told at once, in one message, who started whom with which role and task, and its digest says it no second time; the new chat
//       reports there and not to the starter; it has the run values and the rights of the STARTER, not of the parent; the starter can write to it, neither list nor stop it
//   (2) shapes: three levels of a company, a lead with a reviewer and a developer, a research whose readers report together, chats without a project — each
//       belongs to the parent one step up, and nobody else is woken for it
//   (3) a parent in the middle of a turn: the word and the report of the new chat stand in one message
//   (4) refused: a chat without a parent; a subagent. No chat is made
//   (5) while the start waits the parent is moved to another project, or the starter leaves it, or its turn is stopped: nothing is made
//   (6) put on a task of the board: its report moves the task, though it does not name it; a fork has the history of the starter; another project
//
// Counter-tests (sabotage ⇒ red): parentChatId: parent.id => (1); siblingStarted not called => (1); memberStarted for the parent left out => (1); permissionMode of the owner => (1);
// `gone` without the question for the owner => (5); putOn without `by` => (6)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { running } from "../electron/server/runs/state.js";
import { MODEL, PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";
import { standIn } from "./machine-child-bench.mjs";

const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" }).trim();
const repo = async ({ root, ws, call }, name) => {
  const at = path.join(root, "projects", name);
  fs.mkdirSync(at, { recursive: true });
  fs.writeFileSync(path.join(at, "a.txt"), "1\n");
  git(at, "init", "-q"); git(at, "add", "."); git(at, "commit", "-qm", "one");
  return store.getProject((await call("POST", `/api/workspaces/${ws.id}/projects`, { path: at, name })).body.id);
};
const beside = (ctx, starter, title, steps, body = {}) => ctx.call("POST", `/api/chats/${starter.id}/child-chats`, { task: plan(steps), title, sibling: true, ...body });

for (const [n, p] of PROVIDERS.entries()) test(`(1) ${p} starts one beside itself`, () => withProviders(async (ctx) => {
  const { chatAt, kid, write, reports, messages, calls, turns, call, waitForQuiet } = ctx, top = PROVIDERS[(n + 1) % 3], low = PROVIDERS[(n + 2) % 3];
  const lead = await chatAt(top), starter = await kid(lead.id, "Starter", [["say", "x"]], { model: MODEL[p], wake: "never" });
  await waitForQuiet();
  await call("PATCH", `/api/chats/${starter.id}`, { permissionMode: "acceptEdits" });
  await write(starter.id, [["tool", "cbase_child_chat", { action: "start", sibling: true, title: "Beside", role: "ROLE-B", model: MODEL[low], task: `TASK-B ${plan([["report", "done", "RESULT-B"], ["say", "x"]])}` }], ["tool", "cbase_child_chat", { action: "list" }], ["say", "x"]]);
  await waitForQuiet();
  const [, id] = store.childChatIds(lead.id), chat = store.getChat(id);
  assert.deepEqual([chat.title, chat.parentChatId, chat.provider, chat.permissionMode, store.familyOf(id).role], ["Beside", lead.id, low, "acceptEdits", "ROLE-B"]);
  assert.deepEqual(store.childChatIds(starter.id), []);
  const [said, list] = calls().filter((c) => c.a === "cbase_child_chat").slice(-2);
  assert.ok(said.text.includes(`chat:${lead.id}`) && said.text.includes(id) && /no child chat of yours/.test(said.text), said.text);
  assert.ok(!list.text.includes(id), list.text);

  const told = (await reports(lead.id)).filter((r) => r.text.includes("ROLE-B"));
  assert.equal(told.length, 1, "one notice");
  assert.ok(told[0].text.includes(`chat:${starter.id}`) && told[0].text.includes("TASK-B") && told[0].address === `chat:${id}`, JSON.stringify(told));
  assert.ok((await reports(lead.id)).some((r) => r.text.includes("RESULT-B")));
  assert.equal(turns().filter((t) => t.p === top && /- new: "Beside"/.test(t.text)).length, 0, "and no second one in the digest");
  assert.ok(!(await messages(starter.id)).some((m) => m.text.includes("RESULT-B")), "the starter gets no report");
  assert.ok(turns().some((t) => t.p === low && t.text.includes("TASK-B") && t.text.includes(`belongs to chat:${lead.id}`)), "the new chat knows where it reports");
  assert.equal((await call("POST", `/api/chats/${starter.id}/child-chats/${id}/stop`, {})).status, 404);
  assert.equal((await call("POST", `/api/chats/${starter.id}/agent/send`, { from: "agent", to: `chat:${id}`, message: "HELLO-B" })).status, 200);
  await waitForQuiet();
  assert.ok((await messages(id)).some((m) => m.text.includes("HELLO-B")));
  assert.equal(store.familyOf(id).owes, false, "the starter is owed nothing");
}));

test("(2) whatever the shape of the tree, it belongs one step up, and only that chat hears of it", () => withProviders(async (ctx) => {
  const { chatAt, kid, reports, waitForQuiet } = ctx;
  const project = await repo(ctx, "Alpha");
  const calm = [["say", "x"]], quiet = { wake: "never" };
  // Areas of a company, three levels deep.
  const top = await chatAt("claude", { projectId: project.id }), area = await kid(top.id, "Area", calm, { ...quiet, model: MODEL.codex }), team = await kid(area.id, "Team", calm, { ...quiet, model: MODEL.openrouter });
  // A lead with a reviewer and a developer; a research; both without a project.
  const lead = await chatAt("codex"), reviewer = await kid(lead.id, "Reviewer", calm, { ...quiet, role: "You only review." });
  const research = await chatAt("openrouter"), reader = await kid(research.id, "Reader 1", [["report", "done", "READ-1"], ["say", "x"]], { wake: "all" });
  await waitForQuiet();
  const before = new Map(await Promise.all([top, area, team, lead, reviewer, research, reader].map(async (c) => [c.id, (await reports(c.id)).length])));
  for (const [starter, owner, title, body] of [[team, area, "Second team", quiet], [area, top, "Second area", quiet], [reviewer, lead, "Developer", quiet], [reader, research, "Reader 2", { wake: "all" }]]) {
    const r = await beside(ctx, starter, title, title.startsWith("Reader") ? [["report", "done", "READ-2"], ["say", "x"]] : calm, body);
    assert.equal(r.status, 201, JSON.stringify(r.body));
    const now = store.getChat(r.body.chat.id);
    assert.deepEqual([now.parentChatId, now.projectId, now.provider, r.body.parent], [owner.id, starter.projectId, starter.provider, `chat:${owner.id}`], title);
    await waitForQuiet();
  }
  const more = async (c) => (await reports(c.id)).slice(before.get(c.id)).map((r) => r.text);
  for (const [c, name] of [[area, "Team"], [top, "Area"], [lead, "Reviewer"]]) {
    const texts = await more(c);
    assert.ok(texts.length === 1 && texts[0].includes(`„${name}“`) || texts[0].includes(`"${name}"`), JSON.stringify(texts));
  }
  assert.ok((await more(research)).join("\n").includes("READ-2"));
  for (const c of [team, reviewer, reader]) assert.deepEqual(await more(c), [], c.title);
}));

test("(3) a parent in the middle of a turn reads the word and the report in one message", () => withProviders(async (ctx) => {
  const { chatAt, kid, write, reports, gate, waitForTruthy, waitForQuiet } = ctx;
  const lead = await chatAt("claude"), starter = await kid(lead.id, "Starter", [["say", "x"]], { wake: "never" });
  await waitForQuiet();
  await write(lead.id, [["gate", "lead"], ["say", "x"]]);
  await gate.reached("lead");
  const { body } = await beside(ctx, starter, "Beside", [["report", "done", "RESULT-B"], ["say", "x"]], { role: "ROLE-B" });
  await waitForTruthy(() => store.lastReport(body.chat.id)?.deliveredAt, "its report is on its way");
  gate.open("lead");
  await waitForQuiet();
  const got = await reports(lead.id);
  assert.equal(got.length, 1, JSON.stringify(got));
  assert.ok(got[0].text.startsWith("RESULT-B") && got[0].text.includes("ROLE-B") && got[0].state === "done", got[0].text);
}));

test("(4) (5) without a parent, or when it is gone while the start waits, nothing is made", () => withProviders(async (ctx) => {
  const { chatAt, kid, call, gate, write, waitForTruthy, waitForQuiet } = ctx;
  const alpha = await repo(ctx, "Alpha"), beta = await repo(ctx, "Beta");
  const alone = await chatAt("claude", { projectId: alpha.id });
  const no = await beside(ctx, alone, "Beside", [["say", "x"]]);
  assert.ok(no.status === 400 && no.body.reason === "sibling" && /without `sibling`/.test(no.body.error), JSON.stringify(no.body));
  assert.equal((await beside(ctx, alone, "Beside", [], { sibling: "yes" })).status, 400);
  assert.deepEqual(store.childChatIds(alone.id), []);

  for (const [name, happens] of [
    ["the parent moves to another project", (lead) => call("PATCH", `/api/chats/${lead.id}`, { projectId: beta.id })],
    ["the starter leaves its parent", (_, starter) => call("PATCH", `/api/chats/${starter.id}`, { projectId: null })],
    ["the parent is deleted, its children stay", (lead) => call("DELETE", `/api/chats/${lead.id}?children=detach`)],
    ["the turn of the starter is stopped", async (_, starter) => { await call("POST", `/api/chats/${starter.id}/stop`, {}); await waitForTruthy(() => !running.has(starter.id), "stopped"); }],
  ]) {
    const lead = await chatAt("claude", { projectId: alpha.id }), starter = await kid(lead.id, "Starter", [["say", "x"]], { wake: "never" });
    await waitForQuiet();
    assert.equal((await beside(ctx, starter, "Beside", [], { ofProfile: "p" })).status, 403);
    await write(starter.id, [["gate", name.replace(/\W/g, "")], ["say", "x"]]);
    await gate.reached(name.replace(/\W/g, ""));
    fs.rmSync(path.join(alpha.path, ".git", "stands"), { force: true });
    const chats = store.listChats().length, stands = standIn(alpha.path);
    const asked = beside(ctx, starter, "Beside", [["say", "x"]], { worktree: true });
    const early = await Promise.race([asked, stands.reached()]);
    assert.equal(early?.status, undefined, `${name}: the start waits — ${JSON.stringify(early?.body)}`);
    await happens(lead, starter);
    stands.open();
    const r = await asked;
    assert.equal(r.status, 409, `${name}: ${JSON.stringify(r.body)}`);
    assert.ok(store.listChats().length <= chats, name);
    assert.equal(git(alpha.path, "branch", "--list", "cbase/*"), "", name);
    gate.open(name.replace(/\W/g, ""));
    await waitForQuiet();
  }
}));

test("(6) on a task of the board, as a fork, in another project", () => withProviders(async (ctx) => {
  const { chatAt, kid, call, reports, waitForQuiet, messages } = ctx;
  const beta = await repo(ctx, "Beta");
  const lead = await chatAt("claude"), starter = await kid(lead.id, "Starter", [["say", "SAID-BY-STARTER"]], { wake: "never" });
  await waitForQuiet();
  const { entry } = await call("POST", `/api/chats/${lead.id}/board`, { title: "Sort", text: "", status: "open" }).then((r) => r.body);
  const put = await beside(ctx, starter, "Sorter", [["report", "done", "SORTED"], ["say", "x"]], { entry: entry.id });
  assert.equal(put.status, 201, JSON.stringify(put.body));
  await waitForQuiet();
  const now = store.boardEntry(Number(String(entry.id).replace(/\D/g, "")));
  assert.deepEqual([now.status, now.assignee], ["done", put.body.chat.id]);
  assert.ok((await reports(lead.id)).some((r) => r.text.includes("SORTED")) || (await messages(lead.id)).some((m) => m.text.includes("SORTED")));

  const fork = await beside(ctx, starter, "Fork", [["say", "x"]], { fork: true });
  assert.equal(store.getChat(fork.body.chat.id).parentChatId, lead.id);
  assert.ok(store.messagesOf(fork.body.chat.id, ["assistant"]).some((m) => m.text.includes("SAID-BY-STARTER")), "the history of the starter");
  const there = await beside(ctx, starter, "There", [["say", "x"]], { project: "Beta" });
  assert.deepEqual([store.getChat(there.body.chat.id).projectId, store.getChat(there.body.chat.id).parentChatId], [beta.id, lead.id]);
  await waitForQuiet();
}));
