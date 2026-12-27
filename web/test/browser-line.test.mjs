// The line of the streamed browser (the real BrowserPane, a socket and a clock of the test):
//   (1) pongs keep it: nothing is said, no second connection
//   (2) a line that breaks without a close: after three pings without a word the pane says so and connects again, with growing pauses;
//       the words go with the "hello" of the new connection, and a late close of the old socket opens no third one
//   (3) a connection that hangs before it opens is given up the same way
//   (4) giving up is seen: the user's browser asks for its session anew and shows why that failed, a viewer says that the stream ended
//       and connects again on a click
//   (5) while cbase fills a sign-in in (event "locked", or a "hello" that says so) the pane says that instead of "Browser starting …" or an old picture,
//       until the lock is over; a new connection says it anew
// Counter-tests: each sabotage (in memory) is caught by its check.
//
// Run:  node --test web/test/browser-line.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { bench } from "./fixtures/component-bench.mjs";

const PANE = "components/BrowserPane.tsx", DISPLAY = "lib/browser-display.ts", FIELD = "lib/vault/field.ts";
const PING = 5000;

async function open(props, replace) {
  const b = await bench({ entry: 'export { BrowserPane } from "@/components/BrowserPane";', replace });
  const sockets = [], waiting = [], beats = new Set();
  class Socket {
    static CONNECTING = 0; static OPEN = 1; static CLOSING = 2; static CLOSED = 3;
    constructor(url) { this.url = url; this.readyState = 0; this.sent = []; sockets.push(this); }
    send(text) { this.sent.push(JSON.parse(text)); }
    close() { this.readyState = 2; } // the close event is a matter of its own
    say(event, data = {}) { this.onmessage?.({ data: JSON.stringify({ event, data }) }); }
    up(more = {}) { this.readyState = 1; this.onopen?.(); this.say("hello", { ...more, kind: "user", display: { w: 800, h: 600, scale: 1 } }); }
    down() { this.readyState = 3; this.onclose?.(); }
  }
  for (const [k, v] of Object.entries({ WebSocket: Socket, VideoDecoder: class { configure() {} close() {} }, EncodedVideoChunk: class {} })) { globalThis[k] = v; b.w[k] = v; }
  const clock = {
    after: (ms, fn) => { const x = { ms, fn }; waiting.push(x); return () => { const i = waiting.indexOf(x); if (i >= 0) waiting.splice(i, 1); }; },
    every: (ms, fn) => { assert.equal(ms, PING); beats.add(fn); return () => beats.delete(fn); },
  };
  b.render(b.h(b.M.BrowserPane, { clock, ...props }));
  await b.until(() => sockets.length === 1, "the first connection");
  return {
    b, sockets,
    last: () => sockets.at(-1),
    beat: (n = 1) => { for (let i = 0; i < n; i++) for (const f of [...beats]) f(); },
    /** Runs the pause before the next connection and returns its length. */
    pause: () => { assert.equal(waiting.length, 1, "exactly one pause runs"); const x = waiting.shift(); x.fn(); return x.ms; },
    pending: () => waiting.length,
    locked: () => b.doc.querySelector("[data-browser-locked]"),
    lost: () => b.doc.querySelector("[data-browser-lost]"),
    ended: () => b.doc.querySelector("[data-browser-ended]"),
  };
}
const viewer = { browserId: "b1" };

const checks = {
  async pongs(replace) {
    const s = await open(viewer, replace);
    try {
      s.last().up();
      for (let i = 0; i < 12; i++) { s.beat(); s.last().say("pong"); }
      await s.b.settle();
      assert.equal(s.last().sent.filter((m) => m.t === "ping").length, 12);
      assert.ok(!s.lost() && s.sockets.length === 1 && !s.pending(), "an answered line stays");
    } finally { await s.b.close(); }
  },
  async dead(replace) {
    const s = await open(viewer, replace);
    try {
      const old = s.last();
      old.up();
      s.beat(3);
      await s.b.settle();
      assert.ok(!s.lost() && !s.pending(), "three pings are on their way");
      s.beat();
      await s.b.until(s.lost, "the words");
      assert.equal(s.pause(), 250);
      old.down(); // the late close of the dead socket
      assert.equal(s.sockets.length, 2);
      const pauses = [];
      for (let i = 0; i < 3; i++) { s.last().down(); pauses.push(s.pause()); }
      assert.deepEqual(pauses, [500, 1000, 2000]);
      await s.b.settle();
      assert.ok(s.lost(), "still said while it tries");
      s.last().up();
      await s.b.until(() => !s.lost(), "connected again");
      assert.equal(s.sockets.length, 5);
    } finally { await s.b.close(); }
  },
  async hanging(replace) {
    const s = await open(viewer, replace);
    try {
      s.beat(4);
      assert.equal(s.pending(), 1, "a connection that never opens is given up");
      s.pause();
      assert.equal(s.sockets.length, 2);
      s.beat(3);
      assert.equal(s.pending(), 0, "the next connection has its own time to open");
      s.beat();
      assert.equal(s.pending(), 1);
    } finally { await s.b.close(); }
  },
  async viewerGivesUp(replace) {
    const s = await open(viewer, replace);
    try {
      s.last().up();
      s.last().down();
      for (let i = 0; i < 7; i++) { s.pause(); s.last().down(); }
      assert.ok(s.pending(), "seven failures are not the end for a pane that was connected");
      s.pause(); s.last().down();
      await s.b.until(s.ended, "the end is said");
      assert.ok(!s.pending() && !s.lost());
      const n = s.sockets.length;
      s.b.click(s.b.button("Connect again"));
      await s.b.until(() => s.sockets.length === n + 1, "a new connection");
      s.last().up();
      await s.b.until(() => !s.ended(), "the picture is back");
    } finally { await s.b.close(); }
  },
  async locked(replace) {
    const s = await open(viewer, replace);
    const text = () => s.b.doc.body.textContent;
    try {
      s.last().up({ locked: true }); // joined while it is locked
      await s.b.until(s.locked, "said at the start");
      assert.ok(/cbase is signing in here/.test(text()) && /on the card in the chat/.test(text()) && !/Browser starting/.test(text()), text());
      s.last().say("locked", { locked: false });
      await s.b.until(() => !s.locked() && /Browser starting/.test(text()), "over");
      s.last().say("locked", { locked: true }); // while it is watched
      await s.b.until(s.locked, "said in between");
      s.last().down();
      await s.b.until(s.lost, "the line broke");
      s.pause();
      s.last().up(); // it ended meanwhile
      await s.b.until(() => !s.lost(), "connected again");
      assert.ok(!s.locked(), "the lock of the old line");
    } finally { await s.b.close(); }
  },
};

