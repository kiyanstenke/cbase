// Opening a chat: when a new message is in the chat and one then goes to the chat, either the message is missing or it is not scrolled
// all the way down. The guards of the web side — the server seam is held by server/backend/test/chat-stream-reconcile.test.js, the end
// anchor by web/test/end-anchor.test.mjs, the DOM proof by the probes chat-open/probe.mjs and chat-open-image/image.mjs (not in the gate).
//
// What is EXECUTED are the REAL leaves (compiled with tsc, as in reducer.test.mjs): `imageFrame` (B2), the key of the height memory
// (B3), the rules of the history and the event `row` in the reducer (C6, N2). The wiring in ChatPane, chatCache, ChatStage and
// contain.tsx is read as text below — it is what a refactoring silently loses (the rule would stay green, and nobody would call it).
//
// That the rules together give what a reload shows is held by web/test/history-order.test.mjs (random turns, with its counter-tests).
//
// COUNTER-TESTS (each one sabotage, red):
//   `rowsAsHistory` returns `fresh` ⇒ "rowsAsHistory …" red (the error bubble of run_error dropped out with the rows).
//   `rowsUpTo` returns `state` ⇒ "rowsUpTo …" red (a row whose event is still on the way would stand twice).
//   `olderBefore` returns `[...head, ...prev]` always ⇒ "olderBefore …" red (a reply cut by the page border stood as two).
//   in chatCache.ts `inOrder` without waiting ⇒ "wiring C1–C4" red.
//
// Run:  node --test web/test/chat-open.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const tsc = path.join(webDir, "node_modules", "typescript", "bin", "tsc");
const read = (rel) => fs.readFileSync(path.resolve(webDir, rel), "utf8");

// chatBubbles.ts with its leaves (lib/bubbles-key, lib/history-reconcile, …) into ONE folder under web/node_modules — so
// the reducer and the test share the same instance of bubbles-key (the WeakMap of the built bubbles).
const out = fs.mkdtempSync(path.join(webDir, "node_modules", ".chat-open-test-"));
execFileSync(process.execPath, [
  tsc,
  path.join(webDir, "src", "components", "chat", "chatBubbles.ts"),
  path.join(webDir, "src", "lib", "image-frame.ts"),
  "--outDir", out, "--rootDir", path.join(webDir, "src"), "--module", "es2022", "--target", "es2022",
  "--moduleResolution", "bundler", "--noCheck", "--isolatedModules", "--skipLibCheck",
], { cwd: webDir, stdio: "pipe" });
const load = (rel) => import(pathToFileURL(path.join(out, rel)).href);
const bubblesMod = await load("components/chat/chatBubbles.js");
const { imageFrame } = await load("lib/image-frame.js");
const { memoryKey, operable, rowOfTheBubble } = await load("lib/bubbles-key.js");
const { rowsAsHistory, rowsUpTo, olderBefore, reconcileNeeded, appendRow, deltaAddsUp } = await load("lib/history-reconcile.js");
try { fs.rmSync(out, { recursive: true, force: true }); }
catch (e) { console.warn("[test] temp directory stayed behind:", String(e?.message || e).slice(0, 120)); }

// ── B2: the frame of an image before loading ──────────────────────────────────────────────────────────────────────

test("imageFrame (B2): aspect ratio from the dimensions, fitted into the height, never enlarged; null without valid dimensions", () => {
  // A capture 1600×900 at 384 px height: at most 682.67 px wide, and never wider than the column.
  assert.deepEqual(imageFrame(1600, 900, 384, "100%"), { aspectRatio: "1600 / 900", width: "min(100%, 682.67px)" });
  // A small image stays as large as it is.
  assert.deepEqual(imageFrame(120, 80, 384, "100%"), { aspectRatio: "120 / 80", width: "min(100%, 120px)" });
  // Portrait in the user attachment (176 × 220): the height limits.
  assert.deepEqual(imageFrame(1000, 2000, 176, "220px"), { aspectRatio: "1000 / 2000", width: "min(220px, 88px)" });
  // Empty is not unknown: no guessed aspect ratio.
  for (const [w, h] of [[undefined, undefined], [0, 100], [100, -1], ["x", 5], [NaN, 3], [100, Infinity]]) {
    assert.equal(imageFrame(w, h, 384, "100%"), null, `${w}×${h}`);
  }
});

