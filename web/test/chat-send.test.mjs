// What the field, the send button and the stop button promise (fixtures/chat-bench.mjs, the real ChatPane):
//   (1) Enter while an upload is still running sends nothing and says so; afterwards the message goes out WITH its attachment
//   (2) a slash command that waits for the server runs once, however often Enter is pressed, and what is typed meanwhile stays
//   (3) /compact during a turn says that it cannot, and stays in the field
//   (4) an answer to a waiting graph workflow that begins no turn does not leave the chat "running" — whichever comes first, the
//       workflow's event or the answer of the POST; the turn of a step still counts as one
//   (5) Stop without a turn is answered as such: the button is free again, and the turn that begins later can be stopped
//   (6) a message that waits for the project's container is no running turn, nor is one whose start a gate held (`limit_wait`)
//   (7) a queued message taken back brings its attachments along, and never their names as text
//   (8) a paste with text and a rendered picture of it inserts the text; copied files stay files
//   (9) a file dropped on a new chat is taken; no dropped file is ever left to the browser
//   (10) a workspace without a remembered chat shows nothing of the run that was open before
// Counter-tests: each sabotage (in memory, the code as it was) is caught by its check. Never hand a DOM element to `assert.equal`.
//
// Run:  node --test web/test/chat-send.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { PANE, cases, down, held, run, workflow } from "./fixtures/chat-bench.mjs";

const COMPOSER = "components/chat/ChatComposer.tsx", STAGE = "components/chat/ChatStage.tsx";
const meta = (name, mime = "text/plain") => ({ name, file: `1-${name}`, size: 1, mime });
const sent = (s) => s.posts(/A\/message$/);
const enter = (s) => s.b.key(s.field(), "Enter");
const typed = async (s, words) => { s.b.type(s.field(), words); await s.b.until(() => s.field().value === words, "the text in the field"); };
const stopButton = (b) => b.doc.querySelector('form button[title="Stop generation"]');
const stoppingButton = (b) => b.doc.querySelector('form button[title="Stopping…"]');

const uploadRuns = (fails) => run(async (s, b) => {
  const upload = held();
  b.on("POST", /^\/api\/chats\/A\/attachments/, async () => { await upload.promise; return fails ? down : meta("log.txt"); });
  b.on("POST", /^\/api\/chats\/A\/message$/, () => ({ ok: true }));
  await s.go("A");
  s.attach("log.txt");
  await b.until(() => s.posts(/A\/attachments/).length === 1, "the upload");
  await typed(s, "what is wrong here?");
  enter(s);
  await b.settle();
  assert.equal(sent(s).length, 0, "sent without the file");
  assert.equal(s.field().value, "what is wrong here?", "the text stays");
  assert.match(s.column(), /still uploading/, "and it says why");
  upload.give();
  await b.until(() => (fails ? /Upload failed/.test(s.column()) : s.waiting().length === 1), "the end of the upload");
  enter(s);
  await b.until(() => sent(s).length === 1, "the message");
  assert.equal(sent(s)[0].body.text, "what is wrong here?");
  assert.deepEqual(sent(s)[0].body.attachments.map((a) => a.name), fails ? [] : ["log.txt"]);
});

const goalTwice = run(async (s, b) => {
  const goal = held();
  b.on("PATCH", /^\/api\/chats\/A$/, async (m, body) => { await goal.promise; return { id: "A", ...body }; });
  b.on("POST", /^\/api\/chats\/A\/message$/, () => ({ ok: true }));
  await s.go("A");
  await typed(s, "/goal finish the migration");
  enter(s);
  await b.until(() => s.posts(/^\/api\/chats\/A$/).length === 1, "the goal");
  enter(s);
  await b.settle();
  goal.give();
  await b.until(() => sent(s).length >= 1, "the task");
  await b.settle();
  assert.equal(sent(s).length, 1, "the task went out twice");
  assert.equal(s.field().value, "");
  // The lock is over with the command.
  await typed(s, "/goal and the docs");
  enter(s);
  await b.until(() => sent(s).length === 2, "the next goal");
});

const typedMeanwhile = run(async (s, b) => {
  const goal = held();
  b.on("PATCH", /^\/api\/chats\/A$/, async (m, body) => { await goal.promise; return { id: "A", ...body }; });
  b.on("POST", /^\/api\/chats\/A\/message$/, () => ({ ok: true }));
  await s.go("A");
  await typed(s, "/goal finish the migration");
  enter(s);
  await b.until(() => s.posts(/^\/api\/chats\/A$/).length === 1, "the goal");
  await typed(s, "/goal finish the migration\nand then the docs");
  goal.give();
  await b.until(() => sent(s).length === 1, "the task");
  await b.settle();
  assert.equal(s.field().value, "and then the docs", "only what was sent leaves the field");
});

