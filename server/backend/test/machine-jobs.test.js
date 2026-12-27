// A scheduled job and a workflow in a chat that works on a machine: they begin there, wait for it, and say where their work stands. What only a person can
// change ends an occurrence with a notice and is not tried again five minutes later.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   scheduled/routes.js        `machine` read but beginOnMachine left out → "a job set up for a machine …"
//   scheduled/notification.js  without workText → "a job set up …"; waitsForMachineNotification without the look at a waiting row → "an occurrence …"
//   runs/limit-gate.js         `final: false` → "what the machine refuses …"
//   workflows/graph-start.js   the pin of a background run left empty → "a graph workflow …"
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { T } from "../electron/server/i18n.js";
import { getMonitorEvents } from "../electron/server/services.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { commit, git, newRepo, read, withProject } from "./machine-code-bench.mjs";

const setUp = (b, more = {}) => b.ask("POST", `/api/workspaces/${b.ws.id}/scheduled`, {
  instructions: "Build the app", name: "Nightly", cadence: "daily", plan: { clockTime: "03:00" }, timeZone: "UTC", permissionMode: "bypassPermissions",
  provider: b.now().provider, model: b.now().model, projectId: b.now().projectId, machine: MACHINE, ...more,
});
const run = (b, job) => b.ask("POST", `/api/workspaces/${b.ws.id}/scheduled/${job.id}/run`, {});
const notices = (chatId) => getMonitorEvents(0).filter((n) => n.kind === "schedule" && n.chatId === chatId);
const over = (job, status) => waitForTruthy(() => store.listScheduledRuns(job.id, { limit: 1 })[0]?.status === status, `the run is ${status}`);

for (const provider of ["claude", "codex"]) test(`${provider}: a job set up for a machine runs there from its first occurrence on, and its notice names the branch`, () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  const r = await setUp(b);
  assert.equal(r.status, 201, JSON.stringify(r.body));
  const { job, chat } = r.body;
  assert.equal((await run(b, job)).status, 201); // the copy may still be on its way
  await b.reached(1);
  const copy = store.getMachineCopy(store.getChat(chat.id).instance.slice("machine-".length));
  const [order] = b.orders();
  assert.equal(fs.realpathSync(order.cwd), fs.realpathSync(b.dirOf(copy)));
  assert.ok(order.text.includes('Scheduled run "Nightly"') || order.text.includes("Nightly"), order.text);
  assert.ok(order.text.includes("The human chose this place"), order.text);
  commit(b.dirOf(copy), "a.txt", "built\n");
  b.open(1);
  await over(job, "ok");
  const [note] = notices(chat.id);
  assert.match(note.body, /MacBook/);
  const branch = `machine/macbook/${chat.id.slice(0, 8)}/main`;
  await waitForTruthy(() => store.getMachineCopy(copy.id).fetchedAt && !store.getMachineCopy(copy.id).dirty, "its work is here");
  assert.equal(git(b.project, "show", `${branch}:a.txt`), "built");

  assert.equal((await run(b, job)).status, 201);
  await b.reached(2);
  b.open(2);
  await waitForTruthy(() => notices(chat.id).length === 2, "the second notice");
  assert.ok(notices(chat.id).some((n) => n.body.includes(branch)), JSON.stringify(notices(chat.id).map((n) => n.body)));
  assert.equal(read(b.project, "a.txt"), "1\n");
}, { provider }));

test("an occurrence that is due while the machine is away waits, says so once, and runs when it is back", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  const { job, chat } = (await setUp(b)).body;
  await waitForTruthy(() => store.getChat(chat.id).instance, "its copy stands");
  b.wire.cut();
  await waitForTruthy(async () => (await b.call("GET", "/api/machines")).machines[0].connected === false, "the machine is away");
  assert.equal((await run(b, job)).status, 201);
  await waitForTruthy(() => store.getPendingResume(chat.id)?.reason === "machine", "it waits");
  assert.equal((await run(b, job)).status, 201, "the next one waits behind it");
  assert.equal((await run(b, job)).status, 409);
  assert.deepEqual(notices(chat.id).map((n) => n.title), [T`Run waits: ${"Nightly"}`]);
  assert.equal(b.orders().length, 0);
  b.wire.mend();
  await b.reached(1);
  b.open(1);
  await b.reached(2);
  b.open(2);
  await waitForTruthy(() => store.openScheduledRuns(job.id).length === 0, "both ran");
}));

