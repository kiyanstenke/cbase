// What a chat keeps, and what is not lost, when a person puts it into a team, moves it or takes it out (chats/team.js). Beside chat-team.test.js.
//
//   (1) its folder with the context files; nor do its child chats change theirs, also when its parent is moved to a folder later
//   (2) what its old parent has not read yet: of a child that wakes nobody, one held back for its siblings, and behind a turn a server end cut off
//   (3) moves at the same time make no circle
//   (4) the work on the board of its own: a report arrives and the task follows it, there and back; a task of the others stays and is free, and a report on it arrives all the same
//   (5) a question to the person: the chat cannot go before it is answered
//   (6) what the agent is told of its place, through a compaction and a change of the provider
//   (7) a report out of another project names it
//   (8) a worktree with open changes and a running turn, a usage limit, siblings that wait, a starter that leaves
//
// Counter-tests (sabotage ⇒ red): the folder of the parent taken on => (1); routes.js without the folder of the family => (1); no hint for `never` => (2); `interrupted` asked in
// leavesFamily => (2); tasksGoAlong left out => (4); no fallback in reportOnBoard => (4); boardAsks not asked for a chat in a team => (5); `project` left out of place() => (7),
// of the digest => (7)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { pendingRunInputs } from "../electron/server/runs/state.js";
import * as store from "../electron/server/store.js";
import { MODEL, PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

const LIMIT = "You've hit your session limit · resets 11pm (Europe/Berlin)";
const put = (ctx, chat, parentId, body = {}) => ctx.call("PUT", `/api/chats/${chat.id}/parent`, { parentId, ...body });
const all = (t) => `${t.system || ""}\n${t.text}`;
const git = (dir, ...args) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { encoding: "utf8" }).trim();
const repo = async ({ root, ws, call }, name) => {
  const at = path.join(root, "projects", name);
  fs.mkdirSync(at, { recursive: true }); fs.writeFileSync(path.join(at, "a.txt"), "1\n");
  git(at, "init", "-q"); git(at, "add", "."); git(at, "commit", "-qm", "one");
  return store.getProject((await call("POST", `/api/workspaces/${ws.id}/projects`, { path: at, name })).body.id);
};

test("(1) the chat keeps its folder and the files of it, in the team and out of it again", () => withProviders(async (ctx) => {
  const { chatAt, call, base, ws, write, turns, waitForQuiet } = ctx;
  const f = (await call("POST", "/api/chat-folders", { workspaceId: ws.id, name: "Mine" })).body;
  assert.equal((await fetch(`${base}/api/chat-folders/${f.id}/context/upload?name=brief-mine.md`, { method: "POST", body: "# Brief\n" })).status, 201);
  const lead = await chatAt("claude"), chat = await chatAt("claude", { title: "Mover" });
  assert.equal((await call("PATCH", `/api/chats/${chat.id}`, { folderId: f.id })).status, 200);
  await write(lead.id, [["say", "x"]]); await write(chat.id, [["say", "x"]]); await waitForQuiet();
  const last = () => all(turns().at(-1));
  await write(chat.id, [["say", "x"]]); await waitForQuiet();
  assert.ok(last().includes("brief-mine.md"), "before: it knows the files of its folder");
  assert.equal((await put(ctx, chat, lead.id)).status, 200);
  await write(chat.id, [["say", "x"]]); await waitForQuiet();
  const inTeam = last().includes("brief-mine.md"), folderInTeam = store.getChat(chat.id).folderId;
  assert.equal((await put(ctx, chat, null)).status, 200);
  await write(chat.id, [["say", "x"]]); await waitForQuiet();
  assert.deepEqual({ inTeam, folderInTeam, after: last().includes("brief-mine.md"), folderAfter: store.getChat(chat.id).folderId }, { inTeam: true, folderInTeam: f.id, after: true, folderAfter: f.id });
}));

