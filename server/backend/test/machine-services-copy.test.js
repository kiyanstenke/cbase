// The services in a real copy of a project on a connected machine: what of them ends when its chat goes back or is deleted, and that the data of a copy
// is only given up by a person who says so (machines/copies.js with services.js; the machine takes containers and volumes down itself).
//
// SABOTAGE (each seen red)
//   machines/copies.js     `leftIn` without `dataIn` → "a chat that goes back …"; NOT_FETCHED without `services.end` → "the deletion of its chat …"
//   machines/place.js      no `chatLeft` → "a chat that goes back …" · machines/services.js  `stopping` not looked at → the same
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import * as store from "../electron/server/store.js";
import { DOCKER_MS } from "../electron/server/machines/docker-there.js";
import { WATCH } from "../electron/server/machines/service-ports.js";
import { getMonitorEvents } from "../electron/server/services.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { dockerHere } from "./fake-machine-docker.mjs";
import { PROJECT, withProject } from "./machine-code-bench.mjs";

Object.assign(WATCH, { everyMs: 20, laterMs: 40 });
Object.assign(DOCKER_MS, { look: 3_600_000, stop: 3_600_000 }); // how long something takes says only how busy this computer is
const COMPOSE = JSON.stringify({ services: {
  web: { image: "shop-web", depends_on: { db: { condition: "service_started" } } },
  db: { image: "postgres:16", environment: { POSTGRES_PASSWORD: "placeholder" }, volumes: [{ type: "volume", source: "dbdata", target: "/var/lib/postgresql/data", volume: {} }] },
}, volumes: { dbdata: {} } });

/** A copy with a service that runs, and its database that began empty. */
async function running(run, o) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-dockers-")));
  const [here, there] = [dockerHere(path.join(dir, "here")), dockerHere(path.join(dir, "there"))];
  const before = process.env.PATH;
  process.env.PATH = `${here.bin}:${before}`;
  try {
    await withProject(async (b) => {
      const { copy, dir: folder } = await b.copied({ "compose.yaml": COMPOSE });
      const web = store.addProjectService(PROJECT, { name: "web", kind: "web", port: null, container: "", tech: "", dir: "", description: "", startCommand: "docker compose up web" });
      const runs = () => there.state().containers.filter((c) => c.running).map((c) => c.service).sort();
      await b.ask("POST", `/api/projects/${PROJECT}/services/${web.id}/start?instance=${PROJECT}/machine-${copy.id}`, { mode: "simple" });
      const data = `/api/chats/${b.here.id}/machine/data`;
      await waitForTruthy(async () => (await b.ask("GET", data)).body.waits, "the question about the data");
      assert.equal((await b.ask("POST", data, { services: [{ id: "db", way: "empty" }] })).status, 202);
      await waitForTruthy(() => runs().length === 2, "both run");
      await run({ ...b, copy, folder, web, there, runs, remove: (body = {}) => b.ask("DELETE", `/api/machines/copies/${copy.id}`, body) });
    }, { bin: there.bin, ...o });
  } finally {
    process.env.PATH = before;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const volumes = (b) => Object.keys(b.there.state().volumes);
const told = () => getMonitorEvents(0).filter((e) => e.kind === "down").length;

for (const provider of ["claude", "codex"]) test(`${provider}: a chat that goes back ends what runs there; its database stays until a person gives it up, and then goes with its volume`, () => running(async (b) => {
  const news = told();
  const back = await b.back();
  assert.equal(back.status, 200, JSON.stringify(back.body));
  await waitForTruthy(() => b.runs().length === 0, "nothing runs there any more");
  assert.deepEqual(volumes(b), [`cbase-${b.copy.id}_dbdata`]);
  assert.equal(store.getMachineCopy(b.copy.id).state, "ready");
  const asked = await b.remove();
  assert.deepEqual([asked.status, asked.body.code, asked.body.left], [409, "NOT_FETCHED", [{ kind: "data", name: "db" }]]);
  assert.equal((await b.remove({ force: true })).status, 200);
  assert.deepEqual([b.there.state().containers, volumes(b), fs.existsSync(b.folder), store.listMachineServices(b.copy.id)], [[], [], false, []]);
  assert.equal(told(), news, "nobody is told that what was ended has ended");
}, { provider }));

test("the deletion of its chat ends what runs there, and the database stays", () => running(async (b) => {
  assert.equal((await b.ask("DELETE", `/api/chats/${b.here.id}`)).status, 200);
  await waitForTruthy(() => b.runs().length === 0, "nothing runs there any more");
  assert.deepEqual(volumes(b), [`cbase-${b.copy.id}_dbdata`]);
}));
