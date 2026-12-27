// Connecting this machine from the desktop app and what follows (client/machine/desk.js), over the real gateway and the real program of the service with the dummy of
// its signed starter (machine-bench.mjs). The window over it is held by machine-page.test.mjs, its doors by machine-window.test.mjs.
//
// SABOTAGE (each seen red): `undo` out of connect → "does not start the service"; `tidy` out → "a no, a cancel"; `await dropping` out of the first look → "cancelled while it
// loads"; the server not compared, `--user` left out → "somebody else signs in"; the signer of the app or the one of before not asked → "refused before"; `verify` always
// a yes → "a package nobody"; `whose` always "mine", a silent gateway read as "other" → "another account"; `drop` out of the stop, a stop not asked before a
// permission → "the emergency stop"; `settle` without an effect → "half a connection"; `hasOwn` out of `call`, `isId` for `isWord` → "a closed list".
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { came } from "../../machine/test/bench.mjs";
import { PLACES, VERSION, offer, onlyMac, withDesk } from "./machine-bench.mjs";

const machines = async (h) => (await h.as("GET", "/gw/machines")).json.machines;

test("connecting: whose and where is told before, the system asks, and then the machine is there, with nothing allowed", onlyMac, () => withDesk(async (h) => {
  const { size } = offer(h.m, h.packages);
  const at = await h.desk.call("look");
  assert.deepEqual([at.fault, at.user, at.host, at.version, at.size, at.installed], [undefined, "ada", new URL(h.gw.base).host, VERSION, size, false]);
  assert.deepEqual([h.left(), h.commands(), h.m.starter()], [null, [], []], "looking lays nothing down");
  const over = h.desk.call("connect");
  await h.system();
  assert.deepEqual(await over, { connected: true });
  assert.deepEqual(h.m.starter().filter((c) => c.verb === "confirm").map((c) => c.input), [`connect this machine to ada on ${h.gw.base}`]);
  const [mine] = await machines(h);
  assert.deepEqual([mine.id, mine.grants], [h.m.state().id, []]);
  assert.deepEqual(await h.desk.forPage(), { installed: true, id: mine.id, server: h.gw.base, state: "ok" });
  assert.equal(fs.readFileSync(path.join(h.m.paths.service, "signer"), "utf8"), "ABCDE12345\n");
  assert.deepEqual(h.events.map(([, d]) => d.step).filter((s, i, all) => s !== all[i - 1]), ["load", "check", "confirm", "start"]);
}));

test("a no, a cancel, a closed window: no key, no machine at the server, no service, and what was loaded goes with the window", onlyMac, () => withDesk(async (h) => {
  offer(h.m, h.packages);
  h.says("no");
  await h.desk.call("look");
  assert.equal((await h.desk.call("connect")).error.code, "NOT_CONFIRMED");
  assert.deepEqual([h.verbs(), await machines(h)], [["confirm"], []]);
  const loads = h.events.filter(([, d]) => d.step === "check").length;
  await h.desk.call("look");
  assert.equal((await h.desk.call("connect")).error.code, "NOT_CONFIRMED");
  assert.equal(h.events.filter(([, d]) => d.step === "check").length, loads, "whoever tries once more does not load it once more");
  await h.desk.drop();
  assert.deepEqual([h.left(), h.desk.busy()], [null, false]);

  // The question stands on the screen when the window is closed: it goes, and a yes to it would count for nothing.
  h.says("yes");
  const waits = path.join(h.m.home, "confirm-waits");
  fs.writeFileSync(waits, "");
  await h.desk.call("look");
  const over = h.desk.call("connect");
  await came(() => fs.existsSync(path.join(h.m.home, "confirm-asked")));
  await h.desk.drop();
  assert.equal((await over).error.code, "CANCELLED");
  assert.deepEqual([h.left(), await machines(h), h.verbs().includes("key-create"), h.verbs().includes("autostart on")], [null, [], false, false]);
}));

test("cancelled while it loads: nothing is left, not even a folder", onlyMac, () => withDesk(async (h) => {
  offer(h.m, h.packages);
  await h.desk.call("look");
  h.onEvent = (_event, d) => { if (d.step === "load") void h.desk.drop(); };
  assert.equal((await h.desk.call("connect")).error.code, "CANCELLED");
  await h.desk.drop();
  assert.deepEqual([h.left(), h.commands(), await machines(h)], [null, [], []]);
  // Cancelled at the question of the system and looked at again at once: it is loaded once more, not taken for installed while it goes.
  h.onEvent = (_event, d) => { if (d.step === "confirm") void h.desk.call("cancel"); };
  await h.desk.call("look");
  assert.equal((await h.desk.call("connect")).error.code, "CANCELLED");
  const at = await h.desk.call("look");
  assert.deepEqual([at.installed, at.size > 0, h.left()], [false, true, null]);
}));

