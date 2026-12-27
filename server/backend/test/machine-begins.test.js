// A child chat or a scheduled job that is to begin on a machine, and the place does not come: the machine is away, is removed, or its copy cannot be made.
// Whatever happens, its work never begins on the server without somebody saying so, and whoever waits for it is told.
//
// SABOTAGE (each seen red; the names are those of the tests):
//   machines/copies.js        makingLost left out → "… whose machine is removed …" (its task runs on the server); without notMade in it → "an agent that waits …";
//                             removeCopy does not ask for `begins` → "the copy that failed …"
//   machines/routes.js        `wake` of the way out not read in `forget` → "an agent that waits …"
//   machines/gate.js          without `away` → "a job whose copy waits …"
//   scheduled/notification.js beginsIn not asked → the same
import assert from "node:assert/strict";
import test from "node:test";
import { T } from "../electron/server/i18n.js";
import { getMonitorEvents } from "../electron/server/services.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { commit, newRepo, withProject } from "./machine-code-bench.mjs";

const users = (id) => store.listMessages(id).filter((m) => m.role === "user");
const say = (b, text, id = b.here.id) => b.call("POST", `/api/chats/${id}/message`, { text });
const child = async (b) => { const r = await b.ask("POST", `/api/chats/${b.here.id}/child-chats`, { task: "Build the app", machine: "MacBook" }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.chat; };
const removeMachine = (b) => b.ask("PUT", "/api/machines/known", { machines: [{ id: MACHINE, state: "removed" }] });
const place = (b, id, body) => b.ask("POST", `/api/chats/${id}/place`, body);
const setUp = async (b) => {
  const { provider, model, projectId } = b.now();
  const r = await b.ask("POST", `/api/workspaces/${b.ws.id}/scheduled`, { instructions: "Build the app", name: "Nightly", cadence: "daily", plan: { clockTime: "03:00" }, timeZone: "UTC", permissionMode: "bypassPermissions", provider, model, projectId, machine: MACHINE });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body;
};
const run = (b, job) => b.ask("POST", `/api/workspaces/${b.ws.id}/scheduled/${job.id}/run`, {});
const notices = (chatId) => getMonitorEvents(0).filter((n) => n.kind === "schedule" && n.chatId === chatId);
/** Opens every gate of the server until nothing runs. */
const drain = (b) => waitForTruthy(async () => { for (const { n } of b.server.orders()) b.server.open(n); return (await b.call("GET", "/api/runs/active")).runs === 0; }, "nothing runs");

for (const provider of ["claude", "codex"]) test(`${provider}: a child whose machine is removed while its copy is made does not begin on the server, and its parent hears it`, () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  b.wire.hold();
  try {
    const { id } = await child(b);
    await waitForTruthy(() => store.getPendingResume(id), "its task waits");
    assert.equal((await removeMachine(b)).status, 200);
    const told = await waitForTruthy(() => users(b.here.id)[0], "its parent hears it");
    assert.match(told.text, /MacBook/);
    await b.server.reached(1);
    await drain(b);
    await say(b, "And now?", id);
    const refused = store.listMessages(id).at(-1).text;
    assert.ok(refused.includes("MacBook") && !refused.includes("?:"), refused);
    await drain(b);
    assert.ok(b.server.orders().every((o) => o.text.includes("<cbase-message")), "only its parent works, as long as nobody says so");
    const { copies } = await b.call("GET", "/api/machines/copies");
    assert.deepEqual(copies.map((c) => [c.chatId, c.state, c.begins, c.machineName, c.machineId]), [[id, "error", true, "MacBook", ""]]);
    assert.equal((await place(b, id, { place: "server" })).status, 200);
    await say(b, "Then here", id);
    await waitForTruthy(() => b.server.orders().find((o) => o.text.includes("Then here")), "it works here");
    await drain(b);
    assert.deepEqual(store.listMachineCopies({ chatId: id }), []);
  } finally { b.wire.flow(); }
}, { provider, both: true }));

