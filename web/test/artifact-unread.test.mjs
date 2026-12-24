// What an artifact's window does when the file cannot be read or is not there any more (fixtures/artifact-bench.mjs):
//   (1) a failed reading is no content: nothing to edit or save, "Try again" reads; a remembered text stays until the reading succeeded,
//       also when the file was overwritten while its window is open; a list that could not be read is no empty folder
//   (2) deleted and the page reloaded: the text is offered under "Unsaved files" (chat and folder) and creates the file again
//   (3) a deleted chat takes its remembered texts along, also the one an editor still holds
// Counter-tests: each sabotage (in memory) is caught by its check. Never hand a DOM element to `assert.equal`: its diff walks the page.
//
// Run:  node --test web/test/artifact-unread.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { DRAFTS, FOLDER, MODAL, PANE, TABS, UNSAVED, run } from "./fixtures/artifact-bench.mjs";

const unreadable = run(async (s, b) => {
  s.put("A:a.json", '"one"');
  s.broken.add("A:a.json");
  await s.mount();
  b.click(await b.until(() => s.treeRow("a.json"), "the row"));
  await b.until(() => s.unread() || s.field("a.json")?.value, "the answer");
  assert.match(s.unread().textContent, /could not be read: .*container is starting/);
  assert.ok(!s.field("a.json"), "the error is no text to edit");
  s.save();
  await b.settle();
  assert.equal(s.puts.length, 0);
  s.broken.clear();
  b.click(b.button("Try again"));
  await b.until(() => s.field("a.json")?.value === '"one"', "the file");
  assert.ok(!s.unread());
});

const unreadableWithDraft = run(async (s, b) => {
  s.put("A:a.json", '"one"');
  await s.mount();
  await s.open("a.json");
  await s.edit("a.json", '"mine"');
  await s.unmount();
  s.put("A:a.json", '"the agent"');
  s.broken.add("A:a.json");
  await s.mount();
  b.click(await b.until(() => s.treeRow("a.json"), "the row"));
  await b.until(() => s.unread() || s.field("a.json")?.value, "the answer");
  assert.ok(!b.button("Reload"), "nothing was read that could replace the text");
  assert.equal(s.kept().length, 1, "still remembered");
  s.broken.clear();
  b.click(b.button("Try again"));
  await b.until(() => s.field("a.json")?.value === '"mine"' && b.doc.querySelector("[data-artifact-stale]"), "the text and the choice");
  // Overwritten once more while the window is open, and that reading fails: the older version is not offered any more.
  s.broken.add("A:a.json");
  s.put("A:a.json", '"the agent again"');
  s.changed();
  await b.until(s.unread, "the failed reading");
  assert.ok(!b.button("Reload"));
  assert.equal(s.field("a.json").value, '"mine"');
  s.broken.clear();
  b.click(b.button("Try again"));
  b.click(await b.until(() => b.button("Reload"), "the choice"));
  await b.until(() => s.field("a.json").value === '"the agent again"', "the version just read");
});

const unreadableInFolder = run(async (s, b) => {
  s.put("A:a.json", '"one"');
  s.broken.add("list");
  s.folder();
  await b.until(() => b.doc.querySelector('[data-unread="folder"]') || /No artifacts in this folder/.test(s.text()), "the lists");
  assert.doesNotMatch(s.text(), /No artifacts in this folder/);
  s.broken.clear();
  s.broken.add("A:a.json");
  b.click(b.button("Try again"));
  b.click(await b.until(() => s.treeRow("a.json"), "the row"));
  await b.until(() => s.unread() || s.field("a.json")?.value, "the answer");
  assert.ok(!s.field("a.json"));
  s.broken.clear();
  b.click(b.button("Try again"));
  await b.until(() => s.field("a.json")?.value === '"one"', "the file");
});

const lost = run(async (s, b) => {
  const offered = () => b.doc.querySelector("[data-unsaved-artifacts] button");
  s.put("A:a.json", '"one"\r\n'); s.put("A:b.json", '"two"');
  await s.mount();
  await s.open("a.json");
  await s.edit("a.json", '"mine"\n');
  await s.unmount();
  await s.mount();
  await s.open("b.json");
  assert.ok(!offered(), "a file in the tree is reached there");
  await s.unmount();
  s.files.delete("A:a.json");
  await s.mount();
  b.click(await b.until(offered, "the unsaved file"));
  await b.until(() => s.field("a.json")?.value === '"mine"\n' && b.doc.querySelector("[data-artifact-gone]"), "its text");
  s.save();
  await b.until(() => s.files.has("A:a.json"), "created again");
  assert.deepEqual([s.files.get("A:a.json").text, s.puts[0].expectedSha256], ['"mine"\r\n', ""]);
  await b.until(() => !offered() && !b.doc.querySelector("[data-artifact-gone]") && !/unsaved/.test(s.text()), "saved");
  assert.deepEqual(s.kept(), []);
  // The only file of the chat: an empty list says so only once it was read.
  await s.edit("a.json", '"again"\n');
  await s.unmount();
  s.files.clear();
  await s.mount();
  await b.until(offered, "offered without any file in the tree");
});

