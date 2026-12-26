// The provider refuses the WORDS of another chat's report. The block of the tree (chats/tree.js treeDigest) would say them again in front of every input,
// for what nobody read is told anew, and no turn of the chat would ever begin. So it is the same as with an entry of the board, in the same memory
// (board/digest.js "WHAT THE PROVIDER REFUSES"): after two refused inputs in a row a report is only named, with its chat, its state and the call that
// reads it. The rule for the board: board-refused.test.js, board-digest-text.test.js (25).
//
//   (1) real server, every provider: two refused inputs, then the chat goes on; the report is named once, the person reads whose words they are,
//       and the child's next report is told in full; the call that is printed reads the chat
//   (2) Claude, Codex: the report came as a message, which the provider refused: the new session is told of it by the block, first in full, then by its name
//   (3) what is left out and how it reads; a stop, an accepted input, another chat, another model, a new report, another title and role; after a compaction
//   (4) a chat that came, moved into the archive, or is gone
//   (5) with the board: both blocks in one refused input, each remembered by itself; the board's part does not say again what a named report brings
//   (6) the limits of the block hold with the line that explains it
//
// Counter-tests (sabotage ⇒ red):
//   digest.js turnDigest: `held` not passed to the tree's block                                   => (1), (2), (3), (4), (5)
//   digest.js turnDigest: only what the board's block quotes remembered                           => (1), (2), (3), (4), (5)
//   digest.js rememberRefusal: held after the first refusal                                       => (1), (2), (3), (4), (5)
//   digest.js rememberRefusal: no row about other chats                                           => (1), (3), (4), (5)
//   digest.js refusedBy: the model not asked                                                      => (3)
//   tree.js words: the title said whatever is held / that of a chat that is gone / the role       => (1) to (5) / (4) / (4)
//   tree.js words: a title or a role known by its chat alone, not by its wording                  => (3), (4) / (4)
//   tree.js standOf: `held` not asked                                                             => (1), (2), (3), (4)
//   tree.js treeDigest: REPORT_LEFT_OUT not said / not counted in the lines / in the characters   => (1), (2), (3), (5), (6) / (6) / (6)
//   tree.js treeDigest: a named report not among `told`                                           => (6)
process.env.CBASE_SWEEP_MS = String(24 * 3_600_000);
process.env.NPX_BIN = "false"; // no browser server: the loop engine would wait for it in every run

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { initArtifacts } from "../electron/server/artifacts.js";
import { boardChange, createEntry, reportTask } from "../electron/server/board/change.js";
import { turnDigest, turnDigestForgotten, turnDigestSeen } from "../electron/server/board/digest.js";
import { DIGEST_CHARS_MAX, DIGEST_LINES_MAX, REPORT_LEFT_OUT, treeDigest } from "../electron/server/chats/tree.js";
import * as store from "../electron/server/store.js";
import { MODEL, PROVIDERS, plan, withProviders } from "./chat-tree-harness.mjs";

const POISON = "NOT-THIS-WORD";
const FAILS = [["refuse", POISON], ["say", "ANSWERED"]];
const blockOf = (text) => /<cbase-tree>\n([\s\S]*?)\n<\/cbase-tree>/.exec(text || "")?.[1].split("\n") ?? null;
const reads = (id) => `To read it: cbase_agents_list {"view":"chat","chatId":"${id}"}`;
const rowsAbout = (id) => store.listMessages(id).filter((r) => r.role === "hint" && /anderer Chats dieses Baums|other chats of this tree/.test(r.text)).map((r) => r.text);
const answers = (id) => store.listMessages(id).filter((r) => r.role === "assistant" && r.text === "ANSWERED").length;

const scene = (fn) => withProviders(async (ctx) => {
  const inputs = async (id, words = "", steps = FAILS) => {
    const n = ctx.turns().length;
    await ctx.call("POST", `/api/chats/${id}/message`, { text: `${words} ${plan(steps)}` });
    await ctx.waitForQuiet();
    return ctx.turns().slice(n);
  };
  await fn({ ...ctx, inputs });
});

