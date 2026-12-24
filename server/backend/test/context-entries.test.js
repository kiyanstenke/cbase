// What the knowledge routes and tools hand out about ONE entry.
//
//   (1) Workspace knowledge never carries its search vector — neither list, meaning search, single entry, create nor change, nor the
//       tools over them. A stored vector made up nine tenths of an answer; the CLI then put the answer into a file instead of the
//       conversation. The row otherwise keeps every column (a new one cannot vanish silently).
//   (2) An entry adopted from the workspace (negative id in the project's list) is readable by that id and by its slug, with
//       origin "workspace"; an entry of a category that is not adopted is not, and an own entry of the same slug wins.
//
// COUNTER-TESTS (each shown red, then restored): `SELECT *` back in listContext or getContextItem => (1) red; the MCP tool testing
// /^\d+$/ => (2) red; the route without adoptedContextEntry (id or slug) => (2) red; adoptedContextEntry over listContext of the
// whole workspace => (2) red.
import assert from "node:assert/strict";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { db } from "../electron/server/store/db.js";
import { makeProject, makeWorkspace, ok, withMcp, withServer } from "./server-harness.mjs";

const VECTOR = /embedding/;

test("(1) workspace knowledge comes without its search vector, on every way out", async () => {
  await withServer(async ({ base, wsPath }) => {
    const ws = await makeWorkspace(base, "Shop", wsPath);
    const item = store.insertContext(ws.id, { category: "Rules", title: "Ports from 4000", summary: "Free ports", body: "Use ports from 4000." });
    db.prepare("UPDATE context_items SET embedding = ?, embedding_at = 9999999999999, embedding_model = 'm' WHERE id = ?").run(new Uint8Array(1536), item.id);
    const target = `${base}/api/workspaces/${ws.id}/context`;
    const ways = {
      list: await ok(target),
      search: await ok(`${target}?search=ports`),
      entry: await ok(`${target}/${item.id}`),
      change: await ok(`${target}/${item.id}`, { method: "PUT", body: JSON.stringify({ summary: "Free ports of the shop" }) }),
      create: store.insertContext(ws.id, { category: "Rules", title: "Second", body: "Text." }),
    };
    for (const [way, r] of Object.entries(ways)) {
      const row = Array.isArray(r) ? r[0] : r;
      assert.ok(row?.id, `${way}: an entry came back`);
      assert.doesNotMatch(Object.keys(row).join(), VECTOR, `${way} carries the vector`);
    }
    const columns = db.prepare("PRAGMA table_info(context_items)").all().map((c) => c.name).filter((c) => !VECTOR.test(c));
    assert.deepEqual(Object.keys(ways.entry).filter((k) => columns.includes(k)).sort(), columns.sort(), "every other column is still there");
    await withMcp({ CBASE_BASE_URL: base, CBASE_WORKSPACE_ID: ws.id }, async ({ call }) => {
      const found = await call("cbase_workspace_context_search", { search: "ports" });
      assert.equal(found.isError, false, found.text);
      assert.match(found.text, /Ports from 4000/);
      assert.doesNotMatch(found.text, VECTOR);
      const changed = await call("cbase_workspace_context_update", { id: item.id, summary: "Ports" });
      assert.equal(changed.isError, false, changed.text);
      assert.doesNotMatch(changed.text, VECTOR);
    });
  });
});

test("(2) an adopted workspace entry is readable by its negative id and its slug — only an adopted one, and never before an own one", async () => {
  await withServer(async ({ base, wsPath, projPath }) => {
    const ws = await makeWorkspace(base, "Shop", wsPath);
    const project = await makeProject(base, ws.id, projPath);
    const ports = store.insertContext(ws.id, { category: "Rules", title: "Ports", body: "Use ports from 4000.", slug: "ports", links: { related: ["names", "closed"] } });
    store.insertContext(ws.id, { category: "Rules", title: "Names", body: "Kebab case.", slug: "names" });
    const closed = store.insertContext(ws.id, { category: "Private", title: "Closed", body: "Not adopted.", slug: "closed" });
    await ok(`${base}/api/projects/${project.id}/context/adopt`, { method: "POST", body: JSON.stringify({ category: "Rules", enabled: true }) });
    await withMcp({ CBASE_BASE_URL: base, CBASE_WORKSPACE_ID: ws.id, CBASE_PROJECT_ID: project.id }, async ({ call }) => {
      const listed = (await call("cbase_context_list")).data.find((e) => e.slug === "ports");
      assert.equal(listed.id, -ports.id, "counter-test: the list shows it with its negative id");
      for (const id of [String(listed.id), listed.id, "ports"]) {
        const r = await call("cbase_context_get", { id });
        assert.equal(r.isError, false, `${id}: ${r.text}`);
        assert.deepEqual([r.data.id, r.data.origin, r.data.body], [-ports.id, "workspace", "Use ports from 4000."]);
        assert.deepEqual(r.data.linksResolved.related.map((l) => [l.slug, l.title ?? null]), [["names", "Names"], ["closed", null]], "links resolve among the adopted entries");
      }
      for (const id of [String(-closed.id), "closed"]) {
        const r = await call("cbase_context_get", { id });
        assert.equal(r.isError, true, `${id}: an entry of a category that is not adopted came back`);
      }
      store.createProjectContext(project.id, { category: "setup", title: "Own", body: "The project's own.", slug: "ports" });
      assert.equal((await call("cbase_context_get", { id: "ports" })).data.origin, "project");
    });
  });
});
