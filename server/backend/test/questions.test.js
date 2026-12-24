// The code map's question threads (server/questions/, spec FK1–FK16): a chat of kind 'question' that runs read-only, stays out of
// the sidebar, stores its questions with their context chips, settles its answers and references, and owns the HTTP tool.
//
// The guards:
//   (1) visibility: the set "question" offers exactly its tools; cbase_instance_http is in NO other run (coding chat, explicit
//       list, subagent, workflow agent, outer loop); the MCP copy of the methods equals the contract's
//   (2) a thread through the real server and the fake CLI: kind 'question', default settings (claude / Haiku 5.5 / low), the run
//       is cut (--tools Read,Grep,Glob, toolset "question" in the MCP config, the role in the system prompt), the chips go in front
//       of the question as a fenced hint while the user row is the bare question, the turn is settled as "done" with the answer,
//       the thread is in no chat list, and its turn sends no push where a coding chat's does
//   (3) follow-up: 409 while running, the stop settles as "stopped"; prefs per user (GET default, PUT, 400, used by a new thread)
//   (4) patch and delete: title (titled), pin, archive; DELETE 409 unless archived, then 204 and the rows are gone
//   (5) references: chip functions are recorded with their digest; marks count them; `fn` filters; a change of the function's
//       lines makes the thread stale, a change elsewhere in the file does not; citations (`path:LINE`, backticked names)
//   (6) HTTP tool through the MCP server: only a running question thread, only a registered port, GET/HEAD/OPTIONS, the path stays
//       on the origin, redirects are not followed, the body is cut after 64 KB and says so
//
// Counter-tests (which sabotage turns which test red; each run once):
//   mcp/visibility.js lockedForToolset → always false                         => (1) red (the coding chat sees cbase_instance_http)
//   questions/run-kind.js builtinTools: null                                  => (2) red (no --tools)
//   questions/run-kind.js push: true                                          => (2) red (the question run pushes)
//   questions/threads.js startTurn: chips into the prompt instead of a hint   => (2) red (the user row carries the chips)
//   questions/references.js functionDigests: digest of the whole file text    => (5) red (a change elsewhere makes it stale)
//   questions/references.js functionDigests: without the comparison of the text's sha with the index's => (5) red (a lagging index makes it stale)
//   questions/http.js: port check removed                                     => (6) red (an unregistered port is answered)
//   questions/run-kind.js permissionMode always bypassPermissions              => (1) red (Codex leaves its read-only sandbox)
// No timers: every wait is for an event or a state (waitFor, waitForQuiet).

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { offeringNames, offeringOfTheEntry } from "../electron/mcp/offering.js";
import { ONLY_QUESTION } from "../electron/mcp/visibility.js";
import { TOOLSETS } from "../electron/mcp/toolsets.js";
import { CATALOG_NAMES } from "../electron/mcp/catalog.js";
import { questionTools } from "../electron/mcp/tools/questions.js";
import { HTTP_BODY_MAX, HTTP_METHODS, PREFS_DEFAULT, QUESTION_BUILTINS } from "../electron/server/questions/contract.js";
import { STOPPED_TURN } from "../electron/server/runs/hints.js";
import { cbasePorts } from "../electron/server/questions/http.js";
import { QUESTION_ROLE, questionRunKind } from "../electron/server/questions/run-kind.js";
import { builtinToolDefs } from "../electron/server/providers/tool-runtime.js";
import { citedFunctions, setReferenceSeams, staleOf } from "../electron/server/questions/references.js";
import { json, makeProject, makeWorkspace, ok, openStream, waitFor, withMcp, withServer } from "./server-harness.mjs";

const HTTP_TOOL = "cbase_instance_http";
const create = (base, pid, body) => json(`${base}/api/projects/${pid}/questions`, { method: "POST", body: JSON.stringify(body) });
const turnsOf = async (base, id) => (await ok(`${base}/api/questions/${id}/turns`)).turns;
const settled = (base, id) => waitFor(async () => { const t = await turnsOf(base, id); return t.length && t.every((x) => x.status !== "running") ? t : null; }, "turn settled");
const FN_CHIP = { kind: "function", id: "src/app.js#handle", label: "handle", file: "src/app.js", line: 3, detail: "handle(req)", callers: ["main"], callees: ["load"] };

