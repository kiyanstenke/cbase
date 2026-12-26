// The way to Apple: a request without an answer ends at its deadline, drops the shared connection and is sent once more; what
// finally failed is reported (log, device row, answer) instead of vanishing. The far end is a real HTTP/2 server in this
// process, the deadline is called by the test — nothing here waits for a time.
//   (1) a connection that went dead: everything waiting on it arrives over ONE new connection, also a request that has not
//       reached its own deadline yet; the test notification answers
//   (2) nobody answers at all: two attempts, then a result with a reason — in the log and next to the device
//   (3) an answer, also a refusal, is sent once and calls its deadline off
//   (4) a connection that is refused at once: the second attempt waits a few seconds
//   (5) the deadline runs out by itself (Node's own timer, its clock moved by the test); (6) a device Apple no longer knows goes
//   (7) Apple is told to keep a notification for a device that is offline, the same time on the second attempt; the test one not
//   (8) a notice about an entry of the board brings the entry to the phone
// Counter-tests, each red: no deadline => (1) · without the second attempt => (1) · `session.destroy()` dropped => (1) · the
// device row not written => (2) · a second attempt after every answer but 200 => (3) · no pause => (4) · the real deadline never fires => (5) · `removePushToken`
// dropped => (6) · `apns-expiration` "0" => (7) · `boardEntry` not passed on => (8). What never comes fails
// after a number of turns, not by hanging.
//
// Run:  node --test server/gateway/push-delivery.test.js
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http2 from "node:http2";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-push-delivery-"));
const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
fs.writeFileSync(path.join(dir, "key.p8"), privateKey.export({ type: "pkcs8", format: "pem" }));
Object.assign(process.env, { GW_APNS_TEAM_ID: "TEAM", GW_APNS_KEY_ID: "KEY", GW_APNS_KEY_PATH: path.join(dir, "key.p8") });
const push = await import("./push.js");
const users = await import("./users.js");

// Apple's side: `answer(connection, path)` → status, or null = takes the request and stays silent.
let answer = () => 200, connected = 0;
const got = []; // { connection, title, payload, expiration }
const apple = http2.createServer();
const sessions = new Set();
apple.on("session", (s) => { s.number = ++connected; sessions.add(s); s.on("error", () => {}); s.on("close", () => sessions.delete(s)); });
apple.on("stream", (stream, headers) => {
  stream.on("error", () => {});
  let body = "";
  stream.setEncoding("utf8");
  stream.on("data", (c) => { body += c; });
  stream.on("end", () => {
    const payload = JSON.parse(body);
    got.push({ connection: stream.session.number, title: payload.aps.alert.title, payload, expiration: Number(headers["apns-expiration"]) });
    const status = answer(stream.session.number, headers[":path"]);
    if (status) { stream.respond({ ":status": status }); stream.end(status === 200 ? "" : JSON.stringify({ reason: "BadCollapseId" })); }
  });
});
// What never comes fails by itself, in words: a cap on the turns of the event loop, not a time. The sockets are this process's own.
const until = async (condition, what) => {
  for (let i = 0; i < 50_000; i++) { if (condition()) return; await new Promise((r) => { setImmediate(r); }); }
  assert.fail(`never happened: ${what}`);
};
const arrived = (n) => until(() => got.length >= n, `request ${n} (${got.length} came)`);
const answered = async (promise, what) => {
  let done = false;
  promise.finally(() => { done = true; }).catch(() => {});
  await until(() => done, what);
  return promise;
};

// The deadlines still running: `call()` lets the oldest one run out.
const waiting = [];
const testClock = (ms, fn) => {
  const own = { ms, fn };
  waiting.push(own);
  return () => { const i = waiting.indexOf(own); if (i >= 0) waiting.splice(i, 1); };
};
const call = () => { assert.ok(waiting.length, "a deadline is running"); waiting.shift().fn(); };

