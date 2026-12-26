#!/usr/bin/env node
// Two steps after a loss, for the operator, on the stopped gateway (DEPLOY.md, "The vault key"):
//
//   node vault-recovery.js give-up-key      the vault key is lost for good. What only it opens goes: the standing permissions and the way into
//                                           a vault by password. After that the gateway makes a new key; before, no vault can be set up at all
//   node vault-recovery.js after-restore    an older gateway.db was put back. What was taken from someone since is in it again: every session,
//                                           every phone's notifications and every standing permission end, and every device fetches its vault anew
//
// Without --yes it says what that costs and changes nothing (exit code 2). GW_DATA and GW_VAULT_KEY_FILE as the gateway has them: the
// warning of the gateway about its key names the whole command. Guard: vault-recovery.test.js.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { FORMAT } from "./vault-contract.js";
import { idOf, serverKey, vaultKeyFile } from "./vault-key.js";
import { giveUpKeys } from "./vault-store.js";
import { afterRestore, initUsers } from "./users.js";

const say = (...lines) => console.log(lines.join("\n"));
/** Nothing has been changed up to here. */
function stop(text, code = 1) { console.error(text); process.exit(code); }
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const DATA_DIR = process.env.GW_DATA || path.join(import.meta.dirname, "data");
const DB_FILE = path.join(DATA_DIR, "gateway.db");
const KEY_FILE = vaultKeyFile(DATA_DIR);

/** The processes that have the database open; null when this machine does not tell. */
function openedBy(file) {
  if (fs.existsSync("/proc/self/fd")) {
    const real = fs.realpathSync(file);
    const has = (pid) => { try { return fs.readdirSync(`/proc/${pid}/fd`).some((fd) => { try { return fs.readlinkSync(`/proc/${pid}/fd/${fd}`) === real; } catch { return false; } }); } catch { return false; } };
    return fs.readdirSync("/proc").filter((p) => /^\d+$/.test(p) && Number(p) !== process.pid && has(p));
  }
  const r = spawnSync("lsof", ["-t", "--", file], { encoding: "utf8" });
  return r.error || r.stderr.trim() ? null : r.stdout.split("\n").filter(Boolean);
}
function mustStandStill() {
  const by = openedBy(DB_FILE);
  if (by === null) stop("Whether the gateway still runs cannot be seen here (neither /proc nor lsof). Nothing was changed.");
  if (by.length) stop(`${DB_FILE} is open in process ${by.join(", ")}: stop the gateway first. Nothing was changed.`);
}

/** Reads without changing anything, not even the tables a newer version would add. */
function read(fn) {
  const db = new DatabaseSync(DB_FILE, { readOnly: true });
  try {
    db.exec("PRAGMA busy_timeout = 5000");
    const has = (table) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
    return fn({ vaults: has("vaults"), all: (sql, ...values) => db.prepare(sql).all(...values), n: (table) => (has(table) ? Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n) : 0) });
  } finally { db.close(); }
}

