// Open agenda items nobody has touched for days: they show their age, the agenda keeper looks at them again, and the main agent is told
// once. Invented data throughout.
//   (1) what is old, whose notes are cut, which items are due (oldest unchecked first, never a locked one, a checked one only after
//       something was said AND a day has passed)
//   (2) the passages: by reference (abbreviated repo, range, link) and by words, only what was written after the item was touched last
//   (3) the turn block and the tool: age per open leaf, the oldest in a part of their own, cut notes and how to read the rest; the part
//       with the request only for the main agent; the rule in prompt and tool
//   (4) the tick starts a check run in a quiet chat, also when nothing is new; the finding needs a row and its real words; the agenda stays
//       as it is; ONE hint for the next input, no turn; not told twice; nothing old, no run; an item without a passage costs no run; the
//       watermark of the history run stays
//   (5) a failed run is made up for: later, at growing distance, also in a chat that is quiet for good; the route says that the keeper does
//       not get through, and stops saying it after a run that finished
//   (6) delete paths: the memory of the checks falls with its chat
//
// COUNTER-TESTS (sabotage => what turns red):
//   store/agenda-age.js oldPoints without the sort => (1) and (3); shortNotes without `old` => (3); old-points.js duePoints without the lock filter
//   => (1), without RECHECK_AFTER_MS => (1); passagesFor without `p.at > point.since` => (2) and (4); samePlace always false => (2);
//   agenda-block.js without the part of the oldest => (3); mcp/tools/agenda.js `own` without the markers => (3); trigger.js tick without
//   keeperLook => (4) and (5); old-check.js noteFindings without provenBy => (4); without `hintRow` => (4); without the branch for "open" => (4);
//   set.js without the line for `oldCheck` => (4); input.js with ROW_ANALYSIS always => (4); outer-loop.js
//   outerLoopLastFinishedRun without `old_check = ''` => (4); trigger.js retryDue always true => (5); keeper-trouble.js returning null => (5);
//   chats/erase.js without deleteAgendaChecks => (6)
//
// Run: node --test server/backend/test/agenda-old-items.test.js

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";
import { fileURLToPath } from "node:url";

import * as store from "../electron/server/store.js";
import { AGENDA_CLOSE_RULE, OLD_ITEMS_RULE } from "../electron/mcp/agenda-title-rule.js";
import { agendaTools } from "../electron/mcp/tools/agenda.js";
import { duePoints, historyIndex, passagesFor, provenBy, referencesOf } from "../electron/server/agenda/old-points.js";
import { OLD_HINT_SOURCE } from "../electron/server/agenda/old-check.js";
import { outerLoopSet } from "../electron/server/outerloop/set.js";
import { outerLoopTickNow, retryDue } from "../electron/server/outerloop/trigger.js";
import { FRAME_IDENTIFIER_LINE } from "../electron/server/outerloop/input.js";
import { agendaFence } from "../electron/server/runs/agenda-block.js";
import { buildSystemPrompt } from "../electron/server/runs/system-prompt.js";
import { fakeClaude, LOCATION, withAgentsServer } from "./agent-harness.mjs";

