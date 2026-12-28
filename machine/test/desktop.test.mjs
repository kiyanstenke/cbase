// What the desktop app (client/machine/) relies on when it starts this program with `--json`: where this machine stands is always an answer, a refusal has a
// code, connecting asks at the machine and leaves nothing when it does not come to its end, and a question nobody waits for any more is no yes.
//
// SABOTAGE (each seen red): the question left out of `pair`, or asked after the key → "connecting by click"; `expected` not compared → "somebody else";
// the key kept after a refusal of the server → "leaves nothing"; `begun` never set, or `settle` without looking at it → "half a connection"; the autostart
// left where nobody is connected → "removed from cbase"; `gone` out of `agreed` or out of `phone` → "nobody waits"; the code of a refusal
// left out → "a refusal"; the stop noted without a connection → "a stop while"; the grant as a word of its own → "begins with a dash"; `done.user` not compared, `Taken` not understood by `settle` →
// "answers for somebody else at the end"; the team not compared, `like` not asked for, the rule without the name of the app or without `notarized` → "a package before the first starter"; the hostname as it is, or before the name of the computer, or `--name` behind it →
// "what it is called".
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { approverMac } from "../approval.js";
import { lockFolder } from "../lock.js";
import { platformFor } from "../platform/index.js";
import { signedLike, teamOf } from "../platform/darwin/signature.js";
import { came, withMachine } from "./bench.mjs";

const json = (r) => JSON.parse(r.out.trim().split("\n").at(-1));
const ASKS = process.platform === "darwin"; // the dummy of the starter is only asked by the platform that has one
const onlyMac = { skip: !ASKS && "only macOS has a starter that asks" };
const verbs = (m) => m.starter().map((c) => c.verb);
const status = async (m) => json(await m.command(["status", "--json"]));

test("where this machine stands is an answer, whether or not a service runs, and whether or not it is connected", () => withMachine(async (m) => {
  const before = await status(m);
  assert.deepEqual([before.id, before.service, before.connected, before.grants], [null, false, false, []]);
  assert.ok(!fs.existsSync(path.join(m.paths.service, "state.json")), "asking writes nothing");
  assert.equal((await m.connect()).code, 0);
  const paired = await status(m);
  assert.deepEqual([paired.id, paired.server, paired.user, paired.service], ["machine1", m.gateway.url, "Person", false]);
  m.run();
  await m.gateway.link();
  const now = await status(m);
  assert.deepEqual([now.id, now.service, now.connected, now.version], ["machine1", true, true, before.version]);
}, { paired: false }));

test("a refusal has a code the app can say in its own words, and the text for everything else", () => withMachine(async (m) => {
  const code = async (args, input = null) => { const r = await m.command([...args, "--json"], input); assert.equal(r.code, 1); return [json(r).code, typeof json(r).error]; };
  assert.deepEqual(await code(["allow", "x"]), ["NOT_CONNECTED", "string"]);
  assert.deepEqual(await code(["connect", m.gateway.url, "--pairing", "pairing-1"], "wrong"), ["SERVER", "string"]);
  assert.equal((await m.connect()).code, 0);
  assert.deepEqual(await code(["allow", "x"]), ["NOT_RUNNING", "string"]);
  assert.deepEqual(await code(["connect", m.gateway.url, "--pairing", "pairing-1"], m.gateway.secret), ["CONNECTED_ALREADY", "string"]);
}, { paired: false }));

test("connecting by click asks at this machine, names whose it becomes, and a no leaves nothing", onlyMac, () => withMachine(async (m) => {
  fs.writeFileSync(path.join(m.home, "confirm.txt"), "no");
  const no = await m.connect();
  assert.deepEqual([no.code, json(no).code], [1, "NOT_CONFIRMED"]);
  assert.deepEqual(m.starter().map((c) => [c.verb, c.input]), [["confirm", `connect this machine to Person on ${m.gateway.url}`]], "no key was made and nothing was registered");
  assert.deepEqual([m.gateway.publicKey, m.state().id], [null, null]);
  fs.rmSync(path.join(m.home, "confirm.txt"));
  assert.equal((await m.connect()).code, 0);
  assert.deepEqual(verbs(m).slice(1), ["confirm", "key-create", "autostart"]);
}, { paired: false }));

// A router may name machines in its network: that is the hostname then, with the network behind it.
test("what it is called: as was said, else as the computer is named, and only then as the network calls it, without the network", async () => {
  const HOST = `data:text/javascript,${encodeURIComponent('import os from "node:os"; const { HOST } = process.env; os.hostname = () => HOST;')}`;
  const long = "x".repeat(39);
  const cases = [
    ["66163c0c-44a6-4d04-89fc-22d20cfa768f.example", null, [], "66163c0c-44a6-4d04-89fc-22d20cfa768f"], ["box.local", null, [], "box"], ["192.0.2.17", null, [], "192.0.2.17"], [".", null, [], "Machine"],
    ...(ASKS ? [["66163c0c.example", "MacBook Pro", [], "MacBook Pro"], ["box", `${long}💻 and more`, [], `${long}💻`], ["box", "MacBook Pro", ["--name", " "], "MacBook Pro"]] : []),
    ["box", "MacBook Pro", ["--name", "Desk"], "Desk"],
  ];
  // Where somebody has named the computer this runs on and no stand-in can say otherwise, that name counts.
  const here = ASKS ? null : await (await platformFor()).name();
  for (const [host, named, said, expected] of cases) {
    await withMachine(async (m) => {
      Object.assign(m.env, { HOST: host, PATH: `${m.home}/bin:${process.env.PATH}` });
      const r = await m.command(["connect", m.gateway.url, ...said, "--pairing", "pairing-1", "--json"], m.gateway.secret);
      assert.deepEqual([r.code, m.gateway.called], [0, said[1]?.trim() || here || expected], `${host} ${named}`);
    }, { paired: false, imports: [HOST], bin: { scutil: named === null ? "exit 1" : `echo '${named}'` } });
  }
});

