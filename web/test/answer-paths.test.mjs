// Project files named in an answer open in the code area at their line.
//   (1) lib/answer-paths.ts, EXECUTED: what is a mention (`path:line` in text, a link with and without a line), what is not (hosts, times,
//       addresses, pages of cbase), and which file of the target it can be; code blocks are not read
//   (2) the REAL ChatPane (fixtures/chat-bench.mjs): in text, inline code and links only a file that is there becomes a button; a path that
//       is outside or missing keeps its label and never is a link; the button opens the tab at the line; a folder is listed once, however
//       many messages name it, and a message that names no file asks nothing
//   (3) a folder that could not be read claims nothing; a file written later becomes a button with the next message that names it
//   (4) only messages on screen ask, three folders at a time; an answer is kept: coming back asks nothing, a missing file is asked for
//       again only while the answer naming it runs, at its end, and on a click into the message; the user's own words ask nothing
// Counter-tests: each sabotage (in memory) is caught by its check.
//
// Run:  node --test web/test/answer-paths.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { cases, down, held, run } from "./fixtures/chat-bench.mjs";
import { bench } from "./fixtures/component-bench.mjs";

const LEAF = "lib/answer-paths.ts", STORE = "components/chat/answerPaths.ts", MD = "components/Markdown.tsx", TABS = "components/chat/chatTabs.ts", ROW = "components/chat/ChatBubbleRow.tsx";

const leaf = async (replace) => {
  const b = await bench({ entry: 'export * from "@/lib/answer-paths";', replace });
  try {
    const { mentionsIn, fileOfLink, candidates, filesNamed } = b.M;
    const named = (text) => (mentionsIn(text) ?? []).filter((p) => p.file).map((p) => [p.text, p.file.path, p.file.row]);
    assert.deepEqual(named("see src/app.ts:42, then (lib/b.ts:7:3) and a.ts:1-9."), [["src/app.ts:42", "src/app.ts", 42], ["lib/b.ts:7:3", "lib/b.ts", 7], ["a.ts:1-9", "a.ts", 1]]);
    assert.deepEqual(named("/w/p/app/[id]/(group)/page.tsx:3"), [["/w/p/app/[id]/(group)/page.tsx:3", "/w/p/app/[id]/(group)/page.tsx", 3]]);
    assert.deepEqual(named("[docs/résumé.md:12]"), [["docs/résumé.md:12", "docs/résumé.md", 12]]);
    for (const none of ["src/app.ts", "localhost:3000", "http://localhost:3000/a.ts:4", "127.0.0.1:80", "at 12:30", "v1.2:3x", "a.ts:12:3:4", "ratio 3.5:1", "user@host.example:22/x"]) assert.deepEqual(named(none), [], none);
    const text = "x src/app.ts:42 y lib/b.ts:7 z";
    assert.equal(mentionsIn(text).map((p) => p.text).join(""), text, "nothing of the text is lost");

    assert.deepEqual(fileOfLink("/Users/x/p/src/app.ts:42"), { path: "/Users/x/p/src/app.ts", row: 42 });
    assert.deepEqual(fileOfLink("src/app.ts:42:7"), { path: "src/app.ts", row: 42 });
    assert.deepEqual(fileOfLink("src/app.ts#L42-L50"), { path: "src/app.ts", row: 42 });
    assert.deepEqual(fileOfLink("docs/a%20b.md#part"), { path: "docs/a b.md", row: null });
    assert.deepEqual(fileOfLink("docs/50%.md"), { path: "docs/50%.md", row: null });
    for (const address of ["https://example.com/a.ts:4", "http://localhost:3000", "mailto:a@example.com", "#part", "//example.com/a.ts", "/api/chats/1/log", "/workspaces/?chat=1", "/", "file:///etc/hosts"]) assert.equal(fileOfLink(address), null, address);

    const bases = { root: "/w/p", cwd: "/w" };
    assert.deepEqual(candidates("src/app.ts", bases), ["src/app.ts"], "from the root");
    assert.deepEqual(candidates("p/src/app.ts", bases), ["p/src/app.ts", "src/app.ts"], "or from the workspace");
    for (const outside of ["/etc/hosts", "/w/other/a.ts", "../a.ts", "/w/p"]) assert.deepEqual(candidates(outside, bases), [], outside);
    assert.deepEqual(filesNamed("`a.ts:1` and [b](/w/p/b.ts)\n```\nat c.ts:3\n```\nd.ts:4\n~~~\ne.ts:5", bases), ["b.ts", "a.ts", "d.ts"], "code blocks do not count, an open one neither");
    // A long run of brackets without a line is read once, not again from each of them: a millisecond, against several seconds.
    const began = performance.now();
    assert.equal(named(`${"[a]".repeat(35_000)} x.ts:1`).length, 1);
    assert.ok(performance.now() - began < 1_000, "brackets in a row");
    assert.equal(filesNamed(Array.from({ length: 500 }, (_, i) => `f${i}.ts:1`).join(" "), bases).length, 200);

  } finally { await b.close(); }
};

