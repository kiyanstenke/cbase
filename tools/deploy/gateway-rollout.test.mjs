// The gateway rolled out beside the server: what is put aside before its code is replaced (lib/gateway-db.mjs, targets/server.mjs deployGateway),
// and that a new backend never meets a gateway that is too old for it (lib/gateway-level.mjs gatewayGuard). Fake ssh (bash and the far end of
// rsync on THIS machine), systemctl, curl and pgrep; real rsync and SQLite, a root in a temp folder.
//   (1) `deployGateway` puts code and database aside under one name, before anything is replaced. The database comes through SQLite: what stands
//       only in its journal is in the copy, and the copy is 0600
//   (2) a database that cannot be copied stops it, the code on the host is as it was; no database (a gateway that never ran) does not
//   (3) the oldest pairs go with both halves, and only after the new gateway answers; a copy of the code alone (from before) is never touched
//   (4) `server`/`all` without `--gateway` at a gateway below the needed level, or of unknown level: stops before the gate and names the call;
//       a dry run says it in a red row. Other code at that level is a warning, the same code is not. With `--gateway`, and without `server`,
//       nothing is asked. What the running gateway answers counts before its code
// COUNTER-TESTS, each seen red: `cp` for VACUUM INTO, no umask ⇒ (1); the copy after the rsync ⇒ (1), (2); pruneGatewayBackups before the
// restart, a rule that takes folders without a database ⇒ (3); gatewayGuard without its throw, without `missing`, or behind the gate in deploy.mjs ⇒ (4).
//
// Run:  node --test --test-reporter=tap tools/deploy/gateway-rollout.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { API_LEVEL } from "../../server/backend/electron/server/api-level.js";
import { FOR_BACKENDS } from "../../server/gateway/build-info.js";
import { config } from "./config.mjs";
import { pairsToRemove } from "./lib/gateway-db.mjs";
import { GATEWAY_DOES_NEEDED, GATEWAY_LEVEL_NEEDED, gatewayGuard, levelFrom } from "./lib/gateway-level.mjs";
import { setAssumeYes } from "./lib/prompt.mjs";
import { deployGateway } from "./targets/server.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GATEWAY = path.resolve(HERE, "../../server/gateway");
const BASE = fs.realpathSync(fs.mkdtempSync("/tmp/cbase-gateway-rollout-"));
const BIN = path.join(BASE, "bin"), REMOTE = path.join(BASE, "srv"), INFO = path.join(BASE, "info.json"), STATE = path.join(BASE, "state");
fs.mkdirSync(BIN);
const write = (name, text) => fs.writeFileSync(path.join(BIN, name), `#!/bin/bash\n${text}\n`, { mode: 0o755 });
write("ssh", 'while [ $# -gt 0 ] && [ "$1" != bash ] && [ "$1" != rsync ]; do shift; done\nexec "$@"');
write("systemctl", `case "$*" in *is-active*) cat '${STATE}';; esac`);
write("curl", `case "$*" in *http_code*) printf 200;; */gw/info*) cat '${INFO}' 2>/dev/null || exit 7;; *) exit 7;; esac`);
write("pgrep", "exit 1");
const PATH = process.env.PATH;
process.env.PATH = `${BIN}:/usr/bin:/bin`;
config.ssh.host = "cbase-test.invalid"; // should the fake ssh ever drop out, a real one ends at name resolution
Object.assign(config.remote, { root: REMOTE, node: process.execPath, keepReleases: 2 });
setAssumeYes(true);
test.after(() => { process.env.PATH = PATH; fs.rmSync(BASE, { recursive: true, force: true }); });

const at = (...p) => path.join(REMOTE, ...p);
const kept = () => fs.readdirSync(at("backups")).sort();
/** The host: an older gateway code of `level`, its database with one user that stands only in the journal (`db`). */
function host({ level = 2, answers = null, does = null, db = true } = {}) {
  fs.rmSync(REMOTE, { recursive: true, force: true });
  for (const d of ["gateway", "backups", "data"]) fs.mkdirSync(at(d), { recursive: true });
  fs.writeFileSync(at("gateway/index.js"), "// the code from before\n");
  fs.writeFileSync(at("gateway/build-info.js"), level ? `export const API_LEVEL = Object.freeze({ level: ${level}, oldest: 1 });\n${does ? `export const FOR_BACKENDS = Object.freeze(${JSON.stringify(does)});\n` : ""}` : "");
  fs.writeFileSync(STATE, "active\n");
  fs.rmSync(INFO, { force: true });
  if (answers !== null) fs.writeFileSync(INFO, JSON.stringify({ gateway: true, api: { level: answers, oldest: 1 }, ...(does ? { forBackends: does } : {}) }));
  if (!db) return null;
  const d = new DatabaseSync(at("data/gateway.db"));
  d.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE users (username TEXT); INSERT INTO users VALUES ('ada')");
  return d;
}
const isNew = () => fs.readFileSync(at("gateway/index.js"), "utf8") === fs.readFileSync(path.join(GATEWAY, "index.js"), "utf8");

test("(1) code and database are put aside as one pair before the code is replaced", async () => {
  const live = host();
  try {
    await deployGateway({ force: true });
    const [code, db, ...rest] = kept();
    assert.deepEqual([rest, db], [[], `${code}.db`]);
    assert.match(code, /^gateway-\d{8}-\d{6}$/);
    assert.equal(fs.readFileSync(at("backups", code, "index.js"), "utf8"), "// the code from before\n");
    assert.ok(isNew());
    assert.equal(fs.statSync(at("backups", db)).mode & 0o777, 0o600);
    const copy = new DatabaseSync(at("backups", db), { readOnly: true });
    try { assert.deepEqual(copy.prepare("SELECT username FROM users").all().map((r) => r.username), ["ada"], "what only the journal holds is not in the copy"); } finally { copy.close(); }
  } finally { live.close(); }
});

