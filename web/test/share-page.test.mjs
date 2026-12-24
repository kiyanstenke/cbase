// The page of a public file link (web/src/share-app/): what it does while it is open.
//   (1) news.ts: what the gateway's answer means — nothing new, a new text, the same text written again, the link gone, a password needed,
//       no usable answer; a video in use is not swapped;
//   (2) newsAsker: one question at a time, none while the tab is hidden, a failed one changes nothing, the next one asks about the state
//       that is shown;
//   (3) keep-place.ts: the block at the top of the surface keeps its place over a redraw, also when heights come later, until the reader
//       moves;
//   (5) unlock.ts: a password refused only because another is being checked is sent again by itself, a few times; the brake's wait is not;
//   (6) the real page: an address with a `#…` that is no valid one opens like any other;
//   (4) the seams in main.tsx and the owner's panel, read as text.
// Counter-tests: each sabotage (one spot changed) is caught.
//
// Run:  node --test web/test/share-page.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { bench } from "./fixtures/component-bench.mjs";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (...p) => fs.readFileSync(path.join(web, "src", ...p), "utf8");
const ts = createRequire(path.join(web, "package.json"))("typescript");
const load = (source) => import(`data:text/javascript,${encodeURIComponent(ts.transpileModule(source, { compilerOptions: { module: "es2022", target: "es2022" } }).outputText)}`);

const A = { name: "a.md", path: "a.md", text: "one", truncated: false, expiresAt: null, version: "1" };
const V = { ...A, name: "v.mp4", path: "v.mp4", text: null };

function newsMeans({ readNews }) {
  assert.deepEqual(readNews(200, { unchanged: true }, A, false), { step: "keep" });
  assert.deepEqual(readNews(200, { ...A, text: "two", version: "2" }, A, false), { step: "draw", shared: { ...A, text: "two", version: "2" } });
  assert.deepEqual(readNews(200, { ...A, version: "2" }, A, false), { step: "keep", version: "2" }, "written again with the same text");
  assert.equal(readNews(200, { ...V, version: "2" }, V, false).step, "draw", "a picture has no text to compare");
  assert.deepEqual(readNews(200, { ...V, version: "2" }, V, true), { step: "keep" }, "a video in use stays, and is asked about again");
  assert.equal(readNews(200, A, null, false).step, "draw", "back again");
  assert.equal(readNews(404, { error: "gone" }, A, true).step, "ended");
  assert.equal(readNews(401, { error: "password" }, A, true).step, "password");
  for (const [status, body] of [[502, { error: "unavailable" }], [429, { error: "too many requests" }], [524, null], [500, { ...A, text: "?", version: "9" }], [200, null], [200, {}]]) {
    assert.deepEqual(readNews(status, body, A, false), { step: "keep" }, `${status} ${JSON.stringify(body)}`);
  }
}

async function askerAsks({ newsAsker }) {
  let visible = false, answer = null;
  const asked = [], steps = [];
  const ask = newsAsker({ shown: A, visible: () => visible, playing: () => false, onStep: (s) => steps.push(s.step), ask: (v) => { asked.push(v); return new Promise((ok, no) => { answer = { ok, no }; }); } });
  void ask(); // it asks at once or not at all
  assert.deepEqual(asked, [], "asked while hidden");
  visible = true;
  const one = ask();
  void ask();
  assert.deepEqual(asked, ["1"], "a second question before the first is answered");
  answer.no(new Error("offline"));
  await one;
  assert.deepEqual(steps, [], "no network changes nothing");
  const step = async (status, body) => { const p = ask(); answer.ok({ status, body }); await p; };
  await step(200, { ...A, version: "2" });
  await step(200, { ...A, text: "two", version: "3" });
  await step(404, { error: "gone" });
  await step(200, { ...A, version: "4" });
  await step(200, { unchanged: true });
  assert.deepEqual(asked, ["1", "1", "2", "3", "none", "4"]);
  assert.deepEqual(steps, ["draw", "ended", "draw"]);
}

/** A surface of blocks with heights (jsdom has no layout): each block lies below the ones before it, moved up by the scroll. */
function surfaceOf() {
  const { window } = new JSDOM("<div id=s></div>");
  globalThis.window = window;
  const s = window.document.getElementById("s");
  const heights = new Map();
  const draw = (blocks) => { // [text, height]
    s.innerHTML = "";
    for (const [text, h] of blocks) { const p = window.document.createElement("p"); p.dataset.line = "0"; p.textContent = text; heights.set(p, h); s.appendChild(p); }
  };
  const top = (el) => { let y = -s.scrollTop; for (const b of s.children) { if (b === el) return y; y += heights.get(b); } return 0; };
  window.HTMLElement.prototype.getBoundingClientRect = function () { return { top: this === s ? 0 : top(this) }; };
  Object.defineProperty(window.HTMLElement.prototype, "offsetHeight", { get() { return heights.get(this) ?? 0; } });
  return { s, draw, window, grow: (i, h) => heights.set(s.children[i], h), topOf: (text) => top([...s.children].find((b) => b.textContent === text)) };
}