// ── B3: the key of the height memory names the content ────────────────────────────────────────────────────────────

const rows = [
  { id: 11, role: "user", text: "Please check", ts: 1 },
  { id: 12, role: "assistant", text: "First answer", ts: 2 },
  { id: 13, role: "user", text: "Continue", ts: 3 },
];

test("Height memory (B3): built bubbles carry their log row, the key stays stable across rebuilds, a version with more content is a different one", () => {
  const a = bubblesMod.buildBubbles(rows);
  const b = bubblesMod.buildBubbles(rows);
  assert.deepEqual(a.map((x) => rowOfTheBubble(x)), [11, 12, 13], "every bubble knows its first row");
  for (let i = 0; i < a.length; i++) {
    assert.equal(memoryKey("c1", a[i], i), memoryKey("c1", b[i], i), `rebuild of the same rows: the same key (${i})`);
    assert.ok(operable(memoryKey("c1", a[i], i)), "built bubbles may be served from the memory");
  }
  // The same answer row with a second row behind it (a delta appends to the last answer): different height, different key.
  const more = bubblesMod.buildBubbles([...rows.slice(0, 2), { id: 14, role: "assistant", text: "and a whole paragraph more", ts: 4 }]);
  assert.equal(rowOfTheBubble(more[1]), 12);
  assert.notEqual(memoryKey("c1", more[1], 1), memoryKey("c1", a[1], 1), "grown answer: new key");
  // Another chat at the same position: foreign.
  assert.notEqual(memoryKey("c2", a[0], 0), memoryKey("c1", a[0], 0));
});

test("Height memory (B3): a bubble created or changed live is NEVER served from the memory", () => {
  const ctx = { stream: { open: false, gotText: false }, now: 0, activeId: "c1", joined: false, runStart: null, inTok: 0, outTok: 0, t: (k) => k, resultToText: (c) => String(c ?? "") };
  const built = bubblesMod.buildBubbles(rows);
  const started = bubblesMod.reduceChatEvent(built, { type: "harness", subtype: "run_started" }, ctx);
  const open = started[started.length - 1];
  assert.equal(open.streaming, true);
  const k = memoryKey("c1", open, started.length - 1);
  assert.equal(k, `c1:live:${started.length - 1}`, "the open answer is named after its position, with a live mark");
  assert.equal(operable(k), false, "its remembered height is not applied (the half-streamed height of the finished answer was B3)");
  // The blocks in it derive their key from that of the bubble (AssistantBlocks `ck`): the mark is inherited.
  assert.equal(operable(`${k}:tool:3`), false);
  // The unchanged bubbles before it keep their content key.
  assert.equal(memoryKey("c1", started[0], 0), memoryKey("c1", built[0], 0));
});

// ── The history: rows up to the "connected", then the events ─────────────────────────────────────────────────────

test("rowsAsHistory: the rows are the history; behind them only what no row holds, until the next message of the user", () => {
  const user = { role: "user", blocks: [{ kind: "text", text: "q" }] }, reply = { role: "assistant", streaming: true, blocks: [{ kind: "text", text: "half" }] };
  const error = { role: "assistant", blocks: [{ kind: "error", text: "Error" }] }, info = { role: "info", blocks: [] };
  const fresh = [{ role: "user", blocks: [] }, { role: "assistant", blocks: [] }];
  assert.equal(rowsAsHistory([user, reply], fresh), fresh, "what was live is in the rows or on its way");
  assert.deepEqual(rowsAsHistory([user, reply, error, info, reply], fresh), [...fresh, error, info], "an error in the middle of the reply takes nothing along behind it");
  assert.equal(rowsAsHistory([user, error, user, reply], fresh), fresh, "an error of a turn that is over");
  const same = [user, reply];
  assert.equal(rowsAsHistory(same, [...same]), same, "nothing changed: nothing renders");
});

test("rowsUpTo: a row behind the state of the \"connected\" is not taken along, and the total follows", () => {
  const state = { total: 10, rows: [{ id: 4 }, { id: 7 }, { id: 9 }] };
  assert.deepEqual(rowsUpTo(state, 7), { total: 9, rows: [{ id: 4 }, { id: 7 }] });
  assert.deepEqual(rowsUpTo(state, 9), state);
  assert.deepEqual(rowsUpTo(state, 3), { total: 7, rows: [] });
});

