// What ends, and what has to be true afterwards (client/machine/desk.js): an attempt that is broken off at every place, an app that was killed, and for whom an answer is
// meant. Over the real gateway and the real program, as in machine-connect.test.mjs; the emergency stop is in machine-halt.test.mjs.
//
// SABOTAGE (each seen red): `whole` out of disconnect → "a disconnect that was begun"; the drops not one after the other,
// `--unconnected` left out → "closed and opened again"; `undo` without its result → "could not be taken back"; the late one not told apart → "nobody waits for any more"; `untold` left out → "the server cannot be told";
// `throwIfAborted` after `lay`, or both after the pairing → "broken off early"; the settling not waited for, `settle` beside a job → "one after the other"; the note not written, not
// looked at, or taken for that of an app that lives → "an app that was killed"; the answer kept for everybody, the account not compared → "for whom an answer is meant"; `error`
// left out of `reached` → "the server is away"; `lookMs`, `broken` not thrown → "a program that hangs"; `most` not the offered size → "more than was said"; `removes` left out →
// "somebody else's sign-ins"; `code: "ROOM"` left out → "no room"; silence taken for not connected → "silent at first"; `Broke` without a code → "changes over".
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { came } from "../../machine/test/bench.mjs";
import { VERSION, offer, onlyMac, withDesk } from "./machine-bench.mjs";

const machines = async (h) => (await h.as("GET", "/gw/machines")).json.machines;
const at = (h, name) => path.join(h.m.home, name);
const program = (h) => path.join(h.m.paths.service, "current", "cbase Machine.app", "Contents", "MacOS", "cbase-machine");
/** The starter does `text` first when it is asked for `verb`. */
function before(h, verb, text) {
  const file = at(h, "starter");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("#!/bin/sh\n", `#!/bin/sh\nif [ "$2" = ${verb} ]; then ${text}; fi\n`), { mode: 0o755 });
}
/** Before the gateway: `on(request, pass)` decides what becomes of a request; `pass()` gives it on and → sends the answer when called. */
async function between(h, on) {
  const up = new URL(h.gw.base);
  const server = http.createServer(async (q, res) => {
    const parts = [];
    for await (const d of q) parts.push(d);
    const body = Buffer.concat(parts);
    const pass = () => new Promise((resolve, reject) => {
      const u = http.request({ host: up.hostname, port: up.port, path: q.url, method: q.method, headers: { ...q.headers, host: up.host } }, async (a) => { const b = []; for await (const d of a) b.push(d); resolve(() => { delete a.headers["transfer-encoding"]; res.writeHead(a.statusCode, a.headers).end(Buffer.concat(b)); }); });
      u.on("error", reject); u.end(body);
    });
    try { await on({ url: q.url, body: body.toString(), lose: () => res.destroy() }, pass); } catch { res.destroy(); }
  });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  h.base = `http://127.0.0.1:${server.address().port}`;
  return { close: () => new Promise((r) => { server.close(r); server.closeAllConnections(); }) };
}
const isYes = (q) => q.url === "/gw/machine/pair" && q.body.includes("publicKey");

test("a disconnect that was begun comes to its end although the window is closed", onlyMac, () => withDesk(async (h) => {
  await h.connected();
  fs.writeFileSync(at(h, "confirm-waits"), "");
  const end = h.desk.call("disconnect");
  await came(() => fs.existsSync(at(h, "confirm-asked")));
  const closed = h.desk.drop();
  assert.equal(h.desk.busy(), true);
  fs.rmSync(at(h, "confirm-waits"));
  await closed;
  assert.deepEqual([(await end).error, h.m.state().id, await machines(h)], [undefined, null, []]);
}));

test("cancelled, closed and opened again at once: the clean-up of the first attempt takes nothing of the second", onlyMac, () => withDesk(async (h) => {
  offer(h.m, h.packages);
  await h.desk.call("look");
  fs.writeFileSync(at(h, "confirm-waits"), "");
  const one = h.desk.call("connect");
  await came(() => fs.existsSync(at(h, "confirm-asked")));
  void h.desk.call("cancel");
  fs.rmSync(at(h, "confirm-waits"));
  void h.desk.drop(); // the window closes
  void h.desk.drop(); // and is there again: a page that loads drops too
  assert.equal(h.desk.busy(), true);
  const looked = await h.desk.call("look");
  assert.deepEqual([(await one).error.code, looked.installed, looked.size > 0], ["CANCELLED", false, true]);
  const two = h.desk.call("connect");
  await h.system();
  assert.deepEqual(await two, { connected: true });
  await h.desk.drop();
  assert.deepEqual([(await machines(h)).map((m) => m.id), h.commands().filter((c) => c.startsWith("uninstall")).map((c) => c.includes("--unconnected"))], [[h.m.state().id], [true]]);
}));