test("(1) visibility: the set \"question\" offers exactly its tools; the HTTP tool is in no other run", () => {
  const set = offeringNames({ CBASE_TOOLSET: "question" });
  assert.deepEqual([...set].sort(), [...TOOLSETS.question].filter((n) => n !== "cbase_permission_prompt").sort(), "the set, without the approval plumbing (no marker)");
  assert.ok(set.includes(HTTP_TOOL));
  for (const n of ["cbase_lsp_edit", "cbase_service_start", "cbase_agent", "cbase_vars_list"]) assert.equal(set.includes(n), n === "cbase_vars_list", n);
  const all = JSON.stringify([...CATALOG_NAMES]);
  for (const [label, env] of Object.entries({
    coding: {}, "explicit list": { CBASE_TOOLS: all }, "subagent": { CBASE_AGENT_DEPTH: "1", CBASE_TOOLS: all },
    "workflow agent": { CBASE_WORKFLOW_AGENT: "wf", CBASE_TOOLS: all }, "outer loop": { CBASE_OUTER_LOOP: "a:b", CBASE_TOOLS: all },
    "another set name": { CBASE_TOOLSET: "nonsense" },
  })) assert.equal(offeringNames(env).includes(HTTP_TOOL), false, `${label} never sees ${HTTP_TOOL}`);
  assert.deepEqual([...ONLY_QUESTION], [HTTP_TOOL]);
  assert.deepEqual(questionTools[0].inputSchema.properties.method.enum, [...HTTP_METHODS], "the MCP copy of the methods");
  // The other sides of the read fence: the loop engine knows the three builtins by these names, and Codex (no switch for its shell)
  // runs in the read-only sandbox (permission mode "plan", connectors/codex.js pushCodexSandbox).
  const engine = builtinToolDefs().map((d) => d.name);
  for (const n of QUESTION_BUILTINS) assert.ok(engine.includes(n), `the engine knows ${n}`);
  assert.equal(questionRunKind({ id: "q", kind: "question", provider: "codex" }).permissionMode, "plan");
  assert.equal(questionRunKind({ id: "q", kind: "question", provider: "openrouter" }).permissionMode, "bypassPermissions");
});