test("olderBefore: the page stands before the history, and a reply cut by its border is one again", () => {
  const T = (...texts) => texts.map((text) => ({ kind: "text", text }));
  const prev = [{ role: "assistant", blocks: T("stored", "live") }, { role: "user", blocks: T("q2") }];
  const page = [{ role: "user", blocks: T("q1") }, { role: "assistant", blocks: T("first") }];
  const all = [page[0], { role: "assistant", blocks: T("first", "stored") }, { role: "user", blocks: T("q2") }];
  const after = olderBefore(prev, all, page);
  assert.deepEqual(after.map((b) => b.blocks.map((x) => x.text)), [["q1"], ["first", "stored", "live"], ["q2"]]);
  assert.equal(after[2], prev[1], "what already stands is not touched");
  const own = [page[0], page[1], { role: "user", blocks: T("q2") }];
  assert.deepEqual(olderBefore([prev[1]], own, page), [page[0], page[1], prev[1]], "a border between two bubbles");
});

// Plays events from an empty history; the stream state as in ChatPane.
function playEvents(events, start = []) {
  let bubbles = start, stream = { open: false, gotText: false };
  for (const evt of events) {
    const ctx = { stream, now: 0, activeId: "c1", joined: false, runStart: null, inTok: 0, outTok: 0, t: (k) => k, resultToText: (c) => String(c ?? "") };
    bubbles = bubblesMod.reduceChatEvent(bubbles, evt, ctx);
    stream = bubblesMod.streamAfterEvent(evt, ctx);
  }
  return bubbles;
}
const H = (subtype, more = {}) => ({ type: "harness", subtype, ...more });
const deltaOf = (text) => ({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text } } });
const words = (b) => (b.blocks ?? []).map((bl) => bl.text).join("");

// Counter-test: `finish` closing only the last bubble (as it was) ⇒ red.
test("Reducer: when a run ends or breaks off, no reply stays open, and the error stands behind the finished reply", () => {
  const broken = playEvents([H("run_started"), deltaOf("half"), H("run_error", { code: 1, stderr: "x" })]);
  assert.deepEqual(broken.map((b) => [words(b).slice(0, 5), b.streaming === true]), [["half", false], ["Error", false]]);
  const empty = playEvents([H("run_started"), H("run_error", { code: 1, stderr: "x" })]);
  assert.equal(empty.length, 1, "a reply without content goes, only the error stays");
  const behind = playEvents([H("run_started"), deltaOf("half"), H("goal_check", { achieved: true }), H("run_done")]);
  assert.ok(!behind.some((b) => b.streaming), "also a reply that is no longer the last bubble");
});

// Counter-test: `closeOpen(bubbles, st)` back to `bubbles` in one of the three branches ⇒ red.
test("Reducer: a row of the workflow, the limit or a monitor closes the running reply; the text after it begins a new one behind it", () => {
  for (const row of [H("workflow_step", { line: { kind: "step" } }), H("limit_line", { line: { kind: "limit" } }), H("monitor", { event: "started" })]) {
    const bs = playEvents([H("run_started"), deltaOf("before"), row, deltaOf("after"), H("run_done")]);
    assert.deepEqual(bs.map((b) => [b.role === "assistant" ? words(b) : "row", b.streaming === true]), [["before", false], ["row", false], ["after", false]], row.subtype);
    assert.equal(playEvents([H("run_started"), row]).length, 1, `${row.subtype}: an empty reply does not stay before it`);
  }
});

test("reconcileNeeded (N1): state against the \"connected\"", () => {
  const state = { lastId: 40, count: 30 };
  assert.equal(reconcileNeeded(state, { lastId: 40, total: 30 }), false, "equal");
  assert.equal(reconcileNeeded(state, { lastId: 41, total: 31 }), true, "the server knows one more row");
  assert.equal(reconcileNeeded(state, { lastId: 40, total: 29 }), true, "a row deleted");
  assert.equal(reconcileNeeded(state, {}), true, "a server before N1: have a look");
  assert.equal(reconcileNeeded(null, { lastId: 1, total: 1 }), false, "without an own state (loader running) no — it checks itself afterwards");
});

