// The services of a project in its folder on a connected machine: a start command runs directly there, Compose in the Docker of the machine under names of its own.
//
// SABOTAGE (each seen red; the names are those of the tests)
//   machines/services.js   `takeUp` with another key → "a service outlives …"; `stopping` not noted → "a stop without a connection …"; no word in `takeUp` →
//                          "one that ends by itself …"; `missing` or `first` not looked at → "what is missing …"; no `holderOf` → "a port that another copy …";
//                          `LOCAL` not asked, or taken for all → "a server that listens …"; no `stopServices` before the stop → "with Compose …"; without
//                          `others`, or without `composedAgain` → "a stop leaves …"; `folderIn` without `absIn` → "what leads out …"; no observer → "with
//                          its project its services end at once …"; no `orphaned` → "with its project its services end there …"; quotes read → "programs …"
//   machines/routes.js     the project of the folder not compared → "an agent start …"
//   mcp/tools/services.js  no refusal for another project → "an agent there …" · mcp/visibility.js  cbase_service_start locked → the same; `waits` not said → the same
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import { portsSaid } from "../electron/server/machines/service-ports.js";
import { programsOf } from "../electron/server/machines/services.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { DB, MACHINE, PROJECT, freePort, port, vol, withServices } from "./machine-services-bench.mjs";

const SERVER = (n, address = "127.0.0.1") => `node -e 'require("http").createServer((q,r)=>r.end("hello")).listen(${n},"${address}",()=>console.log("up "+process.env.SHOP_KEY))'`;
const SAYS_WHO = (n) => `node -e 'require("http").createServer((q,r)=>r.end(String(process.pid))).listen(${n},"127.0.0.1")'`;
const answers = (n) => fetch(`http://127.0.0.1:${n}/`, { headers: { Connection: "close" } }).then((r) => r.text(), () => null);
const starts = (b) => b.machine.frames().filter((f) => f.t === "start" && f.purpose === "service");
// Of this computer, so that no program of its person has them.
const [WEB_PORT, CACHE_PORT] = [await freePort(), await freePort()];
const WEB = { image: "shop/web:1", container_name: "shop-web", restart: "always", environment: { KEY: "${SHOP_KEY}", PRICE: "$$5" }, ports: [port(WEB_PORT)], depends_on: { cache: { condition: "service_started", required: true } } };
const CACHE = { image: "memcached:1", ports: [port(CACHE_PORT, CACHE_PORT, { host_ip: "0.0.0.0" })] };

for (const provider of ["claude", "codex"]) {
  test(`${provider}: a start command runs in the folder there, with its state, its log and its address, and is stopped`, () => withServices(async (b) => {
    const n = await freePort();
    store.createProjectVar(PROJECT, { key: "SHOP_KEY", kind: "secret", value: "value-of-the-project" });
    const web = b.service({ name: "web", port: n, startCommand: `pwd; ${SERVER(n)}` });
    const r = await b.start(web);
    assert.deepEqual([r.status, r.body.mode, r.body.pid], [202, "simple", null], JSON.stringify(r.body));
    await waitForTruthy(async () => (await b.log(web)).includes("up "), "it listens");
    assert.equal(await answers(n), "hello");
    const s = await b.state(web);
    assert.deepEqual([s.running, s.address, s.machine.name, s.away, s.waits], [true, `localhost:${n}`, "Fake machine", false, null]);
    assert.equal(await b.log(web), `${b.folder}\nup value-of-the-project`);
    assert.deepEqual(starts(b).map((f) => [f.program, f.args.length, f.env.SHOP_KEY]), [["shell", 1, "value-of-the-project"]]);
    assert.equal((await b.start(web)).body.code, "SERVICE_RUNNING");
    assert.equal((await b.ask("DELETE", `/api/project-services/${web.id}`)).body.code, "SERVICE_RUNNING", "without its row nobody could end it");
    assert.deepEqual((await b.stop(web)).body, { killed: 1, stopped: true });
    assert.equal(await answers(n), null);
    assert.equal((await b.state(web)).running, false);
    assert.match(await b.log(web), /up value/, "it can still be read");
    assert.deepEqual(b.notices(), []);
  }, { provider }));
}

