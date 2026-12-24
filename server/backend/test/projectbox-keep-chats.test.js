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
//   (5) While the project is being deleted an upload is refused with 409; afterwards it is taken and lies at the flat place. What came
//       into the runtime folder after the first pass (a file, a session) is kept too.
//   (6) A full disk does not keep the project from being deleted: hard links, no copy.
//   (7) Where no link is possible (another volume) copies, with the time of the original — a younger file still wins.
//   (8) What cannot be read below scratch or a browser profile stays behind and is named; the rest is kept, the project goes.
//   (9) The deletion breaks off after the first pass and the project works on: what lies at the flat place is no second name of its
//       files, and the second attempt brings along what was written since — also the new files in the folder of a session.
//   (10) A file somebody still holds open when the folder goes: what is written into it afterwards arrives in the kept one.
//   (11) Something becomes unreadable between the first pass and the last: 500, folder, volume and row stand, the second attempt goes through.
//   (12) The refusal names the way out, and the way out works: without the chat its file no longer holds up the deletion.
//
// COUNTER-TESTS (each red, taken back): keepForTheChats without keepChatFiles ⇒ (1)(3); the runtime folder emptied before the stop ⇒ (2);
// the error of keepForTheChats swallowed ⇒ (3); undo without effect ⇒ (3); afterRelocation without the former location ⇒ (1);
// session-transfer.js or runtime-write.js silent about a folder that cannot be read ⇒ (3); removeAll without closeRuntimeFolder ⇒ (5);
// keepTheRest without catchUp ⇒ (5), without the sessions ⇒ (5); keepFile or the sessions without the link ⇒ (6); without the copy or
// without its utimes ⇒ (7); the first pass or the sessions with links without need ⇒ (9), the folder of a session only together with a
// younger `.jsonl` ⇒ (9); the last pass without links ⇒ (10); the error of
// keepTheRest swallowed ⇒ (11); a refusal without `wayOut` ⇒ (12); STRICT with "scratch" ⇒ (8); playwrightProfiles missing in FIELDS ⇒ (1).
//
// Run:  CBASE_EMBED_OFFLINE=1 node --test --test-reporter=tap server/backend/test/projectbox-keep-chats.test.js
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import * as store from "../electron/server/store.js";
import { T } from "../electron/server/i18n.js";
import { createInstance } from "../electron/server/projectbox/instance.js";
import { afterRelocation, locationFor } from "../electron/server/runs/runtime-location.js";
import { projectClaudeDir } from "../electron/server/runs/session-location.js";
import { claudeCopies } from "../electron/server/runs/session-transfer.js";
import { json, waitForTruthy, withAgentsServer } from "./agent-harness.mjs";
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
        agentLogin: write(path.join(at.playwrightProfiles, `chat-${chat.id}`, "Default", "Cookies"), "cookies"),
        login: write(path.join(at.browserProfiles, `chat-${chat.id}`, "Default", "Login Data"), "login"),
        output: write(path.join(at.outputs, left.id, "report.pptx"), "report"),
        session: write(path.join(projectClaudeDir(s.projectId), "projects", "-p", `${sid}.jsonl`), "{}\n"),
        toolResult: write(path.join(projectClaudeDir(s.projectId), "projects", "-p", sid, "tool-results", "large.txt"), "large"),
      };
      const inventory = () => Object.fromEntries(Object.entries(files).map(([k, f]) => [k, read(f)]));
      await fn({
        ctx, s, fd, row, chat, left, sid, files, inventory, at, flat: locationFor({}),
        erase: (purge, docker = fd) => withOps(docker, async () => {
          const r = await fetch(`${ctx.base}/api/workspaces/${ctx.ws.id}/projects/${s.projectId}${purge ? "?purge=1" : ""}`, { method: "DELETE" });
          return { status: r.status, body: await r.json() };
        }),
        upload: async (name) => (await fetch(`${ctx.base}/api/chats/${chat.id}/attachments?name=${name}`, { method: "POST", body: name })).status,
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
    assert.equal(read(path.join(flat.playwrightProfiles, `chat-${chat.id}`, "Default", "Cookies")), "cookies");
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

// A docker that runs `script` before the first call of the kind `word` and passes everything on to the fake docker.
const dockerWith = (ctx, fd, word, script) => {
  const bin = path.join(ctx.root, `docker-${crypto.randomUUID()}`);
  fs.writeFileSync(bin, `#!/bin/sh\nif [ "$1" = ${word} ]; then\n${script}\nfi\nexec '${fd.bin}' "$@"\n`, { mode: 0o755 });
  return { bin };
};
// The names of a function of `fs` replaced for the time of `fn`: every call for which `hit(...args)` holds fails with `code`.
async function failing(code, names, hit, fn) {
  const prior = names.map(([o, n]) => [o, n, o[n]]);
  for (const [o, n, f] of prior) {
    const error = () => Object.assign(new Error(code), { code });
    o[n] = o === fs ? (...a) => { if (hit(...a)) throw error(); return f.apply(o, a); } : async (...a) => { if (hit(...a)) throw error(); return f.apply(o, a); };
  }
  try { return await fn(); } finally { for (const [o, n, f] of prior) o[n] = f; }
}

test("(5) during the deletion an upload is refused, and what came into the runtime folder late is kept", async () => {
  await withProject(async ({ ctx, fd, at, flat, chat, left, s, erase, upload, project }) => {
    const [reached, go] = [path.join(ctx.root, "reached"), path.join(ctx.root, "go")];
    const late = path.join(at.outputs, left.id, "late.txt");
    const sid = crypto.randomUUID();
    const session = path.join(projectClaudeDir(s.projectId), "projects", "-p", `${sid}.jsonl`);
    // `rm` comes after the first pass: there the late files arise, and the call waits until the test has uploaded.
    const docker = dockerWith(ctx, fd, "rm", `printf late > '${late}'\nprintf '{}\\n' > '${session}'\n: > '${reached}'\ni=0\nwhile [ ! -e '${go}' ]; do i=$((i+1)); [ $i -gt 600 ] && exit 9; sleep 0.05; done`);
    const deletion = erase(true, docker);
    deletion.catch(() => {});
    let during;
    try {
      await waitForTruthy(() => fs.existsSync(reached), "the deletion removes the container");
      during = await upload("during.txt");
    } finally { fs.writeFileSync(go, ""); }
    const r = await deletion;
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(during, 409);
    assert.equal(project(), false);
    assert.equal(read(path.join(flat.outputs, left.id, "late.txt")), "late");
    assert.equal(claudeCopies(sid, [process.env.CLAUDE_CONFIG_DIR]).length, 1, "the late session is gone");
    assert.equal(await upload("afterwards.txt"), 201);
    assert.ok(fs.readdirSync(path.join(flat.attachments, chat.id)).some((n) => n.endsWith("afterwards.txt")));
    assert.equal(fs.existsSync(at.root), false, "the runtime folder came back");
  });
});

test("(5b) a deletion that broke off lets uploads in again", async () => {
  await withProject(async ({ fd, erase, upload }) => {
    fd.errorAt([{ pattern: "^stop " }]);
    assert.equal((await erase(true)).status, 500);
    assert.equal(await upload("again.txt"), 201);
  });
});

test("(6) a full disk does not keep a project from being deleted", async () => {
  await withProject(async ({ files, flat, chat, at, erase, attachment, sid }) => {
    const kept = [flat.attachments, flat.outputs, flat.scratch, process.env.CLAUDE_CONFIG_DIR];
    const names = [[fs.promises, "copyFile"], [fs, "copyFileSync"], [fs, "writeSync"]];
    const inode = fs.statSync(files.attachment).ino;
    // `writeSync` is what the copies through a descriptor write with (runs/runtime-write.js); only regular files are meant.
    const hit = (a) => typeof a === "string" || fs.fstatSync(a).isFile();
    const r = await failing("ENOSPC", names, hit, () => erase(true));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(fs.existsSync(at.root), false);
    assert.equal(await attachment(), "picture");
    assert.equal(fs.statSync(path.join(flat.attachments, chat.id, "picture.png")).ino, inode);
    assert.equal(claudeCopies(sid, [process.env.CLAUDE_CONFIG_DIR]).length, 1);
    for (const dir of kept) assert.deepEqual(fs.readdirSync(dir, { recursive: true }).filter((n) => /\.(keep|copy)-/.test(n)), [], dir);
  });
});

test("(7) without hard links the files are copied with their time, and a younger one still wins", async () => {
  await withProject(async ({ ctx, fd, files, flat, chat, left, at, erase, sid }) => {
    const late = dockerWith(ctx, fd, "rm", `printf late > '${path.join(at.outputs, left.id, "late.txt")}'`); // only the last pass sees it
    fs.utimesSync(files.attachment, 2000, 2000);
    const younger = write(path.join(flat.outputs, left.id, "kept.txt"), "younger");
    fs.utimesSync(younger, 3000, 3000);
    fs.utimesSync(write(path.join(at.outputs, left.id, "kept.txt"), "older"), 1000, 1000);
    const older = write(path.join(flat.outputs, left.id, "newer-here.txt"), "older");
    fs.utimesSync(older, 1000, 1000);
    fs.utimesSync(write(path.join(at.outputs, left.id, "newer-here.txt"), "younger"), 3000, 3000);
    const r = await failing("EXDEV", [[fs.promises, "link"], [fs, "linkSync"]], () => true, () => erase(true, late));
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(read(path.join(flat.outputs, left.id, "late.txt")), "late");
    const copy = path.join(flat.attachments, chat.id, "picture.png");
    assert.deepEqual([read(copy), fs.statSync(copy).mtimeMs], ["picture", 2_000_000]);
    assert.deepEqual([read(younger), read(older)], ["younger", "younger"]);
    assert.equal(claudeCopies(sid, [process.env.CLAUDE_CONFIG_DIR]).length, 1);
  });
});

test("(8) what cannot be read in the scratch folder stays behind and is named — the project goes", async () => {
  await withProject(async ({ files, flat, chat, at, erase, project }) => {
    const closed = path.join(at.scratch, chat.id, "pgdata");
    write(path.join(closed, "base", "1"), "x");
    write(path.join(flat.scratch, chat.id, "in-the-way", "x"), "x");
    write(path.join(at.scratch, chat.id, "in-the-way"), "a file");
    fs.chmodSync(closed, 0o000);
    let r;
    try { r = await erase(true); } finally { if (fs.existsSync(closed)) fs.chmodSync(closed, 0o700); }
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(project(), false);
    const said = r.body.projectContainer[0].notices.join("\n");
    assert.ok(said.includes(closed) && said.includes("in-the-way"), said);
    assert.equal(read(path.join(flat.scratch, chat.id, "note.txt")), "note");
    assert.equal(read(path.join(flat.outputs, chat.id, "workflows", "w1", path.basename(files.script))), "script");
  });
});

test("(9) a deletion that breaks off after the first pass: the project works on alone, and the second attempt brings everything along", async () => {
  await withProject(async ({ fd, files, flat, chat, left, erase, sid, project }) => {
    fd.errorAt([{ pattern: "^rm " }]);
    assert.equal((await erase(true)).status, 500);
    assert.equal(project(), true);
    const b = claudeCopies(sid, [process.env.CLAUDE_CONFIG_DIR])[0].file;
    const large = path.join(path.dirname(b), sid, "tool-results", "large.txt");
    const pairs = [
      [files.session, b], [files.toolResult, large], [files.output, path.join(flat.outputs, left.id, "report.pptx")],
      [files.attachment, path.join(flat.attachments, chat.id, "picture.png")], [files.scratch, path.join(flat.scratch, chat.id, "note.txt")],
    ];
    for (const [from, to] of pairs) assert.notEqual(fs.statSync(from).ino, fs.statSync(to).ino, `${to} is a second name of the file in the project`);

    // The CLI goes on in the project, past the time of the copy; one new tool result comes without a younger session file.
    write(path.join(path.dirname(files.toolResult), "second.txt"), "second");
    const at = fs.statSync(b);
    fs.appendFileSync(files.session, "{}\n");
    fs.utimesSync(b, at.atime, new Date(Date.now() + 60_000));
    fs.appendFileSync(files.output, " continued");
    fs.utimesSync(files.output, new Date(), new Date(Date.now() + 60_000));

    fd.errorAt([]);
    const r = await erase(true);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(read(path.join(path.dirname(large), "second.txt")), "second");
    assert.equal(read(large), "large");
    assert.equal(read(pairs[2][1]), "report continued");
  });
});

test("(10) what is written into a file still open when the folder goes arrives in the kept one", async () => {
  await withProject(async ({ files, flat, left, at, erase }) => {
    const log = fs.openSync(files.output, "a");
    try {
      const r = await erase(true);
      assert.equal(r.status, 200, JSON.stringify(r.body));
      assert.equal(fs.existsSync(at.root), false);
      fs.writeSync(log, " and the end");
    } finally { fs.closeSync(log); }
    assert.equal(read(path.join(flat.outputs, left.id, "report.pptx")), "report and the end");
  });
});

const WAY_OUT = T("Delete the chat or remove the file in the terminal, then delete the project again.");

test("(11) a folder that cannot be read any more in the last pass: 500 and all the data stands, the second attempt keeps it", async () => {
  await withProject(async ({ ctx, s, fd, files, flat, chat, left, at, erase, inventory, project }) => {
    const before = inventory();
    const locked = path.dirname(files.output);
    const volumes = () => fd.calls().filter((c) => c.args.join(" ").startsWith("volume rm"));
    let r;
    try { r = await erase(true, dockerWith(ctx, fd, "rm", `chmod 000 '${locked}'`)); } finally { fs.chmodSync(locked, 0o700); }
    assert.equal(r.status, 500, JSON.stringify(r.body));
    assert.ok(r.body.error.includes(locked) && r.body.error.endsWith(WAY_OUT), r.body.error);
    assert.deepEqual(inventory(), before);
    assert.deepEqual(volumes(), []);
    assert.equal(project(), true);
    assert.equal(store.projectInstancesOf(s.projectId)[0].state, "error");

    const again = await erase(true);
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(fs.existsSync(at.root), false);
    assert.equal(volumes().length, 1);
    assert.equal(read(path.join(flat.outputs, left.id, "report.pptx")), "report");
    assert.equal(read(path.join(flat.outputs, chat.id, "workflows", "w1", "script.js")), "script");
  });
});

test("(12) the refusal names the way out: once the chat is deleted, its unreadable file does not hold up the project", async () => {
  await withProject(async ({ ctx, files, chat, at, erase }) => {
    fs.chmodSync(files.attachment, 0o000);
    const r = await erase(true);
    assert.equal(r.status, 500, JSON.stringify(r.body));
    assert.ok(r.body.error.includes(files.attachment) && r.body.error.endsWith(WAY_OUT), r.body.error);
    const gone = await fetch(`${ctx.base}/api/chats/${chat.id}`, { method: "DELETE" });
    assert.equal(gone.status, 200, await gone.text());
    const again = await erase(true);
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.equal(fs.existsSync(at.root), false);
  });
});
