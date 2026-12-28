// The connected machines of the user, as this backend last knew them, and the folders its chats work in there. Rows only: who may run
// where is decided at the gateway and on the machine itself, never by these tables.
//   machines           one row per machine the gateway named or that said hello; `platform` is only shown, `can` names what it reported,
//                      `grants` what may work there ({ grant, kind, ref, name, confirmed, approved }), `state` 'stopped': the person halted it
//   machine_copies     one row per folder: kind 'copy' (a clone cbase made) or 'folder' (one a person chose). `root` and `case_sensitive`
//                      are the machine's own words (NULL = not measured). `chat_id` = who created it; which chats WORK in it is
//                      `chats.instance = "machine-<id>"`. A row ends as 'removed'; only a 'ready' one can be worked in. `about`: what
//                      machines/copies.js notes of it (names, files that went along, a move that is under way); `dirty`: work since the last fetch
//   machine_projects   per project the default machine and the files outside Git that travel along; NULL = never asked, [] = none. `when_away`: what a new copy
//                      begins with ('server' or NULL = wait, machines/away.js), `away_minutes` and `back_minutes`: how long that waits, NULL = as the server is set
//   machine_trust      what a person answered about running what lies in a folder there (lsp/there.js): 'yes' or 'no', no row = never asked or taken back.
//                      `place`: the folder, of a worktree that of its repository; for the clones cbase made `copies:<project>`, one answer for all of them.
//                      It goes with the machine, with the project, and that of a folder when no row names the folder any more
//   machine_trash      the copies of workspaces that are gone which go to the trash of their machine, until that has answered (machines/trash.js): what is needed
//                      for it and to tell of it, because nothing else names them any more. It goes with the machine
//   machine_services   the services of a copy; `run_key` is the key of the process on the machine. `data:…`: a database of it (machines/data.js)
// No foreign keys. Deleting a project or a workspace deletes these rows and frees the chats bound to them (store/workspaces.js); deleting a
// chat only empties `chat_id` (chats/erase.js). The folder on the machine is not the data layer's business.
// Registration "machines" in store.js.
import crypto from "node:crypto";
import { db, inOneTransaction } from "./db.js";

const MACHINE_COPY_STATES = Object.freeze(["building", "ready", "error", "removed"]);

function initMachinesSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS machines (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      platform TEXT NOT NULL,
      paths TEXT NOT NULL DEFAULT 'posix' CHECK (paths IN ('posix', 'win32')),
      can TEXT NOT NULL DEFAULT '[]',
      version TEXT NOT NULL DEFAULT '',
      max_chats INTEGER NOT NULL DEFAULT 2,
      grants TEXT NOT NULL DEFAULT '[]',
      state TEXT NOT NULL DEFAULT 'ok' CHECK (state IN ('ok', 'stopped')),
      checks TEXT NOT NULL DEFAULT '{}',
      last_seen_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS machine_copies (
      id TEXT PRIMARY KEY,
      machine_id TEXT NOT NULL,
      project_id TEXT,
      workspace_id TEXT NOT NULL,
      chat_id TEXT,
      kind TEXT NOT NULL CHECK (kind IN ('copy', 'folder')),
      root TEXT NOT NULL,
      case_sensitive INTEGER,
      state TEXT NOT NULL CHECK (state IN ('building', 'ready', 'error', 'removed')),
      from_instance TEXT,
      repos TEXT NOT NULL DEFAULT '[]',
      fetched_at INTEGER,
      error TEXT NOT NULL DEFAULT '',
      about TEXT NOT NULL DEFAULT '{}',
      dirty INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_machine_copies_machine ON machine_copies(machine_id, state);
    CREATE INDEX IF NOT EXISTS idx_machine_copies_project ON machine_copies(project_id);
    CREATE TABLE IF NOT EXISTS machine_projects (
      project_id TEXT PRIMARY KEY,
      default_machine TEXT,
      extra_files TEXT,
      when_away TEXT,
      away_minutes INTEGER,
      back_minutes INTEGER
    );
    CREATE TABLE IF NOT EXISTS machine_trust (
      machine_id TEXT NOT NULL,
      place TEXT NOT NULL,
      project_id TEXT,
      answer TEXT NOT NULL CHECK (answer IN ('yes', 'no')),
      answered_at INTEGER NOT NULL,
      PRIMARY KEY (machine_id, place)
    );
    CREATE TABLE IF NOT EXISTS machine_trash (
      copy_id TEXT PRIMARY KEY,
      machine_id TEXT NOT NULL,
      workspace_name TEXT NOT NULL,
      root TEXT NOT NULL,
      data TEXT NOT NULL DEFAULT '[]',
      project_id TEXT NOT NULL,
      mirrors TEXT NOT NULL DEFAULT '[]'
    );
    CREATE TABLE IF NOT EXISTS machine_services (
      copy_id TEXT NOT NULL,
      service_id TEXT NOT NULL,
      state TEXT NOT NULL,
      data TEXT NOT NULL DEFAULT '',
      port INTEGER,
      run_key TEXT,
      started_at INTEGER,
      PRIMARY KEY (copy_id, service_id)
    );
  `);
  const have = new Set(db.prepare("PRAGMA table_info(machine_projects)").all().map((c) => c.name));
  for (const [name, type] of [["when_away", "TEXT"], ["away_minutes", "INTEGER"], ["back_minutes", "INTEGER"]]) if (!have.has(name)) db.exec(`ALTER TABLE machine_projects ADD COLUMN ${name} ${type}`);
}

const orNull = (v) => (v === undefined || v === "" ? null : v);
const parsed = (text) => (text === null ? null : JSON.parse(text));

// One table's fields: the name in the code → [column, into the row, out of the row]. A field that is not given stays as it is; an unknown
// one throws instead of vanishing.
const plain = (column) => [column, (v) => v, (v) => v];
const json = (column) => [column, (v) => (v === null ? null : JSON.stringify(v)), parsed];
const MACHINE = {
  name: plain("name"), platform: json("platform"), paths: plain("paths"), can: json("can"), version: plain("version"), maxChats: plain("max_chats"),
  grants: json("grants"), state: plain("state"), checks: json("checks"), lastSeenAt: plain("last_seen_at"),
};
const COPY = {
  machineId: plain("machine_id"), projectId: ["project_id", orNull, (v) => v], workspaceId: plain("workspace_id"), chatId: ["chat_id", orNull, (v) => v], kind: plain("kind"),
  root: plain("root"), caseSensitive: ["case_sensitive", (v) => (v === null || v === undefined ? null : v ? 1 : 0), (v) => (v === null ? null : v === 1)], state: plain("state"),
  fromInstance: ["from_instance", orNull, (v) => v], repos: json("repos"), fetchedAt: plain("fetched_at"), error: plain("error"),
  about: json("about"), dirty: ["dirty", (v) => (v ? 1 : 0), (v) => v === 1],
  createdAt: plain("created_at"), updatedAt: plain("updated_at"),
};
const PROJECT = { defaultMachine: ["default_machine", orNull, (v) => v], extraFiles: json("extra_files"), whenAway: ["when_away", orNull, (v) => v], awayMinutes: plain("away_minutes"), backMinutes: plain("back_minutes") };
const SERVICE = { state: plain("state"), data: plain("data"), port: plain("port"), runKey: plain("run_key"), startedAt: plain("started_at") };

function columns(fields, given) {
  return Object.entries(given).map(([k, v]) => {
    if (!Object.hasOwn(fields, k)) throw new TypeError(`machines: unknown field "${k}"`);
    return [fields[k][0], fields[k][1](v)];
  });
}
const fromRow = (fields, keys, r) => (r ? { ...Object.fromEntries(Object.entries(keys).map(([k, c]) => [k, r[c]])), ...Object.fromEntries(Object.entries(fields).map(([k, [c, , out]]) => [k, out(r[c])])) } : null);

/** Change exactly the given fields of the row, or insert it (an upsert statement would demand every NOT NULL column each time). */
function save(table, keys, fields, given) {
  const set = columns(fields, given);
  const where = Object.keys(keys).map((c) => `${c} = ?`).join(" AND ");
  if (db.prepare(`SELECT 1 FROM ${table} WHERE ${where}`).get(...Object.values(keys))) {
    if (set.length) db.prepare(`UPDATE ${table} SET ${set.map(([c]) => `${c} = ?`).join(", ")} WHERE ${where}`).run(...set.map(([, v]) => v), ...Object.values(keys));
    return;
  }
  const names = [...Object.keys(keys), ...set.map(([c]) => c)];
  db.prepare(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join(", ")})`).run(...Object.values(keys), ...set.map(([, v]) => v));
}

