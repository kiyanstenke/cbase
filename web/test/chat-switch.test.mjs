// What was started in a chat stays with that chat, and what fails is said there (fixtures/chat-bench.mjs, the real ChatPane). The test
// holds an answer back, switches to the other chat and lets the answer come then:
//   (1) attachments and pasted text; a click on the open chat's own row keeps them
//   (2) a failed send: text, attachments and error go back to the chat it was sent from; what was typed there since stays
//   (3) a slash command that fails says so and stays in the field; /clear clears only its own chat
//   (4) an approval: a decision that did not arrive brings the card back with its reason; one nobody waited for is not shown as made
//   (5) a queued message whose removal failed stays in the queue; one that was just taken in does not come back
//   (6) a step skipped on an outdated strip is refused, and the strip shows where the workflow stands
//   (7) a chat that could not be created: the error is visible in the empty view
//   (8) an error in the middle of a reply: the text after it does not run into the error row
// Counter-tests: each sabotage (in memory) is caught by its check. Never hand a DOM element to `assert.equal`: its diff walks the page.
//
// Run:  node --test web/test/chat-switch.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { AROUND, BUBBLES, FILES, PANE, cases, down, held, request, run, workflow } from "./fixtures/chat-bench.mjs";

const meta = (name) => ({ name, file: `1-${name}`, size: 1, mime: "text/plain" });
const LS = "cbase-draft:";

const attachments = run(async (s, b) => {
  const first = held();
  b.on("POST", /^\/api\/chats\/(\w+)\/attachments\?name=(.*)$/, async (m) => { if (m[2] === "late.txt") await first.promise; return meta(m[2]); });
  await s.go("A");
  s.attach("quick.txt");
  await b.until(() => s.waiting().length === 1, "the attachment");
  s.attach("late.txt");
  await b.until(() => s.posts(/A\/attachments/).length === 2, "the upload");
  await s.go("B");
  assert.deepEqual(s.waiting(), [], "A's attachment waits in B");
  assert.ok(!b.doc.querySelector('form input[type="file"]').disabled, "B's field is not uploading");
  first.give();
  await b.settle();
  assert.deepEqual(s.waiting(), [], "A's upload landed in B");
  await s.go("A");
  assert.equal(s.waiting().length, 2, "both wait in A");
  await s.go("A"); // a click on the open chat's own row
  assert.equal(s.waiting().length, 2, "still there after a click on the open chat");
});

const failedUpload = run(async (s, b) => {
  const answer = held();
  b.on("POST", /^\/api\/chats\/A\/attachments/, async () => { await answer.promise; return down; });
  await s.go("A");
  s.attach("a.txt");
  await b.until(() => s.posts(/A\/attachments/).length === 1, "the upload");
  await s.go("B");
  answer.give();
  await b.settle();
  assert.doesNotMatch(s.column(), /Upload failed/, "A's error stands in B");
  await s.go("A");
  await b.until(() => /Upload failed: container is starting/.test(s.column()), "the error in A");
});

const failedSend = run(async (s, b) => {
  const answer = held();
  b.on("POST", /^\/api\/chats\/A\/attachments/, () => meta("a.txt"));
  b.on("POST", /^\/api\/chats\/A\/message$/, async () => { await answer.promise; return down; });
  await s.go("A");
  s.attach("a.txt");
  await b.until(() => s.waiting().length === 1, "the attachment");
  await s.send("for A only");
  await b.until(() => s.posts(/A\/message/).length === 1, "the message");
  await s.go("B");
  b.type(s.field(), "typed in B");
  answer.give();
  await b.settle();
  assert.equal(s.field().value, "typed in B");
  assert.deepEqual(s.waiting(), [], "A's attachment came back into B");
  assert.doesNotMatch(s.column(), /container is starting/, "A's error stands in B");
  await s.go("A");
  await b.until(() => s.field().value === "for A only", "the text back in A");
  assert.equal(s.waiting().length, 1);
  await b.until(() => /container is starting/.test(s.column()), "the error in A");
});

