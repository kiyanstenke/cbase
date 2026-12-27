// What this machine takes from a phone and from the server (machine/permissions.js), with real keys. The verdict itself is held by
// approval-vectors.test.mjs; here is what becomes of it: noted, told to the person, never twice.
//
// SABOTAGE (each seen red): the MAC not asked, the code not used up, its time not asked, only the id of a phone compared → "a phone is known only";
// no limit, a missing list read as an empty one → "no more phones"; ids not remembered as used, kind not compared, no notice, an approval judged by
// wishes heard before → "a signed permission"; noted at every delivery, an unknown phone counted as done with → "what does not come"; a second stop
// gets a new id → "the stop"; an unreadable state begins empty → "a state that cannot"; bidi marks let through → "text of the server"; a permission that
// applies before it is written, or what restricts only after → "a full disk"; the length of an id or of a list not asked → "an answer beyond".
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { approvalBody, approverMac } from "../approval.js";
import { Log } from "../log.js";
import { CODE_MS, PHONES, Permissions, isSignIn, phoneCode, plain } from "../permissions.js";
import { State } from "../state.js";

const ID = "machine1";
function phone(name = "Person's iPhone") {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { x, y } = publicKey.export({ format: "jwk" });
  const p = { id: crypto.randomUUID(), name, publicKey: Buffer.concat([Buffer.from([4]), Buffer.from(x, "base64url"), Buffer.from(y, "base64url")]).toString("base64") };
  return {
    ...p, sign: (body) => ({ approver: p.id, body, signature: crypto.sign("sha256", Buffer.from(body), privateKey).toString("base64") }),
    row: (secret, more = {}) => ({ ...p, mac: approverMac(secret, { machine: ID, publicKey: p.publicKey, name }), ...more }),
  };
}
const secretOf = (code) => Buffer.from(code.text.split(":").at(-1), "base64url");
const wish = (more = {}) => ({ grant: crypto.randomUUID(), kind: "project", ref: "project-1", name: "Shop", ...more });

