// The fake docker of a connected machine, and of the server a database comes from: the command line as machines/docker-there.js, machine/compose.js and
// machine/checks.js use it, with a daemon that is a folder. Not a test. Measured against Compose 2.40 without a daemon: what `config --format json` prints
// (project and names filled in, paths absolute, `$` as `$$`), that `-p` wins over `name:`, that `-f -` reads that model once more, and its words without a daemon.
//
//   dockerHere(dir, name)   a folder with the program `docker` for the PATH → { bin, source, state(), calls(), set(o), hold(gate), reached(gate), open(gate), volume(name), putVolume(name, v) }
//     state()   { containers:[{ id, name, project, service, running, image, from, ports:["127.0.0.1:5432->5432"], volumes, restart, dir, env }],
//                 volumes:{ name: { project, dbs, roles } }, images:{ name: { project, from } } }: what was built, `from` which folder
//     calls()   every call: { args, input? } — `input` of `up`, the model Compose read
//     set(o)    { off: no daemon answers · arch: "linux/arm64" · images: { name: ["linux/amd64"] } · extensions: { name: false } · dumpBreaks: exit 1 in the middle ·
//                 dumpWaits | restoreWaits: a gate in the middle · dies: [service] ends at its start · configWaits: a gate behind the output of `config` ·
//                 never: no database ever answers · stopFails: `docker stop` is an error · sessions: [database] somebody works in it as soon as it is there }
//   A Compose file is JSON here (which is YAML), in the long form of its ports and volumes.
//
// WHAT IT INSISTS ON, because Docker does: a name of a container and a port of an address exist once; `up` that is killed leaves its containers running; a new
// database answers its socket before it is ready, and what is written then is lost; `pg_restore` that fails leaves behind what it had written.
// A database that somebody works in is not dropped, a policy for a user nobody made is an error, data without a volume of its own goes with its container, and
// what is built under a name another project uses is the same image.
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const NAMES = ["docker", "psql", "pg_isready", "pg_dump", "pg_restore", "sleep"];
const waitFor = async (is) => { while (!is()) await new Promise((r) => setTimeout(r, 10)); };
const json = (file, otherwise) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { if (e.code === "ENOENT") return otherwise; throw e; } };

export function dockerHere(dir) {
  fs.mkdirSync(path.join(dir, "gates"), { recursive: true });
  const programs = path.join(dir, "inside"), bin = path.join(dir, "bin");
  for (const d of [programs, bin]) fs.mkdirSync(d, { recursive: true });
  const script = (name) => `#!/bin/sh\nexec "${process.execPath}" --disable-warning=ExperimentalWarning "${SELF}" "${dir}" ${name} "$@"\n`;
  for (const name of NAMES) fs.writeFileSync(path.join(name === "docker" ? bin : programs, name), script(name), { mode: 0o755 });
  const gate = (name) => path.join(dir, "gates", name);
  const state = () => json(path.join(dir, "state.json"), { containers: [], volumes: {} });
  return {
    bin, dir, state,
    source: script("docker"),
    calls: () => { try { return fs.readFileSync(path.join(dir, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)); } catch { return []; } },
    set: (o) => fs.writeFileSync(path.join(dir, "set.json"), JSON.stringify({ ...json(path.join(dir, "set.json"), {}), ...o })),
    reached: (name) => waitFor(() => fs.existsSync(`${gate(name)}.waiting`)),
    open: (name) => fs.writeFileSync(gate(name), ""),
    change: (fn) => new Daemon(dir).change(fn),
    /** A container of a project as an earlier `docker compose up` left it. */
    runs: ({ project, service, root, running = true, image = "postgres:16", env = {}, dbs = null, roles = [] }) => new Daemon(dir).change((s) => {
      const volume = `${project}_${service}`;
      if (dbs) s.volumes[volume] = { project, ready: true, dbs, roles };
      s.containers.push({ id: (0xabc000 + s.containers.length).toString(16).padStart(12, "0"), name: `${project}-${service}-1`, project, service, running, image, ports: [], volumes: dbs ? { "/var/lib/postgresql/data": volume } : {}, dir: root, env });
    }),
  };
}

