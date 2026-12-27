// What this Mac remembers about its servers, in `vault-device.json` of the app's data folder (0600). No password, no key and no entry:
//
//   deviceId                 the id this installation gives itself, the same at the sign-in and in its wrap
//   servers[host].names      canonical sign-in names known to be at scheme 2: the readable password never goes there again
//   servers[host].proofs     true: the server takes proofs, also when no name is left that says so (`drop`)
//   servers[host].last       canonical name of the last sign-in here. The server names the account, too, so its word counts only where it says this one
//   servers[host].owners     canonical sign-in name → the user id it had here. What is remembered is filed under an id the server names: another
//                            id for a known name would make this Mac forget, so it is judged like another vault
//   servers[host].accounts   per user id: `epoch`, `keyGen`, `revision` (the highest seen), `standing` (entry id → whether with the one-time
//                            code: the permissions switched on or confirmed on this Mac) `known`: `{ keyGen, print }`, the fingerprint of the vault
//                            key (crypto.js knownKey), and `way`, this Mac's way into the vault:
//                            `{ wrapId, blob, publicKey }` — worth nothing without the Secure Enclave of this Mac and a finger. `imports`: which
//                            websites were imported here, for which place (../import/kept.js). They belong to no vault and outlive it
//
// A server is known by its host NAME, without scheme and port: a redirect may move the app to https and to another port of the same name
// (shell-rules.js securedServerUrl), and what is remembered has to hold there as well. Two servers on one name share the names of the
// accounts: the same name on both is told as a vault that was set up anew, each time the other one answers. A file that cannot be read is not an empty one: it throws, and only a person starts over (`forgetAll`).
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** The canonical name: every spelling is the same account for the server. */
export const signInName = (typed) => typed.trim().toLowerCase();

/** Writes a file that only this user may read, in one step: a crash leaves the old one or the new one. */
export function writePrivate(file, text) {
  const next = path.join(path.dirname(file), `.${path.basename(file)}.${crypto.randomUUID()}`);
  try {
    fs.writeFileSync(next, text, { mode: 0o600, flag: "wx" });
    fs.renameSync(next, file);
  } catch (e) { fs.rmSync(next, { force: true }); throw e; }
}

export function deviceMemory(file) {
  let data = null;
  const plain = (v) => !!v && typeof v === "object" && !Array.isArray(v);
  function load() {
    if (data) return data;
    let text = null;
    try { text = fs.readFileSync(file, "utf8"); } catch (e) { if (e.code !== "ENOENT") throw Object.assign(new Error("unreadable"), { code: "MEMORY" }); }
    let found = null;
    if (text !== null) {
      try { found = JSON.parse(text); } catch { /* below */ }
      if (!plain(found) || typeof found.deviceId !== "string" || !plain(found.servers)) throw Object.assign(new Error("unreadable"), { code: "MEMORY" });
    }
    data = found ?? { deviceId: crypto.randomUUID(), servers: {} };
    return data;
  }
  const save = () => writePrivate(file, `${JSON.stringify(data, null, 2)}\n`);
  const serverOf = (host) => (Object.hasOwn(load().servers, host) ? data.servers[host] : null);
  const own = (host) => { load(); return (data.servers[host] = serverOf(host) ?? { names: [], accounts: {} }); };
  return {
    /** Stored before it is used: an id nobody finds again would be another device at every sign-in. */
    deviceId() { const isNew = !data && !fs.existsSync(file); const { deviceId } = load(); if (isNew) save(); return deviceId; },
    knows: (host, name) => serverOf(host)?.names.includes(signInName(name)) ?? false,
    /** Whether this server takes proofs: then nobody who is signed in already has to send a readable password, under whatever name. */
    takesProofs: (host) => (serverOf(host)?.names.length ?? 0) > 0 || serverOf(host)?.proofs === true,
    learn(host, name) { const s = own(host), n = signInName(name); if (!s.names.includes(n)) { s.names.push(n); save(); } },
    account(host, userId) { const a = serverOf(host)?.accounts; return a && Object.hasOwn(a, userId) ? a[userId] : null; },
    /** What is known of everybody who signed in to this server here. */
    accounts: (host) => Object.values(serverOf(host)?.accounts ?? {}),
    last: (host) => serverOf(host)?.last ?? null,
    signedIn(host, name) { const s = own(host), n = signInName(name); if (s.last !== n) { s.last = n; save(); } },
    owner(host, name) { const o = serverOf(host)?.owners, n = signInName(name); return o && Object.hasOwn(o, n) ? o[n] : null; },
    belongs(host, name, userId) { const s = own(host); s.owners = { ...s.owners, [signInName(name)]: userId }; save(); },
    /** `null` as the change drops what was known of the vault, e.g. after it was deleted. */
    note(host, userId, change) {
      const s = own(host), had = Object.hasOwn(s.accounts, userId) ? s.accounts[userId] : {};
      if (change) s.accounts[userId] = { ...had, ...change }; else if (had.imports?.length) s.accounts[userId] = { imports: had.imports }; else delete s.accounts[userId];
      save();
    },
    /** The account was deleted: its name, its id and its way in by Touch ID go. What stays names nobody. */
    drop(host, name, userId) {
      const s = own(host), n = signInName(name);
      if (s.names.length) s.proofs = true;
      s.names = s.names.filter((x) => x !== n);
      if (s.last === n) delete s.last;
      if (s.owners) delete s.owners[n];
      delete s.accounts[userId];
      save();
    },
    forget(host) { load(); delete data.servers[host]; save(); },
    forgetAll() { data = { deviceId: crypto.randomUUID(), servers: {} }; save(); },
  };
}

/** What is wrong with the server's answer against what this Mac has seen before; `null` = nothing.
 *  "key": an older vault key — it stays shut, whoever was locked out may hold that key. The others go on once the person has read them:
 *  "epoch" (set up anew), "gone" (there was a vault, now there is none), "older" (an earlier state of the same vault). */
export function setback(known, answer) {
  if (!known?.epoch) return null;
  if (!answer.exists) return "gone";
  if (answer.epoch !== known.epoch) return "epoch";
  if (answer.keyGen < known.keyGen) return "key";
  return answer.revision < known.revision ? "older" : null;
}
