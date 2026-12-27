// Connected machines at the gateway: pairing by click and by code, the session of a machine, wishes and what makes them count, the stop from every
// way, iPhones, and what happens to machines with the account. Against the real gateway (gateway-harness.mjs) with a machine and an iPhone
// that compute with the code of the service (machine-device.mjs). The channel is machine-channel.test.js.
//
// Sabotages, each seen red: a wish that keeps its id over off and on; `confirmed` written by a client's PUT; the signature or the nonce not
// asked for in signedBy; "removed" or a reason told to somebody who cannot sign; machinesAfterReset dropped from afterReset; machinesStopped dropped from lockUser or from unlockUser, or asked there of anybody; `machines.changed` left out behind the lock (hangs); its grants gone too; the approvers missing
// from the answer of a stopped machine; `takenBack` passed over; a pairing that can be used twice; the name of the second request instead of the
// confirmed one; the wrong codes not counted; `tell` without `again` (hangs: the list is awaited); `machines.changed` not called when the event
// stream stands (hangs); the check of Sec-Fetch-Site struck; `broken` always 0; session waking a container without `live`; `ownMachine` without the user;
// BACKEND_KNOWN out of isGatewayOnly; `started` without the comparison of the stop, and `stop` only for what was "ok"; `sessionStands` not asked, and asked of a used pairing too; the refusal of a page struck for the machine's routes; `rev` left as it is by takenBack;
// `broke` passed over; sayAgain struck (hangs), or without its pauses; `remind` struck (hangs); the clicks counted with the codes; forgetMachinesOf or machinesRestored dropped in users.js; the caller's Host in the installer as it came; a second
// `disconnect` answered like any other wish of a removed machine.
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { approverFits, requestText as requestTextThere, signatureFits as signatureFitsThere } from "../../machine/approval.js";
import { sessionMeans } from "../../machine/protocol.js";
import { DE } from "./i18n-de.js";
import { PASSWORD, withGateway } from "./machine-bench.mjs";
import { APPROVER_FIELDS, GRANT_FIELDS, LIMITS, MACHINE_FIELDS, requestText } from "./machine-contract.js";
import { PLATFORM, asker, newKey, newPhone, pairedMachine, signed } from "./machine-device.mjs";
import { machineConnected } from "./machine-notice.js";
import { machineRoutes } from "./machine-routes.js";
import * as store from "./machines.js";

const VECTORS = JSON.parse(fs.readFileSync(new URL("../../machine/approval-vectors.json", import.meta.url), "utf8"));
const SHOP = { kind: "project", ref: "project-1", name: "Shop" };
const ALL = { kind: "workspace", ref: "workspace-1", name: "Everything" };
const pair = (body) => ({ name: "Desk", platform: PLATFORM, version: "1.0.0", ...body });

test("the gateway reads the signatures of the machine and of an iPhone exactly as the service on the machine does", () => {
  for (const r of VECTORS.requests) {
    assert.equal(requestText(r.purpose, r), r.text);
    assert.equal(requestText(r.purpose, r), requestTextThere(r.purpose, r));
    assert.equal(store.signatureFits(r.publicKey, r.text, r.signature), true);
    assert.equal(store.signatureFits(r.publicKey, `${r.text}x`, r.signature), false);
  }
  const key = newKey();
  for (const [publicKey, signature] of [[key.publicKey, key.sign("a")], [key.publicKey, key.sign("b")], [newKey().publicKey, key.sign("a")], ["", key.sign("a")], [Buffer.alloc(65, 4).toString("base64"), key.sign("a")], [key.publicKey, "x"], [null, null]]) {
    assert.equal(store.signatureFits(publicKey, "a", signature), signatureFitsThere(publicKey, "a", signature));
  }
});

test("by click: the app's own request gets a pairing, a page does not; it works once, and the same request again after a lost answer gets the same machine", () => withGateway(async ({ gw, as }) => {
  for (const headers of [{ "sec-fetch-site": "same-origin" }, { origin: gw.base }]) assert.deepEqual([(await as("POST", "/gw/machines/pairings", {}, headers)).json.code], ["PAGE"]);
  assert.equal((await asker(gw)("POST", "/gw/machines/pairings", {})).status, 401);
  const p = (await as("POST", "/gw/machines/pairings", {}, { "sec-fetch-site": "none" })).json;
  const ask = asker(gw), key = newKey();
  assert.deepEqual((await ask("POST", "/gw/machine/pair", pair({ pairing: p.pairing, secret: "wrong", publicKey: key.publicKey }))).json.code, "PAIRING_UNKNOWN");
  assert.deepEqual((await ask("POST", "/gw/machine/pair", pair({ pairing: p.pairing, secret: p.secret }))).json, { state: "open", user: "ada" });
  const body = pair({ name: "  My\u202e\n desk ", pairing: p.pairing, secret: p.secret, publicKey: key.publicKey });
  const first = await ask("POST", "/gw/machine/pair", body);
  assert.deepEqual([first.status, first.json.user, first.json.name, /^[a-z0-9]{8}$/.test(first.json.id)], [200, "ada", "My desk", true]);
  assert.deepEqual((await ask("POST", "/gw/machine/pair", body)).json, first.json);
  assert.equal((await ask("POST", "/gw/machine/pair", { ...body, publicKey: newKey().publicKey })).json.code, "PAIRING_UNKNOWN");
  const { machines } = (await as("GET", "/gw/machines")).json;
  assert.deepEqual(machines.map((m) => [m.id, m.state, m.connected, m.grants.length, m.maxChats, m.platform.name]), [[first.json.id, "ok", false, 0, 2, "Test 1"]]);
  assert.deepEqual(Object.keys(machines[0]).sort(), [...MACHINE_FIELDS].sort());
  // The same name again is told apart, for this user only.
  assert.equal((await pairedMachine(gw, as, { name: "my DESK" })).name, "my DESK 2");
}));

