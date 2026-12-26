// The "open chat" seam: server, web, iOS and the UI-test fixture bound to the SAME field names.
//
//   N1: the `connected` of every stream carries the state of the history (`lastId`, `total`) and the not yet stored text of the
//       running turn (`streamText`, `streamTextTruncated`); `GET .../log/delta` answers `{ total, lastId, rows }`. Both clients
//       reconcile against it (`web/src/lib/history-reconcile.ts`, `chatCache.ts`; iOS `ChatViewModel+Reconcile.swift`).
//       It also carries what stands around the history (`around`): both clients replace their own state with it in ONE place
//       (web `chatAround.ts` and `ChatPane.tsx`, iOS `takeOverAround` and `connected`). "Skip" and "Cancel" of a workflow name what the
//       client showed (`seen`), and the server compares the same fields.
//   N2: a row written outside the turn stream arrives as the event `{ type: "row", row }` (server.js, `store.setRowsObserver`;
//       web `chatBubbles.ts`, iOS `ChatViewModel+Stream.swift` -> `rowFromStream`).
//   N3: an image attachment carries `w`/`h` from the file header (`runtime/image-dimensions.js:withImageDimensions`; web `Attachment`
//       + `imageFrame(a.w, a.h, ...)`, iOS `Attachment.w/h`; OPTIONAL, because a synthesized Decodable would otherwise demand
//       every key and every older attachment would make the history unreadable).
// A field renamed on ONE side would be noticed nowhere: `ChatEvent` is `Record<string, any>` in the web, iOS reads `JSONValue`
// by index (nil => "server without N1" => silent fallback), and the fixture would check its own invention.
//
// Read as TEXT: no compiler, no xcrun, runs on any machine, NOT `onlyMacOS`. Plus once EXECUTED: `withImageDimensions`. Per side
// one built-in sabotage on an in-memory copy, each => deviation; before each sabotage the test checks that its line is still
// there (otherwise the sabotage would prove nothing).
//
// Counter-test: in ChatViewModel+Reconcile.swift `event["total"]` to `event["total"]` => red
// ('iOS ChatViewModel+Reconcile.swift does not read event["total"]').
//
// Run:  node --test --test-reporter=tap web/test/chat-seam-binding.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => fs.readFileSync(path.join(repo, p), "utf8");

/** `openAsk` (the card that can still be answered) stands beside the list: a server that does not name it leaves the cards as the rows say. */
/** The names of the seam: ONE list for all four sides. */
const SEAM = {
  connected: ["lastId", "total", "streamText", "streamTextTruncated"],
  around: ["approvals", "workflow", "limitWait", "runStartedAt", "now", "runTokens", "goal", "goalPaused"],
  approval: ["requestId", "toolName", "input", "toolUseId", "suggestedRule", "inputTruncated"],
  seen: ["id", "step", "status", "pending", "nodeId"],
  state: ["lastId", "total"],
  delta: ["total", "lastId", "rows"],
  row: { type: "row", field: "row" },
  attachment: ["w", "h"],
};

const SOURCES = {
  server: {
    routes: "server/backend/electron/server/chats/routes.js",
    serverJs: "server/backend/electron/server/server.js",
    image: "server/backend/electron/server/runtime/image-dimensions.js",
    permissions: "server/backend/electron/server/runs/permissions.js",
    workflows: "server/backend/electron/server/workflows/routes.js",
  },
  web: {
    reconcile: "web/src/lib/history-reconcile.ts",
    cache: "web/src/components/chat/chatCache.ts",
    bubbles: "web/src/components/chat/chatBubbles.ts",
    around: "web/src/components/chat/chatAround.ts",
    pane: "web/src/components/chat/ChatPane.tsx",
    types: "web/src/lib/api/workspace.ts",
    rowRow: "web/src/components/chat/ChatBubbleRow.tsx",
  },
  ios: {
    reconcile: "mobile/CbaseMobile/Chat/ChatViewModel+Reconcile.swift",
    stream: "mobile/CbaseMobile/Chat/ChatViewModel+Stream.swift",
    models: "mobile/CbaseMobile/Models/Models.swift",
    workflows: "mobile/CbaseMobile/Chat/ChatViewModel+Workflows.swift",
  },
  fixture: {
    chat: "mobile/test-fixtures/chat-gateway/routes-chat.mjs",
    fixture: "mobile/test-fixtures/chat-gateway/routes-fixture.mjs",
    seeds: "mobile/test-fixtures/chat-gateway/seeds.mjs",
    run: "mobile/test-fixtures/chat-gateway/routes-run.mjs",
  },
};

