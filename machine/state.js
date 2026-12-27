// What this machine knows about itself and must know again after a restart: who it is, what may work here, which phones may allow more, and
// whether everything is stopped. One file in the service's folder, readable by the user alone, replaced as a whole.
//
//   server, id, user, name        the pairing (null before it)
//   mark                          the first half of the mark on every process (platform/index.js MARK)
//   signedFor                     { server, user }: whose the sign-ins of the CLIs here are; it outlives the connection (sign-ins.js)
//   grants                        [{ grant, kind, ref, name, at, way:"here"|"phone", phone }] noted here: these apply
//   used                          every grant that was ever noted or taken back; such an id never counts again
//   phones                        [{ id, name, publicKey, at }]
//   stopId, stoppedBy             the stop: its id (a new one every time)
//   begun                         did the service ever run for this connection (`settle` in commands.js)
//   starting                      false, or the id of the stop that was lifted here and that the server does not know to be over yet
//   lost                          null, or the line { count, head, told } the server knew and this log does not have (log.js `has`)
//   maxChats, wishes              what the server said last
//   compose                       [{ name, projectId, workspaceId }] the Compose projects started here that were not taken down since
//   worked                        [{ root, projectId, workspaceId }] in which copies something was started, and for whom
//   data                          the copies whose project of cbase has data in Docker, until they are removed
//
// WHAT EXTENDS IS WRITTEN FIRST and applies only then (`set`): a permission that applies and stands nowhere would be one nobody was told of.
// WHAT RESTRICTS APPLIES FIRST (`restrict`), also when the disk has no room for it; `settle` writes it as soon as there is some.
//
// A FILE THAT CANNOT BE READ IS AN ERROR, never an empty one: an empty state would lift a stop and give used permissions a second life.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const EMPTY = Object.freeze({
  server: null, id: null, user: null, name: "", signedFor: null, grants: [], used: [], phones: [], stopId: null, stoppedBy: null, begun: false, starting: false, lost: null, maxChats: 2, wishes: [], compose: [], worked: [], data: [],
});

/** Written beside its place, then renamed: a crash leaves the old one. */
export function writeWhole(file, text) {
  fs.writeFileSync(`${file}.new`, text, { mode: 0o600 });
  fs.renameSync(`${file}.new`, file);
}

export class State {
  #file; #now; #unsaved = false;
  constructor(service) {
    fs.mkdirSync(service, { recursive: true, mode: 0o700 });
    this.#file = path.join(service, "state.json");
    let text = null;
    try { text = fs.readFileSync(this.#file, "utf8"); } catch (e) { if (e.code !== "ENOENT") throw e; }
    if (text === null) { this.#now = { ...EMPTY }; this.set({ mark: crypto.randomBytes(8).toString("hex") }); return; }
    try { this.#now = { ...EMPTY, ...JSON.parse(text) }; } catch { throw new Error(`cannot be read, so nothing is started: ${this.#file}`); }
    if (typeof this.#now.mark !== "string") throw new Error(`not the state of a machine: ${this.#file}`);
  }
  get() { return this.#now; }
  #write(all) { writeWhole(this.#file, JSON.stringify(all, null, 1)); this.#unsaved = false; }
  /** Throws when it could not be written down: then nothing has changed. */
  set(change) {
    const next = { ...this.#now, ...change };
    this.#write(next);
    this.#now = next;
  }
  /** Holds from here on in any case; throws when it could not be written down. */
  restrict(change) {
    this.#now = { ...this.#now, ...change };
    this.#unsaved = true;
    this.#write(this.#now);
  }
  get unsaved() { return this.#unsaved; }
  /** What only holds in memory so far is tried again. */
  settle() { if (this.#unsaved) { try { this.#write(this.#now); } catch { /* the next time */ } } }
}