test("a pairing ends with the session that opened or confirmed it: a new password, signing out; what is connected already stays", () => withGateway(async ({ gw }) => {
  const ask = asker(gw);
  const sessionOf = () => { const token = gw.users.createSession(gw.ada.id); return { token, as: asker(gw, `cbase_gw=${token}`) }; };
  const click = async (as) => (await as("POST", "/gw/machines/pairings", {})).json;
  const code = async (as) => { const p = (await ask("POST", "/gw/machine/pairings", { name: "Box", platform: PLATFORM })).json; assert.equal((await as("POST", `/gw/machines/pairings/${p.code}/approve`, {})).status, 200); return p; };
  const end = ({ pairing, secret }, key = newKey()) => ask("POST", "/gw/machine/pair", pair({ pairing, secret, publicKey: key.publicKey }));
  for (const [what, over] of [
    ["the user's own new password", async () => {
      const user = await gw.users.verifyLogin("ada", { password: PASSWORD });
      assert.equal(typeof gw.users.changePassword(user, await gw.users.newCredential({ password: PASSWORD })), "string");
    }],
    ["signing out", (s) => { gw.users.deleteSession(s.token); }],
  ]) {
    const s = sessionOf(), key = newKey();
    const [clicked, coded, used] = [await click(s.as), await code(s.as), await code(s.as)];
    const machine = await end(used, key);
    assert.equal(machine.status, 200);
    await over(s);
    assert.deepEqual([(await end(clicked)).json.code, (await end(coded)).json.code], ["PAIRING_UNKNOWN", "PAIRING_UNKNOWN"], what);
    assert.equal((await ask("POST", "/gw/machine/pair", pair({ pairing: coded.pairing, secret: coded.secret }))).json.code, "PAIRING_UNKNOWN", `${what}: nor who confirmed it`);
    assert.deepEqual((await end(used, key)).json, machine.json, `${what}: the answer that was lost`);
  }
}));

test("a page cannot take the machine's part either: nothing of it with Origin or Sec-Fetch-Site", () => withGateway(async ({ gw, as }) => {
  const m = await pairedMachine(gw, as);
  const p = (await as("POST", "/gw/machines/pairings", {})).json;
  for (const page of [{ "sec-fetch-site": "same-origin" }, { "sec-fetch-site": "none" }, { origin: gw.base }]) {
    for (const [route, body] of [["pairings", { name: "Box", platform: PLATFORM }], ["pair", pair({ pairing: p.pairing, secret: p.secret, publicKey: newKey().publicKey })], ["session", { ...signed("session", m), live: 0 }], ["disconnect", signed("disconnect", m)]]) {
      const r = await as("POST", `/gw/machine/${route}`, body, page);
      assert.deepEqual([r.status, r.json.code], [403, "PAGE"], `${route} ${JSON.stringify(page)}`);
    }
  }
  assert.equal((await as("GET", "/gw/machines")).json.machines.length, 1);
}));

test("by code: the machine shows it, a signed-in user confirms it, and only then the machine hears for whom; name and system are the ones that were shown", () => withGateway(async ({ gw, as, other }) => {
  const ask = asker(gw);
  const p = await ask("POST", "/gw/machine/pairings", { name: "Box", platform: PLATFORM });
  assert.deepEqual([p.status, /^[A-HJ-NP-Z2-9]{8}$/.test(p.json.code)], [201, true]);
  const at = { pairing: p.json.pairing, secret: p.json.secret };
  assert.deepEqual([(await ask("POST", "/gw/machine/pair", pair(at))).status, (await ask("POST", "/gw/machine/pair", pair(at))).json], [202, { state: "open" }]);
  const typed = `${p.json.code.slice(0, 4)}-${p.json.code.slice(4).toLowerCase()}`;
  assert.deepEqual((await as("GET", `/gw/machines/pairings/${typed}`)).json.name, "Box");
  assert.equal((await as("POST", `/gw/machines/pairings/${typed}/approve`, {})).status, 200);
  assert.equal((await other("GET", `/gw/machines/pairings/${typed}`)).json.code, "CODE_UNKNOWN", "confirmed by one user it is nobody else's");
  assert.deepEqual((await ask("POST", "/gw/machine/pair", pair(at))).json, { state: "open", user: "ada" });
  const r = await ask("POST", "/gw/machine/pair", pair({ ...at, name: "Something else", platform: { ...PLATFORM, os: "otheros" }, publicKey: newKey().publicKey }));
  assert.equal(r.json.name, "Box");
  assert.deepEqual((await as("GET", "/gw/machines")).json.machines.map((m) => m.platform.os), ["testos"]);
}));

test("codes cannot be guessed: five wrong ones and this session waits; an address gets ten codes an hour", () => withGateway(async ({ gw, as, other }) => {
  const ask = asker(gw);
  const codes = [];
  for (let i = 0; i < LIMITS.pairingsPerHour; i++) codes.push((await ask("POST", "/gw/machine/pairings", { name: "Box", platform: PLATFORM })).json.code);
  assert.equal(new Set(codes).size, LIMITS.pairingsPerHour);
  assert.equal((await ask("POST", "/gw/machine/pairings", { name: "Box", platform: PLATFORM })).json.code, "TOO_MANY");
  for (let i = 0; i < LIMITS.codeTries; i++) assert.equal((await as("GET", "/gw/machines/pairings/AAAAAAAA")).json.code, "CODE_UNKNOWN");
  assert.equal((await as("POST", `/gw/machines/pairings/${codes[0]}/approve`, {})).json.code, "TOO_MANY", "the right one too");
  assert.equal((await other("GET", `/gw/machines/pairings/${codes[0]}`)).status, 200);
}));