test("(1) a parent that is moved to a folder takes along who stood beside it, not who has a folder of its own", () => withProviders(async (ctx) => {
  const { chatAt, call, ws } = ctx;
  const [mine, target] = await Promise.all(["Mine", "Target"].map(async (name) => (await call("POST", "/api/chat-folders", { workspaceId: ws.id, name })).body));
  const lead = await chatAt("claude"), far = await chatAt("claude"), near = await chatAt("claude");
  assert.equal((await call("PATCH", `/api/chats/${far.id}`, { folderId: mine.id })).status, 200);
  for (const c of [far, near]) assert.equal((await put(ctx, c, lead.id)).status, 200);
  assert.equal((await call("PATCH", `/api/chats/${lead.id}`, { folderId: target.id })).status, 200);
  assert.deepEqual([lead, far, near].map((c) => store.getChat(c.id).folderId), [target.id, mine.id, target.id]);
  assert.deepEqual([far, near].map((c) => store.getChat(c.id).parentChatId), [lead.id, lead.id]);
}));

for (const how of ["never", "waits", "interrupted"]) test(`(2) ${how}: a result the old parent has not read yet is not lost by the move`, () => withProviders(async (ctx) => {
  const { chatAt, kid, call, write, turns, gate, waitForQuiet, waitForTruthy, reports } = ctx;
  const old = await chatAt("claude", { title: "Old" }), next = await chatAt("claude", { title: "Next" });
  await write(next.id, [["say", "x"]]); await write(old.id, [["say", "x"]]); await waitForQuiet();
  let chat;
  if (how !== "waits") { chat = await kid(old.id, "Mover", [["report", "done", "RESULT-UNREAD"], ["say", "x"]], { wake: "never" }); await waitForQuiet(); }
  else {
    chat = await kid(old.id, "Mover", [["gate", "k"], ["report", "done", "RESULT-UNREAD"], ["say", "x"]], { wake: "all" });
    await kid(old.id, "Side", [["gate", "side"], ["say", "x"]], { wake: "all" });
    await gate.reached("k"); await gate.reached("side"); gate.open("k");
    await waitForTruthy(() => store.lastReport(chat.id) && !store.openTurnReports(chat.id).length, "reported, waits for the sibling");
  }
  if (how === "interrupted") { // a parent that wakes at once, whose turn the last server end cut off: it cannot be woken now
    store.setWakeMode(chat.id, "each");
    store.setActiveRun(old.id, { prompt: plan([["say", "AGAIN"]]), kind: "chat" });
    await write(chat.id, [["report", "done", "RESULT-UNREAD"], ["say", "x"]]);
    await waitForTruthy(() => store.dueReports(chat.id).length, "reported, waits for the turn that is owed");
  }
  assert.equal((await put(ctx, chat, next.id)).status, 200);
  if (how === "interrupted") {
    assert.ok((pendingRunInputs.get(old.id) || []).some((e) => e.display.includes("RESULT-UNREAD")), "it stands in the queue behind that turn");
    store.clearActiveRun(old.id);
    await write(old.id, [["say", "x"]]); await waitForQuiet();
    assert.equal((await reports(old.id)).filter((x) => x.text.includes("RESULT-UNREAD")).length, 1);
    return;
  }
  if (how === "waits") gate.open("side");
  await waitForQuiet();
  const from = turns().length;
  await write(old.id, [["say", "x"]]); await waitForQuiet();
  const told = turns().map(all).filter((t) => t.includes("RESULT-UNREAD") && !t.includes("PLAN=W1sicmVwb3J0"));
  const got = (await reports(old.id)).map((r) => r.text);
  assert.ok(got.some((t) => t.includes("RESULT-UNREAD")) || all(turns()[from]).includes("RESULT-UNREAD"), JSON.stringify({ got, turn: turns()[from].text.slice(0, 1500), told: told.length }));
}));

test("(2) out of the team by mistake and in again: role, folder and its unread report", () => withProviders(async (ctx) => {
  const { chatAt, kid, call, waitForQuiet, gate, reports, turns } = ctx;
  const lead = await chatAt("claude"), a = await kid(lead.id, "Anna", [["report", "blocked", "STUCK"], ["say", "x"]], { wake: "never", role: "R" });
  await waitForQuiet();
  await put(ctx, a, null); await put(ctx, a, lead.id); await waitForQuiet();
  await ctx.write(lead.id, [["say", "x"]]); await waitForQuiet();
  assert.ok(turns().at(-1).text.includes("STUCK"), turns().at(-1).text.slice(0, 1500));
}));

