// The operator's two steps after a loss (vault-recovery.js), as he runs them: the program itself, between two starts of the REAL gateway.
//   (1) the key file is gone for good: the gateway names the command, with its own paths. Without --yes the command says in numbers what it
//       costs and changes no byte; while the gateway runs it changes nothing either. Afterwards somebody else can set a vault up again, a
//       vault with a device opens and takes its password anew, the permission has ended like one that was switched off
//   (2) it gives up nothing that is not lost: the right key, a file that cannot be read, one that is no key, a path in the data folder,
//       nothing sealed. Another whole key stays and is the new one
//   (3) an older database put back: the phone that was taken out since is signed out and gets no notifications, the permission that was
//       switched off since stays off, every device gets the full state with a higher revision, and the operator reads what to tell
//   (4) a database from before 0.16; no database, another word: nothing is created or changed. DEPLOY.md knows every command
// COUNTER-TESTS, each seen red: the DELETE of the wraps out of giveUpKeys, endStanding out of it, mustStandStill dropped, the command out of the
// warning ⇒ (1); the check for EACCES or for the length dropped ⇒ (2); sessions, push_devices or endStanding out of the restore, the
// revisions not raised ⇒ (3).
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { prepareSetup } from "./gateway-harness.mjs";
import { newDevice, passwordKeys, sealWrap } from "./vault-device.mjs";

const PW = "anchor velvet cactus orbit tulip";
const TOOL = path.join(import.meta.dirname, "vault-recovery.js");
const run = (data, args, more) => {
  const { GW_VAULT_KEY_FILE: _, ...env } = process.env;
  return spawnSync(process.execPath, [TOOL, ...args], { env: { ...env, GW_DATA: data, ...more }, encoding: "utf8" });
};
const sha = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

/** A gateway with users who sign in with a proof; `vault(name)` signs in and sets one up, `phone(d)` enrols a device with its own session. */
async function setup(names) {
  const gw = await prepareSetup();
  const keys = await passwordKeys(PW);
  for (const n of names) gw.users.createUser({ username: n, proof: keys.proof, salt: keys.salt, iterations: keys.iterations, role: "user" });
  const signIn = async (name) => { const d = newDevice(gw.base); const r = await d.signIn(name, PW); assert.equal(r.status, 200); d.keys = r.keys; return d; };
  // The harness keeps the database open in THIS process, and the program would refuse for that. So it works in a folder beside it, and the file
  // goes there and back; the key file is the same one, next to both.
  const aside = path.join(gw.tmp, "stopped"), there = path.join(aside, "gateway.db"), db = path.join(gw.data, "gateway.db");
  fs.mkdirSync(aside);
  const besides = (fn) => { fs.copyFileSync(db, there); const r = fn(aside); fs.copyFileSync(there, db); return r; };
  return {
    gw, signIn, besides, tool: (args, more) => besides((data) => run(data, args, more)), db: path.join(gw.data, "gateway.db"), key: path.join(gw.tmp, "secrets", "vault-key"),
    async vault(name) { const d = await signIn(name); assert.equal((await d.createVault(d.keys)).status, 200); return d; },
    async phone(d, name) {
      const p = await signIn(name), id = crypto.randomUUID();
      Object.assign(p, { vaultKey: d.vaultKey, keyGen: 1, userId: d.userId, wrapId: id });
      const cipher = sealWrap(crypto.randomBytes(32), d.vaultKey, { kind: "device", userId: d.userId, wrapId: id, keyGen: 1 });
      assert.equal((await p.vault("POST", "/gw/vault/wraps", { id, kind: "device", keyGen: 1, label: "phone", deviceId: "device-0001", platform: "ios", cipher })).status, 200);
      return p;
    },
  };
}
const standingOn = async (d, id) => assert.equal((await d.vault("PUT", `/gw/vault/entries/${id}/standing`, { rev: 1, password: "placeholder-secret", totp: null })).status, 200);
const standing = (e) => [e.standing, e.accessRev];