test("a session: only the key of the machine opens it, once per request, also after a restart of the gateway; who cannot sign learns nothing", () => withGateway(async ({ gw, as }) => {
  const m = await pairedMachine(gw, as);
  const ok = await m.session();
  assert.deepEqual([ok.id, ok.state, ok.user, ok.name, ok.maxChats, ok.ready, ok.package, /^[\w-]{43}$/.test(ok.token)], [m.id, "ok", "ada", "Desk", 2, true, null, true]);
  assert.equal(sessionMeans(ok, { id: m.id }).channel, "open");
  const ask = (body) => m.ask("POST", "/gw/machine/session", { live: 0, ...body }).then((r) => r.json);
  const foreign = await ask(signed("session", { id: m.id, key: newKey() }));
  assert.deepEqual([foreign, await ask(signed("session", { id: "zzzzzzzz", key: m.key }))], [{ id: m.id, state: "unknown" }, { id: "zzzzzzzz", state: "unknown" }]);
  assert.deepEqual(await ask(signed("start", m)), { id: m.id, state: "unknown" }, "signed for something else");
  const late = await ask(signed("session", m, { at: Date.now() - LIMITS.clockMs - 5000 }));
  assert.deepEqual([late.state, late.reason, late.now > 0], ["unknown", "clock", true]);
  assert.deepEqual(["processes", "key"].map((k) => sessionMeans(late, { id: m.id })[k]), ["keep", "keep"]);
  const once = signed("session", m);
  assert.deepEqual([(await ask(once)).state, (await ask(once)).reason], ["ok", "used"]);
  await gw.drain();
  await gw.start();
  assert.equal((await ask(once)).reason, "used", "a restart lets nothing through twice");
  for (const body of [{ ...signed("session", m), live: -1 }, { ...signed("session", m), live: 0, confirmed: [1] }, { id: m.id }]) assert.equal((await m.ask("POST", "/gw/machine/session", body)).status, 400);
}));

test("a permission is a wish until the machine has noted it; off and on again is a new one, and what the machine took back is gone", () => withGateway(async ({ gw, as }) => {
  const m = await pairedMachine(gw, as);
  const put = (rev, grants) => as("PUT", `/gw/machines/${m.id}/grants`, { rev, grants });
  const one = (await put(1, [SHOP, ALL])).json.machine;
  assert.deepEqual(one.grants.map((g) => [g.kind, g.ref, g.confirmed, g.approved]), [["workspace", "workspace-1", false, false], ["project", "project-1", false, false]]);
  assert.deepEqual(Object.keys(one.grants[0]).sort(), [...GRANT_FIELDS].sort());
  const [all, shop] = one.grants.map((g) => g.grant);
  assert.equal((await put(1, [])).json.code, "REV");
  assert.equal((await put(1, [])).json.machine.rev, 2);
  // A client cannot say that something is confirmed.
  assert.equal((await put(2, [{ ...SHOP, confirmed: true }])).status, 400);
  assert.deepEqual((await m.session()).grants.map((g) => g.grant), [all, shop]);
  m.confirmed = [shop, "unknown-here"];
  await m.session();
  const seen = async () => (await as("GET", "/gw/machines")).json.machines[0].grants.map((g) => [g.grant, g.confirmed]);
  assert.deepEqual(await seen(), [[all, false], [shop, true]]);
  await put(2, [ALL]);
  const again = (await put(3, [ALL, { ...SHOP, name: "Shop 2" }])).json.machine.grants;
  assert.equal(again[0].grant, all, "what stays keeps its id");
  assert.notEqual(again[1].grant, shop);
  assert.equal(again[1].confirmed, false);
  await m.session({ confirmed: [all] });
  assert.deepEqual((await m.session({ confirmed: [], takenBack: [all] })).grants.map((g) => g.name), ["Shop 2"], "its id is dead there for ever: whoever wants it wishes anew");
  assert.deepEqual((await m.session({ confirmed: [] })).grants.length, 1);
  // A page from before still shows the permission that was taken back: its list must not wish for it anew.
  const stale = await put(4, [ALL, { ...SHOP, name: "Shop 2" }]);
  assert.deepEqual([stale.json.code, stale.json.machine.rev, stale.json.machine.grants.map((g) => g.name)], ["REV", 5, ["Shop 2"]]);
  await m.session({ confirmed: [], takenBack: [all] });
  assert.equal((await as("GET", "/gw/machines")).json.machines[0].rev, 5, "said again, nothing changes");
}));

test("the stop holds from every way and over every restart, and only the machine lifts it", () => withGateway(async ({ gw, as, admin }) => {
  const m = await pairedMachine(gw, as);
  const state = async () => { const x = (await as("GET", "/gw/machines")).json.machines[0]; return [x.state, x.stopId]; };
  // From cbase.
  assert.deepEqual((await as("POST", `/gw/machines/${m.id}/stop`, {})).json.machine.state, "stopped");
  assert.deepEqual(await state(), ["stopped", null], "it has not arrived there yet");
  const told = await m.session();
  assert.deepEqual([told.state, told.token, sessionMeans(told, { id: m.id }).processes], ["stopped", undefined, "end"]);
  m.stopId = "stop-1";
  await m.session();
  assert.deepEqual(await state(), ["stopped", "stop-1"]);
  await gw.drain();
  await gw.start();
  assert.equal((await m.session()).state, "stopped");
  // Lifted by the machine's own signature, by nothing else.
  assert.equal((await m.ask("POST", "/gw/machine/start", { ...signed("start", { id: m.id, key: newKey() }), stopId: "stop-1" })).status, 404);
  assert.equal((await m.ask("POST", "/gw/machine/start", { ...signed("session", m), stopId: "stop-1" })).status, 404);
  assert.equal((await m.wish("start")).json.code, "BODY", "it has to name the stop");
  m.stopId = null;
  assert.deepEqual((await m.wish("start", { stopId: "stop-1" })).json, { ok: true });
  assert.equal((await m.session()).state, "ok");
  // At the machine.
  m.stopId = "stop-2";
  assert.equal((await m.session()).state, "stopped");
  assert.deepEqual(await state(), ["stopped", "stop-2"]);
  assert.equal((await m.startAgain()).status, 200);
  // By an admin who sets the password.
  await as("PUT", `/gw/machines/${m.id}/grants`, { rev: 1, grants: [SHOP] });
  const phone = newPhone(m);
  const { id } = (await as("POST", `/gw/machines/${m.id}/approvers`, phone.enrol)).json;
  assert.equal((await admin("POST", `/gw/admin/users/${gw.ada.id}/password`, { password: "placeholder-by-admin" })).status, 200);
  const now = await m.session();
  assert.deepEqual([now.state, now.grants, now.approvers.map((a) => a.id)], ["stopped", undefined, [id]]);
  assert.equal((await m.startAgain()).status, 200);
  assert.deepEqual([(await m.session()).grants, (await m.session()).approvers.length], [[], 1], "no permission survived it, the known iPhone did");
}));

