// In which language the server writes, when a person has several clients that speak different ones: that of the client being used (web/src/lib/
// language-report.ts, here the real module in two windows, against the real routes). The Mac says German; the phone, opened later, English; the line
// about a chat that then moves by a click at the Mac has to be German again.
//
// Several windows of ONE client (tabs, the windows of the desktop app) share what is stored: a language chosen in one holds in all, and the one that comes
// to the front next does not put its old one back.
//
// That nothing answers an event is seen at the event itself: a client that did would have asked before the next line here runs.
// Every SABOTAGE below, a line of the module taken away, has to be noticed on every run.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { waitForTruthy } from "./agent-harness.mjs";
import { startServer } from "../electron/server/server.js";
import { T, atUiLangChosen } from "../electron/server/i18n.js";

const WEB = fileURLToPath(new URL("../../../web/", import.meta.url));
const { build } = createRequire(path.join(WEB, "package.json"))("esbuild");

/** The module of the web client with everything below it; `cut`: a line of it (or of `file`) replaced. */
async function moduleText(cut = null, cutFile = "language-report") {
  const plugin = { name: "cuts", setup(b) {
    b.onLoad({ filter: new RegExp(`src/lib/${cutFile}\\.ts$`) }, ({ path: file }) => {
      const contents = fs.readFileSync(file, "utf8");
      if (cut && contents.split(cut[0]).length !== 2) throw new Error(`anchor not exactly once: ${cut[0]}`);
      return { contents: cut ? contents.replace(cut[0], () => cut[1]) : contents, loader: "ts" };
    });
  } };
  const out = await build({ stdin: { contents: 'export { reportLanguageInUse } from "@/lib/language-report"; export { setLang } from "@/lib/i18n";', resolveDir: path.join(WEB, "src"), loader: "ts" }, bundle: true, write: false, format: "iife", globalName: "client",
    alias: { "@": path.join(WEB, "src") }, nodePaths: [path.join(WEB, "node_modules")], define: { "process.env.NODE_ENV": '"test"' }, plugins: [plugin], logLevel: "silent" });
  return out.outputFiles[0].text;
}

/** What the windows of one client share. A change is told to the others, not to the one that made it, and not while `deaf` (a window that was asleep). */
function sharedStore(deaf = false) {
  const kept = new Map(), windows = new Set();
  return { windows, of: (w) => ({ getItem: (k) => kept.get(k) ?? null, setItem(k, v) {
    kept.set(k, String(v));
    if (!deaf) for (const other of windows) if (other !== w) other.dispatchEvent(Object.assign(new Event("storage"), { key: k }));
  } }) };
}

/** One window: its language and zone, what it asked for, what the server told it, and what its person does. */
function windowOf(code, base, { lang, zone, front = true, old = false, store = sharedStore() }) {
  const w = new EventTarget(), d = new EventTarget(), c = { sent: [], heard: [], answered: 0, front, w };
  Object.assign(d, { documentElement: { lang }, hasFocus: () => c.front });
  store.windows.add(w);
  class Source extends EventTarget {
    static CONNECTING = 0; static OPEN = 1; static CLOSED = 2;
    readyState = 1; stop = new AbortController();
    constructor(address) { super(); void this.read(address).catch(() => {}); }
    close() { this.readyState = 2; this.stop.abort(); }
    async read(address) {
      const r = await fetch(base + address, { signal: this.stop.signal });
      let rest = "";
      for await (const bytes of r.body.pipeThrough(new TextDecoderStream())) {
        const parts = (rest + bytes).split("\n\n");
        rest = parts.pop();
        for (const line of parts.filter((x) => x.startsWith("data: "))) {
          const event = JSON.parse(line.slice(6));
          if (old) { delete event.uiLang; if (event.type === "ui_lang") continue; } // a server from before: it does not say
          this.onmessage?.({ data: JSON.stringify(event) });
          c.heard.push(event);
        }
      }
    }
  }
  const context = vm.createContext({
    window: w, document: d, navigator: { language: lang }, localStorage: store.of(w), location: new URL(base), EventSource: Source, console, process: { env: { NODE_ENV: "test" } }, URL, URLSearchParams, setTimeout, clearTimeout, setInterval: (...a) => { const t = setInterval(...a); t.unref(); return t; }, clearInterval, AbortController,
    Intl: { DateTimeFormat: () => ({ resolvedOptions: () => ({ timeZone: zone }) }) },
    fetch: async (address, o = {}) => {
      if (/ui-lang$/.test(address) && o.method === "PUT") c.sent.push(JSON.parse(o.body).lang);
      try { return await fetch(base + address, o); } finally { c.answered++; }
    },
  });
  vm.runInContext(code, context);
  c.end = context.client.reportLanguageInUse();
  c.choose = (l) => context.client.setLang(l);
  c.speaks = () => d.documentElement.lang;
  c.does = (kind) => (kind === "visibilitychange" ? d : w).dispatchEvent(new Event(kind));
  return c;
}

