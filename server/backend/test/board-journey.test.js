// The whole board once through, in a tree of a Claude, a Codex and an OpenRouter chat, each of them once on top: a real server in a process of
// its own, real runs, every call through the real MCP server (chat-tree-harness.mjs). What is looked at is what every agent really got as
// its input — digest of the tree, digest of the board, first message, waking message and queue taken together —, and that each thing came to it
// exactly once. The parts by themselves: board-wake, board-report, board-several, board-digest.
//
//   The person writes a rule and tasks. The lead starts a child for one of them and a second one without; the first asks the person and
//   stops, the second takes a task by itself, reports it, and is given one that waits. The person answers; the server is killed in the
//   middle of the turn that answer began, and it is repeated; the child reports, the provider compacts its session, the waiting task goes to the
//   second. At the end nobody has anything left to hear, and a new rule reaches everybody once.
//
// Sabotages, each seen red:
//   digest.js newsFor: what a wake or a report says not left out                                    => the lead
//   child-reports.js given: reportsDelivered / boardPartsDelivered left out                         => once more after the restart
//   digest.js turnDigestForgotten: the running turn's mark not touched                              => the first, after its compaction
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);
process.env.NPX_BIN = "false"; // no browser server: the loop engine would wait for it in every run

import assert from "node:assert/strict";
import test from "node:test";

import { MODEL, plan, withProviders } from "./chat-tree-harness.mjs";

const board = (args) => ["tool", "cbase_board", args];
const report = (text, entry) => ["tool", "cbase_child_chat", { action: "report", state: "done", text, ...(entry ? { entry } : {}) }];
const boardOf = (text) => /<cbase-board>\n([\s\S]*)\n<\/cbase-board>/.exec(text)?.[1] ?? null;
const count = (text, part) => text.split(part).length - 1;