// ── The daemon: a file, changed by one at a time ─────────────────────────────────────────────────────────────────────────
class Daemon {
  constructor(dir) { this.dir = dir; this.file = path.join(dir, "state.json"); }
  get state() { return json(this.file, { containers: [], volumes: {} }); }
  get set() { return json(path.join(this.dir, "set.json"), {}); }
  change(fn) {
    const lock = path.join(this.dir, "lock");
    for (;;) { try { fs.mkdirSync(lock); break; } catch (e) { if (e.code !== "EEXIST") throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); } }
    try {
      const s = this.state, r = fn(s);
      fs.writeFileSync(`${this.file}.new`, JSON.stringify(s));
      fs.renameSync(`${this.file}.new`, this.file);
      return r;
    } finally { fs.rmdirSync(lock); }
  }
  async gate(name) { const f = path.join(this.dir, "gates", name); fs.writeFileSync(`${f}.waiting`, ""); await waitFor(() => fs.existsSync(f)); }
}

const say = (text) => new Promise((r) => process.stdout.write(text.endsWith("\n") ? text : `${text}\n`, r));
class Exit extends Error { constructor(code, text) { super(text); this.code = code; } }
const fail = (text, code = 1) => { throw new Exit(code, text); };
const stdin = async () => { const parts = []; for await (const d of process.stdin) parts.push(d); return Buffer.concat(parts); };