test("the server said yes and the system does not start the service: the connection is taken back on both sides", onlyMac, () => withDesk(async (h) => {
  offer(h.m, h.packages);
  fs.writeFileSync(path.join(h.m.home, "autostart-refused"), "");
  await h.desk.call("look");
  assert.equal((await h.desk.call("connect")).error.code, "NO_AUTOSTART");
  assert.deepEqual([await machines(h), h.m.state().id, h.left().includes("key")], [[], null, false]);
}));

test("somebody else signs in at the page, or it goes to another server, after the person has read the question: nothing is connected", onlyMac, () => withDesk(async (h) => {
  offer(h.m, h.packages);
  await h.desk.call("look");
  h.base = "https://other.example.com";
  assert.equal((await h.desk.call("connect")).error.code, "CHANGED");
  h.base = h.gw.base;
  await h.desk.call("look");
  h.who = h.other;
  assert.equal((await h.desk.call("connect")).error.code, "OTHER_USER");
  assert.deepEqual([h.verbs(), (await h.other("GET", "/gw/machines")).json.machines, await machines(h)], [[], [], []], "nobody was asked and nothing was made");
}));

test("refused before anything is loaded: an unsigned app, another signer than before, a server without encryption, without a package, too old, nobody signed in", onlyMac, () => withDesk(async (h) => {
  const fault = async () => (await h.desk.call("look")).fault;
  assert.equal(await fault(), "NO_PACKAGE");
  offer(h.m, h.packages, { target: "darwin-sparc" });
  assert.equal(await fault(), "NO_PACKAGE");
  offer(h.m, h.packages);
  h.signer = null;
  assert.equal(await fault(), "APP_UNSIGNED");
  h.signer = "ABCDE12345";
  fs.mkdirSync(h.m.paths.service, { recursive: true });
  fs.writeFileSync(path.join(h.m.paths.service, "signer"), "OTHER12345\n");
  assert.equal(await fault(), "OTHER_SIGNER");
  fs.rmSync(h.m.paths.service, { recursive: true });
  for (const [base, code] of [["http://cbase.example.com", "NOT_ENCRYPTED"], [`${h.gw.base}/path`, "ADDRESS"], ["", "NO_SERVER"]]) { h.base = base; assert.equal(await fault(), code, base); }
  h.base = h.gw.base;
  const { as } = h;
  h.who = async (method, target, body) => (target === "/gw/machines" ? { status: 404, json: null } : as(method, target, body));
  assert.equal(await fault(), "OLD_SERVER");
  h.who = async () => ({ status: 401, json: null });
  assert.equal(await fault(), "SIGNED_OUT");
  h.who = as;
  assert.equal(await fault(), undefined);
  h.who = async () => ({ status: 0, json: null });
  assert.equal(await fault(), "NO_ANSWER");
  assert.equal((await h.desk.call("connect")).error.code, "CHANGED", "what was not shown cannot be agreed to");
  assert.equal(h.left(), null);
}));

test("a package nobody of ours signed is not kept", onlyMac, () => withDesk(async (h) => {
  offer(h.m, h.packages);
  h.signed = false;
  await h.desk.call("look");
  assert.equal((await h.desk.call("connect")).error.code, "SIGNATURE");
  assert.deepEqual(h.commands(), [], "nothing of it ran");
  await h.desk.drop();
  assert.equal(h.left(), null);
}));

test("half a connection: the app died before the autostart, the next start finishes it; removed in cbase, it takes the autostart away", onlyMac, () => withDesk(async (h) => {
  offer(h.m, h.packages);
  // The package lies here; then as far as the server's yes, by the program alone: the app that would have gone on is gone.
  h.says("no");
  await h.desk.call("look");
  await h.desk.call("connect");
  h.says("yes");
  fs.writeFileSync(path.join(h.m.home, "autostart-dies"), "");
  const { pairing, secret } = (await h.as("POST", "/gw/machines/pairings", {})).json;
  await h.m.connect({ url: h.gw.base, pairing, secret });
  fs.rmSync(path.join(h.m.home, "autostart-dies"));
  assert.deepEqual([(await machines(h)).length, h.verbs().at(-1)], [1, "autostart died"]);
  const desk = h.again();
  assert.equal(await desk.settle(), "started");
  h.m.run();
  await came(() => fs.existsSync(path.join(h.m.paths.service, "state.json")) && h.m.state().begun);
  const id = h.m.state().id;
  assert.equal((await h.as("DELETE", `/gw/machines/${id}`)).status, 200);
  assert.equal(await h.m.over, 4);
  assert.equal((await desk.forPage()).state, "none");
  await came(() => h.verbs().at(-1) === "autostart off");
}));

