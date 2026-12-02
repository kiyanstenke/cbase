// Is a browser open in its own window? (src/lib/browser-window-presence.ts) — without a browser.
//
// The finding: with the right chat bar AND the extra window ("Open in its own window") watching the own browser, both sent their
// size, the bar's tall box won, and the extra window showed a portrait browser. Now the window announces itself on a
// BroadcastChannel and the bar shows a note instead of its pane while the window is open.
//
// The promises:
//   (a) the key is what the address asks for: bar and pill addresses of the same browser, in any parameter order, give one key;
//       an address without a browser gives none;
//   (b) the window announces itself at once, again every HEARTBEAT_MS, answers `who`, closes itself on `close` for ITS key only,
//       and says `closed` exactly once at the end;
//   (c) the bar counts a window as open from its `open` until `closed` — or until STALE_MS after its last word (a crashed window
//       does not hide the bar's pane forever), and knows when to look again; foreign messages change nothing;
//   (d) bindings no type error reports: the window page announces, the bar asks and shows the note instead of its pane, and the
//       note's texts have their German pair.
//
// Counter-tests (each sabotage shown red, then restored): `presenceStep` ignoring `closed` => (c) red; `windowOpen` without the
// STALE_MS limit => (c) red ("a silent window turns stale"); `announceWindow` without the interval => (b) red; closing on a
// foreign key => (b) red; the bar rendering its pane while `inWindow` => (d) red.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const repo = path.resolve(webDir, "..");
const tsc = path.join(webDir, "node_modules", "typescript", "bin", "tsc");
const read = (rel) => fs.readFileSync(path.resolve(repo, rel), "utf8");

const out = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-browser-window-presence-"));
execFileSync(process.execPath, [
  tsc, path.join(webDir, "src", "lib", "browser-window-presence.ts"),
  "--outDir", out, "--module", "es2022", "--target", "es2022", "--moduleResolution", "bundler",
], { stdio: "pipe" });
const {
  PRESENCE_CHANNEL, HEARTBEAT_MS, STALE_MS, windowKey, readMessage, presenceStep, windowOpen, nextStale, announceWindow,
} = await import(pathToFileURL(path.join(out, "browser-window-presence.js")).href);

test("(a) the key is what the address asks for", () => {
  assert.equal(windowKey("/browser/?profile=chat-1-agent-a1"), "profile:chat-1-agent-a1");
  assert.equal(windowKey("?profile=chat-1-agent-a1"), "profile:chat-1-agent-a1", "only the query");
  assert.equal(windowKey("/browser/?scope=chat%3Aabc"), "scope:/api/chats/abc");
  assert.equal(windowKey("/browser/?scope=proj%3Ap1&chat=c1"), windowKey("/browser/?chat=c1&scope=proj%3Ap1"), "parameter order");
  assert.notEqual(windowKey("/browser/?scope=proj%3Ap1&chat=c1"), windowKey("/browser/?scope=proj%3Ap1&chat=c2"), "a copy chat is another browser");
  assert.equal(windowKey("/browser/?id=s1"), "id:s1");
  assert.equal(windowKey("/browser/"), null);
  assert.equal(windowKey("/browser/?scope=nonsense"), null);
});

function fakeChannel() {
  const sent = [];
  const listeners = new Set();
  return {
    sent,
    deliver: (data) => { for (const fn of listeners) fn({ data }); },
    postMessage: (m) => sent.push(m),
    addEventListener: (_t, fn) => listeners.add(fn),
    removeEventListener: (_t, fn) => listeners.delete(fn),
    close: () => {},
    listening: () => listeners.size,
  };
}