test("a start lifts the stop it names and no other: one repeated after a lost answer does not undo a stop pressed in between, on a machine that was stopped already neither", () => withGateway(async ({ gw, as, admin }) => {
  const m = await pairedMachine(gw, as);
  const press = async () => (await as("POST", `/gw/machines/${m.id}/stop`, {})).json.machine;
  const other = async (stopId, why) => { const r = await m.wish("start", { stopId }); assert.deepEqual([r.status, r.json.code, (await m.session()).state], [409, "STOP_OTHER", "stopped"], why); };
  await m.session({ stopId: "stop-1" });
  assert.equal((await m.wish("start", { stopId: "stop-1" })).status, 200); // its answer is lost
  assert.equal((await m.wish("start", { stopId: "stop-1" })).status, 200, "nothing stands in its way: the same again");
  await press();
  await other("stop-1", "the stop from cbase has no name yet");
  await m.session({ stopId: "stop-2" });
  await other("stop-1", "nor when it has one");
  // It is started there, the news of it is still under way, and here somebody presses Stop on what looks stopped.
  assert.deepEqual([(await press()).stopId, (await as("GET", "/gw/machines")).json.machines[0].state], [null, "stopped"]);
  await other("stop-2", "the start was for the stop before");
  // A machine that has not moved meanwhile gives its stop the name again, and is started like ever.
  await m.session({ stopId: "stop-2" });
  assert.equal((await as("GET", "/gw/machines")).json.machines[0].stopId, "stop-2");
  await admin("POST", `/gw/admin/users/${gw.ada.id}/password`, { password: "placeholder-by-admin" });
  await other("stop-2", "a new password by an admin is a stop of its own too");
  await m.session({ stopId: "stop-3" });
  assert.deepEqual([(await m.wish("start", { stopId: "stop-3" })).status, (await m.session()).state], [200, "ok"]);
}));

test("pressing Stop takes back a start that was approved on an iPhone and still waits for the machine", () => withGateway(async ({ gw, as }) => {
  const m = await pairedMachine(gw, as);
  const phone = newPhone(m);
  const { id } = (await as("POST", `/gw/machines/${m.id}/approvers`, phone.enrol)).json;
  m.phones = [{ id, publicKey: phone.publicKey }];
  m.stopId = "stop-1";
  await m.session();
  assert.equal((await as("POST", `/gw/machines/${m.id}/approvals`, phone.approve(id, { what: "start", stopId: "stop-1" }))).status, 202);
  assert.equal((await as("GET", "/gw/machines")).json.machines[0].startApproved, true);
  assert.equal((await as("POST", `/gw/machines/${m.id}/stop`, {})).json.machine.startApproved, false);
  const answer = await m.session();
  assert.deepEqual([answer.state, answer.approvals], ["stopped", []]);
}));

test("locking an account stops its machines and nobody else's; what is allowed there stays, and only a start after the lock lifts it", () => withGateway(async ({ gw, as, other, admin, known }) => {
  const [a, b, theirs] = [await pairedMachine(gw, as, { name: "A" }), await pairedMachine(gw, as, { name: "B" }), await pairedMachine(gw, other, { name: "C" })];
  const lock = (locked) => admin("PATCH", `/gw/admin/users/${gw.ada.id}`, { locked });
  await as("PUT", `/gw/machines/${a.id}/grants`, { rev: 1, grants: [SHOP] });
  const phone = newPhone(a);
  const { id } = (await as("POST", `/gw/machines/${a.id}/approvers`, phone.enrol)).json;
  a.phones = [{ id, publicKey: phone.publicKey }];
  // A start that was signed on the iPhone and has not reached the machine: the lock is a stop of its own.
  await a.session({ stopId: "before" });
  assert.equal((await as("POST", `/gw/machines/${a.id}/approvals`, phone.approve(id, { what: "start", stopId: "before" }))).status, 202);
  assert.equal((await lock(true)).status, 200);
  await known.until((list) => list.length === 2 && list.every((x) => x.state === "stopped")); // the container ends its turns; that the lock itself sends it: machine-channel.test.js
  for (const m of [a, b]) {
    const told = await m.session({ live: 2, stopId: "during" });
    assert.deepEqual([told.state, told.token, told.grants, told.approvals, sessionMeans(told, { id: m.id }).processes], ["stopped", undefined, undefined, undefined, "end"]);
    assert.equal((await m.wish("start", { stopId: "during" })).json.code, "MACHINE_UNKNOWN", "nothing starts while the account is locked");
  }
  assert.equal((await theirs.session()).state, "ok");
  assert.equal((await lock(false)).status, 200);
  // Pressed at the machine while it was locked, arriving afterwards.
  assert.equal((await b.wish("start", { stopId: "during" })).json.code, "STOP_OTHER");
  assert.deepEqual((await a.session({ stopId: "after" })).approvals, []);
  assert.equal((await a.wish("start", { stopId: "after" })).status, 200);
  const again = await a.session();
  assert.deepEqual([again.state, again.grants.map((g) => g.ref), again.approvers.map((x) => x.id), (await b.session()).state], ["ok", [SHOP.ref], [id], "stopped"]);
  assert.equal((await lock(false)).status, 200, "who is not locked");
  assert.equal((await a.session()).state, "ok", "is not stopped by being unlocked once more");
}));