test("(3) two moves at once make no circle; three neither", () => withProviders(async (ctx) => {
  const { chatAt, write, waitForQuiet } = ctx;
  const cs = await Promise.all(["A", "B", "C"].map((title) => chatAt("claude", { title })));
  for (const c of cs) await write(c.id, [["say", "x"]]);
  await waitForQuiet();
  for (let i = 0; i < 6; i++) {
    const r = await Promise.all([put(ctx, cs[0], cs[1].id), put(ctx, cs[1], cs[2].id), put(ctx, cs[2], cs[0].id)]);
    assert.ok(r.filter((x) => x.status === 200).length <= 2, JSON.stringify(r.map((x) => x.status)));
    for (const c of cs) assert.equal((await put(ctx, c, null)).status, 200);
  }
}));

test("(4) a task of the chat's own board somebody works on: named in the report", () => withProviders(async (ctx) => {
  const { chatAt, kid, call, write, calls, turns, gate, waitForQuiet } = ctx;
  const lead = await chatAt("claude"), chat = await chatAt("claude", { title: "Area" });
  await write(lead.id, [["say", "x"]]); await write(chat.id, [["say", "x"]]); await waitForQuiet();
  const { entry } = (await call("POST", `/api/chats/${chat.id}/board`, { title: "Sort", text: "", status: "open" })).body;
  const child = await kid(chat.id, "Worker", [["gate", "w"], ["tool", "cbase_child_chat", { action: "report", state: "done", text: "SORTED", entry: entry.id }], ["say", "x"]], { entry: entry.id });
  await gate.reached("w");
  assert.equal((await put(ctx, chat, lead.id)).status, 200);
  gate.open("w"); await waitForQuiet();
  const said = calls().at(-1), row = () => store.boardEntry(Number(String(entry.id).replace(/\D/g, "")));
  const heard = turns().some((t) => t.text.includes("SORTED") && !t.text.includes("PLAN="));
  assert.equal((await put(ctx, chat, null)).status, 200);
  await waitForQuiet();
  assert.deepEqual({ error: said.error, heard, status: row().status, owes: store.familyOf(child.id).owes }, { error: false, heard: true, status: "done", owes: false }, said.text);
}));

test("(4) and not named", () => withProviders(async (ctx) => {
  const { chatAt, kid, call, write, gate, reports, waitForQuiet } = ctx;
  const lead = await chatAt("claude"), chat = await chatAt("claude", { title: "Area" });
  await write(lead.id, [["say", "x"]]); await write(chat.id, [["say", "x"]]); await waitForQuiet();
  const { entry } = (await call("POST", `/api/chats/${chat.id}/board`, { title: "Sort", text: "", status: "open" })).body;
  const child = await kid(chat.id, "Worker", [["gate", "w"], ["report", "done", "SORTED"], ["say", "x"]], { entry: entry.id });
  await gate.reached("w");
  assert.equal((await put(ctx, chat, lead.id)).status, 200);
  gate.open("w"); await waitForQuiet();
  assert.ok((await reports(chat.id)).some((r) => r.text.includes("SORTED")));
  assert.equal((await put(ctx, chat, null)).status, 200); await waitForQuiet();
  const e = store.boardEntry(Number(String(entry.id).replace(/\D/g, "")));
  assert.deepEqual([e.status, e.assignee], ["done", child.id]);
}));

