// The connection to a machine itself: one that falls silent is given up, and a turn that lives on the server is named to its machine.
//
// SABOTAGE (each seen red):
//   machines/channel.js   `dropSilent` empty, or the beat not begun → "a machine that says nothing …"; "ping" out of the signs of life → "its ping …"
//   machines/channel.js   `turns` out of the welcome, or `turnWorks` that only notes it → "a turn that lives here …"
import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";
import { WebSocket } from "ws";
import { attachMachines, machineOnline, onArrival, onDeparture, turnWorks } from "../electron/server/machines/channel.js";
import { LIMITS } from "../electron/server/machines/protocol.js";
import { withServer } from "./server-harness.mjs";

const HELLO = { t: "hello", v: 1, version: "1", platform: { os: "linux", arch: "x64", name: "Linux" }, paths: "posix", can: [], roots: { copies: "/c", chats: "/h", tmp: "/t" }, confirmed: [], checks: {}, boot: null, procs: [] };
const once = (on, id) => new Promise((r) => { const off = on((x) => { if (x === id) { off(); r(); } }); });

/** `run({ connect, look })`: machines that say only what they are told, and the clock of the server in the hand of the test. */
const withLink = (run) => withServer(async () => {
  const server = http.createServer();
  const beats = new Set();
  const detach = attachMachines(server, { beat: (fn) => { beats.add(fn); return () => beats.delete(fn); } });
  await new Promise((r) => { server.listen(0, "127.0.0.1", r); });
  const open = [];
  const connect = async (id) => {
    const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/api/machines/channel`, { headers: { "x-cbase-machine": id } });
    open.push(ws);
    const frames = [], waiting = new Set();
    ws.on("message", (raw) => { frames.push(JSON.parse(String(raw))); for (const look of [...waiting]) look(); });
    const closed = new Promise((r) => { ws.once("close", r); });
    ws.on("error", () => {});
    await new Promise((r) => { ws.once("open", r); });
    const frame = (is) => new Promise((r) => { const look = () => { const f = frames.find(is); if (f) { waiting.delete(look); r(f); } }; waiting.add(look); look(); });
    const arrived = once(onArrival, id);
    ws.send(JSON.stringify(HELLO));
    await arrived;
    return { ws, closed, frame, welcome: await frame((f) => f.t === "welcome") };
  };
  try { await run({ connect, look: (now) => { assert.equal(beats.size, 1); for (const fn of beats) fn(now); } }); } finally {
    for (const ws of open) ws.terminate();
    detach();
    assert.equal(beats.size, 0, "nothing looks after it any more");
    await new Promise((r) => { server.close(r); });
  }
});

test("a machine that says nothing for too long is not connected any more; its ping is a word", () => withLink(async ({ connect, look }) => {
  const [silent, alive] = [await connect("silent01"), await connect("alive001")];
  const began = Date.now();
  await new Promise((r) => { const later = () => (Date.now() > began ? r() : setImmediate(later)); later(); });
  const pinged = Date.now();
  await new Promise((r) => { alive.ws.once("pong", r); alive.ws.ping(); });
  look(began);
  assert.deepEqual([machineOnline("silent01"), machineOnline("alive001")], [true, true]);
  const gone = once(onDeparture, "silent01");
  look(pinged + LIMITS.goneAfterMs);
  await Promise.all([gone, silent.closed]);
  assert.deepEqual([machineOnline("silent01"), machineOnline("alive001")], [false, true]);
}));

test("a turn that lives here is named to the machine it works on, at once and with every welcome, until it is over", () => withLink(async ({ connect }) => {
  turnWorks("alive001", "turn-0", true); // before it was ever here
  const first = await connect("alive001");
  assert.deepEqual(first.welcome.turns, ["turn-0"]);
  turnWorks("alive001", "turn-1", true);
  turnWorks("alive001", "turn-0", false);
  assert.deepEqual(await first.frame((f) => f.t === "turn" && f.id === "turn-0"), { t: "turn", id: "turn-0", on: false });
  assert.deepEqual(await first.frame((f) => f.t === "turn" && f.id === "turn-1"), { t: "turn", id: "turn-1", on: true });
  const gone = once(onDeparture, "alive001");
  first.ws.terminate();
  await gone;
  assert.deepEqual((await connect("alive001")).welcome.turns, ["turn-1"]);
}));