test("another account and another server learn that there is a connection and nothing else, and get neither its projects nor its phone", onlyMac, () => withDesk(async (h) => {
  await h.connected();
  assert.equal(await h.desk.isMine(), true);
  h.base = h.gw.base.replace("http:", "HTTP:"); // however the address was typed
  assert.equal((await h.desk.forPage()).state, "ok");
  h.base = h.gw.base;
  h.who = h.other;
  assert.deepEqual(await h.desk.forPage(), { installed: true, id: null, server: null, state: "elsewhere" });
  assert.deepEqual([(await h.desk.call("look")).whose, (await h.desk.call("places")).error.code, await h.desk.isMine()], ["other", "NOT_CONNECTED", false]);
  assert.equal((await h.desk.call("allow", { chosen: [{ kind: "project", ref: "project-1" }] })).error.code, "NOT_CONNECTED");
  h.who = h.as; h.base = "https://other.example.com";
  assert.equal((await h.desk.forPage()).state, "elsewhere");
  // A gateway that does not answer is no "not connected": the page would offer to connect once more.
  h.base = h.gw.base; h.who = async () => ({ status: 0, json: null });
  await assert.rejects(h.desk.forPage());
  // The stop and the end reach the connection from wherever the app stands.
  h.base = "";
  assert.deepEqual([(await h.desk.halt()).left, Boolean(h.m.state().stopId)], [[], true]);
  assert.equal((await h.desk.call("disconnect")).error, undefined);
  assert.equal(await h.m.over, 4);
  assert.deepEqual([h.m.state().id, await machines(h)], [null, []]);
}));

test("projects: asked for at the gateway, then confirmed here; a no notes nothing; taken back at once and without a question", onlyMac, () => withDesk(async (h) => {
  await h.connected();
  const chosen = [{ kind: "project", ref: "project-1" }, { kind: "project", ref: "project-2" }];
  h.says("no");
  assert.equal((await h.desk.call("allow", { chosen })).error.code, "NOT_CONFIRMED");
  assert.deepEqual(h.m.state().grants, []);
  assert.deepEqual((await h.desk.call("places")).asked.map((g) => g.name), ["Shop", "Site"], "asked for in cbase, allowed nowhere");
  h.says("yes");
  assert.deepEqual(await h.desk.call("allow", { chosen: chosen.slice(0, 1) }), { noted: 1 });
  // The numbers are random and may begin with a dash: none of them stands there as a word of its own.
  assert.match(h.commands().filter((c) => c.startsWith("allow")).at(-1), /^allow --grant=\S+ --json$/);
  const p = await h.desk.call("places");
  assert.deepEqual([p.allowed.map((g) => g.name), p.asked.map((g) => g.name)], [["Shop"], ["Site"]]);
  assert.match(h.m.starter().filter((c) => c.verb === "confirm").at(-1).input, /: Shop$/);
  for (const bad of [undefined, [], [{ kind: "all", ref: "x" }], [{ kind: "project", ref: 5 }]]) assert.equal((await h.desk.call("allow", { chosen: bad })).error.code, "BODY");
  assert.equal((await h.desk.call("allow", { chosen: [{ kind: "project", ref: "elsewhere" }] })).error.code, "CHANGED", "one this account does not have");
  const asked = h.m.starter().length;
  assert.deepEqual((await h.desk.call("takeBack", { grant: p.allowed[0].grant })).left, []);
  assert.deepEqual([h.m.state().grants, h.m.starter().slice(asked).filter((c) => c.verb === "confirm")], [[], []]);
  // What stands at the gateway stays there when more is wished for, also when somebody changed it in the same moment.
  const { id } = h.m.state(), wishes = async () => (await machines(h))[0].grants.map((g) => g.ref).sort();
  assert.equal((await h.as("PUT", `/gw/machines/${id}/grants`, { rev: (await machines(h))[0].rev, grants: [chosen[0]].map((g) => ({ ...g, name: "Shop" })) })).status, 200);
  let once = true;
  h.beforeRequest = async (method) => { if (method === "PUT" && once) { once = false; await h.as("PUT", `/gw/machines/${id}/grants`, { rev: (await machines(h))[0].rev, grants: [{ ...chosen[0], name: "Shop" }, { kind: "workspace", ref: "ws", name: "Team" }] }); } };
  assert.deepEqual(await h.desk.call("allow", { chosen: chosen.slice(1) }), { noted: 1 });
  assert.deepEqual([once, await wishes()], [false, ["project-1", "project-2", "ws"]]);
  h.places = [{ id: "ws", name: "Te\u202eam", projects: [] }];
  assert.equal((await h.desk.call("places")).places[0].name, "Te am", "no name turns the text around it");
  h.places = PLACES;
  h.base = "https://other.example.com"; // a server that claims the same number
  assert.equal((await h.desk.call("places")).error.code, "NOT_CONNECTED");
  h.base = h.gw.base;
  await h.m.end();
  h.asked.length = 0;
  assert.equal((await h.desk.call("allow", { chosen })).error.code, "NOT_RUNNING");
  assert.deepEqual(h.asked.filter(([method]) => method === "PUT"), []);
}));