test("(1) pongs keep the line", () => checks.pongs());
test("(2) a line that breaks without a close is noticed, said and connected again", () => checks.dead());
test("(3) a connection that hangs is given up", () => checks.hanging());
test("(4) a viewer that gives up says so and connects again on a click", () => checks.viewerGivesUp());

test("(5) while cbase signs in, the pane says so", () => checks.locked());

test("(4) the user's browser that gives up shows why", async () => {
  const b = await bench({ entry: 'export { BrowserPane } from "@/components/BrowserPane";' });
  const sockets = [], waiting = [];
  class Socket { static OPEN = 1; constructor() { this.readyState = 0; sockets.push(this); } send() {} close() {} }
  for (const [k, v] of Object.entries({ WebSocket: Socket, VideoDecoder: class {}, EncodedVideoChunk: class {} })) { globalThis[k] = v; b.w[k] = v; }
  let answer = () => ({ id: "b1" });
  b.on("POST", /\/browser\/ensure/, () => answer());
  try {
    b.render(b.h(b.M.BrowserPane, { apiBase: "/api/workspaces/w1", clock: { after: (ms, fn) => { waiting.push(fn); return () => {}; }, every: () => () => {} } }));
    await b.until(() => sockets.length === 1, "the first connection");
    answer = () => ({ status: 503, json: { error: "the server is restarting" } });
    for (let i = 0; i < 3; i++) { sockets.at(-1).onclose(); waiting.shift()?.(); }
    await b.until(() => /the server is restarting/.test(b.doc.body.textContent) && b.button("Start browser"), "the reason and the way back");
  } finally { await b.close(); }
});

const SABOTAGE = [
  ["the pong is dropped again", "pongs", { [PANE]: [["        silent = 0; // any word counts", "        // any word counts"]] }],
  ["no watch over the line", "dead", { [PANE]: [["if (silent >= SILENT_PINGS_MAX) { drop(); return; }", ""]] }],
  ["it is not said", "dead", { [PANE]: [["setLost(had); retry", "retry"]] }],
  ["the late close counts too", "dead", { [PANE]: [["ws.onopen = ws.onmessage = ws.onclose = null;", ""]] }],
  ["always the same pause", "dead", { [DISPLAY]: [["250 * 2 ** Math.max(0, attempt)", "250"]] }],
  ["a hanging connection waits for ever", "hanging", { [PANE]: [["if (!wsRef.current) return; // between two connections", "if (wsRef.current?.readyState !== WebSocket.OPEN) return;"]] }],
  ["the new connection starts with the silence of the old one", "hanging", { [PANE]: [["      silent = 0;\n      sizeSent", "      sizeSent"]] }],
  ["the lock at the start is not read", "locked", { [FIELD]: [["{ ...NOTHING_BESIDE, locked: d.locked === true,", "{ ...NOTHING_BESIDE,"]] }],
  ["the lock in between is not read", "locked", { [FIELD]: [['case "locked":', 'case "-":']] }],
  ["beside the lock a start is told", "locked", { [PANE]: [["!shown && !beside.locked && (", "!shown && ("]] }],
  ["a viewer gives up without a word", "viewerGivesUp", { [PANE]: [["gone && fixedId ? (", "false ? ("]] }],
];
for (const [name, check, replace] of SABOTAGE) test(`counter-test: ${name}`, () => assert.rejects(checks[check](replace), (e) => !/anchor not/.test(e.message)));
