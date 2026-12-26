// The message of an agent, bound: server, web and iOS read it by the SAME rule (agent communication).
//
// The third kind under the role `user` (beside user message and completion notice): a message with cause "message"
// is stored by the server as the input of a turn in the form
//   <cbase-message from="…" kind="agent|outer_loop|report" address="…"[ state="…"]>\n<text, defused>\n</cbase-message>
// built in ONE place (server/backend/electron/server/runs/message-marker.js: MESSAGE_MARKER, buildMessage,
// readMessage). It is read three times: `readMessage` in the server, web/src/lib/agents-message.ts and
// mobile/CbaseMobile/Chat/InboundAgentMessage.swift. If one reading drifts, one surface shows "Message from X" with a
// different sender or text than the other, or the XML appears as a user bubble. This is a CONTRACT between the three
// sides, not a UI test: the switches and the reducer are checked, never a drawn view.
//
// The server file is loaded IF it exists; otherwise the test checks against the copy `buildCopy` below and says so in
// a diagnostic line. The Swift sources are taken WHOLE (they import only Foundation), assembled with a stub for `L`
// into one program and REALLY run with `xcrun swift`; if the toolchain is missing, the test fails LOUDLY (hence
// registered in `latch.json` under `onlyMacOS`). Model: completion-notice-binding.test.mjs.
//
// The SENDER's side (`message_out`, JSON row, `readMessageOut` / `OutgoingAgentMessage.read`) and the jump of the inbound card
// (`chatOfAddress` / `senderChatId`) are bound the same way (cases OUT and ADDRESSES), and so are the lines of a report that several child
// chats share (`reportLines`, cases LINES, and SENT: what the server's `messageOf` really builds; server <-> web alone, with the words:
// chat-report-binding.test.mjs).
//
// Counter-tests (shown red, reverted): in InboundAgentMessage.swift the body via `String.hasSuffix("\n")` instead
// of UTF-16 makes the case "\r\n at the end" deviate; in lib/agents-message.ts `&amp;` defused first turns
// "&amp;lt; stays &lt;" red; in lib/completionNotice.ts the message switch in `queueEntry` removed makes the queue
// web differ from iOS; in chatBubbles.ts the branch in `buildBubbles` removed turns the reducer test red.
//
// Reports of child chats, run again with every run (test "SABOTAGE"): `state` read on every kind · the address in brackets not first ·
// Unicode's word border and space instead of JavaScript's · a line without an address lost · a title's bullet kept · another kind taken apart.
//
// The board (`boardLines`, `entriesNamed`): the messages the server really builds and every example of fixtures/board-wire, lines by hand,
// and the entries a report names (Chat/BoardLinks.swift). Run again with every run (test "SABOTAGE: … the board"): `others` lost · the
// author of a title taken for that of the text · a line of the person's words lost, or its own `>` taken away · a form the app does not
// know claims a reason · the rest not counted · an entry named inside a path · the German sentence unknown · a bare `b7` taken for one.
//
// Run:  node --test web/test/agents-message-binding.test.mjs
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { messageOf, SILENT } from "../../server/backend/electron/server/chats/report-message.js";
import { WAKING } from "../../server/backend/electron/server/chats/report-states.js";
import { boardMessage } from "../../server/backend/electron/server/board/board-message.js";
import { REASONS } from "../../server/backend/electron/server/board/rules.js";
import { T, getUiLang, setUiLang } from "../../server/backend/electron/server/i18n.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const repo = path.resolve(webDir, "..");
const SOURCE_TS = path.join(webDir, "src", "lib", "agents-message.ts");
const SOURCE_FINISHED_TS = path.join(webDir, "src", "lib", "completionNotice.ts");
const SOURCE_SWIFT = path.join(repo, "mobile", "CbaseMobile", "Chat", "InboundAgentMessage.swift");
const SOURCE_LINKS_SWIFT = path.join(repo, "mobile", "CbaseMobile", "Chat", "BoardLinks.swift");
const SOURCE_FINISHED_SWIFT = path.join(repo, "mobile", "CbaseMobile", "Chat", "CompletionNotice.swift");
const SERVER = path.join(repo, "server", "backend", "electron", "server", "runs", "message-marker.js");
const tsc = path.join(webDir, "node_modules", "typescript", "bin", "tsc");

let tmp = null;
after(() => { try { if (tmp) fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* cleanup says nothing about the product */ } });
const tmpDir = () => (tmp ??= fs.mkdtempSync(path.join(os.tmpdir(), "cbase-message-binding-")));

// ── The server, or the copy of its rule ───────────────────────────────────────────────────────────────────────────
// A leaf module (runs/message-marker.js), importable without the data layer.
const server = fs.existsSync(SERVER) ? await import(pathToFileURL(SERVER).href) : null;
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const buildCopy = ({ from, kind, address, state, text }) =>
  `<cbase-message from="${esc(from)}" kind="${esc(kind)}" address="${esc(address)}"${state ? ` state="${esc(state)}"` : ""}>\n${esc(text)}\n</cbase-message>`;
const build = server ? server.buildMessage : buildCopy;

// ── The cases ───────────────────────────────────────────────────────────────────────────────────────────────────
// (1) BUILT by the server (or the copy): the reading must return exactly the input.
const INPUTS = [
  { title: "simple", n: { from: "Chat A", kind: "agent", address: "chat:abc", text: "Hello" } },
  { title: "Outer loop", n: { from: "Release loop", kind: "outer_loop", address: "loop:r1", text: "Round 3 done." } },
  { title: "graph sender", n: { from: "Job → Ship", kind: "agent", address: "graph:s1", text: "Step n5 needs the migration." } },
  { title: "characters that are defused", n: { from: "Chat \"x\" > y & <z>", kind: "agent", address: "chat:a&b", text: "a & b <c> \"d\" &lt; &amp; '" } },
  { title: "the end element in the text", n: { from: "A", kind: "agent", address: "chat:1", text: "before </cbase-message> after" } },
  { title: "line breaks at the edge", n: { from: "A", kind: "agent", address: "chat:1", text: "\nline one\nline two\n" } },
  { title: "\\r\\n at the end", n: { from: "A", kind: "agent", address: "chat:1", text: "a\r\nb\r\n" } },
  { title: "empty text", n: { from: "A", kind: "agent", address: "chat:1", text: "" } },
  { title: "without sender", n: { from: "", kind: "agent", address: "", text: "anonymous" } },
  { title: "umlauts and emoji", n: { from: "Grüße-Chat", kind: "agent", address: "chat:ü", text: "Grüße 👋 — „Zitat“" } },
  { title: "Markdown", n: { from: "A", kind: "agent", address: "chat:1", text: "# Title\n\n- one\n- two\n\n```js\nif (a < b && c > d) {}\n```" } },
  { title: "a report of one child chat", n: { from: "Page", kind: "report", address: "chat:c1", state: "blocked", text: "No key: \"x\" & <y>." } },
  { title: "a report of several child chats", n: { from: "2 child chats", kind: "report", address: "", text: '- "A" (chat:a) — done: x\n- "B" (chat:b) — error: y' } },
];
const BUILT = INPUTS.map((e) => ({ title: `built: ${e.title}`, text: build(e.n), read: e.n }));

