// What the service brings itself: Claude Code, Codex, the language servers. The package holds only their lists (`sealed/<what>/`:
// package.json and package-lock.json with a checksum per file, versions as in the image of the server); the programs come unchanged from
// their makers, by `npm ci` of the bundled Node, once a person signs in or sets them up. Never quietly in the background, except for a newer
// list of something that was set up before.
//
//   <service>/programs/<what>-<the list>/    whole or not there: it is made beside its place and renamed
// Cancelled, broken off, a full disk, the end of the service: nothing of it stays. The scripts of the packages run only for the CLIs, which need them to
// lay down their program; a language server needs none.
// npm and everything it starts is ONE FAMILY (platform/index.js) and ends as one, hard, when the set-up ends in whatever way: a script that hangs, detaches
// or writes on holds nobody up and leaves nothing. It carries the mark of the service, so the stop of everything finds it by itself, too.
// Run from the repository there is no `sealed/`: nothing can be set up, and `given` (tests) names the programs.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { OpError } from "./files.js";
import { LIMITS, isRelative } from "./protocol.js";
import { MARK } from "./platform/index.js";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const PACKAGE_OF = { claude: "@anthropic-ai/claude-code", codex: "@openai/codex" };
const WHAT = ["claude", "codex", "lsp"];
/** So often its family is ended, 50 ms apart, before what lives on is left alone (it works as another user); at once when the system says so. */
const GIVE_UP = 40;
const SET_UP_MS = 30 * 60_000;
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const gone = (dir) => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 3 }); // hundreds of megabytes: never while everything else waits
const json = (file) => { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; } };

/** What npm said, as a code a person gets a sentence for. */
function whyNot(what, said) {
  if (/\b(ENOSPC|EDQUOT)\b/.test(said)) return new OpError("DISK_FULL", "too little room on the disk of this machine");
  if (/\b(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|ERR_SOCKET_TIMEOUT)\b/.test(said)) return new OpError("NO_NETWORK", "npm's registry cannot be reached");
  if (/\bEINTEGRITY\b/.test(said)) return new OpError("CHECKSUM", "what was loaded is not what the list names");
  return new OpError("FAILED", said.trim().slice(-800) || `npm ended without a word about ${what}`);
}