const wordGrows = run(async (s, b) => {
  const goal = held();
  b.on("PATCH", /^\/api\/chats\/A$/, async (m, body) => { await goal.promise; return { id: "A", ...body }; });
  b.on("POST", /^\/api\/chats\/A\/message$/, () => ({ ok: true }));
  await s.go("A");
  await typed(s, "/goal finish the migration");
  enter(s);
  await b.until(() => s.posts(/^\/api\/chats\/A$/).length === 1, "the goal");
  await typed(s, "/goal finish the migrations");
  goal.give();
  await b.until(() => sent(s).length === 1, "the task");
  await b.settle();
  assert.equal(s.field().value, "/goal finish the migrations", "another text by now: no piece of a word is left of it");
});

const compactBusy = run(async (s, b) => {
  await s.go("A", { running: true });
  await s.send("/compact keep the API decisions");
  await b.settle();
  assert.equal(s.posts(/compact/).length, 0);
  assert.match(s.column(), /must finish before \/compact/, "it vanished without a word");
  assert.equal(s.field().value, "/compact keep the API decisions", "the instruction is gone");
});

const answered = (order) => run(async (s, b) => {
  const answer = held();
  b.on("POST", /^\/api\/chats\/A\/message$/, async () => { await answer.promise; return { ok: true, workflow: true }; });
  const asks = workflow({ status: "waiting", question: "Which branch?" });
  await s.go("A", { workflow: asks });
  await s.send("main");
  await b.until(() => sent(s).length === 1, "the answer");
  await b.until(() => stopButton(b), "at work");
  const next = () => { s.harness("A", "workflow_run", { run: workflow({ step: 2 }) }); s.harness("A", "workflow_run", { run: { ...asks, step: 2, question: "Which tag?" } }); };
  if (order === "event first") { next(); await b.settle(); answer.give(); } else { answer.give(); await b.settle(); next(); }
  await b.settle();
  assert.ok(!stopButton(b), "the chat stays \"running\" although nothing runs");
});

const stepRuns = run(async (s, b) => {
  b.on("POST", /^\/api\/chats\/A\/message$/, () => ({ ok: true, workflow: true }));
  await s.go("A", { workflow: workflow({ status: "waiting", question: "Which branch?" }) });
  await s.send("main");
  await b.until(() => sent(s).length === 1, "the answer");
  s.harness("A", "workflow_run", { run: workflow({ step: 2 }) });
  s.harness("A", "run_started");
  s.harness("A", "workflow_run", { run: workflow({ step: 2, status: "waiting", pending: "review" }) });
  await b.settle();
  assert.ok(stopButton(b), "the step's turn still runs");
});

const beganInTheGap = run(async (s, b) => {
  b.on("POST", /^\/api\/chats\/A\/message$/, () => ({ ok: true, workflow: true }));
  await s.go("A", { workflow: workflow({ status: "waiting", question: "Which branch?" }) });
  await s.send("main");
  await b.until(() => sent(s).length === 1, "the answer");
  s.connected("A", { running: true, workflow: workflow({ step: 2 }) }); // `run_started` fell into the gap
  await b.settle();
  s.harness("A", "workflow_run", { run: workflow({ step: 2, status: "waiting", pending: "review" }) });
  await b.settle();
  assert.ok(stopButton(b), "the step's turn still runs");
});

const NOTHING = { ok: false, note: "no run is running" };
const stopEarly = run(async (s, b) => {
  const answer = held();
  b.on("POST", /^\/api\/chats\/A\/message$/, async () => { await answer.promise; return { ok: true }; });
  b.on("POST", /^\/api\/chats\/A\/stop$/, () => NOTHING);
  await s.go("A");
  await s.send("begin");
  b.click(await b.until(() => stopButton(b), "the stop button"));
  await b.until(() => /no run is running/.test(s.column()), "the answer of the server");
  assert.ok(!stoppingButton(b), "it hangs at \"Stopping…\"");
  answer.give();
  s.harness("A", "run_started");
  b.click(await b.until(() => stopButton(b), "the turn that began later"));
  await b.until(() => s.posts(/A\/stop$/).length === 2, "the second stop");
});

const stopLate = run(async (s, b) => {
  const answer = held();
  b.on("POST", /^\/api\/chats\/A\/stop$/, async () => { await answer.promise; return NOTHING; });
  b.on("POST", /^\/api\/chats\/A\/message$/, () => ({ ok: true }));
  await s.go("A");
  await s.send("begin");
  b.click(await b.until(() => stopButton(b), "the stop button"));
  await b.until(() => stoppingButton(b), "stopping");
  s.harness("A", "run_started");
  await b.until(() => stopButton(b), "the turn that began can be stopped");
  answer.give();
  await b.settle();
  assert.ok(stopButton(b), "the late answer took the running turn for none");
});

