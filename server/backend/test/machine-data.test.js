// The data of a project's databases in its folder on a connected machine: a person decides before the first start, and PostgreSQL is copied from container to
// container. What happens when it breaks off: machine-data-broken.test.js.
//
// SABOTAGE (each seen red; the names are those of the tests)
//   machines/services.js   `open` not looked at → "the first start …"; no `takeDown` → "a folder with data …"
//   machines/data.js       `pg_isready` without `-h` → "the first start …"; nobody told of a cancel → "starting empty …"; `replace` not asked for → "a database that
//                          is there …"; the container not stopped again, the one of any folder taken, the disk not looked at → "a database that stands …"
//   machines/copies.js     `force` not asked for → "a folder with data …"
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { DATA_LIMITS } from "../electron/server/machines/data.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { ALL, ROWS, database, kept, own, shop, withServices } from "./machine-services-bench.mjs";

for (const provider of ["claude", "codex"]) {
  test(`${provider}: the first start waits for a person, who sees the size; then every database is there, and only then the service`, () => withServices(async (b) => {
    const web = shop(b);
    assert.equal((await b.data()).status, 404);
    const r = await b.start(web, { mode: "simple", chatId: b.chat.id });
    assert.deepEqual([r.status, r.body], [202, { mode: "simple", pid: null, waits: "data" }]);
    assert.deepEqual(await b.asks(), { waits: true, running: false, error: "", services: [{ id: "db", name: "db", copies: "dump", bytes: 5307, roles: [], there: false }, { id: "cache", name: "cache", copies: "none", bytes: null, roles: [], there: false }] });
    assert.deepEqual([(await b.state(web)).waits, (await b.state(web)).running, b.there.state().containers.length], ["data", false, 0]);
    b.there.set({ restoreWaits: "restore" });
    assert.equal((await b.data({ services: ALL })).status, 202);
    await b.there.reached("restore");
    assert.deepEqual([(await b.data()).body.running, (await b.data({ services: ALL })).body.code], [true, "DATA_RUNNING"]);
    assert.deepEqual(b.there.state().containers.map((c) => c.service), ["db"], "nothing else runs beside a database that is being filled");
    b.there.open("restore");
    await b.until(web, (s) => s.running, "the start goes on");
    assert.deepEqual(database(b), { postgres: { size: 7, rows: [] }, shop: { size: 5000, rows: ROWS }, reports: { size: 300, rows: ["a report"] } });
    await waitForTruthy(() => b.there.state().containers.length === 3, "all three");
    assert.equal(b.there.state().containers.find((c) => c.service === "db").name, `${own(b)}-db-1`);
    assert.equal((await b.data()).status, 404);
    assert.deepEqual(kept(b), { "data:cache": ["there", "empty"], "data:db": ["there", "copied"] });
    assert.deepEqual(b.onDisk("first order").filter((f) => !f.startsWith("..")), [], "the dump is on no disk");
    const told = await waitForTruthy(async () => (await b.messages()).find((m) => /db was copied from the server; cache starts empty/.test(m.text || "")), "the agent that asked is told");
    assert.match(told.text, /has been started/);
    // Once decided it is decided.
    await b.stop(web);
    assert.deepEqual((await b.start(web)).body.waits, undefined);
    assert.deepEqual(database(b).shop.rows, ROWS);
  }, { provider }));
}

test("starting empty copies nothing, and cancelling starts nothing and tells the agent that asked", () => withServices(async (b) => {
  const web = shop(b);
  await b.start(web, { mode: "simple", chatId: b.chat.id });
  await b.asks();
  assert.equal((await b.data({ services: [], cancel: true })).status, 202);
  assert.equal((await b.data()).status, 404);
  await waitForTruthy(async () => (await b.messages()).some((m) => /cancelled the start of the service "web"/.test(m.text || "")), "it is told");
  assert.deepEqual([b.there.state().containers.length, b.rows().length], [0, 0]);
  await b.start(web);
  await b.asks();
  await b.data({ services: [{ id: "db", way: "empty" }, { id: "cache", way: "empty" }] });
  await waitForTruthy(() => database(b), "it runs");
  assert.deepEqual(database(b).shop.rows, []);
  assert.ok(!b.here.calls().some((c) => JSON.stringify(c.args).includes("pg_dump")));
}));