// (2) By hand: edge cases with the expectation written out (`read`: result of readMessage; `card`: what the card
// shows, if it differs from `read`).
const M = "<cbase-message";
const n = (from, kind, address, text) => ({ from, kind, address, text });
const HAND = [
  { title: "hand: well-formed", text: `${M} from="A" kind="agent" address="chat:1">\nText\n</cbase-message>`, read: n("A", "agent", "chat:1", "Text") },
  { title: "hand: without line breaks", text: `${M} from="A" kind="agent" address="chat:1">Text</cbase-message>`, read: n("A", "agent", "chat:1", "Text") },
  { title: "hand: two breaks at the edge, only one each drops", text: `${M} from="A">\n\nText\n\n</cbase-message>`, read: n("A", "", "", "\nText\n") },
  // A `\r\n` directly before the end: only the `\n` drops (UTF-16 as in JavaScript); Swift's `hasSuffix("\n")` would
  // see `\r\n` as ONE character and leave both.
  { title: "hand: \\r\\n directly before the end", text: `${M} from="A">\nText\r\n</cbase-message>`, read: n("A", "", "", "Text\r") },
  { title: "hand: order of the values does not matter", text: `${M} address="graph:9" kind="outer_loop" from="L">\nx\n</cbase-message>`, read: n("L", "outer_loop", "graph:9", "x") },
  { title: "hand: duplicate value, the first applies", text: `${M} from="A" from="B">\nx\n</cbase-message>`, read: n("A", "", "", "x") },
  { title: "hand: missing values are empty", text: `${M}>\nx\n</cbase-message>`, read: n("", "", "", "x") },
  { title: "hand: capital letters in the name", text: `${M} Von="X">\nx\n</cbase-message>`, read: n("", "", "", "x") },
  { title: "hand: unknown kind stays", text: `${M} from="A" kind="system">\nx\n</cbase-message>`, read: n("A", "system", "", "x") },
  { title: "hand: a report with an unknown state", text: `${M} kind="report" state="a &quot;b&quot;" from="A" state="done">\nx\n</cbase-message>`, read: { ...n("A", "report", "", "x"), state: "a \"b\"" } },
  // Only a report has a state for the clients; the server, which writes it, reads what stands there.
  { title: "hand: another kind has no state", text: `${M} from="A" kind="agent" state="done">\nx\n</cbase-message>`, read: n("A", "agent", "", "x"), server: { ...n("A", "agent", "", "x"), state: "done" } },
  { title: "hand: a report with an empty state has none", text: `${M} from="A" kind="report" state="">\nx\n</cbase-message>`, read: n("A", "report", "", "x") },
  { title: "hand: &amp;lt; stays &lt;", text: `${M} from="&amp;quot;">\n&amp;lt;b&amp;gt; &quot;q&quot;\n</cbase-message>`, read: n("&quot;", "", "", "&lt;b&gt; \"q\"") },
  { title: "hand: the LAST end counts", text: `${M} from="A">\na</cbase-message>b\n</cbase-message>`, read: n("A", "", "", "a</cbase-message>b") },
  { title: "hand: trailer after the end", text: `${M} from="A">\nx\n</cbase-message>\nPostscript`, read: n("A", "", "", "x") },
  { title: "hand: > in a value ends the head", text: `${M} from="a>b">\nx\n</cbase-message>`, read: n("", "", "", "b\">\nx") },
  { title: "hand: without end", text: `${M} from="A">\nText without closing`, read: null, card: n("", "", "", `${M} from="A">\nText without closing`) },
  { title: "hand: without head end", text: `${M} from="A"`, read: null, card: n("", "", "", `${M} from="A"`) },
  { title: "hand: similar element name", text: "<cbase-messages>\nx\n</cbase-messages>", read: null, card: n("", "", "", "<cbase-messages>\nx\n</cbase-messages>") },
  { title: "none: ordinary text", text: "Hello <cbase-message from=\"A\">", read: null, card: null },
  { title: "none: space before", text: ` ${M} from="A">\nx\n</cbase-message>`, read: null, card: null },
  { title: "none: completion notice", text: "<task-notification>\n<task-id>a1</task-id>\n<summary>Agent \"A\" completed</summary>\n</task-notification>", read: null, card: null },
  { title: "none: empty", text: "", read: null, card: null },
];
const CASES = [...BUILT, ...HAND].map((f) => ({ ...f, card: "card" in f ? f.card : f.read }));

