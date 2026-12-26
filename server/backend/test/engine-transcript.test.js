// The memory of a third-party-provider chat between two messages.
//
// A stateless provider has no `--resume`: whatever is not reconstructed here is gone for the next run.
// Guard: a transcript that keeps only user/assistant TEXT forgets the files read and commands run.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { buildTranscript, transcriptBudgetChars } from "../electron/server/providers/transcript.js";
import { completionNotice } from "../electron/server/runs/completionNotice.js";
import { buildMessage } from "../electron/server/runs/message-marker.js";
import { cardsHistory } from "../electron/server/runs/question-history.js";

const tool = (id, name, input = {}, parent = null) => ({ role: "tool", text: JSON.stringify({ id, name, input, parent, detail: "" }) });
const result = (id, res, isError = false) => ({ role: "tool_result", text: JSON.stringify({ id, result: res, isError }) });

test("tool history survives: call and result are rebuilt as blocks", () => {
  const rows = [
    { role: "user", text: "Look at server.js" },
    { role: "thinking", text: JSON.stringify({ text: "think think", parent: null }) },
    { role: "assistant", text: "I will have a look." },
    tool("t1", "Read", { file_path: "/x/server.js" }),
    result("t1", "1\tconst a = 1"),
    { role: "assistant", text: "It says const a = 1." },
    { role: "user", text: "And then?" }, // current prompt, arrives separately as spec.input
  ];
  const out = buildTranscript(rows, { contextWindow: 200_000 });

  assert.deepEqual(out.map((m) => m.role), ["user", "assistant", "user", "assistant"]);
  assert.equal(out[0].content, "Look at server.js");
  // Text and tool call belong in ONE assistant turn.
  const blocks = out[1].content;
  assert.ok(Array.isArray(blocks));
  assert.equal(blocks[0].type, "text");
  assert.equal(blocks[1].type, "tool_use");
  assert.deepEqual({ id: blocks[1].id, name: blocks[1].name }, { id: "t1", name: "Read" });
  // The result follows as a user turn with the matching tool_use_id.
  assert.equal(out[2].content[0].type, "tool_result");
  assert.equal(out[2].content[0].tool_use_id, "t1");
  assert.match(out[2].content[0].content, /const a = 1/);
  // Thinking blocks without a signature cannot be replayed and stay out.
  assert.ok(!JSON.stringify(out).includes("think think"));
});

test("parallel calls stay paired, aborted ones get a result", () => {
  const paired = buildTranscript([
    { role: "user", text: "go" },
    tool("a", "Read", { file_path: "/1" }),
    tool("b", "Read", { file_path: "/2" }),
    result("a", "one"),
    result("b", "two"),
  ], { dropTrailingUser: false });
  // One assistant turn with two tool_use, one user turn with two tool_result.
  assert.equal(paired[1].content.filter((b) => b.type === "tool_use").length, 2);
  assert.equal(paired[2].content.filter((b) => b.type === "tool_result").length, 2);

  // Crashed run: tool_use without a result. Anthropic rejects unpaired blocks outright.
  const orphan = buildTranscript([
    { role: "user", text: "go" },
    tool("x", "Bash", { command: "sleep 999" }),
  ], { dropTrailingUser: false });
  const last = orphan[orphan.length - 1];
  assert.equal(last.role, "user");
  assert.equal(last.content[0].tool_use_id, "x");
  assert.equal(last.content[0].is_error, true);
});

test("subagent rows stay out (their context no longer exists)", () => {
  const out = buildTranscript([
    { role: "user", text: "go" },
    tool("t1", "Task", { prompt: "check this" }),
    tool("child", "Read", { file_path: "/y" }, "t1"), // child call of the subagent
    result("child", "content"),
    result("t1", "subagent result"),
  ], { dropTrailingUser: false });
  const flat = JSON.stringify(out);
  assert.ok(flat.includes("subagent result"));
  assert.ok(!flat.includes('"id":"child"'), "child calls do not belong in the main thread");
  // …and the leftover child result must not leave an unpaired block.
  const ids = out.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === "tool_result").map((b) => b.tool_use_id);
  assert.deepEqual(ids, ["t1"]);
});

