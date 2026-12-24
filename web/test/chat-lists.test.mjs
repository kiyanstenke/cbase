// The lists beside an open chat say what was read, not more (fixtures/chat-bench.mjs, the real ChatPane):
//   (1) artifacts: a list that could not be read is not an empty one — the reason stands there with "Try again"; while it is on the way
//       nothing is claimed; leaving and coming back asks again; a list read once stays when a later read fails
//   (2) chats and folders: of two answers under way the newer question's counts, in whichever order they arrive; an answer that
//       comes first is shown even though a newer question is open (and may fail)
//   (3) a change made on the spot while the list is on its way (a title from the event stream) is not undone by its answer
// Counter-tests: each sabotage (in memory) is caught by its check.
//
// Run:  node --test web/test/chat-lists.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { CACHE, PANE, cases, down, held, run } from "./fixtures/chat-bench.mjs";

const NEWEST = "lib/newest.ts", LISTS = "components/chat/chatLists.ts";
const NONE = /No artifacts yet/;
const file = { path: "plan.md", name: "plan.md", mime: "text/markdown", size: 5, createdAt: 1, modifiedAt: 1, sha256: "s1", chatId: "A", chatTitle: "Chat A", own: true };
const showArtifacts = async (b) => { const open = await b.until(() => b.button("Artifacts"), "the bar"); if (open.getAttribute("aria-pressed") !== "true") b.click(open); };

const artifacts = run(async (s, b) => {
  const first = held();
  let answer = () => first.promise;
  b.on("GET", /^\/api\/chats\/A\/artifacts$/, () => answer());
  await s.go("A");
  await showArtifacts(b);
  await b.until(() => b.doc.querySelector('[aria-label="Upload files as artifacts"]'), "the section");
  await b.settle();
  assert.ok(!NONE.test(s.text()), "on the way: nothing is claimed");
  first.give(down);
  const notice = () => b.doc.querySelector('[data-unread="artifacts"]');
  await b.until(notice, "the reason");
  assert.match(notice().textContent, /container is starting/);
  assert.ok(!NONE.test(s.text()), "a failed read is no empty list");
  answer = () => [file];
  b.click([...notice().querySelectorAll("button")][0]);
  await b.until(() => /plan\.md/.test(s.text()) && !notice(), "the list after another try");
  answer = () => down;
  s.harness("A", "artifact_changed", { op: "write", artifact: {} });
  await b.settle();
  assert.ok(/plan\.md/.test(s.text()) && !notice(), "a list read once stays");
});

const cameBack = run(async (s, b) => {
  let answer = () => down;
  b.on("GET", /^\/api\/chats\/A\/artifacts$/, () => answer());
  await s.go("A");
  await showArtifacts(b);
  await b.until(() => b.doc.querySelector('[data-unread="artifacts"]'), "the reason");
  await s.go("B");
  await b.until(() => NONE.test(s.text()), "B has none, and says so");
  const again = held();
  answer = () => again.promise;
  await s.go("A");
  await b.settle();
  assert.ok(!NONE.test(s.text()), "back in A: still not read");
  again.give([file]);
  await b.until(() => /plan\.md/.test(s.text()), "asked again");
});

const row = (id, title) => ({ id, workspaceId: "w1", projectId: null, folderId: null, title, model: "claude-opus-5-6", permissionMode: "default", effort: "medium", provider: "claude", contextTokens: 0, goal: "",
  contextSummary: "", claudeSessionId: null, pinned: false, createdAt: 1, updatedAt: 1 });