function giveUpKey() {
  const ids = read((db) => (db.vaults ? db.all("SELECT key_id AS id FROM vault_standing UNION SELECT key_id FROM vault_wraps WHERE key_id IS NOT NULL").map((r) => r.id) : []));
  const state = serverKey({ file: KEY_FILE, dataDir: DATA_DIR, sealedKeyIds: () => ids }).state();
  if (state === "refused") stop(`${KEY_FILE} lies inside the data folder: set GW_VAULT_KEY_FILE as the gateway has it. Nothing was changed.`);
  if (state === "ready" && ids.length) stop(`${KEY_FILE} is the right key: there is nothing to give up. Nothing was changed.`);
  if (!ids.length) stop("Nothing in the database is sealed with a key: there is nothing to give up. Nothing was changed.");
  let raw = null;
  try { raw = fs.readFileSync(KEY_FILE); } catch (e) {
    if (e.code !== "ENOENT") stop(`${KEY_FILE} is there but cannot be read (${e.code}): it may be the right one. Run this as the user of the gateway. Nothing was changed.`);
  }
  if (raw && raw.length !== FORMAT.keyBytes) stop(`${KEY_FILE} is no key (${raw.length} bytes instead of ${FORMAT.keyBytes}): put it aside, then run this again. Nothing was changed.`);
  // Another key that is whole stays: it is as good as a new one.
  const lost = ids.filter((id) => !raw || id !== idOf(raw));
  const cost = read((db) => {
    const sealed = "key_id IN (SELECT value FROM json_each(?))", list = JSON.stringify(lost);
    return {
      standing: db.all(`SELECT user_id FROM vault_standing WHERE ${sealed}`, list),
      ways: db.all(`SELECT u.username AS name, EXISTS (SELECT 1 FROM vault_wraps o WHERE o.user_id = w.user_id AND o.kind <> 'password') AS other
                    FROM vault_wraps w JOIN users u ON u.id = w.user_id WHERE w.${sealed} ORDER BY name`, list),
    };
  });
  const gone = cost.ways.filter((w) => !w.other).map((w) => w.name);
  say(
    `The vault key ${KEY_FILE} is ${raw ? "not the one the database was sealed with" : "missing"}. If any backup still has the right one, put it back instead: that costs nothing.`,
    "Giving it up",
    `- ends ${count(cost.standing.length, "standing permission")} in ${count(new Set(cost.standing.map((r) => r.user_id)).size, "vault")}; each can be switched on again,`,
    `- takes the way in by password from ${count(cost.ways.length, "vault")}; ${cost.ways.length - gone.length} of them can still be opened with an enrolled device or a passkey, and there the password is stored anew,`,
    gone.length ? `- LOSES ${count(gone.length, "vault")} for good, with every login in it: ${gone.join(", ")}. There is no device and no passkey; the owner deletes the vault and sets up a new one.` : "- loses no vault.",
  );
  return () => {
    initUsers(DATA_DIR);
    giveUpKeys(lost);
    say("", raw ? `Done. The gateway goes on with the key in ${KEY_FILE}.` : "Done. The gateway makes a new key when the next vault needs one.", "Back that file up, apart from the database.");
  };
}

function restored() {
  const n = read((db) => Object.fromEntries(["users", "vaults", "vault_standing", "sessions", "push_devices", "public_links"].map((t) => [t, db.n(t)])));
  say(
    `For a ${DB_FILE} that was put back from a backup (${count(n.users, "account")}, ${count(n.vaults, "vault")}). It ends what may have been taken from someone since:`,
    `- ${count(n.sessions, "session")}: everybody signs in again,`,
    `- the notifications to ${count(n.push_devices, "phone")}, until the app is opened and signed in again,`,
    `- ${count(n.vault_standing, "standing permission")}: agents ask again, and each can be switched on again.`,
    "Every device then fetches its vault as a whole.",
  );
  return () => {
    initUsers(DATA_DIR);
    afterRestore();
    say("", "Done. The rest stands as on the day of the backup, and nobody is told by the apps. Tell the people with an account:",
      "- Logins, and the places where each may be used, are those of that day: look through them, and enter again what was changed since.",
      "- A device or passkey that was taken out since is in the list again: take it out again. If somebody else may have it, renew the vault key.",
      "- The sign-in password is the one of that day.",
      `For yourself: accounts that were locked or deleted since are back, and so are public file links that were withdrawn (${n.public_links} in the database).`);
  };
}

const COMMANDS = { "give-up-key": giveUpKey, "after-restore": restored };
const [command, ...rest] = process.argv.slice(2);
if (!Object.hasOwn(COMMANDS, command ?? "") || rest.some((a) => a !== "--yes")) stop(`usage: node vault-recovery.js ${Object.keys(COMMANDS).join("|")} [--yes]   (with GW_DATA and GW_VAULT_KEY_FILE as the gateway has them)`);
if (!fs.existsSync(DB_FILE)) stop(`No database at ${DB_FILE}: set GW_DATA as the gateway has it.`);
const change = COMMANDS[command]();
if (!rest.length) stop("\nNothing was changed. To do it: stop the gateway, then the same command with --yes.", 2);
mustStandStill();
change();
