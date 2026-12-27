// The Compose model of a project made into one that belongs to a copy on a machine (machines/compose.js). The model below is what Compose 2.40 printed for a
// project with one of each (`docker compose --profile "*" config --format json`), shortened; the tests hand it over and look at what comes back.
//
// SABOTAGE (each seen red in "everything gets a name and a port of the copy" unless it says otherwise)
//   machines/compose.js  `delete s.container_name`, `delete v.name`, the `name` of a network, `host_ip`, `restart` or `deploy.restart_policy` left out; `folder(v.source)`
//                        left out → "what leads out …"; `!inside(v.source)` left out → "the folder of a database …"; `neededBy` without `depends_on` → "only what
//                        is wanted …"; REFILLED left out → "which data …"; `delete s.image`, `tags` kept, or `built` not asked → "what is built …"; a setting
//                        put into SERVICE, a value of VALUES widened, `mountsInside`, `bridge`, `hook.privileged` or the check of the Dockerfile left out → "a
//                        setting that leads …"; `inside` files not collected → "what it reads …"; `filesOf`, `held` or the anonymous volume left out, every
//                        volume taken for its files → "PostgreSQL always has …"; ELSEWHERE not asked, COMPOSE_PROJECT_NAME kept → "a start command …" and
//                        "values of a project …"; `mentions` without quotes, or `cd` read → "a start command …"
import assert from "node:assert/strict";
import test from "node:test";
import { adapted, composeCommand, composeName, dockerEnv, projectName } from "../electron/server/machines/compose.js";

const ROOT = "/work/shop";
const bind = (source, target, more = {}) => ({ type: "bind", source, target, bind: { create_host_path: true }, ...more });
const volume = (source, target) => ({ type: "volume", source, target, volume: {} });
const model = () => ({
  name: "fixedname",
  networks: { default: { name: "fixedname_default", ipam: {} }, back: { name: "company-back", ipam: {} }, ext: { name: "ext", ipam: {}, external: true } },
  services: {
    db: { command: null, container_name: "my-db", environment: { POSTGRES_PASSWORD: "pa$$ss" }, image: "postgres:16", networks: { default: null }, restart: "unless-stopped",
      ports: [{ mode: "ingress", target: 5432, published: "5432", protocol: "tcp" }], volumes: [volume("dbdata", "/var/lib/postgresql/data"), bind(`${ROOT}/db`, "/docker-entrypoint-initdb.d", { read_only: true })] },
    cache: { image: "redis:7", networks: { default: null }, ports: [{ mode: "ingress", host_ip: "127.0.0.1", target: 6379, published: "6379", protocol: "tcp" }, { mode: "ingress", target: 9000, protocol: "tcp" }, { mode: "ingress", target: 53, published: "53", protocol: "udp" }],
      volumes: [{ type: "volume", target: "/data", volume: {} }] },
    web: { build: { context: `${ROOT}/sub`, dockerfile: "Dockerfile" }, depends_on: { db: { condition: "service_healthy", required: true } }, networks: { default: null, back: null }, deploy: { replicas: 1, restart_policy: { condition: "any" } },
      ports: [{ mode: "ingress", host_ip: "0.0.0.0", target: 3000, published: "3000-3001", protocol: "tcp" }], volumes: [bind(ROOT, "/app"), volume("modules", "/app/node_modules")], secrets: [{ source: "tok" }] },
    bad: { image: "a", networks: { ext: null }, volumes: [bind("/var/run/docker.sock", "/s"), volume("theirs", "/t")] },
    tool: { profiles: ["tools"], image: "alpine", network_mode: "service:cache", volumes: [volume("uploads", "/uploads")] },
  },
  secrets: { tok: { name: "fixedname_tok", file: `${ROOT}/tok` } },
  volumes: { dbdata: { name: "fixedname_dbdata" }, modules: { name: "fixedname_modules" }, theirs: { name: "company", external: true }, uploads: { name: "fixedname_uploads" } },
});
const plan = (services, more = {}) => adapted(model(), { services, root: ROOT, ...more });
const code = (fn) => { try { fn(); return "nothing"; } catch (e) { return [e.code, e.outside]; } };

