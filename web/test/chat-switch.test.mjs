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
//   (9) a chat without a message stands in no list: its text, quotes, files and errors belong to the draft it came from, and the next
//       message of that draft goes into the same chat, where its files lie
//   (10) quotes stay with their chat; for a deleted chat nothing is kept
//   (12) a message sent again after a failure keeps its id, so the server can tell a lost answer from a second message
//   (11) a change to a chat that failed is said: a picker's in its history, the list's as a message, a goal comes back
// Counter-tests: each sabotage (in memory) is caught by its check. Never hand a DOM element to `assert.equal`: its diff walks the page.
//
// Run:  node --test web/test/chat-switch.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { AROUND, BUBBLES, FILES, PANE, PLACES, TOLD, cases, down, held, request, run, workflow } from "./fixtures/chat-bench.mjs";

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
  await b.until(() => /Upload failed: a\.txt \(container is starting\)/.test(s.column()), "the error in A");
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
  const now = workflow({ step: 2, nodeTitle: "Approve", status: "waiting", pending: "review", updatedAt: 5 }); // the server's clock was set back
  b.on("POST", /^\/api\/chats\/A\/workflow\/skip$/, () => ({ status: 409, json: { error: "The workflow has moved on in the meantime. Nothing was changed.", run: now } }));
  await s.go("A", { workflow: workflow() });
  b.click(await b.until(() => b.button("Skip"), "the strip"));
  await b.until(() => /has moved on/.test(s.column()), "the refusal");
  assert.deepEqual(s.posts(/workflow\/skip/)[0].body, { seen: { id: "run1", step: 1, status: "running", pending: "", nodeId: "n1" } }, "the click names what stood there");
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

// ── (9) the draft and the chat it has created ──
const NEW = "0c0c";
const fresh = { id: NEW, workspaceId: "w1", title: "New", model: "claude-opus-5-6", provider: "claude", permissionMode: "", contextTokens: 0, goal: "", createdAt: 5, updatedAt: 5 };
/** The server creates one empty chat; its stream says "connected" once it stands. */
const creating = (s, b, answer = () => fresh) => {
  s.rows[NEW] = [];
  b.on("POST", /^\/api\/chats$/, answer);
  b.on("PATCH", /^\/api\/chats\/0c0c$/, (m, body) => ({ ...fresh, ...body }));
  b.on("GET", /^\/api\/chats\/0c0c$/, () => fresh);
  b.on("POST", /^\/api\/chats\/0c0c\/attachments\?name=(.*)$/, (m) => meta(m[1]));
};
const opened = async (s, b) => { await b.until(() => s.stream(NEW), "the new chat's stream"); s.connected(NEW); };
const draftAgain = async (s, b) => { b.click(await b.until(() => b.button("New chat"), "the row New chat")); await b.settle(); };

const firstMessage = run(async (s, b) => {
  const answer = held();
  let n = 0;
  creating(s, b);
  b.on("POST", /^\/api\/chats\/0c0c\/message$/, async () => { if (n++) return { ok: true }; await answer.promise; return down; });
  await s.send("my first message");
  await opened(s, b);
  await b.until(() => n === 1, "the message");
  await s.go("B");
  answer.give();
  await b.settle();
  assert.equal(s.field().value, "", "the text landed in B");
  assert.doesNotMatch(s.column(), /container is starting/, "its error stands in B");
  assert.equal(b.w.localStorage.getItem(`${LS}${NEW}`), null, "kept under a chat that stands in no list");
  await draftAgain(s, b);
  assert.equal(s.field().value, "my first message", "back in the draft");
  assert.match(s.column(), /container is starting/, "with the reason");
  await s.send("my first message");
  await opened(s, b);
  await b.until(() => n === 2, "the second try");
  assert.equal(b.calls.filter((c) => c.method === "POST" && c.path === "/api/chats").length, 1, "no second empty chat");
  await b.settle();
  b.type(s.field(), "typed in the new chat");
  await s.go("B");
  await draftAgain(s, b);
  assert.equal(s.field().value, "", "the message is there: from now on its text is the chat's");
});

