// The bench of the services in a folder on a connected machine: a chat of a project that works there, and two fake dockers (fake-machine-docker.mjs), `there` on the
// machine and `here` on the server. The Docker of whoever runs the tests is asked nothing. `run(b)`; b: the bench of machine-bench.mjs and
//   here, there           the dockers · project: its folder on the server · folder: the one there · instance: "<project>/machine-<copy>"
//   service(fields)       registers one → its row · compose(services, more?)  writes the Compose file there
//   start(s, body?) · stop(s) · log(s) → { status, body } · state(s): its row in GET /api/chats/:id/machine/services
//   until(s, is, what)    waits until its state is so · data(body?) → { status, body } of GET, or of POST with a body · asks(): waits for the open question
//   shop(b, { running, more })   registers the shop with its database on the server; ALL: copy that one · database(b): what stands there · kept(b): its rows
//   ask(method, path, body?) → { status, body } · notices(): the texts of the bell · rows(): machine_services
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DATA_LIMITS } from "../electron/server/machines/data.js";
import { DOCKER_MS } from "../electron/server/machines/docker-there.js";
import { WATCH } from "../electron/server/machines/service-ports.js";
import { getMonitorEvents } from "../electron/server/services.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { dockerHere } from "./fake-machine-docker.mjs";
import { MACHINE, withChatThere } from "./machine-bench.mjs";

export const PROJECT = "5a0b";
Object.assign(WATCH, { everyMs: 20, laterMs: 40 });
Object.assign(DOCKER_MS, { look: 3_600_000, stop: 3_600_000 }); // how long something takes says only how busy this computer is
DATA_LIMITS.free = 0; // not a question to the disk of whoever runs the tests

/** Outside of what a system hands out for connections: a port of those can be somebody else's by the time a service wants it. */
export async function freePort() {
  for (;;) {
    const port = 21_000 + Math.floor(Math.random() * 11_000);
    // Both addresses: beside a program that listens on 127.0.0.1 only, a Mac still lets somebody listen on all of them.
    const free = async (address) => {
      const s = net.createServer();
      const got = await new Promise((r) => { s.once("error", () => r(false)); s.listen(port, address, () => r(true)); });
      if (got) await new Promise((r) => s.close(r));
      return got;
    };
    if (await free("127.0.0.1") && await free("0.0.0.0")) return port;
  }
}
export const vol = (source, target) => ({ type: "volume", source, target, volume: {} });
export const port = (published, target = published, more = {}) => ({ target, published: String(published), protocol: "tcp", ...more });
export const DB = { image: "postgres:16", environment: { POSTGRES_DB: "shop", POSTGRES_USER: "app", POSTGRES_PASSWORD: "${DB_PASSWORD:-placeholder}" }, volumes: [vol("dbdata", "/var/lib/postgresql/data")] };