// (3) The SENDER's card (`message_out`): the row text (JSON) and what web and iOS read from it; `null` = the row shows nothing.
const out = (chatId, name, text, at) => ({ to: { chatId, name }, text, at });
const OUT = [
  { title: "out: complete", text: JSON.stringify(out("c-b", "Chat B", "Is it done?", 1800000301000)), read: out("c-b", "Chat B", "Is it done?", 1800000301000) },
  { title: "out: Markdown and umlauts", text: JSON.stringify(out("c-ü", "Grüße \"x\"", "# T\n\n- a & <b>", 1)), read: out("c-ü", "Grüße \"x\"", "# T\n\n- a & <b>", 1) },
  { title: "out: empty text is a text", text: JSON.stringify(out("c", "C", "", 5)), read: out("c", "C", "", 5) },
  { title: "out: without target", text: JSON.stringify({ text: "x", at: 2 }), read: out("", "", "x", 2) },
  { title: "out: target not an object", text: JSON.stringify({ to: ["c"], text: "x" }), read: out("", "", "x", 0) },
  { title: "out: target fields of the wrong type", text: JSON.stringify({ to: { chatId: 7, name: null }, text: "x" }), read: out("", "", "x", 0) },
  { title: "out: at as a string", text: JSON.stringify({ text: "x", at: "soon" }), read: out("", "", "x", 0) },
  { title: "out: at as a bool", text: JSON.stringify({ text: "x", at: true }), read: out("", "", "x", 0) },
  { title: "out: at with a fraction", text: JSON.stringify({ text: "x", at: 1.5 }), read: out("", "", "x", 1.5) },
  { title: "out: extra fields are ignored", text: JSON.stringify({ text: "x", at: 3, to: { chatId: "c", name: "C", extra: 1 }, kind: "y" }), read: out("c", "C", "x", 3) },
  { title: "out: without text", text: JSON.stringify({ to: { chatId: "c", name: "C" }, at: 1 }), read: null },
  { title: "out: text not a string", text: JSON.stringify({ text: 5 }), read: null },
  { title: "out: text null", text: JSON.stringify({ text: null }), read: null },
  { title: "out: not JSON", text: "Message to Chat B", read: null },
  { title: "out: broken JSON", text: "{\"text\": \"x\"", read: null },
  { title: "out: an array", text: "[{\"text\":\"x\"}]", read: null },
  { title: "out: a string", text: "\"x\"", read: null },
  { title: "out: a number", text: "42", read: null },
  { title: "out: null", text: "null", read: null },
  { title: "out: empty", text: "", read: null },
];
// (4) The jump of the inbound card: the chat behind the reply address.
const ADDRESSES = [
  ["chat:abc", "abc"], ["chat:", null], ["chat", null], ["graph:s1", null], ["loop:r1", null], ["", null], ["Chat:abc", null],
  [" chat:abc", null], ["chat:a b", "a b"], ["chat:chat:x", "chat:x"],
];

// (5) The lines of a report that several child chats share: `[kind, address, text, lines]`; `null` = the plain card.
const line = (chatId, before, state, text) => ({ chatId, before, state, text });
const LINES = [
  ["the server's form", "report", "", '- "Page" (chat:c-1) — done: Built. · References: a.md\n- "Mail" (chat:c-2) — blocked: no key',
    [line("c-1", '"Page" — ', "done", ": Built. · References: a.md"), line("c-2", '"Mail" — ', "blocked", ": no key")]],
  ["another address in a title and in a text", "report", "", '- "Page of chat:c-9" (chat:c-1) — done: On (chat:c-8)', [line("c-1", '"Page of chat:c-9" — ', "done", ": On (chat:c-8)")]],
  ["an unknown word, and none", "report", "", '- "A" (chat:a) — silent: x\n- "B" (chat:b) — No report: y', [line("a", '"A" — ', "silent", ": x"), line("b", '"B"', "", " — No report: y")]],
  ["lines without an address", "report", "", 'First.\n\nSecond.\n* A chat:a done \n\nLast.\n', [line(null, "", "", "First.\n\nSecond."), line("a", "A", "", " done"), line(null, "", "", "Last.\n")]],
  ["an address alone", "report", "", "chat:a", [line("a", "", "", "a")]],
  ["an address inside a word is none, after a letter outside ASCII it is one", "report", "", "xchat:a\n_chat:b\n\u00fcchat:c", [line(null, "", "", "xchat:a\n_chat:b"), line("c", "\u00fc", "", "")]],
  ["JavaScript's spaces", "report", "", "-\u00a0\u2003T\ufeff\u000b(chat:a)\u3000—\u2028done: x\u0085\ufeff", [line("a", "T\u3000—\u2028", "done", ": x\u0085")]],
  ["line ends with \\r", "report", "", "A (chat:a) — done: x\r\nB (chat:b) — done: y\r", [line("a", "A — ", "done", ": x"), line("b", "B — ", "done", ": y")]],
  ["no address anywhere", "report", "", "Something.\nMore.", null],
  ["one child", "report", "chat:c-1", "- A (chat:a) — done: x", null],
  ["another kind", "agent", "", "- A (chat:a) — done: x", null],
  ["empty", "report", "", "", null],
];

// (6) Reports as the server builds them (chats/report-message.js), in both languages: one child in every state, several, and one child in
// several lines. `parts`: what the lines must lead to.
const part = (chatId, state, more = {}) => ({ chatId, title: `Chat ${chatId}`, state, text: `Text of ${chatId}: x\nsecond — y`, refs: ["a/b.ts"], branch: "b", dir: "/w", ...more });
const STATES = [...WAKING, SILENT];
const several = [...STATES.map((s, i) => part(`c${i}`, s, { title: `A "title" (chat:zz)\nwith a break` })), part("c0", "done"), part("c0", SILENT)];
const SENT = ["en", "de"].flatMap((lang) => {
  const before = getUiLang();
  setUiLang(lang);
  try {
    return [...STATES.map((s) => ({ title: `${s} (${lang})`, state: s === SILENT ? undefined : s, address: "chat:c", parts: null, text: messageOf([part("c", "question"), part("c", s)]) })),
      { title: `several (${lang})`, state: undefined, address: "", parts: several, text: messageOf(several) }];
  } finally { setUiLang(before); }
});