// The report of a background agent wakes the chat (a user row), and is added to the call that started it right after: that row stood behind the
// input, which then went into the request twice. Sabotage: rowsOfTheInput stops at every row that is no user row ⇒ red.
test("the input that is sent now is left out also when rows of a background agent stand behind it", () => {
  const before = [{ role: "user", text: "Delegate" }, tool("t1", "mcp__cbase__cbase_agent"), result("t1", "running"), { role: "assistant", text: "It works" }];
  const report = { role: "user", text: "<task-notification>done</task-notification>" };
  const aside = [result("t1", "completed"), { role: "thinking", text: JSON.stringify({ text: "x", parent: "t0" }) }, { role: "sub_text", text: JSON.stringify({ text: "x", parent: "t0" }) }, tool("s1", "Read", {}, "t0"), result("s1", "file"), { role: "login", text: "{}" }, { role: "workflow_marker", text: "{}" }];
  const expected = buildTranscript(before, { contextWindow: 200_000 });
  assert.equal(expected.length, 4);
  for (let n = 0; n <= aside.length; n++) assert.deepEqual(buildTranscript([...before, report, ...aside.slice(0, n)], { contextWindow: 200_000 }), expected, `${n} rows behind it`);
  // A line for the person says nothing to the model: behind the input it changes nothing, and it keeps the message before it.
  const hint = { role: "hint", text: "The open sign-in was withdrawn" };
  assert.deepEqual(buildTranscript([...before, report, hint], { contextWindow: 200_000 }), expected);
  assert.equal(buildTranscript([...before, { role: "user", text: "never sent" }, hint, report], { contextWindow: 200_000 }).at(-1).content, "never sent");
  // A result the call still waits for is an answer: what a person wrote before it belongs to the past.
  assert.equal(buildTranscript([...before.slice(0, 2), { role: "user", text: "typed meanwhile" }, before[2]], { contextWindow: 200_000 }).at(-1).content, "typed meanwhile");
});

test("/clear and compaction cut off the lookback", () => {
  const before = [
    { role: "user", text: "very old" },
    { role: "assistant", text: "also old" },
  ];
  const afterClear = buildTranscript([
    ...before,
    { role: "clear", text: "" },
    { role: "user", text: "fresh" },
    { role: "assistant", text: "fresh" },
  ], { dropTrailingUser: false });
  assert.deepEqual(afterClear.map((m) => m.content), ["fresh", "fresh"]);

  const afterCompact = buildTranscript([
    ...before,
    { role: "meta", text: JSON.stringify({ compacted: true }) },
    { role: "user", text: "afterwards" },
  ], { dropTrailingUser: false });
  assert.deepEqual(afterCompact.map((m) => m.content), ["afterwards"]);
});

test("the budget follows the context window, not a fixed number", () => {
  // A 1M model must not get the same 60 kB lookback as a 128k model.
  assert.ok(transcriptBudgetChars(1_000_000) > transcriptBudgetChars(128_000));
  assert.equal(transcriptBudgetChars(0), transcriptBudgetChars(128_000)); // fallback
  assert.ok(transcriptBudgetChars(8_000) >= 60_000); // lower bound

  // Trimmed from the back: the NEWEST history stays.
  const big = "x".repeat(30_000);
  const rows = [];
  for (let i = 0; i < 10; i++) {
    rows.push({ role: "user", text: `question ${i} ${big}` });
    rows.push({ role: "assistant", text: `answer ${i} ${big}` });
  }
  const out = buildTranscript(rows, { contextWindow: 20_000, dropTrailingUser: false }); // small budget
  const flat = JSON.stringify(out);
  assert.ok(flat.includes("answer 9"), "the newest must stay");
  assert.ok(!flat.includes("question 0"), "the oldest must go");
});

