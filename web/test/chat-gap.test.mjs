// A gap in a chat's event stream: the server keeps no backlog, so the next "connected" must bring back EVERYTHING, not only the rows
// (fixtures/chat-bench.mjs, the real ChatPane; the server side is server/backend/test/chat-stream-reconcile.test.js):
//   (1) open approvals: one asked for in the gap appears, one decided in the gap goes
//   (2) workflow strip and wait at the limit; an older server without the fields is asked over the routes, and a failing route leaves
//       what stands there
//   (3) the running reply: what was written in the gap is filled in, exactly once, and the rows stored in the gap appear mid-run
//   (4) an abort that went through in the gap leaves no "Stopping…"
//   (5) the run clock counts from the server's start of the turn, by the server's clock, and its tokens are the running turn's
//   (6) a history that cannot be read is a state of its own with "Try again", never the greeting of an empty chat
//   (7) an error of a send stays when the rows are reconciled behind it
//       (one whose reason the server has stored stands there once: the row)
//   (8) a goal set, changed or reached in the gap
//   (9) a long approval comes shortened: the card says so and allows nothing before the whole call is there
// Counter-tests: each sabotage (in memory) is caught by its check. Never hand a DOM element to `assert.equal`: its diff walks the page.
//
// Run:  node --test web/test/chat-gap.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { AROUND, BUBBLES, CACHE, PANE, cases, down, held, request, run, wait, workflow } from "./fixtures/chat-bench.mjs";

const HOUR = 3_600_000; // a scale no machine load can reach
const RUNNING = { running: true, runStartedAt: Date.now() - 5 * HOUR };

const approvals = run(async (s, b) => {
  await s.go("A", { ...RUNNING, approvals: [request("r1", "ls first")] });
  assert.match(s.column(), /ls first/, "asked for before the chat was opened");
  assert.ok(b.button("Allow"));
  s.connected("A", { ...RUNNING, approvals: [request("r2", "ls second")] });
  await b.settle();
  assert.match(s.column(), /ls second/, "asked for in the gap");
  assert.doesNotMatch(s.column(), /ls first/, "decided elsewhere in the gap");
  const { approvals: _, ...older } = { ...RUNNING, approvals: [] };
  s.stream("A").emit({ type: "harness", subtype: "connected", ...older, total: 1, lastId: 1, queued: [] });
  await b.settle();
  assert.match(s.column(), /ls second/, "an older server says nothing about approvals: unknown is not none");
});

const strips = run(async (s, b) => {
  await s.go("A", { workflow: workflow(), limitWait: null });
  assert.match(s.text(), /Release/);
  s.connected("A", { workflow: null, limitWait: wait() });
  await b.settle();
  assert.doesNotMatch(s.text(), /Release/, "the workflow is gone");
  assert.ok(b.button("Try now"), "the wait at the limit began in the gap");
  // The other chat has neither, and nothing of A stands over it before its own "connected" came.
  await s.go("B", false);
  assert.ok(!b.button("Try now"), "A's wait stood over B");
});

const olderServer = run(async (s, b) => {
  b.on("GET", /^\/api\/chats\/A\/workflow$/, () => ({ run: workflow() }));
  await s.go("A", { workflow: undefined, limitWait: undefined });
  await b.until(() => /Release/.test(s.text()), "the strip over the route");
  b.on("GET", /^\/api\/chats\/A\/workflow$/, () => down);
  s.connected("A", { workflow: undefined, limitWait: undefined });
  await b.settle();
  assert.match(s.text(), /Release/, "a failed fetch says nothing about the workflow");
});

const lateAnswer = run(async (s, b) => {
  const answer = held();
  b.on("GET", /^\/api\/chats\/A\/workflow$/, async () => { await answer.promise; return { run: workflow() }; });
  await s.go("A", { workflow: undefined, limitWait: undefined });
  await s.go("B");
  answer.give();
  await b.settle();
  assert.doesNotMatch(s.text(), /Release/, "A's workflow stands over B");
});

const runningReply = run(async (s, b) => {
  await s.go("A", RUNNING);
  s.delta("A", "The first half ");
  await b.settle();
  s.connected("A", { ...RUNNING, streamText: "The first half and the second" });
  s.delta("A", " half.");
  await b.settle();
  assert.match(s.column(), /The first half and the second half\./, "the piece from the gap");
  assert.equal(s.column().split("The first half").length, 2, "and nothing twice");
  // The block was stored in the gap, a queued message was taken in and a new block has begun.
  s.add("A", "assistant", "The first half and the second half.");
  s.add("A", "user", "a message from the phone");
  s.add("A", "assistant", "Stored answer.");
  s.connected("A", { ...RUNNING, streamText: "New block" });
  s.delta("A", " goes on.");
  await b.until(() => /a message from the phone/.test(s.column()), "the rows of the gap, mid-run");
  await b.settle();
  assert.match(s.column(), /second half\..*a message from the phone.*Stored answer\..*New block goes on\./s);
  assert.equal(s.column().split("The first half").length, 2, "stored and streamed text is one");
});

