// The server is killed on the way back to the machine, before and while the copy takes up the state of here (machines/away.js): what goes into it is written down before the first folder
// changes (`given`). The steps behind that: machine-away-killed-late.test.js.
//
// SABOTAGE of machines/away.js (seen red): `given` not written → "… it is written down …"
import test from "node:test";
import { alive } from "./machine-away-bench.mjs";
import { killedWhen } from "./machine-away-server-bench.mjs";

for (const [step, seen] of [
  ["the old agent has just been ended", (b) => !alive(b.orders()[0].pid)],
  ["it is written down what goes into the copy", (b) => !b.row().about.away || Object.keys(b.row().about.away.given).length > 0],
]) test(`the server is killed on the way back when ${step}: the next one brings it to its end, once, and nothing is taken for the work of somebody else`, () => killedWhen(step, seen));
