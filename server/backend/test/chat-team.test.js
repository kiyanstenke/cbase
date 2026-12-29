// A person puts an existing chat under another one and takes it out again (chats/team.js, GET and PUT /api/chats/:id/parent).
//
//   (1) at every provider, mixed: nobody is woken; tree, list and event know it at once; the chat's agent hears in its next turn whose child it is, with its role and the rule to
//       report in its instructions, the new parent's agent hears of it, each once; what it reports goes to the parent. History, model, place, permissions and project stay, its own
//       child chats come along
//   (2) moved: what it had reported goes to the old parent, which hears that it is gone; it owes nothing, its task on the old board is free. A turn that runs through the move
//       reports the rest to the new parent
//   (3) taken out: it stands alone, both agents hear it, no debt and no report stay open, siblings that waited for it go on
//   (4) no circle, asked in the write too, also through a workflow; not for a scheduled chat, a workflow's, one in the archive, one of another workspace — on either side;
//       `chats` lists exactly those that are possible
//   (5) only the person: the fence, the marks of a run; no tool names the route
//   (6) a board of its own rests and is there again; with a question in it the chat cannot go
//   (7) shapes: a company grows from single chats, three levels deep; a chat without a project under one with; inside a project the family stands in one folder
//
// Counter-tests (sabotage ⇒ red): the hints left out => (1); a wake in their place => (1); settingsOf without the wake mode => (2); leavesFamily not called => (2); the debt left by
// chatUnder => (2); settleSoon left out => (3); the circle not asked in chatUnder => (4); `outside` not asked for the parent => (4); marks not asked => (5); chatsWithBoard over a
// board that rests => (6); the folder not taken along => (7); memberCame not called for the parent => (7)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { settingsOf } from "../electron/server/runs/turn-settings.js";
import { fenceVerdict } from "../electron/server/projectbox/fence.js";
import { PROVIDERS, MODEL, withProviders } from "./chat-tree-harness.mjs";
import { openStream } from "./server-harness.mjs";

const put = (ctx, chat, parentId, body = {}) => ctx.call("PUT", `/api/chats/${chat.id}/parent`, { parentId, ...body });
const view = async (ctx, chat) => (await ctx.call("GET", `/api/chats/${chat.id}/parent`)).body;
const treeOf = async (ctx, chat) => (await ctx.call("GET", `/api/chats/${chat.id}/tree`)).body.members.map((m) => [m.id, m.depth]);
const seen = (turn) => `${turn.system || ""}\n${turn.text}`;

for (const [n, p] of PROVIDERS.entries()) test(`(1) ${p}: a chat comes under another one`, () => withProviders(async (ctx) => {
  const { chatAt, kid, write, turns, reports, call, waitForQuiet } = ctx, top = PROVIDERS[(n + 1) % 3];
  const lead = await chatAt(top), chat = await chatAt(p, { title: "Reader", permissionMode: "acceptEdits" });
  await write(lead.id, [["say", "L"]]); await write(chat.id, [["say", "OLD-ANSWER"]]);
  await waitForQuiet();
  const own = await kid(chat.id, "Own", [["say", "x"]], { wake: "never" });
  await waitForQuiet();
  const before = turns().length, row = store.getChat(chat.id);
  assert.deepEqual((await view(ctx, chat)).chats.map((c) => c.id), [lead.id], "not itself, not what stands below it");
  const stream = await openStream(`${ctx.base}/api/events`);
  const r = await put(ctx, chat, lead.id, { role: "ROLE-R" });
  assert.deepEqual([r.status, r.body.chat?.parentChatId, r.body.chat?.role, r.body.chat?.wakeMode], [200, lead.id, "ROLE-R", "each"], JSON.stringify(r.body));
  await waitForQuiet();
  assert.equal(turns().length, before, "nobody was woken");
  const now = store.getChat(chat.id);
  for (const k of Object.keys(row)) if (!["parentChatId", "updatedAt"].includes(k)) assert.deepEqual(now[k], row[k], k);
  for (const c of [lead, chat, own]) assert.deepEqual(await treeOf(ctx, c), [[lead.id, 0], [chat.id, 1], [own.id, 2]]);
  try { for (const c of [lead, chat]) await stream.waitFor((e) => e.type === "chat_meta" && e.chatId === c.id, "every window hears of it"); } finally { await stream.close(); }

  await write(chat.id, [["report", "done", "NEW-RESULT"], ["say", "x"]]);
  await waitForQuiet();
  const turn = turns().findLast((t) => t.p === p && t.text.includes("PLAN="));
  for (const word of [`chat:${lead.id}`, "ROLE-R", "## Child chat", "The person put this chat under"]) assert.ok(seen(turn).includes(word), `${word}: ${seen(turn).slice(-1500)}`);
  assert.deepEqual((await reports(lead.id)).map((x) => [x.address, x.text]), [[`chat:${chat.id}`, "NEW-RESULT"]]);
  const told = turns().findLast((t) => t.p === top && t.text.includes("NEW-RESULT"));
  assert.ok(told.text.includes(`The person put the chat "Reader" (chat:${chat.id}) under this one`) && told.text.includes("ROLE-R"), told.text);
  assert.ok(!/- new: "Reader"/.test(told.text), "said once");
  await write(chat.id, [["say", "x"]]); await waitForQuiet();
  assert.ok(!turns().at(-1).text.includes("The person put this chat under"), "and not again");
}));