// ── Machines ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
const mapMachine = (r) => fromRow(MACHINE, { id: "id" }, r);
const getMachine = (id) => mapMachine(db.prepare("SELECT * FROM machines WHERE id = ?").get(String(id ?? "")));
const listMachines = () => db.prepare("SELECT * FROM machines ORDER BY name COLLATE NOCASE, id").all().map(mapMachine);
/** The first time `name` and `platform` are needed; later only what changed. */
const saveMachine = (id, fields) => { save("machines", { id: String(id) }, MACHINE, fields); return getMachine(id); };
/** Forget a machine and everything that lay on it. The chats bound to its copies are freed (main). */
const forgetMachine = (id) => inOneTransaction(() => {
  dropCopies("machine_id = ?", String(id));
  db.prepare("UPDATE machine_projects SET default_machine = NULL WHERE default_machine = ?").run(String(id));
  db.prepare("DELETE FROM machine_trust WHERE machine_id = ?").run(String(id));
  db.prepare("DELETE FROM machine_trash WHERE machine_id = ?").run(String(id));
  return db.prepare("DELETE FROM machines WHERE id = ?").run(String(id)).changes > 0;
});

// ── Copies ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
const ID_LETTERS = "abcdefghijklmnopqrstuvwxyz0123456789";
const newCopyId = () => Array.from({ length: 10 }, () => ID_LETTERS[crypto.randomInt(ID_LETTERS.length)]).join("");
const mapCopy = (r) => fromRow(COPY, { id: "id" }, r);
const getMachineCopy = (id) => mapCopy(db.prepare("SELECT * FROM machine_copies WHERE id = ?").get(String(id ?? "")));
/** `state` is "building" unless given: a copy is bound to a chat only when it is ready. */
function createMachineCopy(fields) {
  const id = newCopyId();
  const now = Date.now();
  save("machine_copies", { id }, COPY, { state: "building", root: "", createdAt: now, updatedAt: now, ...fields });
  return getMachineCopy(id);
}
function changeMachineCopy(id, fields) {
  if (!getMachineCopy(id)) return null; // gone meanwhile: a change never creates one
  save("machine_copies", { id: String(id) }, COPY, { ...fields, updatedAt: Date.now() });
  if (fields.state === "removed") forgetTrustOfNobody();
  return getMachineCopy(id);
}
/** Every copy that is not removed, filtered by what is given. */
function listMachineCopies({ machineId, projectId, chatId } = {}) {
  const where = [["machine_id", machineId], ["project_id", projectId], ["chat_id", chatId]].filter(([, v]) => v !== undefined);
  return db.prepare(`SELECT * FROM machine_copies WHERE state != 'removed'${where.map(([c]) => ` AND ${c} = ?`).join("")} ORDER BY created_at, rowid`)
    .all(...where.map(([, v]) => String(v))).map(mapCopy);
}
/** The chats that work in this copy, archived ones too. */
const chatsInMachineCopy = (id) => db.prepare("SELECT id FROM chats WHERE instance = ? ORDER BY created_at, rowid").all(`machine-${id}`).map((r) => r.id);

// Folders on a machine are gone: the turns that work there end (machines/adopt.js `released`) — of the chats bound to them, and of those that have
// moved on already and whose last turn still works there. A setter, as in store/project-instances.js; told behind the transaction, all of
// whose work is synchronous.
let releasedObserver = null;
const setMachineReleaseObserver = (fn) => { releasedObserver = fn; };
// The same for the copies that had services or data of them (machines/services.js).
let servicesObserver = null;
const setMachineServicesObserver = (fn) => { servicesObserver = fn; };

