// What a graph workflow tells its models: the input it was started with and the human's answers reach the step they are meant for, and the
// verdicts judge with them. In a chat of each provider; the real server, the providers and the judge are played (chat-tree-harness.mjs).
//   (1) a question first: the first step an agent gets has the input, the next one has not; two questions in a row are two answers, for the
//       step after them alone; the completion check knows what its step worked from
//   (2) a skipped step has told nobody: the next one gets the input. An answer goes with the step that is skipped or released
//   (3) a condition and a loop list behind a question judge with the answer and the input, and the step after them still gets both; a condition
//       behind a step gets the input too: the judge remembers nothing. After a review that was the first to have the input the next step has it not
//   (4) "continue" at the completion check of a parallel step goes on behind its branches; branches that do not merge end the run as failed, there
//       and on a skip
//   (5) the prompts alone: a triggered run with a question first keeps its event block, a parallel step and a review get the input like any
//       other, many answers stay under a cap that says so, a cursor of an earlier release (one answer, no list) reads as before
//
// Sabotages, each seen red: `due` in toldLines false behind a question ⇒ (1)(3)(5); withAnswer without the earlier ones ⇒ (1)(3)(5);
// stepLeft without withoutAnswers ⇒ (1)(2)(5); `inputTold` also when skipped ⇒ (2); a condition, a list, the completion check without toldToJudge
// ⇒ (3), (3), (1); wf.advance instead of onward at "continue" ⇒ (2)(4); no branchesStayOpen there, none on a skip ⇒ (4); reviewPrompt without toldLines ⇒ (5);
// `anew` false in toldLines ⇒ (3); requestHumanReview without stepLeft ⇒ (3).
import assert from "node:assert/strict";
import test from "node:test";
import * as wf from "../electron/server/workflows.js";
import { PROVIDERS, withProviders } from "./chat-tree-harness.mjs";
import { ask, inARow, newFlow, start, step } from "./flow-steps.mjs";

const DONE = '{"done": true, "note": ""}', HALF = '{"done": false, "note": "half"}';
const has = (text, ...words) => words.map((w) => text.includes(w));

for (const provider of PROVIDERS) {
  test(`(1) ${provider}: a question first, two questions in a row`, () => withProviders(async (ctx) => {
    const chat = await ctx.chatAt(provider);
    ctx.verdicts([["whether a work step is DONE", DONE]]);
    const g = await start(ctx, chat, newFlow(ctx.ws, "Two", inARow(ask("q1", "Which place?"), ask("q2", "Which version?"), step("n1", "DEPLOY"), step("n2", "REPORT")), { doneAll: true }), "TICKET-88");
    await g.answer("q1", "STAGING");
    await g.answer("q2", "1.2.3");
    assert.equal(await g.over(), "done");
    const [first] = g.told("n1"), [second] = g.told("n2");
    assert.deepEqual(has(first, "User input at start: TICKET-88", "“Which place?”: STAGING", "“Which version?”: 1.2.3"), [true, true, true], first);
    assert.deepEqual(has(second, "TICKET-88", "STAGING", "1.2.3"), [false, false, false], second);
    assert.ok(ctx.turns().some((t) => t.text.includes(first.split("\n")[0]) && t.text.includes("TICKET-88") && t.text.includes("STAGING")), "that is what the model got");
    const [one, two] = g.rows("gate").map((r) => r.detail.prompt);
    assert.deepEqual([has(one, "TICKET-88", "STAGING", "1.2.3"), has(two, "TICKET-88", "STAGING", "1.2.3")], [[true, true, true], [false, false, false]]);
  }));

  test(`(2) ${provider}: a skipped step, a released step`, () => withProviders(async (ctx) => {
    const chat = await ctx.chatAt(provider);
    ctx.verdicts([["PAINT", HALF], ["whether a work step is DONE", DONE]]);
    const g = await start(ctx, chat, newFlow(ctx.ws, "Skip", inARow(step("n1", "PREPARE", "p", [["gate", "one"]]), step("n2", "FIX"), ask("q", "Which colour?"), step("n3", "PAINT"), step("n4", "TEST", "t", [["gate", "four"]]),
      ask("q2", "Where to?"), step("n5", "SHIP", "s", [["gate", "five"]]), step("n6", "TELL")), { doneAll: true, doneRounds: 1 }), "TICKET-88");
    const skip = async (name) => { await ctx.gate.reached(name); assert.equal((await ctx.call("POST", `/api/chats/${chat.id}/workflow/skip`, {})).body.ok, true); };
    await skip("one");
    await g.answer("q", "BLUE");
    await g.answer("n3", "continue");
    await skip("four");
    await g.answer("q2", "HARBOUR");
    await skip("five");
    assert.equal(await g.over(), "done");
    const told = ["n1", "n2", "n3", "n4", "n5", "n6"].map((n) => has(g.told(n)[0], "TICKET-88", "BLUE", "HARBOUR").map(Number).join(""));
    assert.deepEqual(told, ["100", "100", "010", "000", "001", "000"]);
  }));

  test(`(3) ${provider}: a condition and a loop list behind a question`, () => withProviders(async (ctx) => {
    const chat = await ctx.chatAt(provider);
    ctx.verdicts([["decide ONE condition", '{"yes": true, "note": "ok"}'], ["You produce the list", '["a"]']]);
    const nodes = [{ id: "s", type: "start", title: "Start" }, ask("q", "Deploy?"), { id: "c", type: "condition", title: "Wanted?", text: "The user wants it" }, ask("q2", "Which folders?"),
      { id: "l", type: "loop", title: "Each", text: "the folders the user named" }, step("n", "WORK"), { id: "c2", type: "condition", title: "Asked for?", text: "The user asked for it" }, { id: "e", type: "end", title: "End" }];
    const edges = [["s", "q"], ["q", "c"], ["c", "q2", "true"], ["c", "e", "false"], ["q2", "l"], ["l", "n", "each"], ["n", "l"], ["l", "c2", "done"], ["c2", "e", "true"], ["c2", "e", "false"]].map(([from, to, branch]) => ({ from, to, ...(branch ? { branch } : {}) }));
    const g = await start(ctx, chat, newFlow(ctx.ws, "Judge", [nodes, edges]), "TICKET-88");
    await g.answer("q", "YES-PLEASE");
    await g.answer("q2", "ONLY-DOCS");
    assert.equal(await g.over(), "done", g.run().note);
    const condition = g.rows("decision")[0].detail.prompt, list = g.rows("loop")[0].detail.prompt;
    assert.deepEqual(has(condition, "TICKET-88", "“Deploy?”: YES-PLEASE"), [true, true], condition);
    assert.deepEqual(has(list, "TICKET-88", "YES-PLEASE", "“Which folders?”: ONLY-DOCS"), [true, true, true], list);
    assert.deepEqual(has(g.told("n")[0], "TICKET-88", "YES-PLEASE", "ONLY-DOCS"), [true, true, true]);
    const later = g.rows("decision")[1].detail.prompt;
    assert.deepEqual(has(later, "TICKET-88", "ONLY-DOCS"), [true, false], later);
  }));
}