test("an iPhone approves: the machine takes exactly what it signed; the start of a stopped one too; one that was taken off is gone before its signature counts", () => withGateway(async ({ gw, as }) => {
  const m = await pairedMachine(gw, as);
  const phone = newPhone(m);
  const { id } = (await as("POST", `/gw/machines/${m.id}/approvers`, phone.enrol)).json;
  assert.equal((await as("POST", `/gw/machines/${m.id}/approvers`, phone.enrol)).json.id, id, "scanned twice, one iPhone");
  assert.equal((await as("POST", `/gw/machines/${m.id}/approvers`, { ...phone.enrol, name: " x" })).status, 400);
  const pending = (await m.session()).approvers;
  assert.deepEqual([pending.length, approverFits(phone.secret, { machine: m.id, ...pending[0] })], [1, true], "the machine can check the proof as it arrives");
  assert.deepEqual((await as("GET", "/gw/machines")).json.machines[0].approvers.map((a) => [a.id, a.known, Object.keys(a).sort().join()]), [[id, false, [...APPROVER_FIELDS].sort().join()]]);
  m.phones = [{ id, publicKey: phone.publicKey }];
  const { grants } = (await as("PUT", `/gw/machines/${m.id}/grants`, { rev: 1, grants: [SHOP, ALL] })).json.machine;
  const items = grants.map(({ grant, kind, ref, name }) => ({ grant, kind, ref, name }));
  const send = (x) => as("POST", `/gw/machines/${m.id}/approvals`, x);
  // What the machine would refuse the person hears at once.
  const stranger = newPhone(m);
  assert.equal((await send({ ...phone.approve(id, { what: "grants", items }), approver: "nobody" })).json.code, "APPROVER_UNKNOWN");
  assert.equal((await send(stranger.approve(id, { what: "grants", items }))).json.code, "SIGNATURE");
  assert.equal((await send(phone.approve(id, { what: "grants", items, at: Date.now() - LIMITS.approvalMs - 1000 }))).json.code, "BODY");
  assert.equal((await send(phone.approve(id, { what: "grants", items: [{ ...items[0], ref: "project-9" }] }))).json.code, "GRANT_OTHER");
  assert.equal((await send(phone.approve(id, { what: "start", stopId: "stop-1" }))).json.code, "STOP_OTHER");
  assert.equal((await send(phone.approve(id, { what: "grants", items }))).status, 202);
  assert.deepEqual((await as("GET", "/gw/machines")).json.machines[0].grants.map((g) => [g.confirmed, g.approved]), [[false, true], [false, true]]);
  let answer = await m.session();
  assert.deepEqual(m.judge(answer), [{ grants: items.map((i) => i.grant), start: false, refused: null }]);
  m.confirmed = items.map((i) => i.grant);
  assert.deepEqual((await m.session()).approvals, [], "taken: it travels no longer");
  // Stopped: the signature reaches the machine all the same.
  await as("POST", `/gw/machines/${m.id}/stop`, {});
  m.stopId = "stop-1";
  await m.session();
  assert.equal((await send(phone.approve(id, { what: "start", stopId: "stop-1" }))).status, 202);
  assert.equal((await as("GET", "/gw/machines")).json.machines[0].startApproved, true);
  answer = await m.session();
  assert.deepEqual([answer.state, m.judge(answer).map((v) => v.start)], ["stopped", [true]]);
  // Judged and refused there, for instance for its clock: the machine says so and it goes.
  assert.deepEqual((await m.session({ judged: [answer.approvals[0].id] })).approvals, []);
  await send(phone.approve(id, { what: "start", stopId: "stop-1" }));
  assert.equal((await as("DELETE", `/gw/machines/${m.id}/approvers/${id}`, {})).status, 200);
  answer = await m.session();
  assert.deepEqual([answer.approvers, answer.approvals], [[], []], "a stopped machine hears that the iPhone is gone, and nothing it signed is left");
  // Five, then none.
  for (let i = 0; i < LIMITS.approvers; i++) assert.equal((await as("POST", `/gw/machines/${m.id}/approvers`, newPhone(m).enrol)).status, 200);
  assert.equal((await as("POST", `/gw/machines/${m.id}/approvers`, newPhone(m).enrol)).json.code, "FULL");
}));