// The titles are written out: tools/check/latch.json names them as tests of macOS alone.
for (const [title, does] of [
  ["the server has said yes, and then: the answer is lost. Either both sides are connected or none", (h, q) => q.lose()],
  ["the server has said yes, and then: cancelled. Either both sides are connected or none", (h, _q, give) => { void h.desk.call("cancel"); give(); }],
  ["the server has said yes, and then: the window is closed. Either both sides are connected or none", (h, _q, give) => { void h.desk.drop(); give(); }],
  ["the server has said yes, and then: stopped. Either both sides are connected or none", (h, _q, give) => { void h.desk.halt(); give(); }],
])
  test(title, onlyMac, () => withDesk(async (h) => {
    offer(h.m, h.packages);
    let once = true;
    const way = await between(h, async (q, pass) => { const give = await pass(); if (!isYes(q) || !once) { give(); return; } once = false; does(h, q, give); });
    try {
      await h.desk.call("look");
      const over = h.desk.call("connect");
      if (title.includes("the answer is lost")) { await h.system(); assert.deepEqual(await over, { connected: true }); assert.equal((await machines(h)).length, 1); return; }
      assert.equal((await over).error.code, "CANCELLED");
      await h.desk.halt();
      await h.desk.drop();
      // The answer may have been faster than the end that was asked for: then what had come of it is undone.
      assert.deepEqual([await machines(h), h.verbs().filter((v) => v.startsWith("autostart")).at(-1) === "autostart on"], [[], false]);
      assert.equal((await h.again().forPage()).state, "none");
    } finally { await way.close(); }
  }));

test("stopped between the server's yes and the autostart: nothing half is left that the next start would bring to life", onlyMac, () => withDesk(async (h) => {
  offer(h.m, h.packages);
  before(h, "autostart", `touch "${at(h, "at-autostart")}"; while [ "$3" = on ] && [ ! -f "${at(h, "go")}" ]; do sleep 0.05; done`);
  await h.desk.call("look");
  const over = h.desk.call("connect");
  await came(() => fs.existsSync(at(h, "at-autostart")));
  await h.desk.halt();
  assert.equal((await over).error.code, "CANCELLED");
  await h.desk.drop();
  fs.writeFileSync(at(h, "go"), "");
  assert.deepEqual([await machines(h), (h.left() ?? []).includes("state.json") && h.m.state().id], [[], false]);
  assert.notEqual(await h.again().settle(), "started");
}));

test("an attempt nobody waits for any more touches nothing of the next one, however late it ends", onlyMac, () => withDesk(async (h) => {
  offer(h.m, h.packages);
  h.again({ dropMs: 200 });
  let hold, release;
  const held = new Promise((r) => { hold = r; }), go = new Promise((r) => { release = r; });
  let once = true;
  const way = await between(h, async (q, pass) => { const give = await pass(); if (isYes(q) && once) { once = false; hold(); await go; } give(); });
  try {
    await h.desk.call("look");
    const one = h.desk.call("connect");
    await held;
    await h.desk.drop();
    assert.equal(h.desk.busy(), false);
    const seen = h.commands().length;
    release();
    assert.equal((await one).error.code, "CANCELLED");
    assert.deepEqual(h.commands().slice(seen), [], "it neither looks nor disconnects");
    await h.desk.call("look");
    const two = h.desk.call("connect");
    await h.system();
    assert.deepEqual(await two, { connected: true });
    assert.deepEqual((await machines(h)).map((m) => m.id), [h.m.state().id]);
  } finally { release(); await way.close(); }
}));

test("an attempt that could not be taken back is said to be there", onlyMac, () => withDesk(async (h) => {
  offer(h.m, h.packages);
  fs.writeFileSync(at(h, "autostart-refused"), "");
  await h.desk.call("look");
  // The program lets itself be started once more for the question where it stands, and then no more.
  h.onEvent = (_e, d) => { if (d.step === "confirm") fs.writeFileSync(program(h), fs.readFileSync(program(h), "utf8").replace("\nexec ", '\ncase "$1" in disconnect) exit 1;; esac\nexec '), { mode: 0o755 }); };
  assert.equal((await h.desk.call("connect")).error.code, "HALF");
}));