test("(2) moved: what was reported goes to the old parent, what follows to the new one", () => withProviders(async (ctx) => {
  const { chatAt, kid, call, write, reports, turns, gate, waitForTruthy, waitForQuiet } = ctx;
  const old = await chatAt("claude", { title: "Old" }), next = await chatAt("codex", { title: "Next" });
  await write(next.id, [["say", "x"]]);
  const chat = await kid(old.id, "Mover", [["say", "x"]], { wake: "all" }), side = await kid(old.id, "Side", [["gate", "side"], ["say", "x"]], { wake: "all" });
  await gate.reached("side");
  const { entry } = (await call("POST", `/api/chats/${old.id}/board`, { title: "Sort", text: "", status: "open" })).body;
  assert.ok((await call("POST", `/api/chats/${chat.id}/agent-board`, { action: "take", id: entry.id })).status < 300);
  await write(chat.id, [["report", "done", "BEFORE-MOVE"], ["text", "x"], ["gate", "mover"], ["report", "done", "AFTER-MOVE"], ["say", "x"]]);
  await gate.reached("mover");
  await waitForTruthy(() => store.openTurnReports(chat.id).length, "the first report stands");
  store.setOwes(chat.id);
  const settings = settingsOf(chat.id);
  assert.equal((await put(ctx, chat, next.id)).status, 200);
  assert.notEqual(settingsOf(chat.id), settings, "its process does not take the next message: it has other instructions");
  assert.equal(store.familyOf(chat.id).owes, false);
  gate.open("mover"); gate.open("side");
  await waitForQuiet();
  const texts = async (c) => (await reports(c.id)).map((r) => r.text).join("\n");
  assert.ok((await texts(old)).includes("BEFORE-MOVE") && !(await texts(old)).includes("AFTER-MOVE"), await texts(old));
  assert.ok((await texts(next)).includes("AFTER-MOVE") && !(await texts(next)).includes("BEFORE-MOVE"), await texts(next));
  const e = store.boardEntry(Number(String(entry.id).replace(/\D/g, "")));
  assert.deepEqual([e.assignee, e.status], [null, "open"]);
  assert.ok(turns().some((t) => t.text.includes(`The person took the chat "Mover" (chat:${chat.id}) away from this one`)) || (await write(old.id, [["say", "x"]]), await waitForQuiet(), turns().at(-1).text.includes("away from this one")));
  assert.equal(store.childChatIds(old.id).length, 1);
  assert.equal(side.parentChatId, old.id);
}));

test("(3) taken out: it stands alone, and nothing stays open", () => withProviders(async (ctx) => {
  const { chatAt, kid, call, write, reports, turns, gate, waitForTruthy, waitForQuiet } = ctx;
  const lead = await chatAt("claude"), a = await kid(lead.id, "Anna", [["gate", "a"], ["say", "x"]], { wake: "all", role: "ROLE-A" });
  const b = await kid(lead.id, "Bert", [["report", "done", "FROM-BERT"], ["say", "x"]], { wake: "all" });
  await gate.reached("a");
  await waitForTruthy(() => store.dueReports(b.id).length, "Bert waits for Anna");
  const r = await put(ctx, a, null);
  assert.deepEqual([r.status, r.body.chat.parentChatId, r.body.chat.wakeMode, r.body.chat.role], [200, null, null, "ROLE-A"]);
  await waitForTruthy(async () => (await reports(lead.id)).some((x) => x.text.includes("FROM-BERT")), "Bert's result no longer waits for Anna");
  gate.open("a");
  await waitForQuiet();
  assert.deepEqual([store.familyOf(a.id).owes, store.openReports(a.id).length, (await treeOf(ctx, a)).length], [false, 0, 1]);
  assert.equal((await call("POST", `/api/chats/${a.id}/child-chats/report`, { state: "done", text: "x" })).status, 400);
  await write(a.id, [["say", "x"]]); await waitForQuiet();
  const turn = turns().at(-1);
  assert.ok(turn.text.includes("took this chat out of its team") && !turn.system.includes("## Child chat") && turn.system.includes("ROLE-A") && !turn.text.includes("<cbase-tree>"), turn.text);
  await write(lead.id, [["say", "x"]]); await waitForQuiet();
  assert.ok(turns().some((t) => t.text.includes(`took the chat "Anna" (chat:${a.id}) away`)) && !turns().some((t) => /left the tree: "Anna"/.test(t.text)));
  assert.equal((await put(ctx, a, null)).status, 200, "once more changes nothing");
}));