const stopping = run(async (s, b) => {
  b.on("POST", /^\/api\/chats\/A\/stop$/, () => ({ ok: true }));
  await s.go("A", RUNNING);
  b.click(await b.until(() => b.doc.querySelector('form button[title="Stop generation"]'), "the stop button"));
  await b.until(() => b.doc.querySelector('form button[title="Stopping…"]'), "stopping");
  s.connected("A", RUNNING); // run_aborted fell into the gap, and the next turn began in it
  await b.settle();
  assert.ok(b.doc.querySelector('form button[title="Stop generation"]'), "the next turn cannot be stopped");
});

const clock = run(async (s, b) => {
  const minutes = () => Number(b.doc.querySelector('[data-run-part="time"]')?.textContent.match(/^(\d+)m/)?.[1] ?? 0);
  await s.go("A", RUNNING);
  assert.ok(minutes() >= 300, "joined five hours in");
  await s.go("B", { running: true, runStartedAt: Date.now() - HOUR });
  assert.ok(minutes() >= 60 && minutes() < 300, "B's own clock, not A's");
});

// The device's clock may be off: the server says what it is now.
const serverClock = run(async (s, b) => {
  const minutes = () => Number(b.doc.querySelector('[data-run-part="time"]')?.textContent.match(/^(\d+)m/)?.[1] ?? 0);
  const now = Date.now() + 9 * HOUR; // the server is nine hours ahead of this device
  await s.go("A", { running: true, runStartedAt: now - HOUR, now });
  assert.ok(minutes() >= 60 && minutes() < 300, `one hour, on a device whose clock is off: ${minutes()}`);
});

const tokens = run(async (s, b) => {
  const shown = () => b.doc.querySelector('[data-run-part="time"]').title;
  const usage = (type, more) => s.stream("A").emit({ type: "stream_event", event: { type, ...more } });
  await s.go("A", RUNNING);
  usage("message_start", { message: { usage: { input_tokens: 700 } } });
  usage("message_delta", { usage: { output_tokens: 500 } });
  await b.until(() => /500/.test(shown()), "the first turn's tokens");
  // The first turn ended in the gap; the server is in the second call of the next one.
  s.connected("A", { ...RUNNING, runTokens: { in: 300, out: 45, base: 40 } });
  await b.until(() => /↑ 300 · ↓ 45 /.test(shown()), "the running turn's own");
  usage("message_delta", { usage: { output_tokens: 9 } });
  await b.until(() => /↓ 49 /.test(shown()), "counted on from the server's base");
});

const target = run(async (s, b) => {
  await s.go("A", { goal: "ship it" });
  assert.match(s.text(), /ship it/);
  s.connected("A", { goal: "write the docs" });
  await b.settle();
  assert.match(s.text(), /write the docs/, "changed in the gap");
  s.connected("A", { goal: "" });
  await b.settle();
  assert.doesNotMatch(s.text(), /ship it|write the docs/, "reached in the gap");
});

const shortened = run(async (s, b) => {
  const whole = request("r1", "echo start; rm -rf build");
  b.on("GET", /^\/api\/chats\/A\/permission-request\/r1$/, () => whole);
  const brief = { ...whole, input: { command: "echo start" }, inputTruncated: 5000 };
  await s.go("A", { ...RUNNING, approvals: [brief] });
  assert.match(s.column(), /the whole call has 5000 characters/, "the card says that it is shortened");
  assert.ok(!b.button("Allow") && !b.button("Always allow"), "nothing to allow yet");
  assert.ok(b.button("Deny"), "refusing needs no look at the rest");
  b.click(b.button("Show all"));
  await b.until(() => b.button("Allow"), "the whole call");
  const command = () => b.doc.querySelector("[data-history-column] textarea").value;
  assert.equal(command(), "echo start; rm -rf build");
  s.connected("A", { ...RUNNING, approvals: [brief] });
  await b.settle();
  assert.equal(command(), "echo start; rm -rf build", "known whole: a reconnect does not shorten it again");
  b.on("POST", /^\/api\/chats\/A\/permission-decision$/, () => ({ ok: true }));
  b.click(b.button("Allow"));
  await b.until(() => s.posts(/permission-decision/).length === 1, "the decision");
  assert.equal(s.posts(/permission-decision/)[0].body.updatedInput, undefined, "the shortened text does not become the command");
});