test("a job whose machine is removed before its copy stands does not run on the server; its occurrence ends with a notice", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  b.wire.hold();
  try {
    const { job, chat } = await setUp(b);
    await removeMachine(b);
    assert.equal((await run(b, job)).status, 201);
    await waitForTruthy(() => store.listScheduledRuns(job.id, { limit: 1 })[0]?.status === "error", "the occurrence ended");
    assert.match(notices(chat.id)[0].body, /MacBook/);
    assert.equal(b.server.orders().length, 0);
  } finally { b.wire.flow(); }
}, { both: true }));

test("an agent that waits to be woken elsewhere is woken where its chat is when the machine is removed", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  const move = (machine) => `USE-TOOLS ${JSON.stringify([{ server: "cbase", tool: "cbase_machine", args: { action: "move", machine } }])}`;
  b.wire.hold();
  try {
    await say(b, `Build it there\n${move("macbook")}`);
    await b.server.reached(1);
    b.server.open(1);
    await b.over();
    await removeMachine(b);
    await b.server.reached(2);
    assert.match(b.server.orders()[1].text, /MacBook/);
    b.server.open(2);
    await b.over();
  } finally { b.wire.flow(); }
}, { both: true }));

test("an agent on its way back is woken on the server when its machine is removed", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  await b.go();
  const { copy, dir } = await b.ready();
  await say(b, "Work");
  await b.reached(1);
  commit(dir, "a.txt", "2\n");
  assert.equal((await b.ask("POST", `/api/chats/${b.here.id}/agent-machine`, { action: "move", machine: "server" })).body.state, "afterTurn");
  assert.equal(store.getMachineCopy(copy.id).about.leaving[b.here.id].wake, true);
  await removeMachine(b);
  await b.server.reached(1);
  const [order] = b.server.orders();
  assert.ok(order.text.includes("was removed from cbase") && order.text.includes("<task-id>place</task-id>"), order.text);
  assert.equal(b.now().instance ?? null, null);
  b.server.open(1);
  await b.over();
}, { both: true }));

test("a job whose copy waits for its machine says so when it is due, and runs there when the machine is back", () => withProject(async (b) => {
  newRepo(b.project, { "a.txt": "1\n" });
  b.wire.hold(); // the copy cannot stand before the machine is away
  const { job, chat } = await setUp(b);
  b.wire.cut();
  await waitForTruthy(async () => (await b.call("GET", "/api/machines")).machines[0].connected === false, "the machine is away");
  assert.equal((await run(b, job)).status, 201);
  await waitForTruthy(() => store.getPendingResume(chat.id)?.reason === "machine", "it waits");
  assert.equal((await run(b, job)).status, 201);
  assert.deepEqual(notices(chat.id).map((n) => n.title), [T`Run waits: ${"Nightly"}`]);
  b.wire.mend();
  await b.reached(1);
  b.open(1);
  await b.reached(2);
  b.open(2);
  await waitForTruthy(() => store.openScheduledRuns(job.id).length === 0, "both ran");
}));

test("the copy that failed is not dismissed over the head of the chat that is to begin in it: only another place takes it away", () => withProject(async (b) => {
  const { id } = await child(b); // the project has no repository
  const failed = await waitForTruthy(() => store.listMachineCopies({ chatId: id }).find((c) => c.state === "error"), "it failed");
  await b.server.reached(1);
  await drain(b);
  const no = await b.ask("DELETE", `/api/machines/copies/${failed.id}`, {});
  assert.deepEqual([no.status, no.body.code], [409, "COPY_IN_USE"], JSON.stringify(no.body));
  await say(b, "And now?", id);
  await drain(b);
  assert.equal(b.server.orders().some((o) => o.text.includes("And now?")), false);
  assert.equal((await place(b, id, { place: "server" })).status, 200);
  assert.deepEqual(store.listMachineCopies({ chatId: id }), []);
  await say(b, "Then here", id);
  await waitForTruthy(() => b.server.orders().find((o) => o.text.includes("Then here")), "it works here");
  await drain(b);
}, { both: true }));