/** `o`: provider, and the options of withChatThere. */
export async function withServices(run, { provider = "claude", ...o } = {}) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-dockers-")));
  const [here, there] = [dockerHere(path.join(dir, "here")), dockerHere(path.join(dir, "there"))];
  const before = process.env.PATH;
  process.env.PATH = `${here.bin}:${before}`;
  try {
    await withChatThere(provider, async (b) => {
      const project = path.join(b.root, "workspace", "shop");
      fs.mkdirSync(project, { recursive: true });
      store.addProject(b.ws.id, { id: PROJECT, name: "Shop", path: project, createdAt: 1 });
      store.changeMachineCopy(b.copy.id, { projectId: PROJECT });
      store.updateChat(b.chat.id, { projectId: PROJECT });
      store.updateChat(b.chat.id, { instance: `machine-${b.copy.id}` });
      const instance = `${PROJECT}/machine-${b.copy.id}`;
      const ask = async (method, p, body) => {
        const r = await fetch(`${b.base}${p}`, { method, headers: { "Content-Type": "application/json", Connection: "close" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
        return { status: r.status, body: await r.json() };
      };
      const at = (s, what, where = instance) => `/api/projects/${PROJECT}/services/${s.id}/${what}?instance=${encodeURIComponent(where)}`;
      const list = async (chat = b.chat.id) => (await ask("GET", `/api/chats/${chat}/machine/services`)).body.services;
      let began = null; // what the last start answered
      const w = {
        ...b, here, there, project, instance, ask,
        service: (fields) => store.addProjectService(PROJECT, { name: "web", kind: "other", port: null, container: "", tech: "", dir: "", description: "", ...fields }),
        compose: (services, more = {}) => fs.writeFileSync(path.join(b.folder, "compose.yaml"), JSON.stringify({ services, ...more })),
        start: async (s, body = { mode: "simple" }, where) => (began = await ask("POST", at(s, "start", where), body)),
        stop: (s, where) => ask("POST", at(s, "stop", where)),
        log: async (s) => (await ask("GET", at(s, "log"))).body.log,
        list, state: async (s) => (await list()).find((x) => x.id === s.id),
        until: (s, is, what) => waitForTruthy(async () => { const x = await w.state(s); return is(x) && x; }, what),
        data: (body) => ask(body ? "POST" : "GET", `/api/chats/${b.chat.id}/machine/data`, body),
        asks: () => waitForTruthy(async () => {
          const r = await w.data();
          if (r.status !== 200 && began?.body.error) throw new Error(`nothing is asked, the start was refused: ${JSON.stringify(began.body)}`);
          return r.status === 200 && r.body.waits && r.body;
        }, "the question about the data"),
        answered: () => waitForTruthy(async () => (await w.data()).status === 404, "the question is answered"),
        notices: () => getMonitorEvents(0).filter((e) => e.instance === instance).map((e) => `${e.title}\n${e.body}`),
        rows: () => store.listMachineServices(b.copy.id),
        /** This server ends and begins again; meanwhile nothing gets through, so the machine does not come back to the one that ends. */
        renewed: async () => { b.wire.cut(); await b.restart(); b.wire.mend(); },
        /** Every file below the folder of the machine, and what the server sent it. */
        onDisk: (text) => {
          const found = [];
          const there = (read, otherwise) => { try { return read(); } catch (e) { if (e.code === "ENOENT") return otherwise; throw e; } }; // the service renames and clears away meanwhile
          const walk = (d) => { for (const e of there(() => fs.readdirSync(d, { withFileTypes: true }), [])) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else if (e.isFile() && !f.endsWith("frames.jsonl") && there(() => fs.readFileSync(f, "latin1"), "").includes(text)) found.push(path.relative(b.machine.home, f)); } };
          walk(b.machine.home);
          return found;
        },
      };
      await run(w);
      for (const s of store.listProjectServices(PROJECT)) await w.stop(s).catch(() => {});
    }, { inProcess: true, bin: there.bin, ...o });
  } finally {
    process.env.PATH = before;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
// ── The shop of the data tests (machine-data*.test.js) ──────────────────────────────────────────────────────────────────────
export const [WEB_PORT, DB_PORT] = [await freePort(), await freePort()];
export const ROWS = ["first order", "second order"];
const SHOP = { image: "shop/web:1", ports: [port(WEB_PORT)], depends_on: { db: { condition: "service_healthy", required: true }, cache: { condition: "service_started", required: true } } };
const CACHE = { image: "redis:7", volumes: [vol("cachedata", "/data")] };
const VOLUMES = { volumes: { dbdata: { name: "shop_dbdata" }, cachedata: {} } };

/** A shop with a web server, PostgreSQL and Redis; on the server its database has two orders. → the service that is started */
export function shop(b, { running = true, more = {}, roles = [] } = {}) {
  b.compose({ web: SHOP, db: { ...DB, ports: [port(DB_PORT, 5432)] }, cache: CACHE }, VOLUMES);
  b.here.runs({ project: "stranger", service: "db", root: "/elsewhere/shop", dbs: { shop: { size: 1, rows: ["of somebody else"] } } });
  b.here.runs({ project: "shop", service: "db", root: b.project, running, env: { POSTGRES_USER: "app", POSTGRES_PASSWORD: "of-the-server", POSTGRES_DB: "shop" },
    roles, dbs: { postgres: { size: 7, rows: [] }, shop: { size: 5000, rows: ROWS, ...more }, reports: { size: 300, rows: ["a report"] } } });
  return b.service({ name: "web", port: WEB_PORT, startCommand: "docker compose up -d web" });
}
export const ALL = [{ id: "db", way: "copy" }, { id: "cache", way: "empty" }];
export const own = (b) => `cbase-${b.copy.id}`;
export const database = (b) => b.there.state().volumes[`${own(b)}_dbdata`]?.dbs;
export const kept = (b) => Object.fromEntries(b.rows().filter((r) => r.serviceId.startsWith("data:")).map((r) => [r.serviceId, [r.state.slice(0, 7), r.data]]));
export { MACHINE };