test("everything gets a name and a port of the copy", () => {
  const p = plan(["web"]);
  const text = JSON.stringify(p.model);
  assert.ok(!/fixedname|my-db|company|0\.0\.0\.0|unless-stopped|"any"/.test(text), text);
  assert.deepEqual(p.services, ["web", "db"]);
  assert.deepEqual(Object.values(p.model.services).flatMap((s) => s.ports.map((x) => `${x.host_ip}:${x.published}`)), ["127.0.0.1:3000-3001", "127.0.0.1:5432"]);
  assert.deepEqual(p.ports.map((x) => [x.service, x.port]), [["web", 3000], ["web", 3001], ["db", 5432]]);
  assert.deepEqual(Object.values(p.model.services).map((s) => s.restart), ["no", "no"]);
  assert.deepEqual([p.model.volumes, p.model.networks, p.model.secrets], [{ modules: {}, dbdata: {} }, { default: { ipam: {} }, back: { ipam: {} } }, { tok: { file: `${ROOT}/tok` } }]);
  assert.equal(p.model.services.db.environment.POSTGRES_PASSWORD, "pa$$ss", "as Compose wrote it: it is read once more");
  assert.deepEqual(p.images, ["postgres:16"]);
  assert.equal(projectName("ab12"), "cbase-ab12");
  const twice = adapted({ services: { a: { image: "a", ports: ["0.0.0.0", "::"].map((host_ip) => ({ target: 80, published: "80", host_ip })) } } }, { root: ROOT });
  assert.equal(twice.model.services.a.ports.length, 1, "for IPv6 too: Docker gives a port away only once");
});

test("only what is wanted and what it needs is there", () => {
  assert.deepEqual(plan(["db"]).services, ["db"]);
  assert.deepEqual(plan(["web"]).services, ["web", "db"]);
  assert.deepEqual(plan(["web"], { alone: true }).services, ["web"]);
  assert.deepEqual(plan(["tool"]).services, ["tool", "cache"], "its network is that of the other");
  assert.equal(plan(["tool"]).model.services.tool.profiles, undefined);
  const { services, ...rest } = model();
  const { bad: _bad, ...fine } = services;
  assert.deepEqual(adapted({ ...rest, services: fine }, { root: ROOT }).services, ["db", "cache", "web"]);
  assert.deepEqual(adapted({ ...rest, services: fine }, { root: ROOT, profiles: ["tools"] }).services, ["db", "cache", "web", "tool"]);
  assert.deepEqual(code(() => plan(["none"])), ["COMPOSE_SERVICE", undefined]);
});

test("what leads out of the copy is named", () => {
  assert.deepEqual(code(() => plan(["bad"])), ["COMPOSE_OUTSIDE", ["/var/run/docker.sock", "volume: company", "network: ext"]]);
  const m = model();
  m.services.cache.network_mode = "host";
  m.services.db.volumes.push(bind("/work/shop-two", "/x"), bind("/work/shop/../other", "/y"));
  m.secrets.tok.file = "/etc/tok";
  assert.deepEqual(code(() => adapted(m, { services: ["cache", "web"], root: ROOT })), ["COMPOSE_OUTSIDE", ["network_mode: host (cache)", "/work/shop-two", "/work/shop/../other", "/etc/tok"]]);
  const w = { services: { a: { image: "a", volumes: [bind("C:\\work\\shop\\src", "/s"), bind("C:\\Users", "/u")] } } };
  assert.deepEqual(code(() => adapted(w, { root: "C:\\work\\shop", paths: "win32" })), ["COMPOSE_OUTSIDE", ["C:\\Users"]]);
});

