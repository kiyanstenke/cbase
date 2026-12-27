// Compose on a connected machine: what a start command asks for, and the project's model made into one that belongs to a copy. Pure: it starts nothing.
//
//   composeCommand(text)          → null: nothing of Docker can be seen in this command · { dir, folder, env, config:[…flags], up:[…flags], profiles, services:[name] }
//                                   Throws COMPOSE_COMMAND for containers that are started in any other way: nobody could give those a name and a port of their own.
//   adapted(model, o)             → { model, named, services, images, ports, data, paths }; throws COMPOSE_OUTSIDE { outside:[name] }. `paths`: what it reads of the
//                                   folder of the copy; whether one of them is a link that leads out only the machine can say (docker-there.js linksOut)
//   projectName(copyId)           the Compose project of a copy; machine/compose.js takes it down under this name
//   composeName(copyId)           the same as the environment of a process: whatever a script or `make` starts with Compose there gets that name too, and not the
//                                 one the file says, under which the person may run a checkout of their own
//   dockerEnv(env)                the values of a project without those that would send Docker to another computer or into another project
//
// THE MODEL is what `docker compose config --format json` prints: resolved, with values in it, every path absolute, `$` written as `$$` (so reading it once
// more fills nothing in). It goes back to Compose through stdin and is never a file. What changes in it:
//   the names      of the project, its volumes and its networks are Compose's own under `cbase-<copyId>`; a fixed `name:` or `container_name:` would be the
//                  same in every copy and in the person's own checkout of the project
//   the ports      are bound to 127.0.0.1, whatever stood there. Nothing of a copy is reachable from the network
//   the restarts   are cbase's: a container that Docker starts again by itself would come back after the copy was left
//   the services   are the wanted ones and what they need; the rest of the file is not there, so it cannot fail and cannot be started
//   the images     that are built get no name: Compose calls them after the project. Under the name in the file a copy would run the code of another one
//   the database   PostgreSQL always has a volume with a name: files of a half-restored database are never left between the code, and what was copied is still
//                  there when the containers were taken down
// WHAT IS REFUSED leads out of the copy: a folder elsewhere on the machine, a volume or network somebody else made, the network and the devices of the machine
// itself. Of a service only the settings in SERVICE pass, and of these some only with certain values; whatever else there is, is named.
import path from "node:path";
import { T } from "../i18n.js";
import { CodeError } from "./code-way.js";

export const projectName = (copyId) => `cbase-${copyId}`;
export const composeName = (copyId) => ({ COMPOSE_PROJECT_NAME: projectName(copyId) });
const ELSEWHERE = /^(DOCKER_(HOST|CONTEXT|CONFIG|CERT_PATH|API_VERSION|TLS\w*)|BUILDX_\w+|BUILDKIT_HOST)$/i;
export const dockerEnv = (env) => Object.fromEntries(Object.entries(env).filter(([name]) => !ELSEWHERE.test(name) && name.toUpperCase() !== "COMPOSE_PROJECT_NAME"));
const outsideOf = (outside) => new CodeError("COMPOSE_OUTSIDE", T`This does not start on a connected machine, because it leads out of the copy: ${outside.join(", ")}`, { outside });
export const leadsOut = (names) => { if (names.length) throw outsideOf(names); };

// ── The command ───────────────────────────────────────────────────────────────────────────────────────────────────────────
const VALUED = { config: ["-f", "--file", "--profile", "--env-file", "--project-directory"], dropped: ["-p", "--project-name", "--ansi", "--progress", "--parallel"] };
const UP = { kept: ["--build", "--no-deps", "--force-recreate", "--no-build", "--quiet-pull"], valued: ["--pull"], dropped: ["-d", "--detach", "--wait", "--remove-orphans", "--no-recreate", "--no-log-prefix", "--no-color"] };
const LONG = { "-f": "--file" };