test("a service outlives the connection and this server, and is stopped afterwards", () => withServices(async (b) => {
  const n = await freePort();
  const web = b.service({ name: "web", port: n, startCommand: SERVER(n) });
  await b.start(web);
  await waitForTruthy(() => answers(n), "it answers");
  const { runKey } = store.machineService(b.copy.id, web.id);
  b.wire.cut();
  await b.until(web, (s) => s.away, "the machine is away");
  assert.equal((await b.state(web)).running, true);
  await b.restart();
  assert.deepEqual([(await b.state(web)).running, await b.log(web)], [true, ""], "before the machine is back the row says so");
  b.wire.mend();
  await waitForTruthy(async () => (await b.log(web)).includes("up "), "its output is read again, from before the restart");
  assert.equal(await answers(n), "hello");
  assert.equal(store.machineService(b.copy.id, web.id).runKey, runKey);
  assert.equal(new Set(starts(b).map((f) => f.key)).size, 1);
  assert.deepEqual((await b.stop(web)).body, { killed: 1, stopped: true });
  assert.equal(await answers(n), null);
  assert.equal((await b.state(web)).running, false);
  assert.deepEqual(b.notices(), []);
}));

test("a stop without a connection takes effect at the next contact, also after a restart of this server", () => withServices(async (b) => {
  const [n, k] = [await freePort(), await freePort()];
  const [web, api] = [b.service({ name: "web", port: n, startCommand: SERVER(n) }), b.service({ name: "api", port: k, startCommand: SERVER(k) })];
  for (const s of [web, api]) assert.equal((await b.start(s)).status, 202);
  await waitForTruthy(async () => await answers(n) && await answers(k), "both answer");
  b.wire.cut();
  await b.until(web, (s) => s.away, "the machine is away");
  const r = await b.stop(web);
  assert.equal(r.body.stopped, false);
  assert.match(r.body.error, /Fake machine/);
  await b.restart();
  assert.equal((await b.stop(api)).body.stopped, false);
  assert.equal(await answers(k), "hello");
  b.wire.mend();
  await waitForTruthy(async () => await answers(k) === null, "the one stopped after the restart");
}));

test("one that ends by itself is told with its last words, one that ended while nobody listened too", () => withServices(async (b) => {
  const broken = b.service({ name: "broken", startCommand: "echo no database; exit 3" });
  await b.start(broken);
  await waitForTruthy(() => b.notices().length, "the bell");
  assert.match(b.notices()[0], /^broken.*Fake machine[^]*3[^]*no database$/);
  assert.equal((await b.state(broken)).running, false);
  const n = await freePort();
  const web = b.service({ name: "web", port: n, startCommand: SAYS_WHO(n) });
  await b.start(web);
  const pid = await waitForTruthy(() => answers(n), "it answers");
  b.wire.cut();
  process.kill(Number(pid), "SIGKILL");
  await waitForTruthy(async () => await answers(n) === null, "it has ended");
  await b.restart();
  b.wire.mend();
  await b.until(web, (s) => !s.running, "the row is right again");
  assert.equal(b.notices().length, 2);
  assert.match(b.notices().at(-1), /^web/);
  assert.equal(await answers(n), null, "nobody starts again what ended by itself");
}));

test("cbase there has lost its notes, and the old one still holds the port: it cannot begin again, and that is told", () => withServices(async (b) => {
  const n = await freePort();
  const web = b.service({ name: "web", port: n, startCommand: SAYS_WHO(n) });
  await b.start(web);
  const pid = await waitForTruthy(() => answers(n), "it answers");
  try {
    b.wire.cut();
    await b.machine.wiped();
    await b.restart();
    b.wire.mend();
    await b.until(web, (s) => !s.running, "the row is right again");
    assert.deepEqual([b.notices().length, starts(b).length, await answers(n)], [1, 1, pid]);
    assert.match(b.notices()[0], /^web/);
  } finally { process.kill(Number(pid), "SIGKILL"); } // no service knows it any more
}));

