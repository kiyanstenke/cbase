// What stops `rollback server` before anything is swapped, since 0.16: the real target (targets/rollback.mjs) against the fake ssh, docker and
// curl of tools/check/lib/projectbox-distribution-fixture.mjs. The older axes of the lock are guarded by the maintainer's private suite.
//   (1) `login-waiting`: workflow steps that wait for a sign-in (`loginWaiting` of /api/runs/active) stop the way back to a release without
//       the word, whatever switch is given; a target that knows it, or a count of 0, passes. Unknown: read from the database in the volume,
//       and only the own switch goes on. An ordinary deploy does not wait for them (busy stays the backend's word).
//   (2) the reader program counts what the store counts: open runs only, both forms of the state
//   (3) the old web page at the new gateway: stops and names who has a vault, before the swap; --force and --yes do not help, the own switch
//       does. Looked at before the build, and again right before the first swap. No lock where the gateway is old too, where the page signs in with a proof, where nobody has a vault. Unreadable ⇒ stop
//   (4) this release does not lock itself out: its capabilities carry the word, its page the address
// COUNTER-TESTS, each seen red: `login.locks` out of lockRuling's list ⇒ (1); "running" out of the reader ⇒ (2); either look at the page out of
// rollback.mjs, `accepted` taken from `force`, `names &&` out of pageLock ⇒ (3); the word out of capabilities.json ⇒ (4).
//
// Run:  node --test --test-reporter=tap tools/deploy/rollback-locks.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import {
  BACKEND, BACKEND_OLD, PATH, REMOTE, REPO, ROOT, R_NEW, R_OLD, build, current, disruptions, withOutput,
} from "../check/lib/projectbox-distribution-fixture.mjs";
import { SIGN_IN_ROUTES } from "../../server/gateway/vault-contract.js";
import { config } from "./config.mjs";
import { parseArgs } from "./deploy.mjs";
import { CAPABILITIES_SOURCE, COPIES_DB_VAR, LOGIN_WAITING, LOGIN_WAITING_SCRIPT, loginWaitingFromReading, loginWaitingLock, loginWaitingRow, lockRuling } from "./lib/capabilities.mjs";
import { PROOF_PAGE_MARK } from "./lib/gateway-level.mjs";
import { setAssumeYes } from "./lib/prompt.mjs";
import { rollback } from "./targets/rollback.mjs";

process.env.PATH = PATH;
config.ssh.host = "cbase-test.invalid"; // should the fake ssh ever drop out, a real one ends at name resolution
Object.assign(config.remote, { root: REMOTE, node: process.execPath });
setAssumeYes(true);

const NOW = JSON.parse(fs.readFileSync(path.join(REPO, CAPABILITIES_SOURCE), "utf8"));
const BEFORE = NOW.filter((w) => w !== LOGIN_WAITING);
const put = (file, text) => { const f = path.join(REMOTE, file); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };

/** A host on R_NEW whose release before, R_OLD, knows `knows` and has the web page `page`; the gateway speaks `level`, `vaults` have one. */
async function host({ knows = BEFORE, page = null, level = 3, vaults = [], runs = {}, candidate = true } = {}) {
  const w = await build({
    images: { "cbase-backend:latest": BACKEND, [`cbase-backend:cand-${R_NEW}`]: BACKEND, ...(candidate ? { [`cbase-backend:cand-${R_OLD}`]: BACKEND_OLD } : {}) },
    runs: { busy: false, runs: 0, agents: [], converted: 0, relocationsOpen: 0, copies: 0, ...runs }, releases: [R_OLD, R_NEW],
  });
  put(`releases/${R_OLD}/backend/capabilities.json`, JSON.stringify(knows));
  if (page !== null) put(`releases/${R_OLD}/web-out/_next/static/chunks/1.js`, page);
  put("gateway/build-info.js", `export const API_LEVEL = Object.freeze({ level: ${level}, oldest: 1 });\n`);
  if (vaults === "broken") put("data/gateway.db", "this is no database");
  else {
    put("data/gateway.db", "");
    const db = new DatabaseSync(path.join(REMOTE, "data/gateway.db"));
    db.exec("CREATE TABLE users (id TEXT, username TEXT); CREATE TABLE vaults (user_id TEXT); INSERT INTO users VALUES ('u0', 'noone')");
    for (const n of vaults) db.exec(`INSERT INTO users VALUES ('id-${n}', '${n}'); INSERT INTO vaults VALUES ('id-${n}')`);
    db.close();
  }
  const back = (more = {}) => withOutput(() => rollback("server", { to: R_OLD, ...more }));
  return {
    back, fd: w.fd,
    async refused(pattern, more) {
      await assert.rejects(back(more), (e) => { assert.match(e.message, pattern); assert.match(e.message, /Nothing was swapped or repointed/); return true; });
      assert.equal(current(), `releases/${R_NEW}`);
      const changing = (a) => ["stop", "rm", "tag", "build", "rmi"].includes(a.args[0]) || (a.args[0] === "run" && !a.args.includes("--rm"));
      assert.deepEqual(w.fresh().filter((a) => a.daemon === "host" && changing(a)), [], "something was changed before the refusal");
    },
    async passes(more) { const { text } = await back(more); assert.equal(current(), `releases/${R_OLD}`); return text; },
  };
}
const EVERY = { force: true, withoutRelocation: true, withoutCopy: true, withoutEpisodes: true, withoutLfs: true, withoutLayout: true, withoutInstanceStopped: true, withoutBridge: true };

