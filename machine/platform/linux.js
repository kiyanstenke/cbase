// Linux, without a desktop: the proof that nothing outside this folder depends on macOS. No package, no autostart, nobody to ask.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { FUNCTIONS, markIn } from "./index.js";
import { docker, endpoint, familyIn, loginShell, makeStop } from "./posix-common.js";

export const paths = (home = os.homedir()) => {
  const base = (name, fallback) => (path.isAbsolute(process.env[name] || "") ? process.env[name] : path.join(home, fallback));
  return { service: path.join(base("XDG_DATA_HOME", ".local/share"), "cbase-machine"), copies: path.join(home, "cbase"), logs: path.join(base("XDG_STATE_HOME", ".local/state"), "cbase-machine"), tmp: os.tmpdir() };
};

/** The "pretty" name of hostnamed, read where it keeps it (machine-info(5)): asking hostnamectl would need its service. `file`: that one, for a test. */
export async function name(file = "/etc/machine-info") {
  const said = /^[ \t]*PRETTY_HOSTNAME=(.*)$/m.exec(read(file))?.[1].trim() ?? "";
  const [, quote, inside] = /^(["'])(.*)\1$/.exec(said) ?? [null, "", said];
  return (quote === "'" ? inside : inside.replace(/\\(.)/g, "$1")).trim() || FUNCTIONS.name;
}

export async function can({ terminal = false, env = process.env } = {}) {
  const chrome = (env.PATH || "").split(":").some((d) => ["google-chrome", "google-chrome-stable"].some((n) => d && fs.existsSync(path.join(d, n))));
  return [terminal && "terminal", (await docker(env)) && "docker", chrome && "browser"].filter(Boolean);
}

// A file only the user reads. It can be copied to another machine, so there is no "hardware-key" here.
const keyFile = () => path.join(paths().service, "key.pem");
export const key = {
  async create() {
    if (!fs.existsSync(keyFile())) {
      fs.mkdirSync(path.dirname(keyFile()), { recursive: true, mode: 0o700 });
      const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
      fs.writeFileSync(keyFile(), privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
    }
    const { x, y } = crypto.createPublicKey(fs.readFileSync(keyFile())).export({ format: "jwk" });
    return Buffer.concat([Buffer.from([4]), Buffer.from(x, "base64url"), Buffer.from(y, "base64url")]).toString("base64");
  },
  sign: async (bytes) => crypto.sign("sha256", bytes, fs.readFileSync(keyFile())).toString("base64"),
  remove: async () => fs.rmSync(keyFile(), { force: true }),
};

// The start time counts from the start of the computer: only with that together it stands for one process.
let started = null;
const boot = () => { started ??= fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim(); return started; };
// /proc is read one process after the other, and one that hands itself on meanwhile (starts the next and ends) would stand in no list: neither it, which is
// gone when its turn comes, nor the next, which was not there yet. So whoever has come since is read as well, until nobody has.
const ROUNDS = 50;
function rows() {
  const found = [], seen = new Set();
  for (let round = 0; round < ROUNDS; round++) {
    const come = fs.readdirSync("/proc").filter((n) => /^\d+$/.test(n) && !seen.has(n));
    if (!come.length) break;
    for (const name of come) { seen.add(name); const row = rowOf(name); if (row) found.push(row); }
  }
  return found;
}
const read = (file) => { try { return fs.readFileSync(file, "utf8"); } catch { return ""; } }; // another user's, or ended meanwhile
function rowOf(name) {
  let stat;
  try { stat = fs.readFileSync(`/proc/${name}/stat`, "utf8"); } catch { return null; } // ended meanwhile
  // The name in parentheses may hold spaces and parentheses itself: count from the last one.
  const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
  if (f[0] === "Z" || f[0] === "X") return null;
  return { pid: Number(name), ppid: Number(f[1]), pgid: Number(f[2]), startedAt: `${boot()}:${f[19]}`, mark: markIn(read(`/proc/${name}/environ`)), name: stat.slice(stat.indexOf("(") + 1, stat.lastIndexOf(")")) };
}
export const families = async (procs) => { const all = rows(); return procs.map((p) => familyIn(all, p)); };
export const family = async (proc) => (await families([proc]))[0];
export const stop = makeStop(family);
export const shell = loginShell;
export const posixShell = () => "/bin/sh";
export const standIns = () => FUNCTIONS.standIns;
export const noDialog = () => FUNCTIONS.noDialog;

/** The address of /proc/net/tcp* : 32-bit words, each in the byte order of the machine. */
export function addressOf(hex) {
  const bytes = Buffer.from(hex, "hex");
  if (os.endianness() === "LE") bytes.swap32();
  if (bytes.length === 4) return bytes.join(".");
  if (bytes.every((b) => b === 0)) return "::";
  const mapped = bytes.subarray(0, 12).equals(Buffer.from("00000000000000000000ffff", "hex"));
  return mapped ? bytes.subarray(12).join(".") : new URL(`http://[${bytes.toString("hex").match(/.{4}/g).join(":")}]`).hostname.slice(1, -1);
}
export async function listeners() {
  const byInode = new Map();
  for (const file of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    let lines = [];
    try { lines = fs.readFileSync(file, "utf8").split("\n").slice(1); } catch { /* no IPv6 */ }
    for (const line of lines) {
      const f = line.trim().split(/\s+/);
      if (f[3] !== "0A") continue; // 0A = listening
      const [address, port] = f[1].split(":");
      byInode.set(f[9], { port: parseInt(port, 16), address: addressOf(address), program: "", pid: null });
    }
  }
  // The program is only known for the user's own processes; the port counts without it too.
  for (const pid of fs.readdirSync("/proc").filter((n) => /^\d+$/.test(n))) {
    try {
      for (const fd of fs.readdirSync(`/proc/${pid}/fd`)) {
        const m = /^socket:\[(\d+)\]$/.exec(fs.readlinkSync(`/proc/${pid}/fd/${fd}`));
        if (m && byInode.has(m[1])) Object.assign(byInode.get(m[1]), { pid: Number(pid), program: fs.readFileSync(`/proc/${pid}/comm`, "utf8").trim() });
      }
    } catch { /* another user's process, or ended meanwhile */ }
  }
  return [...byInode.values()];
}

export async function trash(target) {
  const dir = path.join(paths().service, "trash");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { fs.renameSync(target, path.join(dir, `${Date.now()}-${path.basename(target)}`)); return true; } catch { return false; }
}

export { endpoint };
export const scope = async () => FUNCTIONS.scope;
export const confirm = async () => FUNCTIONS.confirm;
export const notify = async () => FUNCTIONS.notify;
export const autostart = async () => FUNCTIONS.autostart;
export const awake = async () => FUNCTIONS.awake;
export const permissions = async () => FUNCTIONS.permissions;
export const ask = async () => FUNCTIONS.ask;
export const verifyPackage = async () => FUNCTIONS.verifyPackage;
export const signer = async () => FUNCTIONS.signer;
export const unbacked = async () => FUNCTIONS.unbacked;
export const packaged = () => FUNCTIONS.packaged;