const json = async (url, init = {}) => {
  const r = await fetch(url, { ...init, headers: { "Content-Type": "application/json", Connection: "close" } });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
const NOW = Date.UTC(2026, 4, 20, 12);
const MODEL = "claude-haiku-4-5-20251001";
const item = (id, days, extra = {}) => ({ id, parent: null, text: `Item ${id}`, note: "", status: "open", createdAt: NOW - 90 * DAY, changedAt: NOW - days * DAY, ...extra });

test("(1) what is old, whose notes are cut, which items are due", () => {
  const steps = [item("s1", 5), item("s2", 1), item("s3", 40), item("s4", 50, { status: "done" }), item("s5", 60), item("s6", 4, { parent: "s5" }), item("s7", 0, { changedAt: 0, createdAt: 0 })];
  assert.deepEqual(store.oldPoints(steps, NOW).map((p) => p.id), ["s3", "s1", "s6"], "open leaves only, the oldest first; a time that is unknown is not old");
  assert.deepEqual(steps.map((s) => store.untouchedDays(s, NOW)), [5, 1, 40, 50, 60, 4, 0]);

  const long = "word ".repeat(100).trim();
  const { notes, cut } = store.shortNotes([item("a", 0, { note: long }), item("b", 1, { note: long }), item("c", 9, { note: long }), item("d", 9, { note: "short" })], NOW, { whole: 600, cut: 40 });
  assert.equal(notes.get("a"), long, "the one touched last stands whole");
  assert.match(notes.get("b"), /^word .{1,40} …$/, "no room left");
  assert.match(notes.get("c"), /^word .{1,40} …$/, "old: always cut");
  assert.equal(notes.get("d"), "short");
  assert.equal(cut, 2);

  const agenda = { steps: [item("s1", 5), item("s3", 40), item("s8", 30, { upkeepLock: "done" }), item("s9", 20)] };
  assert.deepEqual(duePoints(agenda, { now: NOW }).map((p) => p.id), ["s3", "s9", "s1"], "never the one the main agent took back");
  const checks = (at) => new Map([["s3", { since: agenda.steps[1].changedAt, at, untilId: 10, hintRow: 0 }], ["s9", { since: 1, at: NOW, untilId: 10, hintRow: 0 }]]);
  const due = (at, lastId) => duePoints(agenda, { now: NOW, checks: checks(at), lastId }).map((p) => p.id);
  assert.deepEqual(due(NOW - 2 * DAY, 10), ["s9", "s1"], "checked, nothing said since: not again; s9 was touched after its check");
  assert.deepEqual(due(NOW - HOUR, 11), ["s9", "s1"], "something said, but checked an hour ago");
  assert.deepEqual(due(NOW - 2 * DAY, 11), ["s9", "s1", "s3"], "both: behind the unchecked ones");
});

test("(2) the passages that speak about an item", () => {
  assert.ok(referencesOf("web-app!14–!16").some((r) => r.kind === "!" && r.value === 15), "a range names what lies in it");
  assert.ok(referencesOf("https://git.example.org/a/b/-/merge_requests/7").some((r) => r.kind === "!" && r.value === 7));
  const point = { id: "s4", text: "wa!12 export invoices: get it merged", note: "", since: 100 };
  const rows = [
    { id: 1, role: "assistant", text: "web-app!12 is merged.", at: 50 },
    { id: 2, role: "assistant", text: "Something about the weather in the office.", at: 150 },
    { id: 3, role: "assistant", text: "web-app!12 is merged since this morning.", at: 160 },
    { id: 4, role: "assistant", text: "billing!12 is merged.", at: 170 },
    { id: 5, role: "user", text: "The export of the invoices works now, thanks.", at: 180 },
    { id: 6, role: "assistant", text: "Ticked off: s4. Next is s40.", at: 190 },
  ];
  assert.deepEqual(passagesFor(point, historyIndex(rows)).map((p) => p.row), [3, 5, 6], "not what is older than the last touch, not another repo, not other matters");
  assert.deepEqual(passagesFor(point, historyIndex(rows.slice(0, 2))), []);
  assert.ok(provenBy("It is **merged** since\nthis morning.", "“is merged since this morning”"), "markup, quotation marks and line breaks do not matter");
  assert.equal(provenBy("It is merged.", "it was rolled out"), false);
  assert.equal(provenBy("It is merged.", "merged"), false, "one word proves nothing");
});

test("(3) the turn block, the tool and the rule", async () => {
  const steps = [item("s1", 0, { note: "fresh note" }), item("s2", 12, { note: "old ".repeat(200) }), item("s3", 30, { parent: null }), item("s4", 2)];
  const block = agendaFence({ title: "T", steps, changedAt: NOW }, new Map(), { now: NOW });
  assert.match(block, /- s1 \[open\] Item s1\n {2}Note: fresh note\n/);
  assert.match(block, /- s2 \[open · untouched 12 d\] Item s2\n {2}Note: old .{0,140} …\n/);
  assert.match(block, /- s4 \[open · untouched 2 d\] Item s4\n/);
  assert.match(block, /1 note cut, marked "…" at the end: cbase_agenda with id shows the whole one/);
  const part = block.slice(block.indexOf(OLD_ITEMS_RULE));
  assert.ok(block.includes(OLD_ITEMS_RULE), "the part of their own");
  assert.match(part, /\n- s3, 30 d: Item s3\n- s2, 12 d: Item s2\n<\/cbase-agenda>/, "the oldest first, and only the old ones");
  const many = Array.from({ length: 40 }, (_, i) => item(`s${i + 1}`, 5 + i, { note: "n".repeat(500) }));
  const big = agendaFence({ title: "T", steps: many, changedAt: NOW }, new Map(), { now: NOW });
  assert.ok(big.length < 12_000, `40 items with 20,000 characters of notes: ${big.length}`);
  assert.match(big, /\(10 of 40\)/);
  assert.equal(agendaFence({ title: "T", steps: [item("s1", 0)] }, new Map(), { now: NOW }).includes(OLD_ITEMS_RULE), false, "nothing old, no part");

  assert.ok(buildSystemPrompt("", { agenda: true }).includes(AGENDA_CLOSE_RULE));
  assert.ok(agendaTools.find((x) => x.name === "cbase_agenda_write").description.includes(AGENDA_CLOSE_RULE));

  await withAgentsServer(async ({ base, chat }) => {
    const put = await json(`${base}/api/chats/${chat.id}/agenda`, { method: "PUT", body: JSON.stringify({ title: "T", steps: [{ op: "fresh", text: "Old one", note: "x".repeat(900) }, { op: "fresh", text: "New one", note: "y".repeat(900) }] }) });
    assert.equal(put.status, 200);
    age(chat.id, { s1: 8 });
    const read = (env, args = {}) => callTool({ CBASE_BASE_URL: base, CBASE_CHAT_ID: chat.id, ...env }, "cbase_agenda", args);
    const r = await read({});
    assert.equal(r.agenda.steps[0].untouched, "8 d");
    assert.equal(r.agenda.steps[1].untouched, undefined);
    assert.ok(r.agenda.steps[0].note.length < 200 && r.agenda.steps[0].note.endsWith(" …"));
    assert.equal(r.agenda.steps[1].note.length, 900);
    assert.match(r.oldestFirst, /s1 \(8 d\) Old one$/);
    assert.match(r.notesCut, /^1 notes are cut/);
    assert.equal(Object.keys(r.agenda)[0], "version", "what a cut answer loses is its end");
    assert.equal((await read({}, { id: "s1" })).agenda.steps[0].note.length, 900, "with id the whole note");
    assert.equal((await read({ CBASE_AGENT_DEPTH: "1" })).oldestFirst, undefined, "a subagent may not close them");
    // The clients read the whole agenda, uncut.
    assert.equal((await json(`${base}/api/chats/${chat.id}/agenda`)).body.agenda.steps[0].note.length, 900);
  });
});

// One call through the real MCP server, with the environment of a run.
async function callTool(env, name, args) {
  const child = spawn(process.execPath, [fileURLToPath(new URL("../electron/mcp/cbase-mcp.js", import.meta.url))], { env: { ...process.env, ...env }, stdio: ["pipe", "pipe", "inherit"] });
  try {
    const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    const rpc = async (id, method, params) => {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      for (;;) { const m = JSON.parse((await lines.next()).value); if (m.id === id) return m.result; }
    };
    await rpc(1, "initialize", { protocolVersion: "2025-06-18" });
    return JSON.parse((await rpc(2, "tools/call", { name, arguments: args })).content[0].text);
  } finally { child.stdin.end(); child.kill(); }
}

// The items of a chat as if they had been touched last so many days ago (a second write path only for this test).
function age(chatId, days, now = Date.now()) {
  store.agendaChange(chatId, (old) => ({ ...old, steps: old.steps.map((s) => (days[s.id] === undefined ? s : { ...s, changedAt: now - days[s.id] * DAY, createdAt: now - 90 * DAY })) }));
}

// The check run in the fake: it reads its input like a model, reports first words that stand nowhere, then the real ones of every passage
// that says "is merged", and writes what it got.
const KEEPER = `
if (joined.includes(${JSON.stringify(FRAME_IDENTIFIER_LINE)})) {
  const old = text.includes("<old-items");
  const out = { old, text, frame: joined };
  if (old) {
    const version = Number(/<old-items version="(\\d+)"/.exec(text)[1]);
    const steps = [];
    for (const m of text.matchAll(/<item id="(s\\d+)"[\\s\\S]*?<\\/item>/g)) {
      const hit = /\\[row (\\d+) [^\\]]*\\] ([^\\n]*is merged[^\\n]*)/.exec(m[0]);
      if (hit) steps.push({ op: "verdict", id: m[1], is: "settled", row: Number(hit[1]), quote: hit[2], why: "the merge settled it" });
    }
    if (steps.length) {
      out.wrong = textOf(await mcpCall("cbase_agenda_maintain", { base: version, steps: [{ ...steps[0], quote: "was rolled out to everybody" }] }));
      out.close = textOf(await mcpCall("cbase_agenda_maintain", { base: version, steps: [{ op: "status", id: steps[0].id, status: "done" }] }));
      out.open = textOf(await mcpCall("cbase_agenda_maintain", { base: version, steps: [{ op: "verdict", id: steps[0].id, is: "open" }] }));
      out.right = textOf(await mcpCall("cbase_agenda_maintain", { base: version, steps }));
    }
  }
  fs.writeFileSync(path.join(LOCATION, "keeper-" + Date.now() + "-" + process.pid + ".json"), JSON.stringify(out));
  finished();
  if (fs.existsSync(path.join(LOCATION, "broken"))) { say({ type: "result", subtype: "error_during_execution", is_error: true, result: "402 no credit", session_id: "k" }); return; }
  say({ type: "result", result: "Looked at the old items.", session_id: "k" });
  return;
}
fs.writeFileSync(path.join(LOCATION, "turn-" + process.pid + ".json"), JSON.stringify({ text }));
finished(); say({ type: "result", result: "finished", session_id: "main-session" });
`;
const inputs = (root) => fs.readdirSync(root).filter((n) => /^keeper-.*\.json$/.test(n)).sort().map((n) => JSON.parse(fs.readFileSync(path.join(root, n), "utf8")));
const runsOf = (agent) => store.outerLoopRunsOfAgent(agent.id).items;
const hints = (chatId) => store.openHints(chatId).filter((h) => h.source === OLD_HINT_SOURCE);

function keeperOn(ws, chat) {
  const k = store.outerLoopAgendaKeeper(ws.id);
  store.changeOuterLoopAgent(k.id, { provider: "claude", model: MODEL });
  store.setOuterLoopActive(k.id, chat.id, true, 0);
  return store.outerLoopAgent(k.id);
}
const settled = (waitForTruthy, agent, n) => waitForTruthy(() => runsOf(agent).length === n && runsOf(agent).every((r) => ["finished", "error", "aborted"].includes(r.state)), `${n} ended runs`);
const write = (base, chatId, steps) => json(`${base}/api/chats/${chatId}/agenda`, { method: "PUT", body: JSON.stringify({ steps }) });

test("(4) a check run: from the tick, in a quiet chat; proof, one hint, not twice", async () => {
  await withAgentsServer(async ({ base, ws, chat, root, waitForTruthy }) => {
    const now = Date.now();
    const keeper = keeperOn(ws, chat);
    await write(base, chat.id, [{ op: "fresh", text: "shop!12 export invoices: get it merged" }, { op: "fresh", text: "Ask the printer company for an offer" }, { op: "fresh", text: "shop!15 new footer: get it merged" }]);
    age(chat.id, { s1: 10, s2: 9, s3: 1 }, now);
    store.addMessage(chat.id, "assistant", "shop!12 was opened.", now - 20 * DAY);
    store.addMessage(chat.id, "assistant", "shop!12 is merged, the invoices export runs.", now - 2 * DAY);
    const last = store.addMessage(chat.id, "assistant", "shop!15 is merged as well.", now - DAY / 2)?.id ?? store.messageStats(chat.id).lastId;
    // Everything there is has been read by a history run: nothing new, no trigger will ever come.
    store.createOuterLoopRun({ id: "history", agentId: keeper.id, chatId: chat.id, trigger: "quiet" });
    store.outerLoopRunEnd("history", { state: "finished", untilMessageId: last });
    const before = store.readAgenda(chat.id);

    assert.equal(outerLoopTickNow(now), 1, "the tick starts it");
    await settled(waitForTruthy, keeper, 2);
    const run = runsOf(keeper).find((r) => r.id !== "history");
    assert.equal(run.state, "finished", JSON.stringify(run));
    const [seen] = inputs(root);
    assert.deepEqual([...seen.text.matchAll(/<item id="(s\d+)"/g)].map((m) => m[1]), ["s1"], "s2: the chat has said nothing about it, no question to a model; s3 is not old");
    assert.equal(seen.text.includes("was opened"), false, "older than the last touch");
    assert.match(seen.frame, /untouched|angefasst/, "the rule of this run");
    assert.match(seen.wrong, /NO_PROOF/, "words that stand nowhere are no finding");
    assert.match(seen.close, /ONLY_HINTS/, "it closes nothing");
    assert.match(seen.open, /"noted": \[\]/, "open is a verdict, not a finding");
    assert.match(seen.right, /"noted": \[\s*"s1"\s*\]/);
    assert.deepEqual(run.set.cbase, ["cbase_agenda_maintain"], "one tool: the input carries what it judges by");
    assert.equal(seen.frame.includes("- cbase_chat_analysis —"), false, "and the frame names no other");
    assert.ok(runsOf(keeper).length === 2 && outerLoopSet(keeper, store.getChat(chat.id)).cbase.includes("cbase_agenda"), "a history run keeps its tools");
    assert.deepEqual(store.readAgenda(chat.id), before, "the agenda is as it was");
    assert.equal(hints(chat.id).length, 1);
    assert.match(hints(chat.id)[0].text, /\n- s1 “shop!12 export invoices: get it merged”: .*“shop!12 is merged, the invoices export runs\.” — the merge settled it$/);
    assert.deepEqual(fs.readdirSync(root).filter((n) => n.startsWith("turn-")), [], "no turn was started");
    assert.equal(store.outerLoopLastFinishedRun(keeper.id, chat.id).id, "history", "the watermark is that of the history run");
    assert.deepEqual([...store.agendaChecks(chat.id).keys()].sort(), ["s1", "s2"], "both ticked off");

    // Hours and days later without a new word: no run.
    for (const t of [now + 2 * HOUR, now + 1.5 * DAY]) outerLoopTickNow(t);
    assert.equal(runsOf(keeper).filter((r) => r.oldCheck).length, 1);
    // A word about it: the item is looked at again (s3 is old by now too), but the finding it was told is not told again.
    store.deleteHints(hints(chat.id).map((h) => h.id));
    const again = store.addMessage(chat.id, "assistant", "The invoices export of shop!12 is a topic for the meeting.", now + 1.6 * DAY)?.id ?? store.messageStats(chat.id).lastId;
    store.createOuterLoopRun({ id: "history2", agentId: keeper.id, chatId: chat.id, trigger: "quiet" });
    store.outerLoopRunEnd("history2", { state: "finished", untilMessageId: again });
    assert.equal(outerLoopTickNow(now + 5 * DAY), 1);
    await settled(waitForTruthy, keeper, 4);
    const second = inputs(root)[1];
    assert.deepEqual([...second.text.matchAll(/<item id="(s\d+)"/g)].map((m) => m[1]), ["s3", "s1"], "the unchecked one first");
    assert.match(second.right, /"alreadyKnown": \[\s*"s1"\s*\]/);
    assert.deepEqual(hints(chat.id).map((h) => h.text.split("\n").slice(1).map((z) => z.split(" ")[1])), [["s3"]]);
  }, { claude: fakeClaude({ main: KEEPER }) });
});

test("(5) what a provider without credit stopped is made up for, and the person sees it", async () => {
  assert.equal(retryDue(null, NOW), true);
  const after = (count) => [1, 2, 3, 8, 24, 25].filter((h) => retryDue({ count, at: NOW }, NOW + h * HOUR));
  assert.deepEqual([after(1)[0], after(2)[0], after(3)[0], after(9)[0]], [1, 2, 8, 24], "growing distance, at most a day");
  await withAgentsServer(async ({ base, ws, chat, root, waitForTruthy }) => {
    const now = Date.now();
    const keeper = keeperOn(ws, chat);
    const route = async () => (await json(`${base}/api/chats/${chat.id}/agenda`)).body.keeper;
    await write(base, chat.id, [{ op: "fresh", text: "New thing" }]);
    store.addMessage(chat.id, "user", "Please build the new thing.", now);
    assert.equal(await route(), undefined, "no run yet: no trouble");
    store.createOuterLoopRun({ id: "failed", agentId: keeper.id, chatId: chat.id, trigger: "quiet", startedAt: now - 1000 });
    store.outerLoopRunEnd("failed", { state: "error", error: "402 no credit", endedAt: now });
    assert.deepEqual(await route(), { state: "error", since: now - 1000, reason: "402 no credit" });

    assert.equal(outerLoopTickNow(now + 1000), 0, "too early");
    fs.writeFileSync(path.join(root, "broken"), "");
    assert.equal(outerLoopTickNow(now + 1.5 * HOUR), 1);
    await settled(waitForTruthy, keeper, 2);
    assert.equal(runsOf(keeper)[0].state, "error");
    assert.equal((await route()).since, now - 1000, "since the first failure");
    fs.rmSync(path.join(root, "broken"));
    assert.equal(outerLoopTickNow(now + 5 * HOUR), 1);
    await settled(waitForTruthy, keeper, 3);
    assert.equal(runsOf(keeper)[0].state, "finished");
    assert.match(inputs(root).at(-1).text, /Please build the new thing\./, "the history the failed run had not read");
    assert.equal(await route(), undefined);
    assert.equal(outerLoopTickNow(now + 9 * HOUR), 0, "nothing old, nothing failed: no run");
  }, { claude: fakeClaude({ main: KEEPER }) });
});

test("(6) the memory of the checks falls with its chat", async () => {
  await withAgentsServer(async ({ base, chat }) => {
    store.enterAgendaChecks(chat.id, [{ pointId: "s1", since: 1, at: 2, untilId: 3, hintRow: 4 }]);
    store.enterAgendaChecks(chat.id, [{ pointId: "s1", since: 5, at: 6, untilId: 7 }]);
    assert.deepEqual(store.agendaChecks(chat.id).get("s1"), { since: 5, at: 6, untilId: 7, hintRow: 4 }, "what was told stays known");
    assert.ok((await json(`${base}/api/chats/${chat.id}`, { method: "DELETE" })).status < 300);
    assert.equal(store.agendaChecks(chat.id).size, 0);
  });
});