function here(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-"));
  const h = { now: Date.UTC(2026, 0, 1), told: [], dir };
  const open = () => {
    h.state = new State(dir);
    h.log = new Log({ dir: path.join(dir, "logs"), service: dir, now: () => h.now });
    h.p = new Permissions({ state: h.state, log: h.log, notify: (_t, text) => h.told.push(text), now: () => h.now });
  };
  open();
  h.state.set({ id: ID });
  h.again = open; // the service starts anew
  h.meet = (one = phone()) => { const code = h.p.openCode(); h.p.take({ approvers: [...h.state.get().phones, one.row(secretOf(code))] }); return one; };
  h.grants = (some, more = {}) => ({ machine: ID, at: h.now, what: "grants", items: some, ...more });
  h.rows = () => h.state.get().phones;
  try { return run(h); } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test("a phone is known only with the proof that it scanned the code, once, in time", () => here((h) => {
  const [mine, other] = [phone(), phone("Other")];
  const code = h.p.openCode();
  assert.equal(code.text, phoneCode(ID, secretOf(code)));
  assert.equal(secretOf(code).length, 32);
  const secret = secretOf(code);
  for (const bad of [other.row(crypto.randomBytes(32)), other.row(secret, { mac: "" }), other.row(secret, { name: "Changed" }), other.row(secret, { publicKey: mine.publicKey }), { ...other.row(secret), id: 5 }, null]) h.p.take({ approvers: [bad] });
  assert.equal(h.rows().length, 0);
  assert.ok(h.p.codeOpen, "a wrong one does not use the code up");
  assert.equal(h.p.take({ approvers: [mine.row(secret), other.row(secret)] }).changed, true);
  assert.deepEqual(h.rows().map((p) => p.name), [mine.name], "one code, one phone");
  assert.deepEqual(h.told, [`${mine.name} may now approve for this machine.`]);
  const late = h.p.openCode();
  h.now += CODE_MS;
  h.p.take({ approvers: [...h.rows(), other.row(secretOf(late))] });
  assert.equal(h.rows().length, 1, "too late");
  h.p.take({ approvers: [{ ...mine.row(secret), publicKey: other.publicKey }] });
  assert.equal(h.rows().length, 0, "the same id with another key is another phone");
}));

test("no more phones than allowed; one the server removed is gone, a missing list removes nobody", () => here((h) => {
  for (let i = 0; i < PHONES; i++) h.meet();
  assert.throws(() => h.p.openCode(), /knows 5 phones/);
  h.p.take({});
  assert.equal(h.rows().length, PHONES);
  h.p.take({ approvers: h.rows().slice(1) });
  assert.equal(h.rows().length, PHONES - 1);
  h.p.openCode();
}));

test("a signed permission is noted, told, and counts once: not again, not after it went, not after a restart", () => here((h) => {
  const mine = h.meet();
  h.told.length = 0;
  const [shop, team] = [wish(), wish({ kind: "workspace", ref: "ws-1", name: "Team" })];
  const approval = mine.sign(approvalBody(h.grants([shop, team])));
  h.p.take({ approvals: [approval] });
  assert.deepEqual(h.p.confirmed, [], "without the wishes of the server nothing fits");
  assert.equal(h.p.take({ grants: [shop, team], approvals: [approval] }).changed, true);
  assert.deepEqual(h.p.confirmed, [shop.grant, team.grant]);
  assert.deepEqual(h.told, [`Project Shop may now run on this machine, approved on ${mine.name}.`, `Everything in Team may now run on this machine, approved on ${mine.name}.`]);
  assert.equal(h.p.refuses({ projectId: "project-1", workspaceId: "x" }), null);
  assert.equal(h.p.refuses({ projectId: "project-9", workspaceId: "ws-1" }), null);
  assert.notEqual(h.p.refuses({ projectId: "ws-1", workspaceId: "project-1" }), null, "a project is no workspace");
  assert.equal(h.p.take({ grants: [shop, team], approvals: [approval] }).changed, false);
  const later = wish({ ref: "project-3" });
  h.p.take({ grants: [shop, team, later] });
  h.p.take({ approvals: [mine.sign(approvalBody(h.grants([later])))] });
  assert.deepEqual(h.p.confirmed, [shop.grant, team.grant], "an answer that names no wishes confirms none, also not one heard before");
  h.p.takeBack(shop.grant);
  h.p.take({ grants: [shop, team], approvals: [approval] });
  assert.deepEqual(h.p.confirmed, [team.grant], "taken back stays taken back");
  h.p.take({ grants: [shop] });
  h.again();
  h.p.take({ grants: [shop, team], approvals: [approval] });
  assert.deepEqual(h.p.confirmed, [], "nor does the server bring it back");
  assert.equal(h.p.allowHere([team.grant]), 0);
  assert.equal(h.told.length, 2);
}));

test("what does not come from a known phone, for this machine, about this wish, changes nothing", () => here((h) => {
  const mine = h.meet();
  const shop = wish();
  const refused = [
    phone().sign(approvalBody(h.grants([shop]))), mine.sign(approvalBody(h.grants([shop], { machine: "machine2" }))), mine.sign(approvalBody(h.grants([{ ...shop, ref: "project-2" }]))),
    mine.sign(approvalBody(h.grants([{ ...shop, kind: "workspace" }]))), mine.sign(approvalBody(h.grants([shop], { at: h.now - 8 * 86_400_000 }))),
    { ...mine.sign(approvalBody(h.grants([shop]))), body: approvalBody(h.grants([{ ...shop, name: "Other" }])) }, null, "x", {},
  ];
  for (const a of refused) { h.p.take({ grants: [shop], approvals: [a, a] }); assert.deepEqual(h.p.confirmed, [], JSON.stringify(a)); }
  h.p.take({ grants: [shop], approvals: refused.map((a, i) => (a?.body ? { ...a, id: `a${i}` } : a)) });
  assert.deepEqual(h.p.judged, ["a1", "a2", "a3", "a5"], "done with; an unknown phone may still become known, and an old one goes by itself");
  h.p.take({ approvals: [] });
  assert.deepEqual(h.p.judged, []);
  const noted = h.log.last(100).filter((e) => e.event === "refused");
  assert.deepEqual(noted.map((e) => e.reason).sort(), ["machine", "signature"], "handed over again and again, noted once");
}));

test("the stop: lifted only by an approval for exactly this one", () => here((h) => {
  const mine = h.meet();
  const start = (stopId) => mine.sign(approvalBody({ machine: ID, at: h.now, what: "start", stopId }));
  assert.equal(h.p.take({ approvals: [start("any")] }).lifted, false, "nothing is stopped");
  h.p.stopped("cbase");
  const first = h.p.stopId;
  h.p.stopped("here");
  assert.equal(h.p.stopId, first, "stopped is stopped");
  h.again();
  assert.equal(h.p.stopId, first, "it outlives a restart");
  assert.equal(h.p.take({ approvals: [start("other")] }).lifted, false);
  assert.equal(h.p.take({ approvals: [start(first)] }).lifted, true);
  assert.deepEqual([h.p.stopId, h.state.get().starting], [null, first], "the server has to hear which one is over");
  h.p.stopped("here");
  assert.equal(h.p.take({ approvals: [start(first)] }).lifted, false, "the old signature is worth nothing");
  assert.notEqual(h.p.stopId, first);
}));

test("a full disk: what extends does not apply and is made up for later; what restricts holds at once and is written when there is room", () => here((h) => {
  const mine = h.meet();
  h.told.length = 0;
  const [shop, team] = [wish(), wish({ kind: "workspace", ref: "ws-1", name: "Team" })];
  const answer = { grants: [shop, team], approvals: [mine.sign(approvalBody(h.grants([shop])))] };
  h.p.take({ grants: answer.grants });
  const write = fs.writeFileSync;
  const full = (run) => { fs.writeFileSync = () => { throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" }); }; try { assert.throws(run, /ENOSPC/); } finally { fs.writeFileSync = write; } };
  const start = { projectId: "project-1", workspaceId: "x" };
  full(() => h.p.take(answer));
  assert.notEqual(h.p.refuses(start), null, "not written, so it does not apply");
  assert.deepEqual([h.told, h.log.last(9).filter((e) => e.event === "allowed")], [[], []]);
  h.p.take(answer);
  assert.equal(h.p.refuses(start), null);
  assert.deepEqual([h.told.length, h.log.last(9).filter((e) => e.event === "allowed").length], [1, 1], "the same approval again is noted, logged and told");
  full(() => h.p.takeBack(shop.grant));
  assert.notEqual(h.p.refuses(start), null, "taking away holds without a disk");
  full(() => h.p.stopped("here"));
  const { stopId } = h.p;
  assert.ok(stopId && h.state.unsaved);
  full(() => h.p.lift("here"));
  assert.equal(h.p.stopId, stopId, "starting again extends");
  h.state.settle();
  h.again();
  assert.deepEqual([h.p.stopId, h.p.confirmed], [stopId, []]);
}));

test("an answer beyond every measure changes nothing, and takes nothing away", () => here((h) => {
  const shop = wish();
  h.p.take({ grants: [shop] });
  h.p.allowHere([shop.grant]);
  h.p.take({ grants: Array.from({ length: 5_000 }, () => wish()) });
  assert.deepEqual([h.p.confirmed.length, h.p.open.length], [1, 0], "too long a list is none");
  h.p.take({ grants: [shop, wish({ ref: "r".repeat(1_200_000) }), wish({ grant: "a\nb" }), wish({ ref: 5 })] });
  assert.deepEqual([h.p.confirmed, h.p.open], [[shop.grant], []]);
  h.p.take({ grants: [shop, wish({ name: "n".repeat(1_000_000) })] });
  assert.equal(h.p.open[0].name.length, 80);
}));

test("a state that cannot be read is an error, never an empty one", () => here((h) => {
  h.p.stopped("here");
  fs.writeFileSync(path.join(h.dir, "state.json"), "{\"id\":");
  assert.throws(() => new State(h.dir), /cannot be read/);
  fs.writeFileSync(path.join(h.dir, "state.json"), "{}");
  assert.throws(() => new State(h.dir), /not the state of a machine/);
}));

test("text of the server cannot dress up", () => {
  assert.equal(plain("a\u001b[2J\u202eb\nc\u200b"), "a[2Jbc");
  assert.equal(plain(undefined), "");
  assert.equal(isSignIn({ purpose: "terminal", program: "codex", args: ["login", "--device-auth"], env: {}, pty: { cols: 80, rows: 24 } }), true);
  assert.equal(isSignIn({ purpose: "terminal", program: "codex", args: ["login", "--device-auth"], env: {}, pty: null }), false);
  assert.equal(isSignIn({ purpose: "terminal", program: "codex", args: ["login --device-auth"], env: {}, pty: { cols: 80, rows: 24 } }), false);
});
