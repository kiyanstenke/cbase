// What belongs to a server run is cleaned up through ONE "close" listener (runtime/at-close.js). Before, every part brought its own,
// and from the eleventh on Node warned of a leak at every start.
//
// COUNTER-TESTS: `cleanersAtClose` with a listener per cleaner => "a real start" red (the warning is back); without the try => "one that
// throws" red; server.js with a `server.once("close", …)` of its own => "a real start" red.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { withAgentsServer } from "./agent-harness.mjs";
import { cleanersAtClose } from "../electron/server/runtime/at-close.js";

test("one that throws keeps none of the others from running; order kept, each once", (t) => {
  const logged = t.mock.method(console, "error", () => {});
  const server = new EventEmitter();
  const ran = [];
  const atClose = cleanersAtClose(server);
  atClose(() => ran.push(1), function broken() { throw new Error("no"); });
  atClose(() => ran.push(2));
  server.emit("close");
  server.emit("close");
  assert.deepEqual(ran, [1, 2]);
  assert.match(String(logged.mock.calls[0].arguments[0]), /broken/);
});

test("a real start: no listener warning, and the parts do not add listeners of their own", async () => {
  const warnings = [];
  const onWarning = (w) => { if (w.name === "MaxListenersExceededWarning") warnings.push(w.message); };
  const added = [];
  const { once, on } = EventEmitter.prototype;
  const count = (f) => function (event, fn) { if (event === "close" && this.constructor?.name === "Server") added.push(new Error().stack.split("\n")[2]); return f.call(this, event, fn); };
  process.on("warning", onWarning);
  try {
    // `once` calls `on` itself: only the outer call is counted by looking at who asked.
    EventEmitter.prototype.once = count(once);
    EventEmitter.prototype.on = count(on);
    await withAgentsServer(async ({ waitForIdle }) => { await waitForIdle(); });
  } finally {
    EventEmitter.prototype.once = once;
    EventEmitter.prototype.on = on;
    process.removeListener("warning", onWarning);
  }
  const own = added.filter((l) => /electron\/server\//.test(l));
  assert.equal(own.length, 1, `close listeners from the server's code:\n${own.join("\n")}`);
  assert.deepEqual(warnings, []);
});
