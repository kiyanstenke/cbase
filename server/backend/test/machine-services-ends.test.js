// The services in a folder on a connected machine when something goes on that nobody named: a command that calls Compose itself, a stop without a connection, a
// container that was brought along, a cbase on the machine that begins anew, a port that opens late. Nothing goes on running that nobody sees.
//
// SABOTAGE (each seen red; the names are those of the tests)
//   machines/services.js       `composeName` left out of a start, `broughtBy` without result, `handedOn` without `launch` or without `stopContainers`, the ids or `before`
//                              not kept in the `run:` row → "a command that calls Compose …"; a signal sent without a connection → "a stop without a connection
//                              reaches …"; every error of Docker taken for one that is off, or none → "a stop that Docker refuses …"; `gone` not asked in `runner` → "what was
//                              brought along …"; `claimed` empty → "a stop without a connection reaches …"; `lost` without `startAgain`, or without counting →
//                              "when cbase on the machine begins anew …"; no look at the chats in `launch` → "a start whose chat …"; `endContainers` left out of
//                              `endServices` → "what somebody began by hand …"
//   machines/copies.js         `endWith` without a look at the other chats; machines/place.js `ended` not handed on; services.js `names` of every row → "the agent whose chat …"
//   machines/service-ports.js  no rounds after the first port, `own` not asked, or the key not sent → "a port that opens late …"
//   machines/docker-there.js   `purpose: "secret"` left out → "the values of a project …"; `linksOut` empty → "a link in the folder …"; `inCopy` for every folder →
//                              "a command that calls Compose …"
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { operate } from "../electron/server/machines/channel.js";
import { chatLeft } from "../electron/server/machines/copies.js";
import { LOSSES } from "../electron/server/machines/services.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE, PROJECT, freePort, own, port, vol, withServices } from "./machine-services-bench.mjs";

const running = (b) => b.there.state().containers.filter((c) => c.running).map((c) => c.service).sort();
const answers = (n) => fetch(`http://127.0.0.1:${n}/`, { headers: { Connection: "close" } }).then((r) => r.text(), () => null);
const SERVER = (n) => `node -e 'require("http").createServer((q,r)=>r.end("hello")).listen(${n},"127.0.0.1",()=>console.log("up"))'`;
const script = (b, name, text) => fs.writeFileSync(path.join(b.folder, name), text);
const [WEB_PORT, CACHE_PORT] = [await freePort(), await freePort()];
const WEB = { image: "shop/web:1", ports: [port(WEB_PORT)], depends_on: { cache: { condition: "service_started", required: true } } };
const CACHE = { image: "memcached:1", ports: [port(CACHE_PORT)] };
/** Its cbase looks at itself, as it does every few minutes. */
const looks = () => operate(MACHINE, "checks", {});