test("taking a machine off: by the user, by itself, and with the account; it hears it whenever it comes back, and nobody else can touch it", () => withGateway(async ({ gw, as, other, admin }) => {
  const [a, b, c] = [await pairedMachine(gw, as, { name: "A" }), await pairedMachine(gw, as, { name: "B" }), await pairedMachine(gw, as, { name: "C" })];
  for (const [method, p, body] of [["DELETE", "", {}], ["PATCH", "", { rev: 1, name: "x" }], ["PUT", "/grants", { rev: 1, grants: [] }], ["POST", "/stop", {}], ["POST", "/approvers", newPhone(a).enrol], ["POST", "/approvals", { approver: "a", body: "b", signature: "c" }]]) {
    assert.equal((await other(method, `/gw/machines/${a.id}${p}`, body)).json.code, "NOT_FOUND", `${method} ${p}`);
    assert.equal((await asker(gw)(method, `/gw/machines/${a.id}${p}`, body)).status, 401, `${method} ${p} without a cookie`);
  }
  assert.equal((await as("DELETE", `/gw/machines/${a.id}`, {})).status, 200);
  const gone = await a.session();
  assert.deepEqual([gone, sessionMeans(gone, { id: a.id }).key], [{ id: a.id, state: "removed" }, "delete"]);
  assert.equal((await a.wish("start", { stopId: "x" })).status, 404, "removed is removed");
  assert.equal((await b.wish("disconnect")).status, 200);
  assert.deepEqual([(await b.wish("disconnect")).status, (await b.wish("start", { stopId: "x" })).status], [200, 404], "again after a lost answer, but nothing else");
  assert.equal((await b.session()).state, "removed");
  assert.deepEqual((await as("GET", "/gw/machines")).json.machines.map((m) => m.name), ["C"]);
  // Its name is free again, its key is not.
  const p = (await as("POST", "/gw/machines/pairings", {})).json;
  assert.equal((await a.ask("POST", "/gw/machine/pair", pair({ name: "A", pairing: p.pairing, secret: p.secret, publicKey: a.key.publicKey }))).json.code, "KEY_USED");
  assert.equal((await a.ask("POST", "/gw/machine/pair", pair({ name: "A", pairing: p.pairing, secret: p.secret, publicKey: newKey().publicKey }))).json.name, "A");
  // Locked: stopped. Deleted: removed, and no name is left behind.
  await admin("PATCH", `/gw/admin/users/${gw.ada.id}`, { locked: true });
  assert.equal((await c.session()).state, "stopped");
  assert.equal((await admin("DELETE", `/gw/admin/users/${gw.ada.id}`)).status, 200);
  assert.equal((await c.session()).state, "removed");
  const db = new DatabaseSync(path.join(gw.data, "gateway.db"), { readOnly: true, timeout: 5000 });
  try { assert.deepEqual(db.prepare("SELECT DISTINCT user_id, name, platform FROM machines").all().map((r) => ({ ...r })), [{ user_id: "", name: "", platform: "{}" }]); } finally { db.close(); }
}));

test("name and number of chats: checked, once per name, against the state somebody saw", () => withGateway(async ({ gw, as }) => {
  const m = await pairedMachine(gw, as, { name: "A" });
  await pairedMachine(gw, as, { name: "B" });
  const patch = (body) => as("PATCH", `/gw/machines/${m.id}`, body);
  assert.deepEqual([(await patch({ rev: 1, name: "b" })).json.code, (await patch({ rev: 1, name: " \n" })).status, (await patch({ rev: 1, maxChats: 9 })).status, (await patch({ maxChats: 1 })).status, (await patch({ rev: 1, state: "ok" })).status], ["NAME", 400, 400, 400, 400]);
  assert.deepEqual((({ name, maxChats, rev }) => [name, maxChats, rev])((await patch({ rev: 1, name: "a", maxChats: 3 })).json.machine), ["a", 3, 2]);
  assert.equal((await patch({ rev: 1, name: "x" })).json.code, "REV");
  assert.deepEqual((({ name, maxChats, rev }) => [name, maxChats, rev])(await m.session()), ["a", 3, 2]);
  for (let i = 2; i < LIMITS.machines; i++) await pairedMachine(gw, as);
  assert.equal((await as("POST", "/gw/machines/pairings", {})).json.code, "FULL");
}));

test("the log of a machine is only appended to: one that was cut or written anew is told from one that went on", () => withGateway(async ({ gw, as }) => {
  const m = await pairedMachine(gw, as);
  const at = async (count, head) => { const { log } = await m.session({ log: { count, head } }); return [log && [log.count, log.head], (await as("GET", "/gw/machines")).json.machines[0].log.brokenAt !== null]; };
  assert.deepEqual(await at(3, "three"), [null, false]);
  assert.deepEqual(await at(3, "three"), [[3, "three"], false], "the answer names what stood here before");
  assert.deepEqual(await at(5, "five"), [[3, "three"], false]);
  assert.deepEqual(await at(5, "other"), [[5, "five"], true]);
  assert.deepEqual(await at(9, "nine"), [[5, "other"], true], "it stays said");
}));

test("a log written anew and made longer looks here like one that went on; the machine compares it with what the answer names, and what it finds is kept", () => withGateway(async ({ gw, as }) => {
  const m = await pairedMachine(gw, as, { name: "A" }), other = await pairedMachine(gw, as, { name: "B" });
  const broken = async (n = 0) => (await as("GET", "/gw/machines")).json.machines[n].log.brokenAt !== null;
  await m.session({ log: { count: 100, head: "a-100" } });
  const { log } = await m.session({ log: { count: 101, head: "b-101" } });
  assert.deepEqual([log, await broken()], [{ count: 100, head: "a-100" }, false], "the machine learns what its line 100 was");
  assert.equal((await m.ask("POST", "/gw/machine/session", { ...signed("session", m), live: 0, log: { count: 101, head: "b-101", broke: "yes" } })).status, 400);
  await m.session({ log: { count: 101, head: "b-101", broke: true } });
  assert.equal(await broken(), true, "also when no line came meanwhile");
  await m.session({ log: { count: 102, head: "b-102" } });
  assert.equal(await broken(), true);
  await other.session({ log: { count: 7, head: "a-7" } });
  await other.session({ log: { count: 8, head: "b-8" } });
  await other.session({ log: { count: 9, head: "b-9", broke: true } });
  assert.equal(await broken(1), true, "and when lines came");
}));