test("(2) without a copy of the database nothing is replaced; a gateway without one yet is rolled out", async () => {
  host({ db: false });
  fs.writeFileSync(at("data/gateway.db"), "this is no database");
  await assert.rejects(deployGateway({ force: true }), /gateway\.db cannot be copied, nothing was replaced: .*not a database/);
  assert.equal(isNew(), false, "the code was replaced although the way back is missing");
  assert.deepEqual(kept(), [], "half a pair stayed behind");
  host({ db: false });
  await deployGateway({ force: true });
  assert.ok(isNew());
  assert.equal(kept().length, 1);
});

test("(3) the oldest pairs go, both halves, once the new gateway answers", async () => {
  const pair = (day) => [`gateway-202601${day}-120000`, `gateway-202601${day}-120000.db`];
  const alone = "gateway-20250101-120000", foreign = ["gateway-by-hand.db", "gateway-20260101-120000.db.old"];
  assert.deepEqual(pairsToRemove([alone, ...foreign, ...pair("03"), ...pair("01"), ...pair("02")], 2).sort(), pair("01"));
  assert.deepEqual(pairsToRemove([alone, ...pair("01")], 2), []);
  const before = [alone, ...foreign, ...pair("01"), ...pair("02")].sort();
  const fill = () => { for (const n of before) if (n.includes(".db")) fs.writeFileSync(at("backups", n), ""); else { fs.mkdirSync(at("backups", n)); fs.writeFileSync(at("backups", n, "index.js"), ""); } };
  let live = host();
  try {
    fill();
    fs.writeFileSync(STATE, "failed\n");
    await assert.rejects(deployGateway({ force: true }), /'failed' after the restart/);
    assert.deepEqual(before.filter((n) => !kept().includes(n)), [], "a copy went although the new gateway does not run");
  } finally { live.close(); }
  live = host();
  try {
    fill();
    await deployGateway({ force: true });
    assert.deepEqual(before.filter((n) => !kept().includes(n)), pair("01"));
    assert.equal(kept().length, before.length, "the new pair took the place of the oldest");
  } finally { live.close(); }
});

test("(4) a backend that needs more than the gateway on the host offers is not rolled out without it", async (t) => {
  const guard = (targets, more = {}) => gatewayGuard({ targets, gateway: false, ...more });
  const all = ["web", "server", "client"];
  host({ level: 2, db: false });
  await assert.rejects(guard(all), /API level 2 \(its code, it does not answer\), this backend needs 3: .*\.\/deploy all --gateway\. Nothing was built/);
  await assert.rejects(guard(["web", "server"]), /\.\/deploy web server --gateway/);
  assert.deepEqual([(await guard(all, { dry: true }))[2], await guard(["web", "client"]), (await guard(all, { gateway: true }))[2]], ["bad", null, null]);
  host({ level: 3, answers: 2, db: false });
  await assert.rejects(guard(["server"]), /API level 2 \(it answers\)/, "new code that never started counted");
  host({ level: 0, db: false });
  await assert.rejects(guard(["server"]), /API level unknown/);
  // The level alone is not enough: the gateway before says nothing of the websites of single projects.
  host({ level: 3, answers: 3, db: false });
  await assert.rejects(guard(all), /too old for this backend \(it answers\): .*browsers of projects would keep no sign-in, and none at all would in a workspace that has projects and was used before\. .*\.\/deploy all --gateway/);
  host({ level: 3, db: false });
  await assert.rejects(guard(["server"]), /its code, it does not answer\): .*keep no sign-in/);
  assert.equal((await guard(["server"], { dry: true }))[2], "bad");
  host({ level: 2, answers: 3, does: Object.keys(GATEWAY_DOES_NEEDED), db: false });
  const [, text, stage] = await guard(["server"]);
  assert.deepEqual([stage, /^DEVIATES: .*--gateway/.test(text)], ["warn", true], text);
  fs.cpSync(GATEWAY, at("gateway"), { recursive: true });
  assert.equal((await guard(["server"]))[2], "ok");

  assert.deepEqual([levelFrom("{}", "").level, levelFrom("<html>", "x").level, levelFrom('{"api":{"level":"3"}}', "").level], [null, null, null]);
  assert.ok(GATEWAY_LEVEL_NEEDED <= API_LEVEL.level, "this gateway would be too old for its own backend");
  const code = levelFrom("", fs.readFileSync(path.join(GATEWAY, "build-info.js"), "utf8"));
  assert.equal(code.level, API_LEVEL.level, "the level is no longer read from the code");
  assert.deepEqual([code.does, Object.keys(GATEWAY_DOES_NEEDED).filter((x) => !FOR_BACKENDS.includes(x))], [[...FOR_BACKENDS], []], "nor what it does for its backends");
  t.diagnostic(`needed ${GATEWAY_LEVEL_NEEDED}, this tree speaks ${API_LEVEL.level}`);
  // In the run: after the refusal of a branch or a cron window, before the gate and before the web page goes up.
  const main = fs.readFileSync(path.join(HERE, "deploy.mjs"), "utf8");
  const place = main.indexOf("await gatewayGuard({ targets: o.targets, gateway: o.gateway, dry: isDryRun() })");
  assert.ok(place > 0 && place < main.indexOf("await check({\n      plan: DEFAULT_PLAN,\n      quick: o.quick ||") && place < main.indexOf("await runTargets(o.targets"));
});