const overtaken = run(async (s, b) => {
  const answers = [];
  const hold = (path) => b.on("GET", path, () => { const h = held(); answers.push(h); return h.promise; });
  hold(/^\/api\/chats\?/);
  const focus = async () => { const n = answers.length; b.w.dispatchEvent(new b.w.Event("focus")); await b.until(() => answers.length === n + 1, "the question"); };
  await focus(); await focus();
  answers[1].give([row("A", "New name"), row("C", "Third chat")]);
  await b.until(() => /New name/.test(s.text()), "the newer answer");
  answers[0].give([row("A", "Old name")]);
  await b.settle();
  assert.ok(/New name/.test(s.text()) && /Third chat/.test(s.text()) && !/Old name/.test(s.text()), "the older answer came last and changes nothing");
  // The other way round, and the newer one fails: what arrived is shown.
  await focus(); await focus();
  answers[2].give([row("A", "Later name")]);
  await b.until(() => /Later name/.test(s.text()), "an answer is shown while a newer question is open");
  answers[3].give(down);
  await b.settle();
  assert.match(s.text(), /Later name/);
});
// A change made on the spot while the list is on its way: the answer does not know it yet.
const changedMeanwhile = run(async (s, b) => {
  let answer = null;
  b.on("GET", /^\/api\/chats\?/, () => { answer = held(); return answer.promise; });
  await s.go("A");
  for (const change of [
    () => b.stream("/api/events").emit({ type: "chat_title", chatId: "B", title: "Fresh title" }),
    () => s.harness("A", "title", { title: "Fresh title" }),
  ]) {
    answer = null;
    b.w.dispatchEvent(new b.w.Event("focus"));
    await b.until(() => answer, "the question");
    change();
    await b.until(() => /Fresh title/.test(s.text()), "the title at once");
    answer.give([row("A", "Chat A"), row("B", "Chat B"), row("C", "Third chat")]);
    await b.until(() => /Third chat/.test(s.text()), "the answer");
    assert.match(s.text(), /Fresh title/, "the older list does not bring the old title back");
    // The next question is asked after the change: its answer counts as it is.
    answer = null;
    b.w.dispatchEvent(new b.w.Event("focus"));
    await b.until(() => answer, "the next question");
    answer.give([row("A", "Chat A"), row("B", "Chat B")]);
    await b.until(() => !/Third chat/.test(s.text()), "the next answer");
    assert.ok(!/Fresh title/.test(s.text()));
  }
});
const artifactsOvertaken = run(async (s, b) => {
  const answers = [];
  await s.go("A");
  await showArtifacts(b);
  await b.settle();
  b.on("GET", /^\/api\/chats\/A\/artifacts$/, () => { const h = held(); answers.push(h); return h.promise; });
  for (let i = 1; i <= 2; i++) { s.harness("A", "artifact_changed", { op: "write", artifact: {} }); await b.until(() => answers.length === i, "the question"); }
  answers[1].give([file, { ...file, path: "two.md", name: "two.md" }]);
  await b.until(() => /two\.md/.test(s.text()), "the newer answer");
  answers[0].give([file]);
  await b.settle();
  assert.match(s.text(), /two\.md/, "the older answer came last and changes nothing");
});
const foldersOvertaken = run(async (s, b) => {
  const answers = [];
  b.on("GET", /^\/api\/chat-folders\?/, () => { const h = held(); answers.push(h); return h.promise; });
  const folder = (name) => ({ id: "f1", workspaceId: "w1", projectId: null, name, position: 0, createdAt: 1 });
  for (let i = 1; i <= 2; i++) { b.w.dispatchEvent(new b.w.Event("focus")); await b.until(() => answers.length === i, "the question"); }
  answers[1].give([folder("New folder")]);
  await b.until(() => /New folder/.test(s.text()), "the newer answer");
  answers[0].give([folder("Old folder")]);
  await b.settle();
  assert.ok(/New folder/.test(s.text()) && !/Old folder/.test(s.text()));
});

cases(test, assert, {
  "(1) an artifact list that could not be read is not an empty one": [artifacts, { [PANE]: [["?.artifacts) setArtifactsUnread(String(", "?.artifacts) setArtifactsUnread(null); if (false) setArtifactsUnread(String("]] }],
  "(1) … and claims nothing while it is on the way": [artifacts, { [PANE]: [["setArtifacts([]); setArtifactsUnread(\"\");", "setArtifacts([]); setArtifactsUnread(null);"]] }],
  "(1) … nor after coming back to the chat": [cameBack, { [CACHE]: [["bubbles: bs, chat, artifacts: null });", "bubbles: bs, chat, artifacts: [] });"]] }],
  "(2) the newer question's answer counts for the chats": [overtaken, { [NEWEST]: [["if (own < shown) return false;", ""]] }],
  "(2) … also when only the older one arrives": [overtaken, { [NEWEST]: [["own < shown", "own < asked"]] }],
  "(2) … and for a chat's artifacts": [artifactsOvertaken, { [PANE]: [["if (!applies()) return list;", ""]] }],
  "(3) a title that arrives while the list is on its way stays": [changedMeanwhile, { [LISTS]: [["finally { list = changed(list); }", "finally { changed(list); }"]] }],
  "(3) … and is made once, not to every later list": [changedMeanwhile, { [NEWEST]: [["open.delete(changes); return", "return"], ["      const changes: ((value: T) => T)[] = [];\n", "      const changes: ((value: T) => T)[] = [...open].flat();\n"]] }],
  "(2) … and for the folders": [foldersOvertaken, { [LISTS]: [["if (applies()) put(wsId, (l) => ({ ...l, folders", "applies(); put(wsId, (l) => ({ ...l, folders"]] }],
});