const leftWhileCreating = run(async (s, b) => {
  const answer = held();
  creating(s, b, async () => { await answer.promise; return fresh; });
  b.on("POST", /^\/api\/chats\/0c0c\/message$/, () => down);
  await s.send("my first message");
  await b.until(() => s.posts(/^\/api\/chats$/).length === 1, "the creation");
  await s.go("B");
  answer.give();
  await b.until(() => s.posts(/0c0c\/message/).length === 1, "the message");
  await b.settle();
  assert.equal(s.field().value, "");
  await draftAgain(s, b);
  assert.equal(s.field().value, "my first message");
  assert.match(s.column(), /container is starting/);
});

const firstFile = run(async (s, b) => {
  creating(s, b);
  b.on("POST", /^\/api\/chats\/0c0c\/message$/, () => ({ ok: true }));
  s.attach("a.txt");
  await opened(s, b);
  await b.until(() => s.waiting().length === 1, "the file");
  await s.go("B");
  assert.deepEqual(s.waiting(), []);
  await draftAgain(s, b);
  assert.equal(s.waiting().length, 1, "the file waits at the draft");
  await s.send("look at it");
  await opened(s, b);
  await b.until(() => s.posts(/0c0c\/message/).length === 1, "the message into the chat the file lies in");
  assert.deepEqual(s.posts(/0c0c\/message/)[0].body.attachments.map((x) => x.file), ["1-a.txt"]);
  await b.settle();
  assert.deepEqual(s.waiting(), []);
});

// ── (12) only the answer was lost ──
const answerLost = run(async (s, b) => {
  let n = 0;
  b.on("POST", /^\/api\/chats\/A\/message$/, () => (n++ ? { ok: true, repeated: true, running: false } : down));
  await s.go("A");
  await s.send("only once");
  await b.until(() => s.field().value === "only once", "back in the field");
  await s.send("only once");
  await b.until(() => n === 2 && s.field().value === "", "sent again");
  await b.settle();
  const [first, again] = s.posts(/A\/message/).map((c) => c.body.sendId);
  assert.ok(first && first === again, `the same message, the same id: ${first} ${again}`);
  assert.ok(!b.doc.querySelector('form button[title="Stop generation"]'), "its turn is over: nothing runs");
  await s.send("only once");
  await b.until(() => n === 3, "the third");
  assert.notEqual(s.posts(/A\/message/)[2].body.sendId, again, "the same words on purpose are a new message");
});

// ── (10) quotes, a deleted chat ──
const quoteFrom = async (s, b) => {
  const text = [...b.doc.querySelectorAll("[data-contain] *")].find((e) => !e.children.length && /question in/.test(e.textContent));
  b.w.Range.prototype.getBoundingClientRect = () => ({ top: 10, left: 10, width: 50, height: 10, right: 60, bottom: 20 });
  const range = b.doc.createRange();
  range.selectNodeContents(text);
  b.w.getSelection().removeAllRanges();
  b.w.getSelection().addRange(range);
  text.dispatchEvent(new b.w.MouseEvent("mouseup", { bubbles: true }));
  b.click(await b.until(() => b.button("Reply"), "the selection menu"));
  await b.until(() => quoted(b), "the mark at the field");
};
const quoted = (b) => !!b.doc.querySelector('[aria-label="Remove all annotations"]');

const quotes = run(async (s, b) => {
  const answer = held();
  b.on("POST", /^\/api\/chats\/A\/message$/, async () => { await answer.promise; return down; });
  await s.go("A");
  await quoteFrom(s, b);
  await s.go("B");
  assert.ok(!quoted(b), "A's quote waits in B");
  await s.go("A");
  assert.ok(quoted(b), "a switch lost the quote");
  await s.send("about this");
  await b.until(() => s.posts(/A\/message/).length === 1, "the message");
  assert.ok(!quoted(b), "sent along");
  await s.go("B");
  answer.give();
  await b.settle();
  await s.go("A");
  assert.ok(quoted(b), "the failed send gives it back");
  assert.equal(s.field().value, "about this");
});