test("the container is told: the whole list after every change and when it is there anew; a wish at the same moment is not lost, and no client gets there", () => withGateway(async ({ gw, as, known }) => {
  const m = await pairedMachine(gw, as);
  await known.until((list) => list.length === 1 && list[0].name === "Desk" && list[0].state === "ok");
  await Promise.all([as("POST", `/gw/machines/${m.id}/stop`, {}), as("PUT", `/gw/machines/${m.id}/grants`, { rev: 1, grants: [SHOP] })]);
  await known.until((list) => list[0].state === "stopped" && list[0].grants.length === 1);
  m.confirmed = known.last()[0].grants.map((g) => g.grant);
  await m.session();
  await known.until((list) => list[0].grants[0].confirmed === true);
  // Whoever starts anew, the container or the gateway: when the container's event stream stands, it is told. The first gateway tells nothing any more.
  await gw.drain();
  const before = known.count();
  gw.listed([`cbase-u-${gw.ada.id}`]); // it finds the container running and listens to it
  await gw.start();
  await known.after(before);
  assert.equal(known.last()[0].id, m.id);
  await as("DELETE", `/gw/machines/${m.id}`, {});
  await known.until((list) => list.length === 1 && list[0].state === "removed" && list[0].grants.length === 0);
  const seen = known.count();
  for (const p of ["/api/machines/known", "/api//machines/known", "/api/machines/%6bnown", "/api/machines/channel", "/api/x/../machines/known"]) assert.equal((await as("PUT", p, { machines: [] })).status, 404, p);
  assert.equal(known.count(), seen);
}));

test("a list the container did not take is said again until it does", () => withGateway(async ({ gw, as, known }) => {
  const m = await pairedMachine(gw, as);
  await known.until((list) => list.length === 1);
  const takes = gw.echo.answer;
  let refused = 0;
  gw.echo.answer = (req, res) => { if (req.method !== "PUT" || refused === 2) return takes(req, res); refused++; req.resume(); res.writeHead(500).end(); return true; };
  await as("DELETE", `/gw/machines/${m.id}`, {});
  await known.until((list) => list[0].state === "removed");
  assert.equal(refused, 2);
}));

test("a new machine is told to the phones of the user, in their language, and its name stays a name", () => {
  const en = machineConnected({ id: "abcd1234", name: "Desk" }, "en"), de = machineConnected({ id: "abcd1234", name: "$& {name}" }, "de-DE");
  const [title, body] = ["New machine connected", Object.keys(DE).find((k) => k.includes("belongs to your account"))];
  assert.deepEqual([en.title, en.body, en.data.kind], [title, body.replace("{name}", "Desk"), "machine"]);
  assert.deepEqual([de.title, de.body], [DE[title], DE[body].split("{name}").join("$& {name}")]);
  assert.notEqual(de.title, en.title);
});