test("(2) a thread: kind question, defaults, a cut run, chips as a hint, settled answer, out of the lists, no push", async () => {
  await withServer(async ({ base, wsPath, projPath, turns, waitForQuiet }) => {
    const ws = await makeWorkspace(base, "Q", wsPath);
    const proj = await makeProject(base, ws.id, projPath);
    store.setSetting("push.finished", "1"); // a coding chat's finished turn pushes — the question's must not
    const events = await openStream(`${base}/api/events`);
    try {
      const r = await create(base, proj.id, { text: "What does handle do?", context: [FN_CHIP], instance: null });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const t = r.body.thread;
      assert.deepEqual([t.provider, t.model, t.effort, t.instance, t.archived, t.pinned], [PREFS_DEFAULT.provider, PREFS_DEFAULT.model, PREFS_DEFAULT.effort, null, false, false]);
      assert.equal(t.preview, "What does handle do?");
      assert.equal(store.getChat(t.id).kind, "question");
      const [turn] = await settled(base, t.id);
      assert.deepEqual([turn.status, turn.answer, turn.question], ["done", "OK", "What does handle do?"]);
      assert.deepEqual(turn.context, [FN_CHIP], "the chips come back with the turn");
      const sent = (await turns()).find((x) => x.text.includes("What does handle do?"));
      assert.ok(sent, "the question reached the CLI");
      const tools = sent.argv[sent.argv.indexOf("--tools") + 1];
      assert.equal(tools, QUESTION_BUILTINS.join(","), "the builtins are cut to reading");
      assert.equal(sent.argv[sent.argv.indexOf("--permission-mode") + 1], "bypassPermissions");
      assert.ok(sent.argv[sent.argv.indexOf("--append-system-prompt") + 1].includes(QUESTION_ROLE.split("\n")[0]), "the role stands in the system prompt");
      const mcp = JSON.parse(fs.readFileSync(sent.argv[sent.argv.indexOf("--mcp-config") + 1], "utf8"));
      assert.deepEqual(Object.keys(mcp.mcpServers), ["cbase"], "only the cbase server");
      assert.equal(mcp.mcpServers.cbase.env.CBASE_TOOLSET, "question");
      // The project focus names what this set offers — neither project knowledge nor chat artifacts.
      const focus = sent.argv[sent.argv.indexOf("--append-system-prompt") + 1].split("# Project focus\n")[1].split("\n\n# ")[0];
      assert.ok(!offeringOfTheEntry(mcp.mcpServers.cbase).some((n) => /^cbase_(context|artifacts)_/.test(n)));
      assert.match(focus, /The project-related cbase_\* tools \(ports\) are already preconfigured/);
      assert.match(focus, /cbase_vars_list\/get return/);
      assert.doesNotMatch(focus, /context|artifact/i, focus);
      assert.match(sent.text, /<cbase-hint seq="1" source="code-map-context">[\s\S]*function handle \(id src\/app\.js#handle\) at src\/app\.js:3[\s\S]*called by: main/, "the chips as a fenced hint");
      const log = await ok(`${base}/api/chats/${t.id}/log`);
      assert.deepEqual(log.filter((z) => z.role === "user").map((z) => z.text), ["What does handle do?"], "the user row is the bare question");
      await waitForQuiet();
      const listed = await ok(`${base}/api/chats?workspaceId=${ws.id}`);
      assert.equal(listed.some((c) => c.id === t.id), false, "not in the sidebar's chat list");
      const done = events.events.filter((e) => e.type === "run" && e.chatId === t.id && e.running === false);
      assert.ok(done.length, "the run ended");
      assert.ok(done.every((e) => e.push === false), "no push for a question run");
      // The counter-check: a coding chat's finished turn in the same server pushes.
      const coding = await ok(`${base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id }) });
      await ok(`${base}/api/chats/${coding.id}/message`, { method: "POST", body: JSON.stringify({ text: "hello" }) });
      await events.waitFor((e) => e.type === "run" && e.chatId === coding.id && e.running === false && e.push === true, "coding push");
      const list = await ok(`${base}/api/projects/${proj.id}/questions`);
      assert.deepEqual(list.threads.map((x) => x.id), [t.id]);
      assert.equal((await ok(`${base}/api/projects/${proj.id}/questions?q=handle`)).threads.length, 1, "q finds the question text");
      assert.equal((await ok(`${base}/api/projects/${proj.id}/questions?q=nowhere-xyz`)).threads.length, 0);
    } finally { await events.close(); store.setSetting("push.finished", ""); }
  });
});

test("(3) follow-up 409 while running, stop settles as stopped; prefs per user", async () => {
  await withServer(async ({ base, wsPath, projPath }) => {
    const ws = await makeWorkspace(base, "Q", wsPath);
    const proj = await makeProject(base, ws.id, projPath);
    assert.deepEqual(await ok(`${base}/api/questions/prefs`), PREFS_DEFAULT);
    assert.equal((await json(`${base}/api/questions/prefs`, { method: "PUT", body: JSON.stringify({ provider: "claude", model: "m", effort: "loud" }) })).status, 400);
    assert.deepEqual(await ok(`${base}/api/questions/prefs`, { method: "PUT", body: JSON.stringify({ provider: "claude", model: "claude-sonnet-x", effort: "high" }) }),
      { provider: "claude", model: "claude-sonnet-x", effort: "high" });
    // "" is the picker's "provider's default": stored as that default, never refused, never empty.
    const byDefault = await ok(`${base}/api/questions/prefs`, { method: "PUT", body: JSON.stringify({ provider: "claude", model: "", effort: "low" }) });
    assert.ok(byDefault.model, "the provider's default instead of an empty model");
    assert.deepEqual(await ok(`${base}/api/questions/prefs`, { method: "PUT", body: JSON.stringify({ provider: "claude", model: "claude-sonnet-x", effort: "high" }) }),
      { provider: "claude", model: "claude-sonnet-x", effort: "high" });
    const r = await create(base, proj.id, { text: "long STAY-OPEN", context: [], instance: null });
    assert.equal(r.status, 201);
    const id = r.body.thread.id;
    assert.deepEqual([r.body.thread.model, r.body.thread.effort], ["claude-sonnet-x", "high"], "a new thread takes the stored settings");
    await waitFor(async () => (await turnsOf(base, id))[0]?.status === "running" && store.listMessages(id).some((m) => m.role === "user"), "running");
    const again = await json(`${base}/api/questions/${id}/ask`, { method: "POST", body: JSON.stringify({ text: "more", context: [] }) });
    assert.equal(again.status, 409);
    assert.equal((await ok(`${base}/api/questions/${id}/stop`, { method: "POST" })).ok, true);
    const [turn] = await settled(base, id);
    assert.equal(turn.status, "stopped");
    assert.deepEqual(store.openHints(id).map((h) => h.text), [STOPPED_TURN.human], "the next question carries that the human stopped the answer");
    assert.equal((await json(`${base}/api/questions/${id}/ask`, { method: "POST", body: JSON.stringify({ text: "", context: [] }) })).status, 400, "an empty question");
    assert.equal((await json(`${base}/api/questions/${id}/ask`, { method: "POST", body: JSON.stringify({ text: "next", context: [] }) })).status, 200);
    const both = await settled(base, id);
    assert.deepEqual(both.map((x) => x.status), ["stopped", "done"]);
    const fresh = await create(base, proj.id, { text: "two", context: [], instance: null, provider: "claude", model: "" });
    assert.ok(fresh.body.thread?.model, "a thread asked with the provider's default gets that model, not an empty one");
    await settled(base, fresh.body.thread.id);
    const warm = await ok(`${base}/api/projects/${proj.id}/questions/warm`, { method: "POST", body: JSON.stringify({ instance: null, provider: "claude", model: "m", effort: "low" }) });
    assert.deepEqual(warm, { ok: true, warmed: false });
  });
});

test("(4) patch and delete: title, pin, archive; delete only from the archive", async () => {
  await withServer(async ({ base, wsPath, projPath }) => {
    const ws = await makeWorkspace(base, "Q", wsPath);
    const proj = await makeProject(base, ws.id, projPath);
    const id = (await create(base, proj.id, { text: "one", context: [FN_CHIP], instance: null })).body.thread.id;
    await settled(base, id);
    const patched = (await ok(`${base}/api/questions/${id}`, { method: "PATCH", body: JSON.stringify({ title: "Renamed", pinned: true, effort: "medium" }) })).thread;
    assert.deepEqual([patched.title, patched.pinned, patched.effort], ["Renamed", true, "medium"]);
    const toDefault = (await ok(`${base}/api/questions/${id}`, { method: "PATCH", body: JSON.stringify({ model: "" }) })).thread;
    assert.ok(toDefault.model, "a thread set to the provider's default carries that model, not an empty one");
    assert.equal(store.getChat(id).titled, true, "a title by hand is never overwritten by the title model");
    assert.equal((await json(`${base}/api/questions/${id}`, { method: "DELETE" })).status, 409, "not archived");
    const archived = (await ok(`${base}/api/questions/${id}`, { method: "PATCH", body: JSON.stringify({ archived: true }) })).thread;
    assert.equal(archived.archived, true);
    assert.equal((await ok(`${base}/api/projects/${proj.id}/questions`)).threads.length, 0);
    assert.equal((await ok(`${base}/api/projects/${proj.id}/questions?archived=1`)).threads.length, 1);
    assert.equal((await json(`${base}/api/questions/${id}/ask`, { method: "POST", body: JSON.stringify({ text: "x" }) })).status, 409, "the archive takes no question");
    const del = await fetch(`${base}/api/questions/${id}`, { method: "DELETE" });
    assert.equal(del.status, 204);
    assert.equal(store.getChat(id), undefined);
    assert.deepEqual(store.listMessages(id), []);
    assert.equal((await json(`${base}/api/questions/${id}/turns`)).status, 404);
    // A coding chat is never a thread.
    const coding = await ok(`${base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id }) });
    assert.equal((await json(`${base}/api/questions/${coding.id}/turns`)).status, 404);
  });
});

test("(5) references: chip functions with their digest, marks, fn filter, stale only when the function's lines change; citations", async () => {
  const text = (body) => ["// head", "import x from 'y';", "export function handle(req) {", `  return ${body};`, "}", "function load() {}", ""].join("\n");
  const version = (t) => ({ sha: createHash("sha256").update(t).digest("hex"), text: t });
  let current = version(text("1"));
  let onDisk = null; // another text than the index saw
  const files = () => ({
    "src/app.js": {
      sha: current.sha, language: "javascript",
      functions: [
        { id: "src/app.js#handle", file: "src/app.js", name: "handle", start: { line: 2, character: 0 }, end: { line: 4, character: 1 } },
        { id: "src/app.js#load", file: "src/app.js", name: "load", start: { line: 5, character: 0 }, end: { line: 5, character: 18 } },
      ],
    },
  });
  setReferenceSeams({ files, read: async () => onDisk ?? current.text });
  try {
    await withServer(async ({ base, wsPath, projPath }) => {
      const ws = await makeWorkspace(base, "Q", wsPath);
      const proj = await makeProject(base, ws.id, projPath);
      const id = (await create(base, proj.id, { text: "why", context: [FN_CHIP], instance: null })).body.thread.id;
      await settled(base, id);
      const view = async () => (await ok(`${base}/api/projects/${proj.id}/questions`)).threads.find((x) => x.id === id);
      assert.deepEqual((await view()).fns, ["src/app.js#handle"]);
      assert.equal((await view()).stale, false);
      assert.deepEqual((await ok(`${base}/api/projects/${proj.id}/questions/marks`)).counts, { "src/app.js#handle": 1 });
      assert.equal((await ok(`${base}/api/projects/${proj.id}/questions?fn=${encodeURIComponent("src/app.js#handle")}`)).threads.length, 1);
      assert.equal((await ok(`${base}/api/projects/${proj.id}/questions?fn=${encodeURIComponent("src/app.js#load")}`)).threads.length, 0);
      current = version(text("1").replace("// head", "// another head"));
      assert.equal((await view()).stale, false, "a change outside the function is no change of the answer's basis");
      // The index lags behind (it pauses while an agent works): the ranges name other lines of the text on disk.
      onDisk = `// one more line\n${current.text}`;
      assert.equal((await view()).stale, false, "a line above the function, not indexed yet: not known is not changed");
      const late = (await create(base, proj.id, { text: "why again", context: [FN_CHIP], instance: null })).body.thread.id;
      await settled(base, late);
      const digest = () => store.questionRefs(late).map((r) => r.digest);
      assert.deepEqual(digest(), [null], "answered while the index lagged: recorded without a digest, not with one of other lines");
      onDisk = null;
      assert.equal((await view()).stale, false, "and nothing wrong was remembered for the indexed text");
      assert.deepEqual(digest(), store.questionRefs(id).map((r) => r.digest), "the digest follows once the index knows the text");
      current = version(text("2"));
      assert.equal((await view()).stale, true, "the function's lines changed");
      assert.equal((await ok(`${base}/api/projects/${proj.id}/questions`)).threads.find((x) => x.id === late).stale, true);
    });
  } finally { setReferenceSeams(null); }
  const fns = [
    { id: "a.js#run", file: "src/a.js", name: "run", start: { line: 0 }, end: { line: 20 } },
    { id: "a.js#Box.inner", file: "src/a.js", name: "inner", container: "Box", start: { line: 4 }, end: { line: 6 } },
    { id: "b.js#run", file: "src/b.js", name: "run", start: { line: 0 }, end: { line: 3 } },
    { id: "b.js#only", file: "src/b.js", name: "only", start: { line: 5 }, end: { line: 8 } },
  ];
  assert.deepEqual(citedFunctions("see src/a.js:6 and `only` and `run`", fns).sort(), ["a.js#Box.inner", "b.js#only"], "the innermost range; an ambiguous name names nothing");
  assert.deepEqual(citedFunctions("`Box.inner()` at a.js:1", fns).sort(), ["a.js#Box.inner", "a.js#run"], "Class.method, and a path tail");
  assert.equal(staleOf([{ fn: "x", digest: "d" }], new Map([["x", "d"]])), false);
  assert.equal(staleOf([{ fn: "x", digest: "d" }], new Map([["x", null]])), true, "gone is stale");
});

test("(6) the HTTP tool: only a running question thread, a registered port, reading methods, the origin, no redirects, 64 KB", async () => {
  const big = "x".repeat(HTTP_BODY_MAX + 500);
  const service = http.createServer((req, res) => {
    if (req.url === "/big") { res.writeHead(200, { "content-type": "text/plain" }); res.end(big); return; }
    if (req.url === "/move") { res.writeHead(302, { location: "http://example.com/" }); res.end(); return; }
    res.writeHead(200, { "content-type": "application/json", "x-seen-auth": String(req.headers.authorization || "") });
    res.end(JSON.stringify({ path: req.url, method: req.method }));
  });
  await new Promise((r) => service.listen(0, "127.0.0.1", r));
  const port = service.address().port;
  try {
    await withServer(async ({ base, wsPath, projPath }) => {
      const ws = await makeWorkspace(base, "Q", wsPath);
      const proj = await makeProject(base, ws.id, projPath);
      await ok(`${base}/api/project-services`, { method: "POST", body: JSON.stringify({ projectId: proj.id, name: "api", port }) });
      const coding = await ok(`${base}/api/chats`, { method: "POST", body: JSON.stringify({ workspaceId: ws.id, projectId: proj.id }) });
      const post = (chatId, body) => json(`${base}/api/questions/${chatId}/http`, { method: "POST", body: JSON.stringify(body) });
      assert.equal((await post(coding.id, { method: "GET", port, path: "/" })).status, 403, "a coding chat");
      const id = (await create(base, proj.id, { text: "check it STAY-OPEN", context: [], instance: null })).body.thread.id;
      await waitFor(async () => store.listMessages(id).some((m) => m.role === "user"), "turn started");
      await withMcp({ CBASE_BASE_URL: base, CBASE_CHAT_ID: id, CBASE_WORKSPACE_ID: ws.id, CBASE_TOOLSET: "question" }, async ({ listTools, call }) => {
        assert.ok((await listTools()).includes(HTTP_TOOL));
        const r = await call(HTTP_TOOL, { method: "GET", port, path: "/hello?x=1", headers: { authorization: "Bearer placeholder" } });
        assert.equal(r.isError, false, r.text);
        assert.equal(r.data.status, 200);
        assert.deepEqual(JSON.parse(r.data.body), { path: "/hello?x=1", method: "GET" });
        assert.equal(r.data.headers["x-seen-auth"], "Bearer placeholder", "headers are free");
        const cut = await call(HTTP_TOOL, { method: "GET", port, path: "/big" });
        assert.deepEqual([cut.data.truncated, cut.data.bytes, cut.data.body.length], [true, HTTP_BODY_MAX, HTTP_BODY_MAX]);
        assert.ok(cut.data.note, "the answer says it was cut");
        const moved = await call(HTTP_TOOL, { method: "GET", port, path: "/move" });
        assert.deepEqual([moved.data.status, moved.data.headers.location], [302, "http://example.com/"], "a redirect is reported, not followed");
      });
      assert.equal((await post(id, { method: "POST", port, path: "/" })).status, 400, "POST");
      assert.equal((await post(id, { method: "GET", port, path: "//example.com/" })).status, 400, "another host");
      assert.equal((await post(id, { method: "GET", port, path: "http://example.com/" })).status, 400, "an absolute URL");
      assert.equal((await post(id, { method: "GET", port: port === 65535 ? 65534 : port + 1, path: "/" })).status, 403, "an unregistered port");
      assert.equal((await post(id, { method: "HEAD", port, path: "/" })).status, 200);
      // cbase's own backend is never a project service, even when registered as one.
      const own = Number(new URL(base).port);
      await ok(`${base}/api/project-services`, { method: "POST", body: JSON.stringify({ projectId: proj.id, name: "backend", port: own }) });
      const toOwn = await post(id, { method: "GET", port: own, path: "/api/usage" });
      assert.deepEqual([toOwn.status, toOwn.body.code], [403, "PORT_CBASE"], "the backend's own port");
      assert.ok(cbasePorts("http://127.0.0.1:1234").has(7718), "and the port an instance redirects to the backend");
      await ok(`${base}/api/questions/${id}/stop`, { method: "POST" });
      await settled(base, id);
      assert.equal((await post(id, { method: "GET", port, path: "/" })).status, 403, "no running turn");
    });
  } finally { await new Promise((r) => service.close(r)); }
});