for (const [top, one, two] of [["claude", "codex", "openrouter"], ["codex", "openrouter", "claude"], ["openrouter", "claude", "codex"]]) {
  test(`${top} leads ${one} and ${two}: from the rule to the last report, each thing once`, () => withProviders(async (ctx) => {
    const { waitForQuiet, waitForTruthy, gate, calls, turns } = ctx;
    const ok = async (method, url, body) => { const r = await ctx.call(method, url, body); assert.ok(r.status < 300, `${method} ${url}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
    const lead = await ctx.chatAt(top);
    const person = async (method, rest, body) => (await ok(method, `/api/chats/${lead.id}/board${rest}`, body)).entry;
    const say = async (id, steps) => { await ctx.write(id, steps); await waitForQuiet(); };
    /** Every input of the chat at this provider: there is one chat at each. */
    const inputs = (p) => turns().filter((t) => t.p === p).map((t) => t.text);
    const got = (p, word) => inputs(p).reduce((n, text) => n + count(text, word), 0);

    // The person: a rule, a task, one that waits for it, and one nobody has.
    const rule = await person("POST", "", { title: "Language", text: "RULE-ONE", pinned: true });
    await person("POST", "", { title: "Schema", text: "SCHEMA-TEXT", status: "open" });
    await person("POST", "", { title: "Endpoint", text: `ENDPOINT-TEXT ${plan([report("ENDPOINT-DONE", "b3"), ["say", "bye"]])}`, status: "open", after: ["b2"] });
    await person("POST", "", { title: "Docs", text: "DOCS-TEXT", status: "open" });

    // The lead: a child for b2, which asks the person and stops there, and a second one, which reports that it is ready.
    const start = (title, model, steps, more = {}) => ["tool", "cbase_child_chat", { action: "start", title, model: MODEL[model], task: plan(steps), ...more }];
    await say(lead.id, [
      start("First", one, [board({ action: "create", title: "Which colour?", mention: ["human"] }), ["say", "asked"]], { entry: "b2" }),
      start("Second", two, [report("SECOND-READY"), ["say", "ready"]]), ["say", "started"],
    ]);
    assert.deepEqual(calls().filter((c) => c.error), []);
    const { members } = await ok("GET", `/api/chats/${lead.id}/tree`);
    const [first, second] = ["First", "Second"].map((t) => members.find((m) => m.title === t));
    assert.equal(first.state, "waiting_for_human");

    // The second one takes a task nobody has and finishes it; then the lead gives it the one that still waits.
    await say(second.id, [board({ action: "take", id: "b4" }), report("DOCS-DONE", "b4"), ["say", "done"]]);
    const before = inputs(two).length;
    await say(lead.id, [board({ action: "change", id: "b3", version: 3, assignee: `chat:${second.id}` }), ["say", "given"]]);
    assert.equal(inputs(two).length, before, "nobody is woken for a task that waits");

    // The person answers. The turn it begins dies with the server, is repeated, sets the waiting task free and is compacted.
    await person("POST", "/b5/replies", { text: `ANSWER-BLUE ${plan([["gate", "answered"], report("SCHEMA-DONE", "b2"), ["compact"], ["say", "bye"]])}` });
    await gate.reached("answered");
    await ctx.crash();
    gate.open("answered");
    await waitForTruthy(async () => (await ok("GET", `/api/chats/${lead.id}/board/b3`)).entry.status === "done", "the last task is done");
    await waitForQuiet();
    assert.deepEqual(calls().filter((c) => c.error), []);

    // Everybody takes one more turn and hears what no message told it; then there is nothing left.
    for (const id of [lead.id, first.id, second.id]) await say(id, [["say", "x"]]);
    const words = ["RULE-ONE", "SCHEMA-TEXT", "SECOND-READY", "DOCS-DONE", "ANSWER-BLUE", "SCHEMA-DONE", "ENDPOINT-TEXT", "ENDPOINT-DONE"];
    const heard = Object.fromEntries([top, one, two].map((p) => [p, words.map((w) => got(p, w))]));
    assert.deepEqual(heard, {
      [top]: [1, 0, 1, 1, 0, 1, 0, 1],
      // The rule again after the compaction, the answer again in the turn that was repeated.
      [one]: [2, 1, heard[one][2], heard[one][3], 2, 0, 0, 1],
      [two]: [1, 0, 0, 0, 0, 1, 1, 0],
    });
    assert.ok(heard[one][2] + heard[one][3] >= 1, "the first hears what the second did");
    for (const line of ['- [b5] "Which colour?": new, by "First"', '- [b5] "Which colour?": 1 new reply, by the person']) {
      assert.equal(inputs(top).filter((t) => (boardOf(t) ?? "").includes(line)).length, 1, `the lead, in its digest: ${line}`);
    }
    assert.deepEqual(inputs(top).flatMap((t) => (boardOf(t) ?? "").split("\n").filter((l) => l.includes("now done"))), [], "every task the lead heard of by a report, and not again");
    for (const [p, id] of [[top, lead.id], [one, first.id], [two, second.id]]) {
      const all = (await ctx.messages(id)).map((m) => m.text);
      assert.equal(new Set(all).size, all.length, `${p}: no message twice: ${all.join("\n---\n")}`);
      await say(id, [["say", "x"]]);
      assert.equal(boardOf(inputs(p).at(-1)), null, `${p}: nothing left to hear: ${boardOf(inputs(p).at(-1))}`);
    }
    // The person changes the rule: everybody, once.
    await person("PATCH", "/b1", { version: rule.version, text: "RULE-TWO" });
    for (let i = 0; i < 2; i++) for (const id of [lead.id, first.id, second.id]) await say(id, [["say", "x"]]);
    assert.deepEqual([top, one, two].map((p) => got(p, "RULE-TWO")), [1, 1, 1]);
    const { entries } = await ok("GET", `/api/chats/${lead.id}/board`);
    assert.deepEqual(entries.map((e) => [e.id, e.status, e.forYou]).sort(), [["b1", null, false], ["b2", "done", false], ["b3", "done", false], ["b4", "done", false], ["b5", null, false]]);
  }, { childProcess: true }));
}
