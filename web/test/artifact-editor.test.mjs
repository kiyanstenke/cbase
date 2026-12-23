// An artifact's unsaved text belongs to its FILE. The REAL ChatPane and ChatFolderView run in jsdom (fixtures/component-bench.mjs) with
// JSON artifacts (a plain text field); the test holds answers back to decide their order.
//   (1) line endings: a CRLF file is not "unsaved" on opening and is saved with CRLF
//   (2) A clicked, then B, A's answer last: B shows B — in the chat and in the folder view
//   (3) a file of the same name in a neighbour chat is another file: the question comes, "Cancel" keeps the text
//   (4) the agent deletes the file while unsaved text stands there: the text stays, the row says so, saving creates it; without unsaved
//       text the window goes as before
//   (5) the agent overwrites it: nothing goes over its version by itself (⌘S sends nothing); it can be read; "Keep mine" saves on the
//       version just seen, "Reload" takes it — also when the change only shows as a 409 of the save
//   (6) a reload of the page brings the text back, onto a file changed meanwhile with the choice; discarded or saved it stays gone; it
//       never lands in another file
// Counter-tests: each sabotage (in memory) is caught by its check.
//
// Run:  node --test web/test/artifact-editor.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { bench, held } from "./fixtures/component-bench.mjs";

const ENTRY = `export { PromptProvider } from "@/components/Prompts";
export { ChatPane } from "@/components/chat/ChatPane";
export { ChatFolderView } from "@/components/ChatFolderView";`;
const MODAL = "components/ArtifactBrowser.tsx", PANE = "components/chat/ChatPane.tsx", FOLDER = "components/ChatFolderView.tsx";

const chat = (id, more = {}) => ({ id, workspaceId: "w1", projectId: null, folderId: null, title: `Chat ${id}`, model: "claude-opus-5-6", permissionMode: "default",
  effort: "medium", provider: "claude", contextTokens: 0, goal: "", contextSummary: "", claudeSessionId: null, pinned: false, createdAt: 1, updatedAt: 1, ...more });
const nf = { status: 404, json: { error: "not found" } };