function placeStays({ placeKeeper }) {
  const text = (...names) => names.map((n) => [n, 100]);
  const f = surfaceOf();
  const place = placeKeeper();
  place.surface(f.s);
  f.draw(text("a", "b", "c", "d"));
  f.s.scrollTop = 230; // 30 px into "c"
  place.note();
  f.draw([["new", 70], ...text("a", "b", "c", "d")]);
  place.drawn();
  assert.equal(f.topOf("c"), -30, "a paragraph added above");
  f.grow(0, 170); // a diagram above gets its height
  place.drawn();
  assert.equal(f.topOf("c"), -30, "a height that comes later");
  f.grow(0, 190);
  f.s.children[0].dispatchEvent(new f.window.Event("load"));
  assert.equal(f.topOf("c"), -30, "a picture above has loaded");
  f.window.dispatchEvent(new f.window.Event("wheel"));
  f.s.scrollTop += 5;
  f.grow(0, 250);
  place.drawn();
  assert.notEqual(f.topOf("c"), -30, "pulled back after the reader moved");
  // The block itself is gone: its neighbour holds.
  f.draw(text("a", "b", "c", "d"));
  f.s.scrollTop = 230;
  place.note();
  f.draw(text("x", "y", "a", "b", "d"));
  place.drawn();
  assert.equal(f.topOf("d"), 70);
  // At the very top the reader sees what is new there.
  f.s.scrollTop = 0;
  place.note();
  f.draw(text("first", "a", "b"));
  place.drawn();
  assert.equal(f.s.scrollTop, 0);
}

async function unlockWaits({ unlock }) {
  const run = async (...answers) => {
    const waits = [];
    let sent = 0;
    const result = await unlock(async () => { const a = answers[Math.min(sent, answers.length - 1)]; sent += 1; assert.ok(sent < 50, "never gives up"); return a; }, async (s) => { waits.push(s); });
    return { result, sent, waits };
  };
  const busy = { status: 429, retryAfter: 1 };
  assert.deepEqual(await run(busy, busy, { status: 200 }), { result: "open", sent: 3, waits: [1, 1] }, "nobody has to click again");
  assert.deepEqual(await run(busy, { status: 401 }), { result: "wrong", sent: 2, waits: [1] });
  assert.deepEqual(await run(busy), { result: { waitSeconds: 1 }, sent: 6, waits: [1, 1, 1, 1, 1] }, "it ends");
  assert.deepEqual(await run({ status: 429, retryAfter: 240 }), { result: { waitSeconds: 240 }, sent: 1, waits: [] }, "a lock is said at once");
  assert.deepEqual(await run({ status: 429 }), { result: { waitSeconds: 60 }, sent: 1, waits: [] });
  assert.deepEqual(await run({ status: 401 }), { result: "wrong", sent: 1, waits: [] });
  assert.equal((await run({ status: 404 })).result, "open");
  assert.equal((await run({ status: 502 })).result, "failed");
}