test("package and installer: the one for the system of the machine; without one the terminal is told so and nothing happens", () => withGateway(async ({ gw, as, packages }) => {
  const ask = asker(gw);
  const run = () => ask("GET", "/gw/machine/install").then((r) => { const file = path.join(gw.tmp, "install.sh"); fs.writeFileSync(file, r.text); try { return { code: 0, out: execFileSync("/bin/sh", [file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) }; } catch (e) { return { code: e.status, out: e.stderr }; } });
  const none = await run();
  assert.deepEqual([none.code, none.out.includes(gw.base)], [1, true]);
  const m = await pairedMachine(gw, as);
  const bytes = crypto.randomBytes(300_000), sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  fs.mkdirSync(packages);
  fs.writeFileSync(path.join(packages, "testos-arm64.tar.gz"), bytes);
  fs.writeFileSync(path.join(packages, "testos-arm64.json"), JSON.stringify({ version: "1.2.3", sha256, size: bytes.length }));
  fs.writeFileSync(path.join(packages, "testos-x64.json"), JSON.stringify({ version: "1.2.3", sha256, size: 7 })); // half laid down
  fs.writeFileSync(path.join(packages, "install.sh"), '#!/bin/sh\nmain() { echo "$CBASE_SERVER|$CBASE_PACKAGES"; }\nmain\n');
  assert.deepEqual([(await m.session()).package, (await as("GET", "/gw/machines")).json.packages], [{ version: "1.2.3", sha256 }, ["testos-arm64"]]);
  assert.deepEqual((await as("GET", "/gw/machines")).json.offers, [{ target: "testos-arm64", version: "1.2.3", sha256, size: bytes.length }], "what the desktop app shows before it loads one");
  const got = Buffer.from(await (await fetch(`${gw.base}/gw/machine/package/${sha256}`)).arrayBuffer());
  assert.equal(crypto.createHash("sha256").update(got).digest("hex"), sha256);
  for (const p of ["0".repeat(64), "..%2f..%2fgateway.db", "testos-arm64"]) assert.equal((await ask("GET", `/gw/machine/package/${p}`)).status, 404, p);
  assert.deepEqual(await run(), { code: 0, out: `${gw.base}|testos-arm64 1.2.3 ${sha256} ${bytes.length}\n` });
  // Whatever stands in Host, no line of the script is written by the caller.
  assert.equal((await gw.raw("GET /gw/machine/install HTTP/1.1\r\nHost: a';id;'\r\nConnection: close\r\n\r\n")).includes("id;"), false);
}));

/** The database of a gateway in this process, for what no request shows: `run({ users, uid })`. */
async function withDatabase(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "gw-machines-"));
  const users = await import("./users.js");
  try { users.initUsers(dir); await run({ users, uid: users.createUser({ username: "ada", password: PASSWORD }).id }); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test("a sleeping container is woken for a machine on which something runs, not for one that only asks", () => withDatabase(async ({ uid }) => {
  const key = newKey(), woken = [];
  const p = store.openPairing({ uid });
  const { id } = store.pair({ pairing: p.pairing, secret: p.secret, name: "Desk", platform: PLATFORM, version: "", publicKey: key.publicKey, isActive: () => true, sessionStands: () => true });
  const routes = machineRoutes({
    send: (res, status, body) => { res.answer = body; }, readBody: async (req) => req.body, isActive: () => true, nameOf: () => "ada", runningPort: async () => null,
    wake: (user) => woken.push(user), packages: { forPlatform: () => null },
  });
  for (const [live, expected] of [[0, []], [1, [uid]]]) {
    const res = {};
    await routes.handleMachine({ method: "POST", headers: {}, body: { ...signed("session", { id, key }), live } }, res, new URL("http://gateway/gw/machine/session"));
    assert.deepEqual([res.answer.ready, woken], [false, expected]);
  }
}));

test("the pauses before a list is said again grow to a minute; one for whom nothing seemed to run is told by the minute tick", () => withDatabase(async ({ uid }) => {
  const { pairing, secret } = store.openPairing({ uid });
  store.pair({ pairing, secret, name: "Desk", platform: PLATFORM, version: "", publicKey: newKey().publicKey, isActive: () => true, sessionStands: () => true });
  let port = null, asked = 0, next = null;
  const waits = [], error = console.error, said = [];
  const heard = () => new Promise((r) => { next = r; });
  const gone = net.createServer();
  await new Promise((r) => gone.listen(0, "127.0.0.1", r));
  const nobody = gone.address().port;
  await new Promise((r) => gone.close(r));
  const routes = machineRoutes({ runningPort: async () => { asked++; if (port === null) queueMicrotask(() => next()); return port; }, after: (ms, fn) => { waits.push(ms); next({ fn }); return () => {}; } });
  console.error = (line) => said.push(line);
  try {
    let t = heard();
    routes.changed(uid);
    await t;
    await new Promise((r) => { setImmediate(r); });
    routes.remind(["somebody-else"]);
    assert.deepEqual([asked, waits], [1, []], "asleep: nothing waits by the clock");
    port = nobody;
    t = heard();
    routes.remind([uid]);
    for (let i = 0; i < 8; i++) { const { fn } = await t; routes.remind([uid]); t = heard(); if (i < 7) fn(); }
    assert.deepEqual([waits, asked, said.length], [[1000, 2000, 4000, 8000, 16_000, 32_000, 60_000, 60_000], 9, 1]);
  } finally { console.error = error; }
}));

test("one user cannot take the pairings of all: a session has one by click at a time, and the codes nobody has confirmed are counted apart", () => withDatabase(async ({ uid }) => {
  const now = 1_800_000_000_000, key = newKey();
  const go = (p) => store.pair({ pairing: p.pairing, secret: p.secret, name: "Desk", platform: PLATFORM, version: "", publicKey: key.publicKey, isActive: () => true, sessionStands: () => true, now });
  const first = store.openPairing({ uid, session: "one", now }), beside = store.openPairing({ uid, session: "two", now });
  const code = store.openPairing({ name: "Box", platform: PLATFORM, now });
  store.approvePairing(uid, code.pairing, "one");
  const last = store.openPairing({ uid, session: "one", now });
  assert.equal(go(first).code, "PAIRING_UNKNOWN", "the new one took its place");
  for (const p of [beside, code, last]) assert.equal(go(p).userId, uid);
  assert.equal(store.ownMachine(uid, go(last).id).name, "Desk", "and one that was used still answers");
  store.openPairing({ uid, session: "one", now });
  assert.equal(typeof go(last).id, "string", "also after the next one");
  let codes = 0;
  while (store.openPairing({ name: "Box", platform: PLATFORM, now })) codes++;
  assert.equal(codes, LIMITS.openPairings, "neither the clicks nor a code somebody confirmed took one of them");
  assert.equal(typeof store.openPairing({ uid, session: "three", now }).pairing, "string", "the codes are used up, a click is not");
}));

test("what has run out: a pairing after ten minutes, a signature after seven days, an iPhone the machine never took up; an older database stops everything", () => withDatabase(async ({ users, uid }) => {
  const now = 1_800_000_000_000, key = newKey();
  const p = store.openPairing({ uid, now });
  const go = (at) => store.pair({ pairing: p.pairing, secret: p.secret, name: "Desk", platform: PLATFORM, version: "", publicKey: key.publicKey, isActive: () => true, sessionStands: () => true, now: at });
  assert.equal(go(now + LIMITS.pairingMs).code, "PAIRING_UNKNOWN");
  const { id } = go(now + LIMITS.pairingMs - 1);
  const m = { id, key }, phone = newPhone(m);
  const known = store.addApprover(id, phone.enrol, now).id, never = store.addApprover(id, newPhone(m).enrol, now).id;
  store.reported(id, { version: "", confirmed: [], takenBack: [], approvers: [known], judged: [], stopId: "stop-1", log: null }, now);
  assert.equal(store.addApproval(store.ownMachine(uid, id), phone.approve(known, { what: "start", stopId: "stop-1", at: now }), now), null);
  store.sweepMachines(now + LIMITS.approvalMs);
  assert.deepEqual([store.forTheMachine(id).approvers.map((a) => a.id), store.forTheMachine(id).approvals.length, known !== never], [[known], 1, true]);
  store.sweepMachines(now + LIMITS.approvalMs + 1);
  assert.equal(store.forTheMachine(id).approvals.length, 0);
  assert.equal(store.started(id, "stop-1"), null);
  users.afterRestore();
  assert.equal(store.ownMachine(uid, id).state, "stopped");
  // One that is stopped in it already: the start the machine may still repeat was for a stop from before.
  store.reported(id, { version: "", confirmed: [], takenBack: [], approvers: [known], judged: [], stopId: "stop-2", log: null }, now);
  users.afterRestore();
  assert.equal(store.started(id, "stop-2"), "STOP_OTHER");
}));