test("connecting for somebody else than the app has shown is refused before anybody is asked", () => withMachine(async (m) => {
  const r = await m.command(["connect", m.gateway.url, "--pairing", "pairing-1", "--user", "Somebody", "--json"], m.gateway.secret);
  assert.deepEqual([r.code, json(r).code, m.starter(), m.gateway.publicKey], [1, "OTHER_USER", [], null]);
  assert.equal((await m.command(["connect", m.gateway.url, "--pairing", "pairing-1", "--user", "Person", "--json"], m.gateway.secret)).code, 0);
}, { paired: false }));

test("a server that breaks off after the yes leaves nothing: no key, no connection", () => withMachine(async (m) => {
  m.gateway.id = "not an id";
  assert.equal((await m.connect()).code, 1);
  assert.equal(m.state().id, null);
  assert.deepEqual(fs.readdirSync(m.paths.service).filter((n) => n.startsWith("key")), []);
}, { paired: false }));

test("half a connection is finished: the program died between the server's yes and the autostart; one that somebody ended stays ended", () => withMachine(async (m) => {
  assert.equal((await m.connect()).code, 0);
  const autostarts = () => m.starter().filter((c) => c.verb === "autostart").map((c) => c.args[0]);
  const settle = async (...more) => json(await m.command(["settle", ...more, "--json"])).done;
  const [started, on] = ASKS ? ["started", ["on"]] : ["failed", []];
  assert.equal(await settle(), started);
  assert.deepEqual(autostarts(), [...on, ...on]);
  m.run();
  await m.gateway.link();
  assert.equal(await settle(), "runs");
  await m.end();
  assert.equal(await settle(), "silent", "it ran for this connection once");
  assert.equal(await settle("--again"), started);
  assert.deepEqual(autostarts(), [...on, ...on, ...on]);
}, { paired: false }));

test("removed from cbase: the autostart goes too, and a later connection begins anew", () => withMachine(async (m) => {
  await m.gateway.link();
  m.gateway.change({ state: "removed" });
  assert.equal(await m.over, 4);
  assert.equal(m.state().begun, false);
  assert.equal(json(await m.command(["settle", "--json"])).done, "cleared");
  if (ASKS) assert.deepEqual(m.starter().filter((c) => c.verb === "autostart").map((c) => c.args[0]), ["on", "off"]);
  assert.ok(!fs.existsSync(path.join(m.home, "Library", "LaunchAgents", "dev.cbase.machine.plist")));
}));

test("a stop while this machine is connected to nobody ends what is left, and does not lie in wait for the next connection", () => withMachine(async (m) => {
  assert.equal(json(await m.command(["stop", "--json"])).code, "NOT_CONNECTED");
  assert.equal((await m.connect()).code, 0);
  assert.equal((await m.command(["disconnect", "--json"])).code, 0);
  assert.equal((await m.command(["stop", "--json"])).code, 0);
  assert.equal(m.state().stopId, null);
}, { paired: false }));

/** Asks the service like local.js does, but can leave. */
function asker(m, r) {
  const socket = net.connect(m.endpoint);
  const heard = new Promise((resolve) => { socket.setEncoding("utf8").on("data", (d) => { for (const l of d.split("\n").filter(Boolean)) if (!JSON.parse(l).alive) resolve(JSON.parse(l)); }); });
  socket.on("error", () => {});
  socket.write(`${JSON.stringify(r)}\n`);
  return { heard, leave: () => new Promise((resolve) => { socket.once("close", resolve); socket.destroy(); }) };
}

test("a code nobody shows any more is worth nothing: the window was closed", () => withMachine(async (m) => {
  await m.gateway.link();
  const a = asker(m, { do: "phone", typed: true });
  const code = await a.heard;
  await a.leave();
  await m.gateway.link(); // the code was asked for: the channel begins anew
  await m.ask({ do: "status" });
  const secret = Buffer.from(code.text.split(":").at(-1), "base64url");
  const phone = { publicKey: crypto.randomBytes(65).toString("base64"), name: "Phone" };
  m.gateway.change({ approvers: [{ id: "a1", ...phone, mac: approverMac(secret, { machine: "machine1", ...phone }) }] });
  await m.gateway.link();
  assert.deepEqual((await m.ask({ do: "status" })).phones, []);
}));

