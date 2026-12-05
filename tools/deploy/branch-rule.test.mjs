// The branch rule of a rollout (lib/git-rollout.mjs): from main as always; from another branch (a feature branch tried on the
// server) it rolls out, but loudly — a banner before the first step and a "Branch" warning row in the final table, so an
// unintended rollout from a wrong branch is seen. Committing from a rollout (--commit) stays main-only.
//
// COUNTER-TESTS (each shown red, then restored):
//   deploy.mjs `...[offMainRow(branch)].filter(Boolean),` removed => (2) red (the end of the run no longer names the branch);
//   git-rollout.mjs `if (strict) {` -> `if (true) {` => (1) red (a feature branch is refused again);
//   git-rollout.mjs the `log.warn(\`ROLLING OUT FROM BRANCH` line removed => (1) red (off main runs quietly);
//   git-rollout.mjs offMainRow `branch !== want` -> `false` => (2) red.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { offMainRow } from "./lib/git-rollout.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.join(HERE, rel), "utf8");
const body = (src, head) => src.slice(src.indexOf(head), src.indexOf("\n}\n", src.indexOf(head)));

test("(1) off main: a warning before the first step, a refusal only when committing", () => {
  const rule = body(read("lib/git-rollout.mjs"), "export async function assertMainBranch(");
  assert.match(rule, /if \(branch === want\) return branch;/);
  assert.match(rule, /if \(strict\) \{\n\s*throw new Error/, "only --commit refuses");
  assert.match(rule, /log\.warn\(`ROLLING OUT FROM BRANCH "\$\{branch\}", NOT FROM "\$\{want\}"/, "off main is announced");
  assert.ok(rule.indexOf("log.warn(") > rule.indexOf("if (strict)"), "the warning comes for every rollout off main that is not refused");
  const deploy = read("deploy.mjs");
  assert.match(deploy, /const branch = await assertMainBranch\(\{ strict: o\.commit \}\);/, "the rollout asks the rule with --commit as strict");
  assert.ok(deploy.indexOf("const branch = await assertMainBranch(") < deploy.indexOf("await runTargets("), "before the first target");
});

test("(2) the final table names a branch off main, and nothing on main", () => {
  assert.deepEqual(offMainRow("feature/code-map", "main"), ["Branch", "feature/code-map (not main)", "warn"]);
  assert.equal(offMainRow("main", "main"), null);
  assert.equal(offMainRow("", "main"), null);
  const deploy = read("deploy.mjs");
  const table = deploy.slice(deploy.indexOf('log.section(isDryRun() ? "Dry run finished" : "Done");'), deploy.indexOf('log.section("Duration per step");'));
  assert.match(table, /\.\.\.\[offMainRow\(branch\)\]\.filter\(Boolean\),/, "the warning row stands in the final table");
});