const lostInFolder = run(async (s, b) => {
  const offered = () => [...b.doc.querySelectorAll("[data-unsaved-artifacts] button")];
  const draft = (text) => JSON.stringify({ base: "x", sha: "s", content: text, mime: "application/json" });
  b.w.localStorage.setItem("cbase-artifact-draft:folder/f1:c.json", draft('"context"'));
  b.w.localStorage.setItem("cbase-artifact-draft:A:a.json", draft('"artifact"'));
  b.w.localStorage.setItem("cbase-artifact-draft:Z:z.json", draft('"another chat"'));
  s.folder();
  await b.until(() => offered().length === 2, "both, and no other chat's");
  b.click(offered().find((x) => x.title === "c.json"));
  await b.until(() => s.field("c.json")?.value === '"context"', "the context file's text");
  s.save();
  await b.until(() => s.puts.length, "saved");
  assert.deepEqual([s.puts[0].path, s.puts[0].content, s.puts[0].expectedSha256], ["c.json", '"context"', ""]);
});

const chatGone = run(async (s, b) => {
  s.put("A:a.json", '"one"');
  await s.mount();
  await s.open("a.json");
  await s.edit("a.json", '"mine"');
  b.w.localStorage.setItem("cbase-artifact-draft:A:other.json", "{}");
  b.w.localStorage.setItem("cbase-artifact-draft:B:a.json", "{}");
  b.M.chatDeleted("A");
  await s.unmount();
  assert.deepEqual(s.kept(), ["cbase-artifact-draft:B:a.json"]);
});

test("(1) a failed reading is no content", () => unreadable());
test("(1) a failed reading leaves the remembered text", () => unreadableWithDraft());
test("(1) the same in the folder view", () => unreadableInFolder());
test("(2) the text of a deleted file is offered (chat)", () => lost());
test("(2) the text of a deleted file is offered (folder view)", () => lostInFolder());
test("(3) a deleted chat takes its texts along", () => chatGone());
test("(3) a deleted folder too", () => {
  for (const f of ["chat/ChatListPane.tsx", "ArchiveView.tsx"]) {
    assert.match(fs.readFileSync(new URL(`../src/components/${f}`, import.meta.url), "utf8"), /forgetArtifactDrafts\(`folder\/\$\{(?:folder|o)\.id\}`\);/, f);
  }
});

test("counter-tests: each sabotage is caught", async () => {
  const green = [];
  for (const [name, check, replace] of [
    ["the error is the content (chat)", unreadable, { [PANE]: [["setArtifactReading(failedReading(e));", '{ setArtifactContent({ ...artifact, offset: 0, nextOffset: null, truncated: false, encoding: "utf8", content: String(e) }); setArtifactReading("idle"); }']] }],
    ["the error is the content, with a draft", unreadableWithDraft, { [PANE]: [["setArtifactReading(failedReading(e));", '{ setArtifactContent({ ...artifact, offset: 0, nextOffset: null, truncated: false, encoding: "utf8", content: String(e) }); setArtifactReading("idle"); }']] }],
    ["the older version is offered after a failed reading", unreadableWithDraft, { [MODAL]: [["const theirs = !failed ? editable : null;", "const theirs = editable;"]] }],
    ["the error is the content (folder)", unreadableInFolder, { [FOLDER]: [["if (isOpen()) setReading(failedReading(e));", 'if (isOpen()) { setOpenContent({ ...file, offset: 0, nextOffset: null, truncated: false, encoding: "utf8", content: String(e) }); setReading("idle"); }']] }],
    ["an unread list is empty", unreadableInFolder, { [FOLDER]: [["artifacts = artifactsRead.value;", "artifacts = artifactsRead.value ?? [];"]] }],
    ["the lost text is not offered (chat)", lost, { [UNSAVED]: [["if (!missing.length) return null;", "return null;"]] }],
    ["the lost text is not taken up", lost, { [MODAL]: [["failed?.missing && !base && draftId", "!base && false && draftId"]] }],
    ["the lost text comes back with LF", lost, { [MODAL]: [['ending: kept.crlf ? "\\r\\n" : "\\n"', 'ending: "\\n"']] }],
    ["the lost context file is not offered", lostInFolder, { [FOLDER]: [["owners={[{ id: `folder/${folder.id}` }]}", "owners={[]}"]] }],
    ["the deleted chat's texts stay", chatGone, { [TABS]: [["  forgetArtifactDrafts(chatId);\n", ""]] }],
    ["the closing editor writes it back", chatGone, { [DRAFTS]: [["draft && !gone.has(ownerOf(id))", "draft"]] }],
  ]) {
    try { await check(replace); green.push(name); } catch (e) { if (/anchor not exactly once|Build failed/.test(String(e))) throw e; }
  }
  assert.deepEqual(green, [], "these sabotages stayed green");
});
