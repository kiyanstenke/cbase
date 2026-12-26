// The arguments of a cbase tool are checked against its schema before the handler runs (mcp/arguments.js, called by cbase-mcp.js).
//
//   (1) What is converted, dropped and refused, and the text of the refusal: every problem at once, with the field names of the schema.
//   (2) On the wire: a refused call reaches no route; an accepted one arrives converted, and a cbase_agent start without a call id also
//       carries the arguments as sent (the server finds the open block of Codex by them, runs/call-blocks.js).
//   (3) THE RISK of the check: a field a handler reads but no schema declares would turn a working call into an error. So for EVERY tool
//       of the catalogue every field its handler reads stands in the schema or in `alsoReads`. The reads are taken from two sides:
//       the source of the handler, and a run of it with an object that records what is asked for. A handler that passes its whole
//       input on is bound to the functions behind it (BEHIND), whose reads count the same.
//   (4) Every field of every schema still arrives: for each tool a call with all fields filled by type passes the check.
//   (5) What the server reads beyond the schema still arrives: tags, owners, symbols as the one text in which cbase_context_get hands them
//       out (an empty one clears the field), skills and tools as a comma list, ports as a list.
//   (6) A field a client or the server reads from the call AS SENT (`readAsSent`: the task list of web, iOS and the compaction; the name of
//       a loaded skill) is refused in another type instead of converted: the answer said "ok" and the bar showed nothing.
//
// COUNTER-TESTS (each shown red, then restored): the check taken out of cbase-mcp.js => (2); a field taken from a schema (timeout_ms of
// cbase_monitor, expectedSha256 of cbase_artifacts_write, task_id in alsoReads of cbase_agent_output) => (3); a new pass-through handler
// without a row in BEHIND => (3); `sent` missing => (2); the empty placeholder not dropped => (1); the conversion of "true" => (1);
// `in` instead of Object.hasOwn in fitObject => (1); one listOrText taken out of an alsoReads => (5);
// `readAsSent` taken from cbase_task_list, or not handed on into the entries of the list => (6).
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import test from "node:test";

import { checkArguments } from "../electron/mcp/arguments.js";
import { TOOLS } from "../electron/mcp/catalog.js";
import { runEnvironment } from "../electron/mcp/lib.js";
import { AGENT_FIELDS } from "../electron/server/timeline/agent.js";
import * as store from "../electron/server/store.js";
import { makeProject, makeWorkspace, withMcp, withServer } from "./server-harness.mjs";

const read = (rel) => fs.readFileSync(new URL(`../electron/${rel}`, import.meta.url), "utf8");
// The run environments that change a schema: main agent, subagent, outer loop.
const ENVIRONMENTS = [{ depth: 0 }, { depth: 1 }, { depth: 0, outerLoop: "a:l" }];
const schemasOf = (tool) => (typeof tool.inputSchema === "function" ? ENVIRONMENTS.map((u) => tool.inputSchema({ ...runEnvironment(), ...u })) : [tool.inputSchema]);

const obj = (properties, required = []) => ({ type: "object", properties, required, additionalProperties: false });
const SCHEMA = obj({
  command: { type: "string" }, timeout_ms: { type: "integer" }, persistent: { type: "boolean" }, report: { type: "string", enum: ["rows", "end"] },
  tags: { type: "array", items: { type: "string" } }, place: obj({ row: { type: "integer" }, kind: { type: "string", enum: ["a", "b"] } }, ["row", "kind"]),
  base: { anyOf: [{ type: "string" }, { type: "object", additionalProperties: { type: "string" } }] }, free: {},
}, ["command"]);
const TOOL = { name: "cbase_probe", alsoReads: { cmd: { type: "string", insteadOf: "command" } } };
const check = (input) => checkArguments(TOOL, SCHEMA, input);