test("what is missing is said before anything starts, and a taken port names who has it", () => withServices(async (b) => {
  const missing = b.service({ name: "a", startCommand: "cd . && X=1 no-such-program --port 1 | also-missing && echo done" });
  let r = await b.start(missing);
  assert.deepEqual([r.status, r.body.code, r.body.missing], [409, "MACHINE_NEEDS", ["no-such-program", "also-missing"]]);
  assert.match(r.body.error, /no-such-program, also-missing/);

  const stranger = http.createServer((_q, s) => s.end("stranger"));
  const n = await new Promise((done) => stranger.listen(0, "127.0.0.1", () => done(stranger.address().port)));
  try {
    r = await b.start(b.service({ name: "b", port: n, startCommand: SERVER(n) }));
    assert.deepEqual([r.status, r.body.code, r.body.port, r.body.by], [409, "PORT_OCCUPIED", n, undefined]);
    assert.ok(r.body.program.length > 0 && r.body.error.includes(r.body.program), r.body.error);
  } finally { await new Promise((done) => stranger.close(done)); }
  b.compose({ web: WEB, cache: CACHE });
  const web = b.service({ name: "web", startCommand: "docker compose up -d web" });
  b.there.set({ off: true });
  r = await b.start(web);
  assert.deepEqual([r.body.code, r.body.missing], ["MACHINE_NEEDS", ["Docker"]]);
  b.there.set({ off: false, images: { "memcached:1": ["linux/s390x"], "shop/web:1": ["linux/amd64"] } });
  r = await b.start(web);
  assert.deepEqual([r.body.code, r.body.missing], ["IMAGE_ARCH", ["memcached:1"]]);
  assert.match(r.body.error, /linux\/arm64/);
  assert.deepEqual([starts(b).length, b.there.state().containers.length], [0, 0]);
  b.there.set({ images: { "shop/web:1": ["linux/amd64"] } });
  r = await b.start(web);
  assert.deepEqual([r.status, r.body.translated], [202, ["shop/web:1"]]);
}));

test("a port that another copy holds names that copy, and is free once its service is stopped there", () => withServices(async (b) => {
  const n = await freePort();
  const web = b.service({ name: "web", port: n, startCommand: SERVER(n) });
  await b.start(web);
  await waitForTruthy(() => answers(n), "it answers");
  const chat = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, provider: "claude", model: "claude-haiku-4-5-20251001" });
  const other = path.join(b.machine.home, "other");
  fs.mkdirSync(other);
  const copy = store.createMachineCopy({ machineId: MACHINE, projectId: PROJECT, workspaceId: b.ws.id, chatId: chat.id, kind: "folder", root: other, caseSensitive: true, state: "ready" });
  store.updateChat(chat.id, { projectId: PROJECT });
  store.updateChat(chat.id, { instance: `machine-${copy.id}` });
  const second = `${PROJECT}/machine-${copy.id}`;
  const r = await b.start(web, { mode: "simple" }, second);
  assert.deepEqual([r.status, r.body.code, r.body.by?.instance, r.body.by?.service, r.body.by?.chatId], [409, "PORT_OCCUPIED", b.instance, "web", b.chat.id], JSON.stringify(r.body));
  assert.equal((await b.stop(web, r.body.by.instance)).body.stopped, true);
  assert.equal((await b.start(web, { mode: "simple" }, second)).status, 202);
  await waitForTruthy(() => answers(n), "the other one answers");
  assert.equal((await b.stop(web, second)).body.stopped, true);
}));

test("a server that listens on all addresses is named, one that listens here only is not", () => withServices(async (b) => {
  const [n, k] = [await freePort(), await freePort()];
  const [open, own] = [b.service({ name: "open", port: n, startCommand: SERVER(n, "0.0.0.0") }), b.service({ name: "own", startCommand: `echo listening on http://localhost:${k}/; ${SERVER(k)}` })];
  await b.start(own);
  assert.equal((await b.until(own, (s) => s.address, "its port is found in what it says")).address, `localhost:${k}`);
  await b.start(open, { mode: "simple", chatId: b.chat.id });
  const s = await b.until(open, (x) => x.exposed.length, "it is seen");
  assert.equal(s.exposed[0].port, n);
  assert.deepEqual((await b.state(own)).exposed, []);
  assert.deepEqual(b.notices().map((t) => t.includes(`(${n})`)), [true]);
  assert.deepEqual(store.openHints(b.chat.id).map((h) => h.source), ["machine-service"]);
}));