const texts = (page) => Object.fromEntries(Object.entries(SOURCES[page]).map(([k, p]) => [k, read(p)]));
const rowsWith = (text, marker) => text.split("\n").filter((z) => z.includes(marker));
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The block from `header` to the first line that holds only `}` (type, function, struct); "" without a header. */
function block(text, header) {
  const i = text.indexOf(header);
  if (i < 0) return "";
  const end = text.indexOf("\n}", i);
  return text.slice(i, end < 0 ? undefined : end + 2);
}

/** `{ type: "row", row }` or `{ type: "row", row: x }`: the N2 event on one line. */
const carriesRow = (z) => new RegExp(`type:\\s*"${SEAM.row.type}"\\s*,\\s*${SEAM.row.field}\\s*(?::[^}]*)?\\}`).test(z);
/** A field as key of an object literal (`{ f: ...`, `, f: ...` or at the line start of a multi-line literal). */
const key = (z, f) => new RegExp(`(?:[{,]|^)\\s*${f}:`, "m").test(z);

// ── The four sides ─────────────────────────────────────────────────────────────────────────────────────────────────────────

function serverDeviations(t) {
  const deviations = [];
  const connected = rowsWith(t.routes, 'subtype: "connected"');
  if (connected.length !== 1) deviations.push(`Server: ${connected.length} 'connected' lines in chats/routes.js (expected 1)`);
  for (const z of connected) for (const f of SEAM.connected) if (!key(z, f)) deviations.push(`Server connected: '${f}' missing`);
  for (const z of connected) if (!z.includes("...around")) deviations.push("Server connected: what stands around the history is missing");
  const around = t.routes.slice(t.routes.indexOf("const around = {"), t.routes.indexOf("};", t.routes.indexOf("const around = {")));
  for (const f of SEAM.around) if (!key(around, f)) deviations.push(`Server connected: '${f}' missing around the history`);
  if (!key(around, "openAsk")) deviations.push("Server connected: 'openAsk' missing around the history");
  const view = t.permissions.slice(t.permissions.indexOf("const requestView ="), t.permissions.indexOf("const INPUT_MAX ="));
  for (const f of SEAM.approval) if (!key(view, f)) deviations.push(`Server permissions.js: an open approval without '${f}'`);
  if (!t.workflows.includes(`skip ? ${JSON.stringify(SEAM.seen).replaceAll(",", ", ")} : ["id"]`)) deviations.push("Server workflows/routes.js: 'seen' is not compared by the fields of the seam");
  const delta = rowsWith(t.routes, "stats.lastId").filter((z) => z.includes("send(res, 200"));
  if (delta.length < 2) deviations.push(`Server: the answers of GET .../log/delta not found (${delta.length} instead of 2)`);
  for (const z of delta) for (const f of SEAM.delta) if (!key(z, f)) deviations.push(`Server .../log/delta: '${f}' missing in ${z.trim()}`);
  const observer = rowsWith(t.serverJs, "setRowsObserver(");
  if (observer.length !== 1 || !carriesRow(observer[0])) deviations.push(`Server server.js: the event is not { type: "${SEAM.row.type}", ${SEAM.row.field} }`);
  for (const f of SEAM.attachment) if (!new RegExp(`\\b${f}: dimensions\\.${f}\\b`).test(t.image)) deviations.push(`Server image-dimensions.js: withImageDimensions does not set '${f}'`);
  return deviations;
}

