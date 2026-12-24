// A reader of an event stream that takes nothing (runtime/stream-write.js). The incident, measured: a paused connection held 200 MB in
// the server's memory, without a cap, until it broke. Checked with real sockets against the real server; the client stops reading.
// The clock is the module's own (`streamClock`), advanced by the test; the heartbeat round is called (`streamsBeatNow`). Waiting is
// for states only (the socket closed, a byte taken), never for a duration.
//
// COUNTER-TESTS:
//   - writeStream without the check (`stalled` always false) => "takes nothing" and "too far behind" red;
//   - progress not seen (`took` only when nothing waits any more) => "a slow line" red (let go although it reads);
//   - without LOOK_MAX_MS => "a jump of the clock" red;
//   - terminal.js pieceTo without the skip => "terminal" red (the whole output waits for the viewer);
//   - onExit without catchUpViewer => "terminal" red at the end of the output;
//   - a `res.write` in one of the stream files => the guard red.
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { waitForTruthy, withAgentsServer } from "./agent-harness.mjs";
import { broadcast, sse, streams, streamsBeatNow } from "../electron/server/runtime/sse.js";
import { STALL_MS, WAITING_MAX, streamClock } from "../electron/server/runtime/stream-write.js";
import { HEARTBEAT_MS } from "../electron/server/runtime/heartbeat.js";
import { createTerminal, killTerminal, VIEWER_BEHIND } from "../electron/server/terminal.js";

const SERVER = fileURLToPath(new URL("../electron/server/", import.meta.url));

// A raw connection to a stream that reads only when told to.
async function reader(port, url) {
  const s = net.connect({ port, host: "127.0.0.1", highWaterMark: 16 * 1024 });
  const r = { socket: s, text: "", bytes: 0, closed: false };
  s.on("close", () => { r.closed = true; });
  s.on("error", () => { /* close follows */ });
  s.write(`GET ${url} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nAccept: text/event-stream\r\n\r\n`);
  await new Promise((resolve) => s.once("readable", resolve));
  r.take = () => { const b = s.read(); if (b) { r.bytes += b.length; r.text = (r.text + b.toString("latin1")).slice(-400_000); } return b?.length || 0; };
  r.take();
  return r;
}
const EVENT = { type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "x".repeat(4000) } } };
const turn = () => new Promise((r) => setImmediate(r));
// Sends until more than `bytes` wait for the reader (what the kernel takes is gone at once).
async function fill(res, send, bytes) {
  while (res.writableLength <= bytes && !res.destroyed) { for (let i = 0; i < 50; i++) send(); await turn(); }
}

async function withClock(fn) {
  const real = streamClock.now;
  let now = 1000;
  streamClock.now = () => now;
  try { return await fn((ms) => { now += ms; }); } finally { streamClock.now = real; }
}

test("a reader that takes nothing is let go, one on a slow line and one after a jump of the clock are not", async () => {
  await withAgentsServer(async ({ port, chat }) => {
    await withClock(async (advance) => {
      const url = `/api/chats/${chat.id}/stream`;
      const send = () => sse(chat.id, EVENT);
      const only = () => { const l = [...streams.get(chat.id)]; assert.equal(l.length, 1); return l[0]; };

      // Takes nothing: let go after STALL_MS of standstill, not before, and it is out of the list.
      const stuck = await reader(port, url);
      let res = only();
      await fill(res, send, 1024 * 1024);
      const rounds = Math.ceil(STALL_MS / HEARTBEAT_MS);
      for (let i = 1; i <= rounds; i++) {
        assert.equal(res.destroyed, false, `still there after ${((i - 1) * HEARTBEAT_MS) / 1000} s`);
        advance(HEARTBEAT_MS);
        streamsBeatNow();
      }
      assert.equal(res.destroyed, true, "let go");
      await waitForTruthy(() => streams.get(chat.id).size === 0, "out of the list");
      stuck.socket.resume(); // the client notices: what it had received, then the end
      await waitForTruthy(() => stuck.closed, "the client's connection ends");

      // It comes back and learns where the chat stands. A slow line: a piece per heartbeat, for a long time.
      const slow = await reader(port, url);
      assert.match(slow.text, /"subtype":"connected"/);
      res = only();
      await fill(res, send, 4 * 1024 * 1024);
      const left = () => res.writableLength * 1e9 + (res.socket?._handle?.writeQueueSize || 0);
      for (let i = 0; i < 12; i++) {
        const before = left();
        await waitForTruthy(() => { slow.take(); return left() < before; }, "the server sees that something was taken");
        advance(HEARTBEAT_MS);
        streamsBeatNow();
        assert.equal(res.destroyed, false, `reads slowly, ${(i + 1) * HEARTBEAT_MS / 1000} s`);
      }
      assert.ok(res.writableLength > 0, "it was behind all the time");

      // The machine slept or the event loop was blocked: one look, however long it was away, is no standstill.
      advance(10 * STALL_MS);
      streamsBeatNow();
      assert.equal(res.destroyed, false, "a jump of the clock");
      slow.socket.destroy();
      await waitForTruthy(() => streams.get(chat.id).size === 0, "gone");

      // Too far behind: at once, without any time passing.
      const far = await reader(port, url);
      res = only();
      await fill(res, send, WAITING_MAX);
      send();
      assert.equal(res.destroyed, true, "too far behind");
      assert.ok(res.writableLength < WAITING_MAX * 1.5);
      far.socket.destroy();
    });
  });
});

