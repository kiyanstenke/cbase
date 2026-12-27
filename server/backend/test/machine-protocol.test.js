// The channel to a connected machine: the server carries the same protocol as the service, and the fake machine of the backend tests keeps
// the same contract as the real one (machine/test/contract.test.mjs) — with its paths written the usual way and as `C:\…`.
//
// SABOTAGE (each seen red): one character in machines/protocol.js → "byte for byte"; `fresh` without the gap in both copies → "positions …",
// "a gap closes …"; machine-harness.mjs without translating the working folder → every case of the win32 machine.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { WebSocketServer } from "ws";
import { CHANNEL_CASES, MEANING_CASES, runCase } from "../../../machine/contract-cases.mjs";
import * as protocol from "../electron/server/machines/protocol.js";
import { startFakeMachine } from "./machine-harness.mjs";

test("the protocol of the server is that of the machine, byte for byte", () => {
  const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8");
  assert.equal(read("../electron/server/machines/protocol.js"), read("../../../machine/protocol.js"), "change machine/protocol.js and copy it");
});

for (const c of MEANING_CASES) test(c.name, () => c.run(protocol));

for (const paths of ["posix", "win32"]) {
  test(`the fake machine keeps the contract (${paths})`, { concurrency: 4 }, async (t) => {
    const startMachine = (o) => startFakeMachine({ ...o, paths, can: ["terminal"] });
    await Promise.all(CHANNEL_CASES.map((c) => t.test(c.name, () => runCase(c, { WebSocketServer, startMachine }))));
  });
}