test("(1) converted, dropped, refused", () => {
  const passes = (input, args = input) => assert.deepEqual(check(input), { args });
  passes({ command: "x", timeout_ms: 5, persistent: false, report: "end", tags: ["a"], place: { row: 1, kind: "a" }, base: { repo: "main" }, free: [1] });
  // Converted: unambiguous values.
  passes({ command: 12, timeout_ms: "900000", persistent: "True", tags: '["a","b"]', place: '{"row":"3","kind":"b"}', base: "main" },
    { command: "12", timeout_ms: 900000, persistent: true, tags: ["a", "b"], place: { row: 3, kind: "b" }, base: "main" });
  // Dropped: not given, or a placeholder that says nothing. An empty text stays — it clears a value.
  passes({ command: "", timeout_ms: null, persistent: "", report: "", tags: "", place: { row: null, kind: "" }, unknown: "", other: {} }, { command: "" });
  passes({ command: "x", free: null }, { command: "x", free: null });
  passes({ cmd: "x" });
  // A name every object inherits is not a field of the schema.
  assert.match(check({ command: "x", constructor: 1, toString: "y" }).error, /unknown field constructor\n- unknown field toString/);
  // Refused, everything at once, in the names of the schema.
  const { args, error } = check({ timeoutMs: 5, timeout_ms: "15 min", persistent: 1, report: "all", tags: "a, b", place: { row: 1.5, kind: "a", col: 2 }, base: ["x"], foo: 1 });
  assert.equal(args, undefined);
  assert.equal(error, [
    "cbase_probe was not run — its arguments do not match its schema:",
    "- unknown field timeoutMs — did you mean timeout_ms?",
    '- timeout_ms must be a whole number, not the text "15 min"',
    "- persistent must be true or false, not the number 1",
    '- report must be one of rows, end, not "all"',
    '- tags must be a list, not the text "a, b"',
    "- place.row must be a whole number, not the number 1.5",
    "- unknown field place.col — allowed are row, kind",
    "- base must be a text or an object, not a list",
    "- unknown field foo",
    "- command is missing (required)",
    "Fields of cbase_probe: command (required), timeout_ms, persistent, report, tags, place, base, free.",
  ].join("\n"));
  assert.match(check({ command: null }).error, /command is missing/);
  assert.match(check([]).error, /the arguments must be an object, not a list/);
  // A schema that allows further fields keeps doing so, and an exempt tool sees everything.
  assert.deepEqual(checkArguments({ name: "x" }, { type: "object", properties: {} }, { a: 1 }), { args: { a: 1 } });
  assert.deepEqual(checkArguments({ name: "x", uncheckedArguments: true }, SCHEMA, { a: 1 }), { args: { a: 1 } });
});

test("(2) on the wire: a refused call reaches no route, an accepted one arrives converted", async () => {
  const requests = [];
  const srv = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => { requests.push({ url: req.url, body: body ? JSON.parse(body) : null }); res.setHeader("Content-Type", "application/json"); res.end("{}"); });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  try {
    await withMcp({ CBASE_BASE_URL: `http://127.0.0.1:${srv.address().port}`, CBASE_CHAT_ID: "c1", CBASE_WORKSPACE_ID: "w1" }, async ({ call, rpc }) => {
      const monitor = await call("cbase_monitor", { description: "build", command: "make", timeoutMs: 900000 });
      assert.equal(monitor.isError, true);
      assert.match(monitor.text, /^Error: cbase_monitor was not run .*\n- unknown field timeoutMs — did you mean timeout_ms\?\nFields of cbase_monitor: command, /);
      assert.deepEqual(requests, [], "the refused call reached a route");
      assert.equal((await call("cbase_monitor", { description: "build", command: "make", timeout_ms: "900000", persistent: null })).isError, false);
      assert.deepEqual(requests.pop(), { url: "/api/chats/c1/monitor", body: { description: "build", command: "make", timeout_ms: 900000 } });
      // cbase_agent: without a call id (Codex) the arguments also go as they were sent; with one they are not needed.
      const sent = { prompt: "Look.", effort: "", run_in_background: "true", tools: "Read, Grep" };
      await call("cbase_agent", sent);
      assert.deepEqual(requests.pop().body, { prompt: "Look.", run_in_background: true, tools: "Read, Grep", sent });
      await rpc("tools/call", { name: "cbase_agent", arguments: sent, _meta: { "claudecode/toolUseId": "toolu_1" } });
      assert.deepEqual(requests.pop().body, { prompt: "Look.", run_in_background: true, tools: "Read, Grep", callId: "toolu_1" });
    });
  } finally {
    srv.closeAllConnections();
    await new Promise((r) => srv.close(r));
  }
});

// ── (3) What the handlers read ───────────────────────────────────────────────

// The part of a source from `start` up to `end` — both must be there, otherwise the binding reads nothing without saying so.
function part(rel, start, end) {
  const text = read(rel);
  const a = text.indexOf(start);
  const b = a < 0 ? -1 : text.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `anchor: ${JSON.stringify(a < 0 ? start : end)} not found in ${rel}`);
  return text.slice(a, b);
}
const reads = (text, names) => [...text.matchAll(new RegExp(`\\b(?:${names})\\??\\.([A-Za-z_]\\w*)`, "g"))].map((m) => m[1]);
const quoted = (text) => [...text.matchAll(/"([A-Za-z_]\w*)"/g)].map((m) => m[1]);
const steps = (fields) => fields.map((f) => `steps[].${f}`);

