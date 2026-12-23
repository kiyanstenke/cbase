// An artifact's unsaved text belongs to its FILE. The REAL ChatPane and ChatFolderView run in jsdom (fixtures/artifact-bench.mjs) with
// JSON artifacts (a plain text field); the test holds answers back to decide their order.
//   (1) line endings: a CRLF file is not "unsaved" on opening and is saved with CRLF
//   (2) A clicked, then B, A's answer last: B shows B — in the chat and in the folder view
//   (3) a file of the same name in a neighbour chat is another file: the question comes, "Cancel" keeps the text
//   (4) the agent deletes the file while unsaved text stands there: the text stays, the row says so, saving creates it; without unsaved
//       text the window goes as before
//   (5) the agent overwrites it: nothing goes over its version by itself (⌘S sends nothing); it can be read; "Keep mine" saves on the
//       version just seen, "Reload" takes it — also when the change only shows as a 409 of the save
//   (6) a reload of the page brings the text back, onto a file changed meanwhile with the choice; discarded or saved it stays gone; it
//       never lands in another file; the last keystrokes before the page goes are in it
// Counter-tests: each sabotage (in memory) is caught by its check.
//
// Run:  node --test web/test/artifact-editor.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { held } from "./fixtures/component-bench.mjs";
import { FOLDER, MODAL, PANE, run } from "./fixtures/artifact-bench.mjs";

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
  assert.equal(s.puts[0].keepLineEndings, true, "in a file with mixed endings the server keeps those of untouched lines");
  await b.until(() => !/unsaved/.test(s.text()), "saved");
  await b.settle();
  assert.equal(s.field("a.json").value, '{\n  "x": 2\n}\n');
  assert.equal(b.doc.querySelector("[data-artifact-stale]"), null, "the own save is no change elsewhere");
});

const lineEndingsInFolder = run(async (s, b) => {
  s.put("A:a.json", '"one"');
  s.folder();
  await s.open("a.json");
  await s.edit("a.json", '"two"');
  s.save();
  await b.until(() => s.puts.length, "the save");
  assert.equal(s.puts[0].keepLineEndings, true);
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
  s.folder();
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

// The timer of the draft never fires here: only the page's going can have written it.
const NO_TIMER = ["setTimeout(flushDraft, 300)", "setTimeout(flushDraft, 1e9)"];
const pageGoes = (sabotage) => run(async (s, b) => {
  s.put("A:a.json", '"one"');
  await s.mount();
  await s.open("a.json");
  await s.edit("a.json", '"the last words"');
  assert.deepEqual(s.kept(), []);
  b.w.dispatchEvent(new b.w.Event("pagehide"));
  assert.equal(JSON.parse(b.w.localStorage.getItem("cbase-artifact-draft:A:a.json"))?.content, '"the last words"');
})({ [MODAL]: [NO_TIMER, ...(sabotage ?? [])] });

test("(1) CRLF stays CRLF", () => lineEndings());
test("(1) the folder view asks to keep the line endings too", () => lineEndingsInFolder());
test("(2) A clicked, then B: B shows B (chat)", () => order());
test("(2) A clicked, then B: B shows B (folder view)", () => orderInFolder());
test("(3) the same name in a neighbour chat asks", () => neighbour());
test("(4) deleted elsewhere: unsaved text stays", () => gone());
test("(5) overwritten elsewhere: the human chooses", () => overwritten());
test("(6) a reload brings the unsaved text back", () => reload());
test("(6) the page goes: the last keystrokes are remembered", () => pageGoes());

test("counter-tests: each sabotage is caught", async () => {
  const green = [];
  for (const [name, check, replace] of [
    ["LF written over CRLF", lineEndings, { [MODAL]: [["write(withLineEnding(text, current.ending),", "write(text,"]] }],
    ["any answer is taken (chat)", order, { [PANE]: [["if (isOpen() && (!reload || artifactSelectedRef.current?.sha256 === content.sha256)) { setArtifactContent(content);", "{ setArtifactContent(content);"]] }],
    ["any answer is taken (folder)", orderInFolder, { [FOLDER]: [["if (isOpen()) { setOpenContent(content);", "{ setOpenContent(content);"]] }],
    ["the path names the file", neighbour, { [MODAL]: [["artifactKey(next) === open.key", "next.path === open.path"]] }],
    ["a deleted file closes the editor", gone, { [PANE]: [["const keep = unsavedArtifact.current?.key === artifactKey(open);", "const keep = false;"]] }],
    ["created with the old checksum", gone, { [MODAL]: [['goneRef.current ? "" : current.sha', "current.sha"]] }],
    ["mixed endings lost (chat)", lineEndings, { [PANE]: [["expectedSha256, keepLineEndings: true", "expectedSha256"]] }],
    ["mixed endings lost (folder)", lineEndingsInFolder, { [FOLDER]: [["expectedSha256, keepLineEndings: true", "expectedSha256"]] }],
    ["the 409 brings no choice", overwritten, { [PANE]: [["if (e?.httpStatus === 409) loadArtifacts(chatId).catch(console.error); throw e;", "throw e;"]] }],
    ["the text is not remembered", reload, { [MODAL]: [["if (p) writeArtifactDraft(p.id, p.draft);", ""]] }],
    ["discarding does not forget it", reload, { [MODAL]: [["if (ok) { open.forget(); unsavedArtifact.current = null; }", "if (ok) unsavedArtifact.current = null;"]] }],
    ["a remembered text goes over a changed file", reload, { [MODAL]: [["sha: m.inquiry ? kept.sha : content.sha256", "sha: content.sha256"]] }],
    ["the page's going writes nothing", (r) => pageGoes(r), [['window.addEventListener("pagehide", flushDraft);', ""]]],
  ]) {
    try { await check(replace); green.push(name); } catch (e) { if (/anchor not exactly once|Build failed/.test(String(e))) throw e; }
  }
  assert.deepEqual(green, [], "these sabotages stayed green");
});
