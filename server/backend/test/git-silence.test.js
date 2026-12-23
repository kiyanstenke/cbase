// A dead line ends a network command of git (runtime/git-silence.js, git.js pull/push/fetch/submodule update) — in B and in the project
// container. The peers are real and local: a server that accepts and never says a word, and one that sends a few bytes at a time.
//   (1) What the user has configured stays: silenceEnv sets nothing for a transport they set up themselves, nor if git cannot be asked.
//   (2) http: fetch, pull and push against the silent server end by themselves, with curl's reason — not by the 30-minute deadline.
//   (3) http: a transfer that takes several times the silence but moves is NOT ended.
//   (4) ssh: the same silent peer ends the connection; an own `core.sshCommand` is the one that runs.
// The silence is one second here (setSilence). If the feature breaks, git waits for ever: the ripcord makes that red.
// COUNTER-TESTS (each shown red once):
//   git.js `silent` answering {}                                         => (2)(4) red (ripcord)
//   GIT_HTTP_LOW_SPEED_LIMIT=1000                                        => (3) red
//   silenceEnv without the question to git                               => (1)(4) red
// Run alone (from server/backend): CBASE_EMBED_OFFLINE=1 node --test test/git-silence.test.js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import test from "node:test";

import * as git from "../electron/server/git.js";
import { setSilence, silenceEnv } from "../electron/server/runtime/git-silence.js";
import { openEscalations, setInProjectSeam } from "../electron/server/runtime/inProject.js";
import { dockerKind, dockerProgram } from "../electron/server/projectbox/docker.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { fakeDocker } from "./fake-docker.mjs";
import { createRepo, gitLocation, realGit } from "./projectbox-git-scenario.mjs";
import { RIPCORD_MS } from "./ripcord.mjs";

test("(1) what the user has set stays, per transport; a git that cannot answer sets nothing", async () => {
  const none = () => Promise.reject(Object.assign(new Error(""), { code: 1 }));
  const names = async (ask, own) => Object.keys(await silenceEnv(ask, "/r", own)).sort();
  const HTTP = ["GIT_HTTP_LOW_SPEED_LIMIT", "GIT_HTTP_LOW_SPEED_TIME"], SSH = ["GIT_SSH_COMMAND"];
  assert.deepEqual(await names(none), [...HTTP, ...SSH]);
  assert.deepEqual(await names(async () => "core.sshcommand\n"), HTTP);
  assert.deepEqual(await names(async () => "ssh.variant\n"), HTTP);
  assert.deepEqual(await names(async () => "http.https://git.example.com/.lowspeedtime\n"), SSH);
  assert.deepEqual(await names(async () => "http.lowspeedlimit\ncore.sshcommand\n"), []);
  assert.deepEqual(await names(none, { GIT_SSH: "/x" }), HTTP);
  assert.deepEqual(await names(none, { GIT_SSH_COMMAND: "x", GIT_HTTP_LOW_SPEED_TIME: "5" }), []);
  assert.deepEqual(await names(() => Promise.reject(new Error("container is not running"))), []);
});