test("trimming never leaves a result without its call", () => {
  const big = "y".repeat(80_000);
  const rows = [
    { role: "user", text: "old" },
    tool("t1", "Read", { file_path: "/large" }),
    result("t1", big),           // huge result: the cut lands right here
    { role: "assistant", text: "finished" },
    { role: "user", text: "and now" },
    { role: "assistant", text: "ok" },
  ];
  const out = buildTranscript(rows, { contextWindow: 8_000, dropTrailingUser: false });
  // The first message is never a tool_result (its tool_use would lie before it) …
  const first = out[0];
  const firstIsOrphanResult = Array.isArray(first.content) && first.content.some((b) => b.type === "tool_result");
  assert.equal(firstIsOrphanResult, false);
  // … and never an assistant turn: Anthropic requires user as the first entry.
  assert.equal(out[0].role, "user");
});

// Counter-tests: without the shortening every case is red (nothing left); without `Math.min(cut, lastEntry)` the round of
// many small calls is red; shortening to the whole budget => "from before" red; without the note => red there.
test("the last entry stays even if it alone exceeds the budget: shortened, with a note, and something from before", () => {
  const past = Array.from({ length: 20 }, (_, i) => [{ role: "user", text: `Question ${i}` }, { role: "assistant", text: `Decision ${i} stands` }]).flat();
  const size = (m) => (typeof m.content === "string" ? m.content.length : JSON.stringify(m.content).length);
  const NOTE = /shortened for lack of space: \d+ characters left out here/;
  const cases = [
    ["ten reads of one round", 128_000, [{ role: "user", text: "Read these" }, ...Array.from({ length: 10 }, (_, i) => tool(`t${i}`, "Read", { file_path: `/f${i}` })), ...Array.from({ length: 10 }, (_, i) => result(`t${i}`, `begin${i} ${"x".repeat(24_000)} end${i}`))]],
    ["one of them short", 32_000, [{ role: "user", text: "Read these" }, tool("a", "Read"), tool("b", "Read"), tool("c", "Read"), result("a", "short"), result("b", "y".repeat(40_000)), result("c", "z".repeat(40_000))]],
    ["a pasted log", 128_000, [{ role: "user", text: "log" }, { role: "input", text: JSON.stringify({ text: `Look: ${"l".repeat(230_000)} what is wrong?` }) }]],
    ["a file to write, without a result", 32_000, [{ role: "user", text: "Write" }, tool("w", "Write", { file_path: "/f", content: "c".repeat(200_000) })]],
  ];
  for (const [name, contextWindow, rows] of cases) {
    const out = buildTranscript([...past, ...rows], { contextWindow, dropTrailingUser: false });
    assert.ok(out.length, `${name}: nothing left`);
    assert.ok(out.reduce((n, m) => n + size(m), 0) <= transcriptBudgetChars(contextWindow) * 1.05, `${name}: within the budget`);
    assert.match(JSON.stringify(out.slice(-2)), NOTE, `${name}: says that it was shortened`);
    assert.ok(out.some((m) => m.content === "Decision 19 stands"), `${name}: something from before is still there`);
    const calls = out.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === "tool_use").map((b) => b.id);
    const results = out.flatMap((m) => (Array.isArray(m.content) ? m.content : [])).filter((b) => b.type === "tool_result").map((b) => b.tool_use_id);
    assert.deepEqual(results, calls, `${name}: calls and results stay paired`);
  }
  const build = (i) => buildTranscript([...past, ...cases[i][2]], { contextWindow: cases[i][1], dropTrailingUser: false });
  for (const [i, b] of build(0).at(-1).content.entries()) assert.ok(b.content.startsWith(`begin${i} `) && b.content.endsWith(` end${i}`), "beginning and end of every result");
  assert.equal(build(1).at(-1).content[0].content, "short", "only the long ones are cut");
  assert.match(build(2).at(-1).content, /^Look: l[^]* what is wrong\?$/);
  assert.equal(build(3).at(-2).content[0].input.file_path, "/f");

  // Calls plus results hardly above the budget: the results alone would still fit, their calls not.
  const edge = [tool("e", "Write", { content: "c".repeat(20_000) }), result("e", "r".repeat(59_000))];
  assert.equal(buildTranscript(edge, { contextWindow: 1000 }).at(-1).content[0].type, "tool_result");
  // Nothing in it to shorten (a round of very many small calls): it stays all the same.
  const many = Array.from({ length: 700 }, (_, i) => `m${i}`);
  assert.equal(buildTranscript([...past, ...many.map((id) => tool(id, "Read", { file_path: "/f" })), ...many.map((id) => result(id, "ok"))], { contextWindow: 1000 }).at(-1).content.length, 700);
  // The input with the preambles, shortened: they no longer count as there, the run sends them again.
  const opening = (n) => buildTranscript([{ role: "input", text: JSON.stringify({ text: "p".repeat(n), beginning: true }) }], { contextWindow: 1000, dropTrailingUser: false });
  assert.deepEqual([opening(50_000).beginningPreserved, opening(70_000).beginningPreserved], [true, false]);
  // Below the budget nothing is touched.
  const fits = buildTranscript([tool("f", "Read"), result("f", "r".repeat(59_000))], { contextWindow: 1000 });
  assert.equal(fits.at(-1).content[0].content.length, 59_000);
});