const waitsForContainer = run(async (s, b) => {
  b.on("POST", /^\/api\/chats\/A\/message$/, () => ({ ok: true, queued: true, locked: true }));
  await s.go("A");
  await s.send("begin");
  await b.until(() => sent(s).length === 1, "the message");
  await b.settle();
  assert.ok(!stopButton(b), "nothing runs yet");
});

const heldAtTheGate = (reason) => run(async (s, b) => {
  b.on("POST", /^\/api\/chats\/A\/message$/, () => ({ ok: true, queued: false, injected: false }));
  await s.go("A");
  await s.send("begin");
  await b.until(() => sent(s).length === 1, "the message");
  await b.until(() => stopButton(b), "at work");
  s.harness("A", "limit_wait", { wait: null });
  await b.settle();
  assert.ok(stopButton(b), "no row: the turn is still to come");
  s.harness("A", "limit_wait", { wait: { chatId: "A", kind: "run", provider: "claude", reason, gate: reason === "credit", limitText: "No new turn", dueAt: 0, resetsAt: 0, attempts: 0, maxAttempts: 8 } });
  await b.settle();
  assert.ok(!stopButton(b), "nothing runs, and no event will say so");
});

const takenBack = (entry, row, expected) => run(async (s, b) => {
  b.on("DELETE", /^\/api\/chats\/A\/message\/queue\/q1$/, () => ({ ok: true, queue: [], ...entry }));
  await s.go("A", { running: true, queued: [{ id: "q1", text: row }] });
  b.click(await b.until(() => b.doc.querySelector('button[title="Dismiss"]'), "the queue"));
  await b.until(() => s.waiting().length === 2, "the attachments at the field");
  assert.equal(s.field().value, expected);
});
const SHOTS = [meta("image.png", "image/png"), meta("image-1.png", "image/png")];

// jsdom has no DataTransfer; `items` stays empty, so `filesOf` takes the list.
const transfer = (files, text = "") => ({ files, items: [], types: [...(files.length ? ["Files"] : []), ...(text ? ["text/plain"] : [])], getData: (k) => (k === "text/plain" ? text : ""), dropEffect: "" });
const fire = (b, el, type, prop, data) => { const e = new b.w.Event(type, { bubbles: true, cancelable: true }); Object.defineProperty(e, prop, { value: data }); el.dispatchEvent(e); return e; };
const picture = (name) => new File(["x"], name, { type: "image/png" });
const NEW = { id: "0c0c", workspaceId: "w1", title: "New", model: "claude-opus-5-6", provider: "claude", permissionMode: "", contextTokens: 0, goal: "", createdAt: 5, updatedAt: 5 };

const pasteText = run(async (s, b) => {
  b.on("POST", /^\/api\/chats\/A\/attachments/, () => meta("image.png", "image/png"));
  await s.go("A");
  const paste = (files, text) => fire(b, s.field(), "paste", "clipboardData", transfer(files, text));
  assert.equal(paste([picture("image.png")], "Name\tSum\nfirst\t12").defaultPrevented, false, "the browser inserts the text of the cells");
  await b.settle();
  assert.equal(s.posts(/A\/attachments/).length, 0, "a picture of the cells instead of their values");
  for (const [files, text, what] of [[[picture("image.png")], "", "a screenshot"], [[picture("plan.png")], "plan.png", "a picture file with its name"],
    [[s.file("notes.txt")], "some text", "a file that is no picture"], [[picture("image.png")], "https://example.com/a.png", "a picture of a page with its address"]]) {
    const before = s.posts(/A\/attachments/).length;
    assert.equal(paste(files, text).defaultPrevented, true, what);
    await b.until(() => s.posts(/A\/attachments/).length === before + 1, what);
  }
});

const dropOnDraft = run(async (s, b) => {
  s.rows["0c0c"] = [];
  b.on("POST", /^\/api\/chats$/, () => NEW);
  b.on("GET", /^\/api\/chats\/0c0c$/, () => NEW);
  b.on("POST", /^\/api\/chats\/0c0c\/attachments/, () => meta("a.txt"));
  const stage = s.field().closest("form");
  assert.equal(fire(b, stage, "dragover", "dataTransfer", transfer([s.file("a.txt")])).defaultPrevented, true, "the browser opens the file in place of the app");
  assert.equal(fire(b, stage, "drop", "dataTransfer", transfer([], "words")).defaultPrevented, false, "dragged text goes into the field");
  assert.equal(fire(b, stage, "drop", "dataTransfer", transfer([s.file("a.txt")])).defaultPrevented, true, "the browser opens the file in place of the app");
  await b.until(() => s.posts(/0c0c\/attachments/).length === 1, "the upload into the chat it creates");
});