test("(4) what came along goes back to the board of its own, finished or not; what the others gave stays and is free, and a report on it arrives", () => withProviders(async (ctx) => {
  const { chatAt, kid, call, write, gate, reports, calls, waitForQuiet } = ctx;
  const lead = await chatAt("claude"), chat = await chatAt("claude", { title: "Area" });
  await write(lead.id, [["say", "x"]]); await write(chat.id, [["say", "x"]]); await waitForQuiet();
  const task = async (at, title, more = {}) => (await call("POST", `/api/chats/${at.id}/board`, { title, text: "", status: "open", ...more })).body.entry;
  const first = await task(chat, "First"), before = await task(chat, "Before"), second = await task(chat, "Second", { after: [before.id] }), rule = await task(chat, "Untouched");
  const a = await kid(chat.id, "A", [["gate", "a"], ["say", "x"]], { entry: first.id, wake: "never" }), b = await kid(chat.id, "B", [["say", "x"]], { entry: second.id, wake: "never" });
  await gate.reached("a");
  assert.equal((await put(ctx, chat, lead.id)).status, 200);
  const board = async (c) => (await call("GET", `/api/chats/${c.id}/board`)).body.entries.map((e) => [e.id, e.status, e.assignee?.chatId ?? null]).sort();
  assert.deepEqual(await board(lead), [[first.id, "in_progress", a.id], [before.id, "open", null], [second.id, "open", b.id]].sort(), "with what stands before it, and nothing else");
  const theirs = await task(lead, "Theirs", { assignee: `chat:${a.id}` });
  gate.open("a"); await waitForQuiet();
  await write(a.id, [["tool", "cbase_child_chat", { action: "report", state: "done", text: "FIRST-DONE", entry: first.id }], ["gate", "a2"], ["tool", "cbase_child_chat", { action: "report", state: "done", text: "THEIRS-DONE", entry: theirs.id }], ["say", "x"]]);
  await gate.reached("a2");
  assert.equal((await put(ctx, chat, null)).status, 200);
  gate.open("a2"); await waitForQuiet();
  assert.deepEqual(await board(chat), [[first.id, "done", a.id], [before.id, "open", null], [second.id, "open", b.id], [rule.id, "open", null]].sort());
  assert.deepEqual(await board(lead), [[theirs.id, "open", null]], "free");
  assert.equal(calls().at(-1).error, false, calls().at(-1).text);
  assert.ok(store.lastReport(a.id).text.includes("THEIRS-DONE"), "the report counts although the task is not here any more");
  assert.deepEqual(await reports(lead.id), []);
}));

test("(5) with a question to the person on the board of the team the chat cannot go", () => withProviders(async (ctx) => {
  const { chatAt, kid, call, write, turns, waitForQuiet } = ctx;
  const lead = await chatAt("claude"), other = await chatAt("claude"), chat = await kid(lead.id, "Asker", [["tool", "cbase_board", { action: "create", title: "Which colour?", text: "ASKED-COLOUR", mention: ["human"] }], ["say", "x"]], { wake: "never" });
  await waitForQuiet();
  assert.equal(store.boardAsks(lead.id).length, 1, "it waits for the person");
  const v = (await call("GET", `/api/chats/${chat.id}/parent`)).body;
  const r = await put(ctx, chat, null);
  await waitForQuiet();
  assert.deepEqual([r.status, r.body.code, v.refusal], [409, "BOARD_WAITS", r.body.error]);
  assert.deepEqual([(await put(ctx, chat, other.id)).status, store.boardAsks(lead.id).length, store.getChat(chat.id).parentChatId], [409, 1, lead.id]);
  assert.equal((await put(ctx, chat, lead.id, { wake: "all" })).status, 200, "its settings can be changed all the same");
  const [entry] = store.boardEntries(lead.id);
  assert.ok((await call("POST", `/api/chats/${lead.id}/board/b${entry.id}/replies`, { text: "Blue" })).status < 300);
  await waitForQuiet();
  assert.equal((await put(ctx, chat, null)).status, 200);
}));