const drafts = run(async (s, b) => {
  const gone = (id) => b.w.dispatchEvent(new b.w.CustomEvent("cbase-chats-deleted", { detail: [id] }));
  b.on("POST", /^\/api\/chats\/B\/attachments\?name=(.*)$/, (m) => meta(m[1]));
  await s.go("B");
  b.type(s.field(), "left in B");
  s.attach("b.txt");
  await b.until(() => s.waiting().length === 1, "the attachment");
  await s.go("A");
  b.type(s.field(), "left in A");
  await b.settle();
  gone("B");
  assert.equal(b.w.localStorage.getItem(`${LS}B`), null, "the draft of a chat that is not open");
  assert.equal(s.field().value, "left in A", "the open one keeps its own");
  gone("A");
  await b.until(() => s.field().value === "", "the open chat's field");
  await b.settle();
  assert.equal(b.w.localStorage.getItem(`${LS}A`), null, "the draft of the open chat");
  await s.go("B"); // the list of this server still has it
  assert.equal(s.field().value, "");
  assert.deepEqual(s.waiting(), [], "its attachments");
});

const deleted = run(async (s, b) => {
  const answer = held();
  b.on("POST", /^\/api\/chats\/A\/message$/, async () => { await answer.promise; return down; });
  await s.go("A");
  await s.send("for A");
  await b.until(() => s.posts(/A\/message/).length === 1, "the message");
  b.w.dispatchEvent(new b.w.CustomEvent("cbase-chats-deleted", { detail: ["A"] }));
  await b.settle();
  answer.give();
  await b.settle();
  assert.equal(b.w.localStorage.getItem(`${LS}A`), null, "a draft for a chat that is gone");
  assert.doesNotMatch(s.column(), /container is starting/);
  assert.equal(s.field().value, "");
});

// ── (11) what fails is said ──
const pickers = run(async (s, b) => {
  b.on("PATCH", /^\/api\/chats\/A$/, () => down);
  b.on("POST", /^\/api\/chats\/A\/control$/, () => down);
  const said = () => s.column().split("container is starting").length - 1;
  await s.go("A", { running: true, goal: "ship it", queued: [{ id: "q1", text: "next" }] });
  b.click(await b.until(() => b.doc.querySelector('button[title="Delete goal"]'), "the goal's trash"));
  await b.until(() => said() === 1, "why the goal is still there");
  assert.match(s.text(), /ship it/, "it still applies");
  b.click(await b.until(() => b.button("Steer"), "Steer"));
  await b.until(() => said() === 2, "why nothing was steered");
});