const failedSendTyped = run(async (s, b) => {
  const answer = held();
  b.on("POST", /^\/api\/chats\/A\/message$/, async () => { await answer.promise; return down; });
  await s.go("A");
  await s.send("the first");
  await b.until(() => s.posts(/A\/message/).length === 1 && s.field().value === "", "the message");
  b.type(s.field(), "the second");
  answer.give();
  await b.until(() => /container is starting/.test(s.column()), "the error");
  assert.equal(s.field().value, "the first\n\nthe second", "neither text is lost");
});

const slashError = run(async (s, b) => {
  b.on("POST", /^\/api\/chats\/A\/clear$/, () => ({ status: 409, json: { error: "a workflow is running" } }));
  await s.go("A");
  await s.send("/clear");
  await b.until(() => /a workflow is running/.test(s.column()), "the error");
  assert.equal(s.field().value, "/clear", "the command stays");
});

const slashSwitch = run(async (s, b) => {
  const answer = held();
  b.on("POST", /^\/api\/chats\/A\/clear$/, async () => { await answer.promise; return { ok: true, at: 5 }; });
  await s.go("A");
  await s.send("/clear");
  await b.until(() => s.posts(/A\/clear/).length === 1, "the command");
  await s.go("B");
  b.type(s.field(), "typed in B");
  answer.give();
  await b.settle();
  assert.doesNotMatch(s.column(), /Chat cleared/, "B looks cleared");
  assert.equal(s.field().value, "typed in B", "A's command emptied B's field");
  assert.equal(b.w.localStorage.getItem(`${LS}A`), null, "the command that ran is no draft any more");
});

const approvalLost = run(async (s, b) => {
  b.on("POST", /^\/api\/chats\/A\/permission-decision$/, () => down);
  await s.go("A", { running: true, approvals: [request("r1", "rm something")] });
  s.harness("A", "permission_request", request("r1", "rm something"));
  b.click(await b.until(() => b.button("Allow"), "the card"));
  await b.until(() => /container is starting/.test(s.column()), "the reason");
  assert.ok(b.button("Allow"), "the agent still waits, the card is back");
  assert.doesNotMatch(s.column(), /Approved/, "nobody approved anything");
});

const approvalGone = run(async (s, b) => {
  b.on("POST", /^\/api\/chats\/A\/permission-decision$/, () => ({ ok: false }));
  await s.go("A", { running: true, approvals: [request("r1", "rm something")] });
  s.harness("A", "permission_request", request("r1", "rm something"));
  b.click(await b.until(() => b.button("Allow"), "the card"));
  await b.until(() => s.posts(/permission-decision/).length === 1, "the decision");
  await b.settle();
  assert.doesNotMatch(s.column(), /Approved/, "the decision reached nobody");
});

const queue = run(async (s, b) => {
  const queued = [{ id: "q1", text: "one" }, { id: "q2", text: "two" }];
  const rows = () => [...b.doc.querySelectorAll('button[title="Dismiss"]')];
  b.on("DELETE", /^\/api\/chats\/A\/message\/queue\/q1$/, () => down);
  b.on("DELETE", /^\/api\/chats\/A\/message\/queue\/q2$/, () => ({ status: 404, json: { error: "no queued message" } }));
  await s.go("A", { running: true, queued });
  await b.until(() => rows().length === 2, "the queue");
  b.click(rows()[0]);
  await b.until(() => /container is starting/.test(s.column()), "the reason");
  b.click(rows()[1]);
  await b.until(() => rows().length === 1, "a row fades out before it goes");
  assert.match(rows()[0].parentElement.textContent, /one/, "the first still waits at the server, its row came back; the second was taken in at that very moment");
  assert.doesNotMatch(s.column(), /no queued message/);
});

const outdatedStrip = run(async (s, b) => {
  const now = workflow({ step: 2, nodeTitle: "Approve", status: "waiting", pending: "review", updatedAt: 20 });
  b.on("POST", /^\/api\/chats\/A\/workflow\/skip$/, () => ({ status: 409, json: { error: "The workflow has moved on in the meantime. Nothing was changed.", run: now } }));
  await s.go("A", { workflow: workflow() });
  b.click(await b.until(() => b.button("Skip"), "the strip"));
  await b.until(() => /has moved on/.test(s.column()), "the refusal");
  assert.deepEqual(s.posts(/workflow\/skip/)[0].body, { seen: { id: "run1", step: 1, status: "running", pending: "" } }, "the click names what stood there");
  assert.match(s.text(), /Approve/, "the strip shows where the workflow stands");
});