function webDeviations(t) {
  const deviations = [];
  for (const f of SEAM.state) {
    if (!new RegExp(`evt\\.${f}\\b`).test(block(t.reconcile, "export function reconcileNeeded("))) deviations.push(`Web history-reconcile.ts: reconcileNeeded does not read '${f}'`);
    if (!new RegExp(`evt\\.${f}\\b`).test(block(t.cache, "async function rowsOf("))) deviations.push(`Web chatCache.ts: the rows of a 'connected' do not go by '${f}'`);
  }
  const connected = block(t.bubbles, 'if (evt.subtype === "connected")');
  for (const f of ["streamText", "streamTextTruncated"]) if (!new RegExp(`evt\\.${f}\\b`).test(connected)) deviations.push(`Web chatBubbles.ts: 'connected' does not read '${f}'`);
  for (const f of SEAM.around) if (!new RegExp(`evt\\.${f}\\b`).test(f === "approvals" || f === "workflow" || f === "limitWait" ? t.around : t.pane)) deviations.push(`Web: 'connected' does not read '${f}'`);
  if (!/evt\.openAsk\b/.test(connected)) deviations.push("Web chatBubbles.ts: 'connected' does not read 'openAsk'");
  for (const f of SEAM.approval) if (!new RegExp(`\\br\\.${f}\\b`).test(t.around)) deviations.push(`Web chatAround.ts: an open approval without '${f}'`);
  for (const f of SEAM.seen) if (!t.around.includes(`${f}: run.${f}`)) deviations.push(`Web chatAround.ts: 'seen' without '${f}'`);
  const logDelta = block(t.types, "export interface LogDelta {");
  for (const f of SEAM.delta) if (!new RegExp(`^\\s*${f}:`, "m").test(logDelta)) deviations.push(`Web lib/api/workspace.ts: LogDelta without '${f}'`);
  for (const f of ["total", "rows"]) if (!new RegExp(`delta\\.${f}\\b`).test(t.cache)) deviations.push(`Web chatCache.ts: the delta does not read '${f}'`);
  const branch = rowsWith(t.bubbles, `evt.type === "${SEAM.row.type}"`);
  if (branch.length !== 1 || !branch[0].includes(`evt.${SEAM.row.field}`)) deviations.push(`Web chatBubbles.ts: no branch for '${SEAM.row.type}' that reads evt.${SEAM.row.field}`);
  const attachment = block(t.types, "export interface Attachment {");
  for (const f of SEAM.attachment) if (!new RegExp(`^\\s*${f}\\?: number;`, "m").test(attachment)) deviations.push(`Web lib/api/workspace.ts: Attachment without '${f}?: number'`);
  const [w, h] = SEAM.attachment;
  if (!new RegExp(`imageFrame\\(a\\.${w}, a\\.${h}\\b`).test(t.rowRow)) deviations.push(`Web ChatBubbleRow.tsx: the attachment does not reserve its space via imageFrame(a.${w}, a.${h}, ...)`);
  return deviations;
}

