// What a chat has beside its turn when it goes to the server because its machine is away, and back (machines/away.js): agents, monitors, wakeups, dynamic workflows, a limit, a child, the
// services of its project, and a project whose container does not stand.
//
// SABOTAGE of machines/away.js (each seen red; the names are those of the tests): busy() without worksOn() → "a dynamic workflow of here …"; monitors not ended → "a monitor …";
// `ended` not kept → "a service that ran there …"; copies.js homeOf() → null instead of the reason → "a project whose container …"
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { backgroundWork } from "../electron/server/runs/background.js";
import { AGAIN_MS } from "../electron/server/machines/away.js";
import { withMachines } from "../electron/server/machines/gate.js";
import { projectLock } from "../electron/server/projectbox/idle.js";
import { setProjectLock } from "../electron/server/runs/project-lock.js";
import { deliverUserPrompt } from "../electron/server/runs/queue.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { AWAY_MS, BACK_MS, withAway } from "./machine-away-bench.mjs";
import { PROJECT, commit, git } from "./machine-code-bench.mjs";

const cbase = (tool, args) => `USE-TOOLS ${JSON.stringify([{ server: "cbase", tool, args }])}`;

test("an agent started here works in the folder here, and its report is heard before the chat goes back", () => withAway(async (b) => {
  await b.goes();
  await b.say(`Delegate\n${cbase("cbase_agent", { description: "Look around", prompt: "Look around for me" })}`);
  b.clock.pass(AWAY_MS);
  const home = await b.onServer();
  assert.equal((await b.server.answered("cbase_agent")).isError, false);
  const report = await waitForTruthy(() => store.listMessages(b.here.id).find((m) => m.role !== "assistant" && /completed/.test(m.text) && /"cwd/.test(m.text.replaceAll("\\", ""))), "its report");
  assert.ok(report.text.includes(home), report.text);
  for (let n = 1; n <= 3; n++) b.server.open(n);
  await b.over();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
}));

test("a monitor of here ends with the way back, and the agent hears which", () => withAway(async (b) => {
  await b.goes();
  await b.say(cbase("cbase_monitor", { command: "echo up; exec tail -f /dev/null", report: "end", description: "the watch", persistent: true }));
  b.clock.pass(AWAY_MS);
  await b.onServer();
  assert.equal((await b.server.answered("cbase_monitor")).isError, false);
  await b.finish();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  await waitForTruthy(() => !backgroundWork(b.here.id).length, "it has ended");
  await b.say("Go on");
  await b.reached(1);
  assert.match(b.orders()[0].text, /Ended with the move: the watch/);
  b.open(1);
  await b.over();
}));

test("a wakeup, a notice of an agent and an occurrence that come while the machine is away are what the chat goes on here for, each heard once", () => withAway(async (b) => {
  await b.goes();
  const wake = (text, cause) => deliverUserPrompt(store.getChat(b.here.id), { prompt: text, display: text, cause, silent: cause === "wakeup" });
  wake("IT-IS-TIME", "wakeup");
  wake("AGENT-NEWS", "agent");
  wake("EVERY-MORNING", "schedule");
  b.clock.pass(AWAY_MS);
  await b.onServer();
  const words = ["IT-IS-TIME", "AGENT-NEWS", "EVERY-MORNING"];
  for (let n = 1; n <= words.length; n++) b.server.open(n);
  await waitForTruthy(() => words.every((w) => b.server.orders().some((o) => o.text.includes(w))) && !store.getActiveRun(b.here.id), "all are heard");
  assert.deepEqual(words.map((w) => store.listMessages(b.here.id).filter((m) => m.role === "user" && m.text?.includes(w)).length <= 1), [true, true, true]);
  assert.equal(b.orders().length, 0);
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
}));

test("a dynamic workflow of here holds the way back until it is over", () => withAway(async (b) => {
  await b.cutOff();
  await b.finish();
  const { setGraphSource } = await import("../electron/server/runs/background.js");
  const { graphRunsOpen } = await import("../electron/server/workflows/graph-start.js");
  setGraphSource(({ chatId }) => (chatId && chatId !== b.here.id ? [] : [{ chatId: b.here.id, startId: "s", childChatId: "", runId: "r", name: "Flow", startedAt: 1 }]));
  try {
    await b.comes();
    b.clock.pass(BACK_MS);
    await b.say("Still here");
    await b.server.reached(2);
    b.server.open(2);
    await b.over();
    assert.equal(b.at(), null);
  } finally { setGraphSource(graphRunsOpen); }
  await b.back();
}));

test("the usage limit is reached here: the turn waits for it, and when the machine is back the chat goes there with what it waits for", () => withAway(async (b) => {
  await b.goes();
  await b.say("Work LIMITED");
  b.clock.pass(AWAY_MS);
  await b.onServer();
  await b.server.reached(1);
  b.server.open(1);
  const wait = await waitForTruthy(() => { const r = store.getPendingResume(b.here.id); return r?.resetsAt > 0 && { ...r }; }, "it waits for the limit");
  await b.over();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  assert.deepEqual([store.getPendingResume(b.here.id)?.resetsAt, b.orders().length], [wait.resetsAt, 0], "it still waits, for the same moment");
}));

test("a chat and the child it has started leave together, and go back together", () => withAway(async (b) => {
  const r = await b.ask("POST", `/api/chats/${b.here.id}/child-chats`, { task: "Build the app" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const [child] = store.childChatIds(b.here.id);
  await b.reached(1);
  assert.equal(b.at(child), `machine-${b.copyId}`);
  await b.goes();
  b.clock.pass(AWAY_MS);
  const home = await b.onServer(child);
  await b.server.reached(1);
  assert.deepEqual([store.chatWorktree(b.here.id)?.dir, fs.realpathSync(b.server.orders()[0].cwd)], [home, fs.realpathSync(home)]);
  const oid = commit(home, "built.txt", "1\n");
  for (let n = 1; n <= 4; n++) b.server.open(n); // the child, and what its report begins
  await b.over();
  await b.comes();
  b.clock.pass(BACK_MS);
  for (let n = 2; n <= 5; n++) b.open(n);
  await Promise.all([b.back(), b.back(child)]);
  await b.over();
  assert.equal(git(b.dir, "rev-parse", "HEAD"), oid);
}));

test("a service that ran there is not started here, and the agent hears of it in both places", () => withAway(async (b) => {
  const web = store.addProjectService(PROJECT, { name: "web", kind: "other", port: null, container: "", tech: "", dir: "", description: "", startCommand: "echo up; exec sleep 600" });
  const there = `${PROJECT}/machine-${b.copyId}`;
  const r = await b.ask("POST", `/api/projects/${PROJECT}/services/${web.id}/start?instance=${encodeURIComponent(there)}`, { mode: "simple" });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  await waitForTruthy(async () => (await b.ask("GET", `/api/chats/${b.here.id}/machine/services`)).body.services.find((x) => x.id === web.id)?.running, "it runs there");
  await b.cutOff();
  assert.match(b.server.orders()[0].text, /What ran there of the services of the project ends[^.]*: web\./);
  await b.finish();
  await b.comes();
  b.clock.pass(BACK_MS);
  await b.back();
  await b.say("Go on");
  await waitForTruthy(() => b.orders().some((o) => /These services ran here before and do not any more: web\./.test(o.text)), "it hears of it there too");
  b.open(b.orders().at(-1).n);
  await b.over();
}));

test("a project whose container does not stand: the chat stays where it is and says why, on both ways, and goes once it needs no more waiting", () => withAway(async (b) => {
  // As on a server whose projects have containers; the Docker of whoever runs the tests is asked nothing.
  const own = { CBASE_CONTAINER: "1", CBASE_DIND: "1", CBASE_DOCKER_BIN: "/usr/bin/false" }, usual = Object.fromEntries(Object.keys(own).map((k) => [k, process.env[k]]));
  const breaks = () => {
    Object.assign(process.env, own);
    store.createProjectInstance({ projectId: PROJECT, state: "ready", convertedAt: Date.now(), containerId: "none", ip: "127.0.0.1" });
    setProjectLock(withMachines((chatId, purpose, o) => (o?.inContainer ? { kind: "error", reason: "error", state: "error", projectId: PROJECT, text: "the container is broken" } : null)));
  };
  const stands = () => {
    store.deleteProjectInstance(PROJECT, "main");
    setProjectLock(withMachines(projectLock));
    for (const [k, v] of Object.entries(usual)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  };
  const says = () => b.lines().filter((l) => l.includes("the container is broken")).length;
  try {
    breaks();
    await b.goes();
    await b.say("Work");
    b.clock.pass(AWAY_MS);
    await waitForTruthy(() => says() === 1, "it says why it waits");
    await b.quiet();
    assert.equal(b.at(), `machine-${b.copyId}`);
    stands();
    b.clock.pass(AGAIN_MS);
    const home = await b.onServer();
    await b.server.reached(1);
    const oid = commit(home, "here.txt", "1\n");
    b.server.open(1);
    await b.over();
    breaks();
    await b.comes();
    b.clock.pass(BACK_MS);
    await waitForTruthy(() => says() === 2, "it says why it stays");
    await b.quiet();
    assert.equal(b.at(), null);
    stands();
    b.clock.pass(AGAIN_MS);
    await b.back();
    assert.equal(git(b.dir, "rev-parse", "HEAD"), oid);
  } finally { stands(); }
}));
