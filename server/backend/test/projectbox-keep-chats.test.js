// Deleting a project keeps its chats — and with purge=1 everything they left in the runtime folder (runs/keep-chat-files.js,
// projectbox/erase.js phase 1). The runtime folder, the volume and the rows go only after that is complete.
//
//   (1) purge=1: attachments, outputs (with the script of a dynamic workflow), scratch and the browser profile of every chat with a row lie
//       at the flat place afterwards, also those of a chat that left the project; the attachment answers, a stored path into the deleted
//       folder leads to the new place, the next turn reads a hint. A link is named and not followed, the caches of a profile and the
//       files of a chat without a row go. A younger file at the flat place stays.
//   (2) `docker stop` fails: 500, every file and session stands where it stood, nothing was copied.
//   (3) One file or folder cannot be read (attachment, folder below outputs, session): 500 with its path, nothing removed, nothing left
//       behind at the flat place, the container runs again, the project stays.
//   (4) Without purge the runtime folder stays as it is, and the files are still found there.
//
// COUNTER-TESTS (each red, taken back): keepForTheChats without keepChatFiles ⇒ (1)(3); the runtime folder emptied before the stop ⇒ (2);
// the error of keepForTheChats swallowed ⇒ (3); undo without effect ⇒ (3); afterRelocation without the former location ⇒ (1);
// session-transfer.js or runtime-write.js silent about a folder that cannot be read ⇒ (3).
//
// Run:  CBASE_EMBED_OFFLINE=1 node --test --test-reporter=tap server/backend/test/projectbox-keep-chats.test.js
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { createInstance } from "../electron/server/projectbox/instance.js";
import { afterRelocation, locationFor } from "../electron/server/runs/runtime-location.js";
import { projectClaudeDir } from "../electron/server/runs/session-location.js";
import { claudeCopies } from "../electron/server/runs/session-transfer.js";
import { json, withAgentsServer } from "./agent-harness.mjs";
import { fakeDocker } from "./fake-docker.mjs";
import { ID, withOps, scenario } from "./projectbox-scenario.mjs";

process.env.TMPDIR = fs.realpathSync(os.tmpdir());

const post = (u, b) => json(u, { method: "POST", body: JSON.stringify(b) });
const write = (f, text) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); return f; };
const read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch (e) { return e.code; } };