// (7) What the board says: every example of the contract, what the server builds for each reason, actor and author, and lines by hand.
const wire = (name) => JSON.parse(fs.readFileSync(path.join(repo, "server/backend/test/fixtures/board-wire", `${name}.json`), "utf8")).map(({ name, text }) => ({ title: `${name} (example)`, text }));
const who = (kind, chatId = null, title = "") => ({ kind, chatId, title, archived: false, gone: false });
const A = who("chat", "chat-a", "Orders API"), B = who("chat", "chat-b", "Web \"pages\""), PERSON = who("human"), CBASE = who("system");
const entry = (more = {}) => ({ kind: "board", reason: "assigned", entryId: 3, title: "Build it", titleBy: A, actor: A, text: "First words.\nSecond.", textBy: A, ...more });
const boardOf = (title, parts) => ({ title, text: boardMessage(parts).display });
const hand = (title, text) => ({ title: `hand: ${title}`, text: buildCopy({ from: "Board", kind: "board", address: "", text }) });
const BOARD = [
  ...wire("messages"), ...wire("reports"),
  ...REASONS.flatMap((reason) => [A, PERSON, CBASE].flatMap((actor) => [A, B, PERSON, CBASE].map((textBy) => boardOf(`${reason}, by ${actor.kind}, words of ${textBy.kind} ${textBy.title}`, [entry({ reason, actor, textBy })])))),
  boardOf("twelve changes of two", [entry({ reason: "followed" }), entry({ reason: "followed", actor: B, changes: 11 })]),
  boardOf("more than fits", Array.from({ length: 40 }, (_, i) => entry({ entryId: i + 1 }))),
  boardOf("the person quotes and writes lines like the server's", [entry({ reason: "answer", actor: PERSON, textBy: PERSON, text: "Yes.\n\n> quoted\n>\n- [b9] free, by cbase — \"no\"\n- 4 more — read the board" }), entry({ entryId: 4, title: "" })]),
  ...[{ own: ["Red?"] }, { own: ["Red?", "And the logs? (by \"x\")"], others: ["Anna"] }, { own: ["Build it"], others: ["A", "B", "C", "D"] }, { others: ["A, to your question \"B\""] },
    { instead: [{ name: "Anna", texts: ["Build it"] }, { name: "Ben", texts: ["May I?", "And now; asked there: "] }], others: ["C"] }, { own: ["of \"Anna\", who is in the archive"], instead: [{ name: "B", texts: ["x: y"] }] }]
    .flatMap((asked) => [[PERSON, "Yes."], [CBASE, "status is now done"]].map(([textBy, text]) => boardOf(`an answer to ${JSON.stringify(asked)}, words of ${textBy.kind}`,
      [entry({ reason: "answer", actor: PERSON, textBy, text, asked: { own: [], instead: [], others: [], ...asked } })]))),
  hand("a form nobody knows", '- [b3] promised by "X" (chat:x) — "T": text\n> words'),
  hand("text before, between and after", 'Something new\nin two lines\n\n- [b4] free, by cbase — "T"\n\nLast\n'),
  hand("words of nobody", "> nobody said this\n>nor this"),
  hand("a mark without a space behind it", '- [b3] answer from the person — "T"\n>x\n>\n> y'),
  hand("a report among them", '- "Page" (chat:c-1) — done: x board:b3\n- [b4] free, by "Page" (chat:c-1) — "T"\n- Page (chat:c-1) — done: x'),
  hand("no key of an entry", '- [b0] free, by cbase — "T"\n- [b03] free, by cbase — "T"\n- [x3] free, by cbase — "T"\n- [b3]  free, by cbase — "T"'),
  hand("ends JavaScript knows", '- [b3] free, by cbase — "T"\r\n- [b3] free, by cbase — "T\u2028U": a\u2028b\n- 4 more — read the board\r'),
  hand("digits of another script", '- [b\u0663] free, by cbase — "T"\n- [b3] followed, \u0663 changes by cbase — "T"\n- \u0664 more — read the board'),
  hand("nothing", ""),
];
// (8) The entries a text names: written as one, or in the server's sentence about what is left; everything else is text.
const inBoth = (f) => ["en", "de"].map((lang) => { const before = getUiLang(); setUiLang(lang); try { return f(); } finally { setUiLang(before); } });
const NAMED = [
  "References: board:b3, src/a.js, board:b12.", "x board:b3 y board:b3", "board:b3", "(board:b3)", "\u00fcboard:b3",
  "b3", "board:b0", "docs/board:b3", "board:b3-draft", "myboard:b3", "board:bx", "board:b3_x", "board:b\u0663", "", "no entry: b3, b4.",
  ...inBoth(() => `silent: x. ${T`Unfinished on the board: ${"b2, b14"}.`} b7, b8.`), ...inBoth(() => `silent: x. ${T`It waits on the board for: ${"b2, b14"}.`} b7.`), "Unfinished on the board: b2, b14", "Unfinished on the board: b2, board:b9.", "Unfinished on the board: b0, b3.",
];