for (const p of PROVIDERS) {
  test(`(1) ${p}: a report the provider does not take is left out after two refused inputs`, () => scene(async ({ chatAt, kid, inputs, call, waitForQuiet }) => {
    const lead = await chatAt(p);
    await inputs(lead.id, "", [["say", "hello"]]);
    const a = await kid(lead.id, "Anna", [["report", "done", `It says ${POISON}.`], ["say", "a"]], { model: MODEL[p], wake: "never" });
    await waitForQuiet();
    const full = [`- "Anna" (chat:${a.id}) — done: It says ${POISON}.`];
    const named = [REPORT_LEFT_OUT, `- chat:${a.id} — done (words left out). ${reads(a.id)}`];
    const seen = [];
    for (let i = 0; i < 4; i++) seen.push([(await inputs(lead.id, `WORD-${i}`)).map((t) => blockOf(t.text)), answers(lead.id)]);
    assert.deepEqual(seen, [[[full], 0], [[full, full, named], 1], [[null], 2], [[null], 3]]);
    assert.equal(rowsAbout(lead.id).length, 1);
    assert.match(rowsAbout(lead.id)[0], /"Anna"/);
    const read = await call("GET", `/api/chats/${lead.id}/communication?view=chat&chatId=${a.id}`);
    assert.equal(read.status, 200, "the call reads that chat");

    store.addReport(a.id, { state: "question", text: "Which one?", due: false });
    const [next] = await inputs(lead.id);
    assert.deepEqual(blockOf(next.text), [`- chat:${a.id} — question: Which one?`]);
  }));

  if (p !== "openrouter") test(`(2) ${p}: a report that came as a message`, () => scene(async ({ chatAt, kid, inputs, turns, waitForQuiet }) => {
    const lead = await chatAt(p);
    await inputs(lead.id, "", [["say", "hello"]]);
    const other = await chatAt(p);
    await inputs(other.id, `From here on the provider refuses ${POISON}.`);
    const a = await kid(lead.id, "Anna", [["report", "done", `It says ${POISON}.`], ["say", "a"]], { model: MODEL[p] });
    await waitForQuiet();
    const seen = [];
    for (let i = 0; i < 4; i++) seen.push([(await inputs(lead.id, `WORD-${i}`)).map((t) => blockOf(t.text)), answers(lead.id)]);
    // In the new session, where the message is no more, the block tells of the report, and the provider refuses that as well.
    const full = [`- "Anna" (chat:${a.id}) — done: It says ${POISON}.`], named = [REPORT_LEFT_OUT, `- chat:${a.id} — done (words left out). ${reads(a.id)}`];
    assert.deepEqual(seen, [[[null, full, named], 1], [[null], 2], [[null], 3], [[null], 4]]);
  }));
}

