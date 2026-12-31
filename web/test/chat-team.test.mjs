// "Add to a team…" and "Take out of the team" in the menu of a chat (components/chat/TeamSheet.tsx, ChatListRows.tsx), the REAL list and sheet in the ChatPane
// (fixtures/chat-bench.mjs); the test answers for the server. Not proven here: how it looks.
//   menu    a chat that stands alone can be added, one in a team changed and taken out; the chat of a scheduled job and the child chat of a workflow offer neither
//   works   the menu of a chat whose child works opens, says why it cannot be archived, and Rename asks for the title
//   list    a child in another folder than its parent stands below that one, there and only there
//   sheet   exactly the chats the server names, searched by title and project; role and wake go along, nothing is sent before a chat is chosen; the list is read anew
//   change  a chat in a team: only the settings, under the parent it has
//   refusal the server's reason, and no form; an older server is said; an error stands as a line and what was typed stays
//
// Counter-tests: every case runs once more with the sabotage that stands beside it (in memory) and has to fail at a check.
// Run:  node --test web/test/chat-team.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases, run } from "./fixtures/chat-bench.mjs";

const SHEET = "components/chat/TeamSheet.tsx", ROWS = "components/chat/ChatListRows.tsx", LIST = "components/chat/ChatListPane.tsx", API = "lib/api/chat-tree.ts";
const chat = (id, more = {}) => ({ id, workspaceId: "w1", projectId: null, folderId: null, title: `Chat ${id}`, model: "claude-opus-5-6", permissionMode: "default", effort: "medium", provider: "claude",
  contextTokens: 0, goal: "", contextSummary: "", claudeSessionId: null, pinned: false, createdAt: 1, updatedAt: 1, ...more });
const JOB = { id: "j1", status: "active", cadence: "daily", cadenceText: "daily", nextAt: 1, instructions: "x", timeZone: "UTC", plan: {} };
const CHATS = () => [chat("a1"), chat("a2"), chat("a3", { parentChatId: "a2", wakeMode: "all", role: "Reads" }), chat("a4", { job: JOB }), chat("a5", { parentChatId: "a2", wakeMode: null })];
const TEAM = { parentId: null, wake: "each", role: "", ownBoard: true, refusal: "", chats: [{ id: "a2", title: "Chat a2", projectId: null, updatedAt: 2 }, { id: "a9", title: "Other", projectId: null, updatedAt: 1 }] };

