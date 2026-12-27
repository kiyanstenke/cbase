// What begins by itself on a connected machine, with the real parts everywhere (machine-whole-bench.mjs): the gateway, the server and `cbase-machine`; only the
// CLIs are fakes. A scheduled job and a workflow step meet a machine without a network, and a server that is replaced meanwhile.
//
// SABOTAGE (each seen red; what waits for something that never comes hangs, the gate ends the suite and names it):
//   machines/gate.js          a machine that is away taken for one that is there → "… a job …"
//   machines/adopt.js         never "adopt"                                      → "… a workflow …" (the step that ended beneath the restart is lost)
//   workflows/graph-start.js  the pin of a background run left empty             → "… a workflow …" (its steps work on the server)
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { waitForTruthy } from "./agent-harness.mjs";
import { commit, git, newRepo, read, write } from "./machine-code-bench.mjs";
import { withAll } from "./machine-whole-bench.mjs";

const MODEL = { claude: "claude-haiku-4-5-20251001", codex: "gpt-5.6-sol" };
const real = (p) => fs.realpathSync(p);

/** A project with one repository, allowed on the machine. */
const withShop = (run) => withAll(async (a) => {
  const folder = path.join(real(a.ctx.root), "shop");
  newRepo(folder, { "a.txt": "one\n" });
  const project = await a.ctx.projectWithoutInstance({ name: "Shop", path: folder });
  await a.allow({ kind: "project", ref: project.id, name: "Shop" });
  const ok = async (...x) => { const r = await a.as(...x); assert.ok(r.status < 300, `${x[0]} ${x[1]}: ${r.status} ${r.text}`); return r.json; };
  const copyOf = (chat) => waitForTruthy(async () => (await ok("GET", "/api/machines/copies")).copies.find((c) => c.state === "ready" && c.chats.some((x) => x.id === chat.id)), "its copy stands");
  const waits = (chat) => { const db = a.ctx.db(); try { return db.prepare("SELECT reason FROM pending_resumes WHERE chat_id = ?").get(chat.id)?.reason ?? null; } finally { db.close(); } };
  const branch = (chat) => `machine/laptop/${chat.id.slice(0, 8)}/main`;
  const came = (chat, name) => waitForTruthy(() => { try { return git(folder, "show", `${branch(chat)}:${name}`); } catch { return null; } }, `${name} on ${branch(chat)}`);
  // By what only the order itself says: the message that starts a workflow is given its steps to read as well.
  const order = (text) => waitForTruthy(() => a.orders().find((x) => x.text.includes(text)), `an order with ${text}`);
  await run({ ...a, folder, project, ok, copyOf, waits, came, order });
}, { both: true });

for (const provider of ["claude", "codex"]) {
  test(`${provider}: a job that is due while the machine is away waits for it, also over a restart of the server, and its work comes back as a branch`, () => withShop(async (a) => {
    const { ok, ctx } = a, jobs = `/api/workspaces/${ctx.ws.id}/scheduled`;
    const { job, chat } = await ok("POST", jobs, { instructions: "Build the app", name: "Nightly", cadence: "daily", plan: { clockTime: "03:00" }, timeZone: "UTC", permissionMode: "bypassPermissions",
      provider, model: MODEL[provider], projectId: a.project.id, machine: a.machineId });
    const copy = await a.copyOf(chat);
    await a.away();
    await ok("POST", `${jobs}/${job.id}/run`, {});
    await waitForTruthy(() => a.waits(chat) === "machine", "it waits for the machine");
    await a.redeploy();
    assert.deepEqual([a.waits(chat), a.orders().length, a.server.orders().length], ["machine", 0, 0], "neither lost nor begun on the server");
    await a.back();
    await a.reached(1);
    const [order] = a.orders();
    assert.deepEqual([real(order.cwd), order.text.includes("Nightly")], [real(copy.root), true]);
    commit(copy.root, "built.txt", "built there\n");
    a.open(1);
    await waitForTruthy(async () => (await ok("GET", `${jobs}/${job.id}/runs`)).items[0]?.status === "ok", "the run is over");
    assert.equal(await a.came(chat, "built.txt"), "built there");
    assert.deepEqual([read(a.folder, "a.txt"), fs.existsSync(path.join(a.folder, "built.txt")), a.orders().length, a.server.orders().length], ["one\n", false, 1, 0]);
  }));

  test(`${provider}: the step of a workflow goes on there while the machine is away and the server is replaced; the next one and the agent that waits for it follow`, () => withShop(async (a) => {
    const { ok } = a, flows = `/api/projects/${a.project.id}/workflows`;
    const chat = await a.chat(provider);
    await ok("PATCH", `/api/chats/${chat.id}`, { projectId: a.project.id });
    await ok("POST", `/api/chats/${chat.id}/place`, { place: a.machineId });
    const { root } = await a.copyOf(chat);
    const flow = await ok("POST", flows, { name: "Two steps" });
    await ok("PUT", `${flows}/${flow.id}`, { run: { doneAll: false }, lock: { scope: "off" }, graph: {
      nodes: [{ id: "s", type: "start", title: "Start" }, { id: "a", type: "instruction", title: "A", text: "FIRST-STEP" }, { id: "b", type: "instruction", title: "B", text: "SECOND-STEP" }, { id: "e", type: "end", title: "End" }],
      edges: [{ from: "s", to: "a" }, { from: "a", to: "b" }, { from: "b", to: "e" }],
    } });
    const call = { server: "cbase", tool: "cbase_workflow_start", args: { workflow: "two-steps", input: "Go", background: true } };
    await a.send(chat, `Please run /workflow:two-steps in the background\nUSE-TOOLS ${JSON.stringify([call])}`);
    const said = await a.answered("cbase_workflow_start");
    assert.equal(said.isError, false, said.text);
    const first = await a.order("step 1/2: A]");
    await a.reached(first.n);
    a.open(1);
    await a.said(chat, "part 1.2");
    // It ends beneath both: nobody hears of it at first.
    await a.away();
    write(root, "step.txt", "of the first step\n");
    a.open(first.n);
    await a.redeploy();
    await a.back();
    const second = await a.order("step 2/2: B]");
    await a.reached(second.n);
    commit(root, "done.txt", "of the second step\n");
    a.open(second.n);
    const told = await a.order("completed</summary>");
    assert.deepEqual([first, second, told].map((o) => real(o.cwd)), Array(3).fill(real(root)), "one folder, there");
    await a.reached(told.n);
    a.open(told.n);
    await a.over();
    assert.deepEqual([a.orders().length, a.server.orders().length], [4, 0], "nothing is done twice, and nothing here");
    assert.equal(await a.came(chat, "done.txt"), "of the second step");
    assert.equal(git(a.folder, "status", "--porcelain"), "", "the project folder is as it was");
  }));
}