test("the emergency stop goes through while something else is being done, holds over a restart, and only a yes here ends it", onlyMac, () => withDesk(async (h) => {
  await h.connected();
  const code = came(() => h.events.some(([e]) => e === "code"));
  const phone = h.desk.call("phone");
  await code;
  const { rows, until } = h.events.find(([e]) => e === "code")[1];
  assert.ok(rows.length > 20 && rows.every((r) => r.length === rows.length) && until > 0);
  assert.equal((await h.desk.call("log")).whole, true, "looking goes on beside it");
  assert.equal((await h.desk.call("disconnect")).error.code, "BUSY");
  const stopped = await h.desk.halt();
  assert.deepEqual([stopped.left, stopped.noted, (await phone).error.code], [[], true, "CANCELLED"]);
  assert.equal((await h.again().forPage()).state, "stopped");
  assert.equal((await h.desk.call("allow", { chosen: [{ kind: "project", ref: "project-1" }] })).error.code, "STOPPED");
  h.says("no");
  assert.equal((await h.desk.call("begin")).error.code, "NOT_CONFIRMED");
  assert.equal((await h.desk.forPage()).state, "stopped");
  h.says("yes");
  assert.equal((await h.desk.call("begin")).started, true);
  assert.equal((await h.desk.forPage()).state, "ok");
}));

test("the service ended: the app says so, starts it when asked, and stops what is left without it; removed, only what is the person's stays", onlyMac, () => withDesk(async (h) => {
  await h.connected();
  await h.m.end();
  assert.equal((await h.desk.forPage()).state, "away");
  assert.equal(await h.desk.settle(), "silent", "whoever ended it had a reason: the app does not start it by itself");
  assert.equal((await h.desk.call("begin")).error.code, "NOT_RUNNING");
  assert.equal((await h.desk.call("again")).done, "started");
  assert.deepEqual((await h.desk.halt()).left, []);
  const copy = path.join(h.m.paths.copies, "shop", "chat");
  fs.mkdirSync(copy, { recursive: true });
  fs.writeFileSync(path.join(copy, ".cbase-copy"), '{"copyId":"copy1"}');
  assert.deepEqual(await h.desk.call("uninstall"), { told: true, docker: false, signedOut: true, stays: [copy, h.m.paths.logs] });
  assert.deepEqual([h.left(), await machines(h), h.verbs().at(-1)], [null, [], "autostart off"]);
  assert.deepEqual(await h.desk.forPage(), { installed: false, id: null, server: null, state: "none" });
  assert.equal((await h.desk.halt()).error.code, "NOTHING");
}));

test("what the window may ask for is a closed list", onlyMac, () => withDesk(async (h) => {
  for (const no of ["", "settle", "forPage", "constructor", "__proto__", null, 5]) assert.equal((await h.desk.call(no)).error.code, "BODY", String(no));
  for (const id of ["--again", "-x", "", 5]) assert.equal((await h.desk.call("permission", { id })).error.code, "BODY", "no option of the program");
  assert.deepEqual(await h.desk.call("openLog"), { ok: true });
  assert.deepEqual(h.opened, [h.m.paths.logs]);
}));