test("(3) a review is the first to have the input", () => withProviders(async (ctx) => {
  const chat = await ctx.chatAt("claude");
  const g = await start(ctx, chat, newFlow(ctx.ws, "Review", inARow({ ...step("r", "LOOK"), type: "review" }, step("n", "WORK"))), "TICKET-88");
  await g.answer("r", "looks good");
  assert.equal(await g.over(), "done", g.run().note);
  assert.deepEqual([has(g.told("r")[0], "TICKET-88"), has(g.told("n")[0], "TICKET-88", "looks good")], [[true], [false, true]]);
}));

test("(4) \"continue\" at the completion check of a parallel step", () => withProviders(async (ctx) => {
  const chat = await ctx.chatAt("claude");
  ctx.verdicts([["BOTH", HALF], ["whether a work step is DONE", DONE], ["decide ONE condition", '{"yes": true, "note": "ok"}']]);
  const run = async (more, edges, skip = false) => {
    const nodes = [{ id: "s", type: "start", title: "Start" }, { id: "p", type: "parallel", title: "P", text: "BOTH" }, ...["b1", "b2"].map((id) => step(id, id, "x", skip ? [["gate", "both"]] : [])), step("j", "JOIN"), ...more, { id: "e", type: "end", title: "End" }];
    const g = await start(ctx, chat, newFlow(ctx.ws, "Par", [nodes, [["s", "p"], ["p", "b1"], ["p", "b2"], ...edges].map(([from, to, branch]) => ({ from, to, ...(branch ? { branch } : {}) }))], { doneAll: true, doneRounds: 1 }));
    if (skip) { await ctx.gate.reached("both"); await ctx.call("POST", `/api/chats/${chat.id}/workflow/skip`, {}); } else await g.answer("p", "continue");
    await g.over();
    return [g.run().status, g.rows("step").map((r) => r.nodeId)];
  };
  assert.deepEqual(await run([], [["b1", "j"], ["b2", "j"], ["j", "e"]]), ["done", ["p", "j"]]);
  const open = { id: "c", type: "condition", title: "C", text: "Fine?" };
  const apart = [["b1", "c"], ["c", "j", "true"], ["c", "e", "false"], ["b2", "e"], ["j", "e"]];
  assert.deepEqual(await run([open], apart), ["failed", ["p"]]);
  assert.deepEqual(await run([open], apart, true), ["failed", ["p"]]);
}));

test("(5) the prompts alone", () => {
  const base = { workflowName: "W", step: 2, total: 3, loop: null }, node = { id: "n", type: "instruction", title: "N", text: "Work." };
  const event = wf.triggerVars({ kind: "mr_opened", ref: "!23", project: "group/repo", title: "Login", url: "https://git.example.com/23", description: "THE-WHOLE-STORY" });
  const vars = wf.withAnswer({ ...event.vars, input: event.input }, "Really?", "yes");
  for (const text of [wf.instructionPrompt({ ...base, node, vars, answer: vars.answer }), wf.parallelPrompt({ ...base, node, branches: [], vars, answer: vars.answer }), wf.reviewPrompt({ ...base, node, vars })]) {
    assert.deepEqual(has(text, "THE-WHOLE-STORY", "User's answer to the last question: yes"), [true, true], text);
  }
  const later = wf.stepLeft({ at: "n", vars }).vars;
  assert.deepEqual(has(wf.instructionPrompt({ ...base, node, vars: later, answer: later.answer }), "THE-WHOLE-STORY", "Triggering event: New merge request !23", "last question"), [false, true, false]);
  for (const text of [wf.parallelPrompt({ ...base, node, branches: [], vars: { input: "TICKET-88" } }), wf.reviewPrompt({ ...base, node, vars: { input: "TICKET-88" } })]) assert.ok(text.includes("User input at start: TICKET-88"), text);

  let many = { input: "" };
  for (let i = 1; i <= 9; i++) many = wf.withAnswer(many, `Q${i}`, `A${i}-${"x".repeat(2000)}`);
  const text = wf.instructionPrompt({ ...base, node, vars: many, answer: many.answer });
  assert.deepEqual(has(text, "A9-", "“Q8”: A8-", "A1-", "earlier answers of the user omitted"), [true, true, false, true]);
  assert.ok(wf.instructionPrompt({ ...base, node, vars: { answer: "old" }, answer: "old" }).includes("(User's answer to the last question: old)"));
});