test("a command that calls Compose itself gets the name of the copy, and what it brought along belongs to it", () => withServices(async (b) => {
  b.compose({ web: { ...WEB, volumes: [vol("uploads", "/uploads")] }, cache: CACHE }, { name: "shop", volumes: { uploads: {} } });
  b.there.runs({ project: "shop", service: "web", root: "/elsewhere/shop" }); // the checkout of the person, under the name the file says
  b.there.runs({ project: own(b), service: "earlier", root: b.folder }); // and what somebody began in the folder before
  script(b, "up.sh", "docker compose up -d web && echo handed on");
  const web = b.service({ name: "web", port: WEB_PORT, startCommand: "sh up.sh" });
  const theirs = () => b.there.state().containers.filter((c) => c.dir === "/elsewhere/shop" || c.service === "earlier").every((c) => c.running);
  const mine = () => b.there.state().containers.filter((c) => c.running && c.project === own(b) && c.service !== "earlier").map((c) => c.service).sort();
  await b.start(web, { mode: "simple", chatId: b.chat.id });
  await waitForTruthy(async () => (await b.log(web)).includes("its containers go on"), "the command has handed its work on");
  assert.deepEqual([mine(), theirs()], [["cache", "web"], true]);
  const s = await b.until(web, (x) => x.exposed.length === 2, "Docker says what others can reach");
  assert.deepEqual([s.running, s.address, s.exposed.map((x) => x.port).sort()], [true, `localhost:${WEB_PORT}`, [WEB_PORT, CACHE_PORT].sort()]);
  assert.ok(b.notices().some((t) => t.includes(String(WEB_PORT))));
  assert.ok(b.rows().some((r) => r.serviceId === "data:volume uploads" && r.data), "its volume holds the copy until a person gives it up");
  assert.equal((await b.start(web)).body.code, "SERVICE_RUNNING");
  await b.renewed();
  await b.until(web, (x) => !x.away && x.running, "a new server knows it");
  assert.deepEqual((await b.stop(web)).body, { killed: 1, stopped: true });
  assert.deepEqual([mine(), theirs(), (await b.state(web)).running], [[], true, false]);

  // In the foreground, where the end of the command alone leaves them running.
  script(b, "up.sh", "docker compose up web");
  await b.start(web);
  await waitForTruthy(() => mine().length === 2, "both again");
  await b.stop(web);
  assert.deepEqual([mine(), theirs()], [[], true]);
  // The same when a server that has not begun it is asked to stop it, and the machine is away.
  await b.start(web);
  await waitForTruthy(() => JSON.parse(b.rows().find((r) => r.serviceId === `run:${web.id}`)?.state || "{}").brought?.length === 2, "both are noted");
  b.wire.cut();
  await b.restart();
  assert.equal((await b.stop(web)).body.stopped, false);
  b.wire.mend();
  await b.until(web, (x) => !x.running, "it ends at the next contact");
  assert.deepEqual([mine(), theirs()], [[], true]);
  // One that fails takes along what it had begun.
  script(b, "up.sh", "docker compose up -d web; exit 3");
  await b.start(web);
  await b.until(web, (x) => !x.running, "it failed");
  assert.deepEqual([mine(), theirs()], [[], true]);
  const starts = b.machine.frames().filter((f) => f.t === "start");
  assert.ok(starts.some((f) => f.purpose !== "service") && starts.every((f) => (f.purpose === "service") === Boolean(f.env?.COMPOSE_PROJECT_NAME) || f.args?.includes("wait") || f.program === "node"), "in a folder of the person nothing else gets it");
}));

test("a stop without a connection reaches the containers at the next contact, and only those nobody else uses", () => withServices(async (b) => {
  b.compose({ web: WEB, cache: CACHE, api: { image: "shop/api:1", depends_on: { cache: { condition: "service_started", required: true } } } });
  const [web, api] = ["web", "api"].map((name) => b.service({ name, startCommand: `docker compose up ${name}` }));
  for (const s of [web, api]) { await b.start(s); await waitForTruthy(async () => (await b.log(s)).includes(`${s.name} is ready`), s.name); }
  for (const again of [false, true]) {
    b.wire.cut();
    await b.until(web, (s) => s.away, "the machine is away");
    assert.equal((await b.stop(web)).body.stopped, false);
    assert.equal((await b.state(web)).running, true, "it is not said to have ended before it has");
    if (again) await b.restart();
    b.wire.mend();
    await b.until(web, (s) => !s.running, "it ends at the next contact");
    assert.deepEqual(running(b), ["api", "cache"]);
    if (!again) { await b.start(web); await waitForTruthy(() => running(b).includes("web"), "once more"); }
  }
  assert.deepEqual([(await b.stop(api)).body.stopped, running(b), b.notices()], [true, [], []]);
}));

test("a stop that Docker refuses is no stop: it is said, it can be pressed again, and Docker switched off is one", () => withServices(async (b) => {
  b.compose({ web: WEB, cache: CACHE });
  const web = b.service({ name: "web", startCommand: "docker compose up web" });
  await b.start(web);
  await waitForTruthy(() => running(b).length === 2, "both");
  b.there.set({ stopFails: true });
  const r = await b.stop(web);
  assert.deepEqual([r.body.stopped, (await b.state(web)).running], [false, true]);
  assert.match(r.body.error, /cannot stop container/);
  b.there.set({ stopFails: false });
  assert.deepEqual([(await b.stop(web)).body.stopped, running(b), (await b.state(web)).running], [true, [], false]);
  await b.start(web);
  await waitForTruthy(() => running(b).length === 2, "both again");
  b.there.set({ off: true });
  assert.deepEqual([(await b.stop(web)).body.stopped, (await b.state(web)).running], [true, false], "without Docker nothing runs in it");
}));