// ── Compose ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("with Compose everything belongs to the copy: names, volumes, ports of this machine only; no value is written there", () => withServices(async (b) => {
  store.createProjectVar(PROJECT, { key: "SHOP_KEY", kind: "secret", value: "pa$$word-of-the-shop" });
  b.compose({ web: { ...WEB, volumes: [vol("uploads", "/app/node_modules"), { type: "bind", source: "./src", target: "/src" }] }, cache: CACHE, tool: { image: "tool:1", network_mode: "host", profiles: ["tools"] } }, { name: "shop", volumes: { uploads: { name: "shop_uploads" } } });
  const [web, cache] = [b.service({ name: "web", port: WEB_PORT, startCommand: "docker compose -p shop up -d web" }), b.service({ name: "cache", port: CACHE_PORT, startCommand: "docker compose up -d cache" })];
  const r = await b.start(web);
  assert.equal(r.status, 202, JSON.stringify(r.body));
  await waitForTruthy(async () => (await b.log(web)).includes("web is ready"), "it is ready");
  const own = `cbase-${b.copy.id}`;
  assert.deepEqual(b.there.state().containers.map((c) => [c.name, c.project, c.ports, c.restart, c.dir]), [
    [`${own}-cache-1`, own, [`127.0.0.1:${CACHE_PORT}->${CACHE_PORT}`], "no", b.folder], [`${own}-web-1`, own, [`127.0.0.1:${WEB_PORT}->${WEB_PORT}`], "no", b.folder]]);
  assert.deepEqual(Object.keys(b.there.state().volumes), [`${own}_uploads`]);
  assert.deepEqual(b.there.state().containers[1].env, { KEY: "pa$$word-of-the-shop", PRICE: "$5" });
  assert.deepEqual(b.onDisk("word-of-the-shop"), [], "neither a file nor the log of the machine");
  assert.ok(!b.machine.frames().some((f) => f.args && JSON.stringify(f.args).includes("word-of-the-shop")));
  // What it brought along runs too, has its own lines, and is no second start.
  assert.deepEqual([(await b.state(cache)).running, (await b.state(cache)).address, await b.log(cache)], [true, `localhost:${CACHE_PORT}`, "cache-1  | cache is ready"]);
  assert.equal((await b.start(cache)).body.code, "SERVICE_RUNNING");
  assert.deepEqual((await b.stop(web)).body, { killed: 1, stopped: true });
  assert.deepEqual(b.there.state().containers.map((c) => c.running), [false, false], "the containers too, although the machine kills Compose after a moment");
  assert.equal((await b.state(cache)).running, false);
  assert.deepEqual(b.notices(), []);
}));

test("a stop leaves what another service still uses, and works after a restart of this server", () => withServices(async (b) => {
  b.compose({ web: WEB, cache: CACHE });
  const [web, cache] = [b.service({ name: "web", startCommand: "docker compose up web" }), b.service({ name: "cache", startCommand: "docker compose up cache" })];
  await b.start(cache);
  await waitForTruthy(async () => (await b.log(cache)).includes("is ready"), "the cache");
  await b.start(web);
  await waitForTruthy(async () => (await b.log(web)).includes("web is ready"), "the web");
  assert.equal((await b.stop(web)).body.stopped, true);
  const running = () => b.there.state().containers.filter((c) => c.running).map((c) => c.service);
  assert.deepEqual(running(), ["cache"]);
  await b.start(web);
  await waitForTruthy(() => running().includes("web"), "once more");
  await b.renewed();
  await b.until(web, (s) => !s.away && s.hasLog, "the machine is back");
  assert.deepEqual([(await b.stop(web)).body.stopped, running()], [true, ["cache"]]);
  assert.deepEqual([(await b.stop(cache)).body.stopped, running()], [true, []]);
}));