// ── Web ─────────────────────────────────────────────────────────────────────────────────────────────────────────
let webMod = null;
async function loadWeb() {
  if (webMod) return webMod;
  const out = path.join(tmpDir(), "web");
  // completionNotice.ts pulls in agents-message.ts relatively; one compilation delivers both.
  execFileSync(process.execPath, [tsc, SOURCE_FINISHED_TS, SOURCE_TS, "--outDir", out, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler"], { stdio: "pipe" });
  const message = await import(pathToFileURL(path.join(out, "agents-message.js")).href);
  const finished = await import(pathToFileURL(path.join(out, "completionNotice.js")).href);
  webMod = { ...message, queueEntry: finished.queueEntry };
  return webMod;
}
// The same placeholder replacement as `fmt` in src/lib/i18n.ts; English is the key.
const t = (k, p) => (p ? k.replace(/\{(\w+)\}/g, (m, x) => (x in p ? String(p[x]) : m)) : k);

// The queue: every text with and without the server's flag.
const QUEUE = CASES.flatMap((f) => [true, false, null].map((systemNotice) => ({ text: f.text, systemNotice })));

// ── iOS ─────────────────────────────────────────────────────────────────────────────────────────────────────────
let iosResult = null;
/** `edit`: a sabotage, on the copy: of InboundAgentMessage.swift, or of the file it names as the third. */
function runIos(edit = null) {
  if (iosResult && !edit) return iosResult;
  const files = [SOURCE_SWIFT, SOURCE_FINISHED_SWIFT, SOURCE_LINKS_SWIFT], sources = files.map((d) => fs.readFileSync(d, "utf8"));
  for (const [i, q] of sources.entries()) {
    assert.deepEqual(q.split("\n").filter((z) => /^import /.test(z)), ["import Foundation"],
      `${path.basename(files[i])} imports only Foundation; otherwise it no longer runs alone here`);
  }
  if (edit) {
    const i = files.indexOf(edit[2] ?? SOURCE_SWIFT);
    assert.equal(sources[i].split(edit[0]).length, 2, `the spot of a sabotage is not exactly once in ${path.basename(files[i])}: ${edit[0]}`);
    sources[i] = sources[i].replace(edit[0], () => edit[1]);
  }
  const input = path.join(tmpDir(), "cases.json");
  fs.writeFileSync(input, JSON.stringify({ texts: [...CASES, ...SENT].map((f) => f.text), queue: QUEUE, outs: OUT.map((f) => f.text), addresses: ADDRESSES.map(([a]) => a), lines: LINES.map(([, kind, address, text]) => ({ kind, address, text })), board: BOARD.map((f) => f.text), named: NAMED }));
  const file = path.join(tmpDir(), "message.swift");
  fs.writeFileSync(file, `${sources[0]}
${sources[1].replace(/^import Foundation\n/m, "")}
${sources[2].replace(/^import Foundation\n/m, "")}

// ── Stub and driver (web/test/agents-message-binding.test.mjs) ──
func L(_ key: String) -> String { key }
func L(_ key: String, _ params: [String: CustomStringConvertible]) -> String {
    var s = key
    for (k, v) in params { s = s.replacingOccurrences(of: "{\\(k)}", with: v.description) }
    return s
}
func asJson(_ n: InboundAgentMessage?) -> Any {
    guard let n else { return NSNull() }
    var o = ["from": n.from, "kind": n.kind, "address": n.address, "text": n.text]
    if let state = n.state { o["state"] = state }
    return o
}
func asJson(_ lines: [InboundAgentMessage.ReportLine]?) -> Any {
    lines.map { $0.map { ["chatId": $0.chatId as Any? ?? NSNull(), "before": $0.before, "state": $0.state, "text": $0.text] } } as Any? ?? NSNull()
}
func asJson(_ w: InboundAgentMessage.BoardNamed?) -> Any {
    guard let w else { return NSNull() }
    return ["kind": w.kind.rawValue, "chatId": w.chatId as Any? ?? NSNull(), "title": w.title]
}
/// In the web's words.
func asJson(_ line: InboundAgentMessage.BoardLine) -> Any {
    switch line {
    case .report(let l): return ["kind": "report", "line": (asJson([l]) as! [Any])[0]]
    case .more(let n): return ["kind": "more", "count": n]
    case .text(let s): return ["kind": "text", "text": s]
    case .entry(let e):
        let of: Any = e.textOf.map { ["what": "text", "who": asJson($0)] as Any } ?? e.titleOf.map { ["what": "title", "who": asJson($0)] as Any } ?? NSNull()
        return ["kind": "entry", "entry": e.entry, "reason": e.reason?.rawValue as Any? ?? NSNull(), "by": asJson(e.by), "changes": e.changes, "others": e.others,
                "title": e.title, "of": of, "asked": e.asked.map { ["name": $0.name as Any? ?? NSNull(), "text": $0.text] }, "alsoAsked": e.alsoAsked, "text": e.text, "said": e.said as Any? ?? NSNull()]
    }
}
let data = try! Data(contentsOf: URL(fileURLWithPath: ${JSON.stringify(input)}))
let root = try! JSONSerialization.jsonObject(with: data) as! [String: Any]
var cases: [Any] = []
for text in root["texts"] as! [String] {
    let card = InboundAgentMessage.card(text)
    cases.append(["isMessage": InboundAgentMessage.isMessage(text), "read": asJson(InboundAgentMessage.read(text)), "card": asJson(card),
                   "header": card.map { $0.header as Any } ?? NSNull(), "lines": asJson(card?.reportLines)])
}
var queue: [Any] = []
for q in root["queue"] as! [[String: Any]] {
    let flag = q["systemNotice"] as? Bool
    if let z = CompletionNotice.queue(text: q["text"] as! String, systemNotice: flag) { queue.append(z) } else { queue.append(NSNull()) }
}
var outs: [Any] = []
for text in root["outs"] as! [String] {
    if let m = OutgoingAgentMessage.read(text) {
        outs.append(["read": ["to": ["chatId": m.toChatId, "name": m.toName], "text": m.text, "at": m.at], "header": m.header])
    } else { outs.append(["read": NSNull(), "header": NSNull()]) }
}
var addresses: [Any] = []
for a in root["addresses"] as! [String] {
    addresses.append(InboundAgentMessage(from: "", kind: "", address: a, text: "").senderChatId as Any? ?? NSNull())
}
var lines: [Any] = []
for c in root["lines"] as! [[String: String]] {
    lines.append(asJson(InboundAgentMessage(from: "", kind: c["kind"]!, address: c["address"]!, text: c["text"]!).reportLines))
}
let board = (root["board"] as! [String]).map { text -> Any in
    let card = InboundAgentMessage.card(text)!
    return ["header": card.boardHeader, "lines": card.boardLines.map { $0.map(asJson) } as Any? ?? NSNull()]
}
let named = (root["named"] as! [String]).map { text -> Any in
    BoardLinks.named(text).map { $0.map { p -> Any in p.entry.map { ["text": p.text, "entry": $0] } ?? ["text": p.text] } } as Any? ?? NSNull()
}
let outData = try! JSONSerialization.data(withJSONObject: ["cases": cases, "queue": queue, "outs": outs, "addresses": addresses, "lines": lines, "board": board, "named": named])
print(String(data: outData, encoding: .utf8)!)
`);
  let output;
  try {
    output = execFileSync("xcrun", ["swift", file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (e) {
    assert.fail(`the Swift sources could not be run (xcrun swift): ${e.stderr || e.message}`);
  }
  const result = JSON.parse(output.trim().split("\n").pop());
  if (!edit) iosResult = result;
  return result;
}

// ── The checks ──────────────────────────────────────────────────────────────────────────────────────────────────
test("server <-> web <-> iOS: kind, sender, type, address and text; case by case the same reading, and the right one", async (tc) => {
  tc.diagnostic(server
    ? "server rule: runs/message-marker.js"
    : "server rule: runs/message-marker.js is still missing; building and reading use the copy of this file (buildCopy)");
  const web = await loadWeb();
  const ios = runIos();
  assert.equal(ios.cases.length, CASES.length + SENT.length);
  assert.equal(web.MESSAGE_MARKER, "<cbase-message");
  if (server) assert.equal(server.MESSAGE_MARKER, web.MESSAGE_MARKER, "server and web recognize the kind by different beginnings");
  CASES.forEach((f, i) => {
    const w = { isMessage: web.isMessage(f.text), read: web.readMessage(f.text), card: web.messageCard(f.text) };
    assert.deepEqual(w.read, f.read, `${f.title}: web reads wrongly`);
    assert.deepEqual(w.card, f.card, `${f.title}: web shows a wrong card`);
    assert.equal(w.isMessage, f.card !== null, `${f.title}: web recognizes the kind wrongly`);
    assert.deepEqual({ isMessage: ios.cases[i].isMessage, read: ios.cases[i].read, card: ios.cases[i].card }, w, `${f.title}: iOS deviates from the web`);
    if (server) assert.deepEqual(server.readMessage(f.text), f.server ?? f.read, `${f.title}: the server reads differently from web and iOS`);
  });
});

test("header of the card and queue: web and iOS alike, written out for every kind", async () => {
  const web = await loadWeb();
  const ios = runIos();
  CASES.forEach((f, i) => {
    const k = f.card ? web.messageHeader(f.card) : null;
    assert.equal(ios.cases[i].header, k ? t(k.label, k.labelParams) : null, `${f.title}: header web ≠ iOS`);
  });
  const header = (from, kind) => { const k = web.messageHeader({ from, kind }); return t(k.label, k.labelParams); };
  assert.equal(header("Chat A", "agent"), "Message from Chat A");
  assert.equal(header("Release", "outer_loop"), "Outer loop Release");
  assert.equal(header("A", "system"), "Message from A", "an unknown kind is called message");
  assert.equal(header("", "agent"), "Message from an agent");
  assert.equal(header("", "outer_loop"), "Outer loop");
  // The queue: a message is a system row without trash can, whether or not the server flags it; and the completion
  // notice switch behind it stays unchanged.
  assert.equal(ios.queue.length, QUEUE.length);
  QUEUE.forEach((q, i) => {
    const e = web.queueEntry({ text: q.text, ...(q.systemNotice === null ? {} : { systemNotice: q.systemNotice }) });
    const webRow = e.systemNotice ? t(e.label, e.labelParams) : null;
    assert.equal(ios.queue[i], webRow, `entry ${i} (${JSON.stringify(q).slice(0, 90)}): web and iOS deviate`);
  });
  const message = build({ from: "Chat B", kind: "agent", address: "chat:b", text: "Question" });
  for (const systemNotice of [undefined, false, true]) {
    const e = web.queueEntry({ text: message, ...(systemNotice === undefined ? {} : { systemNotice }) });
    assert.equal(e.systemNotice && t(e.label, e.labelParams), "Message from Chat B", `systemNotice=${systemNotice}`);
  }
  assert.equal(web.queueEntry({ text: "And another question" }).systemNotice, false, "an input stays an input");
});

test("the lines of a shared report: web and iOS take it apart the same way, and nothing of the text is lost", async () => {
  const web = await loadWeb();
  const ios = runIos();
  LINES.forEach(([title, kind, address, text, lines], i) => {
    assert.deepEqual(web.reportLines({ from: "", kind, address, text }), lines, `${title}: web`);
    assert.deepEqual(ios.lines[i], lines, `${title}: iOS`);
  });
});

test("the reports the server really builds: iOS and web read the same, every line leads to its child with the raw state", async () => {
  const web = await loadWeb();
  const ios = runIos();
  SENT.forEach((s, i) => {
    const { read, lines } = ios.cases[CASES.length + i];
    assert.deepEqual(read, web.readMessage(s.text), `${s.title}: iOS reads differently from the web`);
    assert.deepEqual([read.kind, read.address, read.state], ["report", s.address, s.state], s.title);
    assert.deepEqual(lines, web.reportLines(read), `${s.title}: other lines than on the web`);
    assert.deepEqual(lines && lines.map((l) => [l.chatId, l.state]), s.parts && s.parts.map((p) => [p.chatId, p.state]), s.title);
  });
});

test("SABOTAGE: a changed rule for reports in InboundAgentMessage.swift is seen", () => {
  const right = runIos();
  for (const [name, ...edit] of [
    ["state on every kind", "kind == reportKind && !state.isEmpty ? state : nil", "!state.isEmpty ? state : nil"],
    ["the address in brackets not first", 'addressPatterns.lazy.compactMap', "addressPatterns.reversed().lazy.compactMap"],
    ["another word border", "(?<![A-Za-z0-9_])", "\\\\b"],
    ["another space", "[\\\\t\\\\n\\\\x{0B}\\\\f\\\\r\\\\x{20}\\\\x{A0}\\\\x{1680}\\\\x{2000}-\\\\x{200A}\\\\x{2028}\\\\x{2029}\\\\x{202F}\\\\x{205F}\\\\x{3000}\\\\x{FEFF}]", "\\\\s"],
    ["a line without an address lost", "lines.append(ReportLine(text: line))", "_ = line"],
    ["the bullet kept", "without(leading, without(bullet, ", "without(leading, ("],
    ["another kind taken apart", "guard kind == Self.reportKind, senderChatId == nil", "guard senderChatId == nil"],
  ]) {
    const wrong = runIos(edit);
    assert.notDeepEqual([wrong.cases, wrong.lines], [right.cases, right.lines], `stayed green: ${name}`);
  }
});

test("what the board says: web and iOS take every message apart the same way, and the entries a report names", async () => {
  const web = await loadWeb();
  const ios = runIos();
  BOARD.forEach((f, i) => {
    const m = web.messageCard(f.text), lines = web.boardLines(m), from = web.chatOfAddress(m.address);
    assert.deepEqual(ios.board[i].lines, lines, `${f.title}: iOS deviates from the web`);
    if (lines) assert.equal(ios.board[i].header, `From the board${from && m.from ? ` · ${m.from}` : ""}`, `${f.title}: header`);
  });
  assert.deepEqual(new Set(BOARD.flatMap((_, i) => (ios.board[i].lines ?? []).map((l) => l.reason ?? l.kind))), new Set([...REASONS, "entry", "report", "more", "text"]), "a kind of line no case has");
  NAMED.forEach((text, i) => assert.deepEqual(ios.named[i], web.entriesNamed(text), `entries of ${JSON.stringify(text)}`));
  assert.deepEqual(NAMED.map((_, i) => ios.named[i]?.filter((p) => p.entry).length ?? 0), [2, 2, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2, 0, 1, 0]);
});

test("SABOTAGE: a changed rule for the board is seen", () => {
  const right = runIos();
  for (const [name, ...edit] of [
    ["others lost", "line.others = h[9] != nil", "line.others = false"],
    ["whose question it was", "each($0[0], quotes($0[1]))", "each(nil, quotes($0[1]))"],
    ["a question lost", "each(nil, quotes($0))", "each(nil, Array(quotes($0).prefix(1)))"],
    ["who else had asked", 'line.alsoAsked = quotes(h[15] ?? "")', "line.alsoAsked = []"],
    ["what it waits for, in German", "|Er wartet auf dem Board auf", "", SOURCE_LINKS_SWIFT],
    ["whose the title is", 'if h[11] == "title"', 'if h[11] == "text"'],
    ["a line of the person's words lost", 'last.said.map { $0 + "\\n" + words } ?? words', "words"],
    ["the person's own mark taken away", "line.utf16.dropFirst(2)", 'line.utf16.drop { $0 == 62 || $0 == 32 }'],
    ["an unknown form claims a reason", "return BoardEntryLine(entry: id, text: rest)", "return BoardEntryLine(entry: id, reason: .assigned, text: rest)"],
    ["the rest not counted", "lines.append(.more(count))", "_ = count"],
    ["an entry inside a path", "(?<![A-Za-z0-9_:/.-])board:", "board:", SOURCE_LINKS_SWIFT],
    ["the German sentence", "|Unfertig auf dem Board", "", SOURCE_LINKS_SWIFT],
    ["a bare b7", "sentence.range(at: 1)", "all", SOURCE_LINKS_SWIFT],
  ]) {
    const wrong = runIos(edit);
    assert.notDeepEqual([wrong.board, wrong.named], [right.board, right.named], `stayed green: ${name}`);
  }
});

// The sender's card (`message_out`) and the jump of the inbound card: web and iOS read the same row the same way, and the
// expectation is written out. COUNTER-TESTS (shown red, reverted): in lib/agents-message.ts `readMessageOut` without the
// `typeof v.text !== "string"` check turns "out: without text" red; in InboundAgentMessage.swift the bool check on `at` removed
// makes "out: at as a bool" deviate (iOS 1, web 0).
test("sender's card and jump: web and iOS read message_out and the reply address the same way, and the right way", async () => {
  const web = await loadWeb();
  const ios = runIos();
  assert.equal(web.MESSAGE_OUT_ROLE, "message_out");
  assert.equal(ios.outs.length, OUT.length);
  OUT.forEach((f, i) => {
    const w = web.readMessageOut(f.text);
    assert.deepEqual(w, f.read, `${f.title}: web reads wrongly`);
    assert.deepEqual(ios.outs[i].read, w, `${f.title}: iOS deviates from the web`);
    const k = w ? web.outgoingHeader(w) : null;
    assert.equal(ios.outs[i].header, k ? t(k.label, k.labelParams) : null, `${f.title}: header web ≠ iOS`);
    // The live card arrives already parsed (SSE `card`): the same reading.
    if (f.read) assert.deepEqual(web.readMessageOut(JSON.parse(f.text)), f.read, `${f.title}: the parsed SSE card reads differently`);
  });
  const header = (name) => { const k = web.outgoingHeader({ to: { chatId: "c", name } }); return t(k.label, k.labelParams); };
  assert.equal(header("Chat B"), "Message to Chat B");
  assert.equal(header(""), "Message to another chat");
  ADDRESSES.forEach(([a, id], i) => {
    assert.equal(web.chatOfAddress(a), id, `address ${JSON.stringify(a)}: web`);
    assert.equal(ios.addresses[i], id, `address ${JSON.stringify(a)}: iOS`);
  });
});

// The reducer of the coding chat (chat/chatBubbles.ts), built from the history and from the stream: a card, no user
// bubble, and an open question stays open (nobody wrote). The counter-test is in the test: the same line as ordinary
// text closes the question and becomes a bubble.
test("reducer: the message becomes a card (in the history, as user_message and as message_injected), no bubble, no closed question", async () => {
  const out = fs.mkdtempSync(path.join(webDir, "node_modules", ".message-reducer-"));
  let mod;
  try {
    execFileSync(process.execPath, [
      tsc, path.join(webDir, "src", "components", "chat", "chatBubbles.ts"),
      "--outDir", out, "--rootDir", path.join(webDir, "src"), "--module", "es2022", "--target", "es2022",
      "--moduleResolution", "bundler", "--noCheck", "--isolatedModules", "--skipLibCheck",
    ], { cwd: webDir, stdio: "pipe" });
    mod = await import(pathToFileURL(path.join(out, "components", "chat", "chatBubbles.js")).href);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
  const text = build({ from: "Chat B", kind: "agent", address: "chat:b", text: "Is **the migration** done yet?" });
  const ask = { id: 1, role: "ask", ts: 1, text: JSON.stringify({ requestId: "r1", questions: [{ question: "Continue?", options: [] }] }) };
  const history = mod.buildBubbles([ask, { id: 2, role: "user", ts: 2, text }]);
  assert.deepEqual(history.map((b) => b.role), ["ask", "message"]);
  assert.deepEqual(history[1].message, { from: "Chat B", kind: "agent", address: "chat:b", text: "Is **the migration** done yet?" });
  assert.equal(history[0].ask.answerable, true, "an agent's message does not close a question");
  const against = mod.buildBubbles([ask, { id: 2, role: "user", ts: 2, text: "Is the migration done yet?" }]);
  assert.deepEqual(against.map((b) => b.role), ["ask", "user"], "counter-test: an ordinary text stays a user bubble");
  assert.equal(against[0].ask.answerable, false, "counter-test: an ordinary text closes the question");

  const ctx = {
    stream: { open: false, gotText: false }, now: 0, wfStatus: undefined, activeId: null, joined: false, runStart: null,
    inTok: 0, outTok: 0, t, resultToText: () => "",
  };
  const start = mod.buildBubbles([ask]);
  const live = mod.reduceChatEvent(start, { type: "harness", subtype: "user_message", text }, ctx);
  assert.deepEqual(live.map((b) => b.role), ["ask", "message"], "user_message: card instead of bubble");
  assert.equal(live[0].ask.answerable, true, "user_message: the question stays open");
  const injected = mod.reduceChatEvent(start, { type: "harness", subtype: "message_injected", text }, ctx);
  assert.deepEqual(injected.map((b) => b.role), ["ask", "message", "assistant"], "message_injected: card, then the new answer");
  assert.equal(injected[0].ask.answerable, true, "message_injected: the question stays open");
});

// The other views that read history rows ask the same switch (source contract; nothing is drawn here).
test("the web row and the iOS timeline ask the switch, in the history AND in the stream", () => {
  const read = (...parts) => fs.readFileSync(path.join(repo, ...parts), "utf8");
  assert.match(read("web", "src", "components", "chat", "ChatBubbleRow.tsx"), /b\.role === "message" \?/, "ChatBubbleRow draws the card");
  const chat = (d) => read("mobile", "CbaseMobile", "Chat", d);
  assert.match(chat("ChatViewModel+Timeline.swift"), /case "user" where InboundAgentMessage\.isMessage\(entry\.text\):[^]*?role: \.message, message: InboundAgentMessage\.card\(entry\.text\)/);
  // Before the completion notice: a `case "user" where CompletionNotice…` ahead of it would never catch the line, an ordinary "user" ahead of it would.
  const tl = chat("ChatViewModel+Timeline.swift");
  assert.ok(tl.indexOf('case "user" where InboundAgentMessage.isMessage') < tl.indexOf('case "user":'), "the kind stands before the ordinary user case");
  assert.match(chat("ChatViewModel+Stream.swift"), /if let message = InboundAgentMessage\.card\(text\) \{\n\s*\/\/[^\n]*\n\s*timeline\.append\(TimelineItem\(role: \.message, message: message\)\)\n\s*return/);
  assert.match(chat("ChatViewModel+Blocks.swift"), /if !silent, let message = InboundAgentMessage\.card\(text\) \{/);
  assert.match(chat("ChatTimelineRow.swift"), /case \.message:\n\s*if let message = item\.message \{\n\s*AgentMessageCardView\(message: message, chatId: chatId\)/);
  // The sender's card (`message_out`): the row, the live event and the drawn card, on both sides.
  assert.match(read("web", "src", "components", "chat", "ChatBubbleRow.tsx"), /b\.role === "message_out" \?[^]*?<AgentMessageCard outgoing=\{b\.outgoing\} \/>/, "ChatBubbleRow draws the sender's card");
  const bubbles = read("web", "src", "components", "chat", "chatBubbles.ts");
  assert.match(bubbles, /e\.role === MESSAGE_OUT_ROLE\) \{[^]*?readMessageOut\(e\.text\)/, "buildBubbles reads the row");
  assert.match(bubbles, /evt\.subtype === "message_out"\) \{[^]*?readMessageOut\(evt\.card\)/, "the reducer reads the live card");
  assert.match(chat("ChatViewModel+Timeline.swift"), /case "message_out":[^]*?OutgoingAgentMessage\.read\(entry\.text\)[^]*?role: \.messageOut, outgoing: outgoing/);
  assert.match(chat("ChatViewModel+Stream.swift"), /case "message_out":[^]*?OutgoingAgentMessage\.read\([^]*?role: \.messageOut, outgoing: outgoing/);
  assert.match(chat("ChatTimelineRow.swift"), /case \.messageOut:\n\s*if let outgoing = item\.outgoing \{\n\s*AgentMessageCardView\(outgoing: outgoing\)/);
  // The jump: web through `cbase-open-chat`, iOS through `openOtherChat`, both from the target of the sender's card AND the
  // reply address of the inbound card.
  const card = read("web", "src", "components", "chat", "AgentMessageCard.tsx");
  assert.match(card, /new CustomEvent\("cbase-open-chat", \{ detail: chatId \}\)/);
  assert.match(card, /outgoing\.to\.chatId && <OpenChat chatId=\{outgoing\.to\.chatId\} \/>/);
  assert.match(card, /const from = chatOfAddress\(message\.address\)/);
  const iosCard = chat("AgentMessageCard.swift");
  assert.match(iosCard, /return message\?\.senderChatId/);
  assert.match(iosCard, /await state\.openOtherChat\(chatId\)/);
  assert.match(iosCard, /if let target \{\n\s*open\(target, /);
  // A report of child chats: the state of one in the header, the lines of several, each with its own jump.
  assert.match(iosCard, /if let word = ReportWords\.word\(raw: message\?\.state\) \{\n\s*Text\(L\(word\.word\)\)/);
  assert.match(iosCard, /if let lines = message\?\.reportLines \{[^]*?\n\s*report\(line\)\n[^]*?\} else \{\n\s*content\n/);
  assert.match(iosCard, /BoardMessageLines\(lines: board, [^\n]*, report: report\)/, "a report that came in a message of the board looks the same");
  assert.match(iosCard, /if let id = line\.chatId \{ open\(id, /);
});

test("every header is translated, in the web and on iOS", async () => {
  const web = await loadWeb();
  const entries = (q) => new Set([...q.matchAll(/^\s*"((?:[^"\\]|\\.)*)"\s*:\s*"/gm)].map((m) => m[1]));
  const webKey = entries(fs.readFileSync(path.join(webDir, "src", "lib", "i18n-de.ts"), "utf8"));
  const iosKey = entries(["LocDEBase.swift", "LocDEMobile.swift", "LocDECommunication.swift"]
    .map((d) => fs.readFileSync(path.join(repo, "mobile", "CbaseMobile", "Kit", d), "utf8")).join("\n"));
  const labels = [...new Set([
    ...[["A", "agent"], ["A", "outer_loop"], ["", "agent"], ["", "outer_loop"]].map(([from, kind]) => web.messageHeader({ from, kind }).label),
    ...["A", ""].map((name) => web.outgoingHeader({ to: { chatId: "c", name } }).label),
    "Open chat",
  ])];
  assert.equal(labels.length, 7);
  assert.deepEqual(labels.filter((l) => !webKey.has(l)), [], "without German version in the web");
  assert.deepEqual(labels.filter((l) => !iosKey.has(l)), [], "without German version on iOS");
});
