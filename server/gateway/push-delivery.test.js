// The way to Apple: a request without an answer ends at its deadline, drops the shared connection and is sent once more; what
// finally failed is reported (log, device row, answer) instead of vanishing. The far end is a real HTTP/2 server in this
// process, the deadline is called by the test — nothing here waits for a time.
//   (1) a connection that went dead: everything waiting on it arrives over ONE new connection, also a request that has not
//       reached its own deadline yet; the test notification answers
//   (2) nobody answers at all: two attempts, then a result with a reason — in the log and next to the device
//   (3) an answer, also a refusal, is sent once and calls its deadline off
// Counter-tests, each red: no deadline => (1) · without the second attempt => (1) · `session.destroy()` dropped => (1) · the
// device row not written => (2) · a second attempt after every answer but 200 => (3).
//
// Run:  node --test server/gateway/push-delivery.test.js
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter, once } from "node:events";
import fs from "node:fs";
import http2 from "node:http2";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";

import { RIPCORD_MS } from "../backend/test/ripcord.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-push-delivery-"));
const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
fs.writeFileSync(path.join(dir, "key.p8"), privateKey.export({ type: "pkcs8", format: "pem" }));
Object.assign(process.env, { GW_APNS_TEAM_ID: "TEAM", GW_APNS_KEY_ID: "KEY", GW_APNS_KEY_PATH: path.join(dir, "key.p8") });
const push = await import("./push.js");
const users = await import("./users.js");

// Apple's side: `answer(connection, path)` → status, or null = takes the request and stays silent.
let answer = () => 200, connected = 0;
const got = []; // { connection, title }
const seen = new EventEmitter();
const apple = http2.createServer();
const sessions = new Set();
apple.on("session", (s) => { s.number = ++connected; sessions.add(s); s.on("error", () => {}); s.on("close", () => sessions.delete(s)); });
apple.on("stream", (stream, headers) => {
  stream.on("error", () => {});
  let body = "";
  stream.setEncoding("utf8");
  stream.on("data", (c) => { body += c; });
  stream.on("end", () => {
    got.push({ connection: stream.session.number, title: JSON.parse(body).aps.alert.title });
    const status = answer(stream.session.number, headers[":path"]);
    if (status) { stream.respond({ ":status": status }); stream.end(status === 200 ? "" : JSON.stringify({ reason: "BadCollapseId" })); }
    seen.emit("request");
  });
});
const arrived = async (n) => { while (got.length < n) await once(seen, "request"); };

// The deadlines still running: `call()` lets the oldest one run out.
const waiting = [];
const call = () => waiting.shift().fn();

const realConnect = http2.connect;
let user;
const realError = console.error;
let log = [];
before(async () => {
  await new Promise((r) => apple.listen(0, "127.0.0.1", r));
  http2.connect = () => realConnect(`http://127.0.0.1:${apple.address().port}`);
  push.setPushDeadline((ms, fn) => {
    const own = { ms, fn };
    waiting.push(own);
    return () => { const i = waiting.indexOf(own); if (i >= 0) waiting.splice(i, 1); };
  });
  users.initUsers(dir);
  user = users.createUser({ username: "push-probe", password: "placeholder-1" }).id;
  users.upsertPushDevice(user, { installationId: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", token: "a".repeat(64), environment: "production", locale: "en" });
  console.error = (...a) => { log.push(a.join(" ")); };
});
after(() => {
  console.error = realError;
  http2.connect = realConnect;
  push.setPushDeadline(null);
  for (const s of sessions) s.destroy();
  apple.close();
  fs.rmSync(dir, { recursive: true, force: true });
});
const run = (title) => push.dispatchPush(user, { type: "run", running: false, answered: true, chatId: title, title });
const device = () => users.listPushDevices(user)[0];

test("(1) a dead connection: everything on it arrives over one new connection", { timeout: RIPCORD_MS }, async () => {
  assert.equal((await run("first"))[0].ok, true);
  const old = connected;
  answer = (connection) => (connection === old ? null : 200); // from here on the old connection is dead
  got.length = 0;
  const probe = push.sendTestPush(user), late = run("late");
  await arrived(2);
  assert.equal(waiting.length, 2);
  assert.ok(waiting.every((w) => w.ms === push.PUSH_ANSWER_MS));
  call(); // only the first deadline runs out
  assert.equal((await probe).devices[0].ok, true);
  assert.equal((await late)[0].ok, true);
  assert.equal(connected, old + 1, "one new connection for both");
  assert.deepEqual(got.map((g) => [g.connection - old, g.title]).sort(), [[0, "cbase"], [0, "late"], [1, "cbase"], [1, "late"]]);
  assert.equal(waiting.length, 0, "every deadline is called off");
  assert.equal(device().lastStatus, 200);
});

test("(2) no answer twice: given up with a reason, in the log and next to the device", { timeout: RIPCORD_MS }, async () => {
  answer = () => null;
  got.length = 0; log = [];
  const before = connected;
  const result = run("lost");
  await arrived(1);
  call();
  await arrived(2);
  call();
  const [r] = await result;
  assert.deepEqual([r.ok, r.status], [false, 0]);
  assert.match(r.reason, /no answer within 10 s.*twice/);
  assert.equal(got.length, 2, "not a third time");
  assert.ok(connected - before <= 2);
  assert.match(log.join("\n"), /\[push\] APNs Error \(production\): no answer/);
  assert.deepEqual([device().lastStatus, device().lastReason], [0, r.reason]);
});

test("(3) an answer is final: a refusal is not repeated", { timeout: RIPCORD_MS }, async () => {
  answer = () => 400;
  got.length = 0;
  assert.deepEqual((await run("refused")).map((r) => [r.status, r.reason]), [[400, "BadCollapseId"]]);
  assert.equal(got.length, 1);
  assert.equal(waiting.length, 0);
});