/** The words of a simple command, or null: something in it is more than words (a pipe, a substitution, a variable). */
function wordsOf(text) {
  const words = [];
  let word = null, quote = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = "";
      else if (quote === "\"" && (c === "$" || c === "`")) return null;
      else if (quote === "\"" && c === "\\" && /["\\$`]/.test(text[i + 1] || "")) word += text[++i];
      else word += c;
    } else if (c === "'" || c === "\"") { quote = c; word ??= ""; }
    else if (/\s/.test(c)) { if (word !== null) words.push(word); word = null; }
    else if (c === "\\") { if (i + 1 >= text.length) return null; word = (word ?? "") + text[++i]; }
    else if (/[|&;<>()$`*?~]/.test(c)) return null;
    else word = (word ?? "") + c;
  }
  if (quote) return null;
  return word === null ? words : [...words, word];
}
// Also behind a quote or a backslash: `sh -c "docker compose up"`. A folder of that name is none.
const mentions = (text) => /(^|[\s;&|(!/'"`\\{=])(docker|docker-compose|podman|podman-compose|nerdctl)([\s'"\\`;&|)]|$)/.test(text.replace(/\\\n/g, " ").replace(/(^|[\s;&|('"`])cd\s+[^\s;&|'"`]+/g, "$1cd"));

export function composeCommand(text) {
  const command = String(text || "").trim();
  if (!mentions(command)) return null;
  const other = () => new CodeError("COMPOSE_COMMAND", T`On a connected machine cbase starts containers only with "docker compose up", so that they get names and ports of their own there. This start command does something else: ${command.slice(0, 200)}`);
  const steps = command.split("&&").map((s) => wordsOf(s.trim()));
  const [at, last] = [steps.slice(0, -1), steps.at(-1)];
  if (!last || at.length > 1 || (at.length && (at[0]?.length !== 2 || at[0][0] !== "cd"))) throw other();
  const words = [...last], env = {};
  while (/^[A-Za-z_]\w*=/.test(words[0] || "")) { const w = words.shift(), i = w.indexOf("="); env[w.slice(0, i)] = w.slice(i + 1); }
  const away = Object.keys(env).filter((n) => ELSEWHERE.test(n));
  if (away.length) throw outsideOf(away);
  delete env.COMPOSE_PROJECT_NAME; // as `-p`: the name is that of the copy
  if (words[0] === "docker-compose") words.shift(); else if (words[0] === "docker" && words[1] === "compose") words.splice(0, 2); else throw other();
  const found = { dir: at.length ? at[0][1] : ".", env, config: [], up: [], profiles: (env.COMPOSE_PROFILES || "").split(",").filter(Boolean), services: [] };
  const take = () => { const w = words.shift(), i = w.startsWith("--") ? w.indexOf("=") : -1; return i > 0 ? [w.slice(0, i), w.slice(i + 1)] : [w, null]; };
  const valued = (given) => { const v = given ?? words.shift(); if (v === undefined) throw other(); return v; };
  while (words.length && words[0].startsWith("-")) {
    const [name, given] = take();
    if (VALUED.dropped.includes(name)) { valued(given); continue; }
    if (!VALUED.config.includes(name)) throw other();
    const value = valued(given);
    if (name === "--profile") found.profiles.push(value); else found.config.push(LONG[name] || name, value);
  }
  if (words.shift() !== "up") throw other();
  while (words.length) {
    if (!words[0].startsWith("-")) { found.services.push(words.shift()); continue; }
    const [name, given] = take();
    if (UP.valued.includes(name)) found.up.push(name, valued(given));
    else if (UP.kept.includes(name)) found.up.push(name);
    else if (!UP.dropped.includes(name)) throw other();
  }
  const given = (flag) => { const i = found.config.indexOf(flag); return i < 0 ? null : found.config[i + 1]; };
  const file = given("--file") ?? env.COMPOSE_FILE?.split(env.COMPOSE_PATH_SEPARATOR || ":")[0];
  found.folder = given("--project-directory") ?? (file ? path.posix.dirname(file) : "."); // Compose calls the project after it, below `dir`
  return found;
}

// ── The databases ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// By the last part of the image's name. PostgreSQL is the one whose data can be copied; of the others it is only known that they are databases.
const POSTGRES = /(^|\/)(postgres|postgresql|postgis|pgvector|timescaledb|timescaledb-ha|supabase\/postgres)$/;
const OTHERS = /(^|\/)(mysql|mariadb|percona|mongo|mongodb|redis|redis-stack|redis-stack-server|valkey|keydb|elasticsearch|opensearch|clickhouse|clickhouse-server|influxdb|cassandra|couchdb|neo4j|minio|qdrant|weaviate|milvus|rabbitmq|meilisearch|typesense|mssql\/server|solr|etcd|surrealdb|cockroach)$/;
const imageName = (image) => String(image || "").replace(/@.*$/, "").replace(/:[^/:]*$/, "").toLowerCase();
const FILES = /^\/var\/lib\/postgresql(\/|$)|^\/bitnami\/postgresql(\/|$)|^\/home\/postgres\/pgdata(\/|$)/;
const isPostgres = (s) => POSTGRES.test(imageName(s.image)) || (s.volumes || []).some((v) => FILES.test(v.target));
/** Does this folder of the container hold the files of its database, or lie around them? */
const holdsFiles = (s, target) => FILES.test(target) || Boolean(s.environment?.PGDATA && `${s.environment.PGDATA}/`.startsWith(`${target.replace(/\/$/, "")}/`));
/** Where they lie when the file of the project says nothing → { target, env? }. The official image declares another folder from version 18 on, and a tag
 *  does not always say which one it is: a folder of its own below the one both have is right for every version. */
function filesOf(s) {
  const name = imageName(s.image);
  if (s.environment?.PGDATA) return { target: s.environment.PGDATA };
  if (/(^|\/)bitnami\//.test(name)) return { target: "/bitnami/postgresql" };
  if (/timescaledb-ha$/.test(name)) return { target: "/home/postgres/pgdata" };
  if (/supabase\/postgres$/.test(name)) return { target: "/var/lib/postgresql/data" };
  return { target: "/var/lib/postgresql", env: { PGDATA: "/var/lib/postgresql/cbase" } };
}
// A volume that is filled again by itself is no data.
const REFILLED = /(^|\/)(node_modules|vendor|target|venv|cache|tmp|\.[^/]+)(\/|$)/i;
const dataOf = (name, s) => {
  if (isPostgres(s)) return { name, copies: "dump" };
  const kept = (s.volumes || []).filter((v) => v.type === "volume" && v.source && !REFILLED.test(v.target));
  return kept.length || (OTHERS.test(imageName(s.image)) && (s.volumes || []).some((v) => v.type !== "tmpfs")) ? { name, copies: "none" } : null;
};

// ── What a service may say ────────────────────────────────────────────────────────────────────────────────────────────────
const SERVICE = new Set(["annotations", "attach", "blkio_config", "build", "cap_add", "cap_drop", "cgroup", "command", "configs", "cpu_count", "cpu_percent", "cpu_period", "cpu_quota",
  "cpu_rt_period", "cpu_rt_runtime", "cpu_shares", "cpus", "cpuset", "depends_on", "deploy", "develop", "dns", "dns_opt", "dns_search", "domainname", "entrypoint", "env_file", "environment",
  "expose", "external_links", "extra_hosts", "gpus", "group_add", "healthcheck", "hostname", "image", "init", "ipc", "isolation", "label_file", "labels", "links", "logging", "mac_address",
  "mem_limit", "mem_reservation", "mem_swappiness", "memswap_limit", "network_mode", "networks", "oom_kill_disable", "oom_score_adj", "pid", "pids_limit", "platform", "ports", "post_start",
  "pre_stop", "pull_policy", "read_only", "restart", "scale", "secrets", "security_opt", "shm_size", "stdin_open", "stop_grace_period", "stop_signal", "storage_opt", "sysctls", "tmpfs",
  "tty", "ulimits", "user", "userns_mode", "uts", "volumes", "volumes_from", "working_dir"]);
const VALUES = {
  network_mode: /^(none|bridge|default|service:.+)$/, ipc: /^(private|shareable|none|service:.+)$/, pid: /^service:.+$/, cgroup: /^private$/, uts: /^$/, userns_mode: /^$/,
  security_opt: /^no-new-privileges([:=]true)?$/,
  // What Docker gives a container anyway, and what stays inside of it.
  cap_add: /^(CAP_)?(AUDIT_WRITE|CHOWN|DAC_OVERRIDE|FOWNER|FSETID|IPC_LOCK|KILL|MKNOD|NET_BIND_SERVICE|NET_RAW|SETFCAP|SETGID|SETPCAP|SETUID|SYS_CHROOT|SYS_NICE|SYS_PTRACE)$/i,
};
const BUILD = new Set(["additional_contexts", "args", "cache_from", "context", "dockerfile", "dockerfile_inline", "extra_hosts", "isolation", "labels", "network", "no_cache", "platforms",
  "provenance", "pull", "sbom", "secrets", "shm_size", "target", "ulimits"]);
const NETWORK_OPTIONS = new Set(["com.docker.network.driver.mtu", "com.docker.network.bridge.enable_icc", "com.docker.network.bridge.enable_ip_masquerade"]);
const says = (v) => !(v === null || v === undefined || v === false || v === "" || (typeof v === "object" && !Object.keys(v).length));
const words = (v) => (typeof v === "string" ? v : JSON.stringify(v)).slice(0, 80);
/** What of these settings nobody knows here, or knows as a way out → its names */
function strange(name, settings, known, prefix = "") {
  return Object.entries(settings).filter(([k, v]) => says(v) && !k.startsWith("x-")).flatMap(([k, v]) => {
    if (!known.has(k)) return [`${prefix}${k}${v === true ? "" : `: ${words(v)}`} (${name})`];
    return prefix || !VALUES[k] ? [] : [v].flat().filter((x) => !VALUES[k].test(x)).map((x) => `${k}: ${x} (${name})`);
  });
}
/** A volume with options is a way to mount anything: a folder of the copy, or memory. */
const mountsInside = ({ driver, driver_opts: o }, inside) => (!says(driver) || driver === "local")
  && (!says(o) || o.type === "tmpfs" || (["none", "bind"].includes(o.type) && /(^|,)r?bind(,|$)/.test(o.o || "") && typeof o.device === "string" && inside(o.device)));

// ── The model ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const LOOPBACK = "127.0.0.1";
const keysOf = (x) => (Array.isArray(x) ? x : Object.keys(x || {}));
function neededBy(service) {
  const shared = ["network_mode", "ipc", "pid"].map((k) => /^service:(.+)$/.exec(service[k] || "")?.[1]);
  return [...keysOf(service.depends_on), ...(service.links || []).map((l) => l.split(":")[0]), ...(service.volumes_from || []).filter((v) => !v.startsWith("container:")).map((v) => v.split(":")[0]), ...shared].filter(Boolean);
}

/**
 * @param {object} model  what `docker compose --profile "*" config --format json` printed
 * @param {object} o      { services: the wanted ones, none: all that are switched on; profiles; root: the folder of the copy; paths; alone: without what they need }
 */
export function adapted(model, { services: wanted = [], profiles = [], root, paths = "posix", alone = false }) {
  const all = model.services || {};
  const missing = wanted.filter((n) => !Object.hasOwn(all, n));
  if (missing.length) throw new CodeError("COMPOSE_SERVICE", T`The Compose file of the project has no service ${missing.join(", ")}.`);
  const on = (s) => !s.profiles?.length || s.profiles.some((p) => profiles.includes(p) || profiles.includes("*"));
  const named = wanted.length ? wanted : Object.keys(all).filter((n) => on(all[n]));
  const needed = new Set();
  const add = (name) => { if (needed.has(name) || !Object.hasOwn(all, name)) return; needed.add(name); if (!alone) neededBy(all[name]).forEach(add); };
  named.forEach(add);
  if (!needed.size) throw new CodeError("COMPOSE_SERVICE", T("The Compose file of the project names no service that could be started."));

  const p = path[paths === "win32" ? "win32" : "posix"];
  const outside = new Set();
  const inside = (file) => { const rel = p.relative(root, file); return rel === "" || (rel !== ".." && !rel.startsWith(`..${p.sep}`) && !p.isAbsolute(rel)); };
  const used = new Set();
  const folder = (file) => { if (typeof file === "string" && p.isAbsolute(file)) (inside(file) ? used : outside).add(file); };
  const next = { services: {} }, volumes = {}, ports = [], data = [], images = [];
  // The names under which this project builds: a service that only names such an image gets what it is built from.
  const built = new Map(Object.values(all).filter((s) => s.build).flatMap((s) => [s.image, ...(s.build.tags || [])].filter(Boolean).map((image) => [image, s.build])));
  for (const name of needed) {
    const s = structuredClone(all[name]);
    const { image } = s;
    delete s.container_name; delete s.profiles;
    if (!s.build && built.has(image)) { s.build = structuredClone(built.get(image)); delete s.pull_policy; }
    if (s.build) for (const k of ["tags", "cache_to"]) delete s.build[k];
    if (s.deploy) delete s.deploy.restart_policy;
    for (const x of strange(name, s, SERVICE)) outside.add(x);
    s.restart = "no";
    for (const hook of [...(s.post_start || []), ...(s.pre_stop || [])]) if (hook.privileged) outside.add(`privileged (${name})`);
    for (const l of s.external_links || []) outside.add(`external_links: ${l} (${name})`);
    for (const v of s.volumes_from || []) if (v.startsWith("container:")) outside.add(`volumes_from: ${v} (${name})`);
    // One for every address of the machine and one for IPv6 are the same now, and Docker gives a port away only once.
    s.ports = [...new Map((s.ports || []).map((x) => ({ ...x, host_ip: LOOPBACK })).map((x) => [JSON.stringify([x.target, x.published, x.protocol]), x])).values()];
    for (const x of s.ports) for (const port of range(x.published)) ports.push({ service: name, port, protocol: x.protocol || "tcp" });
    const found = dataOf(name, s), dump = found?.copies === "dump";
    const own = (target, i = 0) => { const key = `${name}-data${i || ""}`; volumes[key] = {}; return { type: "volume", source: key, target, volume: {} }; };
    s.volumes = (s.volumes || []).map((v, i) => {
      const files = dump && holdsFiles(s, v.target);
      if (v.type === "bind") {
        folder(v.source);
        return files && inside(v.source) ? own(v.target, i) : v;
      }
      if (files && (v.type === "tmpfs" || (v.type === "volume" && !v.source))) return own(v.target, i);
      if (!["volume", "tmpfs", "image"].includes(v.type)) outside.add(`${v.type}: ${v.source || v.target}`);
      if (v.type === "volume" && v.source && !Object.hasOwn(volumes, v.source)) volumes[v.source] = { ...model.volumes?.[v.source] };
      return v;
    });
    if (dump) {
      const memory = [s.tmpfs || []].flat(), held = memory.filter((t) => holdsFiles(s, t.split(":")[0]));
      if (held.length) { s.tmpfs = memory.filter((t) => !held.includes(t)); s.volumes.push(own(held[0].split(":")[0], s.volumes.length)); }
      const { target, env } = filesOf(s), there = s.volumes.filter((v) => holdsFiles(s, v.target));
      if (!there.length) s.volumes.push(own(target));
      // A volume above the folder an older image declares would stay empty beside it.
      if (env && there.every((v) => v.target.replace(/\/$/, "") === target)) s.environment = { ...s.environment, ...env };
    }
    if (s.build) {
      const { build } = s;
      delete s.image; // the name Compose gives it is that of the copy
      for (const x of strange(name, build, BUILD, "build.")) outside.add(x);
      if (says(build.network) && !["default", "none"].includes(build.network)) outside.add(`build.network: ${build.network} (${name})`);
      folder(build.context);
      if (p.isAbsolute(build.context || "") && says(build.dockerfile)) folder(p.resolve(build.context, build.dockerfile));
      for (const extra of Object.values(build.additional_contexts || {})) folder(extra);
    } else if (image) images.push(image);
    // Of a database that is copied only the volume with its files: another one may be shared, and nobody asked about it.
    if (found) data.push({ ...found, volumes: s.volumes.filter((v) => v.type === "volume" && v.source && (!dump || holdsFiles(s, v.target))).map((v) => v.source) });
    next.services[name] = s;
  }
  for (const [key, v] of Object.entries(volumes)) {
    if (v.external || !mountsInside(v, (file) => p.isAbsolute(file) && inside(file))) outside.add(`volume: ${v.name || key}`);
    if (["none", "bind"].includes(v.driver_opts?.type)) folder(v.driver_opts.device);
    delete v.name;
  }
  if (Object.keys(volumes).length) next.volumes = volumes;
  const usedOf = (kind, of) => [...new Set(Object.values(next.services).flatMap(of))].filter((k) => Object.hasOwn(model[kind] || {}, k));
  const part = (kind, of) => {
    const keys = usedOf(kind, of);
    if (!keys.length) return;
    next[kind] = Object.fromEntries(keys.map((k) => {
      const { name, ...rest } = model[kind][k];
      const bridge = (!says(rest.driver) || rest.driver === "bridge") && Object.keys(rest.driver_opts || {}).every((o) => NETWORK_OPTIONS.has(o));
      if (rest.external || (kind === "networks" && !bridge)) outside.add(`${kind.replace(/s$/, "")}: ${name || k}`);
      folder(rest.file);
      return [k, rest];
    }));
  };
  part("networks", (s) => ["default", ...keysOf(s.networks)]);
  part("secrets", (s) => [...(s.secrets || []), ...(s.build?.secrets || [])].map((x) => x.source));
  part("configs", (s) => (s.configs || []).map((x) => x.source));
  leadsOut([...outside]);
  return { model: next, named, services: [...needed], images: [...new Set(images)], ports, data, paths: [...used] };
}
function range(published) {
  const [from, to = from] = String(published ?? "").split("-").map(Number);
  return Number.isInteger(from) && from > 0 && to >= from && to - from < 1000 ? Array.from({ length: to - from + 1 }, (_, i) => from + i) : [];
}