test("what was brought along and stopped, or has ended by itself, is not running and starts again on its own", () => withServices(async (b) => {
  b.compose({ web: WEB, cache: CACHE });
  const [web, cache] = ["web", "cache"].map((name) => b.service({ name, startCommand: `docker compose up ${name}` }));
  await b.start(web);
  await waitForTruthy(() => running(b).length === 2, "both");
  assert.equal((await b.state(cache)).running, true);
  assert.equal((await b.stop(cache)).body.stopped, true);
  assert.deepEqual([(await b.state(cache)).running, (await b.state(web)).running, running(b)], [false, true, ["web"]]);
  assert.equal((await b.start(cache)).status, 202);
  await waitForTruthy(() => running(b).length === 2, "it is there again");
  assert.equal((await b.stop(cache)).body.stopped, true, "stopped by its own name, whoever else needs it");
  assert.deepEqual(running(b), ["web"]);
  await b.stop(web);
  await b.start(web);
  await waitForTruthy(() => running(b).length === 2, "both once more");
  b.there.change((s) => { s.containers.find((c) => c.service === "cache").running = false; });
  await b.until(cache, (s) => !s.running, "it has ended by itself");
}));

test("when cbase on the machine begins anew its services are started again, once; a second loss in a row is told", () => withServices(async (b) => {
  const n = await freePort();
  b.compose({ web: WEB, cache: CACHE });
  const [plain, web] = [b.service({ name: "plain", port: n, startCommand: SERVER(n) }), b.service({ name: "web", startCommand: "docker compose up web" })];
  for (const s of [plain, web]) await b.start(s);
  await waitForTruthy(async () => await answers(n) && running(b).length === 2, "both run");
  const key = () => store.machineService(b.copy.id, plain.id)?.runKey;
  const first = key();
  await b.machine.restart();
  await waitForTruthy(async () => key() && key() !== first && await answers(n) && running(b).length === 2, "both run again");
  await b.until(web, (s) => s.running, "and it is said");
  assert.deepEqual(b.notices(), []);
  await b.machine.restart();
  for (const s of [plain, web]) await b.until(s, (x) => !x.running, "not a third time");
  assert.equal(b.notices().length, 2);
  // A person who starts it begins to count anew, and so does time.
  await b.start(plain);
  await waitForTruthy(() => answers(n), "it answers");
  LOSSES.apartMs = -1;
  try {
    for (let i = 0; i < 2; i++) {
      const before = key();
      await b.machine.restart();
      await waitForTruthy(async () => key() && key() !== before && answers(n), `loss ${i} long after the start`);
    }
  } finally { LOSSES.apartMs = 600_000; }
  assert.equal(b.notices().length, 2);
}));

test("the agent whose chat leaves is told which services end with it, and nothing of that while another chat works in the folder", () => withServices(async (b) => {
  const [web] = [b.service({ name: "web", startCommand: "node -e 'setInterval(() => {}, 1000)'" }), b.service({ name: "never-begun", startCommand: "true" })];
  const second = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude", model: "claude-haiku-4-5-20251001" });
  store.updateChat(second.id, { projectId: PROJECT });
  store.updateChat(second.id, { instance: `machine-${b.copy.id}` });
  assert.equal((await b.start(web)).status, 202);
  const leaves = async (id) => { assert.equal((await b.ask("POST", `/api/chats/${id}/place`, { place: "server" })).status, 200); return store.openHints(id).map((h) => h.text ?? h).join("\n"); };
  const ends = /services of the project ends, because no other chat works in that folder: (.*?)\.(\s|$)/;
  const first = await leaves(second.id);
  assert.match(first, /now works on the server/);
  assert.doesNotMatch(first, ends);
  assert.equal((await b.state(web)).running, true);
  assert.equal(ends.exec(await leaves(b.chat.id))?.[1], "web");
  await waitForTruthy(() => !b.rows().some((r) => r.runKey), "and it has ended");
}));

test("a start whose chat has gone back meanwhile does not begin, and what somebody began by hand ends with the last chat of a copy", () => withServices(async (b) => {
  b.compose({ web: WEB, cache: CACHE });
  b.there.set({ configWaits: "config" });
  const starting = b.start(b.service({ name: "web", startCommand: "docker compose up web" }));
  await b.there.reached("config");
  store.updateChat(b.chat.id, { instance: "" });
  b.there.open("config");
  assert.equal((await starting).body.code, "MACHINE_GONE");
  assert.deepEqual([running(b), b.rows()], [[], []]);
  store.changeMachineCopy(b.copy.id, { kind: "copy" });
  for (const root of [b.folder, "/elsewhere"]) b.there.runs({ project: "by-hand", service: root === b.folder ? "db" : "other", root });
  chatLeft(b.copy.id);
  await waitForTruthy(() => running(b).length === 1, "what stands in the copy");
  assert.deepEqual(running(b), ["other"]);
  store.changeMachineCopy(b.copy.id, { kind: "folder" });
}));