// ── Compose ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
function filled(value, env) {
  if (typeof value === "string") {
    return value.replace(/\$\$|\$\{(\w+)(?::?-([^}]*))?(?::?\?([^}]*))?\}|\$(\w+)/g, (all, name, otherwise, must, plain) => {
      if (all === "$$") return "$";
      const v = env[name || plain];
      if (v === undefined && must !== undefined) fail(`error while interpolating: required variable ${name} is missing a value: ${must}`);
      return v ?? otherwise ?? "";
    });
  }
  if (Array.isArray(value)) return value.map((v) => filled(v, env));
  return value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([k, v]) => [k, filled(v, env)])) : value;
}
const escaped = (value) => JSON.stringify(value, null, 2).replaceAll("$", () => "$$");
async function readModel({ files, project, directory }) {
  let text, base = directory || process.cwd();
  if (files[0] === "-") text = String(await stdin());
  else {
    files[0] ??= process.env.COMPOSE_FILE;
    const file = files[0] ? path.resolve(files[0]) : path.join(process.cwd(), "compose.yaml");
    if (!fs.existsSync(file)) fail(files[0] ? `open ${file}: no such file or directory` : "no configuration file provided: not found");
    text = fs.readFileSync(file, "utf8");
    base = directory || path.dirname(file);
  }
  const m = filled(JSON.parse(text), process.env);
  m.name = project || process.env.COMPOSE_PROJECT_NAME || m.name || path.basename(base).toLowerCase();
  const absolute = (p) => (path.isAbsolute(p) ? p : p.startsWith("~/") ? path.join(process.env.HOME, p.slice(2)) : path.join(base, p));
  m.networks = { default: {}, ...m.networks };
  for (const kind of ["networks", "volumes"]) for (const [k, v] of Object.entries(m[kind] || {})) m[kind][k] = { ...v, name: v?.name || (v?.external ? k : `${m.name}_${k}`) };
  for (const s of Object.values(m.services)) {
    s.networks ??= { default: null };
    if (typeof s.build === "string") s.build = { context: s.build, dockerfile: "Dockerfile" };
    if (s.build) s.build.context = absolute(s.build.context);
    for (const v of s.volumes || []) if (v.type === "bind") v.source = absolute(v.source);
    for (const p of s.ports || []) { p.mode ??= "ingress"; p.protocol ??= "tcp"; }
  }
  return m;
}
async function compose(d, args) {
  const o = { files: [], project: "", directory: "", profiles: [] };
  while (args[0]?.startsWith("-")) {
    const name = args.shift(), value = args.shift();
    if (name === "-f" || name === "--file") o.files.push(value); else if (name === "-p") o.project = value; else if (name === "--project-directory") o.directory = value;
    else if (name === "--profile") o.profiles.push(value); else fail(`unknown flag: ${name}`);
  }
  const what = args.shift();
  if (what === "version") return say("Docker Compose version v2.40.3");
  if (what === "config") {
    const m = await readModel(o);
    const on = (s) => !s.profiles || o.profiles.includes("*") || s.profiles.some((p) => o.profiles.includes(p));
    m.services = Object.fromEntries(Object.entries(m.services).filter(([, s]) => on(s)));
    await say(escaped(m));
    if (d.set.configWaits) await d.gate(d.set.configWaits);
    return undefined;
  }
  if (d.set.off) fail("Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?");
  if (what === "down") {
    d.change((s) => {
      s.containers = s.containers.filter((c) => c.project !== o.project);
      if (args.includes("--volumes")) for (const [n, v] of Object.entries(s.volumes)) if (v.project === o.project) delete s.volumes[n];
      if (args.includes("--rmi")) for (const [n, i] of Object.entries(s.images || {})) if (i.project === o.project) delete s.images[n];
    });
    return undefined;
  }
  if (what === "ps") return undefined;
  if (what !== "up") fail(`unknown docker command: "compose ${what}"`);
  const m = await readModel(o);
  fs.appendFileSync(path.join(d.dir, "calls.jsonl"), `${JSON.stringify({ up: true, input: m })}\n`);
  return up(d, m, o, args);
}
const isPostgres = (s) => /postgres/.test(s.image || "");
const filesOf = (env) => env?.PGDATA || "/var/lib/postgresql/data";
const dataAt = (volumes, env) => volumes[Object.keys(volumes).filter((t) => `${filesOf(env)}/`.startsWith(`${t}/`)).sort((a, b) => b.length - a.length)[0]] ?? null;
async function up(d, m, o, args) {
  const flags = args.filter((a) => a.startsWith("-")), named = args.filter((a) => !a.startsWith("-"));
  const chosen = new Set();
  const add = (n) => { const s = m.services[n] || fail(`no such service: ${n}`); if (chosen.has(n)) return; if (!flags.includes("--no-deps")) Object.keys(s.depends_on || {}).forEach(add); chosen.add(n); };
  (named.length ? named : Object.keys(m.services).filter((n) => !m.services[n].profiles)).forEach(add);
  for (const [k, v] of Object.entries(m.volumes || {})) if (v.external && !d.state.volumes[v.name]) fail(`external volume "${v.name}" not found`); else m.volumes[k] = v;
  const mine = [];
  for (const service of chosen) {
    const s = m.services[service];
    const name = s.container_name || `${m.name}-${service}-1`;
    const hash = JSON.stringify(s);
    const ports = (s.ports || []).map((p) => `${p.host_ip || "0.0.0.0"}:${p.published}->${p.target}`);
    const id = d.change((st) => {
      const old = st.containers.find((c) => c.project === m.name && c.service === service);
      if (old?.running && old.hash === hash) return old.id;
      const other = st.containers.find((c) => c.name === name && c !== old);
      if (other) fail(`Error response from daemon: Conflict. The container name "/${name}" is already in use by container "${other.id}".`);
      for (const c of st.containers) for (const p of ports) if (c !== old && c.running && c.ports.some((x) => x.split("->")[0].split(":")[1] === p.split("->")[0].split(":")[1])) fail(`Error response from daemon: Bind for ${p.split("->")[0]} failed: port is already allocated`);
      const volumes = {};
      (s.volumes || []).forEach((v, i) => {
        if (v.type !== "volume") return;
        const at = v.source ? m.volumes[v.source].name : `anonymous-${m.name}-${service}-${i}`;
        st.volumes[at] ??= { project: v.source ? m.name : null };
        volumes[v.target] = at;
      });
      const files = isPostgres(s) && dataAt(volumes, s.environment);
      if (files === null) { // the image declares a volume for it
        const at = `anonymous-${m.name}-${service}-data`;
        st.volumes[at] = { project: null };
        volumes[filesOf(s.environment)] = at;
      }
      const image = s.image || `${m.name}-${service}`;
      st.images ??= {};
      if (s.build) st.images[image] ??= { project: s.image ? null : m.name, from: s.build.context };
      st.seq = (st.seq || 0) + 1;
      const next = { id: (0xc0de0000 + st.seq).toString(16).padStart(12, "0"), name, project: m.name, service, running: !d.set.dies?.includes(service), image, from: st.images[image]?.from, ports, volumes, dir: o.directory || process.cwd(), env: s.environment || {}, restart: s.restart, hash };
      const data = isPostgres(s) && dataAt(volumes, s.environment);
      if (data && !st.volumes[data].dbs) { const db = next.env.POSTGRES_DB || next.env.POSTGRES_USER || "postgres"; Object.assign(st.volumes[data], { ready: false, roles: [], sessions: d.set.sessions || [], dbs: { postgres: { size: 7, rows: [] }, [db]: { size: 7, rows: [] } } }); }
      st.containers = [...st.containers.filter((c) => c !== old), next];
      return next.id;
    });
    mine.push(id);
    if (!flags.includes("-d")) await say(`${service}-1  | ${service} is ready`);
  }
  if (flags.includes("-d")) return;
  const running = () => d.state.containers.some((c) => mine.includes(c.id) && c.running);
  // Asked to end it gives its containers their time, longer than the machine waits for it.
  process.on("SIGTERM", () => { process.stdout.write("Gracefully Stopping... press Ctrl+C again to force\n"); });
  await waitFor(() => !running());
}

