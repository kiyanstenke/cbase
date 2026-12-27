// PostgreSQL out of one container into another: what is asked and done inside of them, through `docker exec`. `source` and `target` are places
// { inst, id, cwd }: the instance or the machine, and the container there.
//
//   aboutSource(source, o)        → { bytes, dbs:[{ name, bytes }], roles:[name] } when it answers; `roles`: users of it beside its administrators
//   ready(place, o)               waits until its server answers; throws DATA_FAILED after `o.rounds` seconds
//   copyRoles(source, target, o)  the users of the source that are missing in the target, with what they may do but WITHOUT their passwords
//   pour(source, target, db, o)   one database, made anew there under its own name
//
// `pg_dump` and `pg_restore` run in the containers, so their versions fit their servers and nobody needs PostgreSQL beside them; what the one writes the other
// reads through the channel, and no dump lies on a disk. User and password come from the environment of the container itself.
//
// THE PORT is the one of the socket its server has: a project may let it listen on another one. While an image prepares a new database its server listens on
// no address yet, so only one that answers on 127.0.0.1 counts.
// USERS. Rows of a table may be meant for a user, and a setting for one in this database: without that user the whole copy would fail. Owners and grants of
// tables stay behind (`--no-owner --no-acl`), and passwords too: the card and the agent are told.
// OPEN SESSIONS of the target, such as the worker of an extension, would hold up the removal of the empty database that is there: they are ended with it.
import { PassThrough } from "node:stream";
import { T } from "../i18n.js";
import { closeStdin, streamIntoStdin } from "../providers/kind-stdin.js";
import * as store from "../store.js";
import { CodeError } from "./code-way.js";
import { DOCKER_MS, begin, collected, docker, goesOn, saidBy } from "./docker-there.js";

const DAY_MS = 86_400_000;
const PORT = 'for s in /var/run/postgresql/.s.PGSQL.* /tmp/.s.PGSQL.*; do case "$s" in *.lock|*"*"*) ;; *) PGPORT="${s##*.}"; export PGPORT; break ;; esac; done; ';
// As the images name them: the official one and those that follow it, then the other widespread one.
const WHO = `PGUSER="\${POSTGRES_USER:-\${POSTGRESQL_USERNAME:-postgres}}"; PGPASSWORD="\${POSTGRES_PASSWORD:-\${POSTGRESQL_PASSWORD:-}}"; f="\${POSTGRES_PASSWORD_FILE:-\${POSTGRESQL_PASSWORD_FILE:-}}"; `
  + `if [ -z "$PGPASSWORD" ] && [ -n "$f" ]; then PGPASSWORD=$(cat "$f"); fi; export PGUSER PGPASSWORD; ${PORT}`;
// Its own end: whoever ends `docker exec` does not end what runs in the container.
const READY = `${WHO}n=0; until pg_isready -q -h 127.0.0.1; do n=$((n+1)); if [ "$n" -ge "$1" ]; then exit 75; fi; sleep 1; ${PORT}done`;
const ASK = `${WHO}exec psql -X -A -t -F "$1" -d template1 -c "$2"`;
const DATABASES = "SELECT datname, pg_database_size(oid) FROM pg_database WHERE NOT datistemplate AND datallowconn ORDER BY datname";
const USERS = "SELECT rolname FROM pg_roles WHERE rolname !~ '^pg_' AND NOT rolsuper ORDER BY rolname";
const may = (column, word) => `CASE WHEN ${column} THEN '${word}' ELSE 'NO${word}' END`;
// Lines for psql: each makes one user, unless there is one of that name.
const MAKE_USERS = "SELECT format('SELECT %L WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = %L)\\gexec', format('CREATE ROLE %I WITH %s', rolname, concat_ws(' ', "
  + [may("rolsuper", "SUPERUSER"), may("rolinherit", "INHERIT"), may("rolcreaterole", "CREATEROLE"), may("rolcreatedb", "CREATEDB"), may("rolcanlogin", "LOGIN"), may("rolreplication", "REPLICATION"),
    may("rolbypassrls", "BYPASSRLS"), "'CONNECTION LIMIT ' || rolconnlimit"].join(", ") + ")), rolname) FROM pg_roles WHERE rolname !~ '^pg_' ORDER BY oid";
// One that may not be made (an image whose user is no administrator) is no reason to stop: a row that needs it says so.
const TAKE_USERS = `${WHO}exec psql -X -q -d template1`;
const DUMP = `${WHO}export PGDATABASE="$1"; exec pg_dump -Fc`;
// Before version 13 nothing ends sessions together with their database.
const EMPTY = `${WHO}s() { psql -X -q -v ON_ERROR_STOP=1 -v db="$1" -d template1; }; echo 'DROP DATABASE IF EXISTS :"db" WITH (FORCE);' | s "$1" 2>/dev/null `
  + `|| { echo "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = :'db';" | s "$1" >/dev/null; echo 'DROP DATABASE IF EXISTS :"db";' | s "$1"; }`;