test("(1) the key is lost for good: what it costs is said first, and afterwards the vaults of the others work again", async () => {
  const s = await setup(["ada", "bob", "cleo"]), { gw } = s;
  try {
    await gw.start();
    const ada = await s.vault("ada"), bob = await s.vault("bob");
    await s.phone(ada, "ada");
    const { id } = await ada.add();
    await standingOn(ada, id);
    const before = (await ada.ask("GET", "/gw/vault")).json;
    await gw.drain();
    fs.rmSync(s.key);
    await gw.start();
    assert.ok(await gw.waitForLog(/WARNING: the vault key .* is missing.*\n/));
    const cleo = await s.signIn("cleo");
    assert.equal((await cleo.createVault(cleo.keys)).code, "VAULT_KEY", "somebody who never had a vault is blocked");

    const command = /with --yes while the gateway is stopped: (.+)$/m.exec(gw.log())?.[1];
    assert.match(String(command), /vault-recovery\.js give-up-key$/, "the warning does not name the way out");
    const typed = (more = "", data = gw.data) => spawnSync("/bin/sh", ["-c", command.replace(`GW_DATA=${gw.data} `, `GW_DATA=${data} `) + more], { env: { PATH: process.env.PATH }, encoding: "utf8" });
    const bytes = sha(s.db);
    const said = typed();
    assert.equal(said.status, 2, said.stderr);
    for (const text of [/is missing/, /ends 1 standing permission in 1 vault;/, /by password from 2 vaults; 1 of them can still be opened/, /LOSES 1 vault for good.*: bob\./]) assert.match(said.stdout, text);
    assert.match(said.stderr, /Nothing was changed/);
    const running = typed(" --yes");
    assert.equal(running.status, 1);
    assert.match(running.stderr, /open in process \d+.*stop the gateway first/);
    assert.equal(sha(s.db), bytes);

    await gw.drain();
    const done = s.besides((data) => typed(" --yes", data));
    assert.equal(done.status, 0, done.stderr);
    assert.equal(fs.existsSync(s.key), false, "the key is made by the gateway, with the first thing to seal");
    await gw.start();
    const again = await s.signIn("cleo");
    assert.equal((await again.createVault(again.keys)).status, 200, "still blocked");
    assert.equal(fs.statSync(s.key).size, 32);

    const a = await s.signIn("ada"); // with the vault key its phone holds
    Object.assign(a, { vaultKey: ada.vaultKey, keyGen: 1, userId: ada.userId });
    const now = (await a.ask("GET", `/gw/vault?since=${before.revision}&epoch=${before.epoch}`)).json;
    assert.deepEqual([now.standing.key, now.password.state, now.wraps.length], ["ready", "none", 1]);
    assert.deepEqual(now.entries.map(standing), [[false, before.entries[0].accessRev + 1]], "the devices do not learn that the permission ended");
    assert.ok((await a.ask("GET", "/gw/vault/log")).json.rows.some((r) => r.kind === "standing-off" && r.entryId === id));
    const wrapId = crypto.randomUUID();
    const wrap = { id: wrapId, cipher: sealWrap(a.keys.kek, a.vaultKey, { kind: "password", userId: a.userId, wrapId, keyGen: 1 }) };
    assert.equal((await a.vault("PUT", "/gw/vault/password-wrap", { proof: a.keys.proof, wrap })).status, 200);
    assert.equal((await a.ask("GET", "/gw/vault")).json.password.state, "current");

    const b = await s.signIn("bob");
    assert.equal((await b.ask("DELETE", "/gw/vault", { proof: b.keys.proof })).status, 200);
    assert.equal((await b.createVault(b.keys)).status, 200, "the owner of a lost vault cannot begin anew");
    assert.ok(bob.vaultKey);
  } finally { await gw.end(); }
});

