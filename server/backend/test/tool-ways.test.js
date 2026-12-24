// Where a tool leads on. A refusal names the tool that helps, and an id a tool demands is to be had from the tool it points to.
//
//   (1) cbase_ports_list, named by every service tool as the source of the id, lists services WITHOUT a port too (port null), but none
//       of a foreign workspace.
//   (2) cbase_service_start says in English which tool resolves the refusal (running, port occupied, no start command); the same
//       route keeps its own sentence for the button of a human.
//   (3) cbase_context_update, _verify and _delete take a slug like cbase_context_get; an entry adopted from the workspace is refused with
//       the tool that changes it; an unknown category names cbase_context_categories.
//
// COUNTER-TESTS (each shown red, then restored): cbase_ports_list without `withoutPort` => (1); without its workspace filter => (1);
// one `code` of the start route gone => (2); refusalAs without the texts => (2); ownEntry with only pidFor and the raw id => (3);
// ownEntry without the check of the origin => (3).
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import fs from "node:fs";

import * as store from "../electron/server/store.js";
import { json, makeProject, makeWorkspace, ok, withMcp, withServer } from "./server-harness.mjs";

const post = (url, body, method = "POST") => ok(url, { method, body: JSON.stringify(body) });

test("(1) cbase_ports_list also lists the services without a port, and none of a foreign workspace", async () => {
  await withServer(async ({ base, root, wsPath, projPath }) => {
    const ws = await makeWorkspace(base, "Shop", wsPath);
    const project = await makeProject(base, ws.id, projPath);
    const elsewhere = path.join(root, "other", "till");
    fs.mkdirSync(elsewhere, { recursive: true });
    const other = await makeWorkspace(base, "Other", path.join(root, "other"));
    const foreign = await makeProject(base, other.id, elsewhere, "Foreign");
    const add = (projectId, name, port) => post(`${base}/api/project-services`, { projectId, name, port, startCommand: "node worker.js" });
    await add(project.id, "web", 3999);
    const worker = await add(project.id, "worker", null);
    await add(foreign.id, "secret-worker", null);
    await withMcp({ CBASE_BASE_URL: base, CBASE_WORKSPACE_ID: ws.id, CBASE_PROJECT_ID: project.id }, async ({ call }) => {
      const r = await call("cbase_ports_list");
      assert.equal(r.isError, false, r.text);
      assert.deepEqual(r.data.map((s) => [s.name, s.port]), [["web", 3999], ["worker", null]]);
      assert.equal(r.data[1].id, worker.id);
      assert.deepEqual(Object.keys(r.data[1]).sort(), Object.keys(r.data[0]).sort(), "both kinds of entries carry the same fields");
      assert.doesNotMatch(r.text, /secret-worker/);
      assert.equal((await call("cbase_service_delete", { id: r.data[1].id })).isError, false, "the id from the list works");
    });
  });
});

test("(2) a refused service start names the tool that helps, and the button keeps its own sentence", async () => {
  await withServer(async ({ base, wsPath, projPath }) => {
    const ws = await makeWorkspace(base, "Shop", wsPath);
    const project = await makeProject(base, ws.id, projPath);
    const occupied = http.createServer((_req, res) => res.end("x"));
    await new Promise((r) => occupied.listen(0, "127.0.0.1", r));
    const add = (name, startCommand, port = null) => post(`${base}/api/project-services`, { projectId: project.id, name, port, startCommand });
    const without = await add("bare", "");
    const busy = await add("busy", "node server.js", occupied.address().port);
    const living = await add("living", "exec tail -f /dev/null");
    const url = (s, what) => `${base}/api/projects/${project.id}/services/${s.id}/${what}`;
    try {
      await withMcp({ CBASE_BASE_URL: base, CBASE_WORKSPACE_ID: ws.id, CBASE_PROJECT_ID: project.id }, async ({ call }) => {
        const start = async (s, pattern) => {
          const r = await call("cbase_service_start", { id: s.id });
          assert.equal(r.isError, true, r.text);
          assert.match(r.text, pattern);
        };
        await start(without, /^Error: "bare" has no start command stored — store it with cbase_service_update \(id \d+, startCommand\)/);
        // A port something else listens on may read as "running" (it is the port of the service) — both sentences name a way.
        await start(busy, /cbase_service_stop|cbase_ports_running/);
        assert.equal((await call("cbase_service_start", { id: living.id })).isError, false);
        await start(living, /"living" is already running — read its output with cbase_service_log \(id \d+\); .* cbase_service_stop/);
      });
      const human = await json(url(without, "start"), { method: "POST", body: JSON.stringify({ mode: "simple" }) });
      assert.deepEqual([human.status, human.body.code, human.body.error], [400, "NO_START_COMMAND", "Kein Startbefehl hinterlegt — nutze den Agent-Start."]);
    } finally {
      await json(url(living, "stop"), { method: "POST" });
      occupied.closeAllConnections?.();
      await new Promise((r) => occupied.close(r));
    }
  });
});

test("(3) a context entry is changed by its slug too; an adopted one names the tool that changes it", async () => {
  await withServer(async ({ base, wsPath, projPath }) => {
    const ws = await makeWorkspace(base, "Shop", wsPath);
    const project = await makeProject(base, ws.id, projPath);
    const adopted = store.insertContext(ws.id, { category: "Rules", title: "Ports", body: "Use ports from 4000.", slug: "ports" });
    await post(`${base}/api/projects/${project.id}/context/adopt`, { category: "Rules", enabled: true });
    const own = store.createProjectContext(project.id, { category: "setup", title: "Start", body: "npm start", slug: "start" });
    await withMcp({ CBASE_BASE_URL: base, CBASE_WORKSPACE_ID: ws.id, CBASE_PROJECT_ID: project.id }, async ({ call }) => {
      const changed = await call("cbase_context_update", { id: "start", summary: "How it starts." });
      assert.deepEqual([changed.isError, changed.data.id, changed.data.summary], [false, own.id, "How it starts."], changed.text);
      assert.match((await call("cbase_context_verify", { id: "start" })).text, /code_paths/, "the entry was found; without paths there is nothing to verify");
      for (const name of ["cbase_context_update", "cbase_context_verify", "cbase_context_delete"]) {
        for (const id of ["ports", String(-adopted.id)]) {
          const r = await call(name, { id, ...(name === "cbase_context_update" ? { title: "X" } : {}) });
          assert.equal(r.isError, true, `${name} ${id}: ${r.text}`);
          assert.match(r.text, new RegExp(`cbase_workspace_context_update \\(id ${adopted.id}\\)`));
        }
      }
      const category = await call("cbase_context_create", { category: "misc", title: "X", body: "Y" });
      assert.match(category.text, /cbase_context_categories/);
      assert.match((await call("cbase_context_update", { id: own.id, category: "misc" })).text, /cbase_context_categories/);
      assert.equal((await call("cbase_context_delete", { id: "start" })).isError, false);
      assert.equal(store.getProjectContext(project.id, "start") ?? null, null);
    });
  });
});