test("a port that opens late, or that nobody has named, is seen; one the service only speaks of is not its own", () => withServices(async (b) => {
  const [n, late] = [await freePort(), await freePort()];
  const stranger = http.createServer((_q, s) => s.end("stranger"));
  const theirs = await new Promise((done) => stranger.listen(0, "0.0.0.0", () => done(stranger.address().port)));
  try {
    script(b, "server.js", `const http = require("http");
      console.log("database at localhost:${theirs}");
      http.createServer((q, r) => { http.createServer(() => {}).listen(${late}, "0.0.0.0", () => r.end("open")); }).listen(${n}, "127.0.0.1");`);
    const web = b.service({ name: "web", startCommand: "node server.js" });
    await b.start(web, { mode: "simple", chatId: b.chat.id });
    const s = await b.until(web, (x) => x.address, "it listens, although it never said so");
    assert.deepEqual([s.address, s.exposed], [`localhost:${n}`, []]);
    assert.equal(await answers(n), "open");
    assert.deepEqual((await b.until(web, (x) => x.exposed.length, "the second one")).exposed.map((x) => x.port), [late]);
    assert.deepEqual([(await b.state(web)).address, b.notices().length, store.openHints(b.chat.id).length], [`localhost:${n}`, 1, 1]);
  } finally { await new Promise((done) => stranger.close(done)); }
}));

test("the values of a project lie in no file there while Compose resolves its model", () => withServices(async (b) => {
  store.createProjectVar(PROJECT, { key: "SHOP_KEY", kind: "secret", value: "word-of-the-shop" });
  b.compose({ web: { ...WEB, environment: { KEY: "${SHOP_KEY}" }, depends_on: {} } });
  b.there.set({ configWaits: "config" });
  const web = b.service({ name: "web", startCommand: "docker compose up web" });
  const started = b.start(web);
  await b.there.reached("config");
  await b.start(b.service({ name: "marker", startCommand: "echo a-word-that-is-kept" }));
  await waitForTruthy(() => b.onDisk("a-word-that-is-kept").some((f) => !f.startsWith("work")), "what other programs print is");
  assert.deepEqual(b.onDisk("word-of-the-shop"), []);
  b.there.open("config");
  assert.equal((await started).status, 202);
}));

test("a link in the folder that leads out of it is refused, one that stays inside is not", () => withServices(async (b) => {
  fs.mkdirSync(path.join(b.folder, "real"));
  fs.symlinkSync(b.machine.home, path.join(b.folder, "out"));
  fs.symlinkSync("real", path.join(b.folder, "in"));
  fs.symlinkSync("../not-there-yet", path.join(b.folder, "nothing"));
  const web = (source) => ({ image: "shop/web:1", volumes: [{ type: "bind", source, target: "/src" }] });
  b.compose({ a: web("./out"), b: web("./out/chats"), c: web("./nothing"), d: web("./in"), e: web("./later/on") });
  const code = async (name) => { const r = await b.start(b.service({ name, startCommand: `docker compose up ${name}` })); return [r.status, r.body.code, r.body.outside?.length]; };
  for (const name of ["a", "b", "c"]) assert.deepEqual(await code(name), [409, "COMPOSE_OUTSIDE", 1], name);
  assert.deepEqual(running(b), []);
  for (const name of ["d", "e"]) assert.equal((await code(name))[0], 202, name);
}));

test("two copies of a project that build run each its own code", () => withServices(async (b) => {
  const other = path.join(b.machine.home, "other");
  fs.mkdirSync(other);
  const chat = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude", model: "claude-haiku-4-5-20251001" });
  const copy = store.createMachineCopy({ machineId: MACHINE, projectId: PROJECT, workspaceId: b.ws.id, chatId: chat.id, kind: "folder", root: other, caseSensitive: true, state: "ready" });
  store.updateChat(chat.id, { projectId: PROJECT });
  store.updateChat(chat.id, { instance: `machine-${copy.id}` });
  b.compose({ web: { image: "shop/web:dev", build: "." } });
  fs.copyFileSync(path.join(b.folder, "compose.yaml"), path.join(other, "compose.yaml"));
  const web = b.service({ name: "web", startCommand: "docker compose up web" }), second = `${PROJECT}/machine-${copy.id}`;
  await b.start(web);
  await b.start(web, { mode: "simple" }, second);
  await waitForTruthy(() => running(b).length === 2, "both");
  assert.deepEqual(b.there.state().containers.map((c) => c.from).sort(), [b.folder, other].sort());
  assert.equal((await b.stop(web, second)).body.stopped, true);
}));