const otherWorkspace = run(async (s, b) => {
  await s.go("A", { running: true, workflow: workflow(), queued: [{ id: "q1", text: "queued in A" }] });
  assert.ok(stopButton(b));
  assert.match(s.text(), /queued in A/);
  b.on("GET", /^\/api\/chats\?/, () => []);
  s.mountWorkspace("w2");
  await b.until(() => !/Chat A/.test(s.text()), "the other workspace");
  await b.settle();
  assert.ok(!stopButton(b), "a stop button without a chat");
  assert.doesNotMatch(s.text(), /queued in A/, "A's queue");
  assert.doesNotMatch(s.text(), /Release/, "A's workflow strip");
});

cases(test, assert, {
  "(1) a message waits for the upload it belongs to": [uploadRuns(false), { [PANE]: [["if (uploading) {", "if (false) {"]] }],
  "(1) … and a failed upload lets go of it": [uploadRuns(true), { [PANE]: [["if (uploading) {", "if (false) {"]] }],
  "(2) a command waiting for the server runs once": [goalTwice, { [PANE]: [["if (commandsRef.current.has(from.key)) return;", ""]] }],
  "(2) … and what is typed behind it stays": [typedMeanwhile, { [PANE]: [["if (from.here() && now !== typed && now.trim() !== trimmedInput) {", "if (false) {"]] }],
  "(2) … but no piece of a word": [wordGrows, { [PANE]: [["&& /^\\s/.test(behind) ?", "?"]] }],
  "(3) /compact during a turn says that it cannot": [compactBusy, { "components/chat/chatSlash.ts": [["if (compact(arg) === false) throw", "if (compact(arg) === null) throw"]] }],
  "(4) an answer that begins no turn leaves the chat idle": [answered("answer first"), { [PANE]: [["if (status && status !== \"running\" && startPendingRef.current)", "if (false)"]] }],
  "(4) … also when the workflow's event comes before the answer": [answered("event first"), { [PANE]: [["if (status && status !== \"running\" && startPendingRef.current)", "if (false)"]] }],
  "(4) … and a step's turn goes on": [stepRuns, { [PANE]: [["if (status && status !== \"running\" && startPendingRef.current)", "if (status && status !== \"running\")"]] }],
  "(4) … also one whose begin fell into a gap of the stream": [beganInTheGap, { [PANE]: [["if (evt.running) startPendingRef.current = false;", ""]] }],
  "(5) Stop without a turn hangs nowhere": [stopEarly, { [PANE]: [["if (r.note && activeIdRef.current === id) {", "if (false) {"]] }],
  "(5) … a turn that begins meanwhile can be stopped": [stopLate, { [PANE]: [["setStopping(false); // a \"Stop\" pressed before it met no turn", ""]] }],
  "(5) … and is not taken for none": [stopLate, { [PANE]: [["if (runStartRef.current === turn) {", "if (true) {"]] }],
  "(6) a message waiting for the container is no turn": [waitsForContainer, { [PANE]: [[" || (r?.locked && startPendingRef.current)", ""]] }],
  "(6) … nor one the credit gate held": [heldAtTheGate("credit"), { [PANE]: [["if (evt.wait && startPendingRef.current) {", "if (false) {"]] }],
  "(6) … nor one held because the project's state is unreadable": [heldAtTheGate("project"), { [PANE]: [["if (evt.wait && startPendingRef.current) {", "if ((evt.wait as LimitWait)?.gate && startPendingRef.current) {"]] }],
  "(7) a message taken back brings its attachments": [takenBack({ text: "look at these", attachments: SHOTS }, "look at these", "look at these"), { [PANE]: [["if (r.attachments?.length) setFilesOf(", "if (false) setFilesOf("]] }],
  "(7) … and not their names as text": [takenBack({ text: "", attachments: SHOTS }, "image.png, image-1.png", ""), { [PANE]: [["cur || (r.text ?? q.text)", "cur || q.text"]] }],
  "(8) text wins over a picture of it, files stay files": [pasteText, { [COMPOSER]: [["&& !onlyPictureOfText(e.clipboardData.files, pasted)", ""]] }],
  "(9) a file dropped on a new chat is taken": [dropOnDraft, { [STAGE]: [["if (archived || folderView) return;", "if (archived || folderView || !activeId) return;"]] }],
  "(9) … and never left to the browser": [dropOnDraft, { [STAGE]: [["// Files are always taken off the browser's hands", "if (!activeId) return; // Files"]] }],
  "(10) a workspace without a remembered chat shows none of the old one's run": [otherWorkspace, { [PANE]: [["leaveChat(); // with its run", "setActiveId(null); setBubbles([]); // with its run"]] }],
});
