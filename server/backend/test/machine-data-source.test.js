// The data of a project's databases on a connected machine: which database of the server is meant, what comes along beside its tables, and what a person can still
// decide afterwards. The way itself: machine-data.test.js; what ends it in the middle: machine-data-ended.test.js; what breaks off: machine-data-broken.test.js.
//
// SABOTAGE (each seen red; the names are those of the tests)
//   machines/data.js       no `stopServices` after the copy → "when the start fails …"; `meant` takes the first, or one of several → "of several databases …";
//                          the container not stopped again → "a database that never answers …"; no `askAgain`, no question to `asked.user` → "a person decides
//                          anew …"
//   machines/postgres.js   no `copyRoles`, or no `EMPTY` before the restore → "users come along …"; `READY` without an end → "a database that never answers …"
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { DATA_LIMITS } from "../electron/server/machines/data.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { ALL, DB, ROWS, WEB_PORT, database, kept, shop, withServices } from "./machine-services-bench.mjs";

const nothing = (b) => b.there.state().containers.length === 0 && Object.keys(b.there.state().volumes).length === 0;

test("when the start fails after its data is there, no database goes on running for it", () => withServices(async (b) => {
  const web = shop(b);
  await b.start(web, { mode: "simple", chatId: b.chat.id });
  await b.asks();
  const stranger = http.createServer((_q, s) => s.end());
  await new Promise((done) => stranger.listen(WEB_PORT, "127.0.0.1", done));
  try {
    await b.data({ services: ALL });
    await waitForTruthy(async () => (await b.messages()).some((m) => /was not started: /.test(m.text || "")), "the agent hears that the start failed");
  } finally { await new Promise((done) => stranger.close(done)); }
  assert.deepEqual(b.there.state().containers.map((c) => [c.service, c.running]), [["db", false]]);
  assert.deepEqual([database(b).shop.rows, kept(b)["data:db"]], [ROWS, ["there", "copied"]]);
  assert.equal((await b.start(web)).body.waits, undefined, "it is there for the next start");
}));

test("users come along by name and open sessions are no obstacle; the card and the agent say what is missing", () => withServices(async (b) => {
  const web = shop(b, { roles: ["web_user"], more: { policies: ["web_user"] } });
  b.there.set({ sessions: ["shop"] }); // such as the worker of an extension
  await b.start(web, { mode: "simple", chatId: b.chat.id });
  assert.deepEqual((await b.asks()).services.map((s) => s.roles), [["web_user"], []]);
  await b.data({ services: ALL });
  const { error } = await waitForTruthy(async () => { const r = await b.data(); return r.status === 404 ? {} : r.body.error && r.body; }, "it is over");
  assert.deepEqual([error, database(b)?.shop.rows], [undefined, ROWS]);
  await waitForTruthy(async () => (await b.messages()).some((m) => /its database users web_user exist here too, without their passwords and without rights/.test(m.text || "")), "the agent is told");
}));

test("of several databases of one name the one from the same folder is meant; when it stays open, none is copied", () => withServices(async (b) => {
  const at = (dir, rows) => b.here.runs({ project: dir.replace("/", "-"), service: "db", root: path.join(b.project, dir), env: DB.environment.POSTGRES_USER ? { POSTGRES_USER: "app" } : {}, dbs: { shop: { size: rows.length, rows } } });
  at("legacy", ["old", "older", "oldest"]);
  at("infra", ["right"]);
  fs.mkdirSync(path.join(b.folder, "infra"));
  for (const dir of ["", "infra"]) fs.writeFileSync(path.join(b.folder, dir, "compose.yaml"), JSON.stringify({ services: { db: { ...DB, environment: { POSTGRES_USER: "app" } } }, volumes: { dbdata: {} } }));
  for (const [fields, name] of [[{ dir: "infra", startCommand: "docker compose up db" }, "by its folder"], [{ startCommand: "docker compose -f infra/compose.yaml up db" }, "by its file"]]) {
    await b.start(b.service({ name, ...fields }));
    assert.deepEqual((await b.asks()).services.map((s) => [s.copies, s.bytes]), [["dump", 1]], name);
    await b.data({ cancel: true });
  }
  await b.start(b.service({ name: "open", startCommand: "docker compose up db" }));
  const q = await b.asks();
  assert.equal(q.services[0].copies, "none");
  assert.match(q.error, /legacy[^]*infra/);
}));

test("a database that never answers holds up neither the card nor the copying, and is stopped again", () => withServices(async (b) => {
  DATA_LIMITS.source = 2;
  try {
    const web = shop(b, { running: false });
    b.here.set({ never: true });
    await b.start(web);
    assert.equal((await b.asks()).services[0].bytes, null);
    await b.data({ services: ALL });
    const q = await waitForTruthy(async () => { const r = (await b.data()).body; return r.error && r; }, "the reason");
    assert.match(q.error, /127\.0\.0\.1/);
    await waitForTruthy(() => !b.here.state().containers.some((c) => c.project === "shop" && c.running), "it stands again");
    assert.ok(nothing(b));
  } finally { DATA_LIMITS.source = 60; }
}));

test("a person decides anew about data that is there, and not while a service uses it", () => withServices(async (b) => {
  const web = shop(b);
  await b.start(web);
  await b.asks();
  await b.data({ services: ["db", "cache"].map((id) => ({ id, way: "empty" })) });
  await b.until(web, (s) => s.running, "it runs with an empty one");
  assert.equal((await b.state(web)).data, false);
  assert.equal((await b.data({ ask: web.id })).status, 202);
  await b.asks();
  const replace = { services: [{ id: "db", way: "copy", replace: true }] };
  const refused = await b.data(replace);
  assert.deepEqual([refused.status, refused.body.code], [409, "DATA_IN_USE"]);
  await b.stop(web);
  assert.equal((await b.state(web)).data, true, "the button is there");
  assert.equal((await b.data(replace)).status, 202);
  await b.until(web, (s) => s.running, "with the data of the server");
  assert.deepEqual(database(b).shop.rows, ROWS);
  assert.deepEqual(kept(b), { "data:cache": ["there", "empty"], "data:db": ["there", "copied"] });
  for (const id of [b.service({ name: "plain", startCommand: "docker compose up cache" }).id, "no-such"]) if (id === "no-such") assert.equal((await b.data({ ask: id })).status, 404);
}));