// `where` is a constant of this file. The binding of a chat falls with the row: it would be locked for ever.
function dropCopies(where, value) {
  const chats = db.prepare(`SELECT id FROM chats WHERE instance IN (SELECT 'machine-' || id FROM machine_copies WHERE ${where})
    UNION SELECT chat_id FROM active_runs WHERE machine_copy IN (SELECT id FROM machine_copies WHERE ${where})`).all(value, value).map((r) => r.id);
  if (chats.length) queueMicrotask(() => { try { releasedObserver?.(chats); } catch (e) { console.error("[machines] released chats:", e?.message || e); } });
  db.prepare(`UPDATE chats SET instance = NULL WHERE instance IN (SELECT 'machine-' || id FROM machine_copies WHERE ${where})`).run(value);
  const working = db.prepare(`SELECT DISTINCT copy_id AS id FROM machine_services WHERE copy_id IN (SELECT id FROM machine_copies WHERE ${where})`).all(value).map((r) => r.id);
  if (working.length) queueMicrotask(() => { try { servicesObserver?.(working); } catch (e) { console.error("[machines] services of folders that are gone:", e?.message || e); } });
  db.prepare(`DELETE FROM machine_services WHERE copy_id IN (SELECT id FROM machine_copies WHERE ${where})`).run(value);
  db.prepare(`DELETE FROM machine_copies WHERE ${where}`).run(value);
  forgetTrustOfNobody();
}
/** For store/workspaces.js, inside its transaction and BEFORE the projects go. */
function deleteMachineRowsOfProject(projectId) {
  dropCopies("project_id = ?", projectId);
  db.prepare("DELETE FROM machine_trust WHERE place = ?").run(copiesOf(projectId));
  db.prepare("DELETE FROM machine_projects WHERE project_id = ?").run(projectId);
}
function deleteMachineRowsOfWorkspace(workspaceId) {
  dropCopies("workspace_id = ?", workspaceId);
  db.prepare(`DELETE FROM machine_trust WHERE place IN (SELECT '${copiesOf("")}' || id FROM projects WHERE workspace_id = ?)`).run(workspaceId);
  db.prepare("DELETE FROM machine_projects WHERE project_id IN (SELECT id FROM projects WHERE workspace_id = ?)").run(workspaceId);
}
/** A deleted chat: its copies stay (others may work there, the code may not be back yet), only their creator is gone. Copies nobody works in and
 *  nobody made any more are told to the observer (machines/copies.js): they may go once their work is back. */
let idleCopyObserver = null;
const setMachineCopyIdleObserver = (fn) => { idleCopyObserver = fn; };
const releaseMachineCopies = (chatId) => {
  db.prepare("UPDATE machine_copies SET chat_id = NULL WHERE chat_id = ?").run(String(chatId));
  const idle = idleMachineCopies();
  if (idle.length) queueMicrotask(() => { try { idleCopyObserver?.(idle); } catch (e) { console.error("[machines] idle copies:", e?.message || e); } });
};
const idleMachineCopies = () => db.prepare(`SELECT id FROM machine_copies WHERE kind = 'copy' AND state != 'removed' AND chat_id IS NULL AND json_extract(about, '$.away') IS NULL
  AND NOT EXISTS (SELECT 1 FROM chats WHERE instance = 'machine-' || machine_copies.id) ORDER BY rowid`).all().map((r) => r.id);

// ── Trust ────────────────────────────────────────────────────────────────────────
const copiesOf = (projectId) => `copies:${projectId}`; // no path begins like this
const isClone = (copy) => copy.kind === "copy" && Boolean(copy.projectId);
const trustPlace = (copy) => (isClone(copy) ? copiesOf(copy.projectId) : copy.about.main || copy.root);
const TRUSTED_FOLDER = `machine_id = ? AND project_id = ? AND answer = 'yes' AND place NOT LIKE '${copiesOf("%")}'`;
/** "yes" | "no" | null: nobody has answered. A folder of the project that is trusted there answers for the clones of it, never the other way round, and
 *  never for another folder. */
function machineTrust(copy) {
  const own = db.prepare("SELECT answer FROM machine_trust WHERE machine_id = ? AND place = ?").get(copy.machineId, trustPlace(copy))?.answer;
  return own || (isClone(copy) && db.prepare(`SELECT 1 FROM machine_trust WHERE ${TRUSTED_FOLDER}`).get(copy.machineId, copy.projectId) ? "yes" : null);
}
/** `answer` null takes back whatever answers for this folder. */
const setMachineTrust = (copy, answer) => inOneTransaction(() => {
  if (answer) {
    db.prepare("INSERT OR REPLACE INTO machine_trust (machine_id, place, project_id, answer, answered_at) VALUES (?, ?, ?, ?, ?)").run(copy.machineId, trustPlace(copy), copy.projectId, answer, Date.now());
    return;
  }
  db.prepare("DELETE FROM machine_trust WHERE machine_id = ? AND place = ?").run(copy.machineId, trustPlace(copy));
  if (isClone(copy)) db.prepare(`DELETE FROM machine_trust WHERE ${TRUSTED_FOLDER}`).run(copy.machineId, copy.projectId);
});
const forgetTrustOfNobody = () => db.prepare(`DELETE FROM machine_trust WHERE place NOT LIKE '${copiesOf("%")}' AND NOT EXISTS (SELECT 1 FROM machine_copies c
  WHERE c.machine_id = machine_trust.machine_id AND c.state != 'removed' AND (c.root = machine_trust.place OR json_extract(c.about, '$.main') = machine_trust.place))`).run();