test("what the machine refuses ends the occurrence with a notice, and nothing is tried again by itself", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  const { job, chat } = (await setUp(b)).body;
  await waitForTruthy(() => store.getChat(chat.id).instance, "its copy stands");
  store.saveMachine(MACHINE, { checks: { cli: { claude: { version: "2", signedIn: false } } } });
  assert.equal((await run(b, job)).status, 201);
  await over(job, "error");
  assert.equal(store.getScheduledJob(job.id).retryAt, 0);
  assert.ok(notices(chat.id)[0].body.startsWith(T`Nobody is signed in to ${"Claude Code"} on ${"MacBook"}.`), notices(chat.id)[0].body);
  assert.equal(b.orders().length, 0);
}));

test("a job is refused before anything is created: no project, no such machine", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  const before = store.listScheduledJobs(b.ws.id, {}).length;
  const no = async (more) => { const r = await setUp(b, more); return [r.status, r.body.code ?? null]; };
  assert.deepEqual(await no({ machine: "nobody00" }), [409, "MACHINE_GONE"]);
  assert.deepEqual(await no({ projectId: undefined }), [409, "MACHINE_PLACE"]);
  assert.deepEqual(await no({ machine: 5 }), [400, "PLACE_INVALID"]);
  assert.equal(store.listScheduledJobs(b.ws.id, {}).length, before);
}));

for (const provider of ["claude", "codex"]) test(`${provider}: a graph workflow in the background, started by an agent there, works in the same folder, waits for the machine, and wakes the agent there`, () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  assert.equal((await b.go()).status, 200);
  const { copy, dir } = await b.ready();
  const { workspaceId, projectId } = b.now();
  const flow = store.createWorkflow({ id: "two-steps", workspaceId, projectId, name: "Two steps", createdAt: 1, updatedAt: 1, graph: {
    nodes: [{ id: "s", type: "start", title: "Start" }, { id: "a", type: "instruction", title: "A", text: "FIRST-STEP" }, { id: "b", type: "instruction", title: "B", text: "SECOND-STEP" }, { id: "e", type: "end", title: "End" }],
    edges: [{ from: "s", to: "a" }, { from: "a", to: "b" }, { from: "b", to: "e" }],
  } });
  store.updateWorkflow(flow.id, { run: { doneAll: false }, lock: { scope: "off" } });
  const args = { workflow: "two-steps", input: "Go", background: true };
  await b.call("POST", `/api/chats/${b.here.id}/message`, { text: `Please run /workflow:two-steps in the background\nUSE-TOOLS ${JSON.stringify([{ server: "cbase", tool: "cbase_workflow_start", args }])}` });
  const at = (text) => waitForTruthy(() => b.orders().find((x) => x.n > 1 && x.text.includes(text)), `an order with ${text}`);
  const said = await b.answered("cbase_workflow_start");
  assert.equal(said.isError, false, said.text);
  const step = await at("FIRST-STEP");
  b.open(1);
  const [{ childChatId }] = store.graphStartsOf(b.here.id);
  assert.equal(store.graphStartsOf(b.here.id)[0].instance, `${b.now().projectId}/machine-${copy.id}`);
  assert.equal(fs.realpathSync(step.cwd), fs.realpathSync(dir), "not on the server, nor in a folder of its own");
  assert.equal((await b.back()).body.code, "OPEN_WORK", "it does not lose its folder meanwhile");
  b.wire.cut();
  b.open(step.n);
  await waitForTruthy(async () => (await b.call("GET", "/api/machines")).machines[0].connected === false, "the machine is away");
  b.wire.mend();
  const second = await at("SECOND-STEP");
  b.open(second.n);
  const told = await at("completed</summary>");
  assert.equal(fs.realpathSync(told.cwd), fs.realpathSync(dir));
  assert.equal(store.getWorkflowRun(childChatId).status, "done");
  b.open(told.n);
  await b.over();
}, { provider }));
