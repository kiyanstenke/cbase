// The data of a project's databases on their way to a connected machine, broken off: half a database never stays, and the question is there again.
//
// SABOTAGE (each seen red; the names are those of the tests)
//   machines/data.js       no `discard` after an error, a dump that broke off taken for a whole one → "a restore that fails …"; `settleData` without
//                          `discard` → "a server that ends in the middle …"
//   machines/services.js   no `settleData` → the same
import assert from "node:assert/strict";
import test from "node:test";
import { waitForTruthy } from "./agent-harness.mjs";
import { ALL, ROWS, database, kept, shop, withServices } from "./machine-services-bench.mjs";

test("a restore that fails, a dump that breaks off: nothing of it stays, and the card says why", () => withServices(async (b) => {
  const web = shop(b, { more: { extensions: ["vector"] } });
  await b.start(web);
  await b.asks();
  b.there.set({ extensions: { vector: false } });
  await b.data({ services: ALL });
  let q = await b.asks();
  assert.match(q.error, /vector/);
  assert.deepEqual(q.services.map((s) => s.there), [false, false]);
  assert.deepEqual([b.there.state().containers, Object.keys(b.there.state().volumes), kept(b)["data:db"]], [[], [], undefined]);
  b.there.set({ extensions: {} });
  b.here.set({ dumpBreaks: true });
  await b.data({ services: ALL });
  q = await b.asks();
  assert.match(q.error, /server closed the connection unexpectedly/);
  assert.deepEqual([b.there.state().containers, Object.keys(b.there.state().volumes), (await b.state(web)).running], [[], [], false]);
  b.here.set({ dumpBreaks: false });
  await b.data({ services: ALL });
  await b.until(web, (s) => s.running, "the third attempt");
  assert.deepEqual(database(b).shop.rows, ROWS);
}));

test("a server that ends in the middle leaves no half database: it goes at the next contact, and the question is there again", () => withServices(async (b) => {
  const web = shop(b);
  await b.start(web);
  await b.asks();
  b.here.set({ dumpWaits: "dump" });
  await b.data({ services: ALL });
  await b.here.reached("dump");
  await waitForTruthy(() => database(b)?.half, "a part has arrived");
  b.wire.cut();
  await b.restart();
  assert.equal((await b.data()).body.running, true);
  b.here.set({ dumpWaits: null });
  b.here.open("dump");
  b.wire.mend();
  const q = await b.asks();
  assert.ok(q.error.length > 0);
  assert.deepEqual([b.there.state().containers, b.there.state().volumes, b.rows().filter((r) => r.data)], [[], {}, []]);
  await b.data({ services: ALL });
  await b.until(web, (s) => s.running, "now it goes on");
  assert.deepEqual(database(b).shop.rows, ROWS);
}));

test("a lost connection alone breaks nothing", () => withServices(async (b) => {
  const web = shop(b);
  await b.start(web);
  await b.asks();
  b.here.set({ dumpWaits: "dump" });
  await b.data({ services: ALL });
  await b.here.reached("dump");
  b.wire.cut();
  await b.until(web, (s) => s.away, "it is away");
  b.here.open("dump");
  b.wire.mend();
  await b.until(web, (s) => s.running, "the service");
  assert.deepEqual(database(b).shop.rows, ROWS);
}));