// ── On their way to the trash ────────────────────────────────────────────────────────────────────────────────────────────
const TRASH = { machineId: plain("machine_id"), workspaceName: plain("workspace_name"), root: plain("root"), data: json("data"), projectId: plain("project_id"), mirrors: json("mirrors") };
const saveMachineTrash = (copyId, fields) => save("machine_trash", { copy_id: String(copyId) }, TRASH, fields);
const listMachineTrash = (machineId) => db.prepare("SELECT * FROM machine_trash WHERE machine_id = ? ORDER BY rowid").all(String(machineId)).map((r) => fromRow(TRASH, { copyId: "copy_id" }, r));
const dropMachineTrash = (copyId) => db.prepare("DELETE FROM machine_trash WHERE copy_id = ?").run(String(copyId));

// ── Projects and services ────────────────────────────────────────────────────────────────────────────────────────────────
const machineProject = (projectId) => fromRow(PROJECT, { projectId: "project_id" }, db.prepare("SELECT * FROM machine_projects WHERE project_id = ?").get(String(projectId)))
  || { projectId: String(projectId), defaultMachine: null, extraFiles: null, whenAway: null, awayMinutes: null, backMinutes: null };
const saveMachineProject = (projectId, fields) => { save("machine_projects", { project_id: String(projectId) }, PROJECT, fields); return machineProject(projectId); };

const SERVICE_KEYS = { copyId: "copy_id", serviceId: "service_id" };
const listMachineServices = (copyId) => db.prepare("SELECT * FROM machine_services WHERE copy_id = ? ORDER BY service_id").all(String(copyId)).map((r) => fromRow(SERVICE, SERVICE_KEYS, r));
const machineService = (copyId, serviceId) => fromRow(SERVICE, SERVICE_KEYS, db.prepare("SELECT * FROM machine_services WHERE copy_id = ? AND service_id = ?").get(String(copyId), String(serviceId)));
const saveMachineService = (copyId, serviceId, fields) => { save("machine_services", { copy_id: String(copyId), service_id: String(serviceId) }, SERVICE, fields); return machineService(copyId, serviceId); };
/** The copies in which this service of a project runs, as far as this server knows. */
/** The databases and volumes a copy has in the Docker of its machine, by name. */
const machineDatabases = (copyId) => listMachineServices(copyId).filter((s) => s.data).map((s) => s.serviceId.replace(/^data:/, ""));
const copiesWithService = (serviceId) => db.prepare("SELECT copy_id FROM machine_services WHERE service_id = ? AND run_key IS NOT NULL").all(String(serviceId)).map((r) => getMachineCopy(r.copy_id)).filter(Boolean);
/** Of a copy that is gone, or one row. */
const dropMachineServices = (copyId, serviceId = null) => db.prepare("DELETE FROM machine_services WHERE copy_id = ? AND (? IS NULL OR service_id = ?)").run(String(copyId), serviceId, serviceId);

export {
  MACHINE_COPY_STATES, initMachinesSchema, getMachine, listMachines, saveMachine, forgetMachine, getMachineCopy, createMachineCopy, changeMachineCopy, listMachineCopies,
  machineTrust, setMachineTrust, chatsInMachineCopy, deleteMachineRowsOfProject, deleteMachineRowsOfWorkspace, releaseMachineCopies, machineProject, saveMachineProject, machineService, listMachineServices,
  saveMachineService, copiesWithService, machineDatabases, dropMachineServices, setMachineReleaseObserver, setMachineServicesObserver, setMachineCopyIdleObserver, idleMachineCopies,
  saveMachineTrash, listMachineTrash, dropMachineTrash,
};