// ── The other commands ───────────────────────────────────────────────────────────────────────────────────────────────────
const LABEL = "com.docker.compose.";
const labelsOf = (c) => ({ [`${LABEL}project`]: c.project, [`${LABEL}service`]: c.service, [`${LABEL}project.working_dir`]: c.dir, [`${LABEL}oneoff`]: c.oneoff ? "True" : "False" });
const template = (text, c) => text.replace(/\{\{\.Label "([^"]+)"\}\}/g, (_, k) => labelsOf(c)[k] ?? "").replaceAll("{{.ID}}", c.id).replaceAll("{{.State}}", c.running ? "running" : "exited").replaceAll("{{.Ports}}", c.running ? (c.ports || []).map((p) => `${p}/tcp`).join(", ") : "").replaceAll("{{.Names}}", c.name).replaceAll("{{.Name}}", c.name);
function options(args) {
  const o = { filters: [], format: "{{.ID}}", all: false, rest: [] };
  while (args.length) { const a = args.shift(); if (a === "--filter") o.filters.push(args.shift()); else if (a === "--format") o.format = args.shift(); else if (a === "-a") o.all = true; else o.rest.push(a); }
  return o;
}
const fits = (filters, labels) => filters.every((f) => { const m = /^label=([^=]+)(?:=(.*))?$/.exec(f) || fail(`invalid filter '${f}'`); return m[2] === undefined ? m[1] in labels : labels[m[1]] === m[2]; });

async function docker(d, args) {
  const [what, ...rest] = args;
  if (what === "--version") return say("Docker version 29.0.0, build fake");
  if (what === "compose") return compose(d, rest);
  if (d.set.off) fail("Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?");
  const arch = d.set.arch || "linux/arm64";
  if (what === "version") return say(rest.join(" ").includes("Os") ? arch : "29.0.0");
  if (what === "image") return fail(`Error: No such image: ${rest.at(-1)}`);
  if (what === "manifest") { const p = (d.set.images || {})[rest.at(-1)] || [arch]; return say(JSON.stringify(p.map((x) => ({ Descriptor: { platform: { os: x.split("/")[0], architecture: x.split("/")[1] } } })))); }
  const find = (id) => d.state.containers.find((c) => c.id === id || c.name === id) || fail(`Error response from daemon: No such container: ${id}`);
  if (what === "ps") {
    const o = options(rest);
    const rows = d.state.containers.filter((c) => (o.all || c.running) && fits(o.filters, labelsOf(c)));
    return rows.length ? say(rows.map((c) => template(o.format, c)).join("\n")) : undefined;
  }
  if (what === "volume" && rest[0] === "ls") {
    const o = options(rest.slice(1));
    const names = Object.entries(d.state.volumes).filter(([, v]) => fits(o.filters, v.project ? { [`${LABEL}project`]: v.project } : {})).map(([name]) => template(o.format, { name }));
    return names.length ? say(names.join("\n")) : undefined;
  }
  if (what === "volume" && rest[0] === "rm") {
    return d.change((s) => { for (const n of rest.slice(1)) { if (s.containers.some((c) => Object.values(c.volumes).includes(n))) fail(`Error response from daemon: remove ${n}: volume is in use`); delete s.volumes[n]; } });
  }
  if (what === "stop" && d.set.stopFails) fail(`Error response from daemon: cannot stop container: ${rest[0]}`);
  if (what === "stop" || what === "start") { rest.forEach(find); return d.change((s) => { for (const c of s.containers) if (rest.includes(c.id) || rest.includes(c.name)) c.running = what === "start"; }); }
  if (what === "wait") { rest.forEach(find); await waitFor(() => !d.state.containers.some((c) => rest.includes(c.id) && c.running)); return say(rest.map(() => "0").join("\n")); }
  if (what === "update") return undefined;
  if (what === "rm") return d.change((s) => { const gone = s.containers.filter((c) => rest.includes(c.id)); s.containers = s.containers.filter((c) => !gone.includes(c)); for (const c of gone) for (const v of Object.values(c.volumes)) if (v.startsWith("anonymous-")) delete s.volumes[v]; });
  if (what === "exec") {
    const [, id, program, ...more] = rest;
    const c = find(id);
    if (!c.running) fail(`Error response from daemon: container ${id} is not running`);
    const { spawn } = await import("node:child_process");
    const env = { PATH: `${path.join(d.dir, "inside")}:/usr/bin:/bin`, ...c.env, FAKE_CONTAINER: c.id };
    const child = spawn(program, more, { env, stdio: "inherit" });
    process.on("SIGTERM", () => child.kill("SIGTERM"));
    process.exitCode = await new Promise((r) => child.once("close", (code) => r(code ?? 143)));
    return undefined;
  }
  return fail(`docker: '${what}' is not a docker command.`);
}

// ── PostgreSQL in a container ─────────────────────────────────────────────────────────────────────────────────────────────
async function postgres(d, program, args) {
  if (program === "sleep") return;
  const c = d.state.containers.find((x) => x.id === process.env.FAKE_CONTAINER);
  const at = dataAt(c.volumes, c.env);
  const volume = () => d.state.volumes[at];
  if (program === "pg_isready") {
    if (d.set.never) { process.exitCode = 2; return; }
    if (!args.includes("-h")) return;
    if (!volume().ready) { d.change((s) => { s.volumes[at].ready = true; }); process.exitCode = 2; }
    return;
  }
  const { PGUSER, PGPASSWORD = "" } = process.env;
  if (PGUSER !== (c.env.POSTGRES_USER || "postgres") || PGPASSWORD !== (c.env.POSTGRES_PASSWORD || "")) fail(`${program}: error: connection to server failed: FATAL:  password authentication failed for user "${PGUSER}"`);
  if (program === "psql") {
    if (!args.includes("-c")) {
      const text = String(await stdin()), db = args.find((a) => a.startsWith("db="))?.slice(3);
      const role = /CREATE ROLE (\S+) WITH/g;
      d.change((s) => {
        const v = s.volumes[at];
        if (text.includes("DROP DATABASE")) {
          if (v.sessions?.includes(db) && !text.includes("(FORCE)")) fail(`ERROR:  database "${db}" is being accessed by other users`);
          v.sessions = (v.sessions || []).filter((x) => x !== db);
          delete v.dbs[db];
        } else if (text.includes("CREATE ROLE")) v.roles = [...new Set([...(v.roles || []), ...[...text.matchAll(role)].map((m) => m[1])])];
        else fail("psql: this input is not known to the fake");
      });
      return;
    }
    const sign = args[args.indexOf("-F") + 1], question = args.at(-1), { roles = [] } = volume();
    if (question.includes("CREATE ROLE")) { if (roles.length) await say(roles.map((r) => `SELECT 'CREATE ROLE ${r} WITH LOGIN' WHERE NOT EXISTS (…)\\gexec`).join("\n")); return; }
    if (question.startsWith("SELECT rolname")) { if (roles.length) await say(roles.join("\n")); return; }
    if (!question.includes("pg_database_size(oid)")) fail("psql: this question is not known to the fake");
    await say(Object.entries(volume().dbs).map(([n, { size }]) => `${n}${sign}${size}`).sort().join("\n"));
    return;
  }
  if (program === "pg_dump") {
    const name = process.env.PGDATABASE, db = volume().dbs[name] || fail(`pg_dump: error: connection to server failed: FATAL:  database "${name}" does not exist`);
    const text = JSON.stringify({ name, ...db });
    const half = Math.floor(text.length / 2);
    process.stdout.write(`PGDMP${text.slice(0, half)}`);
    if (d.set.dumpWaits && db.rows.length) await d.gate(d.set.dumpWaits);
    if (d.set.dumpBreaks && db.rows.length) fail("pg_dump: error: query failed: server closed the connection unexpectedly");
    await say(`${text.slice(half)}\nEND`);
    return;
  }
  for (const flag of ["--exit-on-error", "--clean", "--if-exists", "--create", "--no-owner", "--no-acl"]) if (!args.includes(flag)) fail(`pg_restore: the fake expects ${flag}`);
  const parts = [];
  let begun = false;
  for await (const p of process.stdin) {
    parts.push(p);
    if (begun) continue;
    begun = true; // what has arrived so far stands there already
    d.change((s) => { s.volumes[at].dbs.half = { size: 1, rows: ["half"] }; });
  }
  const text = String(Buffer.concat(parts));
  if (!text.endsWith("\nEND\n")) fail("pg_restore: error: could not read from input file: end of file");
  if (d.set.restoreWaits) await d.gate(d.set.restoreWaits);
  const { name, ...db } = JSON.parse(text.slice(5, -5));
  const missing = (db.extensions || []).find((e) => d.set.extensions?.[e] === false);
  if (missing) fail(`pg_restore: error: could not execute query: ERROR:  extension "${missing}" is not available\nDETAIL:  Could not open extension control file "/usr/share/postgresql/16/extension/${missing}.control": No such file or directory.`);
  if (volume().dbs[name] && volume().sessions?.includes(name)) fail(`pg_restore: error: could not execute query: ERROR:  database "${name}" is being accessed by other users`);
  const nobody = (db.policies || []).find((r) => !volume().roles?.includes(r));
  if (nobody) fail(`pg_restore: error: could not execute query: ERROR:  role "${nobody}" does not exist`);
  d.change((s) => { if (!s.volumes[at].ready) return; delete s.volumes[at].dbs.half; s.volumes[at].dbs[name] = db; });
}

if (process.argv[1] === SELF) {
  const [dir, program, ...args] = process.argv.slice(2);
  const d = new Daemon(dir);
  if (program === "docker") fs.appendFileSync(path.join(dir, "calls.jsonl"), `${JSON.stringify({ args })}\n`);
  try { await (program === "docker" ? docker(d, args) : postgres(d, program, args)); } catch (e) {
    if (!(e instanceof Exit)) throw e;
    process.stderr.write(`${e.message}\n`);
    process.exitCode = e.code;
  }
}