test("appendRow (N2): only behind the state and only once", () => {
  assert.equal(appendRow({ id: 8 }, 5, () => false), true);
  assert.equal(appendRow({ id: 5 }, 5, () => false), false);
  assert.equal(appendRow({ id: 8 }, 5, (id) => id === 8), false);
  assert.equal(appendRow({ id: "x" }, 5, () => false), false);
  assert.equal(appendRow(null, 5, () => false), false);
});

// ── C6: the event `row` in the reducer of the coding chat ─────────────────────────────────────────────────────────

test("Reducer (C6): `row` appends a hint row — built as from the history, once, before the open answer", () => {
  const ctx = { stream: { open: false, gotText: false }, now: 0, activeId: "c1", joined: false, runStart: null, inTok: 0, outTok: 0, t: (k) => k, resultToText: (c) => String(c ?? ""), lastId: 13 };
  const built = bubblesMod.buildBubbles(rows);
  const row = { id: 20, role: "hint", text: "Effort now medium", ts: 5 };
  const after = bubblesMod.reduceChatEvent(built, { type: "row", row }, ctx);
  assert.equal(after.length, built.length + 1);
  const z = after[after.length - 1];
  assert.equal(z.rowId, 20);
  assert.deepEqual({ ...z, rowId: undefined }, { ...bubblesMod.buildBubbles([row])[0], rowId: undefined }, "the same bubble as after a reload");
  assert.equal(bubblesMod.reduceChatEvent(after, { type: "row", row }, ctx), after, "a second time: nothing");
  assert.equal(bubblesMod.reduceChatEvent(built, { type: "row", row: { ...row, id: 12 } }, ctx), built, "below the state: already in the history");
  // While an answer is running: before it, the open answer stays at the bottom.
  const running = bubblesMod.reduceChatEvent(built, { type: "harness", subtype: "run_started" }, ctx);
  const withRow = bubblesMod.reduceChatEvent(running, { type: "row", row }, { ...ctx, stream: bubblesMod.streamAfterEvent({ type: "harness", subtype: "run_started" }, ctx) });
  assert.equal(withRow[withRow.length - 1].streaming, true);
  assert.equal(withRow[withRow.length - 2].rowId, 20);
  // The stream state does not change through a row.
  assert.deepEqual(bubblesMod.streamAfterEvent({ type: "row", row }, { ...ctx, stream: { open: true, gotText: true } }), { open: true, gotText: true });
});

// ── Wiring ────────────────────────────────────────────────────────────────────────────────────────────────────────