/** The story. `code`: the module, whole or with a line taken away. What a window sends stands there at once, so it is looked at before anything is waited for. */
async function story(code, base) {
  const open = [], client = (o) => { const c = windowOf(code, base, o); open.push(c); return c; };
  const told = (c, lang, n) => waitForTruthy(() => c.heard.filter((e) => e.type === "ui_lang" && e.lang === lang).length >= n, `it hears of ${lang}`);
  const sends = (c, what, why) => assert.equal(c.sent.join(), what, why);
  /** The answer has arrived and what hung on it is done. */
  const answered = async (c, n) => { await waitForTruthy(() => c.answered >= n, "the answer"); await new Promise((r) => { setTimeout(r, 0); }); };
  try {
    await fetch(`${base}/api/ui-lang`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ lang: "en", zone: "UTC" }) });
    const mac = client({ lang: "de", zone: "Europe/Berlin" });
    sends(mac, "de", "its start says it");
    await told(mac, "de", 1);
    const phone = client({ lang: "en", zone: "Asia/Tokyo" });
    sends(phone, "en");
    await told(mac, "en", 1);
    sends(mac, "de", "an event sets nothing off: nobody is there");
    // The window was in front all the time, so it gets no focus: its person clicks.
    mac.does("pointerdown");
    sends(mac, "de,de");
    await told(phone, "de", 1);
    assert.equal(T`This chat now works on ${"Workbench"}, in ${"/x"}.`, "Dieser Chat arbeitet jetzt auf Workbench, in /x.");
    sends(phone, "en", "and the phone beside it does not answer");
    await told(mac, "de", 2);
    for (const kind of ["keydown", "pointerdown", "focus", "visibilitychange", "keydown"]) mac.does(kind);
    sends(mac, "de,de", "while the server holds what it speaks nothing is sent");
    phone.does("focus");
    sends(phone, "en,en");
    await told(mac, "en", 2);
    for (const kind of ["focus", "visibilitychange", "keydown"]) mac.does(kind);
    sends(mac, "de,de,de", "one coming back asks once");
    await told(phone, "de", 2);

    const behind = client({ lang: "en", zone: "Etc/Unknown", front: false });
    await waitForTruthy(() => behind.heard.length, "it listens");
    sends(behind, "", "opened behind another window, it is not in use");
    behind.front = true;
    behind.does("focus");
    sends(behind, "en");
    await told(behind, "en", 1);
    await answered(behind, 1);
    behind.does("focus");
    sends(behind, "en", "a zone the server does not know is said once");

    const before = client({ lang: "de", zone: "Europe/Berlin", old: true });
    sends(before, "de");
    await waitForTruthy(() => before.heard.length, "it listens");
    await answered(before, 1);
    before.does("keydown");
    sends(before, "de", "a server that does not say what it holds is not asked at every key");
    before.does("focus");
    sends(before, "de,de", "only when somebody comes back");
    await answered(before, 2);
  } finally { for (const c of open) c.end(); }
}

/** Two windows of one client: chosen in the one, while the other has the old language and comes to the front afterwards. */
async function windows(code, base, deaf) {
  const store = sharedStore(deaf), at = { zone: "Europe/Berlin", store }, open = [];
  let chosen = 0;
  const off = atUiLangChosen(() => { chosen += 1; });
  try {
    const a = windowOf(code, base, { lang: "de", ...at }), b = windowOf(code, base, { lang: "de", front: false, ...at });
    open.push(a, b);
    await waitForTruthy(() => a.heard.length && b.heard.length && a.answered, "both listen");
    assert.equal(chosen, 0, "what a client speaks is no choice");
    await a.choose("en");
    assert.equal(chosen, 1, "this is one");
    if (!deaf) assert.equal(b.speaks(), "en", "the other window changes with it");
    await waitForTruthy(() => b.heard.some((e) => e.type === "ui_lang" && e.lang === "en"), "it hears of it");
    b.front = true;
    b.does("focus");
    assert.deepEqual([b.speaks(), b.sent.join()], ["en", ""], "it does not put the old one back");
    assert.equal(T("Chat not found"), "Chat not found");
  } finally { off(); for (const c of open) c.end(); }
}

const SABOTAGES = [
  ['held = heldIn(e); });', "{ held = heldIn(e); report(); } });"],
  [' else if (e.type === "ui_lang") held = heldIn(e);', ""],
  ['  for (const kind of ["pointerdown", "keydown"]) window.addEventListener(kind, input, true);\n', ""],
  ['  window.addEventListener("focus", report);\n', ""],
  ["sending === mine || ", ""],
  [" || zone === refused", ""],
  ["if (document.hasFocus()) report();", "report();"],
  ["if (held) report();", "report();"],
];

async function withServer(run) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-ui-language-"));
  const server = await startServer({ port: 0, dataRoot: path.join(root, "data"), webDir: path.join(root, "web"), pickDirectory: null, notify: null });
  try { await run(`http://127.0.0.1:${server.address().port}`); } finally {
    server.closeAllConnections?.();
    await new Promise((r) => { server.close(r); });
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
  }
}

test("the server writes in the language of the client that is being used, and two of them never answer each other", () => withServer(async (base) => {
  await story(await moduleText(), base);
  for (const cut of SABOTAGES) await assert.rejects(story(await moduleText(cut), base), assert.AssertionError, `unnoticed: ${cut[0]}`);
}));

test("a language chosen in one window holds in every window of this client, also in one that was asleep", () => withServer(async (base) => {
  for (const deaf of [false, true]) await windows(await moduleText(), base, deaf);
  const fails = async (cut, file, deaf) => assert.rejects(windows(await moduleText(cut, file), base, deaf), assert.AssertionError, `unnoticed: ${cut[0]}`);
  await fails(["const unfollow = followStoredLang();", "const unfollow = () => {};"], "language-report", false);
  await fails(["    takeStoredLang();\n", ""], "language-report", true);
  await fails(["await syncLangToBackend(l, true);", "await syncLangToBackend(l);"], "i18n", false);
}));
