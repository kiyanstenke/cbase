// A new version of the service (machine/update.js): signed by the same people, really newer, whole — and only while no agent works.
//
// SABOTAGE (each seen red): versions compared as texts → "versions are numbers"; the signature, the version inside, `bad`, a second thing in the
// package or the checksum not checked → "refused"; it does not wait for agents, `previous` not kept → "taken"; `possible` not asked → "from the
// repository"; the end of a process does not lead to the change → "the service itself" (hangs); the name of the folder or the program in it not
// asked → "under another name"; the bytes not counted, or the sizes afterwards not → "a small file"; no question for room, no pause → "no room"; turns not
// asked for → "a turn that lives on the server".
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import { FakeGateway, IN, allowed, withMachine } from "./bench.mjs";
import { Gateway } from "../gateway.js";
import { Updater, badVersions, lay, newer, switchTo } from "../update.js";
import { PACKAGE } from "../service.js";

const TOKEN = "token-placeholder";
const PACKAGED = { folder: "cbase Machine.app", program: path.join("Contents", "MacOS", "cbase-machine") };
/** A package as tools/deploy builds one: one folder, the service somewhere in it; `signed`: what the test's `verify` looks for. */
function packed(dir, version, { signed = true, folder = PACKAGED.folder, program = true, more = [], zeros = 0, holes = false } = {}) {
  const root = fs.mkdtempSync(path.join(dir, "pack-"));
  const service = path.join(root, folder, "Contents", "Resources", "service");
  fs.mkdirSync(service, { recursive: true });
  fs.writeFileSync(path.join(service, "package.json"), JSON.stringify({ version }));
  if (program) { fs.mkdirSync(path.join(root, folder, "Contents", "MacOS")); fs.writeFileSync(path.join(root, folder, PACKAGED.program), "", { mode: 0o755 }); }
  if (signed) fs.writeFileSync(path.join(root, folder, "signed"), "");
  if (zeros) fs.writeFileSync(path.join(root, folder, "zeros"), Buffer.alloc(zeros));
  if (holes) return withHoles(root, version);
  for (const n of more) fs.writeFileSync(path.join(root, n), "");
  const bytes = execFileSync("tar", ["-czf", "-", "-C", root, "."], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
  return { bytes, offer: { version, sha256: crypto.createHash("sha256").update(bytes).digest("hex") } };
}
/** The archive again with one more entry that says it is 60 MB large and carries nothing: the old form of GNU tar for a file with holes. */
function withHoles(root, version) {
  const tar = execFileSync("tar", ["-cf", "-", "-C", root, "."], { env: { ...process.env, COPYFILE_DISABLE: "1" }, maxBuffer: 1e9 });
  let end = tar.length;
  while (end >= 512 && tar.subarray(end - 512, end).every((b) => b === 0)) end -= 512;
  const head = Buffer.alloc(512);
  const octal = (n, width) => `${n.toString(8).padStart(width - 1, "0")}\0`;
  head.write("./holes", 0); head.write(octal(0o644, 8), 100); head.write(octal(0, 8), 108); head.write(octal(0, 8), 116); head.write(octal(0, 12), 124); head.write(octal(0, 12), 136);
  head.write("S", 156); head.write("ustar  \0", 257); head.write(octal(60_000_000, 12), 386); head.write(octal(0, 12), 398); head.write(octal(60_000_000, 12), 483);
  head.fill(" ", 148, 156);
  head.write(`${head.reduce((n, b) => n + b, 0).toString(8).padStart(6, "0")}\0 `, 148);
  const bytes = zlib.gzipSync(Buffer.concat([tar.subarray(0, end), head, Buffer.alloc(1024)]));
  return { bytes, offer: { version, sha256: crypto.createHash("sha256").update(bytes).digest("hex") } };
}
async function place(run) {
  const service = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-"));
  const server = await new FakeGateway().open();
  const notes = [];
  const h = { service, server, notes, now: (n) => { try { return fs.readlinkSync(path.join(service, n)); } catch { return null; } } };
  h.lay = (v) => fs.mkdirSync(path.join(service, "versions", v), { recursive: true });
  h.updater = (version, more = {}) => new Updater({ packaged: PACKAGED, service, version, gateway: new Gateway({ server: server.url, key: null }), verify: async (f) => fs.existsSync(path.join(f, "signed")), note: (e) => notes.push(e), ready() {}, ...more });
  h.offer = (...a) => { const p = packed(service, ...a); server.packages.set(p.offer.sha256, p.bytes); return p.offer; };
  h.lay("1.0.0"); switchTo(service, "1.0.0");
  try { await run(h); } finally { await server.close(); fs.rmSync(service, { recursive: true, force: true }); }
}

test("versions are numbers, not texts", () => {
  for (const [a, b] of [["0.10.0", "0.9.9"], ["1.0.0", "0.99.99"], ["1.2.4", "1.2.3"]]) { assert.equal(newer(a, b), true); assert.equal(newer(b, a), false); }
  for (const bad of ["1.0.0", "1.0", "", null, undefined, "2.0.0-x", "2.0.0 ", "../2.0.0"]) assert.equal(newer(bad, "1.0.0"), false, String(bad));
});

test("taken: newer, signed, whole; it waits for the agents, and the one before is kept", () => place(async (h) => {
  const u = h.updater("1.0.0");
  await u.take(h.offer("1.10.0"), TOKEN);
  assert.equal(u.waiting, "1.10.0");
  for (const p of ["run", "agent", "tool", "mcp", "git"]) assert.equal(u.mayChange(["service", p]), false, p);
  assert.equal(u.mayChange(["service", "terminal", "lsp"]), true);
  assert.equal(h.now("current"), path.join("versions", "1.0.0"));
  h.lay("0.9.0");
  u.change();
  assert.deepEqual([h.now("current"), h.now("previous")], [path.join("versions", "1.10.0"), path.join("versions", "1.0.0")]);
  assert.deepEqual(fs.readdirSync(path.join(h.service, "versions")).sort(), ["1.0.0", "1.10.0"]);
  assert.ok(fs.existsSync(path.join(h.service, "current", "cbase Machine.app", "signed")));
}));

test("refused: not signed, older inside than it says, changed on the way, two things in one, unknown to the server", () => place(async (h) => {
  const lies = h.offer("0.9.0");
  const swapped = h.offer("1.3.0");
  h.server.packages.set(swapped.sha256, Buffer.from("something else"));
  const cases = { signed: [h.offer("1.1.0", { signed: false }), /not signed/], older: [{ ...lies, version: "1.2.0" }, /says 1\.2\.0 and is 0\.9\.0/], changed: [swapped, /not the announced/], two: [h.offer("1.4.0", { more: ["x"] }), /something else than cbase Machine\.app/], none: [{ version: "1.5.0", sha256: "0".repeat(64) }, /no package/] };
  for (const [name, [offer, why]] of Object.entries(cases)) {
    const u = h.updater("1.0.0");
    await u.take(offer, TOKEN);
    assert.equal(u.waiting, null, name);
    assert.match(h.notes.at(-1).reason, why);
    assert.deepEqual(fs.readdirSync(path.join(h.service, "versions")), ["1.0.0"], `${name}: nothing is left lying about`);
  }
  const u = h.updater("1.0.0");
  const before = h.notes.length;
  for (const offer of [null, { version: "1.0.0", sha256: lies.sha256 }, lies, { version: "9.0.0", sha256: "../x" }]) await u.take(offer, TOKEN);
  fs.writeFileSync(path.join(h.service, "bad"), "1.6.0\n");
  assert.deepEqual(badVersions(h.service), ["1.6.0"]);
  await u.take(h.offer("1.6.0"), TOKEN); // the starter went back from it
  assert.deepEqual([u.waiting, h.notes.length], [null, before], "not even asked for");
}));

test("signed, but under another name or without the program the autostart starts: refused, and what runs now stays", () => place(async (h) => {
  for (const [version, more, why] of [["1.1.0", { folder: "Renamed.app" }, /something else than cbase Machine\.app/], ["1.2.0", { program: false }, /the program .* is not in it/]]) {
    const u = h.updater("1.0.0");
    await u.take(h.offer(version, more), TOKEN);
    assert.equal(u.waiting, null);
    assert.match(h.notes.at(-1).reason, why);
  }
  const u = h.updater("1.0.0");
  await u.take(h.offer("1.3.0"), TOKEN);
  fs.rmSync(path.join(h.service, "versions", "1.3.0", PACKAGED.folder), { recursive: true });
  assert.throws(() => u.change(), /is gone/);
  assert.equal(h.now("current"), path.join("versions", "1.0.0"));
}));

test("a small file that becomes a large one is stopped before anybody trusts it, and leaves nothing", () => place(async (h) => {
  const asked = [];
  const limits = { unpacked: 5_000_000, verify: async (f) => { asked.push(f); return true; } };
  const { bytes, offer } = packed(h.service, "1.1.0", { zeros: 60_000_000 });
  h.server.packages.set(offer.sha256, bytes);
  assert.ok(bytes.length < 1_000_000);
  // The same with a file that has holes: it takes no room, and whoever reads it to its end reads all of it.
  for (const [o, why] of [[offer, /too large, stopped on the way$/], [h.offer("1.2.0", { holes: true }), /too large$/]]) {
    const u = h.updater("1.0.0", limits);
    await u.take(o, TOKEN);
    assert.equal(u.waiting, null);
    assert.match(h.notes.at(-1).reason, why);
    assert.deepEqual(fs.readdirSync(path.join(h.service, "versions")), ["1.0.0"]);
  }
  assert.deepEqual(asked, []);
}));

test("tar that has seen the end of the archive may leave before the last bytes: the package is whole", () => place(async (h) => {
  const { bytes, offer } = packed(h.service, "1.1.0");
  const [part, number, bin] = ["part.gz", "number", "bin"].map((n) => path.join(h.service, n));
  // The archive without the end of its gzip stream, through a pipe that ends only when tar is gone: then nothing is on its way to it.
  fs.writeFileSync(part, zlib.gzipSync(zlib.gunzipSync(bytes), { finishFlush: zlib.constants.Z_SYNC_FLUSH }));
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, "tar"), `#!/bin/sh\necho $$ > "${number}"\nPATH="${process.env.PATH}" exec tar "$@"\n`, { mode: 0o755 });
  const { PATH } = process.env;
  let writer;
  const runs = () => { try { process.kill(Number(fs.readFileSync(number, "utf8")), 0); return true; } catch (e) { return e.code !== "ESRCH"; } };
  const download = async (file) => {
    execFileSync("mkfifo", [file]);
    writer = spawn("sh", ["-c", 'exec 3>"$1"; cat "$2" >&3; read _', "sh", file, part], { stdio: ["pipe", "ignore", "inherit"] });
    process.env.PATH = `${bin}:${PATH}`;
    (async () => { while (runs()) await new Promise((r) => { setTimeout(r, 5); }); writer.stdin.end(); })();
  };
  try {
    assert.equal(await lay({ service: h.service, offer, packaged: PACKAGED, download, verify: async () => true }), "1.1.0");
  } finally { process.env.PATH = PATH; }
}));

