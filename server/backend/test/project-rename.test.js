// Another name for a project (PATCH /api/projects/:id), on the real server over HTTP.
//   (1) the name is trimmed; an empty one (also one of blanks, direction marks and zero-width characters alone), one with a control character or one that is too long is refused by code and nothing changes: no name is cut in
//       silence. Two projects of a workspace may have one name, as at the creation
//   (2) every window hears it once, with the id; the same name again is no news
//   (3) only the name changes: the id and the folder stay, and what lists projects says the new name
// The pages that follow the event: web/test/project-rename.test.mjs; the iPhone: web/test/ios-workspace-gone.test.mjs (6).
// Counter-tests, each red: name.js SEEN as /\S/ ⇒ (1); the length cut with slice(0, 120) ⇒ (1); without the broadcast, or with one for the same name ⇒ (2).
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { json, makeProject, makeWorkspace, ok, openStream, waitFor, withServer } from "./server-harness.mjs";

test("a project gets another name, every window hears it, and its folder stays", () => withServer(async ({ base, wsPath, projPath }) => {
  const ws = await makeWorkspace(base, "Shop", wsPath), p = await makeProject(base, ws.id, projPath);
  const other = await makeProject(base, ws.id, path.join(path.dirname(projPath), "other"));
  const rename = (name, id = p.id) => json(`${base}/api/projects/${id}`, { method: "PATCH", body: JSON.stringify({ name }) });
  const stream = await openStream(`${base}/api/events`);
  try {
    // (1)
    for (const [name, code] of [["", "NAME_MISSING"], ["  \n ", "NAME_MISSING"], [undefined, "NAME_MISSING"], [7, "NAME_MISSING"], ["a\u0000b", "NAME_MISSING"], ["a\nb", "NAME_MISSING"], ["\u200b", "NAME_MISSING"], ["\u202e \u200f\u2060", "NAME_MISSING"], ["\u3164\u2800", "NAME_MISSING"], ["a\u2028b", "NAME_MISSING"], ["x".repeat(121), "NAME_LONG"]]) {
      const r = await rename(name);
      assert.deepEqual([r.status, r.body.code], [400, code], JSON.stringify(name));
      assert.ok(r.body.error);
    }
    assert.equal(store.getProject(p.id).name, p.name);
    const longest = "😀".repeat(120);
    assert.equal((await rename(longest)).body.name, longest, "120 characters, however many units each takes");
    for (const name of ["שלום", "👩‍👩‍👧", "…", "a\u200bb"]) assert.equal((await rename(name)).body.name, name, "there is something to see");
    assert.equal((await rename(`  ${other.name} `)).body.name, other.name, "a name that another project has");
    // (2) the workspace's own new name is the mark: whatever was said before it has come, so a missing event is a red line and no wait without an end.
    assert.equal((await rename(other.name)).status, 200);
    const after = (await rename("source code")).body;
    await ok(`${base}/api/workspaces/${ws.id}`, { method: "PATCH", body: JSON.stringify({ name: "Shop 2" }) });
    await waitFor(() => stream.events.find((e) => e.type === "workspace_renamed"), "the mark");
    assert.deepEqual(stream.events.filter((e) => e.type === "project_renamed"), [longest, "שלום", "👩‍👩‍👧", "…", "a\u200bb", other.name, "source code"].map((name) => ({ type: "project_renamed", workspaceId: ws.id, projectId: p.id, name })));
    // (3)
    assert.deepEqual([after.id, after.path, fs.existsSync(p.path)], [p.id, p.path, true]);
    const listed = (await ok(`${base}/api/workspaces`)).find((w) => w.id === ws.id).projects;
    assert.deepEqual(listed.map((x) => [x.id, x.name, x.path]), [[p.id, "source code", p.path], [other.id, other.name, other.path]]);
    assert.equal((await ok(`${base}/api/workspaces/${ws.id}/overview`)).projects.find((x) => x.id === p.id).name, "source code");
  } finally { stream.close(); }
}));