test("a yes to a question nobody waits for any more changes nothing", onlyMac, () => withMachine(async (m) => {
  await m.gateway.link();
  const grant = m.grant();
  m.gateway.change({ grants: [grant] });
  await m.gateway.link();
  const waits = path.join(m.home, "confirm-waits");
  fs.writeFileSync(waits, "");
  const a = asker(m, { do: "allow", grants: [grant.grant] });
  await came(() => fs.existsSync(path.join(m.home, "confirm-asked")));
  await a.leave();
  await m.ask({ do: "status" }); // the service has seen it go
  fs.rmSync(waits);
  await came(() => verbs(m).includes("confirm"));
  assert.deepEqual((await m.ask({ do: "status" })).grants, []);
  assert.deepEqual(await m.ask({ do: "allow", grants: [grant.grant] }), { noted: 1, end: true });
  await m.ask({ do: "stop" });
  for (const [what, still] of [["start", (at) => at.stopId], ["disconnect", (at) => at.id]]) {
    fs.writeFileSync(waits, "");
    fs.rmSync(path.join(m.home, "confirm-asked"));
    const before = verbs(m).filter((v) => v === "confirm").length;
    const b = asker(m, { do: what });
    await came(() => fs.existsSync(path.join(m.home, "confirm-asked")));
    await b.leave();
    await m.ask({ do: "status" });
    fs.rmSync(waits);
    await came(() => verbs(m).filter((v) => v === "confirm").length > before);
    // The next question of the same kind is through later than that one, and still finds something to ask about.
    fs.writeFileSync(path.join(m.home, "confirm.txt"), "no");
    assert.deepEqual(await m.ask({ do: what }), { refused: "not confirmed", end: true }, what);
    fs.rmSync(path.join(m.home, "confirm.txt"));
    assert.ok(still(await m.ask({ do: "status" })), what);
  }
  // The one disconnect that was meant finds the service there and is the only one: another begun before would have ended it, or stand in the log beside it.
  assert.equal((await m.ask({ do: "disconnect" })).told, true);
  await m.over;
  assert.equal(m.log().filter((e) => e.event === "removed").length, 1);
}));

test("a permission whose number begins with a dash is one like any other", onlyMac, () => withMachine(async (m) => {
  await m.gateway.link();
  const grant = m.grant({ grant: "-hfJDkGgM6VCrdRxyt3eMw" });
  m.gateway.change({ grants: [grant] });
  await m.gateway.link();
  assert.deepEqual(json(await m.command(["allow", `--grant=${grant.grant}`, "--json"])), { noted: 1 });
  assert.equal(json(await m.command(["allow", `--take-back=${grant.grant}`, "--json"])).done, true);
}));

test("the server answers for somebody else at the end: nothing is connected, and it hears so; and what else is being done here is left alone", () => withMachine(async (m) => {
  m.gateway.beforeYes = async () => { m.gateway.user = "Somebody"; };
  assert.equal(json(await m.connect()).code, "OTHER_USER");
  assert.deepEqual([m.state().id, m.gateway.left], [null, true]);
  const unlock = lockFolder(m.paths.service);
  try { assert.equal(json(await m.command(["settle", "--json"])).done, "busy"); } finally { unlock(); }
  assert.ok(!verbs(m).includes("autostart"));
}, { paired: false }));

test("a package before the first starter lies here: whole, of this name, and of the team that signed the app", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-signature-"));
  try {
    const dummy = path.join(dir, "codesign");
    const says = (text) => fs.writeFileSync(dummy, `#!/bin/sh\necho "$@" >> "${dir}/asked"\n${text}\n`, { mode: 0o755 });
    const asked = () => fs.readFileSync(path.join(dir, "asked"), "utf8").trim().split("\n");
    says('case "$1" in -dvv) echo "TeamIdentifier=ABCDE12345" >&2;; esac');
    assert.equal(await signedLike("/x/new.app", "/x/own.app", dummy), true);
    assert.deepEqual(asked(), ["-dvv /x/own.app", '--verify --deep --strict=all --all-architectures -R =identifier "dev.cbase.machine" and anchor apple generic and certificate leaf[subject.OU] = "ABCDE12345" and notarized /x/new.app']);
    says('case "$1" in -dvv) echo "TeamIdentifier=ABCDE12345" >&2;; *) exit 3;; esac');
    assert.equal(await signedLike("/x/new.app", "/x/own.app", dummy), false);
    for (const none of ["TeamIdentifier=not set", 'TeamIdentifier=X\\"or 1', ""]) { says(`echo '${none}' >&2`); assert.equal(await signedLike("/x/new.app", "/x/own.app", dummy), false, none); }
    says("exit 1");
    assert.deepEqual([await teamOf("/x/own.app", dummy), await signedLike("/x/new.app", "/x/own.app", path.join(dir, "missing"))], [null, false]);
    // The real one, on what nobody signed; and the platform asks it only when it is told whom to compare with.
    const { verifyPackage, signer } = await platformFor("darwin");
    assert.deepEqual([await verifyPackage(dummy, process.execPath), await verifyPackage(dummy), await signer(dummy)], [false, false, null]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