test("(b) the window announces itself, repeats, answers who, closes on its own key, says closed once", () => {
  const ch = fakeChannel();
  let tick = null, every = 0, stoppedTimer = false, closed = 0;
  const stop = announceWindow(ch, "profile:p", {
    setInterval: (fn, ms) => { tick = fn; every = ms; return 7; },
    clearInterval: (h) => { stoppedTimer = h === 7; },
    onClose: () => { closed += 1; },
  });
  assert.deepEqual(ch.sent, [{ t: "open", key: "profile:p" }], "at once");
  assert.equal(every, HEARTBEAT_MS);
  tick();
  assert.equal(ch.sent.length, 2, "again with the heartbeat");
  ch.deliver({ t: "who" });
  assert.deepEqual(ch.sent.at(-1), { t: "open", key: "profile:p" }, "answers who");
  ch.deliver({ t: "close", key: "profile:other" });
  assert.equal(closed, 0, "another window's close is not ours");
  ch.deliver({ t: "close", key: "profile:p" });
  assert.equal(closed, 1);
  stop(); stop();
  assert.deepEqual(ch.sent.filter((m) => m.t === "closed"), [{ t: "closed", key: "profile:p" }], "closed exactly once");
  assert.equal(stoppedTimer, true);
  assert.equal(ch.listening(), 0);
});

test("(c) the bar: open until closed or stale; foreign messages change nothing", () => {
  let seen = new Map();
  seen = presenceStep(seen, readMessage({ t: "open", key: "scope:/api/chats/a" }), 1000);
  assert.equal(windowOpen(seen, "scope:/api/chats/a", 1000), true);
  assert.equal(windowOpen(seen, "scope:/api/chats/b", 1000), false, "another browser");
  assert.equal(windowOpen(seen, null, 1000), false);
  assert.equal(windowOpen(seen, "scope:/api/chats/a", 1000 + STALE_MS), true, "within STALE_MS");
  assert.equal(windowOpen(seen, "scope:/api/chats/a", 1001 + STALE_MS), false, "a silent window turns stale");
  assert.equal(nextStale(seen, 1000), 1001 + STALE_MS, "the bar looks again right then");
  assert.equal(nextStale(seen, 2000 + STALE_MS), null);
  seen = presenceStep(seen, readMessage({ t: "open", key: "scope:/api/chats/a" }), 4000);
  assert.equal(windowOpen(seen, "scope:/api/chats/a", 4000 + STALE_MS), true, "the heartbeat renews");
  for (const junk of [null, "x", { t: "open" }, { t: "open", key: 3 }, { t: "other", key: "k" }]) {
    assert.equal(readMessage(junk), null, JSON.stringify(junk));
    assert.deepEqual(presenceStep(seen, readMessage(junk), 4100), seen);
  }
  seen = presenceStep(seen, readMessage({ t: "closed", key: "scope:/api/chats/a" }), 4100);
  assert.equal(windowOpen(seen, "scope:/api/chats/a", 4100), false, "closed at once");
  assert.equal(typeof PRESENCE_CHANNEL, "string");
});

test("(d) bindings: the page announces, the bar asks and shows the note instead of its pane, the texts are translated", () => {
  const page = read("web/src/app/browser/page.tsx");
  assert.match(page, /announceWindow\(ch as unknown as Channel, key,/);
  assert.match(page, /windowKey\(window\.location\.search\)/);
  assert.match(page, /addEventListener\("pagehide", bye\)/);
  const bar = read("web/src/components/chat/ChatRightSidebar.tsx");
  assert.match(bar, /postMessage\(\{ t: "who" \}/);
  assert.match(bar, /const inWindow = timeWindow \? windows\.open\(windowKey\(timeWindow\)\) : false;/);
  // The note comes FIRST in the chain that renders the pane: while the window is open no BrowserPane mounts in the bar.
  const chain = bar.slice(bar.indexOf("{inWindow && timeWindow ? ("), bar.indexOf('state.kind === "agent" ? (', bar.indexOf("{inWindow && timeWindow ? (")));
  assert.match(chain, /data-browser-in-window/);
  assert.doesNotMatch(chain, /<BrowserPane/);
  const de = read("web/src/lib/i18n-de.ts");
  for (const k of ["Opened in its own window.", "Show here"]) assert.match(de, new RegExp(`"${k.replace(/\./g, "\\.")}": "`), k);
});