test("Wiring B2/B3: images with a frame, key by content, the memory serves only what it may", () => {
  const capture = read("src/components/CaptureCard.tsx");
  assert.match(capture, /const frame = imageFrame\(capture\.w, capture\.h, 384, "100%"\);/);
  assert.match(capture, /style=\{frame \?\? undefined\}/);
  assert.match(capture, /style=\{frame \? \{ aspectRatio: frame\.aspectRatio \} : undefined\}/);
  assert.match(read("src/components/chat/ChatBubbleRow.tsx"), /style=\{imageFrame\(a\.w, a\.h, 176, "220px"\) \?\? undefined\}/);
  assert.match(read("src/lib/api/workspace.ts"), /\n  w\?: number;\n  h\?: number;\n\}/, "the attachment carries the dimensions from N3");
  const stage = read("src/components/chat/ChatStage.tsx");
  assert.match(stage, /const ck = memoryKey\(activeId \?\? "", b, i\);/);
  // The envelope carries the first log row as `data-row` (target of the row jump of the timeline, lib/rows-jump.ts).
  assert.match(stage, /<Fragment key=\{i\}>\s*\{day && <DaySeparator key="day" marker=\{day\} \/>\}\s*<Contained key="row" ck=\{ck\} row=\{rowOfTheBubble\(b\)\}>/);
  assert.ok(!/ck=\{`\$\{activeId/.test(stage), "no position key any more at the stage");
  assert.match(read("src/components/chat/ChatBubbleRow.tsx"), /ck=\{chatId \? ck : ""\}/, "the blocks inherit the key of the bubble");
  assert.match(read("src/lib/contain.tsx"), /if \(known != null && !this\.paused && operable\(key\)\) this\.apply\(el, known\);/);
  // The arrow recomputes after every catch-up, and a clamped layout scroll catches up once more in the next frame.
  assert.match(stage, /if \(stickRef\.current\) anchor\.toEnd\(m\);\n      setJumpDown\(/);
  assert.match(stage, /bringAlongRef\.current = requestAnimationFrame\(/);
});

test("Wiring C1–C4 (coding chat): open() resets the run state, the stream comes first, the events follow the rows of the \"connected\", run_error loads like run_done", () => {
  const pane = read("src/components/chat/ChatPane.tsx");
  assert.match(pane, /if \(!afterCreation\) \{ setBusy\(false\); busyRef\.current = false; joinedMidRunRef\.current = false; setCompacting\(false\); stopClock\(\); clearTokens\(\); \}/, "C1: busy belonged to the abandoned chat");
  const withoutCache = pane.slice(pane.indexOf("// ── Without cache: switch at once ANYWAY ──"));
  assert.ok(withoutCache.indexOf("attachChatStream(id);") >= 0 && withoutCache.indexOf("attachChatStream(id);") < withoutCache.indexOf("loadChat(id)"), "C4: the stream before /log (the window since then)");
  assert.ok(!/attachChatStream\(id\);\s*\n\s*\}\n\n  \/\/ The hero draft/.test(pane), "no attaching AFTER the loading any more");
  const shell = pane.slice(pane.indexOf("  function onEvent(evt: Record<string, any>) {"), pane.indexOf('    if (evt.type === "harness") {'));
  assert.match(shell, /inOrder\(evt, \(\) => \{\n\s+const now = \{ \.\.\.ctx, stream: streamRef\.current, lastId: shownUpTo\(activeIdRef\.current\) \};\n\s+setBubbles\(\(prev\) => reduceChatEvent\(prev, evt, now\)\);\n\s+streamRef\.current = streamAfterEvent\(evt, now\);/, "every event goes to the history in its order");
  // Joined mid-run: at the end a new "connected" brings the rows, for a broken off turn too; it also says which events follow them.
  const end = (from, to) => pane.slice(pane.indexOf(`evt.subtype === "${from}"`), pane.indexOf(`evt.subtype === "${to}"`));
  assert.match(end("run_done", "run_error"), /joinedMidRunRef\.current = false;\n\s+openChatStream\(doneId\);/);
  assert.match(end("run_error", "compacting"), /if \(joinedMidRunRef\.current && activeIdRef\.current\) \{ joinedMidRunRef\.current = false; openChatStream\(activeIdRef\.current\); \}/, "C3");
  const cache = read("src/components/chat/chatCache.ts");
  assert.ok(!/bubblesRef/.test(cache) && !/bubblesRef/.test(pane), "no ref to the drawn history: it only catches up on rendering");
  const order = cache.slice(cache.indexOf("function inOrder("), cache.indexOf("async function rowsOf("));
  assert.match(order, /if \(e\) show\(id, e\.bubbles, e\.lastId\);[^\n]*\n\s+for \(const f of waiting\.todo\) f\(\);/, "first the rows, then the events that waited");
  assert.match(order, /else if \(waitingRef\.current\?\.seq === seq\) waitingRef\.current\.todo\.push\(apply\);/);
  // A stream that does not come up must not keep the history old; once it stands, only it decides.
  const reval = cache.slice(cache.indexOf("async function revalidateChat("), cache.indexOf("\n  return { chatCacheRef,"));
  assert.match(reval, /connectedRef\.current === seq \? null : syncChatCache\(id\)\.then\(\(r\) => \{ if \(r && applies\(\) && connectedRef\.current !== seq\) show\(id, r\.bs, r\.lastId\); \}\),\n    \]\);/, "applied as soon as it is back, next to the chat GET");
  assert.match(cache, /return \{ bs, lastId: rows\.length \? rows\[rows\.length - 1\]\.id : 0 \};/, "a reconcile carries its state");
});

// ── The window of the history (lib/api/log-window.ts, server chats/log-window.js) ──────────────────────────────────────
// The server part (window, boundary, truncation, delta against `total`) is in server/backend/test/log-window.test.js. Here: the client's
// rule and its wiring.
// Counter-test: in chatCache.ts `syncOnce` the old computation `delta.total === entry.rows.length + delta.rows.length` instead of
// `deltaAddsUp(entry, delta)` ⇒ "Window: wiring …" red.

test("Window: deltaAddsUp computes against the server's total, not against the held rows", () => {
  // A window: 300 of 16,213 rows held, the server reported 16,213; two new rows arrive.
  const state = { total: 16213, rows: new Array(300) };
  const delta = { total: 16215, rows: [{}, {}] };
  assert.equal(deltaAddsUp(state, delta), true, "two new rows on the server's state — append");
  assert.notEqual(delta.total, state.rows.length + delta.rows.length, "the old computation (rows in the cache + delta) would never reconcile in a window");
  assert.equal(deltaAddsUp(state, { total: 16214, rows: [{}, {}] }), false, "a row deleted — reload");
  assert.equal(deltaAddsUp({ total: 0 }, { total: 0, rows: [] }), true, "empty chat");
});

test("Window: wiring — open() loads the window, the reconcile computes via deltaAddsUp, the \"connected\" against total, reload in the same range", () => {
  const pane = read("src/components/chat/ChatPane.tsx");
  const cache = read("src/components/chat/chatCache.ts");
  const stage = read("src/components/chat/ChatStage.tsx");
  const jump = read("src/components/chat/chatRowsJump.ts");
  const blocks = read("src/components/AssistantBlocks.tsx");
  const has = (text, chunk, what) => assert.ok(text.includes(chunk), what);
  has(cache, "loadWindow(id).catch(", "loadChat loads only the end");
  assert.ok(!pane.includes("api<LogEntry[]>(`/api/chats/${id}/log`)"), "no full log on opening");
  has(cache, "const complete = deltaAddsUp(entry, delta);", "the reconcile computes against total");
  assert.ok(!/entry\.rows\.length \+ delta\.rows\.length/.test(cache), "the old computation is gone");
  has(cache, "reconcileNeeded({ lastId: entry.lastId, count: entry.total }, evt)", "the \"connected\" compares with total");
  has(cache, "api<LogDelta>(deltaPath(id, entry.lastId))", "the delta comes truncated");
  has(cache, "loadWindow(id, { from: entry.rows[0]?.id })", "a deletion loads the same range, not the full history");
  has(cache, "loadWindow(id, { from: chatCacheRef.current.get(id)?.rows[0]?.id })", "reloadOpenChatLog loads the same range");
  assert.ok(!cache.includes("`/api/chats/${id}/log`"), "no full log in the cache hook");
  has(cache, "window.addEventListener(ROW_FULL_EVENT, on);", "the expanded row requests the full one");
  has(blocks, "window.dispatchEvent(new CustomEvent(ROW_FULL_EVENT, { detail: truncated }));", "ResultText sends the event");
  has(stage, "useOlderReload({ msgsRef, bubbles, activeId, chatLoading, older: timeWindow.older, loadOlder });", "scrolling up loads older");
  has(jump, "if (timeWindow.older && w.row < timeWindow.firstRow) {", "the jump loads up to the row");
  has(jump, "loadOlder(w.row)", "… with the row as target");
});

test("Window: buildBubbles carries the truncated row to the tool block", () => {
  const log = [
    { id: 1, role: "user", text: "hi", ts: 1 },
    { id: 2, role: "tool", text: JSON.stringify({ id: "t1", name: "Bash", detail: "ls" }), ts: 2 },
    { id: 3, role: "tool_result", text: JSON.stringify({ id: "t1", result: "x".repeat(10) }), ts: 3, truncated: 9999 },
    { id: 4, role: "tool", text: JSON.stringify({ id: "t2", name: "Bash", detail: "pwd" }), ts: 4 },
    { id: 5, role: "tool_result", text: JSON.stringify({ id: "t2", result: "ok" }), ts: 5 },
  ];
  const bs = bubblesMod.buildBubbles(log);
  const tools = bs.flatMap((b) => b.blocks).filter((b) => b.kind === "tool");
  assert.equal(tools[0].truncated, 3, "the row id of the truncated row");
  assert.ok(!("truncated" in tools[1]), "untruncated: no field (equality tests over bubbles stay put)");
});