test("the server cannot be told that nothing came of it, or that this machine was removed: the person is", onlyMac, () => withDesk(async (h) => {
  offer(h.m, h.packages);
  fs.writeFileSync(at(h, "autostart-refused"), "");
  const way = await between(h, async (q, pass) => { if (q.url === "/gw/machine/disconnect") { q.lose(); return; } (await pass())(); });
  try {
    await h.desk.call("look");
    const r = await h.desk.call("connect");
    assert.deepEqual([r.error.code, r.untold], ["NO_AUTOSTART", true]);
    fs.rmSync(at(h, "autostart-refused"));
    fs.rmSync(at(h, "starter.jsonl"));
    await h.desk.call("look");
    const over = h.desk.call("connect");
    await h.system();
    assert.deepEqual(await over, { connected: true });
    assert.equal((await h.desk.call("uninstall")).told, false);
  } finally { await way.close(); }
}));

test("broken off early: after the package was checked nothing of it is run, and after the pairing nobody is asked", onlyMac, () => withDesk(async (h) => {
  offer(h.m, h.packages);
  h.onEvent = (_e, d) => { if (d.step === "check") void h.desk.drop(); };
  await h.desk.call("look");
  assert.equal((await h.desk.call("connect")).error.code, "CANCELLED");
  await h.desk.drop();
  assert.deepEqual([h.commands(), h.left()], [[], null]);
  h.onEvent = null;
  h.beforeRequest = async (method, target) => { if (target === "/gw/machines/pairings") void h.desk.drop(); };
  await h.desk.call("look");
  assert.equal((await h.desk.call("connect")).error.code, "CANCELLED");
  await h.desk.drop();
  assert.deepEqual([h.commands().filter((c) => c.startsWith("connect")), h.verbs().includes("confirm")], [[], false]);
}));

test("one after the other: connecting waits for the clean-up of the start, and that never works beside it", onlyMac, () => withDesk(async (h) => {
  offer(h.m, h.packages);
  h.says("no");
  await h.desk.call("look");
  await h.desk.call("connect"); // the service lies here, connected to nobody
  h.says("yes");
  before(h, "autostart", `[ "$3" = off ] && touch "${at(h, "clearing")}" && while [ ! -f "${at(h, "go")}" ]; do sleep 0.05; done`);
  const settled = h.desk.settle();
  await came(() => fs.existsSync(at(h, "clearing")));
  const over = h.desk.call("connect");
  assert.equal(await h.desk.settle(), null, "it is being connected right now");
  fs.writeFileSync(at(h, "go"), "");
  assert.equal(await settled, "cleared");
  await h.system();
  assert.deepEqual(await over, { connected: true });
}));

test("an app that was killed while connecting: the next one clears up what it had laid down, but not what another one is at", onlyMac, () => withDesk(async (h) => {
  const { service } = h.m.paths, versions = path.join(service, "versions");
  const halves = () => { fs.mkdirSync(path.join(versions, "unpacked"), { recursive: true }); fs.writeFileSync(path.join(versions, "download.tar.gz"), "x"); };
  const gone = 2 ** 22 + 1; // no system gives out such a number
  offer(h.m, h.packages);
  let seen;
  h.onEvent = (_e, d) => { if (d.step === "load") seen = JSON.parse(fs.readFileSync(path.join(service, "attempt"), "utf8")); };
  h.says("no");
  await h.desk.call("look");
  await h.desk.call("connect");
  assert.deepEqual(seen, { pid: process.pid, first: true, version: VERSION });
  // Killed at the question: the package lies there whole.
  fs.writeFileSync(path.join(service, "attempt"), JSON.stringify({ pid: process.ppid, first: true }));
  await h.again().settle();
  assert.ok(h.left().includes("versions"), "that app lives");
  fs.writeFileSync(path.join(service, "attempt"), JSON.stringify({ pid: gone, first: true }));
  await h.again().settle();
  assert.equal(h.left(), null);
  // Killed while it loaded, and the moment after.
  halves();
  fs.mkdirSync(path.join(versions, VERSION));
  fs.writeFileSync(path.join(service, "attempt"), JSON.stringify({ pid: gone, first: true, version: VERSION }));
  await h.again().settle();
  assert.equal(h.left(), null);
}));