// The rule for every history, however it was cut: no result without its call, no call without a result, side by side. Random ones
// with large texts, parallel calls, stops in the middle of a round, messages sent into a round and call ids that begin anew in
// every round. Counter-tests: results left where they arrived (without the pairing) => red; `missing` empty => red.
test("no result without its call, no call without a result — for any history and any budget", () => {
  const faults = (out) => {
    const bad = [];
    const ids = (m, type, key) => (Array.isArray(m?.content) ? m.content.filter((b) => b.type === type).map((b) => b[key]).sort() : []);
    out.forEach((m, i) => {
      if (m.role === "assistant" && ids(m, "tool_use", "id").join() !== ids(out[i + 1], "tool_result", "tool_use_id").join()) bad.push(`call at ${i}`);
      if (ids(m, "tool_result", "tool_use_id").length && !ids(out[i - 1], "tool_use", "id").length) bad.push(`result at ${i}`);
    });
    return bad;
  };
  // One result is there, one is missing, the calls alone exceed the budget.
  const stopped = [{ role: "user", text: "go" }, tool("w1", "Write", { content: "x".repeat(62_000) }), tool("b1", "Bash", { command: "npm test" }), result("w1", "ok"), { role: "user", text: "continue" }];
  const out = buildTranscript(stopped, { contextWindow: 32_000 });
  assert.deepEqual(faults(out), []);
  assert.deepEqual(out.at(-1).content.map((b) => b.tool_use_id), ["w1", "b1"]);

  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  const pick = (list) => list[Math.floor(random() * list.length)];
  const long = (c) => c.repeat(pick([5, 100, 3000, 30_000, 90_000, 200_000]));
  for (let k = 0; k < 1500; k++) {
    const rows = [];
    const anew = random() < 0.3;
    let n = 0;
    const rounds = 1 + Math.floor(random() * 4);
    for (let r = 0; r < rounds; r++) {
      rows.push({ role: "user", text: long("u") });
      if (random() < 0.5) rows.push({ role: "assistant", text: long("t") });
      const ids = Array.from({ length: Math.floor(random() * 5) }, (_, i) => (anew ? `call_${i}` : `t${n++}`));
      for (const id of ids) rows.push(tool(id, "Write", { c: long("c") }));
      if (ids.length && random() < 0.15) rows.push({ role: "ask", text: JSON.stringify({ questions: [{ question: "Q?" }] }) });
      if (ids.length && random() < 0.15) rows.push({ role: "user", text: "sent into the round" });
      const stop = random() < 0.4;
      for (const id of ids) if (!stop || random() < 0.5) rows.push(result(id, long("r")));
      if (random() < 0.7) rows.push({ role: "assistant", text: long("e") });
    }
    rows.push({ role: "user", text: "next" });
    const contextWindow = pick([32_000, 128_000, 200_000]);
    const t = buildTranscript(rows, { contextWindow });
    assert.deepEqual(faults(t), [], `history ${k}: ${rows.map((z) => `${z.role}:${z.text.length}`).join(" ")}`);
    assert.ok(t.length || rows.every((z) => z.role === "user"), `history ${k}: empty`);
  }
});

