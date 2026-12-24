// The lists beside an open chat say what was read, not more (fixtures/chat-bench.mjs, the real ChatPane):
//   (1) artifacts: a list that could not be read is not an empty one — the reason stands there with "Try again"; while it is on the way
//       nothing is claimed; leaving and coming back asks again; a list read once stays when a later read fails
// Counter-tests: each sabotage (in memory) is caught by its check.
//
// Run:  node --test web/test/chat-lists.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { CACHE, PANE, cases, down, held, run } from "./fixtures/chat-bench.mjs";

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
  const notice = () => b.doc.querySelector("[data-artifacts-unread]");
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
  await b.until(() => b.doc.querySelector("[data-artifacts-unread]"), "the reason");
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

cases(test, assert, {
  "(1) an artifact list that could not be read is not an empty one": [artifacts, { [PANE]: [["?.artifacts) setArtifactsUnread(String(", "?.artifacts) setArtifactsUnread(null); if (false) setArtifactsUnread(String("]] }],
  "(1) … and claims nothing while it is on the way": [artifacts, { [PANE]: [["setArtifacts([]); setArtifactsUnread(\"\");", "setArtifacts([]); setArtifactsUnread(null);"]] }],
  "(1) … nor after coming back to the chat": [cameBack, { [CACHE]: [["bubbles: bs, chat, artifacts: null });", "bubbles: bs, chat, artifacts: [] });"]] }],
});
