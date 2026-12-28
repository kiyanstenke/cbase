// The bench of the chats that go on on the server while their machine is away (machines/away.js), and of the fetches in the middle of a turn (backup.js). `run(b)`: the bench
// of machine-code-bench.mjs with a copy that stands, and
// Options: `files` of the one repository, or null: `before(b)` made the project; `choose`: the word it begins with, null for none.
//   dir, copy()           the folder of the copy as this computer keeps it, its row now
//   clock                 every wait of minutes: pass(ms) lets them pass; nothing in these tests waits by the clock
//   choose(word, id?)     PUT machine/away · shown(id?) GET of it
//   quiet()               a move that has begun has come to its end, whatever that is
//   finish()              the first turn here ends
//   goes() · comes()      the connection breaks, and nobody gets through; it is there again
//   onServer(id?)           waits until the chat works on the server → its folder there · back(id?) waits until it is in its copy again
//   cutOff(repo?)         one turn there is fetched (b.txt), the second is cut off, and the first turn here stands at its gate → the folder here
//   beside(provider?)     a second chat in the same copy → it · place(where, id?) POST of its place · archive(id, yes) · home()  what `about.away` says of the folder here
//   lines(id?)            what the history says about its place
import assert from "node:assert/strict";
import { AWAY_MS, BACK_MS, SIGN_IN, onTheMove } from "../electron/server/machines/away.js";
import { time } from "../electron/server/machines/backup.js";
import { machineOnline } from "../electron/server/machines/channel.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { commit, withProject } from "./machine-code-bench.mjs";

export { AWAY_MS, BACK_MS };
function fakeClock() {
  let now = Date.now(), wall = 0, jobs = [];
  const run = (job) => { if (!jobs.includes(job)) return; jobs = jobs.filter((j) => j !== job); now = Math.max(now, job.at); job.fn(); };
  return {
    now: () => now + wall,
    tick: () => now,
    after: (ms, fn) => { const job = { at: now + ms, fn }; jobs.push(job); if (ms <= 0) setImmediate(() => run(job)); return () => { jobs = jobs.filter((j) => j !== job); }; },
    pass(ms) {
      const end = now + ms;
      for (let next; (next = jobs.filter((j) => j.at <= end).sort((a, b) => a.at - b.at)[0]);) run(next);
      now = end;
    },
    waits: () => jobs.map((j) => j.at - now),
    /** The clock of the wall is set, or the computer has slept: what lasts knows nothing of it. */
    jump(ms) { wall += ms; },
  };
}
export const withAway = (run, { files = { "a.txt": "1\n", ".gitignore": "installed/\n" }, choose: word = "server", before = () => {}, ...o } = {}) => withProject(async (b) => {
  const usual = { ...time }, asked = SIGN_IN.of, clock = fakeClock();
  Object.assign(time, clock);
  SIGN_IN.of = async () => true;
  try {
    await before(b);
    if (!files) await b.go();
    const { copy, dir } = files ? await b.copied(files) : await b.ready();
    const row = () => store.getMachineCopy(copy.id);
    const choose = (whenAway, id = b.here.id) => b.ask("PUT", `/api/chats/${id}/machine/away`, { whenAway });
    if (word) assert.equal((await choose(word)).status, 200);
    const at = (id) => store.getChat(id).instance || null;
    const bench = {
      ...b, dir, clock, choose, copy: row, copyId: copy.id,
      say: (text, id = b.here.id) => b.call("POST", `/api/chats/${id}/message`, { text }),
      shown: async (id = b.here.id) => (await b.ask("GET", `/api/chats/${id}/machine/away`)).body.away,
      goes: () => { b.wire.cut(); return waitForTruthy(() => !machineOnline(MACHINE), "the machine is away"); },
      comes: () => { b.wire.mend(); return waitForTruthy(() => machineOnline(MACHINE), "the machine is there"); },
      onServer: async (id = b.here.id) => {
        await waitForTruthy(() => at(id) === null && row().about.away?.state === "here", "the chat works on the server");
        return store.chatWorktree(id)?.dir;
      },
      back: (id = b.here.id) => waitForTruthy(() => at(id) === `machine-${copy.id}`, "the chat works in its copy again"),
      async beside(provider = "codex") {
        const other = await b.call("POST", "/api/chats", { workspaceId: b.ws.id, projectId: "5a0b", provider, permissionMode: "bypassPermissions" });
        store.updateChat(other.id, { title: "Beside it", instance: `machine-${copy.id}` });
        return other;
      },
      place: async (where, id = b.here.id) => { const r = await b.ask("POST", `/api/chats/${id}/place`, { place: where }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; },
      archive: async (id, archived) => assert.equal((await b.ask("PUT", `/api/chats/${id}/archive`, { archived })).status, 200),
      home: () => row().about.away?.folder,
      at: (id = b.here.id) => at(id),
      lines: (id = b.here.id) => store.listMessages(id).filter((m) => m.role === "hint").map((m) => m.text),
      async cutOff(repo = dir) {
        await bench.say("First");
        await b.reached(1);
        commit(repo, "b.txt", "fetched\n");
        b.open(1);
        await b.over();
        await waitForTruthy(() => !row().dirty, "the first turn is fetched");
        await bench.say("Second");
        await b.reached(2);
        await bench.goes();
        clock.pass(AWAY_MS);
        const home = await bench.onServer();
        await b.server.reached(1);
        return home;
      },
      finish: async () => { b.server.open(1); await b.over(); },
      quiet: () => waitForTruthy(() => !onTheMove(copy.id), "whatever had begun is over"),
    };
    await run(bench);
  } finally { Object.assign(time, usual); SIGN_IN.of = asked; }
}, { both: true, ...o });
export const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
/** How often the history says it. */
export const said = (b, word, id) => b.lines(id).filter((t) => word.test(t)).length;
export const stillHere = async (b) => { await b.quiet(); assert.equal(b.now().instance ?? null, null); };