test("(4) (5) who cannot, on either side, and who may not", () => withProviders(async (ctx) => {
  const { chatAt, kid, call, root, write, waitForQuiet } = ctx;
  const make = async (title) => { const c = await chatAt("claude", { title }); await write(c.id, [["say", "x"]]); return c; };
  const lead = await make("Lead"), chat = await make("Chat"), job = await make("Job"), flow = await make("Flow"), past = await make("Past");
  await waitForQuiet();
  const child = await kid(chat.id, "Child", [["say", "x"]], { wake: "never" }), low = await kid(child.id, "Low", [["say", "x"]], { wake: "never" });
  await waitForQuiet();
  store.updateChat(job.id, { jobId: "job-1" });
  store.createGraphStart({ id: "g1", chatId: chat.id, childChatId: flow.id, background: true, workflowId: "w", workflowName: "W", shortName: "w", status: "stopped" });
  store.updateChat(flow.id, { parentChatId: chat.id });
  const under = store.createChat({ id: "00000000-0000-4000-8000-000000000001", workspaceId: chat.workspaceId, title: "Under", parentChatId: flow.id, createdAt: 1, updatedAt: 1 });
  store.addMessage(under.id, "user", "x");
  assert.equal((await call("PUT", `/api/chats/${past.id}/archive`, { archived: true })).status, 200);
  fs.mkdirSync(path.join(root, "ws2"), { recursive: true });
  const second = (await call("POST", "/api/workspaces", { name: "Second", path: path.join(root, "ws2") })).body;
  const foreign = store.createChat({ id: "00000000-0000-4000-8000-000000000002", workspaceId: second.id, title: "Foreign", createdAt: 1, updatedAt: 1 });
  store.addMessage(foreign.id, "user", "x");

  const code = async (c, to) => { const r = await put(ctx, c, to?.id ?? to); return [r.status, r.body.code]; };
  for (const [to, want] of [[chat, "CYCLE"], [child, "CYCLE"], [low, "CYCLE"], [job, "SCHEDULED"], [flow, "WORKFLOW"], [under, "WORKFLOW"], [past, "ARCHIVED"]]) assert.deepEqual(await code(chat, to), [409, want], to.title);
  assert.deepEqual(await code(chat, foreign), [404, "UNKNOWN_CHAT"]);
  assert.deepEqual(await code(job, lead), [409, "SCHEDULED"]);
  for (const to of [lead, null]) assert.deepEqual(await code(flow, to), [409, "WORKFLOW"]);
  assert.equal((await put(ctx, past, lead.id)).status, 409);
  for (const body of [{}, { parentId: "" }, { parentId: 5 }, { parentId: lead.id, wake: "maybe" }, { parentId: lead.id, role: 5 }, { parentId: lead.id, model: "x" }]) assert.equal((await call("PUT", `/api/chats/${chat.id}/parent`, body)).status, 400, JSON.stringify(body));
  // The write itself says no, whoever asked before it.
  for (const to of [chat, child, low, under, past, foreign]) assert.equal(store.chatUnder(chat.id, to.id), false, to.title);
  assert.deepEqual((await view(ctx, chat)).chats.map((c) => c.title), ["Lead"]);
  assert.deepEqual((await view(ctx, low)).chats.map((c) => c.title).sort(), ["Chat", "Lead"], "not the one it has");
  assert.ok((await view(ctx, job)).refusal && !(await view(ctx, job)).chats.length);

  for (const mark of [{ ofProfile: "p" }, { workflowAgent: "wf" }, { outerLoop: "a:b" }]) {
    assert.equal((await put(ctx, chat, lead.id, mark)).status, 403);
    assert.equal((await call("PUT", `/api/chats/${chat.id}/parent?${new URLSearchParams(mark)}`, { parentId: lead.id })).status, 403);
  }
  const v = fenceVerdict({ source: "10.0.0.5", token: "t", method: "PUT", path: `/api/chats/${chat.id}/parent`, instances: [{ identifier: "p/main", projectId: "p", subnet: "10.0.0.0/24" }], identifierOfToken: () => "p/main" });
  assert.ok(v.verdict === "403" && /only the person/.test(v.reason), JSON.stringify(v));
  const tools = path.join(import.meta.dirname, "../electron/mcp");
  for (const f of fs.readdirSync(tools, { recursive: true }).filter((x) => String(x).endsWith(".js"))) assert.doesNotMatch(fs.readFileSync(path.join(tools, String(f)), "utf8"), /\/parent[`"'?]/, String(f));
  assert.equal(store.getChat(chat.id).parentChatId, null);
}));

test("(6) a board of its own rests, and is there again", () => withProviders(async (ctx) => {
  const { chatAt, call, write, turns, waitForQuiet } = ctx;
  const lead = await chatAt("claude"), chat = await chatAt("claude", { title: "Chat" });
  await write(lead.id, [["say", "x"]]); await waitForQuiet();
  const rule = (await call("POST", `/api/chats/${chat.id}/board`, { title: "Rule", text: "OWN-RULE", pinned: true })).body.entry;
  await write(chat.id, [["say", "x"]]); await waitForQuiet();
  assert.ok(turns().at(-1).text.includes("OWN-RULE"));
  const ask = (await call("POST", `/api/chats/${chat.id}/board`, { title: "Yours", text: "", status: "open", assignee: "human" })).body.entry;
  assert.deepEqual([(await put(ctx, chat, lead.id)).body.code, Boolean((await view(ctx, chat)).refusal)], ["BOARD_WAITS", true]);
  assert.ok((await call("PATCH", `/api/chats/${chat.id}/board/${ask.id}`, { version: ask.version, status: "done" })).status < 300);
  assert.equal((await view(ctx, chat)).ownBoard, true);
  assert.equal((await put(ctx, chat, lead.id)).status, 200);
  const board = async (c) => (await call("GET", `/api/chats/${c.id}/board`)).body;
  assert.deepEqual([(await board(chat)).rootId, (await board(chat)).entries.length, store.chatsWithBoard().has(chat.id)], [lead.id, 0, false]);
  await write(chat.id, [["say", "x"]]); await waitForQuiet();
  assert.ok(/no longer belongs to the tree whose board it knew/.test(turns().at(-1).text) && /rests meanwhile/.test(turns().at(-1).text), turns().at(-1).text);
  assert.equal((await put(ctx, chat, null)).status, 200);
  assert.deepEqual((await board(chat)).entries.map((e) => e.id).includes(rule.id), true);
  await write(chat.id, [["say", "x"]]); await waitForQuiet();
  assert.ok(turns().at(-1).text.includes("OWN-RULE"));
}));

test("(7) a company grows from single chats; projects and folders", () => withProviders(async (ctx) => {
  const { chatAt, call, root, ws, write, reports, turns, waitForQuiet } = ctx;
  const at = path.join(root, "projects", "alpha"); fs.mkdirSync(at, { recursive: true });
  const project = (await call("POST", `/api/workspaces/${ws.id}/projects`, { path: at, name: "Alpha" })).body;
  const folder = (await call("POST", "/api/chat-folders", { workspaceId: ws.id, projectId: project.id, name: "F" })).body;
  const [top, area, team, free] = await Promise.all([chatAt("claude", { title: "Top", projectId: project.id }), chatAt("codex", { title: "Area", projectId: project.id }), chatAt("openrouter", { title: "Team", projectId: project.id }), chatAt("claude", { title: "Free" })]);
  await call("PATCH", `/api/chats/${top.id}`, { folderId: folder.id });
  assert.equal((await put(ctx, team, area.id, { wake: "never" })).status, 200);
  assert.equal((await put(ctx, area, top.id)).status, 200);
  assert.equal((await put(ctx, free, team.id, { role: "Reads" })).status, 200);
  assert.deepEqual(await treeOf(ctx, free), [[top.id, 0], [area.id, 1], [team.id, 2], [free.id, 3]]);
  assert.deepEqual([area, team, free].map((c) => [store.getChat(c.id).folderId, store.getChat(c.id).projectId]), [[folder.id, project.id], [folder.id, project.id], [null, null]]);
  await write(free.id, [["report", "done", "READ"], ["say", "x"]]);
  await waitForQuiet();
  assert.deepEqual((await reports(team.id)).map((r) => r.text), ["READ"]);
  assert.deepEqual([...(await reports(area.id)), ...(await reports(top.id))], []);
  assert.deepEqual([(await put(ctx, team, area.id, { wake: "all", role: "" })).status, store.familyOf(team.id).wakeMode], [200, "all"], "the same parent: only the settings");
  assert.equal(MODEL.claude.split("::")[1], store.getChat(free.id).model);
  // A parent that has a family already hears of one more by the hint, and its digest does not say it again.
  await write(area.id, [["say", "x"]]); await waitForQuiet();
  const extra = await chatAt("claude", { title: "Extra" });
  assert.equal((await put(ctx, extra, area.id)).status, 200);
  await write(area.id, [["say", "x"]]); await waitForQuiet();
  assert.ok(turns().at(-1).text.includes(`put the chat "Extra" (chat:${extra.id}) under this one`) && !/- new: "Extra"/.test(turns().at(-1).text), turns().at(-1).text);
}));