for (const p of PROVIDERS) test(`(6) ${p}: what it is told of its place stands through a compaction and a change of the provider, each hint once`, () => withProviders(async (ctx) => {
  const { chatAt, write, turns, waitForQuiet, call } = ctx;
  const lead = await chatAt("claude", { title: "Lead" }), chat = await chatAt(p, { title: "Reader" });
  await write(lead.id, [["say", "x"]]); await write(chat.id, [["say", "x"]]); await waitForQuiet();
  const PUT = "The person put this chat under", OUT = "took this chat out of its team";
  const mine = () => turns().filter((t) => t.p === p && t.text.includes("PLAN=")).at(-1);
  const go = async (steps = [["say", "x"]]) => { const n = turns().length; await write(chat.id, steps); await waitForQuiet(); return turns()[n]; };
  assert.equal((await put(ctx, chat, lead.id, { role: "ROLE-R" })).status, 200);
  const first = await go([["compact"], ["say", "x"]]);
  assert.ok(first.text.includes(PUT));
  const second = await go();
  const sees = (t) => `${t.system || ""}\n${t.sees || ""}\n${t.text}`;
  assert.ok(!second.text.includes(PUT), "not twice");
  assert.ok(sees(second).includes("## Child chat") && sees(second).includes("ROLE-R") && sees(second).includes(lead.id), `after a compaction: ${sees(second).slice(0, 3000)}`);
  // another provider
  const q = PROVIDERS[(PROVIDERS.indexOf(p) + 1) % 3];
  { const r = await call("POST", `/api/chats/${chat.id}/provider-switch`, { provider: q, model: MODEL[q].split("::")[1] }); assert.equal(r.status, 200, JSON.stringify(r.body)); await waitForQuiet(); }
  const third = await go();
  assert.equal(third.p, q);
  assert.ok(sees(third).includes("## Child chat") && sees(third).includes("ROLE-R"), "after a switch of provider");
  assert.equal((await put(ctx, chat, null)).status, 200);
  const fourth = await go(), fifth = await go();
  assert.ok(fourth.text.includes(OUT) && !fifth.text.includes(OUT), "out: once");
  if (q !== "codex") assert.ok(!fifth.system.includes("## Child chat"));
  else assert.ok(fifth.sees.lastIndexOf("## Child chat") < fifth.sees.lastIndexOf(OUT), "the word that it stands alone is the newer one");
}));

test("(7) the parent reads in which project a chat of another project reports from", () => withProviders(async (ctx) => {
  const { chatAt, kid, write, reports, turns, waitForQuiet } = ctx, a = await repo(ctx, "Alpha"), b = await repo(ctx, "Beta");
  const lead = await chatAt("claude", { projectId: a.id }), far = await chatAt("claude", { title: "Far", projectId: b.id });
  await write(lead.id, [["say", "x"]]); await write(far.id, [["say", "x"]]); await waitForQuiet();
  assert.equal((await put(ctx, far, lead.id)).status, 200);
  await write(far.id, [["report", "done", "FAR-DONE", ["docs/plan.md"]], ["say", "x"]]); await waitForQuiet();
  assert.match((await reports(lead.id))[0].text, /FAR-DONE.*Beta/s);
  await write(far.id, [["report", "working", "FAR-ON"], ["say", "x"]]); await waitForQuiet(); await write(lead.id, [["say", "x"]]); await waitForQuiet();
  assert.match(turns().at(-1).text, /FAR-ON \(project "Beta"\)/, "in the digest too");
  assert.ok(turns().some((x) => x.text.includes("FAR-DONE") && x.text.includes("Beta")), "nothing says that docs/plan.md lies in Beta");
}));

test("(8) an own worktree with open changes and a running turn: in, moved, out, the old parent deleted", () => withProviders(async (ctx) => {
  const { chatAt, kid, call, write, gate, waitForQuiet } = ctx, project = await repo(ctx, "Alpha");
  const top = await chatAt("claude", { projectId: project.id }), other = await chatAt("claude", { title: "Other", projectId: project.id });
  await write(other.id, [["say", "x"]]); await write(top.id, [["say", "x"]]); await waitForQuiet();
  const c = await kid(top.id, "C", [["gate", "c"], ["say", "x"]], { worktree: true, wake: "never" }); await gate.reached("c");
  const at = store.chatWorktree(c.id).dir;
  fs.writeFileSync(path.join(at, "open.txt"), "open\n");
  assert.equal((await put(ctx, c, other.id)).status, 200);
  assert.equal((await call("POST", `/api/chats/${top.id}/child-chats/${c.id}/stop`, {})).status, 404, "the old parent does not reach it any more");
  gate.open("c"); await waitForQuiet();
  assert.equal((await call("DELETE", `/api/chats/${top.id}`)).status, 200);
  assert.equal((await put(ctx, c, null)).status, 200);
  assert.equal((await call("DELETE", `/api/chats/${other.id}`)).status, 200);
  await waitForQuiet();
  assert.deepEqual([store.chatWorktree(c.id).dir, fs.existsSync(path.join(at, "open.txt"))], [at, true]);
}));