const realConnect = http2.connect;
let user;
const realError = console.error;
let log = [];
before(async () => {
  await new Promise((r) => apple.listen(0, "127.0.0.1", r));
  http2.connect = () => realConnect(`http://127.0.0.1:${apple.address().port}`);
  push.setPushDeadline(testClock);
  users.initUsers(dir);
  user = users.createUser({ username: "push-probe", password: "placeholder-1" }).id;
  users.upsertPushDevice(user, { installationId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", token: "a".repeat(64), environment: "production", locale: "en" });
  console.error = (...a) => { log.push(a.join(" ")); };
});
after(() => {
  console.error = realError;
  // Not the real one back: what a failed test left waiting must not reach Apple.
  http2.connect = () => { throw new Error("the test is over"); };
  for (const s of sessions) s.destroy();
  apple.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
const run = (title) => push.dispatchPush(user, { type: "run", running: false, answered: true, chatId: title, title });
const device = () => users.listPushDevices(user)[0];

test("(1) a dead connection: everything on it arrives over one new connection", async () => {
  assert.equal((await answered(run("first"), "the first answer"))[0].ok, true);
  assert.equal(waiting.length, 0, "an answer calls its deadline off");
  const old = connected;
  answer = (connection) => (connection === old ? null : 200); // from here on the old connection is dead
  got.length = 0;
  const probe = push.sendTestPush(user), late = run("late");
  await arrived(2);
  assert.equal(waiting.length, 2);
  assert.ok(waiting.every((w) => w.ms === push.PUSH_ANSWER_MS));
  call(); // only the first deadline runs out
  assert.equal((await answered(probe, "the test notification's second attempt")).devices[0].ok, true);
  assert.equal((await answered(late, "the other request leaves the dead connection too"))[0].ok, true);
  assert.equal(connected, old + 1, "one new connection for both");
  assert.deepEqual(got.map((g) => [g.connection - old, g.title]).sort(), [[0, "cbase"], [0, "late"], [1, "cbase"], [1, "late"]]);
  assert.equal(waiting.length, 0, "every deadline is called off");
  assert.equal(device().lastStatus, 200);
});

test("(2) no answer twice: given up with a reason, in the log and next to the device", async () => {
  answer = () => null;
  got.length = 0; log = [];
  const before = connected;
  const result = run("lost");
  await arrived(1);
  call();
  await arrived(2);
  call();
  const [r] = await answered(result, "giving up");
  assert.deepEqual([r.ok, r.status], [false, 0]);
  assert.match(r.reason, /no answer within 10 s.*twice/);
  assert.equal(got.length, 2, "not a third time");
  assert.ok(connected - before <= 2);
  assert.match(log.join("\n"), /\[push\] APNs Error \(production\): no answer/);
  assert.deepEqual([device().lastStatus, device().lastReason], [0, r.reason]);
});

test("(3) an answer is final: a refusal is not repeated", async () => {
  answer = () => 400;
  got.length = 0;
  assert.deepEqual((await answered(run("refused"), "the refusal")).map((r) => [r.status, r.reason]), [[400, "BadCollapseId"]]);
  assert.equal(got.length, 1);
  assert.equal(waiting.length, 0);
});

test("(4) refused at once: the second attempt waits a few seconds", async () => {
  answer = () => 200;
  got.length = 0;
  for (const s of sessions) s.destroy(); // the next request needs a new connection
  await until(() => !sessions.size, "the old connection gone");
  const connect = http2.connect;
  let refused = 0;
  http2.connect = () => { refused++; return realConnect("http://127.0.0.1:1"); }; // nobody listens there
  try {
    const result = run("back soon");
    await until(() => refused === 1 && waiting.length === 1 && waiting[0].ms === push.PUSH_AGAIN_MS, "the pause after the refusal");
    assert.ok(push.PUSH_AGAIN_MS >= 2_000);
    http2.connect = connect; // the line is back
    call();
    assert.equal((await answered(result, "the second attempt"))[0].ok, true);
    assert.deepEqual([refused, got.map((g) => g.title)], [1, ["back soon"]]);
  } finally { http2.connect = connect; }
});

test("(5) the deadline without a test's clock: it runs out by itself", async (t) => {
  answer = () => null;
  got.length = 0; log = [];
  push.setPushDeadline(null);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const result = run("lost again");
    await arrived(1);
    t.mock.timers.tick(push.PUSH_ANSWER_MS - 1);
    assert.equal(got.length, 1, "not before its time");
    t.mock.timers.tick(1);
    await arrived(2);
    t.mock.timers.tick(push.PUSH_ANSWER_MS);
    assert.equal((await answered(result, "giving up"))[0].ok, false);
  } finally { t.mock.timers.reset(); push.setPushDeadline(testClock); }
});

test("(6) a device Apple no longer knows is removed", async () => {
  answer = () => 410;
  assert.equal((await answered(run("gone"), "the answer"))[0].status, 410);
  assert.deepEqual(users.listPushDevices(user), []);
});

test("(7) a notification is kept for a device that is offline, the test notification is not", async () => {
  users.upsertPushDevice(user, { installationId: "cccccccc-cccc-cccc-cccc-cccccccccccc", token: "c".repeat(64), environment: "production", locale: "en" });
  got.length = 0;
  answer = () => (got.length === 1 ? null : 200); // the first attempt stays without an answer
  const from = Math.floor(Date.now() / 1000);
  const sent = run("kept");
  await arrived(1);
  call();
  assert.equal((await answered(sent, "the second attempt"))[0].ok, true);
  assert.equal(got.length, 2);
  assert.ok(got[0].expiration >= from + push.PUSH_KEEP_S, `expiration ${got[0].expiration} lies ahead`);
  assert.equal(got[1].expiration, got[0].expiration);
  got.length = 0;
  answer = () => 200;
  await answered(push.sendTestPush(user), "the test notification");
  assert.deepEqual(got.map((g) => g.expiration), [0]);
});

test("(8) the phone gets the entry of the board a notice is about, beside its chat", async () => {
  answer = () => 200;
  got.length = 0;
  const notice = { id: 9, kind: "question", title: "For you: T", chatId: "c1", collapseId: "board-3" };
  await answered(push.dispatchPush(user, { type: "notice", notice: { ...notice, boardEntry: "b3" } }), "the notice about an entry");
  await answered(push.dispatchPush(user, { type: "notice", notice }), "the same without one");
  assert.deepEqual(got.map(({ payload: { aps, ...data } }) => [aps["thread-id"], data.chatId, data.kind, data.boardEntry]), [["c1", "c1", "question", "b3"], ["c1", "c1", "question", undefined]]);
});
