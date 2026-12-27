// One chat in one folder of a connected machine, the whole way with the real service, the real server and fakes only for the CLIs: it
// connects, a turn starts and streams, the connection breaks, the server is replaced and goes on in the SAME process, the service is killed
// and the session goes on in a new one. Here, next to the service, because this suite also runs under Linux; each step alone, with its edges,
// is in server/backend/test/machine-{seam,adopt,go-on}.test.js.
//
// SABOTAGE: each step has its own there. Seen red here: `heldForMachine` out of runs/resume.js; `GO_ON` replaced by the order (machines/go-on.js).
import assert from "node:assert/strict";
import test from "node:test";
import { GO_ON } from "../../server/backend/electron/server/machines/go-on.js";
import { withChatThere } from "../../server/backend/test/machine-bench.mjs";

for (const provider of ["claude", "codex"]) {
  test(`${provider}: connection broken, server replaced, service killed, and the chat goes on`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    assert.equal(b.orders()[0].cwd, b.folder);
    b.wire.cut();
    b.wire.mend();
    await b.crash();
    await b.said("part 1.1");
    b.open(1);
    await b.said("part 1.2");
    await b.over();
    assert.equal(b.orders().length, 1, "the new server went on in the same process");
    await b.send("And then?");
    await b.reached(2);
    await b.said("part 2.1");
    await b.machine.crashNoted();
    await b.reached(3);
    assert.ok(b.orders()[2].text.endsWith(GO_ON));
    b.open(3);
    await b.over();
    assert.deepEqual(await b.texts(), ["part 1.1", "part 1.2", "part 2.1", "part 3.1", "part 3.2"]);
  }));
}
