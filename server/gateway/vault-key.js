// The server's own key for the password vault: 32 random bytes in a file of its own (GW_VAULT_KEY_FILE, by default
// <GW_DATA>/../secrets/vault-key). It seals the two things the server must be able to hand out itself — the standing copies and the
// password wraps — so that a stolen gateway.db (or a backup of it) yields neither. That only holds while the two are kept apart: a
// file inside the data folder is refused, and it belongs into a backup of its own.
//
// States (KEY_STATES of vault-contract.js):
//   none      no file and nothing sealed yet — it is created with the first thing to seal
//   ready     the file opens what the database holds
//   missing   sealed rows, no file. A new one is NOT created: it would open nothing and hide that the old one is gone
//   foreign   the file is another one than the rows were sealed with (or is none at all: wrong length)
//   lost      missing or foreign, but this process still has the right key in memory. What is stored opens until the next restart, nothing
//             new is sealed: it could not be opened after that. Said at once, while putting the file back is still enough
//   refused   the path lies in the data folder
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { FORMAT } from "./vault-contract.js";
import { decrypt, encrypt, hkdf } from "./vault-crypto.js";

const PREFIX = "s1.";
/** Where the key lies: next to the data folder, never in it. */
export const vaultKeyFile = (dataDir, env = process.env) => env.GW_VAULT_KEY_FILE || path.resolve(dataDir, "..", "secrets", "vault-key");
export const idOf = (key) => hkdf(key, "cbase/v1/server-key-id").subarray(0, 8).toString("hex");
const boundOf = (parts) => Buffer.from(JSON.stringify(parts), "utf8");

// The nearest existing folder with its links resolved, plus what does not exist yet: a link must not carry the file into the data.
function realPath(file) {
  let at = path.resolve(file);
  const rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync(at), ...rest); } catch { /* not there yet */ }
    if (path.dirname(at) === at) return path.join(at, ...rest);
    rest.unshift(path.basename(at));
    at = path.dirname(at);
  }
}
const inside = (file, dir) => { const r = path.relative(dir, file); return r === "" || (r !== ".." && !r.startsWith(`..${path.sep}`) && !path.isAbsolute(r)); };

/** `sealedKeyIds()`: the key ids the database holds sealed rows of. */
export function serverKey({ file, dataDir, sealedKeyIds }) {
  let key = null; // once it has opened the rows it stays in memory
  let told = false;
  // The file is read every time: what is sealed with a key that only this process has is gone with it.
  function state() {
    if (inside(realPath(file), realPath(dataDir))) { key = null; return "refused"; }
    const ids = sealedKeyIds();
    const fits = (k) => k.length === FORMAT.keyBytes && ids.every((id) => id === idOf(k));
    let raw = null, unreadable = false;
    try { raw = fs.readFileSync(file); } catch (e) { unreadable = e?.code !== "ENOENT"; }
    if (raw && fits(raw)) { key = raw; told = false; return "ready"; }
    if (key && ids.length && fits(key)) {
      if (!told) { told = true; console.error(LOST); }
      return "lost";
    }
    key = null;
    if (raw) return "foreign";
    return ids.length || unreadable ? "missing" : "none";
  }
  const LOST = `[gateway] WARNING: the vault key ${file} is gone or was replaced while the gateway runs. Put the right file back BEFORE the next restart: until then what is stored still opens, nothing new is sealed; after a restart without it standing permissions are off and a vault opens only with an enrolled device or a passkey.`;
  // For the case that no backup has it. The paths as this gateway sees them: in another shell they are not set.
  const quoted = (s) => (/^[\w./-]+$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);
  const GIVE_UP = `If it is lost for good, this says what giving it up costs, and does it with --yes while the gateway is stopped: GW_DATA=${quoted(path.resolve(dataDir))} GW_VAULT_KEY_FILE=${quoted(path.resolve(file))} ${quoted(process.execPath)} ${quoted(path.join(import.meta.dirname, "vault-recovery.js"))} give-up-key`;
  // Whole or not at all: written next to it, brought to the disk, then linked — `link` fails when the name is taken.
  function create() {
    const dir = path.dirname(file);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const fresh = `${file}.${crypto.randomBytes(6).toString("hex")}.new`;
    const fd = fs.openSync(fresh, "wx", 0o600);
    try {
      fs.writeSync(fd, crypto.randomBytes(FORMAT.keyBytes));
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    try { fs.linkSync(fresh, file); } catch (e) { if (e?.code !== "EEXIST") throw e; } finally { fs.rmSync(fresh, { force: true }); }
    try { const d = fs.openSync(dir, "r"); try { fs.fsyncSync(d); } finally { fs.closeSync(d); } } catch { /* not every file system syncs a folder */ }
  }
  /** Whether something can be sealed now; creates the file for the first time. */
  function usable() {
    if (state() === "none") {
      try { create(); } catch (e) { console.error(`[gateway] Vault key ${file} cannot be created: ${e?.message || e}`); return false; }
    }
    return state() === "ready";
  }
  return {
    file, state, usable,
    /** Whether what is stored can be opened. */
    opens() { return ["ready", "lost"].includes(state()); },
    /** `{ keyId, sealed }`, bound to `parts` — null while the key is not usable. */
    seal(plain, parts) {
      if (!usable()) return null;
      return { keyId: idOf(key), sealed: `${PREFIX}${encrypt(hkdf(key, "cbase/v1/server-seal"), plain, boundOf(parts)).toString("base64url")}` };
    },
    /** The bytes, null when the key is not ready or the row was moved to another place. */
    open(sealed, parts) {
      if (!this.opens() || !String(sealed).startsWith(PREFIX)) return null;
      return decrypt(hkdf(key, "cbase/v1/server-seal"), Buffer.from(sealed.slice(PREFIX.length), "base64url"), boundOf(parts));
    },
    /** The gateway ends now, and with it the last copy of a key whose file is gone: said once more. */
    farewell() { told = false; state(); },
    /** What is wrong, and what it means: for the start of the gateway, and every hour after it. */
    warnings() {
      const what = state();
      if (what === "refused") return [`[gateway] WARNING: the vault key ${file} lies inside GW_DATA — whoever copies that folder has the key too. It is not used: no vault can be set up and standing permissions are off. Set GW_VAULT_KEY_FILE to a path outside.`];
      if (what === "lost") return [LOST];
      if (what === "missing") return [`[gateway] WARNING: the vault key ${file} is missing, but gateway.db holds values sealed with it. Standing permissions are off and a vault opens only with an enrolled device or a passkey, until the file is back from its backup. No new one is created. ${GIVE_UP}`];
      if (what === "foreign") return [`[gateway] WARNING: the vault key ${file} is not the one gateway.db was sealed with. Standing permissions are off and a vault opens only with an enrolled device or a passkey, until the right file is back from its backup. ${GIVE_UP}`];
      const out = [];
      if (what === "ready") {
        const open = [[file, 0o77], [path.dirname(file), 0o77]].filter(([p, mask]) => (fs.statSync(p).mode & mask) !== 0).map(([p]) => p);
        if (open.length) out.push(`[gateway] WARNING: other users of this machine can reach the vault key (${open.join(", ")}) — set the file to 0600 and its folder to 0700.`);
      }
      return out;
    },
  };
}