// The markers the MCP server sets itself, after the arguments of the model.
const MARKERS = new Set(["ofProfile", "workflowAgent", "outerLoop", "from", "callId", "sent"]);
const RUNTIME = "server/providers/agent-runtime.js";
const ROUTES = "server/runs/routes.js";
// Handlers that pass their whole input on → the fields the code behind them reads from it.
const BEHIND = {
  cbase_monitor: () => reads(part("server/runs/monitors.js", "const kept = {", "};"), "args").concat(reads(part("server/providers/monitor-runtime.js", "function normalizeArgs(", "\n}\n"), "args")),
  cbase_wakeup: () => reads(part(ROUTES, 'if (sub === "/wakeup" && m === "POST") {', 'if (sub === "/wakeup/stop"'), "b").concat(reads(part("server/runs/wakeup.js", "export function setWakeup(", "\n}\n"), "args")),
  cbase_agent: () => reads(part(RUNTIME, "async function start(args = {}", "\n  async function send("), "args"),
  cbase_agent_output: () => reads(part(ROUTES, 'if (sub === "/agent/output"', 'if ((sub === "/agent/stop"'), "b").concat(reads(part(RUNTIME, "async function output(args = {}", "\n  function stop("), "args")),
  // The route takes its fields by name; `files` is refused there with a sentence of its own, for every sender.
  cbase_agent_send: () => part(ROUTES, "const { to, agentId, name, message, text,", "} = await readBody").match(/\w+/g).filter((w) => !["const", "files"].includes(w)),
  cbase_agent_stop: () => reads(part(ROUTES, 'const agentId = String(b.agentId || b.task_id', ";"), "b"),
  cbase_agenda_write: () => ["title", "description", "steps", ...steps([...new Set(reads(part("server/agenda/operations.js", "input.steps.forEach((step, i) => {", "const { defects }"), "op|step"))])],
  cbase_agenda_maintain: () => ["base", "title", "description", "steps", ...steps(quoted(part("server/agenda/operations.js", "const UPKEEP_FIELDS =", ";")))],
  cbase_skill_write: () => reads(part("server/toolchain/skill-routes.js", "function toolAction(chat, b) {", "\n}\n"), "b"),
  cbase_timeline_write: () => [...new Set(Object.values(AGENT_FIELDS).flat()), "revision", "action"],
  cbase_board: () => [...new Set(quoted(part("server/board/routes.js", "const ACTIONS = {", "\n};"))), "action"],
};

// Functions of the MCP server itself that take the whole input: what they read counts for every handler that calls them.
const HELPERS = {
  pidFor: () => reads(part("mcp/lib.js", "async function pidFor(a) {", "\n}\n"), "a"),
  ownEntry: () => ["projectId", ...reads(part("mcp/tools/projects.js", "async function ownEntry(a) {", "\n}\n"), "a")],
  readTaskList: () => reads(part("mcp/tools/tasks.js", "export function readTaskList(a) {", "\n}\n"), "a"),
};

/** Runs a handler with an object that records every field asked for; `whole` = it went on as a whole (spread, JSON). */
async function record(tool) {
  const asked = new Set();
  let whole = false;
  const input = new Proxy({}, {
    get: (_t, k) => { if (typeof k === "string" && k !== "toJSON") asked.add(k); return undefined; },
    has: (_t, k) => { if (typeof k === "string") asked.add(k); return false; },
    ownKeys: () => { whole = true; return []; },
  });
  try { await tool.handler(input, {}, {}); } catch { /* without a chat, a server or a value it ends early — the source covers the rest */ }
  return { asked, whole };
}
const declared = (schema, prefix = "") => Object.entries(schema?.properties || {}).flatMap(([name, field]) =>
  [prefix + name, ...(field.items?.properties ? declared(field.items, `${prefix}${name}[].`) : [])]);