const entry = (path, type = "file") => ({ name: path.split("/").at(-1), path, type, size: 1, symlink: false, heavy: false });
const ANSWER = "Fixed in `src/app.ts:2`, see src/app.ts:3 and [the entry](/w/src/app.ts:4) and [readme](README.md). Not there: src/gone.ts:5, [gone](/w/src/gone.ts:6), [hosts](/etc/hosts), `src/app.ts`. Out: [site](https://example.com/a) [page](/workspaces/).";
const buttons = (b) => [...b.doc.querySelectorAll("[data-history-column] a[data-output-reference]")];
const trees = (b) => b.calls.filter((c) => /\/files\/tree/.test(c.path)).map((c) => decodeURIComponent(c.path.split("path=")[1]).split("&")[0]);
const workspace = (b, folders) => {
  b.on("GET", /^\/api\/workspaces\/w1\/files\/tree\?path=([^&]*)/, (m) => { const at = decodeURIComponent(m[1]); return folders[at] ? { path: at, entries: folders[at] } : { status: 400, json: { error: "Not a directory" } }; });
  b.on("GET", /^\/api\/workspaces$/, () => [{ id: "w1", name: "WS", path: "/w", createdAt: 1, projects: [] }]);
  b.on("GET", /^\/api\/workspaces\/w1\/files\/read\?/, () => ({ path: "src/app.ts", content: "one\ntwo\nthree\nfour\n", size: 19, sha256: "s", encoding: "utf8" }));
};

// jsdom has no layout: the test says what is on screen. `screen.of(el)` decides, `screen.changed()` tells the observers.
function screen(b, of = () => true) {
  const s = { of, observers: new Set(), changed: () => { for (const o of s.observers) o.tell(); } };
  globalThis.IntersectionObserver = b.w.IntersectionObserver = class {
    constructor(f) { this.f = f; this.els = new Map(); }
    observe(el) { this.els.set(el, null); s.observers.add(this); queueMicrotask(() => this.tell()); }
    disconnect() { s.observers.delete(this); }
    tell() {
      const xs = [...this.els].map(([target, before]) => ({ target, before, isIntersecting: s.observers.has(this) && target.isConnected && s.of(target) })).filter((x) => x.before !== x.isIntersecting);
      for (const x of xs) this.els.set(x.target, x.isIntersecting);
      if (xs.length && s.observers.has(this)) this.f(xs);
    }
  };
  return s;
}

const answer = run(async (s, b) => {
  screen(b);
  workspace(b, { "": [entry("README.md"), entry("src", "dir")], src: [entry("src/app.ts")] });
  s.add("A", "assistant", ANSWER);
  s.add("A", "user", "and now?");
  s.add("A", "assistant", "The same again: src/app.ts:9.");
  s.add("B", "assistant", "Nothing to see: https://example.com/a.ts:4 at 12:30.");
  await s.go("B");
  assert.deepEqual(trees(b), [], "a message that names no file asks nothing");
  await s.go("A");
  await b.until(() => buttons(b).length === 5, "the files that are there");
  assert.deepEqual(buttons(b).map((x) => x.textContent), ["src/app.ts:2", "src/app.ts:3", "the entry", "readme", "src/app.ts:9"]);
  assert.deepEqual(trees(b).sort(), ["", "src"], "every folder once");
  const others = [...b.doc.querySelectorAll("[data-history-column] a:not([data-output-reference])")].map((x) => x.getAttribute("href"));
  assert.deepEqual(others.filter((x) => x), ["https://example.com/a", "/workspaces/"], "no link leads to a path on the machine");
  assert.match(s.column(), /src\/gone\.ts:5, gone, hosts, src\/app\.ts\./, "what is no file here stays as text");
  assert.equal(b.doc.querySelector('[data-history-column] span[title="/etc/hosts"]')?.textContent, "hosts", "with its path to read");

  // jsdom has no layout: a drawn element has a rectangle, and only a drawn chat opens tabs.
  globalThis.Window = b.w.Window;
  b.w.Element.prototype.getClientRects = () => [{ top: 0, left: 0, width: 0, height: 0, right: 0, bottom: 0 }];
  b.click(buttons(b)[2]);
  await b.until(() => [...b.doc.querySelectorAll('[role="tab"]')].some((x) => /app\.ts/.test(x.textContent)), "the tab");
  const line = () => b.doc.querySelector(".cm-activeLine")?.textContent;
  await b.until(() => line() === "four", "the line");
});

