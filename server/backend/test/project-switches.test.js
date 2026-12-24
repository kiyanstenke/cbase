// The switch routes of a project: `enabled` is required and a boolean. A body without the field (or with "true" as text) is no
// statement — read as `!!b.enabled` it hid a workspace credential or dropped an adoption without anyone having said so.
//
// Every route of projects/routes.js that switches something for a project is walked: the list below is held against the source, so a
// new one cannot be missing here. Each: {} and "true" => 400 and nothing changes; a boolean => it changes.
//
// COUNTER-TESTS (each shown red, then restored): `!!b.enabled` without withoutSwitch back at the credentials, the workflows or the
// adopted knowledge => red; a new `…/enabled` route without a row in ROUTES => red.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { json, makeProject, makeWorkspace, ok, withServer } from "./server-harness.mjs";

const SOURCE = fs.readFileSync(new URL("../electron/server/projects/routes.js", import.meta.url), "utf8");
const post = (url, body, method = "POST") => ok(url, { method, body: JSON.stringify(body) });

// Per route: create the thing in the workspace, name its switch, read its state in the project.
const ROUTES = {
  agents: async ({ base, ws, project }) => {
    const a = await post(`${base}/api/workspaces/${ws.id}/agents`, { name: "checker", description: "d", body: "b" });
    return { path: `agents/${a.id}/enabled`, state: () => [...store.listEnabledAgentIds(project.id)] };
  },
  "mcp-servers": async ({ base, ws, project }) => {
    const s = await post(`${base}/api/workspaces/${ws.id}/mcp-servers`, { name: "net", transport: "http", url: "http://127.0.0.1:9/mcp" });
    return { path: `mcp-servers/${s.id}/enabled`, state: () => store.effectiveMcpServers(ws.id, project.id).map((x) => x.id) };
  },
  "workspace-vars": async ({ base, ws, project }) => {
    const v = await post(`${base}/api/workspaces/${ws.id}/vars`, { key: "TOKEN_PLACEHOLDER", value: "placeholder" });
    return { path: `workspace-vars/${v.id}/enabled`, state: () => [...store.listExcludedWorkspaceVarIds(project.id)] };
  },
  "workspace-skills": async ({ base, ws, project }) => {
    const s = await post(`${base}/api/workspaces/${ws.id}/skills`, { name: "plan", description: "d", body: "b" });
    return { path: `workspace-skills/${s.id}/enabled`, state: () => store.wsSkillsInProject(project.id, ws.id).map((x) => [x.id, x.enabled]) };
  },
  "workspace-workflows": async ({ base, ws, project }) => {
    const w = await post(`${base}/api/workspaces/${ws.id}/workflows`, { name: "flow", graph: { nodes: [], edges: [] } });
    return { path: `workspace-workflows/${encodeURIComponent(w.name)}/enabled`, state: () => [...store.listEnabledWorkflowNames(project.id)] };
  },
  "context/adopt": async ({ ws, project }) => {
    store.insertContext(ws.id, { category: "Rules", title: "Ports", body: "From 4000." });
    return { path: "context/adopt", method: "POST", extra: { category: "Rules" }, state: () => [...store.listAdoptedContextCategories(project.id)] };
  },
};

test("every switch route of a project requires `enabled` as a boolean, and nothing changes without it", async () => {
  const found = [...SOURCE.matchAll(/sub\.match\(\/\^\\\/([a-z-]+)\\\/[^\n]*\\\/enabled\$\/\)/g)].map((m) => m[1]);
  assert.ok(found.length >= 5, `anchor: the …/enabled routes were not found in projects/routes.js (${found.join(", ")})`);
  assert.deepEqual([...found, "context/adopt"].sort(), Object.keys(ROUTES).sort(), "a switch route without a row here (or the other way round)");
  assert.doesNotMatch(SOURCE, /!!b\??\.enabled/, "a missing field read as \"off\"");
  await withServer(async ({ base, wsPath, projPath }) => {
    const ws = await makeWorkspace(base, "Shop", wsPath);
    const project = await makeProject(base, ws.id, projPath);
    for (const [name, create] of Object.entries(ROUTES)) {
      const { path, method = "PATCH", extra = {}, state } = await create({ base, ws, project });
      const url = `${base}/api/projects/${project.id}/${path}`;
      const send = (body) => json(url, { method, body: JSON.stringify({ ...extra, ...body }) });
      // From both sides: with the thing switched on, a body without a statement must not switch it off — and the other way round.
      for (const on of [true, false]) {
        assert.equal((await send({ enabled: on })).status, 200, `${name}: ${on}`);
        const before = JSON.stringify(state());
        for (const body of [{}, { enabled: "true" }, { enabled: null }, { enabled: 1 }]) {
          const r = await send(body);
          assert.equal(r.status, 400, `${name}: ${JSON.stringify(body)} → ${r.status}`);
          assert.match(r.body.error, /enabled \(true \| false\)/);
        }
        assert.equal(JSON.stringify(state()), before, `${name}: a refused body changed the state`);
      }
    }
  });
});