test("for whom an answer is meant: each account and each server gets its own, also when they ask at the same time, and nobody that of whoever has just left", onlyMac, () => withDesk(async (h) => {
  await h.connected();
  let go;
  const held = new Promise((r) => { go = r; });
  const asks = (who, wait) => async (...a) => { const r = await who(...a); await wait; return r; };
  h.who = asks(h.as, held);
  h.asked.length = 0;
  const ada = h.desk.forPage();
  await came(() => h.asked.length === 1);
  h.who = h.other; h.account = "bob";
  const bob = h.desk.forPage();
  assert.deepEqual(await bob, { installed: true, id: null, server: null, state: "elsewhere" });
  go();
  await assert.rejects(ada, "whoever asked is not there any more");
  h.who = h.as; h.account = "ada";
  const [here, there] = await Promise.all([h.desk.forPage(), (async () => { await null; h.base = "https://other.example.com"; return h.desk.forPage(); })().finally(() => { h.base = h.gw.base; })].map((p) => p.catch((e) => e)));
  assert.ok(here instanceof Error || here.id === h.m.state().id);
  assert.equal(there.id ?? null, null);
}));

test("the server is away: that is said, whatever its last answer was", onlyMac, () => withDesk(async (h) => {
  offer(h.m, h.packages);
  const way = await between(h, async (_q, pass) => { (await pass())(); });
  await h.desk.call("look");
  const over = h.desk.call("connect");
  await h.system();
  assert.deepEqual(await over, { connected: true });
  await way.close();
  for (;;) { const { error } = (await h.m.ask({ do: "status" })).answer; if (error) break; }
  const { reached, service } = await h.desk.call("look");
  assert.deepEqual([reached, service], [false, true]);
}));

test("connected, and its service silent at first: nobody calls it unconnected", onlyMac, () => withDesk(async (h) => {
  offer(h.m, h.packages);
  await h.desk.call("look");
  h.onEvent = (_e, d) => { if (d.step === "start") fs.writeFileSync(program(h), "#!/bin/sh\nexit 1\n", { mode: 0o755 }); }; // nobody can say anything for now
  const over = h.desk.call("connect");
  await h.system();
  assert.deepEqual(await over, { connected: false });
  assert.equal((await machines(h)).length, 1);
}));

test("a program that hangs or fails is no answer: the page hears an error, the window what is wrong", onlyMac, () => withDesk(async (h) => {
  await h.connected();
  h.again({ lookMs: 300 });
  fs.writeFileSync(program(h), "#!/bin/sh\nexec sleep 600\n", { mode: 0o755 });
  assert.equal((await h.desk.call("look")).fault, "BROKEN");
  await assert.rejects(h.desk.forPage());
}));

test("the service changes over to a newer version while the window waits for something: said as that, and the next press finds the new one", onlyMac, () => withDesk(async (h) => {
  await h.connected();
  const phone = h.desk.call("phone");
  await came(() => h.events.some(([e]) => e === "code"));
  await h.m.crash();
  assert.equal((await phone).error.code, "AGAIN");
  fs.rmSync(h.m.endpoint);
  h.m.run();
  await came(() => fs.existsSync(h.m.endpoint));
  assert.equal((await h.desk.call("look")).service, true);
}));

test("no more is loaded than was said, and no room is said as such", onlyMac, () => withDesk(async (h) => {
  offer(h.m, h.packages);
  const { as } = h;
  h.who = async (method, target, body) => { const r = await as(method, target, body); if (target === "/gw/machines" && method === "GET") for (const o of r.json.offers) o.size = 100; return r; };
  assert.equal((await h.desk.call("look")).size, 100);
  assert.match((await h.desk.call("connect")).error.text, /too large/);
  await h.desk.drop();
  h.who = as;
  h.change = { freeDisk: Number.MAX_SAFE_INTEGER };
  await h.desk.call("look");
  assert.equal((await h.desk.call("connect")).error.code, "ROOM");
}));

test("somebody else's sign-ins of the CLIs: the window says that they go, and they are gone when it is connected; a wish to sign out is carried out", onlyMac, () => withDesk(async (h) => {
  await h.connected();
  const file = path.join(h.m.paths.service, "cli", "claude", "sign-in-placeholder");
  fs.writeFileSync(file, "x");
  assert.equal((await h.desk.call("disconnect")).signIns, "stay");
  await h.m.over;
  assert.equal((await h.desk.call("look")).removes, false, "the same account finds its own");
  h.who = h.other;
  assert.equal((await h.desk.call("look")).removes, true);
  const starts = () => h.verbs().filter((v) => v === "autostart on").length, n = starts();
  const over = h.desk.call("connect");
  await came(() => starts() > n);
  assert.ok(!fs.existsSync(file));
  h.m.run();
  await over;
  fs.writeFileSync(file, "x");
  assert.equal((await h.desk.call("disconnect", { signOut: true })).signIns, "gone");
  assert.ok(!fs.existsSync(file));
}));