test("attachments of earlier messages stay findable as a PATH", () => {
  const out = buildTranscript([
    { role: "user", text: "What is in the picture?", attachments: [{ file: "abc.png", mime: "image/png" }] },
    { role: "assistant", text: "A cube." },
  ], { attachmentDir: "/attachments/chat1", dropTrailingUser: false });
  assert.match(out[0].content, /\/attachments\/chat1\/abc\.png/);
});

// ── Question cards ───────────────────────────────────────────────────────────
// Claude and Codex keep in their session what the agent learned from a card; the engine only reads it here. Guarded:
// `answers` is an ARRAY (runs/ask.js normalizeAskAnswers) and must not arrive as "0: [object Object]"; a card that a human
// message bypassed must show as closed from the follow-up turn on, not only as "[Question to the user]" (the "card closed"
// notice is not a history row).
const ask = (requestId, ...questions) => ({ role: "ask", text: JSON.stringify({ requestId, questions: questions.map((question) => ({ question, options: [{ label: "A" }, { label: "B" }] })) }) });
const response = (requestId, answers, extra = {}) => ({ role: "ask_answer", text: JSON.stringify({ requestId, answers, ...extra }) });
const wfRow = (kind) => ({ role: "workflow", text: JSON.stringify({ kind, name: "GEO", total: 3 }) });
const texts = (out) => out.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content)));
const TO = "[Question card closed, without a selection]";

test("question answered: per answer the question plus selection/text, verbatim as the agent received it", () => {
  const out = buildTranscript([
    { role: "user", text: "Set up the database." },
    ask("r1", "Which database?", "Where does it live?"),
    response("r1", [
      { header: "DB", question: "Which database?", selected: ["SQLite"], text: "" },
      { header: "Location", question: "Where does it live?", selected: [], text: "in the volume" },
    ]),
    { role: "user", text: "DB: SQLite\nLocation: in the volume" }, // askAnswerDisplay, the user bubble
    { role: "assistant", text: "Taking SQLite in the volume." },
    { role: "user", text: "further" },
  ], { contextWindow: 200_000 });
  const everything = texts(out).join("\n");
  assert.ok(!everything.includes("[object Object]"), everything);
  assert.equal(texts(out)[2], [
    "[Answer to your question — the user selected in the chat]",
    "",
    "Question: Which database?",
    "Selected: SQLite",
    "",
    "Question: Where does it live?",
    "Own answer: in the volume",
    "",
    "Continue on this basis.",
  ].join("\n"));
  assert.ok(!everything.includes(TO), "a selection does not close the card \"without a selection\"");
});

test("question dismissed (dismissAsk): \"card closed, without a selection\" with the reason", () => {
  const out = buildTranscript([
    { role: "user", text: "Go." },
    ask("r1", "Which taxonomy?"),
    response("r1", [], { dismissed: "skip" }),
    { role: "assistant", text: "On to the next step." },
  ], { dropTrailingUser: false });
  const closed = texts(out).find((t) => t.startsWith(TO));
  assert.ok(closed, `no "card closed" line:\n${texts(out).join("\n---\n")}`);
  assert.match(closed, /Your question card is closed: the workflow step it belonged to was skipped\./);
  assert.match(closed, /Question on the card: “Which taxonomy\?”/);
  assert.ok(!texts(out).some((t) => t.includes("Answer to your question")), "no answers, no answer line");
});