const onScreen = run(async (s, b) => {
  const now = Date.now;
  let ahead = 0;
  Date.now = () => now() + ahead;
  try {
    let shown = ["u0/", "d0/", "d1/", "d2/", "d3/", "d4/"];
    const view = screen(b, (el) => shown.some((d) => el.textContent.includes(d)));
    const open = [];
    let read = () => { const h = held(); open.push(h); return h.promise; };
    workspace(b, {});
    b.on("GET", /^\/api\/workspaces\/w1\/files\/tree\?/, () => read());
    for (let i = 0; i < 40; i++) { s.add("A", "user", `Look at u${i}/x.ts:1`); s.add("A", "assistant", `Changed d${i}/a.ts:3 and d${i}/b.ts:4`); }
    await s.go("A");
    await b.until(() => open.length === 3, "the first folders");
    await b.settle();
    assert.equal(open.length, 3, "three at a time");
    for (let i = 0; i < 5; i++) { await b.until(() => open.length > i, "the next folder"); open[i].give({ status: 400, json: { error: "Not a directory" } }); }
    await b.settle();
    assert.deepEqual(trees(b).sort(), ["d0", "d1", "d2", "d3", "d4"], "only what is on screen, and not the user's words");

    // Leaving and coming back, also much later: the answers are kept.
    read = () => ({ path: "d1", entries: [entry("d1/a.ts")] });
    ahead += 3_600_000;
    await s.go("B"); await s.go("A");
    await b.settle();
    assert.equal(trees(b).length, 5, "coming back asks nothing");
    // Scrolling on asks for what comes into view.
    shown = ["d7/"];
    view.changed();
    await b.until(() => trees(b).length === 6, "the next message on screen");
    assert.equal(trees(b).at(-1), "d7");
    // A click into a message with a missing file asks again.
    shown = ["d1/"];
    view.changed();
    await b.settle();
    assert.equal(trees(b).length, 6);
    b.click([...b.doc.querySelectorAll("[data-history-column] p")].find((x) => x.textContent.includes("d1/")));
    await b.until(() => buttons(b).some((x) => x.textContent === "d1/a.ts:3"), "written since");
    assert.equal(trees(b).length, 7);
  } finally { Date.now = now; }
});

const whileRunning = run(async (s, b) => {
  const now = Date.now;
  let ahead = 0;
  Date.now = () => now() + ahead;
  try {
    screen(b);
    let entries = [];
    workspace(b, {});
    b.on("GET", /^\/api\/workspaces\/w1\/files\/tree\?/, () => ({ path: "src", entries }));
    s.rows.A.length = 0; s.add("A", "user", "write it");
    await s.go("A");
    s.harness("A", "run_started");
    s.delta("A", "I write `src/new.ts:1` now.");
    await b.until(() => trees(b).length === 1, "asked");
    await b.settle();
    s.delta("A", " More words.");
    await b.settle();
    assert.equal(trees(b).length, 1, "not with every word");
    ahead += 3_000;
    s.delta("A", " And more.");
    await b.until(() => trees(b).length === 2, "again after a while, the answer still runs");
    await b.settle();
    entries = [entry("src/new.ts")];
    s.harness("A", "run_done");
    await b.until(() => buttons(b).length === 1, "found at the end of the answer");
    assert.equal(trees(b).length, 3);
  } finally { Date.now = now; }
});