function iosDeviations(t) {
  const deviations = [];
  for (const f of [...SEAM.connected, SEAM.row.field]) if (!t.reconcile.includes(`event["${f}"]`)) deviations.push(`iOS ChatViewModel+Reconcile.swift does not read event["${f}"]`);
  for (const f of SEAM.around) if (!t.stream.includes(`event["${f}"]`)) deviations.push(`iOS ChatViewModel+Stream.swift does not read event["${f}"]`);
  if (!t.stream.includes('event["openAsk"]')) deviations.push("iOS ChatViewModel+Stream.swift does not read event[\"openAsk\"]");
  const request = block(t.models, "extension PermissionRequest {");
  for (const f of SEAM.approval) if (!request.includes(`json["${f}"]`)) deviations.push(`iOS PermissionRequest does not read json["${f}"]`);
  for (const f of SEAM.seen) if (!t.workflows.includes(`${f}: $0.${f}`)) deviations.push(`iOS ChatViewModel+Workflows.swift: 'seen' without '${f}'`);
  if (!new RegExp(`type == "${SEAM.row.type}"`).test(t.stream)) deviations.push(`iOS ChatViewModel+Stream.swift: no branch for '${SEAM.row.type}'`);
  const attachment = block(t.models, "struct Attachment: Codable");
  if (!attachment) deviations.push("iOS Models.swift: struct Attachment not found");
  for (const f of SEAM.attachment) if (!new RegExp(`^\\s*var ${f}: Int\\?$`, "m").test(attachment)) deviations.push(`iOS Attachment: '${f}' missing or not optional (Int?); an attachment without dimensions would make the history unreadable`);
  const keyAttachment = /enum CodingKeys[^{]*\{([^}]*)\}/.exec(attachment)?.[1];
  if (keyAttachment) for (const f of SEAM.attachment) if (!new RegExp(`\\b${f}\\b`).test(keyAttachment)) deviations.push(`iOS Attachment: CodingKeys without '${f}'`);
  const delta = block(t.models, "struct LogDelta: Decodable");
  const keys = /enum CodingKeys: String, CodingKey \{ case ([^}]*)\}/.exec(delta)?.[1].split(",").map((s) => s.trim()) ?? [];
  for (const f of SEAM.delta) if (!keys.includes(f)) deviations.push(`iOS LogDelta: CodingKeys without '${f}'`);
  return deviations;
}