test("no room for it, or one refused a moment ago: not even loaded", () => place(async (h) => {
  let now = 5_000_000;
  const loads = [];
  const gateway = { download: async (o) => { loads.push(o.sha256); throw new Error("the network is gone"); } };
  const full = h.updater("1.0.0", { freeDisk: Number.MAX_SAFE_INTEGER });
  full.gateway = gateway;
  await full.take(h.offer("1.1.0"), TOKEN);
  assert.match(h.notes.at(-1).reason, /too little room/);
  assert.deepEqual(loads, []);
  const u = h.updater("1.0.0", { now: () => now });
  u.gateway = gateway;
  const offers = ["1.1.0", "1.2.0", "1.3.0"].map((v) => h.offer(v));
  for (const o of offers) await u.take(o, TOKEN);
  assert.equal(loads.length, 1);
  now += 60 * 60_000;
  await u.take(offers[1], TOKEN);
  assert.equal(loads.length, 2);
}));

test("from the repository there is nothing to exchange", () => place(async (h) => {
  fs.rmSync(path.join(h.service, "current"));
  const u = h.updater("1.0.0");
  await u.take(h.offer("2.0.0"), TOKEN);
  assert.deepEqual([u.possible, u.waiting, h.notes], [false, null, []]);
}));

test("the service itself: it says that it waits, changes when the agent is done, and ends with 0 to be started again", () => withMachine(async (m) => {
  const grant = m.grant();
  const next = PACKAGE.version.replace(/^\d+/, (x) => Number(x) + 1);
  fs.mkdirSync(path.join(m.paths.service, "versions", PACKAGE.version), { recursive: true });
  switchTo(m.paths.service, PACKAGE.version);
  await m.gateway.link();
  assert.equal(JSON.parse((await m.command(["status", "--json"])).out).update, null);
  m.gateway.change({ grants: [grant] });
  await m.gateway.link();
  await m.ask({ do: "allow", grants: [grant.grant] });
  const l = await m.gateway.link();
  l.node(1, m.watch.here("run"), IN);
  l.node(2, m.watch.here("service"), { ...IN, purpose: "service" });
  await m.watch.came("run"); await m.watch.came("service");
  const { bytes, offer } = packed(m.home, next);
  m.gateway.packages.set(offer.sha256, bytes);
  m.gateway.change({ package: offer });
  if (process.platform !== "darwin") { // no dummy vouches for the package there: it is refused, and everything goes on
    await m.gateway.link({ resume: [{ ch: 1, out: "0", err: "0" }] });
    while (!m.log().some((e) => e.what === "update" && /no package for this system/.test(e.reason))) await new Promise((r) => { setImmediate(r); });
    assert.ok(m.watch.alive.has("run"));
    return;
  }
  const l2 = await m.gateway.link({ resume: [{ ch: 1, out: "0", err: "0" }] });
  if (!l2.hello.machine.update) await l2.until(() => l2.reports.some((f) => f.machine.update === next));
  assert.ok(m.watch.alive.has("run") && m.watch.alive.has("service"));
  l2.send({ t: "stop", ch: 1, how: "soft" });
  assert.equal(await m.over, 0);
  await m.watch.gone("service");
  assert.equal(fs.readlinkSync(path.join(m.paths.service, "current")), path.join("versions", next));
}));