const RESTORE = `${WHO}exec pg_restore --exit-on-error --clean --if-exists --create --no-owner --no-acl -d template1`;
const inside = (id, script, ...args) => ["exec", "-i", id, "sh", "-c", script, "sh", ...args];
const run = ({ inst, id, cwd }, script, args, o) => docker(inst, inside(id, script, ...args.map(String)), { cwd, ...o });
const nameOf = (inst) => store.getMachine(inst.machineId)?.name || inst.machineId;

export async function ready(place, { rounds, signal }) {
  try { await run(place, READY, [rounds], { deadlineMs: DOCKER_MS.begin, signal }); } catch (e) {
    goesOn(signal);
    if (e?.code !== "DOCKER_FAILED") throw e;
    throw new CodeError("DATA_FAILED", place.inst?.kind === "machine" ? T`The database on ${nameOf(place.inst)} did not begin to answer.` : T("The database on the server does not answer on 127.0.0.1 in its container."));
  }
}
const rowsOf = (stdout) => stdout.split("\n").filter(Boolean).map((l) => l.split("\t"));
export async function aboutSource(source, { rounds, signal }) {
  await ready(source, { rounds, signal });
  const ask = async (sql) => rowsOf((await run(source, ASK, ["\t", sql], { signal })).stdout);
  const dbs = (await ask(DATABASES)).map(([name, bytes]) => ({ name, bytes: Number(bytes) || 0 }));
  return { dbs, bytes: dbs.reduce((n, d) => n + d.bytes, 0), roles: (await ask(USERS)).map(([name]) => name) };
}
export async function copyRoles(source, target, { signal }) {
  const { stdout } = await run(source, ASK, ["", MAKE_USERS], { signal });
  if (stdout.trim()) await run(target, TAKE_USERS, [], { signal, input: stdout });
}

/** The input of `pg_restore` ends only when `pg_dump` has ended well: a cut dump is never taken for a whole one. */
export async function pour(from, to, db, { signal }) {
  await run(to, EMPTY, [db], { signal });
  const reader = begin(to.inst, "docker", inside(to.id, RESTORE), { deadlineMs: DAY_MS, signal });
  let writer;
  try { writer = begin(from.inst, "docker", inside(from.id, DUMP, db), { cwd: from.cwd, deadlineMs: DAY_MS, signal }); } catch (e) { reader.stdout.resume(); reader.stderr.resume(); reader.kill("SIGTERM"); throw e; }
  closeStdin(writer);
  const input = new PassThrough();
  writer.stdout.pipe(input, { end: false });
  streamIntoStdin(reader, input);
  const said = [collected(writer.stderr, 64 * 1024), collected(reader.stderr, 64 * 1024)];
  reader.stdout.resume();
  const over = (child) => new Promise((resolve) => { child.once("error", (e) => resolve({ error: e })); child.once("close", (code) => resolve({ code, end: child.end })); });
  const [writing, reading] = [over(writer), over(reader)];
  let cut = false;
  void reading.then(() => { cut = true; writer.stdout.unpipe(input); writer.stdout.resume(); writer.kill("SIGTERM"); });
  const wrote = await writing;
  const early = cut; // the reader ended first: its reason counts
  if (wrote.code === 0 && !early) input.end(); else { input.destroy(); reader.kill("SIGTERM"); }
  const read = await reading;
  goesOn(signal);
  if (read.error || (read.end && read.end.ended !== "self" && (early || wrote.code === 0))) throw read.error || new CodeError("MACHINE_LOST", T("The connection or the machine was gone."));
  if (!early && wrote.code !== 0) throw wrote.error || new CodeError("DATA_FAILED", T`The data of ${db} could not be read on the server: ${saidBy({ code: wrote.code, stderr: said[0].text(), stdout: "" })}`);
  if (read.code !== 0) throw new CodeError("DATA_FAILED", failedRestore(db, said[1].text(), read.code, to.inst));
}
function failedRestore(db, stderr, code, inst) {
  const extension = /extension "([^"]+)" is not available|\/([\w-]+)\.control"/.exec(stderr);
  if (extension) return T`The image of the database on ${nameOf(inst)} does not have the extension ${extension[1] || extension[2]}. Start the database empty, or use an image that has it.`;
  const line = stderr.split("\n").find((l) => /error:/i.test(l)) || stderr.trim().split("\n")[0] || "";
  return T`The data of ${db} could not be restored on ${nameOf(inst)}: ${line.slice(0, 300) || saidBy({ code, stderr: "", stdout: "" })}`;
}