test("(2) nothing is given up that is not lost", async (t) => {
  const s = await setup(["ada"]), { gw } = s;
  const refuses = (text, more) => {
    const before = sha(s.db), r = s.tool(["give-up-key", "--yes"], more);
    assert.deepEqual([r.status, text.test(r.stderr), sha(s.db)], [1, true, before], `${text}: ${r.stdout}${r.stderr}`);
  };
  try {
    refuses(/nothing to give up/);
    await gw.start();
    const d = await s.vault("ada");
    await gw.drain();
    refuses(/is the right key/);
    refuses(/lies inside the data folder/, { GW_VAULT_KEY_FILE: path.join(gw.tmp, "stopped", "vault-key") });
    const right = fs.readFileSync(s.key);
    fs.chmodSync(s.key, 0);
    if (process.getuid() === 0) t.diagnostic("root reads every file: the unreadable one is not walked here");
    else refuses(/cannot be read \(EACCES\)/);
    fs.chmodSync(s.key, 0o600);
    fs.writeFileSync(s.key, right.subarray(1));
    refuses(/is no key \(31 bytes/);
    const other = Buffer.alloc(32, 9);
    fs.writeFileSync(s.key, other);
    const r = s.tool(["give-up-key", "--yes"]);
    assert.deepEqual([r.status, /not the one the database was sealed with/.test(r.stdout)], [0, true], r.stderr);
    assert.deepEqual(fs.readFileSync(s.key), other);
    await gw.start();
    const again = await s.signIn("ada");
    assert.equal((await again.ask("GET", "/gw/vault")).json.standing.key, "ready");
    assert.ok(d.vaultKey);
  } finally { await gw.end(); }
});

test("(3) an older database is put back: what was taken from someone since does not come back with it", async () => {
  const s = await setup(["ada"]), { gw } = s;
  const sql = (fn) => { const db = new DatabaseSync(s.db, { timeout: 5_000 }); try { return fn(db); } finally { db.close(); } };
  try {
    await gw.start();
    const ada = await s.vault("ada");
    const { id } = await ada.add();
    await standingOn(ada, id);
    const phone = await s.phone(ada, "ada");
    await gw.drain();
    sql((db) => db.prepare("INSERT INTO push_devices (installation_id, user_id, token, environment, created_at, last_seen) VALUES ('i1', ?, 'placeholder', 'production', 1, 1)").run(ada.userId));
    const monday = path.join(gw.tmp, "monday.db");
    fs.copyFileSync(s.db, monday);

    await gw.start();
    const web = await s.signIn("ada");
    Object.assign(web, { vaultKey: ada.vaultKey, keyGen: 1, userId: ada.userId });
    assert.equal((await web.vault("DELETE", `/gw/vault/wraps/${phone.wrapId}`)).status, 200);
    assert.equal((await web.vault("DELETE", `/gw/vault/entries/${id}/standing`)).status, 200);
    const known = (await web.ask("GET", "/gw/vault")).json;
    assert.deepEqual([known.wraps.length, known.entries.map(standing)], [0, [[false, 3]]]);
    await gw.drain();

    fs.copyFileSync(monday, s.db);
    const said = s.tool(["after-restore"]);
    assert.deepEqual([said.status, sha(s.db)], [2, sha(monday)], said.stderr);
    assert.match(said.stdout, /1 phone,[^]*1 standing permission:/);
    const done = s.tool(["after-restore", "--yes"]);
    assert.equal(done.status, 0, done.stderr);
    assert.match(done.stdout, /device or passkey that was taken out since is in the list again: take it out again/);
    assert.deepEqual(sql((db) => ["sessions", "push_devices", "vault_standing"].map((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n)), [0, 0, 0]);

    await gw.start();
    for (const [what, cookie] of [["the phone that was taken out", phone.cookie], ["the session from before", ada.cookie]]) {
      const k = newDevice(gw.base);
      k.cookie = cookie;
      assert.equal((await k.ask("GET", "/gw/vault")).status, 401, `${what} is signed in again`);
    }
    const back = await s.signIn("ada");
    const now = (await back.ask("GET", `/gw/vault?since=${known.revision}&epoch=${known.epoch}`)).json;
    assert.deepEqual([now.full, now.revision > known.revision, now.entries.map(standing)], [true, true, [[false, 3]]]);
    assert.equal(now.wraps.length, 1, "the text for the people says that it is in the list again");
  } finally { await gw.end(); }
});

test("(4) a database from before the vault; no database; another word", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-recovery-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const none = run(root, ["after-restore", "--yes"]);
  assert.deepEqual([none.status, /No database at/.test(none.stderr), fs.readdirSync(root)], [1, true, []]);
  const db = new DatabaseSync(path.join(root, "gateway.db"), { timeout: 5_000 });
  db.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, pass_hash TEXT NOT NULL, salt TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user', created_at INTEGER NOT NULL);
    CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL);
    INSERT INTO users VALUES ('u1', 'ada', 'x', 'y', 'admin', 1); INSERT INTO sessions VALUES ('t', 'u1', 1, 1)`);
  db.close();
  assert.match(run(root, ["give-up-key", "--yes"]).stderr, /nothing to give up/);
  const doc = fs.readFileSync(new URL("../../DEPLOY.md", import.meta.url), "utf8");
  for (const word of /usage: node vault-recovery\.js (\S+)/.exec(run(root, []).stderr)[1].split("|")) assert.ok(doc.includes(`(\`${word}\`)`), `DEPLOY.md does not say when to run ${word}`);
  for (const args of [[], ["toString"], ["after-restore", "--force"], ["after-restore", "--yes", "x"]]) assert.match(run(root, args).stderr, /^usage:/m);
  const done = run(root, ["after-restore", "--yes"]);
  assert.deepEqual([done.status, /1 account, 0 vaults/.test(done.stdout)], [0, true], done.stderr);
  const after = new DatabaseSync(path.join(root, "gateway.db"), { readOnly: true, timeout: 5_000 });
  try { assert.deepEqual([after.prepare("SELECT username FROM users").all().length, after.prepare("SELECT * FROM sessions").all().length], [1, 0]); } finally { after.close(); }
});