// A converted project with a running container, a chat in it, one that left it, and what both left in the runtime folder.
async function withProject(fn) {
  await withAgentsServer(async (ctx) => {
    const prior = process.env.CLAUDE_CONFIG_DIR;
    process.env.CLAUDE_CONFIG_DIR = path.join(ctx.root, "b", ".claude");
    const s = scenario(ctx, { projectId: crypto.randomUUID() });
    const fd = await fakeDocker({ images: { "cbase-projectbox:latest": ID }, programs: s.programs });
    try {
      const row = await withOps(fd, () => createInstance(s.projectId, s.opts));
      store.changeProjectInstance(s.projectId, "main", { convertedAt: Date.now() });
      const chat = await post(`${ctx.base}/api/chats`, { workspaceId: ctx.ws.id, projectId: s.projectId, title: "in the project", provider: "claude" });
      const left = await post(`${ctx.base}/api/chats`, { workspaceId: ctx.ws.id, title: "left the project", provider: "claude" });
      const at = s.location;
      const sid = crypto.randomUUID();
      const files = {
        attachment: write(path.join(at.attachments, chat.id, "picture.png"), "picture"),
        script: write(path.join(at.outputs, chat.id, "workflows", "w1", "script.js"), "script"),
        scratch: write(path.join(at.scratch, chat.id, "note.txt"), "note"),
        login: write(path.join(at.browserProfiles, `chat-${chat.id}`, "Default", "Login Data"), "login"),
        output: write(path.join(at.outputs, left.id, "report.pptx"), "report"),
        session: write(path.join(projectClaudeDir(s.projectId), "projects", "-p", `${sid}.jsonl`), "{}\n"),
        toolResult: write(path.join(projectClaudeDir(s.projectId), "projects", "-p", sid, "tool-results", "large.txt"), "large"),
      };
      const inventory = () => Object.fromEntries(Object.entries(files).map(([k, f]) => [k, read(f)]));
      await fn({
        ctx, s, fd, row, chat, left, sid, files, inventory, at, flat: locationFor({}),
        erase: (purge) => withOps(fd, async () => {
          const r = await fetch(`${ctx.base}/api/workspaces/${ctx.ws.id}/projects/${s.projectId}${purge ? "?purge=1" : ""}`, { method: "DELETE" });
          return { status: r.status, body: await r.json() };
        }),
        attachment: async () => { const r = await fetch(`${ctx.base}/api/chats/${chat.id}/attachments/picture.png`); return r.ok ? r.text() : r.status; },
        running: () => Object.values(fd.state().container).map((c) => c.status),
        project: () => Boolean(store.getProject(s.projectId)),
      });
    } finally {
      if (prior === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = prior;
      fd.cleanUp();
    }
  });
}

test("(1) purge=1: what the surviving chats left in the runtime folder lies at the flat place and is found there", async () => {
  await withProject(async ({ ctx, at, flat, chat, left, files, erase, attachment, sid }) => {
    const outside = write(path.join(ctx.root, "outside.txt"), "outside");
    fs.symlinkSync(outside, path.join(at.outputs, chat.id, "link.txt"));
    write(path.join(at.browserProfiles, `chat-${chat.id}`, "Default", "Cache", "blob"), "x");
    write(path.join(at.outputs, crypto.randomUUID(), "of-nobody.txt"), "x");
    const younger = write(path.join(flat.outputs, left.id, "kept.txt"), "younger");
    fs.utimesSync(write(path.join(at.outputs, left.id, "kept.txt"), "older"), 1000, 1000);

    const r = await erase(true);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const [b] = r.body.projectContainer;
    assert.deepEqual({ runtime: b.runtime, chats: b.chatsKept, sessions: b.sessionsToB }, { runtime: "removed", chats: 2, sessions: 1 }, JSON.stringify(b));
    assert.equal(fs.existsSync(at.root), false);

    assert.equal(await attachment(), "picture");
    assert.equal(read(path.join(flat.scratch, chat.id, "note.txt")), "note");
    assert.equal(read(path.join(flat.outputs, left.id, "report.pptx")), "report");
    assert.equal(read(path.join(flat.browserProfiles, `chat-${chat.id}`, "Default", "Login Data")), "login");
    assert.equal(claudeCopies(sid, [process.env.CLAUDE_CONFIG_DIR]).length, 1);
    const now = afterRelocation(store.getChat(chat.id), files.script);
    assert.equal(now, path.join(flat.outputs, chat.id, "workflows", "w1", "script.js"), "a stored path into the deleted folder leads nowhere");
    assert.equal(read(now), "script");
    const hint = store.openHints(chat.id).find((h) => h.source === "project_deleted");
    assert.ok(hint?.text.includes(path.join(flat.outputs, chat.id)), JSON.stringify(hint));

    assert.equal(read(younger), "younger");
    assert.equal(read(path.join(flat.outputs, chat.id, "link.txt")), "ENOENT");
    assert.ok(b.notices.some((n) => n.includes("link.txt")), JSON.stringify(b.notices));
    assert.equal(fs.existsSync(path.join(flat.browserProfiles, `chat-${chat.id}`, "Default", "Cache")), false);
    assert.equal(fs.readdirSync(flat.outputs).length, 2, "files of a chat without a row were kept");
  });
});

test("(2) purge=1 and a stop that fails: 500, every file and session stands where it stood", async () => {
  await withProject(async ({ fd, flat, chat, erase, inventory, attachment, project, sid }) => {
    const before = inventory();
    fd.errorAt([{ pattern: "^stop " }]);
    const r = await erase(true);
    assert.equal(r.status, 500, JSON.stringify(r.body));
    assert.deepEqual(inventory(), before);
    assert.equal(project(), true);
    assert.equal(await attachment(), "picture");
    assert.equal(fs.existsSync(path.join(flat.attachments, chat.id)), false);
    assert.equal(claudeCopies(sid, [process.env.CLAUDE_CONFIG_DIR]).length, 0);
  });
});

test("(3) purge=1 and something that cannot be read: 500 with its path, nothing removed and nothing left behind, the container runs again", async () => {
  const cases = {
    attachment: ({ files }) => files.attachment,
    "folder below the outputs": ({ files }) => path.dirname(files.script),
    session: ({ files }) => files.session,
    "folder inside a session": ({ files }) => path.dirname(files.toolResult),
    "folder of the sessions": ({ files }) => path.dirname(files.session),
  };
  for (const [name, which] of Object.entries(cases)) {
    await withProject(async (x) => {
      const before = x.inventory();
      const running = x.running();
      const locked = which(x);
      fs.chmodSync(locked, 0o000);
      let r;
      try { r = await x.erase(true); } finally { fs.chmodSync(locked, 0o700); }
      assert.equal(r.status, 500, `${name}: ${JSON.stringify(r.body)}`);
      assert.ok(JSON.stringify(r.body).includes(/session$/.test(name) ? x.sid : locked), `${name}: the answer does not say what: ${JSON.stringify(r.body)}`);
      assert.deepEqual(x.inventory(), before, name);
      assert.equal(x.project(), true, name);
      assert.deepEqual([running, x.running()], [["running"], ["running"]], `${name}: the container does not run again`);
      for (const field of ["attachments", "outputs", "scratch", "browserProfiles"]) {
        const lying = fs.existsSync(x.flat[field]) ? fs.readdirSync(x.flat[field]).filter((n) => n.includes(x.chat.id) || n.includes(x.left.id)) : [];
        assert.deepEqual(lying, [], `${name}: ${field}`);
      }
      // Afterwards it works, and nothing is lost.
      const again = await x.erase(true);
      assert.equal(again.status, 200, `${name}: ${JSON.stringify(again.body)}`);
      assert.equal(await x.attachment(), "picture");
    });
  }
});

test("(4) without purge the runtime folder stays, and the files are found there", async () => {
  await withProject(async ({ erase, inventory, attachment, project }) => {
    const before = inventory();
    const r = await erase(false);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(project(), false);
    assert.deepEqual(inventory(), before);
    assert.equal(await attachment(), "picture");
  });
});