const button = (b, text) => [...b.doc.querySelectorAll("button")].find((x) => x.textContent.trim() === text);
const q = (b, s) => b.doc.querySelector(s);
const menu = async (b, id) => {
  const row = await b.until(() => q(b, `[data-tooltip-row="${id}"]`), `the row of ${id}`);
  row.dispatchEvent(new b.w.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  await b.until(() => [...b.doc.querySelectorAll("button")].find((x) => /^Rename/.test(x.textContent.trim())), "the menu");
  return ["Add to a team…", "Change the team…", "Take out of the team"].filter((x) => button(b, x));
};
const shut = async (b) => { b.key(b.doc.body, "Escape"); await b.until(() => ![...b.doc.querySelectorAll("button")].some((x) => /^Rename/.test(x.textContent.trim())), "the menu is closed"); };
const at = (team, body) => run(async (s, b) => {
  const sent = [];
  b.on("GET", /^\/api\/chats\?/, CHATS);
  b.on("GET", /^\/api\/chats\/\w+\/parent$/, () => team);
  let answer = () => ({ chat: chat("a1") });
  b.on("PUT", /^\/api\/chats\/(\w+)\/parent$/, (m, x) => { sent.push([m[1], x]); return answer(); });
  await b.until(() => b.stream("/api/events"), "the event stream");
  b.stream("/api/events").emit({ type: "chat_meta", chatId: "a1" });
  await body(b, { sent, answers: (f) => { answer = f; } });
});
const reads = (b) => b.calls.filter((c) => c.method === "GET" && /^\/api\/chats\?/.test(c.path)).length;
const opened = async (b, id, entry, what = "[data-team]") => { await menu(b, id); b.click(button(b, entry)); return b.until(() => q(b, what), "the sheet"); };

const offers = at(TEAM, async (b) => {
  for (const [id, want] of [["a1", ["Add to a team…"]], ["a3", ["Change the team…", "Take out of the team"]], ["a4", []], ["a5", []]]) { assert.deepEqual(await menu(b, id), want, id); await shut(b); }
});
const works = at(TEAM, async (b) => {
  const text = "Child chat “Chat a3”: A run is active";
  b.on("GET", /^\/api\/chats\/a2\/archive$/, () => ({ archived: false, archivedAt: null, open: [{ reason: "children", chatId: "a3", text }], terminals: 0, children: 1 }));
  await menu(b, "a2");
  assert.equal((await b.until(() => q(b, "[data-archive-reason]"), "the reason below Archive")).textContent, text);
  b.click([...b.doc.querySelectorAll("button")].find((x) => /^Rename/.test(x.textContent.trim())));
  assert.equal((await b.until(() => q(b, '[role="dialog"] input'), "the new title is asked for")).value, "Chat a2");
});
const adds = at(TEAM, async (b, { sent }) => {
  await opened(b, "a1", "Add to a team…");
  const shown = () => [...b.doc.querySelectorAll("[data-team-parent]")].map((x) => x.dataset.teamParent).join();
  assert.equal(shown(), "a2,a9");
  assert.ok(q(b, "[data-team-board]"), "its own board rests: said before");
  assert.equal(q(b, "[data-team-save]").disabled, true, "no chat is chosen");
  const search = q(b, '[role="dialog"] input');
  b.type(search, "oth"); await b.until(() => shown() === "a9", "searched");
  b.click(q(b, '[data-team-parent="a9"]'));
  b.type(q(b, "[data-team-role]"), " You read. ");
  b.click(q(b, '[data-team-wake="all"]'));
  await b.until(() => !q(b, "[data-team-save]").disabled, "it can be saved");
  const before = reads(b);
  b.click(q(b, "[data-team-save]"));
  await b.until(() => !q(b, "[data-team]"), "closed");
  assert.deepEqual(sent, [["a1", { parentId: "a9", role: "You read.", wake: "all" }]]);
  await b.until(() => reads(b) > before, "the list is read anew");
});
const changes = at({ ...TEAM, parentId: "a2", wake: "all", role: "Reads", ownBoard: false, chats: [TEAM.chats[1]] }, async (b, { sent }) => {
  await opened(b, "a3", "Change the team…");
  assert.equal(q(b, "[data-team-save]").disabled, true, "nothing is changed");
  b.click(q(b, '[data-team-wake="never"]'));
  await b.until(() => !q(b, "[data-team-save]").disabled, "it can be saved");
  b.click(q(b, "[data-team-save]"));
  await b.until(() => sent.length, "sent");
  assert.deepEqual(sent, [["a3", { parentId: "a2", role: "Reads", wake: "never" }]]);
});
const leaves = at(TEAM, async (b, { sent, answers }) => {
  const said = [];
  b.w.alert = globalThis.alert = (x) => said.push(x);
  await menu(b, "a3");
  const before = reads(b);
  b.click(button(b, "Take out of the team"));
  await b.until(() => reads(b) > before, "the list is read anew");
  assert.deepEqual(sent, [["a3", { parentId: null }]]);
  answers(() => ({ status: 409, json: { error: "REASON" } }));
  await menu(b, "a3"); b.click(button(b, "Take out of the team"));
  await b.until(() => said.length, "the reason");
  assert.match(said[0], /REASON/);
});
const refused = at({ ...TEAM, refusal: "The server's reason.", chats: [] }, async (b) => {
  const p = await opened(b, "a1", "Add to a team…", "[data-team-refusal]");
  assert.equal(p.textContent, "The server's reason.");
  assert.ok(!q(b, "[data-team]") && !q(b, "[data-team-save]"));
});
const older = at({ status: 404, json: { error: "not found" } }, async (b) => {
  assert.match((await opened(b, "a1", "Add to a team…", "[data-team-refusal]")).textContent, /too old/);
});
const fails = at(TEAM, async (b, { answers, sent }) => {
  answers(() => ({ status: 409, json: { error: "REASON" } }));
  await opened(b, "a1", "Add to a team…");
  b.type(q(b, "[data-team-role]"), "Typed"); b.click(q(b, '[data-team-parent="a2"]'));
  await b.until(() => !q(b, "[data-team-save]").disabled, "it can be saved");
  b.click(q(b, "[data-team-save]"));
  const line = await b.until(() => q(b, "[data-team-error]"), "the reason");
  assert.match(line.textContent, /REASON/);
  assert.equal(q(b, "[data-team-role]").value, "Typed");
  assert.equal(sent.length, 1);
});

/** A child in another folder keeps it and stands below its parent, once: in the folder of the parent, or among the loose chats. */
const listed = run(async (s, b) => {
  b.on("GET", /^\/api\/chat-folders\?/, () => ["f1", "f2"].map((id) => ({ id, name: `Folder ${id}`, workspaceId: "w1", projectId: null, createdAt: 1 })));
  b.on("GET", /^\/api\/chats\?/, () => [chat("p1", { folderId: "f1" }), chat("k1", { folderId: "f2", parentChatId: "p1", wakeMode: "each" }), chat("p2"), chat("k2", { folderId: "f2", parentChatId: "p2", wakeMode: "each" })]);
  await b.until(() => b.stream("/api/events"), "the event stream");
  b.stream("/api/events").emit({ type: "chat_meta", chatId: "p1" });
  for (const f of ["f1", "f2"]) b.click(await b.until(() => [...b.doc.querySelectorAll('[title="Folder"]')].find((x) => x.textContent.includes(`Folder ${f}`)), f));
  await b.until(() => /Its chats stand below their parent chats/.test(b.doc.body.textContent), "why the other folder shows none");
  const at = (id) => [...b.doc.querySelector("aside").querySelectorAll(`[data-tooltip-row="${id}"]`)].map((x) => x.dataset.treeDepth);
  await b.until(() => at("k1").length, "the child in the folder of its parent");
  assert.deepEqual(["p1", "k1", "p2", "k2"].map(at), [["0"], ["1"], ["0"], ["1"]]);
});

cases(test, assert, {
  "list: a child in another folder stands below its parent, once": [listed, { [LIST]: [["places.get(c.id)?.folderId === folderId", "c.folderId === folderId"]] }],
  "list: and not where its folder is": [listed, { [LIST]: [["!known.has(places.get(c.id)?.folderId ?? \"\")", "!known.has(c.folderId ?? \"\")"]] }],
  "menu: who is offered what": [offers, { [ROWS]: [["{!chat.job && (chat.wakeMode || !chat.parentChatId) && (", "{(chat.wakeMode || !chat.parentChatId) && ("]] }],
  "menu: a chat whose child works": [works, { "lib/archive.ts": [["if (\"open\" in o) rows.push(", "if (\"chatId\" in o) rows.push("]] }],
  "sheet: searched, chosen, sent with role and wake": [adds, { [SHEET]: [["setChatTeam(chatId, { parentId, role: role.trim(), wake })", "setChatTeam(chatId, { parentId, wake })"]] }],
  "sheet: the list is read anew": [adds, { [LIST]: [["onSaved={() => { loadList().catch(console.error); }} />", "onSaved={() => {}} />"]] }],
  "change: under the parent it has": [changes, { [SHEET]: [["changed.parentId ?? team?.parentId ?? null", "changed.parentId ?? null"]] }],
  "out: sent, and a refusal is said": [leaves, { [LIST]: [["setChatTeam(c.id, { parentId: null }), (e) => alert(e))", "setChatTeam(c.id, { parentId: null }), () => {})"]] }],
  "refusal: the reason instead of the form": [refused, { [SHEET]: [["{team && !team.refusal && (\n        <div", "{team && (\n        <div"]] }],
  "refusal: an older server": [older, { [API]: [["}, (e) => { if (missing(e)) return null; throw e; });\n/** `parentId: null`", "});\n/** `parentId: null`"]] }],
  "an error stands as a line, what was typed stays": [fails, { [SHEET]: [["{error && <div data-team-error", "{false && <div data-team-error"]] }],
});