test("(3) every field a handler reads is declared — for every tool of the catalogue", async () => {
  const saved = { fetch: globalThis.fetch, chat: process.env.CBASE_CHAT_ID };
  globalThis.fetch = async () => { throw new Error("no server in this test"); };
  process.env.CBASE_CHAT_ID = "c1";
  try {
    const findings = [];
    let checked = 0;
    for (const tool of TOOLS) {
      if (tool.uncheckedArguments) continue;
      const source = tool.handler.toString();
      const name = /^(?:async\s*)?\(\s*(\w+)/.exec(source)?.[1];
      const { asked, whole } = await record(tool);
      const fields = [...asked, ...(name ? reads(source, name) : [])];
      const helpers = Object.keys(HELPERS).filter((h) => name && source.includes(`${h}(${name})`));
      for (const h of helpers) fields.push(...HELPERS[h]());
      const body = helpers.reduce((text, h) => text.replaceAll(`${h}(${name})`, ""), source.replace(/^[^]*?=>/, ""));
      // Handed on as a whole: spread, as an argument, or taken apart with a rest (`const { ofProfile: _p, ...args } = a`).
      const onward = Boolean(name) && new RegExp(`\\.\\.\\.${name}\\b|[(,]\\s*${name}\\s*[),]|=\\s*${name}\\s*;`).test(body);
      if ((whole || onward) && !BEHIND[tool.name] && !helpers.length) findings.push(`${tool.name}: passes its whole input on — bind what is read behind it in BEHIND`);
      if (BEHIND[tool.name]) {
        const behind = BEHIND[tool.name]().filter((f) => !MARKERS.has(f));
        assert.ok(behind.length, `anchor: nothing read behind ${tool.name}`);
        fields.push(...behind);
      }
      const known = new Set([...schemasOf(tool).flatMap((s) => declared(s)), ...Object.keys(tool.alsoReads || {})]);
      for (const f of new Set(fields)) { checked++; if (!known.has(f) && !MARKERS.has(f)) findings.push(`${tool.name}: reads ${f}, which no schema declares`); }
    }
    assert.ok(checked > 200, `anchor: only ${checked} reads were found`);
    assert.deepEqual(findings, []);
  } finally {
    globalThis.fetch = saved.fetch;
    if (saved.chat === undefined) delete process.env.CBASE_CHAT_ID; else process.env.CBASE_CHAT_ID = saved.chat;
  }
});
// ── (4) Every declared field passes ──────────────────────────────────────────

function sample(schema) {
  if (schema.anyOf) return sample(schema.anyOf[0]);
  if (schema.enum) return schema.enum[0];
  switch (schema.type) {
    case "string": return "x";
    case "integer": case "number": return 1;
    case "boolean": return true;
    case "array": return [sample(schema.items || { type: "string" })];
    case "object": return Object.fromEntries(Object.entries(schema.properties || {}).map(([k, v]) => [k, sample(v)]));
    default: return "x";
  }
}
test("(4) a call with every field of its schema passes unchanged, for every tool", () => {
  for (const tool of TOOLS) {
    for (const schema of schemasOf(tool)) {
      const input = sample({ type: "object", properties: { ...schema?.properties, ...tool.alsoReads } });
      assert.deepEqual(checkArguments(tool, schema, input), { args: input }, tool.name);
      const text = JSON.parse(JSON.stringify(input), (_k, v) => (typeof v === "number" || typeof v === "boolean" ? String(v) : v));
      assert.equal(checkArguments(tool, schema, text).error, undefined, `${tool.name} with numbers and switches as text`);
    }
  }
});

// ── (5) What the tools hand out goes back in ─────────────────────────────────
// Lists the server also reads as one text. Every other list field was compared with its reader: codePaths, links, `ids` of the agenda and
// the tags of the timeline are refused as text by the server itself; protocols, retrieve and kinds were dropped by their readers.
const AS_TEXT = {
  cbase_context_create: ["tags", "owners", "symbols"], cbase_context_update: ["tags", "owners", "symbols"], cbase_workspace_context_update: ["tags", "owners"],
  cbase_agent: ["tools", "skills"], cbase_ports_running: ["ports"],
};
test("(5) a list field the server also reads as text passes as text, as list and empty; a port range also as a list", () => {
  for (const [name, fields] of Object.entries(AS_TEXT)) {
    const tool = TOOLS.find((t) => t.name === name);
    const schema = schemasOf(tool)[0];
    const required = Object.fromEntries((schema.required || []).map((k) => [k, "1"]));
    const pass = (input) => { const r = checkArguments(tool, schema, { ...required, ...input }); assert.equal(r.error, undefined, name); return r.args; };
    for (const f of fields) for (const value of ["a, b", ["a", "b"], ""]) assert.deepEqual(pass({ [f]: value })[f], value, `${name}.${f}`);
  }
  const ports = TOOLS.find((t) => t.name === "cbase_ports_running");
  assert.deepEqual(checkArguments(ports, ports.inputSchema, { ports: [3000, 3001] }), { args: { ports: ["3000", "3001"] } });
});

test("(5) on the real server: an entry read with cbase_context_get goes back unchanged, and an empty text clears a field", async () => {
  await withServer(async ({ base, wsPath, projPath }) => {
    const ws = await makeWorkspace(base, "Shop", wsPath);
    const project = await makeProject(base, ws.id, projPath);
    const item = store.insertContext(ws.id, { category: "Rules", title: "Ports", body: "Use ports from 4000.", tags: ["net", "ports"], owners: ["ops"] });
    await withMcp({ CBASE_BASE_URL: base, CBASE_WORKSPACE_ID: ws.id, CBASE_PROJECT_ID: project.id }, async ({ call }) => {
      const good = async (name, args) => { const r = await call(name, args); assert.equal(r.isError, false, `${name}: ${r.text}`); return r.data; };
      const made = await good("cbase_context_create", { category: "setup", title: "Start with make", body: "Run make.", tags: "build, start", owners: ["ops"], symbols: "main, run" });
      const pick = ({ tags, owners, symbols }) => ({ tags, owners, symbols });
      const read = await good("cbase_context_get", { id: made.id });
      assert.deepEqual(pick(read), { tags: "build, start", owners: "ops", symbols: "main, run" });
      await good("cbase_context_update", { id: made.id, ...pick(read) });
      assert.deepEqual(pick(await good("cbase_context_get", { id: made.id })), pick(read), "the round trip changed the entry");
      await good("cbase_context_update", { id: made.id, tags: "", owners: "" });
      assert.deepEqual(pick(await good("cbase_context_get", { id: made.id })), { tags: "", owners: "", symbols: "main, run" });
      await good("cbase_workspace_context_update", { id: item.id, tags: "net, free ports", owners: "" });
      assert.deepEqual([store.getContextItem(ws.id, item.id).tags, store.getContextItem(ws.id, item.id).owners], ["net, free ports", ""]);
    });
  });
});

// ── (6) What a reader takes from the call as sent ────────────────────────────
// The history keeps the call as the model wrote it. Who reads a field THERE does not see what the check made of it.
const READERS = [
  ["cbase_task_list", "tasks", "../../web/src/lib/task-list.ts", "Array.isArray(bl.input?.tasks)"],
  ["cbase_task_list", "tasks", "../../mobile/CbaseMobile/Chat/ChatToolRows.swift", '$0.input?["tasks"]?.arrayValue'],
  ["cbase_task_list", "tasks", "electron/server/runs/compaction-attachments.js", "Array.isArray(b.input?.tasks)"],
  ["cbase_skill", "name", "electron/server/runs/compaction-attachments.js", 'typeof b.input?.name === "string"'],
];
test("(6) a field a reader takes from the call as sent is refused instead of converted", () => {
  const byName = Object.fromEntries(TOOLS.map((t) => [t.name, t]));
  for (const [tool, field, file, anchor] of READERS) {
    assert.ok(fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8").includes(anchor), `anchor: ${file} no longer reads ${tool}.${field} this way`);
    assert.ok(byName[tool].readAsSent?.includes(field), `${tool}: ${file} reads ${field} from the call as sent`);
  }
  const named = TOOLS.flatMap((t) => (t.readAsSent || []).map((f) => `${t.name}.${f}`));
  assert.deepEqual(named.filter((n) => !READERS.some(([t, f]) => n === `${t}.${f}`)), [], "without a reader");

  const list = byName.cbase_task_list;
  const run = (tasks) => checkArguments(list, list.inputSchema, { tasks });
  const good = [{ content: "Build", status: "in_progress", activeForm: "Building" }];
  assert.deepEqual(run(good), { args: { tasks: good } });
  assert.deepEqual(run([]), { args: { tasks: [] } }, "an empty list clears it");
  assert.match(run(JSON.stringify(good)).error, /- tasks must be a list, not the text /);
  assert.match(run([{ content: 5, status: "pending" }]).error, /- tasks\[0\]\.content must be a text, not the number 5/);
  assert.match(run([JSON.stringify(good[0])]).error, /- tasks\[0\] must be an object, not the text /);
  assert.match(run([{ ...good[0], activeForm: 5 }]).error, /- tasks\[0\]\.activeForm must be a text/);
  const skill = byName.cbase_skill;
  assert.match(checkArguments(skill, schemasOf(skill)[0], { name: 5 }).error, /- name must be a text, not the number 5/);
});