const wholeDiff = run(async (s, b) => {
  const lines = Array.from({ length: 90 }, (_, i) => `line ${i + 1} of the file`);
  const write = { ...request("w1", ""), toolName: "Write", input: { file_path: "docs/a.md", content: lines.join("\n") } };
  await s.go("A", { ...RUNNING, approvals: [write] });
  await b.until(() => b.button("Allow"), "the card");
  assert.match(s.column(), /line 90 of the file/, "whoever allows a change can see its last line");
  assert.doesNotMatch(s.column(), /more lines/);
});

const unread = run(async (s, b) => {
  const good = (m) => ({ total: 1, lastId: 1, older: false, rows: s.rows[m[1]] });
  b.on("GET", /^\/api\/chats\/(A)\/log\?/, () => down);
  const notice = () => b.doc.querySelector("[data-history-unread]");
  await s.go("A");
  await b.until(notice, "the notice");
  assert.match(notice().textContent, /could not be loaded: .*container is starting/);
  assert.equal(b.doc.querySelectorAll("h1").length, 0, "no greeting over a history that could not be read");
  b.click(b.button("Try again"));
  await b.settle();
  assert.ok(notice(), "still down");
  b.on("GET", /^\/api\/chats\/(A)\/log\?/, good);
  b.click(b.button("Try again"));
  await b.until(() => /question in A/.test(s.column()), "the history");
  assert.ok(!notice());
  // The same without a click: the stream comes back.
  b.on("GET", /^\/api\/chats\/(B)\/log\?/, () => down);
  await s.go("B");
  await b.until(notice, "the notice in B");
  b.on("GET", /^\/api\/chats\/(B)\/log\?/, (m) => ({ total: 1, lastId: 2, older: false, rows: s.rows[m[1]] }));
  s.connected("B");
  await b.until(() => /question in B/.test(s.column()), "the history after the reconnect");
});

const errorStays = run(async (s, b) => {
  b.on("POST", /^\/api\/chats\/A\/message$/, () => down);
  await s.go("A");
  await s.send("does not arrive");
  await b.until(() => /container is starting/.test(s.column()), "the error");
  s.add("A", "assistant", "an answer from elsewhere");
  s.connected("A");
  await b.until(() => /an answer from elsewhere/.test(s.column()), "the reconcile");
  await b.settle();
  assert.match(s.column(), /an answer from elsewhere.*container is starting/s, "the error is in no row, the reconcile must keep it");
});

// The server keeps the reason of a failed turn as a row and names it in the event (server/backend/test/failed-turn-row.test.js).
const reasonOnce = run(async (s, b) => {
  await s.go("A", RUNNING);
  s.harness("A", "run_started");
  const { id } = s.add("A", "hint", "The turn failed (exit 1): no network");
  s.harness("A", "run_error", { code: 1, stderr: "no network", rowId: id });
  await b.until(() => /Error \(exit 1\)/.test(s.column()), "the error");
  s.connected("A");
  await b.until(() => /The turn failed \(exit 1\)/.test(s.column()), "the row");
  await b.settle();
  assert.equal(s.column().split("no network").length, 2, "the reason stands there twice");
});

// The decision arrived, its answer did not: what the server says about the request counts, not the failed call.
const ruled = { requestId: "r1", behavior: "allow", reason: "", origin: "user", at: 6 };
const askedRow = JSON.stringify({ requestId: "r1", toolName: "Bash", server: "", tool: "Bash", input: { command: "ls first" }, at: 5, coding: true });
const answerLost = (gap) => run(async (s, b) => {
  const answer = held();
  b.on("POST", /^\/api\/chats\/A\/permission-decision$/, async () => { await answer.promise; return down; });
  s.add("A", "approval", askedRow);
  await s.go("A", { ...RUNNING, approvals: [request("r1", "ls first")] });
  b.click(await b.until(() => b.button("Allow"), "the card"));
  await b.until(() => s.posts(/permission-decision/).length === 1, "the decision");
  s.add("A", "approval_ruling", JSON.stringify(ruled));
  if (gap) s.connected("A", { ...RUNNING, approvals: [] });
  else { s.harness("A", "approval_ruling", ruled); s.harness("A", "permission_resolved", { requestId: "r1", behavior: "allow" }); }
  await b.settle();
  answer.give();
  await b.until(() => /container is starting/.test(s.column()), "the failed call is said");
  await b.settle();
  assert.ok(!b.button("Allow"), "decided: no card and no buttons");
  assert.match(s.column(), /Approved/, "the history says what was decided");
});