test("a turn that lives on the server and has no process here between two commands holds the change back", { skip: process.platform !== "darwin" && "no package for this system" }, () => withMachine(async (m) => {
  const next = PACKAGE.version.replace(/^\d+/, (x) => Number(x) + 1);
  fs.mkdirSync(path.join(m.paths.service, "versions", PACKAGE.version), { recursive: true });
  switchTo(m.paths.service, PACKAGE.version);
  const l = await allowed(m);
  l.send({ t: "turn", id: "turn-1", on: true });
  l.node(1, m.watch.here("server"), { ...IN, purpose: "service" });
  await m.watch.came("server");
  const { bytes, offer } = packed(m.home, next);
  m.gateway.packages.set(offer.sha256, bytes);
  m.gateway.change({ package: offer });
  const l2 = await m.gateway.link({ resume: [{ ch: 1, out: "0", err: "0" }], turns: ["turn-1", "turn-2"] });
  if (!l2.hello.machine.update) await l2.until(() => l2.reports.some((f) => f.machine.update === next));
  l2.node(2, "", { ...IN, purpose: "tool" });
  await l2.of("exit", 2);
  l2.send({ t: "turn", id: "turn-1", on: false });
  assert.deepEqual((await l2.op("a", "place", { folder: m.home })).body.root, m.home, "a command has ended, and the model is thinking");
  assert.ok(m.watch.alive.has("server"));
  l2.ws.close();
  await m.gateway.link({ resume: [{ ch: 1, out: "0", err: "0" }] }); // the server knows of no turn any more
  assert.equal(await m.over, 0);
}));