/** root with a and b, a with c; `root` has heard of all of them. */
function withFamily(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-tree-refused-"));
  try {
    store.initStore(dir);
    initArtifacts(dir);
    store.createWorkspace({ id: "ws", name: "W", path: "/w", createdAt: 1 });
    for (const [id, parentChatId = null] of [["root"], ["a", "root"], ["b", "root"], ["c", "a"]]) store.createChat({ id, workspaceId: "ws", kind: "normal", title: id.toUpperCase(), provider: "claude", model: "one", parentChatId, createdAt: 1, updatedAt: 1 });
    for (const id of ["root", "a", "b", "c"]) store.setSeen(id, { reportId: 0, members: Object.fromEntries(["root", "a", "b", "c"].filter((x) => x !== id).map((x) => [x, { t: x.toUpperCase(), a: 0 }])) });
    run();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
/** One turn of `id`: → its input. */
function input(id, how = "accepted") {
  const d = turnDigest(store.getChat(id));
  d?.carried();
  turnDigestSeen(id, { accepted: how === "accepted", refused: how === "refused" });
  return d?.text ?? null;
}
const block = (id, how) => blockOf(input(id, how));
const report = (id, text, more = {}) => store.addReport(id, { state: "done", text, due: false, ...more });

test("(3) a report, a title and a role that were refused twice in a row", () => withFamily(() => {
  report("a", "one", { refs: ["x.md"] });
  const full = ['- "A" (chat:a) — done: one [x.md]'], named = [REPORT_LEFT_OUT, `- chat:a — done (words left out). ${reads("a")}`];
  assert.deepEqual([block("root", "refused"), block("root", "stopped"), rowsAbout("root").length], [full, full, 0], "once is not enough, a stop is nothing");
  assert.deepEqual([block("root", "refused"), rowsAbout("root").length], [full, 1]);
  assert.deepEqual([block("root", "stopped"), block("root"), block("root")], [named, named, null], "named until the chat has read it");
  assert.equal(rowsAbout("root").length, 1);
  assert.deepEqual(block("b"), full, "only the chat whose provider refused it");

  // What the session forgot is told again, not those words.
  turnDigestForgotten("root");
  assert.deepEqual(block("root"), [REPORT_LEFT_OUT, `- chat:a — done (words left out). ${reads("a")}`, '- "C" (chat:c) — no report yet', '- "B" (chat:b) — no report yet']);

  // The next report is another one; the title comes again when it is another one.
  report("a", "two");
  assert.deepEqual(block("root", "refused"), ["- chat:a — done: two"]);
  assert.deepEqual(block("root"), ["- chat:a — done: two"], "one refusal of these words");
  report("a", "three");
  store.updateChat("a", { title: "Anna" });
  assert.deepEqual(block("root", "refused"), ['- "Anna" (chat:a) — done: three']);
  store.updateChat("a", { title: "Anne" });
  assert.deepEqual(block("root", "refused"), ['- "Anne" (chat:a) — done: three']);
  assert.deepEqual(block("root"), [REPORT_LEFT_OUT, `- "Anne" (chat:a) — done (words left out). ${reads("a")}`], "that title stood in one of them only");

  // With an accepted input between two refusals the count begins anew.
  report("b", "x");
  block("root", "refused");
  block("root");
  report("b", "y");
  assert.deepEqual([block("root", "refused"), block("root")], [['- "B" (chat:b) — done: y'], ['- "B" (chat:b) — done: y']]);

  // Another model may take them.
  store.updateChat("root", { model: "two" });
  turnDigestForgotten("root");
  assert.ok(block("root").includes('- "Anne" (chat:a) — done: three'));
}));

test("(4) chats that came, went into the archive or are gone", () => withFamily(() => {
  store.setChatRole("b", "Reviews");
  store.setSeen("root", { reportId: 0, members: { a: { t: "A", a: 0 }, c: { t: "C", a: 0 } } });
  const full = ['- new: "B" (chat:b) — role: Reviews'];
  assert.deepEqual([block("root", "refused"), block("root", "refused")], [full, full]);
  assert.deepEqual([block("root"), block("root")], [["- new: chat:b"], null]);
  assert.match(rowsAbout("root")[0], /"B"/);
  store.setChatRole("b", "Writes");
  turnDigestForgotten("root");
  assert.ok(block("root").includes("- chat:b — no report yet — role: Writes"));
  store.archiveChat("b", 3);
  assert.deepEqual(block("root"), ["- archived: chat:b"]);
  store.deleteChat("b");
  assert.deepEqual(block("root"), ["- deleted: a chat (words left out)"]);
}));

test("(5) the tree and the board in one refused input", () => withFamily(() => {
  const act = (actor, compute) => { const r = boardChange("root", actor, compute); assert.ok(!r.refused, JSON.stringify(r.refused)); return r.result; };
  const { id } = act("a", (b) => createEntry(b, { title: "Job", status: "open", assignee: "a" }));
  input("root");
  act("a", (b) => reportTask(b, id, { state: "done", text: "one", refs: [] }));
  report("a", "one", { refs: [`board:b${id}`] });
  const full = [`- "A" (chat:a) — done: one [board:b${id}]`];
  for (const how of ["refused", "refused"]) assert.deepEqual([block("root", how), turnDigest(store.getChat("root")).text.includes("<cbase-board>")], [full, false], "the report says it");
  const text = input("root");
  assert.deepEqual([blockOf(text)[1], text.includes("<cbase-board>")], [`- chat:a — done (words left out). ${reads("a")}`, false], "and still does");

  act("a", (b) => createEntry(b, { title: "Rule", text: "never", pinned: true }));
  report("a", "two");
  for (const how of ["refused", "refused"]) assert.match(input("root", how), /done: two\n[\s\S]*\nRule\nnever\n/);
  const both = input("root");
  assert.ok(both.includes(`- chat:a — done (words left out). ${reads("a")}`) && both.includes(`- [b${id + 1}] (words left out)`) && !/done: two|never\n/.test(both), both);
  const rows = store.listMessages("root").filter((r) => r.role === "hint").map((r) => r.text);
  assert.deepEqual([rowsAbout("root").length, rows.filter((t) => t.includes(`b${id + 1} "Rule"`)).length], [2, 1], "a row for each");
}));

test("(6) the limits of the block", () => withFamily(() => {
  const names = Array.from({ length: 20 }, (_, i) => `00000000-0000-4000-8000-0000000000${String(i).padStart(2, "0")}`);
  for (const id of names) {
    store.createChat({ id, workspaceId: "ws", kind: "normal", title: "K", provider: "claude", model: "one", parentChatId: "root", createdAt: 2, updatedAt: 2 });
    report(id, "x");
  }
  const held = Object.fromEntries(names.map((id) => [`r${store.lastReport(id).id}`, id]));
  const some = treeDigest(store.getChat("root"), "", { held });
  assert.ok(some.text.includes(REPORT_LEFT_OUT) && some.text.length <= DIGEST_CHARS_MAX && some.text.split("\n").length <= DIGEST_LINES_MAX, some.text);
  assert.equal(some.told.length, some.text.split("(words left out). To").length - 1);
  // One held report among short ones: the twelve lines are what ends it.
  const one = treeDigest(store.getChat("root"), "", { held: { [`r${store.lastReport(names[0]).id}`]: names[0] } }).text.split("\n");
  assert.deepEqual([one.includes(REPORT_LEFT_OUT), one.length], [true, DIGEST_LINES_MAX]);
  assert.match(one.at(-2), /^- 33 more /);
}));