test("the folder of a database in the copy becomes a volume, any other folder stays", () => {
  const m = model();
  m.services.db.volumes[0] = bind(`${ROOT}/pgdata`, "/var/lib/postgresql/data");
  const p = adapted(m, { services: ["db"], root: ROOT });
  assert.deepEqual(p.model.services.db.volumes.map((v) => [v.type, v.source]), [["volume", "db-data"], ["bind", `${ROOT}/db`]]);
  assert.deepEqual([p.model.volumes, p.data], [{ "db-data": {} }, [{ name: "db", copies: "dump", volumes: ["db-data"] }]]);
  m.services.db.volumes[0] = bind("/data/pg", "/var/lib/postgresql/data");
  assert.deepEqual(code(() => adapted(m, { services: ["db"], root: ROOT })), ["COMPOSE_OUTSIDE", ["/data/pg"]]);
});

test("which data there is, and that only that of PostgreSQL can be copied", () => {
  const found = (services) => adapted({ services, volumes: { v: {} } }, { root: ROOT }).data.map((d) => `${d.name}:${d.copies}`);
  assert.deepEqual(found({
    a: { image: "registry.example.com:5000/postgis/postgis:16-3.4@sha256:00" }, b: { image: "supabase/postgres" }, c: { image: "own/base", volumes: [volume("v", "/var/lib/postgresql/data")] },
    d: { image: "mysql:8", volumes: [volume("v", "/var/lib/mysql")] }, e: { image: "redis" }, f: { image: "shop", volumes: [volume("v", "/app/node_modules")] }, g: { image: "shop", volumes: [volume("v", "/uploads")] },
    h: { image: "mongo", volumes: [{ type: "volume", target: "/data/db" }] }, i: { image: "prom/postgres-exporter" },
  }), ["a:dump", "b:dump", "c:dump", "d:none", "g:none", "h:none"]);
});

test("values of a project neither send Docker elsewhere nor name the project", () => {
  const away = Object.fromEntries(["DOCKER_HOST", "DOCKER_CONTEXT", "DOCKER_CONFIG", "DOCKER_CERT_PATH", "DOCKER_TLS_VERIFY", "DOCKER_API_VERSION", "BUILDX_BUILDER", "BUILDKIT_HOST", "COMPOSE_PROJECT_NAME", "docker_host"].map((k) => [k, "x"]));
  assert.deepEqual(dockerEnv({ ...away, DB_PASSWORD: "y", COMPOSE_PROFILES: "a", COMPOSE_FILE: "b.yml", DOCKER_REGISTRY: "r" }), { DB_PASSWORD: "y", COMPOSE_PROFILES: "a", COMPOSE_FILE: "b.yml", DOCKER_REGISTRY: "r" });
  assert.deepEqual(composeName("ab12"), { COMPOSE_PROJECT_NAME: "cbase-ab12" });
});

test("what is built belongs to the copy: no name of an image or a tag another copy has too", () => {
  const build = { context: `${ROOT}/app`, dockerfile: "Dockerfile", tags: ["shop/web:dev"], cache_to: ["type=local,dest=../c"] };
  const p = adapted({ services: { web: { image: "shop/web:dev", build }, worker: { image: "shop/web:dev", pull_policy: "never" }, job: { image: "shop/job:1", build: { context: ROOT } }, cache: { image: "redis:7" } } }, { root: ROOT });
  const { web, worker, job } = p.model.services, clean = { context: `${ROOT}/app`, dockerfile: "Dockerfile" };
  assert.deepEqual([web.image, web.build, worker.image, worker.build, worker.pull_policy, job.image], [undefined, clean, undefined, clean, undefined, undefined]);
  assert.deepEqual(p.images, ["redis:7"], "only what comes from somewhere is asked for its processor");
});