test("question bypassed: the human message carries the card-closed notice in the follow-up turn, the completion notice and agent message do not", () => {
  const notice = completionNotice({ agentId: "a-1", description: "On the side", status: "completed", report: "finished" }, { toolUseId: "toolu_x" });
  const post = buildMessage({ from: "Chat B", text: "I am done." });
  const out = buildTranscript([
    { role: "user", text: "Review is running." },
    ask("r1", "Create the issue like this?"),
    { role: "assistant", text: "The card is at the top of the chat." },
    { role: "user", text: notice },
    { role: "user", text: post },
    { role: "user", text: "Do something else first." },
    { role: "assistant", text: "Will do." },
    { role: "user", text: "And one more thing." },
    { role: "assistant", text: "Ok." },
    { role: "user", text: "And now?" }, // current prompt, its turn carries the notice itself (runs/queue.js)
  ], { contextWindow: 200_000 });
  const t = texts(out);
  assert.equal(t.find((x) => x.endsWith("Do something else first.")), [
    TO,
    "Your question card is closed: the human did not choose on it but wrote this turn's message — "
      + "if it answers your question, it counts as the answer, otherwise the question is bypassed. It can no longer be clicked, a selection "
      + "on it will not arrive any more — do not refer to it any more. If you still need the decision, ask again (cbase_ask as a new card "
      + "or in text).",
    "Question on the card: “Create the issue like this?”",
    "",
    "---",
    "",
    "Do something else first.",
  ].join("\n"));
  assert.equal(t.filter((x) => x.includes(TO)).length, 1, `exactly once, on the message that closed it:\n${t.join("\n---\n")}`);
  assert.equal(t.find((x) => x.startsWith("<task-notification>")), notice, "the completion notice closes no card");
  assert.equal(t.find((x) => x.startsWith("<cbase-message")), post, "an agent message closes no card");
  assert.ok(t.includes("And one more thing."), "a closed card is not reported twice");
});

test("question in a running workflow: free text does not close, only the answer or the end does; window from the history rows", () => {
  const out = buildTranscript([
    { role: "user", text: "Build the spec." },
    wfRow("start"),
    ask("r1", "Which taxonomy?"),
    { role: "user", text: "Where did you see the mockup?" }, // side question: the run holds the step at the card
    { role: "assistant", text: "In the design/ folder." },
    response("r1", [], { dismissed: "run-done" }),             // finishWorkflow: dismissAsk before the end row
    wfRow("end"),
    ask("r2", "Another pass?"),
    { role: "user", text: "No, commit first." },         // outside the run: bypassed
    { role: "assistant", text: "Commit." },
  ], { dropTrailingUser: false });
  const t = texts(out);
  assert.equal(t.find((x) => x.endsWith("Where did you see the mockup?")), "Where did you see the mockup?", "the side question does not close");
  const closed = t.filter((x) => x.startsWith(TO));
  assert.equal(closed.length, 2, t.join("\n---\n"));
  assert.match(closed[0], /closed: the workflow run ended\.[\s\S]*“Which taxonomy\?”/);
  assert.match(closed[1], /otherwise the question is bypassed\.[\s\S]*“Another pass\?”[\s\S]*---\n\nNo, commit first\.$/);

  // A run without an end row is still running: no message inside it closes the card.
  const open = buildTranscript([wfRow("start"), ask("r1", "Which taxonomy?"), { role: "user", text: "Side question?" }, { role: "assistant", text: "Answer." }], { dropTrailingUser: false });
  assert.ok(!texts(open).some((x) => x.includes(TO)), texts(open).join("\n---\n"));
});

test("question from cbase_ask: the card sits behind its call's result, never between call and result", () => {
  // This is how the DB holds it: the route writes `ask` DURING the tool call.
  const out = buildTranscript([
    { role: "user", text: "Review is running." },
    { role: "assistant", text: "I will ask." },
    tool("t1", "mcp__cbase__cbase_ask", { questions: [{ question: "Create the issue like this?" }] }),
    ask("r1", "Create the issue like this?"),
    result("t1", JSON.stringify({ ok: true, requestId: "r1" })),
    { role: "assistant", text: "Question asked." },
    { role: "user", text: "Do something else first." },
    { role: "assistant", text: "Ok." },
  ], { dropTrailingUser: false });
  const i = out.findIndex((m) => Array.isArray(m.content) && m.content.some((b) => b.type === "tool_use" && b.id === "t1"));
  assert.ok(i >= 0, JSON.stringify(out));
  assert.equal(out[i + 1].role, "user");
  assert.deepEqual(out[i + 1].content.map((b) => [b.type, b.tool_use_id]), [["tool_result", "t1"]], "the result follows the call immediately");
  assert.equal(out[i + 2].content, "[Question to the user]\nCreate the issue like this?", "the card sits behind the result");
  assert.match(texts(out).find((t) => t.endsWith("Do something else first.")), /^\[Question card closed, without a selection\]/);

  // If the result never came (run aborted), the card sits behind the backfilled result.
  const aborted = buildTranscript([
    { role: "user", text: "go" },
    tool("t1", "mcp__cbase__cbase_ask", {}),
    ask("r1", "Create the issue like this?"),
  ], { dropTrailingUser: false });
  assert.deepEqual(aborted.slice(1).map((m) => (typeof m.content === "string" ? m.content : m.content.map((b) => b.type).join("+"))),
    ["tool_use", "tool_result", "[Question to the user]\nCreate the issue like this?"]);
});