test("what leads out of the copy, or starts containers in another way, is refused by its name", () => withServices(async (b) => {
  b.compose({ a: { image: "a:1", volumes: [{ type: "bind", source: "/var/run/docker.sock", target: "/s" }, vol("theirs", "/t")], networks: { proxy: null } }, b: { image: "b:1", network_mode: "host" }, c: { image: "c:1" } },
    { volumes: { theirs: { external: true, name: "company" } }, networks: { proxy: { external: true } } });
  const code = async (startCommand) => { const r = await b.start(b.service({ name: startCommand, startCommand })); return [r.status, r.body.code, r.body.outside]; };
  assert.deepEqual(await code("docker compose up a"), [409, "COMPOSE_OUTSIDE", ["/var/run/docker.sock", "volume: company", "network: proxy"]]);
  assert.deepEqual(await code("docker compose up b"), [409, "COMPOSE_OUTSIDE", ["network_mode: host (b)"]]);
  assert.deepEqual((await code("cd ../elsewhere && docker compose up c")).slice(0, 2), [409, "COMPOSE_OUTSIDE"]);
  for (const c of ["docker run -p 80:80 a:1", "docker compose up c && docker logs c", "docker compose up $NAME"]) assert.deepEqual((await code(c)).slice(0, 2), [409, "COMPOSE_COMMAND"], c);
  assert.deepEqual((await code("docker compose up none")).slice(0, 2), [409, "COMPOSE_SERVICE"]);
  assert.deepEqual([starts(b).length, b.there.state().containers.length], [0, 0]);
}));

// ── The ends ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
test("the emergency stop and the removal of the machine end the services without a word about them", () => withServices(async (b) => {
  const n = await freePort();
  const web = b.service({ name: "web", port: n, startCommand: SERVER(n) });
  await b.start(web);
  await waitForTruthy(() => answers(n), "it answers");
  b.wire.cut();
  await b.until(web, (s) => s.away, "it is away");
  await b.known({ state: "stopped" });
  await b.until(web, (s) => !s.running, "ended here");
  assert.equal((await b.start(web)).body.code, "MACHINE_STOPPED");
  assert.deepEqual(b.notices(), []);
  await b.known();
  b.wire.mend();
  await waitForTruthy(async () => await answers(n) === null, "and there, because no row wants it any more");
  await b.known({ state: "removed" });
  assert.deepEqual([(await b.list()).length, b.rows().length, (await b.start(web)).status], [0, 0, 404]);
}));

test("with its project its services end at once where the machine is there", () => withServices(async (b) => {
  const n = await freePort();
  b.compose({ web: WEB, cache: CACHE });
  await b.start(b.service({ name: "plain", port: n, startCommand: SERVER(n) }));
  await b.start(b.service({ name: "web", startCommand: "docker compose up web" }));
  const running = () => b.there.state().containers.filter((c) => c.running).length;
  await waitForTruthy(async () => running() === 2 && await answers(n), "both run");
  store.deleteProject(b.ws.id, PROJECT);
  await waitForTruthy(async () => running() === 0 && await answers(n) === null, "all ended");
}));

test("with its project its services end there, the containers of Compose too, also when the machine comes back later", () => withServices(async (b) => {
  const n = await freePort();
  b.compose({ web: WEB, cache: CACHE });
  await b.start(b.service({ name: "plain", port: n, startCommand: SERVER(n) }));
  await b.start(b.service({ name: "web", startCommand: "docker compose up web" }));
  const running = () => b.there.state().containers.filter((c) => c.running).length;
  await waitForTruthy(async () => running() === 2 && await answers(n), "both run");
  store.updateChat(b.chat.id, { instance: "" });
  b.wire.cut();
  await b.restart();
  store.deleteProject(b.ws.id, PROJECT);
  b.wire.mend();
  await waitForTruthy(async () => running() === 0 && await answers(n) === null, "all ended");
}));

