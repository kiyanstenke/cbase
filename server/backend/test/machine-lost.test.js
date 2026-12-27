// What else a turn on a connected machine can lose: its service at an update, the end of the journal, a message on its way, the room for its
// output. Nothing of it may be silent: the chat goes on, what was written stays, every message reaches the model.
//
// SABOTAGE (each seen red; some hang, see machine-adopt.test.js): `stopAll` in machine/processes.js without "lost" → "the service ends in
// order"; machine/service.js breaks the channel at a position beyond the journal → "the journal is cut short"; machines/go-on.js without
// `began` → "a message the CLI never took up"; runs/do-run.js without `given` → the same; machines/adopt.js without `began` → the same "over a
// restart"; machines/channel.js passes "paused" over → "more output than the machine keeps"; machines/run.js without `#note(-1)`, or without
// `dismissRunsOf` → "… and a new server".
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { GO_ON, ONCE_MORE } from "../electron/server/machines/go-on.js";
import { withChatThere } from "./machine-bench.mjs";

const SESSION = { claude: "session-one", codex: "thread-one" };

for (const provider of ["claude", "codex"]) {
  test(`${provider}: the service ends in order and is started again, the session goes on`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    await b.machine.restart();
    await b.reached(2);
    assert.ok(b.orders()[1].text.endsWith(GO_ON));
    assert.throws(() => process.kill(b.orders()[0].pid, 0), { code: "ESRCH" });
    b.open(2);
    await b.over();
    assert.deepEqual(await b.texts(), ["part 1.1", "part 2.1", "part 2.2"]);
  }));

  test(`${provider}: the journal is cut short: this turn goes on with its session, the connection stays`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    // The computer lost its power: the end of the journal is not on the disk.
    await b.machine.crashNoted({ between: (run) => fs.truncateSync(path.join(run, fs.readdirSync(run)[0], "out.0"), 10) });
    await b.reached(2);
    b.open(2);
    await b.over();
    assert.deepEqual(await b.texts(), ["part 1.1", "part 2.1", "part 2.2"]);
    assert.equal(b.machine.frames().filter((f) => f.t === "welcome").length, 2);
  }));

  for (const restart of [false, true]) {
    test(`${provider}: a message the CLI never took up reaches the model${restart ? ", over a restart of the server too" : ""}`, () => withChatThere(provider, async (b) => {
      await b.send("Build it");
      await b.reached(1);
      await b.send("NOT-TAKEN And then?"); // it waits, and is the next turn of the same run
      b.open(1);
      await b.reached(2);
      if (restart) {
        b.wire.cut();
        await b.crash();
        await b.waitForTruthy(b.running, "the chat waits for its machine");
        process.kill(b.orders()[1].pid, "SIGKILL");
        await b.machine.wiped();
        b.wire.mend();
      } else await b.machine.crashNoted();
      await b.reached(3);
      const again = b.orders()[2];
      assert.equal(again.resume, SESSION[provider]);
      assert.ok(again.text.endsWith(`${ONCE_MORE}\n\nNOT-TAKEN And then?`), again.text.slice(-300));
      b.open(3);
      await b.over();
      assert.deepEqual(await b.texts(), ["part 1.1", "part 1.2", "part 3.1", "part 3.2"]);
      assert.equal((await b.messages()).filter((m) => m.role === "user").length, 2);
    }));

    test(`${provider}: more output than the machine keeps in one turn${restart ? ", and a new server" : ""}`, () => withChatThere(provider, async (b) => {
      await b.send("LOUD Build it");
      await b.reached(1); // behind its 3 MB: it did not have to wait for ever
      await b.said("part 1.1");
      if (restart) {
        assert.equal(b.row().machine_at, -1);
        await b.crash();
        await b.reached(2);
        assert.ok(b.orders()[1].text.endsWith(GO_ON), "the beginning is not there any more, so it is not read again");
        assert.throws(() => process.kill(b.orders()[0].pid, 0), { code: "ESRCH" });
        b.open(2);
      } else b.open(1);
      await b.over();
      assert.deepEqual(await b.texts(), restart ? ["part 1.1", "part 2.1", "part 2.2"] : ["part 1.1", "part 1.2"]);
      await b.machine.forgotten();
    }, { limits: { journal: { run: 1_000_000 } } }));
  }
}