test("(1) a workflow step that waits for a sign-in stops the rollback to a release that would skip it", async (t) => {
  await t.test("a known number: no switch helps, the way out is named", async () => {
    const h = await host({ runs: { loginWaiting: 2 } });
    try {
      await h.refused(/2 workflow run\(s\) whose step waits for a sign-in.*Way out: have the sign-in answered or declined.*or cancel the workflow/, { ...EVERY, withoutLoginWaiting: true });
    } finally { h.fd.cleanUp(); }
  });
  for (const [what, o] of [["none waits", {}], ["the target knows the state", { knows: NOW, runs: { loginWaiting: 2 } }]]) {
    await t.test(`${what}: it passes`, async () => { const h = await host(o); try { await h.passes(); } finally { h.fd.cleanUp(); } });
  }
  await t.test("unknown: only its own switch", async () => {
    const h = await host({ runs: { loginWaiting: null } });
    try {
      await h.refused(/backend without field `loginWaiting`.*--rollback-without-login-waiting \(you assure/, EVERY);
      assert.match(await h.passes({ withoutLoginWaiting: true }), /--rollback-without-login-waiting: unknown numbers overridden/);
    } finally { h.fd.cleanUp(); }
  });
  await t.test("the verdict: the answer before the reading, the reading for a stopped or silent B", () => {
    const known = new Set(BEFORE), read = (count) => ({ count, reason: "" });
    const lock = (b) => loginWaitingLock({ known, bs: [{ name: "b", runs: null, stopped: false, ...b }] }).locks.map((s) => s.kind);
    assert.deepEqual(lock({ runs: { loginWaiting: 0 }, loginWaitingReading: read(3) }), []);
    assert.deepEqual(lock({ stopped: true, runs: { loginWaiting: 0 }, loginWaitingReading: read(3) }), ["known"], "an answer from before the stop counted");
    assert.deepEqual([lock({ loginWaitingReading: read(0) }), lock({ loginWaitingReading: read(null) }), lock({})], [[], ["unknown"], ["unknown"]]);
    const { locks } = loginWaitingLock({ known, bs: [{ name: "b", runs: null, stopped: true }] });
    assert.deepEqual([lockRuling({ locks }, EVERY).further, lockRuling({ locks }, { withoutLoginWaiting: true }).further], [false, true]);
    assert.deepEqual([null, {}, { loginWaiting: 0 }, { loginWaiting: 2 }].map((r) => loginWaitingRow(r)[2]), ["warn", "warn", "ok", "ok"]);
  });
  for (const argv of [["server"], ["rollback", "client"], ["status"]]) for (const s of ["--rollback-without-login-waiting", "--rollback-locks-out-vaults"]) assert.throws(() => parseArgs([...argv, s]), /belongs to `rollback server` only/);
  const o = parseArgs(["rollback", "server", "--yes", "--force"]);
  assert.deepEqual([o.rollbackWithoutLoginWaiting, o.rollbackLocksOutVaults], [false, false]);
});

test("(2) the reader counts open runs at a sign-in and those left to their agents, and nothing else", () => {
  const file = path.join(ROOT, "reader.db"), db = new DatabaseSync(file);
  const read = () => loginWaitingFromReading(execFileSync(process.execPath, ["-e", LOGIN_WAITING_SCRIPT], { env: { ...process.env, [COPIES_DB_VAR]: file }, encoding: "utf8" }));
  try {
    assert.deepEqual(read(), { count: 0, reason: "" }, "no workflow ever ran");
    db.exec("CREATE TABLE workflow_runs (id INTEGER PRIMARY KEY, status TEXT, cursor TEXT)");
    const at = { pending: { kind: "agent_login" } }, left = { agentsLeft: true };
    for (const [status, cursor] of [["waiting", at], ["running", left], ["done", at], ["cancelled", left], ["waiting", { pending: { kind: "agent_ask" } }], ["running", { agentsLeft: false }], ["running", {}]]) {
      db.prepare("INSERT INTO workflow_runs (status, cursor) VALUES (?, ?)").run(status, JSON.stringify(cursor));
    }
    assert.deepEqual(read(), { count: 2, reason: "" });
    db.exec("UPDATE workflow_runs SET cursor = 'torn'");
    assert.deepEqual([read().count, /unreadable/.test(read().reason)], [null, true]);
    assert.equal(loginWaitingFromReading("", "docker: no such image").reason, "reader without answer (docker: no such image)");
  } finally { db.close(); }
});

test("(3) the web page from before 0.16 in front of the gateway of 0.16: who has a vault could not sign in", async (t) => {
  const OLD = 'post("/gw/login",{username:u,password:p})', NEW = `post("${PROOF_PAGE_MARK}",{username:u})`;
  await t.test("it stops, names them, and only its own switch goes on", async () => {
    const h = await host({ page: OLD, vaults: ["ada", "bob"] });
    try {
      await h.refused(/2 account\(s\) with a password vault: ada, bob\..*DEPLOY\.md, "Rollback".*--rollback-locks-out-vaults/, { ...EVERY, withoutLoginWaiting: true });
      assert.match(await h.passes({ withLockedOut: true }), /--rollback-locks-out-vaults: no longer possible on the web and in the desktop app for 2 account/);
    } finally { h.fd.cleanUp(); }
  });
  await t.test("the image of the release would have to be built first: it stops before that", async () => {
    const h = await host({ page: OLD, vaults: ["ada"], candidate: false });
    try { await h.refused(/1 account\(s\) with a password vault: ada/); } finally { h.fd.cleanUp(); }
  });
  await t.test("who has a vault cannot be read: it stops as well", async () => {
    const h = await host({ page: OLD, vaults: "broken" });
    try { await h.refused(/every account with a password vault — who has one cannot be read \(.*not a database/); } finally { h.fd.cleanUp(); }
  });
  await t.test("a vault set up after the first look: the second one, right before the first swap, stops it", async () => {
    const h = await host({ page: OLD });
    const sets = `const{DatabaseSync}=require("node:sqlite");new DatabaseSync(process.argv[1]).exec("DELETE FROM vaults;INSERT INTO vaults SELECT id FROM users")`;
    disruptions([{ pattern: `cbase-backend:cand-${R_OLD}`, command: `'${process.execPath}' --no-warnings -e '${sets}' '${path.join(REMOTE, "data/gateway.db")}'; "$target" "$@"; exit $?` }]);
    try { await h.refused(/1 account\(s\) with a password vault: noone/, EVERY); } finally { h.fd.cleanUp(); }
  });
  for (const [what, o] of [
    ["the gateway went back first", { page: OLD, level: 2, vaults: ["ada"] }], ["the page signs in with a proof", { page: NEW, vaults: ["ada"] }],
    ["nobody has a vault", { page: OLD }], ["the release has no page", { vaults: ["ada"] }],
  ]) await t.test(`${what}: no lock`, async () => { const h = await host(o); try { await h.passes(); } finally { h.fd.cleanUp(); } });
});

test("(4) this release: its capabilities carry the word, and its page asks the address the lock looks for", () => {
  assert.ok(NOW.includes(LOGIN_WAITING));
  assert.equal(PROOF_PAGE_MARK, SIGN_IN_ROUTES.start.path);
  assert.ok(fs.readFileSync(path.join(REPO, "web/src/lib/vault/sign-in.ts"), "utf8").includes(`"${PROOF_PAGE_MARK}"`), "the web page does not carry the address as one text");
});