test("an agent start and a folder that is not of this project are refused", () => withServices(async (b) => {
  const web = b.service({ name: "web", startCommand: "true" });
  assert.equal((await b.start(web, { mode: "agent" })).body.code, "COPY_AGENT");
  assert.deepEqual([(await b.start(web, {}, `${PROJECT}/machine-none`)).status, (await b.start(b.service({ name: "x" }))).body.code], [404, "NO_START_COMMAND"]);
  store.addProject(b.ws.id, { id: "5a0c", name: "Other", path: path.join(b.root, "workspace"), createdAt: 1 });
  const foreign = store.addProjectService("5a0c", { name: "foreign", startCommand: "touch here" });
  assert.deepEqual([(await b.ask("POST", `/api/projects/5a0c/services/${foreign.id}/start?instance=${encodeURIComponent(b.instance)}`, {})).status, starts(b).length], [404, 0], "a service of another project");
  await b.known({ grants: [] });
  assert.equal((await b.start(web)).body.code, "MACHINE_NOT_ALLOWED");
}));

for (const provider of ["claude", "codex"]) test(`${provider}: an agent there finds, starts, reads and stops the service with its tools, and is told in its own words what is in the way`, () => withServices(async (b) => {
  const n = await freePort();
  const web = b.service({ name: "web", port: n, startCommand: SERVER(n) });
  const [away, gone] = [b.service({ name: "away", startCommand: "docker run a" }), b.service({ name: "gone", startCommand: "no-such-program" })];
  store.addProject(b.ws.id, { id: "5a0c", name: "Other", path: path.join(b.root, "workspace"), createdAt: 1 });
  const foreign = store.addProjectService("5a0c", { name: "foreign", startCommand: "touch here" });
  const use = async (order, calls) => {
    b.open(order);
    await b.send(`USE-TOOLS ${JSON.stringify(calls.map(([tool, args]) => ({ server: "cbase", tool, args })))}`);
    const all = await waitForTruthy(() => { const own = b.mcp().filter((m) => m.tool && m.n === order); return own.length === calls.length && own; }, `the answers of ${order}`);
    await b.over();
    return all.map((a) => a.text);
  };
  const [list, started, refused, missing, other] = await use(1, [["cbase_ports_list", {}], ["cbase_service_start", { id: web.id }], ["cbase_service_start", { id: away.id }], ["cbase_service_start", { id: gone.id }], ["cbase_service_start", { id: foreign.id }]]);
  assert.deepEqual(JSON.parse(list).map((s) => [s.name, s.port]), [["web", n], ["away", null], ["gone", null]]);
  assert.equal(JSON.parse(started).mode, "simple");
  assert.match(refused, /docker compose up <service>/);
  assert.match(missing, /no-such-program is missing[^]*install nothing yourself/);
  assert.match(other, /belongs to another project/);
  await waitForTruthy(() => answers(n), "it answers");
  b.compose({ db: DB }, { volumes: { dbdata: {} } });
  const db = b.service({ name: "db", startCommand: "docker compose up db" });
  const [log, again, stopped, waits] = await use(2, [["cbase_service_log", { id: web.id }], ["cbase_service_start", { id: web.id }], ["cbase_service_stop", { id: web.id }], ["cbase_service_start", { id: db.id }]]);
  assert.match(log, /up undefined/);
  assert.match(again, /already running/);
  assert.equal(JSON.parse(stopped).stopped, true);
  assert.match(waits, /Nothing has started yet: the human first decides/);
  assert.equal((await b.asks()).services[0].id, "db");
  assert.equal(await answers(n), null);
}, { provider }));

test("programs and ports are read from what is written", () => {
  assert.deepEqual(programsOf("cd app && NODE_ENV=x npm run dev | tee 'a; curl b' ; ./gradlew run && exec python3 -m http.server"), ["npm", "tee"]);
  assert.deepEqual(portsSaid("\u001b[32mLocal:\u001b[0m http://localhost:5173/\nNetwork: http://192.0.2.1:9999/\non [::]:8080 at 12:30"), [5173, 8080]);
});