const notCreated = run(async (s, b) => {
  b.on("POST", /^\/api\/chats$/, () => down);
  await s.send("hello");
  await b.until(() => /container is starting/.test(s.column()), "the reason");
  assert.equal(s.field().value, "hello");
});

const errorInReply = run(async (s, b) => {
  b.on("POST", /^\/api\/chats\/A\/stop$/, () => down);
  await s.go("A", { running: true });
  s.harness("A", "run_started");
  s.delta("A", "The reply begins");
  b.click(await b.until(() => b.doc.querySelector('form button[title="Stop generation"]'), "the stop button"));
  await b.until(() => /container is starting/.test(s.column()), "the error");
  s.delta("A", " and goes on.");
  s.harness("A", "run_done");
  await b.settle();
  const error = [...b.doc.querySelectorAll("[data-contain]")].find((e) => /container is starting/.test(e.textContent));
  assert.doesNotMatch(error.textContent, /goes on/, "the text ran into the error row");
  assert.match(s.column(), /The reply begins.*container is starting.*and goes on\./s);
});

cases(test, assert, {
  "(1) uploads belong to the chat they were started in": [attachments, { [FILES]: [["        setFilesOf(chatId, (prev) => [...prev, att]);\n      }", "        setFiles((prev) => [...prev, att]);\n      }"]] }],
  "(1) … and so does their error": [failedUpload, { [PANE]: [["if (activeIdRef.current === id) addError(text);", "if (id !== undefined) addError(text);"]] }],
  "(2) a failed send goes back to its chat": [failedSend, { [PANE]: [["changeText(from.id, (cur) => (cur.trim() && back", "changeText(activeIdRef.current, (cur) => (cur.trim() && back"]] }],
  "(2) … and what was typed since stays": [failedSendTyped, { [PANE]: [["(cur.trim() && back ? `${back}\\n\\n${cur}` : cur || back)", "(cur || back)"]] }],
  "(3) a slash command that fails says so and stays": [slashError, { [PANE]: [["catch (e) { addErrorTo(from.id, String((e as Error).message)); return; } // the command stays in the field", "catch (e) { console.error(e); return; }"]] }],
  "(3) /clear clears only its own chat": [slashSwitch, { [PANE]: [["if (activeIdRef.current === id) applyClear(r.at);", "applyClear(r.at);"]] }],
  "(3) … and empties only its own field": [slashSwitch, { [PANE]: [["if (from.here()) { composerRef.current?.clear(); draft.erase(); }", "composerRef.current?.clear(); draft.erase();"]] }],
  "(4) a decision that did not arrive brings the card back": [approvalLost, { [AROUND]: [["if (request) setPermReqs((prev) => (prev.some((r) => r.requestId === requestId) ? prev : [...prev, request]));", ""]] }],
  "(4) a decision nobody waited for is not shown as made": [approvalGone, { [AROUND]: [["if (r?.ok === false && activeIdRef.current === id) { undo(); catchUp(id); }", ""]] }],
  "(5) a removal from the queue that failed is said and undone": [queue, { [PANE]: [["if (row && activeIdRef.current === id) setQueued(", "if (!row) setQueued("]] }],
  "(6) a click on an outdated workflow strip changes nothing and shows the present step": [outdatedStrip, { [AROUND]: [["if (now !== undefined && activeIdRef.current === id) applyWfRun(now);", ""]] }],
  "(7) a chat that could not be created says why": [notCreated, { [PANE]: [["const empty = !firstInFlight && !bubbles.length && (!activeId ||", "const empty = !firstInFlight && (!activeId || !bubbles.length) && (!activeId ||"]] }],
  "(8) an error in the middle of a reply does not swallow the rest of it": [errorInReply, { [PANE]: [["    streamRef.current = { ...streamRef.current, open: false }; // the error row closes the running reply; text after it begins a new one\n", ""]], [BUBBLES]: [["  return [...withoutOpen(bubbles), {", "  return [...bubbles, {"], ["|| onlyError(bubbles[i])) return [...bubbles,", ") return [...bubbles,"]] }],
});