// A background agent outlives the turn, and so does what it asks for; the server says when it is over.
const agentsApproval = run(async (s, b) => {
  await s.go("A", RUNNING);
  s.harness("A", "permission_request", request("r1", "ls first"));
  await b.until(() => b.button("Allow"), "the card");
  s.harness("A", "run_done");
  await b.settle();
  assert.ok(b.button("Allow"), "the agent still waits after the end of the turn");
  s.harness("A", "approval_ruling", { ...ruled, behavior: "deny", origin: "running" });
  await b.settle();
  assert.ok(!b.button("Allow"), "the agent is over, nobody waits for the decision");
});

const CASES = {
  "(1) open approvals come and go with the \"connected\"": [approvals, { [AROUND]: [["if (Array.isArray(evt.approvals)) {", "if (evt === null) {"]] }],
  "(1) a decision whose answer was lost does not bring the card back": [answerLost(false), { [AROUND]: [["prev.some((b) => b.approval?.ruling === mine)", "true"]] }],
  "(1) … nor after a gap, in which the ruling came": [answerLost(true), { [AROUND]: [["if (Array.isArray(evt.approvals)) {", "if (evt === null) {"]] }],
  "(1) an approval a background agent asked for lives as long as the agent": [agentsApproval, { [AROUND]: [[" || evt.subtype === \"approval_ruling\") {", " || evt.subtype === \"run_done\") {"]] }],
  "(2) workflow strip and wait at the limit come and go with the \"connected\", and stay with their chat": [strips, { [PANE]: [["leaveAround(); // approvals, workflow and wait belong to the previous chat", ""]] }],
  "(2) an older server is asked over the routes; a failed fetch keeps what stands there": [olderServer, { [AROUND]: [["].map((p) => p.catch(console.error)));", "].map((p) => p.catch(() => { setWfRun(null); })));"]] }],
  "(2) … and its late answer does not land in the next chat": [lateAnswer, { [AROUND]: [["const here = () => activeIdRef.current === id;", "const here = () => Boolean(id);"]] }],
  "(3) the running reply is whole after a gap, and the rows of the gap appear mid-run": [runningReply, { [CACHE]: [["for (const f of waiting.todo) f();", ""]] }],
  "(3) … not only at the end of the run": [runningReply, { [CACHE]: [["if (e) show(id, e.bubbles, e.lastId);", "if (e && !evt.running) show(id, e.bubbles, e.lastId);"]] }],
  "(4) an abort that went through in the gap does not lock the stop button": [stopping, { [PANE]: [["        setStopping(false);\n        if (!evt.running)", "        if (!evt.running)"]] }],
  "(5) the run clock counts from the server's start": [clock, { [PANE]: [["else if (Number(evt.runStartedAt) > 0) startClock(", "else if (evt === null) startClock("]] }],
  "(5) … by the server's clock": [serverClock, { [PANE]: [["(Number(evt.now) || Date.now())", "Date.now()"]] }],
  "(5) … and the tokens are the running turn's": [tokens, { [PANE]: [["if (evt.running && evt.runTokens !== undefined) takeTokens(evt.runTokens);", ""]] }],
  "(6) a history that could not be read says so and offers \"Try again\"": [unread, { [CACHE]: [["loadWindow(id).catch((e) => ({ error: String((e as Error)?.message || e) }))", "loadWindow(id).catch(() => ({ total: 0, lastId: 0, older: false, rows: [] as LogEntry[] }) as never)"]] }],
  "(7) an error only this client knows survives the reconcile": [errorStays, { "lib/history-reconcile.ts": [["const next = own.length ? [...fresh, ...own] : fresh;", "const next = fresh;"]] }],
  "(7) … and one the server has stored stands there once": [reasonOnce, { "lib/history-reconcile.ts": [["(isError(b) && b.rowId === undefined)", "isError(b)"]] }],
  "(8) the goal comes with the \"connected\"": [target, { [PANE]: [["if (typeof evt.goal === \"string\" && activeIdRef.current) takeOverTarget(", "if (evt === null) takeOverTarget("]] }],
  "(9) a shortened approval is allowed only after a look at all of it": [shortened, { "components/PermissionPrompt.tsx": [["const shortened = !!req.inputTruncated;", "const shortened = false;"]] }],
  "(9) … and a long change is shown to its last line": [wholeDiff, { "components/PermissionPrompt.tsx": [["<DiffView lines={diff} whole />", "<DiffView lines={diff} />"]] }],
  "(9) … and stays whole over a reconnect": [shortened, { [AROUND]: [["(r.inputTruncated && prev.find((x) => x.requestId === r.requestId && !x.inputTruncated)) || r", "r"]] }],
};
cases(test, assert, CASES);