async function listening(server) {
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  return server.address().port;
}
// `fn({ root, g, opts, where, port })` in B and in a (fake) project container; `port`: the peer that stays silent. If the ripcord is
// pulled (`t.signal`), the peer hangs up: git ends, and the test cleans up instead of keeping the process alive.
async function onBothWays(t, fn) {
  const sockets = new Set();
  const silent = net.createServer((s) => { sockets.add(s); s.on("error", () => {}); s.resume(); });
  const port = await listening(silent);
  t.signal.addEventListener("abort", () => { silent.close(); for (const s of sockets) s.destroy(); });
  const fd = await fakeDocker();
  const o = gitLocation("cbase-git-silence-");
  const name = `cbase-p-${path.basename(o.location).replace(/[^a-z0-9]/gi, "").toLowerCase()}`;
  const values = { ...o.env, CBASE_CONTAINER: "1", CBASE_DIND: "1", CBASE_DOCKER_BIN: fd.bin, CBASE_IN_PROJECT_ESCALATION_MS: "200", GIT_TERMINAL_PROMPT: undefined, GIT_SSH: undefined, GIT_SSH_COMMAND: undefined };
  const saved = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  const set = (env) => { for (const [k, v] of Object.entries(env)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  try {
    set(values);
    setSilence(1);
    execFileSync(fd.bin, ["run", "-d", "--name", name, ...Object.entries(o.containerEnv).flatMap(([k, v]) => ["-e", `${k}=${v}`]), "cbase-projectbox:test"], { env: { ...process.env, ...fd.env } });
    setInProjectSeam({ kind: dockerKind, program: dockerProgram, processLocation: () => path.join(o.location, "processes"), container: (i) => i.containerId });
    const instance = { projectId: "p1", instance: "main", identifier: "p1/main", containerId: name };
    for (const [where, opts] of [["B", {}], ["container", { instance }]]) {
      const root = path.join(o.location, where);
      createRepo(root, o.env);
      await fn({ root, g: (...a) => realGit(root, a, o.env).trim(), opts, where, port });
    }
    await waitForTruthy(() => openEscalations() === 0, "escalations done");
  } finally {
    setSilence(null);
    setInProjectSeam(null);
    set(saved);
    for (const s of sockets) s.destroy();
    silent.close();
    fd.cleanUp();
    fs.rmSync(o.location, { recursive: true, force: true });
  }
}

test("(2) http: a peer that accepts and stays silent ends fetch, pull and push", { timeout: RIPCORD_MS }, async (t) => {
  await onBothWays(t, async ({ root, g, opts, where, port }) => {
    g("remote", "add", "origin", `http://127.0.0.1:${port}/r.git`);
    g("config", "branch.main.remote", "origin"); g("config", "branch.main.merge", "refs/heads/main");
    for (const [name, step] of [["fetch", git.gitFetch], ["pull", git.gitPull], ["push", git.gitPush]]) {
      const e = await step(root, "", null, opts).then(() => null, (x) => x);
      assert.match(String(e?.message), /too slow|timed out/i, `${where} ${name}`);
      assert.equal(e.cap, undefined, `${where} ${name}: ended by the deadline, not by the transport`);
    }
  });
});

test("(3) http: slow but moving goes on, longer than the silence", { timeout: RIPCORD_MS }, async (t) => {
  await onBothWays(t, async ({ root, g, opts, where }) => {
    // The remote's refs, sent four bytes at a time: the transfer takes a multiple of the silence.
    const refs = `${g("rev-parse", "HEAD")}\trefs/heads/fresh\n`;
    let steps = 0;
    const slow = http.createServer((req, res) => {
      if (!req.url.startsWith("/r.git/info/refs")) { res.writeHead(404).end(); return; }
      res.writeHead(200, { "content-type": "text/plain" });
      const next = (i) => { if (i >= refs.length) { res.end(); return; } steps += 1; res.write(refs.slice(i, i + 4)); setTimeout(next, 200, i + 4); };
      next(0);
    });
    g("remote", "add", "origin", `http://127.0.0.1:${await listening(slow)}/r.git`);
    try {
      await git.gitFetch(root, "", null, opts);
      assert.ok(steps > 10, String(steps));
      assert.equal(g("rev-parse", "origin/fresh"), g("rev-parse", "HEAD"), where);
    } finally { slow.closeAllConnections(); slow.close(); }
  });
});

test("(4) ssh: the silent peer ends the connection; an own core.sshCommand is the one that runs", { timeout: RIPCORD_MS }, async (t) => {
  await onBothWays(t, async ({ root, g, opts, where, port }) => {
    g("remote", "add", "origin", `ssh://nobody@127.0.0.1:${port}/r.git`);
    const e = await git.gitFetch(root, "", null, opts).then(() => null, (x) => x);
    assert.match(String(e?.message), /timed out/i, where);
    const own = path.join(root, "..", `own-${where}`, "ssh"); // git tells the kind of ssh by its name
    fs.mkdirSync(path.dirname(own));
    fs.writeFileSync(own, `#!/bin/sh\necho "own ssh: $GIT_SSH_COMMAND" >&2\nexit 1\n`, { mode: 0o755 });
    g("config", "core.sshCommand", own);
    await assert.rejects(git.gitFetch(root, "", null, opts), /own ssh: \n/, where);
  });
});