export class Programs {
  #running = new Map(); // what → { promise, abort }
  /** `free()`: bytes free on the disk of the service · `given`: name → [program, ...first args]; `npm`: the npm of the package; `env()`: for npm, the person's (a proxy, a registry) ·
   *  `platform`: who sets something up needs it; `mark`: the first half of the mark of the service */
  constructor({ service, given = {}, sealed = path.join(HERE, "sealed"), npm = path.join(HERE, "npm", "bin", "npm-cli.js"), env = () => process.env, platform = null, mark = null, free = () => { const { bavail, bsize } = fs.statfsSync(service); return bavail * bsize; } }) {
    Object.assign(this, { dir: path.join(service, "programs"), given, sealed, npm, env, platform, mark, free });
  }
  #list(what) {
    try { return crypto.createHash("sha256").update(fs.readFileSync(path.join(this.sealed, what, "package-lock.json"))).digest("hex").slice(0, 12); } catch { return null; }
  }
  /** Where it lies: of the list in this package, else the one set up before. */
  #folder(what) {
    const list = this.#list(what);
    const current = list && path.join(this.dir, `${what}-${list}`);
    if (current && fs.existsSync(current)) return current;
    let names = [];
    try { names = fs.readdirSync(this.dir).filter((n) => n.startsWith(`${what}-`) && !n.endsWith(".part")); } catch { /* nothing set up */ }
    return names.length ? path.join(this.dir, names[0]) : null;
  }
  #packageOf(what) { const dir = this.#folder(what); return dir && PACKAGE_OF[what] ? path.join(dir, "node_modules", ...PACKAGE_OF[what].split("/")) : dir; }

  /** [program, ...first args] with `args` behind them, or null: not set up. */
  call(what, args = []) {
    if (Object.hasOwn(this.given, what)) return [...this.given[what], ...args];
    if (what === "lsp") { // the server names package and script, the folder is known here alone
      const dir = this.#folder(what);
      if (!dir) return null;
      if (!isRelative(args[0])) throw new OpError("START_BAD", "a language server is named by its package and script");
      return [process.execPath, path.join(dir, "node_modules", ...args[0].split("/")), ...args.slice(1)];
    }
    const dir = this.#packageOf(what);
    const bin = dir && json(path.join(dir, "package.json"))?.bin;
    const file = typeof bin === "string" ? bin : bin?.[what];
    if (!file) return null;
    const full = path.join(dir, ...file.split("/"));
    return /\.[cm]?js$/.test(file) ? [process.execPath, full, ...args] : [full, ...args];
  }
  /** For `checks`: { version, offered, bytes, download }; version null: not set up; offered null: this service brings no list. `bytes`: what it takes on
   *  the disk, `download`: what is loaded for it. */
  about(what) {
    const dir = this.#packageOf(what);
    const offer = json(path.join(this.sealed, "sizes.json"))?.[what] ?? null;
    return { version: (what === "lsp" && this.given.lsp ? "given" : null) || (dir && (PACKAGE_OF[what] ? json(path.join(dir, "package.json"))?.version : path.basename(dir).slice(what.length + 1))) || null, offered: offer?.version ?? null, bytes: offer?.bytes ?? null, download: offer?.download ?? null };
  }

  /** Sets `what` up from the list in the package. Asked twice, it runs once. → what is there now */
  setup(what) {
    if (!this.#running.has(what)) {
      const abort = new AbortController();
      this.#running.set(what, { abort, promise: this.#install(what, abort.signal).finally(() => this.#running.delete(what)) });
    }
    return this.#running.get(what).promise;
  }
  // Beside those of the runs, which begin with no 0 (processes.js); fixed, so the next service finds what this one left.
  #markOf(what) { return this.mark && `${this.mark}.0${WHAT.indexOf(what)}`; }
  /** npm in the folder `cwd`, until nothing of its family runs → { code, said }; code null: ended by `signal` or over the time. */
  async #npm(what, { cwd, env, signal, args }) {
    const mark = this.#markOf(what);
    const child = spawn(process.execPath, [this.npm, ...args], { cwd, env: { ...env, ...(mark ? { [MARK]: mark } : {}) }, detached: true, stdio: ["ignore", "ignore", "pipe"], windowsHide: true });
    let said = "";
    child.stderr.setEncoding("utf8").on("data", (d) => { said = (said + d).slice(-16_384); });
    const left = new Promise((resolve) => { child.once("exit", resolve); child.once("error", (e) => { said ||= e.message; resolve(null); }); });
    const closed = new Promise((resolve) => { child.stderr.once("close", resolve); });
    const family = { pid: child.pid ?? null, startedAt: null, own: true, known: [], mark };
    const seen = child.pid ? this.platform.family(family).then((list) => { family.startedAt = list.find((x) => x.pid === child.pid)?.startedAt ?? null; family.known = list; }).catch(() => {}) : null;
    let ending = null, broken = false;
    const end = () => (ending ??= (async () => {
      await seen;
      if (!family.startedAt) family.pid = null; // it was over before anybody looked: its number may be somebody else's
      for (let round = 0, list = [{}]; list.length && round < GIVE_UP && !list.every((x) => x.denied); round++) {
        if (round) await pause(50);
        list = await this.platform.stop(family, "hard").catch(() => list);
        family.known = [...family.known, ...list.filter((x) => x.pid)];
      }
    })());
    let giveUp;
    const givenUp = new Promise((resolve) => { giveUp = resolve; });
    const breakOff = () => { broken = true; end().then(() => pause(1_000)).then(() => giveUp(null)); }; // nobody waits for what nobody here can end
    const late = setTimeout(breakOff, SET_UP_MS);
    signal.addEventListener("abort", breakOff, { once: true });
    if (signal.aborted) breakOff();
    const code = await Promise.race([left, givenUp]);
    clearTimeout(late);
    await end();
    await Promise.race([closed, pause(200)]); // its last words; who cannot be ended may hold the stream for ever
    child.stderr.destroy();
    return { code: broken ? null : code, said };
  }
  /** Before anything is set up here: what a crash of the last service left running of its npm ends. */
  async clearLeftovers() {
    if (!this.mark) return;
    const families = WHAT.map((what) => ({ known: [], mark: this.#markOf(what) }));
    for (let round = 0; round < GIVE_UP; round++) {
      const lists = await this.platform.families(families).catch(() => []); // no process list right now: it writes into its own folder, which nobody uses
      if (!lists.some((l) => l.length)) return;
      for (const family of families) await this.platform.stop(family, "hard").catch(() => {});
      await pause(50);
    }
  }
  /** Ends a set-up; resolves when nothing of it is there any more. Whoever waits for it gets CANCELLED. */
  async cancel(what) {
    const running = this.#running.get(what);
    running?.abort.abort();
    await running?.promise.catch(() => {});
  }
  /** The service ends, or everything is stopped here. */
  async stop() { await Promise.all([...this.#running.keys()].map((what) => this.cancel(what))); }
  async #install(what, signal) {
    const list = this.#list(what);
    if (!list) throw new OpError("PROGRAM_MISSING", `this service brings no list for ${what}: it runs from the repository, not from its package`);
    const target = path.join(this.dir, `${what}-${list}`);
    if (!fs.existsSync(target)) {
      const own = crypto.randomBytes(4).toString("hex"); // an npm that outlived a crash of the service still writes into its own
      const part = `${target}.${own}.part`;
      // The packed files, the unpacked ones and what has to stay free: said before anything is loaded.
      const { bytes, download } = this.about(what);
      if (this.free() < (bytes || 0) + (download || 0) + LIMITS.freeDisk) throw new OpError("DISK_FULL", "too little room on the disk of this machine");
      fs.mkdirSync(part, { recursive: true, mode: 0o700 });
      for (const n of ["package.json", "package-lock.json"]) fs.copyFileSync(path.join(this.sealed, what, n), path.join(part, n));
      const cache = path.join(this.dir, `.cache-${own}`);
      const { code, said } = await this.#npm(what, {
        cwd: part, signal, args: ["ci", "--omit=dev", "--no-audit", "--no-fund", `--ignore-scripts=${what === "lsp"}`, "--loglevel=error"],
        env: { ...this.env(), PATH: `${path.dirname(process.execPath)}${path.delimiter}${this.env().PATH || ""}`, npm_config_cache: cache },
      });
      await gone(cache).catch(() => {}); // what stays is cleared at the next start
      if (code !== 0 || signal.aborted) {
        await gone(part).catch(() => {});
        throw signal.aborted ? new OpError("CANCELLED", "the set-up was cancelled") : whyNot(what, said);
      }
      fs.renameSync(part, target);
    }
    return this.about(what);
  }
  /** At the start: what an older package set up is set up anew from the list of this one. The old one goes at the start after that, when
   *  nothing can be running from it any more. */
  async renew() {
    let names = [];
    try { names = fs.readdirSync(this.dir); } catch { return; }
    for (const n of names.filter((x) => x.endsWith(".part") || x.startsWith(".cache"))) await gone(path.join(this.dir, n)).catch(() => {});
    for (const what of WHAT) {
      const list = this.#list(what);
      const old = names.filter((n) => n.startsWith(`${what}-`) && n !== `${what}-${list}` && !n.endsWith(".part"));
      if (!list || !old.length) continue;
      if (names.includes(`${what}-${list}`)) for (const n of old) await gone(path.join(this.dir, n)).catch(() => {});
      else await this.setup(what).catch(() => {}); // no network: the old one goes on, and this is tried at the next start
    }
  }
}