test("(8) moved while parked at a limit: it goes on and reports to the new parent", () => withProviders(async (ctx) => {
  const { chatAt, kid, call, write, reports, turns, waitForTruthy, waitForQuiet } = ctx;
  const old = await chatAt("claude", { title: "Old" }), next = await chatAt("codex", { title: "Next" });
  await write(next.id, [["say", "x"]]); await write(old.id, [["say", "x"]]); await waitForQuiet();
  const c = await kid(old.id, "C", [["fail", LIMIT, "once"], ["report", "done", "AFTER-LIMIT"], ["say", "x"]], { wake: "each" });
  await waitForTruthy(() => store.getPendingResume(c.id), "parked");
  assert.equal((await put(ctx, c, next.id, { role: "ROLE-R" })).status, 200);
  assert.ok(store.getPendingResume(c.id), "still parked");
  assert.ok((await call("POST", `/api/chats/${c.id}/auto-continue/now`, { anyway: true })).status < 300);
  await waitForTruthy(async () => (await reports(next.id)).some((r) => r.text.includes("AFTER-LIMIT")), "the report at the new parent");
  await waitForQuiet();
  assert.equal((await reports(old.id)).filter((r) => r.text.includes("AFTER-LIMIT")).length, 0);
  const mine = turns().filter((t) => t.text.includes("The person put this chat under"));
  assert.equal(mine.length, 1);
  assert.ok(mine[0].system.includes("ROLE-R"));
}));

test("(8) the results of siblings held for 'all' do not wait for a chat the person put there and that works for the person", () => withProviders(async (ctx) => {
  const { chatAt, kid, write, reports, gate, waitForQuiet, waitForTruthy } = ctx;
  const lead = await chatAt("claude"), own = await chatAt("claude", { title: "Own" });
  await write(lead.id, [["say", "x"]]); await waitForQuiet();
  await write(own.id, [["gate", "own"], ["say", "x"]]); await gate.reached("own");
  assert.equal((await put(ctx, own, lead.id, { wake: "all" })).status, 200);
  const b = await kid(lead.id, "Bert", [["report", "done", "FROM-BERT"], ["say", "x"]], { wake: "all" });
  await waitForTruthy(() => store.lastReport(b.id) && !store.openTurnReports(b.id).length, "Bert is done");
  await ctx.call("GET", `/api/chats/${lead.id}/tree`); await ctx.call("GET", `/api/chats/${lead.id}/tree`);
  gate.open("own"); await waitForQuiet();
  const later = (await reports(lead.id)).some((r) => r.text.includes("FROM-BERT"));
  assert.ok(later);
}));

test("(8) a sibling whose parent is deleted or moved before its report; the starter leaves in between", () => withProviders(async (ctx) => {
  const { chatAt, kid, call, reports, gate, messages, waitForQuiet } = ctx;
  const top = await chatAt("claude", { title: "Top" }), lead = await kid(top.id, "Lead", [["say", "x"]], { wake: "never" }), starter = await kid(lead.id, "Starter", [["say", "x"]], { wake: "never" });
  await waitForQuiet();
  const r = await call("POST", `/api/chats/${starter.id}/child-chats`, { sibling: true, title: "Beside", task: "y".repeat(1100) + plan([["gate", "b"], ["report", "done", "RES-B"], ["say", "x"]]) });
  assert.equal(r.status, 201); await gate.reached("b");
  assert.equal((await put(ctx, starter, null)).status, 200);
  const d = await call("DELETE", `/api/chats/${lead.id}?children=detach`);
  if (d.status !== 200) { await waitForQuiet({}).catch(() => {}); }
  gate.open("b"); await waitForQuiet();
  assert.ok((await reports((d.status === 200 ? top : lead).id)).some((x) => x.text.includes("RES-B")), JSON.stringify(d));
}));