test("question rule: ONE version for openAskOf and the engine transcript (runs/question-history.js)", () => {
  // openAskOf asks with the workflow state of NOW (fixed), the transcript computes the window per row: the same function.
  const rows = [wfRow("start"), ask("r1", "Which taxonomy?"), { role: "user", text: "Side question?" }];
  assert.equal(cardsHistory(rows, { workflowOpen: true }).open?.requestId, "r1", "fixed open: the side question does not close");
  assert.equal(cardsHistory(rows, { workflowOpen: false }).open, null, "fixed closed: it closes, the start row does not count then");
  assert.equal(cardsHistory(rows).open?.requestId, "r1", "from the rows: the run is open");
  assert.equal(cardsHistory([ask("r1", "F?"), response("r1", [{ question: "F?", selected: ["A"], text: "" }])]).open, null, "answered means closed");
  assert.deepEqual([...cardsHistory([ask("r1", "F?"), response("r1", [{ question: "F?", selected: ["A"], text: "" }])]).closedCards.keys()], [], "… and not \"without a selection\"");
  assert.equal(cardsHistory([ask("r1", "F?"), ask("r2", "G?")]).open?.requestId, "r2", "the newest card counts");
  // /clear closes always, even inside a run (like chatBubbles.ts closeAsks and listOpenAsks); no "without a selection",
  // the lookback starts behind it.
  const cleared = [ask("r1", "F?"), { role: "clear", text: JSON.stringify({ cleared: true, at: 1 }) }];
  for (const o of [{}, { workflowOpen: true }, { workflowOpen: false }]) {
    assert.equal(cardsHistory(cleared, o).open, null, `closed after /clear (${JSON.stringify(o)})`);
  }
  assert.equal(cardsHistory([wfRow("start"), ...cleared]).open, null, "also inside a run, from the rows");
  assert.deepEqual([...cardsHistory(cleared).closedCards.keys()], []);
  assert.ok(!texts(buildTranscript([...cleared, { role: "user", text: "Start over." }, { role: "assistant", text: "Gladly." }], { dropTrailingUser: false })).some((t) => t.includes(TO)),
    "the first message after /clear bypasses no card");

  // Bound, not copied: both readers import the rule, and only this file defines it.
  const server = new URL("../electron/server/", import.meta.url);
  const read = (rel) => fs.readFileSync(new URL(rel, server), "utf8");
  assert.match(read("providers/transcript.js"), /import \{[^}]*\bcardsHistory\b[^}]*\} from "\.\.\/runs\/question-history\.js"/);
  assert.match(read("runs/ask.js"), /import \{[^}]*\bcardsHistory\b[^}]*\} from "\.\/question-history\.js"/);
  assert.match(read("runs/ask.js"), /function openAskOf\(chatId\) \{[\s\S]{0,600}?return cardsHistory\(rows,/);
  const defined = [];
  const go = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== "node_modules") go(p); continue; }
      if (!e.name.endsWith(".js")) continue;
      if (/(?:const|let|function)\s+(?:closesCard|cardsHistory)\b/.test(fs.readFileSync(p, "utf8"))) defined.push(path.relative(fileURLToPath(server), p));
    }
  };
  go(fileURLToPath(server));
  assert.deepEqual(defined, ["runs/question-history.js"]);
});

test("empty history yields an empty transcript", () => {
  assert.deepEqual(buildTranscript([], {}), []);
  assert.deepEqual(buildTranscript([{ role: "user", text: "only the current prompt" }], {}), []);
});