/** A server with the artifacts of chat A (and a neighbour chat N): `files[key] = text`, key = "A:path". */
async function start(replace) {
  const b = await bench({ entry: ENTRY, replace, url: "http://localhost/workspaces/" });
  const files = new Map(), puts = [], hold = new Map();
  let version = 0;
  const put = (key, text) => { files.set(key, { text, sha: `sha-${++version}` }); };
  const meta = (key) => { const [chatId, path] = key.split(":"); const f = files.get(key); return { path, name: path, mime: "application/json", size: f.text.length, createdAt: 1, modifiedAt: 1, sha256: f.sha, chatId, chatTitle: `Chat ${chatId}`, own: chatId === "A" }; };
  const list = () => [...files.keys()].map(meta);
  b.on("GET", /^\/api\//, () => nf);
  b.on("GET", /^\/api\/providers/, () => [{ id: "claude", label: "Claude", connected: true, models: [{ id: "claude-opus-5-6", label: "Opus 5.6", efforts: ["medium"] }], caps: { effort: true } }]);
  b.on("GET", /^\/api\/chat-folders/, () => []);
  b.on("GET", /^\/api\/chats\?/, () => [chat("A")]);
  b.on("GET", /^\/api\/chats\/A$/, () => chat("A"));
  b.on("GET", /^\/api\/chats\/A\/(workflows|skills)$/, () => []);
  b.on("GET", /^\/api\/chats\/A\/workflow$/, () => ({ run: null }));
  b.on("GET", /^\/api\/chats\/A\/auto-continue$/, () => ({ wait: null }));
  const row = { id: 1, chatId: "A", role: "user", text: "hello", ts: 1 };
  b.on("GET", /^\/api\/chats\/A\/log\?/, () => ({ total: 1, lastId: 1, older: false, rows: [row] }));
  b.on("GET", /^\/api\/chats\/A\/log\/delta/, () => ({ total: 1, lastId: 1, rows: [] }));
  b.on("GET", /^\/api\/chats\/A\/artifacts$/, () => list());
  b.on("GET", /^\/api\/chat-folders\/f1\/artifacts$/, () => list());
  b.on("GET", /^\/api\/chat-folders\/f1\/context$/, () => []);
  const at = (path) => new URLSearchParams(path.split("?")[1]);
  b.on("GET", /^\/api\/chats\/(\w+)\/artifacts\/file\?(.*)$/, async (m) => {
    const q = at(`?${m[2]}`), key = `${q.get("chatId") ?? m[1]}:${q.get("path")}`;
    if (!files.has(key)) return nf;
    const answer = { ...meta(key), offset: 0, nextOffset: null, truncated: false, encoding: "utf8", content: files.get(key).text };
    if (hold.has(key)) await hold.get(key).promise;
    return answer;
  });
  b.on("PUT", /^\/api\/chats\/(\w+)\/artifacts\/file$/, (m, body) => {
    const key = `${m[1]}:${body.path}`, now = files.get(key);
    puts.push(body);
    if (now ? body.expectedSha256 !== now.sha : body.expectedSha256) return { status: 409, json: { error: "changed in the meantime" } };
    put(key, body.content);
    return meta(key);
  });
  const text = () => b.doc.body.textContent;
  const field = (path) => b.doc.querySelector(`textarea[aria-label="${path}"]`);
  const treeRow = (path) => [...b.doc.querySelectorAll('[role="tree"] button')].find((x) => x.title.startsWith(`${path} ·`));
  const s = {
    b, files, put, puts, hold, text, field,
    mount: async () => {
      b.w.localStorage.setItem("cbase-chat-right-sidebar-tab", "artifacts");
      b.w.localStorage.setItem("cbase-chat-right-sidebar-open", "1");
      b.render(b.h(b.M.PromptProvider, null, b.h(b.M.ChatPane, { workspace: { id: "w1", name: "WS", path: "/w", createdAt: 1, projects: [] } })));
      await b.until(() => /Chat A/.test(text()), "the chat list");
      b.w.dispatchEvent(new b.w.CustomEvent("cbase-open-chat", { detail: "A" }));
      await b.until(() => b.stream("/api/chats/A/stream"), "the chat's stream");
      b.stream("/api/chats/A/stream").emit({ type: "harness", subtype: "connected", total: 1, lastId: 1, running: false, compacting: false, waiting: false, monitors: [], agents: [], tasks: [], wakeupAt: 0, contextTokens: 0, streamText: "", queued: [] });
      if (files.size) await b.until(() => b.doc.querySelector('[role="tree"] button'), "the artifacts' tree");
    },
    unmount: async () => { b.w.dispatchEvent(new b.w.Event("pagehide")); b.render(null); await b.until(() => !b.doc.querySelector("#root").childNodes.length, "the page is gone"); },
    treeRow,
    open: async (path) => { b.click(await b.until(() => treeRow(path), `the row ${path}`)); return b.until(() => field(path)?.value && field(path), `the editor of ${path}`); },
    edit: async (path, value) => { b.type(field(path), value); await b.until(() => /unsaved/.test(text()), "unsaved"); },
    changed: () => b.stream("/api/chats/A/stream").emit({ type: "harness", subtype: "artifact_changed", op: "write", artifact: {} }),
    save: () => b.key(b.doc, "s", { metaKey: true }),
  };
  return s;
}
const run = (check) => async (replace) => { const s = await start(replace); try { await check(s, s.b); } finally { await s.b.close(); } };

const lineEndings = run(async (s, b) => {
  s.put("A:a.json", '{\r\n  "x": 1\r\n}\r\n');
  await s.mount();
  await s.open("a.json");
  await b.settle();
  assert.doesNotMatch(s.text(), /unsaved/);
  await s.edit("a.json", '{\n  "x": 2\n}\n');
  s.save();
  await b.until(() => s.puts.length, "the save");
  assert.equal(s.puts[0].content, '{\r\n  "x": 2\r\n}\r\n');
  await b.until(() => !/unsaved/.test(s.text()), "saved");
  await b.settle();
  assert.equal(s.field("a.json").value, '{\n  "x": 2\n}\n');
  assert.equal(b.doc.querySelector("[data-artifact-stale]"), null, "the own save is no change elsewhere");
});

const order = run(async (s, b) => {
  s.put("A:a.json", '"text of A"'); s.put("A:b.json", '"text of B"');
  s.hold.set("A:a.json", held());
  await s.mount();
  b.click(await b.until(() => s.treeRow("a.json"), "row A"));
  await b.until(() => b.calls.some((c) => /artifacts\/file\?path=a\.json/.test(c.path)), "A is asked for");
  await s.open("b.json");
  s.hold.get("A:a.json").give();
  await b.settle();
  assert.equal(s.field("b.json").value, '"text of B"', "B shows B");
});

const orderInFolder = run(async (s, b) => {
  s.put("A:a.json", '"text of A"'); s.put("A:b.json", '"text of B"');
  s.hold.set("A:a.json", held());
  b.render(b.h(b.M.PromptProvider, null, b.h(b.M.ChatFolderView, { folder: { id: "f1", name: "Folder" }, chats: [chat("A")], locale: "en", onOpenChat() {}, onClose() {} })));
  b.click(await b.until(() => s.treeRow("a.json"), "row A"));
  await b.until(() => b.calls.some((c) => /artifacts\/file\?path=a\.json/.test(c.path)), "A is asked for");
  await s.open("b.json");
  s.hold.get("A:a.json").give();
  await b.settle();
  assert.equal(s.field("b.json").value, '"text of B"', "B shows B");
});

const neighbour = run(async (s, b) => {
  s.put("A:plan.json", '"mine"'); s.put("N:plan.json", '"the neighbour\'s"');
  await s.mount();
  await s.open("plan.json");
  await s.edit("plan.json", '"mine, edited"');
  // The neighbour's files sit under its chat's node.
  const tree = b.doc.querySelector('[role="tree"][aria-label="Artifacts"]');
  const node = [...tree.querySelectorAll("button")].find((x) => /Chat N/.test(x.textContent));
  const rows = () => [...tree.querySelectorAll("button")].filter((x) => x.title.startsWith("plan.json ·") && node.compareDocumentPosition(x) & b.w.Node.DOCUMENT_POSITION_FOLLOWING);
  if (!rows().length) b.click(node);
  b.click((await b.until(() => rows().length && rows(), "the neighbour's row"))[0]);
  await b.until(() => /Discard the unsaved changes to plan\.json\?/.test(s.text()) || !s.field("plan.json"), "the question");
  assert.match(s.text(), /Discard the unsaved changes to plan\.json\?/);
  b.click(b.button("Cancel"));
  await b.settle();
  assert.equal(s.field("plan.json").value, '"mine, edited"');
});

const gone = run(async (s, b) => {
  s.put("A:a.json", '"one"');
  await s.mount();
  await s.open("a.json");
  await s.edit("a.json", '"one, edited"');
  s.files.delete("A:a.json");
  s.changed();
  await b.until(() => b.doc.querySelector("[data-artifact-gone]") || !s.field("a.json"), "the row");
  assert.equal(s.field("a.json")?.value, '"one, edited"', "the text stays");
  s.save();
  await b.until(() => s.files.has("A:a.json"), "created again");
  assert.equal(s.files.get("A:a.json").text, '"one, edited"');
  await b.until(() => !b.doc.querySelector("[data-artifact-gone]") && /saved/.test(s.text()) && !/unsaved/.test(s.text()), "the row goes");
  // Clean: the window goes with the file.
  s.files.delete("A:a.json");
  s.changed();
  await b.until(() => !s.field("a.json"), "a clean file goes");
});

const overwritten = run(async (s, b) => {
  const row = () => b.doc.querySelector("[data-artifact-stale]");
  s.put("A:a.json", '"one"');
  await s.mount();
  await s.open("a.json");
  await s.edit("a.json", '"mine"');
  s.put("A:a.json", '"the agent"');
  s.changed();
  await b.until(row, "the choice");
  s.save();
  await b.settle();
  assert.deepEqual([s.puts.length, s.files.get("A:a.json").text, s.field("a.json").value], [0, '"the agent"', '"mine"'], "nothing goes over it by itself");
  b.click(b.button("Show their version"));
  assert.equal((await b.until(() => b.doc.querySelector("[data-artifact-theirs]"), "their version")).textContent, '"the agent"');
  b.click(b.button("Keep mine"));
  await b.until(() => !row(), "chosen");
  s.save();
  await b.until(() => s.files.get("A:a.json").text === '"mine"', "saved on the version just seen");
  // The stream said nothing (a gap): the 409 of the save brings the choice.
  await b.until(() => !/unsaved/.test(s.text()), "saved");
  await s.edit("a.json", '"mine again"');
  s.put("A:a.json", '"the agent again"');
  s.save();
  await b.until(row, "the choice after the 409");
  assert.equal(s.field("a.json").value, '"mine again"');
  b.click(b.button("Reload"));
  await b.until(() => s.field("a.json").value === '"the agent again"', "their version");
  assert.doesNotMatch(s.text(), /unsaved/);
});

const reload = run(async (s, b) => {
  s.put("A:a.json", '"one"'); s.put("A:b.json", '"two"');
  await s.mount();
  await s.open("a.json");
  await s.edit("a.json", '"mine"');
  await s.unmount();
  await s.mount();
  assert.equal((await s.open("b.json")).value, '"two"', "another file does not get it");
  assert.equal((await s.open("a.json")).value, '"mine"', "the text is back");
  assert.match(s.text(), /unsaved/);
  await s.unmount();
  s.put("A:a.json", '"the agent"');
  await s.mount();
  assert.equal((await s.open("a.json")).value, '"mine"');
  await b.until(() => b.doc.querySelector("[data-artifact-stale]"), "the choice: it changed meanwhile");
  // Another file, discarding: gone for good.
  b.click(s.treeRow("b.json"));
  await b.until(() => /Discard the unsaved changes to a\.json\?/.test(s.text()), "the question");
  b.click(b.button("OK"));
  await b.until(() => s.field("b.json")?.value === '"two"', "file B");
  await s.unmount();
  await s.mount();
  assert.equal((await s.open("b.json")).value, '"two"');
  assert.equal((await s.open("a.json")).value, '"the agent"');
});

test("(1) CRLF stays CRLF", () => lineEndings());
test("(2) A clicked, then B: B shows B (chat)", () => order());
test("(2) A clicked, then B: B shows B (folder view)", () => orderInFolder());
test("(3) the same name in a neighbour chat asks", () => neighbour());
test("(4) deleted elsewhere: unsaved text stays", () => gone());
test("(5) overwritten elsewhere: the human chooses", () => overwritten());
test("(6) a reload brings the unsaved text back", () => reload());

test("counter-tests: each sabotage is caught", async () => {
  const green = [];
  for (const [name, check, replace] of [
    ["LF written over CRLF", lineEndings, { [MODAL]: [["write(withLineEnding(text, current.ending),", "write(text,"]] }],
    ["any answer is taken (chat)", order, { [PANE]: [["if (isOpen() && (!reload || artifactSelectedRef.current?.sha256 === content.sha256)) setArtifactContent(content);", "setArtifactContent(content);"]] }],
    ["any answer is taken (folder)", orderInFolder, { [FOLDER]: [["if (isOpen()) setOpenContent(content);", "setOpenContent(content);"]] }],
    ["the path names the file", neighbour, { [MODAL]: [["artifactKey(next) === open.key", "next.path === open.path"]] }],
    ["a deleted file closes the editor", gone, { [PANE]: [["const keep = unsavedArtifact.current?.key === artifactKey(open);", "const keep = false;"]] }],
    ["created with the old checksum", gone, { [MODAL]: [['goneRef.current ? "" : current.sha', "current.sha"]] }],
    ["the 409 brings no choice", overwritten, { [PANE]: [["if (e?.httpStatus === 409) loadArtifacts(chatId).catch(console.error); throw e;", "throw e;"]] }],
    ["the text is not remembered", reload, { [MODAL]: [["if (p) writeArtifactDraft(p.id, p.draft);", ""]] }],
    ["discarding does not forget it", reload, { [MODAL]: [["if (ok) { open.forget(); unsavedArtifact.current = null; }", "if (ok) unsavedArtifact.current = null;"]] }],
    ["a remembered text goes over a changed file", reload, { [MODAL]: [["sha: m.inquiry ? kept.sha : content.sha256", "sha: content.sha256"]] }],
  ]) {
    try { await check(replace); green.push(name); } catch (e) { if (/anchor not exactly once|Build failed/.test(String(e))) throw e; }
  }
  assert.deepEqual(green, [], "these sabotages stayed green");
});
