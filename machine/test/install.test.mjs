// The installer (machine/install.sh) run as it is, with dummies in front for what it asks the system: which system this is, who signed the
// package, the way to the server. Nothing is installed: HOME is a folder of the test, and the program it ends in is a dummy too.
//
// SABOTAGE (each seen red): the call taken out of the last line → "half a script"; root or another system let through → "another system"; the signer
// not compared, not remembered, the checksum or the signature not checked, a translated shell taken at its word, the download left behind (a trap
// does not run at `exec`) → "the installer lays down".
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { loadPty } from "../processes.js";

const INSTALL = fileURLToPath(new URL("../install.sh", import.meta.url));
const APP = "cbase Machine.app";

/** `h.run(answer?)`: in a terminal when there is an answer. → { code, out } */
async function place(run) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-install-")));
  const [bin, home, tmp] = ["bin", "home", "tmp"].map((n) => { fs.mkdirSync(path.join(dir, n)); return path.join(dir, n); });
  const dummy = (name, text) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  const service = path.join(home, "Library/Application Support/cbase Machine");
  const h = {
    dir, home, service, packages: "", dummy,
    signedBy(team) { dummy("codesign", team ? `case "$*" in *-dvv*) echo "Authority=Developer ID Application: Somebody (${team})" >&2; echo "TeamIdentifier=${team}" >&2;; esac` : "exit 1"); },
    system(os_, arch, apple = 0) { dummy("uname", `case "$1" in -s) echo ${os_};; *) echo ${arch};; esac`); dummy("sysctl", `echo ${apple}`); },
    /** A package as the deploy lays it down; the program in it writes down how it was called. */
    offer(version, { target = "darwin-arm64", lies = false, more = null } = {}) {
      const root = fs.mkdtempSync(path.join(dir, "pack-"));
      const macos = path.join(root, APP, "Contents/MacOS");
      fs.mkdirSync(macos, { recursive: true });
      fs.writeFileSync(path.join(macos, "cbase-machine"), `#!/bin/sh\necho "${version} $*" >> "${dir}/called.txt"\n[ "$1" != status ] || [ -f "${dir}/runs" ]\n`, { mode: 0o755 });
      if (more) fs.writeFileSync(path.join(root, more), "");
      const file = path.join(dir, "package.tar.gz");
      execFileSync("tar", ["-czf", file, "-C", root, "."], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
      const bytes = fs.readFileSync(file);
      const sum = crypto.createHash("sha256").update(bytes).digest("hex");
      if (lies) fs.appendFileSync(file, "x");
      h.packages = `linux-x64 ${version} ${"0".repeat(64)} 5\n${target} ${version} ${sum} ${bytes.length}`;
    },
    called: () => { try { return fs.readFileSync(path.join(dir, "called.txt"), "utf8").trim().split("\n"); } catch { return []; } },
    current: () => { try { return fs.readlinkSync(path.join(service, "current")); } catch { return null; } },
    run(answer = null) {
      const script = path.join(dir, "script.sh");
      fs.writeFileSync(script, `CBASE_SERVER='https://cbase.example.com'\nCBASE_PACKAGES='${h.packages}'\n${fs.readFileSync(INSTALL, "utf8").replace(/^#!.*\n/, "")}`);
      const env = { HOME: home, TMPDIR: tmp, PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin` };
      if (answer === null) {
        const c = spawn("/bin/sh", [script], { env, detached: true, stdio: ["ignore", "pipe", "pipe"] }); // a session of its own: no terminal to ask in
        const parts = [];
        c.stdout.on("data", (d) => parts.push(d)); c.stderr.on("data", (d) => parts.push(d));
        return new Promise((r) => { c.once("close", (code) => r({ code, out: Buffer.concat(parts).toString("utf8") })); });
      }
      const t = loadPty().spawn("/bin/sh", [script], { env, cwd: dir, cols: 200, rows: 50 });
      let out = "";
      t.onData((d) => { out += d; if (answer && out.includes("[y/N]")) { t.write(`${answer}\r`); answer = ""; } });
      return new Promise((r) => { t.onExit(({ exitCode }) => r({ code: exitCode, out })); });
    },
  };
  dummy("curl", `while [ $# -gt 0 ]; do case "$1" in --output) cp "${dir}/package.tar.gz" "$2"; shift;; https:*) echo "$1" >> "${dir}/asked.txt";; esac; shift; done`);
  dummy("spctl", "exit 1"); dummy("id", "echo 501");
  h.system("Darwin", "arm64"); h.signedBy("AAAAAAAAAA");
  try { await run(h); assert.deepEqual(fs.readdirSync(tmp), [], "nothing is left lying about"); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const nothing = (h, r, why) => { assert.equal(r.code, 1, r.out); assert.match(r.out, why); assert.match(r.out, /Nothing was changed/); assert.deepEqual([fs.readdirSync(h.home), h.called()], [[], []]); };

test("half a script does nothing, and one that did not come from a server says so", () => place(async (h) => {
  const whole = fs.readFileSync(INSTALL, "utf8");
  assert.match(whole, /\ncbase_machine\n$/);
  for (const part of [0.3, 0.6, 0.95]) {
    const r = await new Promise((done) => { const c = spawn("/bin/sh", ["-s"], { env: { HOME: h.home, PATH: "/usr/bin:/bin" }, stdio: ["pipe", "ignore", "ignore"] }); c.once("close", done); c.stdin.on("error", () => {}); c.stdin.end(whole.slice(0, Math.floor(whole.length * part))); });
    assert.notEqual(r, 0);
    assert.deepEqual(fs.readdirSync(h.home), []);
  }
  h.packages = "";
  nothing(h, await h.run(), /has no package for this system \(darwin-arm64\)/);
}));

test("another system, root: refused before anything is loaded", () => place(async (h) => {
  h.offer("1.0.0");
  h.system("Linux", "x86_64");
  nothing(h, await h.run(), /nobody can check who signed/);
  h.system("FreeBSD", "amd64");
  nothing(h, await h.run(), /freebsd-x64/);
  h.system("Darwin", "arm64"); h.dummy("id", "echo 0");
  nothing(h, await h.run(), /not as root/);
  assert.ok(!fs.existsSync(path.join(h.dir, "asked.txt")));
}));

const MAC = { skip: process.platform !== "darwin" && "macOS only" };
test("the installer lays down what is whole and signed, after a person agreed, and remembers who signed it", MAC, () => place(async (h) => {
  h.offer("1.0.0", { lies: true });
  nothing(h, await h.run("y"), /not what the server announced|could not be loaded/);
  h.offer("1.0.0", { more: "else" });
  nothing(h, await h.run("y"), /something else/);
  h.offer("1.0.0"); h.signedBy(null);
  nothing(h, await h.run("y"), /not signed/);
  h.signedBy("AAAAAAAAAA");
  nothing(h, await h.run(), /needs a person/);
  nothing(h, await h.run("n"), /Not installed/);
  const { code, out } = await h.run("y");
  assert.equal(code, 0, out);
  assert.match(out, /Signed by: +Developer ID Application: Somebody \(AAAAAAAAAA\)[^]*Checked by Apple: no/);
  assert.deepEqual([h.current(), h.called()], ["versions/1.0.0", ["1.0.0 connect https://cbase.example.com", "1.0.0 check --wait"]], "at the end it says what is missing here");
  assert.equal(fs.realpathSync(path.join(h.home, ".local/bin/cbase-machine")), path.join(h.service, "versions/1.0.0", APP, "Contents/MacOS/cbase-machine"));
  assert.equal(fs.statSync(h.service).mode & 0o077, 0);

  h.system("Darwin", "x86_64", 1); // a translated shell on Apple silicon
  h.offer("1.1.0"); h.signedBy("BBBBBBBBBB");
  const other = await h.run("y");
  assert.equal(other.code, 1);
  assert.match(other.out, /came from somebody else \(AAAAAAAAAA\)/);
  assert.equal(h.current(), "versions/1.0.0");
  h.signedBy("AAAAAAAAAA");
  fs.writeFileSync(path.join(h.dir, "runs"), "");
  assert.match((await h.run("y")).out, /runs here already, and updates itself/);
  fs.rmSync(path.join(h.dir, "runs"));
  assert.equal((await h.run("")).code, 0, "the same signer again is not asked about");
  assert.equal(h.current(), "versions/1.1.0");
}));