test("a setting that leads out of the copy, or that nobody knows here, is named", () => {
  const says = (s, more = {}) => { const r = code(() => adapted({ services: { a: { image: "a", ...s } }, ...more }, { root: ROOT })); return r === "nothing" ? [] : r[1]; };
  for (const s of [{ privileged: true }, { devices: [{ source: "/dev/disk0", target: "/d" }] }, { cap_add: ["SYS_ADMIN"] }, { cap_add: ["ALL"] }, { security_opt: ["seccomp:unconfined"] }, { pid: "host" }, { pid: "container:x" }, { ipc: "host" }, { cgroup: "host" },
    { uts: "host" }, { userns_mode: "host" }, { network_mode: "container:x" }, { cgroup_parent: "/x" }, { device_cgroup_rules: ["a *:* rwm"] }, { runtime: "other" }, { use_api_socket: true }, { provider: { type: "x" } }, { credential_spec: { file: "x" } },
    { something_newer: { a: 1 } }]) {
    const [k] = Object.keys(s), found = says(s);
    assert.ok(found.length === 1 && found[0].startsWith(k) && found[0].endsWith("(a)"), `${k}: ${found}`);
  }
  assert.deepEqual(says({ post_start: [{ command: ["x"], privileged: true }] }), ["privileged (a)"]);
  assert.deepEqual(says({ volumes: [{ type: "npipe", source: "//./pipe/docker_engine", target: "/p" }] }), ["npipe: //./pipe/docker_engine"]);
  for (const [build, name] of [[{ dockerfile: "../../Dockerfile" }, "/Dockerfile"], [{ network: "host" }, "build.network: host (a)"], [{ ssh: ["default"] }, "build.ssh"], [{ privileged: true }, "build.privileged"], [{ entitlements: ["network.host"] }, "build.entitlements"],
    [{ additional_contexts: { x: "/etc" } }, "/etc"]]) {
    const found = says({ image: undefined, build: { context: `${ROOT}/app`, ...build } });
    assert.ok(found.length === 1 && found[0].startsWith(name === "/Dockerfile" ? "/work/Dockerfile" : name), `${name}: ${found}`);
  }
  const mounts = (v) => says({ volumes: [volume("v", "/v")] }, { volumes: { v } });
  assert.deepEqual([mounts({ driver: "rclone" }), mounts({ driver_opts: { type: "nfs", o: "addr=192.0.2.1", device: ":/x" } }), mounts({ driver_opts: { type: "none", o: "bind", device: "/etc" } })], [["volume: v"], ["volume: v"], ["volume: v", "/etc"]]);
  const net = (n) => says({ networks: { n: null } }, { networks: { n } });
  assert.deepEqual([net({ driver: "macvlan", driver_opts: { parent: "en0" } }), net({ driver: "host" }), net({ driver_opts: { "com.docker.network.bridge.host_binding_ipv4": "0.0.0.0" } })], [["network: n"], ["network: n"], ["network: n"]]);
  // And what stays inside.
  assert.deepEqual(says({ cap_add: ["SYS_NICE", "CAP_IPC_LOCK"], security_opt: ["no-new-privileges:true"], ipc: "shareable", privileged: false, devices: [], shm_size: "1073741824", init: true, ulimits: { nofile: 10 }, "x-own": { a: 1 }, healthcheck: { test: ["CMD", "x"] } }), []);
  assert.deepEqual([mounts({ driver: "local", driver_opts: { type: "tmpfs", device: "tmpfs" } }), mounts({ driver_opts: { type: "none", o: "bind", device: `${ROOT}/data` } }), net({ driver: "bridge" })], [[], [], []]);
});

test("what it reads of the folder is handed on, so the machine can say whether a link leads out", () => {
  const p = adapted({ services: { a: { build: { context: `${ROOT}/app`, dockerfile: "../docker/Dockerfile", additional_contexts: { x: `${ROOT}/lib`, y: "docker-image://alpine" } }, volumes: [bind(`${ROOT}/src`, "/s"), volume("v", "/v")], secrets: [{ source: "tok" }] } },
    secrets: { tok: { file: `${ROOT}/tok` } }, volumes: { v: { driver_opts: { type: "none", o: "bind", device: `${ROOT}/kept` } } } }, { root: ROOT });
  assert.deepEqual([...p.paths].sort(), ["app", "docker/Dockerfile", "kept", "lib", "src", "tok"].map((f) => `${ROOT}/${f}`));
});

