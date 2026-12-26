// Sabotages in several files. A world with a gateway and a vault costs a good second for each, so one list is shared out among files that run beside
// each other: each takes every `count`-th of it, and none can fall out between them. Their names end in "-sabotages-" and the number.
import assert from "node:assert/strict";
import fs from "node:fs";
import { noticed } from "./vault-ui.mjs";

export function sabotageList(name, count) {
  const all = [];
  return {
    add: (what, work) => all.push([what, work]),
    part: (test, n) => all.forEach(([what, work], i) => { if (i % count === n - 1) test(`sabotage ${i + 1} of ${all.length}: ${what}`, () => noticed(work, what)); }),
    /** For the file with the ordinary tests. */
    everyPart: (test) => test("every part of the sabotages has its file", () => {
      const dir = new URL("../", import.meta.url), one = new RegExp(`^${name}-sabotages-\\d+\\.test\\.mjs$`);
      const parts = fs.readdirSync(dir).filter((n) => one.test(n)).map((n) => Number(/part\(test, (\d+)\);/.exec(fs.readFileSync(new URL(n, dir), "utf8"))?.[1]));
      assert.deepEqual(parts.sort(), Array.from({ length: count }, (_, i) => i + 1));
    }),
  };
}
