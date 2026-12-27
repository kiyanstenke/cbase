// A turn on a connected machine whose process is gone, or whose CLI lost its provider: what is written stays, and the session goes on with one
// sentence — never with the old order.
//
// SABOTAGE (each seen red; some hang, see machine-adopt.test.js): machines/go-on.js gives the order again → "the service dies"; without the
// limit, or without the loss of the provider → "at most twice"; machines/channel.js without `missingIsLoss` → "the service comes back".
import assert from "node:assert/strict";
import test from "node:test";
import { GO_ON } from "../electron/server/machines/go-on.js";
import { withChatThere } from "./machine-bench.mjs";

const SESSION = { claude: "session-one", codex: "thread-one" };

for (const provider of ["claude", "codex"]) {
  test(`${provider}: the service dies, the session goes on in a new process`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    await b.machine.crashNoted();
    await b.reached(2);
    const [first, second] = b.orders();
    assert.equal(second.resume, SESSION[provider]);
    assert.ok(second.text.endsWith(GO_ON), second.text.slice(-300));
    assert.ok(!second.text.includes("Build it"), "never the old order");
    assert.throws(() => process.kill(first.pid, 0), { code: "ESRCH" }, "the old process does not work beside the new one");
    b.open(2);
    await b.over();
    assert.deepEqual(await b.texts(), ["part 1.1", "part 2.1", "part 2.2"], "what was written stays");
    await b.machine.forgotten();
  }));

  test(`${provider}: the service comes back and knows nothing of the turn any more`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    process.kill(b.orders()[0].pid, "SIGSTOP"); // it must not end by itself first
    await b.machine.wiped();
    await b.reached(2);
    process.kill(b.orders()[0].pid, "SIGKILL");
    assert.ok(b.orders()[1].text.endsWith(GO_ON));
    b.open(2);
    await b.over();
    assert.deepEqual(await b.texts(), ["part 1.1", "part 2.1", "part 2.2"]);
  }));

  test(`${provider}: after a restart of the server the machine knows nothing of the turn any more`, () => withChatThere(provider, async (b) => {
    await b.send("Build it");
    await b.reached(1);
    await b.said("part 1.1");
    b.wire.cut();
    await b.crash();
    await b.waitForTruthy(b.running, "the chat waits for its machine");
    process.kill(b.orders()[0].pid, "SIGKILL");
    await b.machine.wiped();
    b.wire.mend();
    await b.reached(2);
    assert.equal(b.orders()[1].resume, SESSION[provider]);
    assert.ok(b.orders()[1].text.endsWith(GO_ON));
    b.open(2);
    await b.over();
    assert.deepEqual(await b.texts(), ["part 1.1", "part 2.1", "part 2.2"]);
  }));

  test(`${provider}: at most twice in a row, then the turn fails`, () => withChatThere(provider, async (b) => {
    await b.send("NO-NETWORK");
    for (const n of [2, 3]) { // the provider out of reach, then the service gone, and gone again
      await b.reached(n);
      await b.machine.crashNoted();
    }
    await b.over();
    assert.deepEqual(b.orders().map((o) => o.text.endsWith(GO_ON)), [false, true, true]);
    assert.deepEqual(await b.texts(), ["part 2.1", "part 3.1"]);
    assert.equal(b.row(), undefined);
    b.open(4);
    await b.send("Again");
    await b.said("part 4.2");
    assert.ok(b.orders()[3].text.endsWith("Again") && b.orders()[3].resume === SESSION[provider], "the chat is not lost with it");
  }));
}