const later = run(async (s, b) => {
  screen(b);
  const now = Date.now;
  let ahead = 0;
  Date.now = () => now() + ahead;
  try {
    const folders = { src: [] };
    workspace(b, folders);
    const first = held();
    let read = () => first.promise;
    b.on("GET", /^\/api\/workspaces\/w1\/files\/tree\?/, () => read());
    s.add("A", "assistant", "See [new](/w/src/new.ts:1).");
    await s.go("A");
    const notALink = (when) => assert.ok(!buttons(b).length && !b.doc.querySelector('[data-history-column] a[href^="/w/"]') && /See new\./.test(s.column()), when);
    notALink("not read yet: no link");
    first.give(down);
    await b.settle();
    notALink("could not be read: no link");
    read = () => ({ path: "src", entries: [] });
    ahead += 3_000;
    await s.go("B"); await s.go("A");
    await b.until(() => trees(b).length === 2, "asked again");
    await b.settle();
    notALink("not there");
    read = () => ({ path: "src", entries: [entry("src/new.ts")] });
    ahead += 3_000;
    s.harness("A", "run_started");
    s.delta("A", "Now `src/new.ts:1` is written.");
    await b.until(() => buttons(b).length === 2, "a file written since, in both messages");
    assert.equal(trees(b).length, 3);
  } finally { Date.now = now; }
});

test("(1) what an answer's text means", () => leaf());
test("counter-tests (1)", async () => {
  const green = [];
  for (const [name, old, fresh] of [
    ["a host with its port counts", "if (!line || !/[/.]/.test(m[0]) || !/\\p{L}/u.test(m[0])) continue;", "if (!line) continue;"],
    ["an address of cbase counts as a file", ' || OWN_ADDRESS.test(m[1])', ""],
    ["code blocks are read", 'message.replace(FENCED, "\\n")', "message"],
    ["only the root counts", "[`${root}/${path}`, path]", "[`${root}/${path}`]"],
    ["a run is read again from every bracket", "(?:/${NAME})*`, \"gu\");", "(?:/${NAME})*(?=:\\\\d)`, \"gu\");"],
    ["no end to the files of one message", "f && out.size < max", "f"],
  ]) {
    try { await leaf({ [LEAF]: [[old, fresh]] }); green.push(name); } catch (e) { if (/anchor not exactly once|Build failed/.test(String(e))) throw e; }
  }
  assert.deepEqual(green, [], "these sabotages stayed green");
});

cases(test, assert, {
  "(2) a file that is there opens at its line, everything else is no link": [answer, { [STORE]: [['f && href.startsWith("/") ? { text: href, title: href } : null', "null"]] }],
  "(2) … only what is there": [answer, { [STORE]: [[".find((p) => known.has(p))", "[0]"]] }],
  "(2) … at its line": [answer, { [TABS]: [["jumpTo(tab.target, tab.path, s.row - 1, 0);", "jumpTo(tab.target, tab.path, 0, 0);"]] }],
  "(2) … a link as well as text": [answer, { [MD]: [["return own.open ? <PathButton key={i} part={own}>{label}</PathButton> :", "return"]] }],
  "(2) … each folder once": [answer, { [STORE]: [["    if (f?.loading) continue;\n", ""], ["    if (f && why !== \"now\"", "    if (false && why !== \"now\""]] }],
  "(3) not read is not missing, and a new file is found": [later, { [STORE]: [["(why === \"running\" || !f.files ? AGAIN_MS :", "(!f.files ? AGAIN_MS :"]] }],
  "(4) only messages on screen ask": [onScreen, { [STORE]: [["seen.current = xs[xs.length - 1].isIntersecting;", "seen.current = true;"]] }],
  "(4) … three folders at a time": [onScreen, { [STORE]: [["const AT_ONCE = 3;", "const AT_ONCE = 300;"]] }],
  "(4) … the answers are kept": [onScreen, { [STORE]: [["first ? OLD_MS : Infinity", "OLD_MS"]] }],
  "(4) … and a click asks again": [onScreen, { [ROW]: [["<div ref={row} onClick={again}", "<div ref={row}"]] }],
  "(4) … the user's own words ask nothing": [onScreen, { [ROW]: [["b.role === \"user\" ? \"\" : text, row", "text, row"]] }],
  "(4) … a missing file is asked for while the answer runs and at its end": [whileRunning, { [STORE]: [["if (seen.current) lookRef.current(true); };", "};"]] }],
  "(4) … but not with every word": [whileRunning, { [STORE]: [["const AGAIN_MS = 2_000;", "const AGAIN_MS = 0;"]] }],
});