test("the global stream follows the same rule", async () => {
  await withAgentsServer(async ({ port }) => {
    await withClock(async (advance) => {
      const stuck = await reader(port, "/api/events");
      let sent = 0;
      while (sent < 12 * 1024 * 1024) { for (let i = 0; i < 50; i++) { broadcast(EVENT); sent += 4000; } await turn(); }
      for (let i = 0; i <= Math.ceil(STALL_MS / HEARTBEAT_MS); i++) { advance(HEARTBEAT_MS); streamsBeatNow(); }
      broadcast({ type: "test", mark: "STILL-CONNECTED" });
      stuck.socket.on("readable", stuck.take);
      stuck.take();
      await waitForTruthy(() => stuck.closed || stuck.text.includes("STILL-CONNECTED"), "let go, or everything arrived");
      assert.equal(stuck.text.includes("STILL-CONNECTED"), false, "let go");
    });
  });
});

test("terminal: a viewer that falls behind skips to the end of the output instead of being cut", async () => {
  await withAgentsServer(async ({ port }) => {
    // Prints a block after every key, so that both viewers are there; ends after the second one.
    const MB = 24;
    const script = `const block = (last, then) => { let n = 0; const go = () => { while (n < ${MB * 16}) { n++; if (!process.stdout.write("y".repeat(65535) + "\\n")) return process.stdout.once("drain", go); } process.stdout.write(last, then); }; go(); };
      process.stdin.once("data", () => block("ALL-PRINTED", () => process.stdin.once("data", () => block("LAST-LINE", () => process.exit(0)))));`;
    const { id } = createTerminal({ cwd: os.tmpdir(), command: process.execPath, args: ["-e", script] });
    const key = () => fetch(`http://127.0.0.1:${port}/api/terminal/${id}/input`, { method: "POST", headers: { "Content-Type": "application/json", Connection: "close" }, body: JSON.stringify({ data: "\r" }) });
    try {
      const url = `/api/terminal/${id}/stream`;
      const slow = await reader(port, url);
      const quick = await reader(port, url);
      quick.socket.on("readable", quick.take);
      const catchUp = async (what, mark) => {
        slow.bytes = 0;
        slow.socket.on("readable", slow.take);
        slow.take();
        await waitForTruthy(() => mark.test(slow.text) || slow.closed, `the slow one: ${what}`);
        assert.match(slow.text, mark, `${what}: it was not cut and arrives at the end`);
        assert.ok(slow.bytes < MB * 1024 * 1024 / 2, `${what}: it got ${slow.bytes} bytes, not the whole output`);
        assert.match(slow.text, /"replaced":true/, "marked: the client resets");
      };
      await key();
      await waitForTruthy(() => quick.text.includes("ALL-PRINTED"), "all printed");
      await catchUp("after the first block", /ALL-PRINTED/);

      // Behind when the session ends: the end of the output comes before the exit.
      slow.socket.removeListener("readable", slow.take);
      await key();
      await waitForTruthy(() => quick.text.includes("event: exit"), "ended");
      await catchUp("after the end", /event: exit/);
      assert.match(slow.text, /LAST-LINE[^]*event: exit/);
      slow.socket.destroy(); quick.socket.destroy();
    } finally { killTerminal(id); }
  });
});

test("guard: whoever answers with an event stream writes through writeStream", () => {
  const files = fs.readdirSync(SERVER, { recursive: true }).map(String).filter((f) => f.endsWith(".js") && !f.includes("node_modules"));
  const read = (f) => fs.readFileSync(path.join(SERVER, f), "utf8");
  const answers = files.filter((f) => /writeHead\(200, \{ "Content-Type": "text\/event-stream"/.test(read(f)));
  assert.deepEqual(answers.sort(), ["chats/routes.js", "devtools/routes.js", "runtime/sse.js"]);
  for (const f of [...answers, "terminal.js", "debug.js"]) {
    assert.deepEqual(read(f).split("\n").filter((l) => /\b(?:res|r|sub)\.write\(/.test(l)), [], `${f}: an own write to a stream`);
  }
  assert.ok(VIEWER_BEHIND < WAITING_MAX, "a terminal viewer skips long before it would be let go");
});