const fromTheList = run(async (s, b) => {
  const said = [];
  globalThis.alert = b.w.alert = (text) => said.push(text);
  b.on("PATCH", /^\/api\/chats\/A$/, () => down);
  const row = await b.until(() => [...b.doc.querySelectorAll("span.block")].find((x) => x.textContent === "Chat A"), "the row");
  row.dispatchEvent(new b.w.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  b.click(await b.until(() => [...b.doc.querySelectorAll("button")].find((x) => /^Pin/.test(x.textContent.trim())), "the entry Pin"));
  await b.until(() => said.length === 1, "the message");
  assert.match(said[0], /container is starting/);
});

cases(test, assert, {
  "(1) uploads belong to the chat they were started in": [attachments, { [FILES]: [["        setFilesOf(chatId, (prev) => [...prev, att]);\n      }", "        setFiles((prev) => [...prev, att]);\n      }"]] }],
  "(1) … and so does their error": [failedUpload, { [PLACES]: [["if (keyOf(activeIdRef.current) === key) addError(text);", "if (key) addError(text);"]] }],
  "(2) a failed send goes back to its chat": [failedSend, { [PANE]: [["changeText(from, (cur) => (cur.trim() && back", "changeText(activeIdRef.current, (cur) => (cur.trim() && back"]] }],
  "(2) … and what was typed since stays": [failedSendTyped, { [PANE]: [["(cur.trim() && back ? `${back}\\n\\n${cur}` : cur || back)", "(cur || back)"]] }],
  "(3) a slash command that fails says so and stays": [slashError, { [PANE]: [["catch (e) { addErrorTo(from, String((e as Error).message)); return; } // the command stays in the field", "catch (e) { console.error(e); return; }"]] }],
  "(3) /clear clears only its own chat": [slashSwitch, { [PANE]: [["if (activeIdRef.current === id) applyClear(r.at);", "applyClear(r.at);"]] }],
  "(3) … and empties only its own field": [slashSwitch, { [PANE]: [["if (from.here()) { composerRef.current?.clear(); draft.erase(); }", "composerRef.current?.clear(); draft.erase();"]] }],
  "(4) a decision that did not arrive brings the card back": [approvalLost, { [AROUND]: [["if (activeIdRef.current === id) { undo(); decided(false); }", "undo();"]] }],
  "(4) a decision nobody waited for is not shown as made": [approvalGone, { [AROUND]: [["if (r?.ok === false) { undo(); catchUp(id); }", ""]] }],
  "(5) a removal from the queue that failed is said and undone": [queue, { [PANE]: [["if (row && activeIdRef.current === id) setQueued(", "if (!row) setQueued("]] }],
  "(6) a click on an outdated workflow strip changes nothing and shows the present step": [outdatedStrip, { [AROUND]: [["=== id) setWfRun(now);", "=== id) applyWfRun(now);"]] }],
  "(7) a chat that could not be created says why": [notCreated, { [PANE]: [["const empty = !firstInFlight && !bubbles.length && (!activeId ||", "const empty = !firstInFlight && (!activeId || !bubbles.length) && (!activeId ||"]] }],
  "(8) an error in the middle of a reply does not swallow the rest of it": [errorInReply, { [PANE]: [["    streamRef.current = { ...streamRef.current, open: false }; // the error row closes the running reply; text after it begins a new one\n", ""]], [BUBBLES]: [["  return [...withoutOpen(bubbles), {", "  return [...bubbles, {"], ["|| onlyError(bubbles[i])) return [...bubbles,", ") return [...bubbles,"]] }],
  "(9) a first message that failed goes back to the draft, and from there into the same chat": [firstMessage, { [PLACES]: [["unsent.current.set(chat.id, { chat, key, sending: false });", "void key;"]] }],
  "(9) … also if the draft was left while the chat was being created": [leftWhileCreating, { [PLACES]: [["(where.id ? keyOf(where.id) : where.key)", "draftKey(where.id ?? \"\")"]] }],
  "(9) … and a file attached before the first message": [firstFile, { [PLACES]: [["filesChat: activeId ?? waitingFor(heroKey)?.id ?? null,", "filesChat: activeId,"]] }],
  "(12) a message whose answer was lost is sent again with the same id": [answerLost, { [PLACES]: [["failedSends.current.get(key) ?? randomId()", "randomId()"]] }],
  "(12) … and does not leave the chat \"running\"": [answerLost, { [PANE]: [["(r?.parked || (r?.repeated && !r.running) || ","(r?.parked || "]] }],
  "(10) quotes stay with their chat": [quotes, { [PLACES]: [["quotes: quotesOf[keyOf(activeId)] ?? NONE,", "quotes: Object.values(quotesOf)[0] ?? NONE,"]] }],
  "(10) deleting a chat clears what was left in it": [drafts, { [PLACES]: [["    deleteDraft(key);\n", ""]] }],
  "(10) … the open one's field too": [drafts, { [PANE]: [["draft.erase(); // via the handle", "// via the handle"]] }],
  "(10) … and its attachments": [drafts, { [PANE]: [["chatDeleted(id); dropFiles(id);", "chatDeleted(id);"]] }],
  "(10) for a deleted chat nothing is kept": [deleted, { [PLACES]: [["    gone.current.add(key);\n", ""]] }],
  "(11) a goal that could not be removed comes back, and \"Steer\" says why it did not": [pickers, { [PANE]: [["setGoal(target, paused); // it still applies", "void paused; // it still applies"]] }],
  "(11) … a picker at the open chat too": [pickers, { [TOLD]: [["say(String((e as Error).message || e));", "void say;"]] }],
  "(11) a change from the list that failed is said": [fromTheList, { [TOLD]: [["say(String((e as Error).message || e));", "void say;"]] }],
});