test("a database that is there is replaced only by a person who says so, and an answer has to fit the question", () => withServices(async (b) => {
  const web = shop(b);
  const db = b.service({ name: "db", startCommand: "docker compose up db" });
  await b.start(db);
  await b.asks();
  await b.data({ services: [{ id: "db", way: "empty" }] });
  await waitForTruthy(() => database(b), "an empty one");
  b.there.change((s) => { s.volumes[`${own(b)}_dbdata`].dbs.shop.rows.push("made on the machine"); });
  await b.start(web);
  const q = await b.asks();
  assert.deepEqual(q.services.map((s) => [s.id, s.there]), [["db", true], ["cache", false]]);
  const refused = async (services) => { const r = await b.data({ services }); return [r.status, r.body.code]; };
  assert.deepEqual(await refused(ALL), [409, "DATA_THERE"]);
  assert.deepEqual(await refused([]), [400, "BODY"], "nothing is said about the cache");
  assert.deepEqual(await refused([{ id: "cache", way: "copy" }]), [400, "BODY"]);
  assert.deepEqual(await refused([{ id: "other", way: "empty" }]), [400, "BODY"]);
  await b.data({ services: [{ id: "cache", way: "empty" }] });
  await b.until(web, (s) => s.running, "the web");
  assert.deepEqual(database(b).shop.rows, ["made on the machine"]);
  for (const s of [web, db]) await b.stop(s);
  store.dropMachineServices(b.copy.id, "data:cache"); // so that it asks once more
  b.there.change((s) => { delete s.volumes[`${own(b)}_cachedata`]; s.containers = s.containers.filter((c) => c.service !== "cache"); });
  await b.start(web);
  await b.asks();
  await b.data({ services: [{ id: "db", way: "copy", replace: true }, { id: "cache", way: "empty" }] });
  await b.until(web, (s) => s.running, "with the data of the server");
  assert.deepEqual(database(b).shop.rows, ROWS);
}));

test("a database that stands on the server is started for it and stopped again; one that is not there starts empty; a full disk refuses", () => withServices(async (b) => {
  const web = shop(b, { running: false });
  await b.start(web);
  assert.equal((await b.asks()).services[0].bytes, 5307);
  const db = () => b.here.state().containers.find((c) => c.project === "shop");
  await waitForTruthy(() => !db().running, "it stands again");
  DATA_LIMITS.free = Number.MAX_SAFE_INTEGER;
  try {
    await b.data({ services: ALL });
    assert.match((await waitForTruthy(async () => { const q = (await b.data()).body; return q.error && q; }, "the error")).error, /Fake machine/);
  } finally { DATA_LIMITS.free = 0; }
  assert.deepEqual([b.there.state().containers, b.there.state().volumes, db().running], [[], {}, false]);
  await b.data({ services: [], cancel: true });
  b.here.change((s) => { s.containers = s.containers.filter((c) => c.project !== "shop"); });
  await b.start(web);
  assert.deepEqual((await b.asks()).services.map((s) => s.copies), ["none", "none"], "the one of another folder is not taken for it");
}));

test("a folder with data is given up only by a person who says so, and what stands in Docker for it goes", () => withServices(async (b) => {
  const web = shop(b);
  await b.start(web);
  await b.asks();
  await b.data({ services: ALL });
  await b.until(web, (s) => s.running, "it runs");
  store.updateChat(b.chat.id, { instance: "" });
  const r = await b.ask("DELETE", `/api/machines/copies/${b.copy.id}`, {});
  assert.deepEqual([r.status, r.body.code, r.body.left], [409, "NOT_FETCHED", [{ kind: "data", name: "cache" }, { kind: "data", name: "db" }]]);
  assert.equal((await b.ask("DELETE", `/api/machines/copies/${b.copy.id}`, { force: true })).status, 200);
  assert.deepEqual([b.there.state().containers, b.there.state().volumes, b.rows()], [[], {}, []]);
  assert.ok(fs.existsSync(path.join(b.folder, "compose.yaml")));
}));