function seams({ main, panel, settings, build }) {
  assert.match(main, /window\.setInterval\(now, ASK_MS\)/, "a calm interval");
  assert.match(main, /document\.addEventListener\("visibilitychange", now\)/, "the tab comes into view");
  assert.match(main, /window\.addEventListener\("focus", now\)/, "the window gets the focus");
  assert.match(main, /visible: \(\) => document\.visibilityState === "visible"/);
  assert.match(main, /surfaceRef=\{place\.surface\} onDrawn=\{place\.drawn\}/, "the reader's place");
  assert.match(main, /embedded\.error === "password" \? <Unlock \/> : <App \/>/, "the form instead of the file");
  assert.match(main, /await unlock\(async \(\) => \{\n\s*const r = await fetch\(`\$\{base\}\/unlock`/, "the form asks through unlock.ts");
  assert.match(main, /type="password" name="password" autoComplete="current-password"/, "the password manager knows the field");
  assert.match(main, /name="username" autoComplete="username" value=\{`link-/, "and keeps links apart");
  // From an opaque origin the browser ignores the link's `download`: the answer has to be an attachment, or the file replaces the page.
  assert.match(main, /href=\{`\$\{address\(shared\.path\)\}&download=1`\} download=/);
  assert.match(main, /viewKind\(shared\.path, shared\.text === null \? "" : "text\/plain"\)/, "a private key named .key is text, once the gateway sent it as text");
  assert.match(main, /t\(shared\.tooBig \? "No preview is available for this file type\." : "This file holds binary data/, "a text that is none says why");
  assert.match(build, /connect-src 'self'; frame-src about: data:;/, "the page's own policy lets it ask");
  assert.match(panel, /createPublicLink\(source, expires, password \|\| null\)/, "the password goes with the new link");
  assert.match(panel, /setPublicLinkPassword\(link\.id, next\)/);
  assert.match(panel, /link\.protected \? \(/);
  assert.match(settings, /l\.protected && <ProtectedMark \/>/);
}

/** The page as the gateway serves it: the file's data in the document, then the program. */
async function opens(hash, replace = {}) {
  const b = await bench({ entry: 'export const open = () => import("@/share-app/main");', replace, url: `http://localhost/s/tok${hash}` });
  try {
    globalThis.CSS ??= { escape: (x) => x }; // jsdom has none
    b.doc.body.innerHTML = `<div id="root"></div><script type="application/json" id="cbase-share">${JSON.stringify({ ...A, text: "# Half\n\ncontent" })}</script>`;
    await b.M.open();
    await b.until(() => /content/.test(b.doc.getElementById("root").textContent), `the file at ${hash}`);
  } finally { await b.close(); }
}

const NEWS = read("share-app", "news.ts"), PLACE = read("share-app", "keep-place.ts"), UNLOCK = read("share-app", "unlock.ts");
const TEXTS = {
  main: read("share-app", "main.tsx"), panel: read("components", "viewer", "SharePanel.tsx"),
  settings: read("components", "settings", "PublicLinksSettings.tsx"), build: fs.readFileSync(path.join(web, "tools", "viewer-app.mjs"), "utf8"),
};
test("(1) what an answer means", async () => newsMeans(await load(NEWS)));
test("(2) when the page asks, and about what", async () => askerAsks(await load(NEWS)));
test("(3) the reading position over a redraw", async () => placeStays(await load(PLACE)));
test("(5) a password that only had to wait its turn", async () => unlockWaits(await load(UNLOCK)));
test("(6) a `#…` that is no valid one does not break the page", async () => {
  for (const hash of ["", "#half", "#50%"]) await opens(hash);
  await assert.rejects(opens("#50%", { "share-app/main.tsx": [['at.kind === "anchor" ? at.id : null', "decodeURIComponent(location.hash.slice(1)) || null"]] }), /never happened|URI malformed/);
});
test("(4) the seams of the page and the owner's panel", () => seams(TEXTS));

test("counter-tests: each sabotage is caught", async () => {
  const green = [];
  const tried = async (name, source, old, fresh, check) => {
    assert.equal(source.split(old).length, 2, `sabotage anchor once: ${name}`);
    try { await check(source.replace(old, () => fresh)); green.push(name); } catch { /* caught */ }
  };
  const news = async (s) => { const m = await load(s); newsMeans(m); await askerAsks(m); };
  const place = async (s) => placeStays(await load(s));
  await tried("the same text is drawn again", NEWS, "next.text === shown.text", "false", news);
  await tried("a running video is swapped", NEWS, 'if (playing) return { step: "keep" };', "", news);
  await tried("an ended link stays on screen", NEWS, 'if (status === 404) return { step: "ended" };', "", news);
  await tried("an error page empties the screen", NEWS, "status !== 200 || !body", "!body", news);
  await tried("asks while hidden", NEWS, "asking || !d.visible()", "asking", news);
  await tried("two questions at once", NEWS, "asking || !d.visible()", "!d.visible()", news);
  await tried("asks about the old state", NEWS, "version = news.version ?? version;", "", news);
  await tried("no place noted", PLACE, "marks = all.map(", "[] = all.map(", place);
  await tried("the reader is pulled back", PLACE, "const release = () => { held = null; };", "const release = () => {};", place);
  await tried("a late picture shifts the text", PLACE, 'el.addEventListener("load", hold, true);', "", place);
  const turn = async (s) => unlockWaits(await load(s));
  await tried("the visitor has to click again", UNLOCK, "waitSeconds > SHORT || tried >= TRIES", "true", turn);
  await tried("asks for ever", UNLOCK, " || tried >= TRIES", "", turn);
  await tried("knocks at a lock", UNLOCK, "waitSeconds > SHORT || ", "", turn);
  for (const [name, file, old, fresh] of [
    ["no interval", "main", "window.setInterval(now, ASK_MS)", "0"],
    ["the panel forgets the password", "panel", "createPublicLink(source, expires, password || null)", "createPublicLink(source, expires)"],
    ["the page's policy forbids asking", "build", "connect-src 'self'; frame-src about: data:;", "connect-src 'none'; frame-src about: data:;"],
  ]) await tried(name, TEXTS[file], old, fresh, (s) => seams({ ...TEXTS, [file]: s }));
  assert.deepEqual(green, [], "these sabotages stayed green");
});