test("PostgreSQL always has a volume with a name for its files, and only that one is asked about", () => {
  const db = (s, volumes = {}) => { const p = adapted({ services: { db: s }, volumes }, { root: ROOT }); const { services } = p.model; return [services.db.volumes.map((v) => `${v.source}:${v.target}`), services.db.environment?.PGDATA, p.data[0].volumes, Object.keys(p.model.volumes)]; };
  const mine = (target, pgdata) => [[`db-data:${target}`], pgdata, ["db-data"], ["db-data"]];
  assert.deepEqual(db({ image: "postgres:18" }), mine("/var/lib/postgresql", "/var/lib/postgresql/cbase"));
  assert.deepEqual(db({ image: "postgres", environment: { PGDATA: "/pg" } }), mine("/pg", "/pg"));
  assert.deepEqual(db({ image: "bitnami/postgresql:16" }), mine("/bitnami/postgresql", undefined));
  assert.deepEqual(db({ image: "supabase/postgres:15" }), mine("/var/lib/postgresql/data", undefined));
  assert.deepEqual(db({ image: "timescale/timescaledb-ha:pg16" }), mine("/home/postgres/pgdata", undefined));
  assert.deepEqual(db({ image: "postgres:16", volumes: [{ type: "volume", target: "/var/lib/postgresql/data", volume: {} }] }), mine("/var/lib/postgresql/data", undefined));
  assert.deepEqual(db({ image: "postgres:16", tmpfs: ["/var/lib/postgresql/data:size=1g"] }), mine("/var/lib/postgresql/data", undefined));
  assert.deepEqual(db({ image: "postgres:16", volumes: [{ type: "tmpfs", target: "/var/lib/postgresql/data" }] }), mine("/var/lib/postgresql/data", undefined));
  assert.deepEqual(db({ image: "postgres:16", volumes: [volume("shared", "/backups"), volume("pg", "/var/lib/postgresql/data")] }, { shared: {}, pg: {} }),
    [["shared:/backups", "pg:/var/lib/postgresql/data"], undefined, ["pg"], ["shared", "pg"]], "the other volume is not its data");
});

test("a start command is read, or it is refused", () => {
  assert.equal(composeCommand("npm run docker-dev"), null);
  assert.equal(composeCommand("make up"), null);
  assert.deepEqual(composeCommand("cd infra && COMPOSE_PROFILES=a,b docker compose -p x -f 'a b.yml' --profile=c up -d --build --pull always web \"db\""),
    { dir: "infra", folder: ".", env: { COMPOSE_PROFILES: "a,b" }, config: ["--file", "a b.yml"], up: ["--build", "--pull", "always"], profiles: ["a", "b", "c"], services: ["web", "db"] });
  assert.deepEqual(composeCommand("docker-compose up").services, []);
  assert.deepEqual(["docker compose -f infra/dev/c.yml -f x/d.yml up", "COMPOSE_FILE=infra/c.yml:d.yml docker compose up", "docker compose -f a/c.yml --project-directory b up"].map((c) => composeCommand(c).folder), ["infra/dev", "infra", "b"]);
  assert.deepEqual(composeCommand("COMPOSE_PROJECT_NAME=shop docker compose up web").env, {}, "its name is that of the copy");
  assert.deepEqual(composeCommand("\"docker\" compose up web").services, ["web"]);
  for (const c of ["cd docker && npm start", "node docker/start.js"]) assert.equal(composeCommand(c), null, c);
  for (const c of ["DOCKER_HOST=tcp://192.0.2.1:2375 docker compose up", "DOCKER_CONTEXT=prod docker compose up"]) assert.deepEqual(code(() => composeCommand(c)), ["COMPOSE_OUTSIDE", [c.split("=")[0]]], c);
  for (const c of ["docker run a", "docker compose down", "docker compose up a; ls", "sudo docker compose up", "docker compose up --scale a=2", "docker compose -f $F up", "docker compose up \"$(ls)\"", "podman run a", "cd a && cd b && docker compose up", "docker compose up 'a",
    "bash -lc \"docker compose up\"", "sh -c 'docker compose up web'", "npx concurrently \"docker compose up\" \"npm start\"", "echo `docker compose up -d`", "\\docker run a", "D=docker; $D compose up"]) {
    assert.deepEqual(code(() => composeCommand(c)), ["COMPOSE_COMMAND", undefined], c);
  }
});
