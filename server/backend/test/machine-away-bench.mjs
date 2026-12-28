// The bench of the chats that go on on the server while their machine is away (machines/away.js), and of the fetches in the middle of a turn (backup.js). `run(b)`: the bench
// of machine-code-bench.mjs with a copy that stands, and
//   dir, copy()           the folder of the copy as this computer keeps it, its row now
//   clock                 every wait of minutes: pass(ms) lets them pass; nothing in these tests waits by the clock
//   choose(word, id?)     PUT machine/away · shown(id?) GET of it
//   goes() · comes()      the connection breaks, and nobody gets through; it is there again
//   here(id?)             waits until the chat works on the server → its folder there · back(id?) waits until it is in its copy again
//   lines(id?)            what the history says about its place
import assert from "node:assert/strict";
import path from "node:path";
import { AWAY_MS, BACK_MS, SIGN_IN } from "../electron/server/machines/away.js";
import { time } from "../electron/server/machines/backup.js";
import { machineOnline } from "../electron/server/machines/channel.js";
import { inEnglish } from "../electron/server/i18n.js";
import * as store from "../electron/server/store.js";
import { waitForTruthy } from "./agent-harness.mjs";
import { MACHINE } from "./machine-bench.mjs";
import { withProject } from "./machine-code-bench.mjs";

export { AWAY_MS, BACK_MS, inEnglish };
function fakeClock() {
  let now = Date.now(), jobs = [];
  return {
    now: () => now,
    after: (ms, fn) => { const job = { at: now + ms, fn }; jobs.push(job); return () => { jobs = jobs.filter((j) => j !== job); }; },
    pass(ms) {
      const end = now + ms;
      for (let next; (next = jobs.filter((j) => j.at <= end).sort((a, b) => a.at - b.at)[0]);) { jobs = jobs.filter((j) => j !== next); now = Math.max(now, next.at); next.fn(); }
      now = end;
    },
    waits: () => jobs.map((j) => j.at - now),
  };
}
export const withAway = (run, { files = { "a.txt": "1\n", ".gitignore": "installed/\n" }, choose: word = "server", ...o } = {}) => withProject(async (b) => {
  const before = { ...time }, asked = SIGN_IN.of, clock = fakeClock();
  Object.assign(time, clock);
  SIGN_IN.of = async () => true;
  try {
    const { copy, dir } = await b.copied(files);
    const row = () => store.getMachineCopy(copy.id);
    const choose = (whenAway, id = b.here.id) => b.ask("PUT", `/api/chats/${id}/machine/away`, { whenAway });
    if (word) assert.equal((await choose(word)).status, 200);
    const at = (id) => store.getChat(id).instance || null;
    await run({
      ...b, dir, clock, choose, copy: row, copyId: copy.id,
      say: (text, id = b.here.id) => b.call("POST", `/api/chats/${id}/message`, { text }),
      shown: async (id = b.here.id) => (await b.ask("GET", `/api/chats/${id}/machine/away`)).body.away,
      goes: () => { b.wire.cut(); return waitForTruthy(() => !machineOnline(MACHINE), "the machine is away"); },
      comes: () => { b.wire.mend(); return waitForTruthy(() => machineOnline(MACHINE), "the machine is there"); },
      here: async (id = b.here.id) => {
        await waitForTruthy(() => at(id) === null && row().about.away?.state === "here", "the chat works on the server");
        return store.chatWorktree(id)?.dir;
      },
      back: (id = b.here.id) => waitForTruthy(() => at(id) === `machine-${copy.id}`, "the chat works in its copy again"),
      lines: (id = b.here.id) => store.listMessages(id).filter((m) => m.role === "hint").map((m) => m.text),
    });
  } finally { Object.assign(time, before); SIGN_IN.of = asked; }
}, { both: true, ...o });
export const inside = (dir, name) => path.join(dir, name);