function fixtureDeviations(t) {
  const deviations = [];
  const seed = block(t.seeds, "function historyStatus(");
  for (const f of SEAM.state) if (!key(seed, f)) deviations.push(`Fixture seeds.mjs: historyStatus without '${f}'`);
  // Every `connected` of the fixture (main and additional chats) carries the state, directly or via `historyStatus(...)`.
  const places = [];
  for (let i = t.chat.indexOf('subtype: "connected"'); i >= 0; i = t.chat.indexOf('subtype: "connected"', i + 1)) {
    places.push(t.chat.slice(i, t.chat.indexOf("})}", i)));
  }
  if (places.length < 2) deviations.push(`Fixture routes-chat.mjs: ${places.length} 'connected' instead of at least 2`);
  for (const s of places) {
    for (const f of SEAM.state) if (!key(s, f) && !/\.\.\.historyStatus\(/.test(s)) deviations.push(`Fixture connected without '${f}': ${s.slice(0, 80)}`);
  }
  const main = places.filter((s) => /\bstreamText:/.test(s));
  if (main.length !== 1) deviations.push(`Fixture routes-chat.mjs: ${main.length} 'connected' with streamText (expected 1, the main chat)`);
  for (const s of main) for (const f of ["streamText", "streamTextTruncated"]) if (!key(s, f)) deviations.push(`Fixture connected: '${f}' missing`);
  for (const s of places) for (const f of SEAM.around) if (!key(s, f)) deviations.push(`Fixture connected without '${f}': ${s.slice(0, 80)}`);
  if (!t.run.includes(`act === "skip" ? ${JSON.stringify(SEAM.seen).replaceAll(",", ", ")} : ["id"]`)) deviations.push("Fixture routes-run.mjs: 'seen' is not compared like on the server");
  if (!/\{ \.\.\.historyStatus\(rowsValue\), rows:/.test(t.chat)) deviations.push(`Fixture routes-chat.mjs: .../log/delta does not answer { ...historyStatus(rowsValue), rows }`);
  const events = rowsWith(t.fixture, `chatEvent({ type: "${SEAM.row.type}"`);
  if (events.length !== 1 || !carriesRow(events[0])) deviations.push(`Fixture routes-fixture.mjs: the event is not { type: "${SEAM.row.type}", ${SEAM.row.field} }`);
  const [w, h] = SEAM.attachment;
  if (!new RegExp(`Object\\.assign\\(attachment, \\{ ${w}, ${h} \\}\\)`).test(t.fixture)) deviations.push(`Fixture routes-fixture.mjs: the image attachment does not carry '${w}'/'${h}'`);
  return deviations;
}

/** A copy with ONE replacement; the line must be there, otherwise the sabotage would prove nothing. */
function sabotaged(t, keyName, old, fresh) {
  assert.ok(t[keyName].includes(old), `the line for the sabotage is gone ('${old}'): update it`);
  return { ...t, [keyName]: t[keyName].split(old).join(fresh) };
}

// ── Tests ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────

test("server: connected carries lastId/total/streamText/streamTextTruncated, delta { total, lastId, rows }, event row with row, attachment w/h", async () => {
  assert.deepEqual(serverDeviations(texts("server")), []);
  // Executed once: the same keys the text shows.
  const { withImageDimensions } = await import(pathToFileURL(path.join(repo, SOURCES.server.image)).href);
  const including = withImageDimensions({ name: "a.png" }, { w: 640, h: 960 });
  assert.deepEqual(SEAM.attachment.map((f) => including[f]), [640, 960]);
  assert.deepEqual(withImageDimensions({ name: "a.png" }, null), { name: "a.png" }, "without dimensions no guessed field");
});

test("web: history-reconcile, chatCache, chatBubbles, types and ChatBubbleRow read the same names", () => {
  assert.deepEqual(webDeviations(texts("web")), []);
});

test("iOS: ChatViewModel+Reconcile/+Stream and Models.swift read the same names (w/h optional)", () => {
  assert.deepEqual(iosDeviations(texts("ios")), []);
});

// A row behind the running response closes it first; appended to the open one, the text after it ran into the bubble before the row
// (web: `closeOpen` in chatBubbles.ts, chat-open.test.mjs; the picture on the phone: ChatReconcileUITests).
test("iOS: every row that arrives behind a running response closes it", () => {
  const stream = read(SOURCES.ios.stream);
  for (const [kind, append] of [["message_out", "role: .messageOut"], ["monitor", "role: .monitor"], ["workflow_step", "role: .workflow"], ["limit_line", "role: .limit"]]) {
    const at = stream.indexOf(`case "${kind}":`), until = stream.indexOf("\n        case ", at + 1);
    const branch = stream.slice(at, until);
    assert.ok(at > 0 && branch.includes(append), `the branch ${kind} is gone: update it`);
    assert.ok(branch.indexOf("closeOpenBubble()") > 0 && branch.indexOf("closeOpenBubble()") < branch.indexOf(append), `${kind} is appended to an open response`);
  }
  const error = block(read("mobile/CbaseMobile/Chat/ChatViewModel+Blocks.swift"), "func addError(");
  assert.ok(error.indexOf("closeOpenBubble()") > 0 && error.indexOf("closeOpenBubble()") < error.indexOf("timeline.append("), "an error row is appended to an open response");
});

// The open history is the rows up to the "connected", its buffer below them, then the events (web: history-order.test.mjs, whose
// sequences this order passes too). Rows and the bubble of the running turn are never folded into one another.
test("iOS: a \"connected\" puts the rows in place of everything, with the errors only this app knows behind them", () => {
  const source = read(SOURCES.ios.reconcile), body = block(source, "func reconcileHistory(");
  const at = (text) => { const i = body.indexOf(text); assert.ok(i > 0, `missing: ${text}`); return i; };
  assert.ok(at("historyUntil(lastId:") < at("supplementOpenBubble("), "the bubble decides before the rows are asked");
  assert.ok(at("guard let history else {") < at("supplementOpenBubble("), "the bubble is patched although the rows are there");
  assert.ok(at("\n        closeOpenBubble()\n        takeOverHistory(") < at("takeOverStreamText(truncated"), "the buffer stands below the rows");
  assert.match(block(source, "func takeOverHistory("), /applyTimeline\(buildTimeline\(rows\) \+ own\)/);
});

// Which approvals are open says the server alone: a list in every "connected", a ruling for every way out of a request (runs/approvals.js
// fires "afterPermission" for each). A client that clears them itself loses the card of a background agent (web: chat-gap.test.mjs).
test("iOS: a ruling takes the approval away, the end of a run does not", () => {
  const stream = read(SOURCES.ios.stream), branch = (name) => { const at = stream.indexOf(`case ${name}:`); assert.ok(at > 0, name); return stream.slice(at, stream.indexOf("\n        case ", at + 1)); };
  for (const end of ['"run_done", "run_aborted"', '"run_error"']) assert.ok(!branch(end).includes("permissionRequests"), `${end} clears the open approvals`);
  for (const out of ['"approval_ruling"', '"permission_resolved"']) assert.match(branch(out), /permissionRequests\.removeAll \{ \$0\.requestId == id \}/, out);
  const approvals = read("server/backend/electron/server/runs/approvals.js");
  assert.equal(approvals.split("pendingPermissions.delete(").length, approvals.split('fireHooks("afterPermission"').length, "a request leaves without a ruling");
});

// What fails is said, and nothing that was typed or decided is lost (the picture: ChatReconcileUITests).
test("iOS: a failed send, decision or removal gives back what it took", () => {
  const branch = (file, from, to) => { const text = read(`mobile/CbaseMobile/Chat/${file}`); const i = text.indexOf(from); assert.ok(i >= 0, from); return text.slice(i, text.indexOf(to, i)); };
  const send = branch("ChatViewModel+Lifecycle.swift", "func send() async", "\n    }\n\n");
  assert.ok(send.slice(send.lastIndexOf("} catch {")).includes("giveBack("), "a failed send loses its text");
  assert.ok(send.includes("failedSends.removeValue(forKey: sent) ?? UUID()") && send.includes("Self.failedSends[sent] = sendId") && send.includes("response.repeated == true"), "a message whose answer was lost goes out as a second one");
  const back = branch("ChatViewModel+Draft.swift", "func giveBack(", "\n    }\n\n");
  assert.ok(back.includes("field.input = Self.joinedDraft(") && back.includes("field.quotes = back + field.quotes") && back.includes("field.attachments = files + field.attachments"), "a failed send overwrites what was typed since");
  assert.ok(back.includes("let field = openField") && back.includes("Self.deleted.contains(draftKey) { return }"), "it goes into a view nobody sees, or to a chat that is gone");
  const decide = branch("ChatViewModel+Questions.swift", "func decidePermission(", "\n    }\n}");
  assert.ok(decide.includes("defer { decidingRequests.remove(request.requestId) }") && decide.includes("response.ok == false"), "a failed decision loses the card, or one nobody waited for counts");
  const cancel = branch("ChatViewModel+Assignments.swift", "func cancelQueued(", "\n    }\n\n");
  assert.ok(cancel.includes("status == 404") && cancel.includes("queued.insert(item") && cancel.includes("addError("), "a failed removal from the queue is silent");
});

// A chat without a message stands in no list: until its first message has arrived, everything at its field belongs to the draft it came
// from (web: chat/chatPlaces.ts, chat-switch.test.mjs (9); the picture: ChatReconcileUITests).
test("iOS: a chat keeps the draft's key until its first message has arrived", () => {
  const server = read("mobile/CbaseMobile/Chat/ChatViewModel+Server.swift"), send = read("mobile/CbaseMobile/Chat/ChatViewModel+Lifecycle.swift");
  assert.ok(!server.includes("draftKey = "), "the creation alone moves the draft to a chat nobody can find");
  assert.match(send, /if firstMessagePending \{\s+firstMessagePending = false\s+draftSent\(\)/);
  assert.match(read("mobile/CbaseMobile/Chat/ChatViewModel+Assignments.swift"), /if isDraft \|\| firstMessagePending \{\s+let file = "draft-/, "a file goes up into a chat nobody can find");
});

// `connected` shortens a long approval (server runs/permissions.js): nobody allows it without a look at all of it (the picture:
// ChatReconcileUITests; web: chat-gap.test.mjs (9)).
test("iOS: a shortened approval offers no \"Allow\", and one known whole stays whole", () => {
  const card = block(read("mobile/CbaseMobile/Chat/ChatCards.swift"), "struct PermissionCard: View {");
  assert.match(card, /if shortened \{\s+Button\(L\("Show all"\)\)[\s\S]+?\} else \{\s+Button\("Allow"\)/);
  assert.match(card, /!request\.suggestedRule\.isEmpty, !shortened/);
  assert.match(read(SOURCES.ios.stream), /request\.inputTruncated == 0 \? request : known\.first/);
});

// Changing the provider is ONE server operation (runs/routes.js …/provider-switch). A client that compacts and then PATCHes the
// provider itself has a gap between the two in which a limit or a slow summary costs the chat its memory.
test("provider switch: web and iOS call the one operation, follow its outcome on the stream, and compact nothing themselves", () => {
  const between = (text, from, to) => { const i = text.indexOf(from); assert.ok(i >= 0, from); return text.slice(i, text.indexOf(to, i + from.length)); };
  assert.ok(read("server/backend/electron/server/runs/routes.js").includes('sub === "/provider-switch"'));
  const pane = read("web/src/components/chat/ChatPane.tsx");
  const web = between(pane, "async function doProviderSwitch(", "\n  }\n");
  assert.ok(web.includes("/provider-switch`") && !web.includes("/compact") && !web.includes('"PATCH"'), web);
  assert.ok(web.includes("if (r.pending) compactPendingRef.current = chatId;") && pane.includes("if (evt.switch) loadList()"));
  const actions = read("mobile/CbaseMobile/Chat/ChatViewModel+Actions.swift");
  const ios = between(actions, "func updateSettings(", "\n    }\n\n");
  assert.ok(ios.includes("try await switchProvider(to: provider, model: model)") && !ios.includes("compact()"), ios);
  assert.ok(ios.includes("provider: switching ? nil : provider"), "a switch still running is overtaken by the PATCH");
  assert.ok(between(actions, "func switchProvider(", "\n    }\n\n").includes("/provider-switch"));
  assert.match(read("mobile/CbaseMobile/Chat/ChatViewModel+Stream.swift"), /event\["switch"\]\?\.boolValue == true \{ Task \{ await refreshChatOnly\(\) \} \}/);
});

// A request that writes a summary is answered after at most `compactAnswerMs` (then `pending`). A client that gives up earlier reports
// a failure while the server compacts on. The web client sets no limit of its own; iOS has a session default, so it needs its own.
test("compact and provider switch: iOS waits longer than the server may take to answer", () => {
  const server = Number(read("server/backend/electron/server/runs/routes.js").match(/function compactAnswerMs\(\) \{[\s\S]*?: ([\d_]+);\n\}/)[1].replaceAll("_", ""));
  const session = Number(read("mobile/CbaseMobile/Models/APIClient.swift").match(/timeoutIntervalForRequest = (\d+)/)[1]) * 1000;
  const assignments = read("mobile/CbaseMobile/Chat/ChatViewModel+Assignments.swift");
  const own = Number(assignments.match(/static let summaryTimeout: TimeInterval = (\d+)/)[1]) * 1000;
  assert.ok(server > session, "the session default alone would do — then this test is moot");
  assert.ok(own >= server + 15_000, `iOS gives up after ${own} ms, the server answers after up to ${server} ms`);
  for (const [name, text, route] of [["compact", assignments, "/compact"], ["switch", read("mobile/CbaseMobile/Chat/ChatViewModel+Actions.swift"), "/provider-switch"]]) {
    const i = text.indexOf(`/api/chats/\\(chat.id)${route}"`);
    assert.ok(i >= 0, name);
    assert.match(text.slice(i, i + 160), /timeout: Self\.summaryTimeout/, `${name} runs into the session default`);
  }
});

test("fixture: every connected carries the state, the delta, the event row and the image attachment like the server", () => {
  assert.deepEqual(fixtureDeviations(texts("fixture")), []);
});

test("counter-test (built in): a renamed field is noticed on every side", () => {
  const server = sabotaged(texts("server"), "routes", "lastId: state.lastId", "letzteId: state.lastId");
  assert.ok(serverDeviations(server).some((a) => a.includes("'lastId'")), "server sabotage went unnoticed");
  const serverRow = sabotaged(texts("server"), "serverJs", '{ type: "row", row }', '{ type: "row", line: row }');
  assert.ok(serverDeviations(serverRow).some((a) => a.includes("server.js")), "server sabotage at the event went unnoticed");

  const serverAround = sabotaged(texts("server"), "routes", "limitWait: autoContinueView(", "wait: autoContinueView(");
  assert.ok(serverDeviations(serverAround).some((a) => a.includes("'limitWait'")), "server sabotage around the history went unnoticed");
  const webAround = sabotaged(texts("web"), "around", "evt.approvals", "evt.permissions");
  assert.ok(webDeviations(webAround).some((a) => a.includes("'approvals'")), "web sabotage around the history went unnoticed");
  const iosAround = sabotaged(texts("ios"), "stream", 'event["runStartedAt"]', 'event["startedAt"]');
  assert.ok(iosDeviations(iosAround).some((a) => a.includes("runStartedAt")), "iOS sabotage around the history went unnoticed");

  const web = sabotaged(texts("web"), "bubbles", 'evt.type === "row"', 'evt.type === "line"');
  assert.ok(webDeviations(web).some((a) => a.includes("no branch")), "web sabotage went unnoticed");
  const webTruncated = sabotaged(texts("web"), "bubbles", "evt.streamTextTruncated", "evt.streamTextCut");
  assert.ok(webDeviations(webTruncated).some((a) => a.includes("'streamTextTruncated'")), "web sabotage at the buffer went unnoticed");

  const ios = sabotaged(texts("ios"), "reconcile", 'event["lastId"]', 'event["letzteId"]');
  assert.ok(iosDeviations(ios).some((a) => a.includes('event["lastId"]')), "iOS sabotage went unnoticed");
  const iosRequired = sabotaged(texts("ios"), "models", "    var w: Int?\n", "    var w: Int\n");
  assert.ok(iosDeviations(iosRequired).some((a) => a.includes("'w' missing or not optional")), "iOS sabotage at the attachment went unnoticed");

  const fixture = sabotaged(texts("fixture"), "fixture", 'chatEvent({ type: "row", row })', 'chatEvent({ type: "row", line: row })');
  assert.ok(fixtureDeviations(fixture).some((a) => a.includes("routes-fixture.mjs: the event")), "fixture sabotage went unnoticed");
  const fixtureState = sabotaged(texts("fixture"), "chat", "lastId: 0, total: 0", "lastId: 0");
  assert.ok(fixtureDeviations(fixtureState).some((a) => a.includes("connected without 'total'")), "fixture sabotage at the state went unnoticed");
});

test("the sabotage helper itself: a missing line is an error, not a silent copy", () => {
  assert.throws(() => sabotaged(texts("ios"), "stream", "exists-not-" + esc("("), "x"), /is gone/);
});
