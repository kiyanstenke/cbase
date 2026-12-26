// Deleting a workspace with its files (workspaces/erase.js) that has a project container, with the fake docker.
//   (1) files that changed since somebody looked refuse the deletion BEFORE a container, its volume (the databases), a CLI session or an output is gone
//       — also what a monitor writes on being ended
//   (2) what changes while the containers are being removed refuses it too, and the sentence says what is already deleted; work that began
//       meanwhile likewise. The next attempt goes on from there
//   (3) something that holds a project up refuses it before anything of the workspace is ended
// Counter-tests, each seen red: the comparison after deleteProjectbox instead of in `before`, `before` not asked ⇒ (1); the comparison after the
// containers taken out, goneSaid empty ⇒ (2); endWhatRuns before deleteProjectbox ⇒ (3).
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { withAgentsServer } from "./agent-harness.mjs";
import { json, makeChat, ok } from "./server-harness.mjs";
import { fakeDocker } from "./fake-docker.mjs";
import { ID, scenario, withOps } from "./projectbox-scenario.mjs";
import * as store from "../electron/server/store.js";
import { createInstance } from "../electron/server/projectbox/instance.js";
import { backgroundWork } from "../electron/server/runs/background.js";
import { startMonitor } from "../electron/server/runs/monitors.js";
import { projectClaudeDir } from "../electron/server/runs/session-location.js";
import { compacting } from "../electron/server/runs/state.js";

const write = (p, text = "x") => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };

/** A workspace cbase created itself: a converted project with a chat, its session and an output, and a chat of the workspace. */
const inShop = (opts, run) => withAgentsServer(async (ctx) => {
  const { base, root, waitForTruthy } = ctx;
  const prev = { CBASE_MANAGED_PATHS: process.env.CBASE_MANAGED_PATHS, CBASE_WORKSPACES_DIR: process.env.CBASE_WORKSPACES_DIR };
  Object.assign(process.env, { CBASE_MANAGED_PATHS: "1", CBASE_WORKSPACES_DIR: path.join(root, "workspaces") });
  let fd = null;
  try {
    const ws = await ok(`${base}/api/workspaces`, { method: "POST", body: JSON.stringify({ name: "Shop" }) });
    const s = scenario(ctx, { projectId: crypto.randomUUID(), workspace: ws, name: "Till" });
    fd = await fakeDocker({ images: { "cbase-projectbox:latest": ID }, programs: s.programs, ...opts });
    await withOps(fd, async () => {
      await createInstance(s.projectId, s.opts);
      store.changeProjectInstance(s.projectId, "main", { convertedAt: Date.now() });
      write(path.join(s.path, "plan.md"));
      const [ofProject, chat] = [await makeChat(base, ws.id), await makeChat(base, ws.id)];
      store.updateChat(ofProject.id, { projectId: s.projectId });
      for (const c of [ofProject, chat]) store.addMessage(c.id, "user", "hello");
      const kept = [
        write(path.join(s.location.outputs, ofProject.id, "report.pdf")),
        write(path.join(projectClaudeDir(s.projectId), "projects", "x", "11111111-1111-4111-8111-111111111111.jsonl"), "{}\n"),
      ];
      const url = `${base}/api/workspaces/${ws.id}`;
      const stands = path.join(root, "stands");
      await run({
        fd, ws, chat, ofProject, projectId: s.projectId, waitForTruthy,
        files: () => ok(`${url}/deletion/files`),
        erase: (seen) => json(url, { method: "DELETE", body: JSON.stringify({ name: "Shop", files: true, seen }) }),
        left: () => [Object.keys(fd.state().container).length, Object.keys(fd.state().volumes).length, ...kept.map((f) => fs.existsSync(f)), Boolean(store.getWorkspace(ws.id))],
        monitor: async (last) => {
          startMonitor(chat.id, { command: `trap "${last}; exit 0" TERM; : > '${stands}'; while :; do sleep 0.05; done`, description: "Watch", report: "end" }, { cwd: root, outputLocation: path.join(root, "outputs"), deliver: () => {} });
          await waitForTruthy(() => fs.existsSync(stands), "the monitor");
        },
      });
    });
  } finally {
    fd?.cleanUp();
    for (const [k, v] of Object.entries(prev)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
const WHOLE = [1, 1, true, true, true], NOTHING = { containers: [], files: false };

test("(1) refused because of the files is before anything of the containers is gone", () => inShop({}, async ({ ws, files, erase, left, monitor, fd }) => {
  const { seen } = await files();
  write(path.join(ws.path, "notes.md"));
  const first = await erase(seen);
  assert.deepEqual([first.status, first.body.code, first.body.gone, left()], [409, "FILES_CHANGED", NOTHING, WHOLE]);
  assert.match(first.body.error, /Es wurde nichts gelöscht\. /);
  await monitor(`echo bye > '${ws.path}/summary.md'`);
  const second = await erase(first.body.unsaved.seen);
  assert.deepEqual([second.status, second.body.code, second.body.gone, left()], [409, "FILES_CHANGED", NOTHING, WHOLE]);
  assert.deepEqual(second.body.unsaved.beside.loose, ["notes.md", "summary.md"]);
  assert.match(second.body.error, /Es wurde nichts gelöscht, aber was für den Workspace noch lief, ist beendet/);
  assert.equal(fd.calls().some((c) => ["stop", "rm"].includes(c.args[0])), false, "a container was touched");
  assert.equal((await erase(second.body.unsaved.seen)).status, 200);
  assert.deepEqual([left(), fs.existsSync(ws.path)], [[0, 0, false, false, false], false]);
}));

for (const [what, begin, code] of [
  ["a file", ({ ws }) => { write(path.join(ws.path, "late.md")); }, "FILES_CHANGED"],
  ["work", ({ chat }) => { compacting.add(chat.id); }, undefined],
]) {
  test(`(2) what comes while the containers go refuses it and says what is gone: ${what}`, () => inShop({ stopGate: "stop" }, async (w) => {
    const { fd, ws, chat, projectId, files, erase, left } = w;
    const going = erase((await files()).seen);
    try {
      await fd.gateReached("stop");
      begin(w);
      fd.openGate("stop");
      const r = await going;
      assert.deepEqual([r.status, r.body.code, r.body.gone], [409, code, { containers: [projectId], files: false }]);
      assert.match(r.body.error, /Die Projekt-Container mit ihren Datenbanken und die Sitzungen und Outputs ihrer Chats sind schon gelöscht/);
      assert.deepEqual([left(), fs.existsSync(ws.path)], [[0, 0, false, false, true], true]);
    } finally { fd.openGate("stop"); compacting.delete(chat.id); await going; }
    assert.equal((await erase((await files()).seen)).status, 200);
    assert.equal(fs.existsSync(ws.path), false);
  }));
}

test("(3) a project that is not idle refuses it before anything is ended", () => inShop({}, async ({ chat, ofProject, files, erase, left, monitor }) => {
  await monitor("true");
  const { seen } = await files();
  compacting.add(ofProject.id);
  try {
    assert.equal((await erase(seen)).status, 409);
    assert.deepEqual([backgroundWork(chat.id).map((x) => x.kind), left()], [["monitor"], WHOLE]);
  } finally { compacting.delete(ofProject.id); }
  assert.equal((await erase(seen)).status, 200);
}));
