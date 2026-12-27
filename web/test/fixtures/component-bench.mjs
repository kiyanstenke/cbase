// A bench for REAL components: bundled with esbuild, mounted in jsdom with React, `fetch` answered by the test.
//   const b = await bench({ entry: 'export { X } from "@/components/X";' });
//   b.on("GET", /^\/api\/x$/, () => ({ ok: 1 }));      // handler(match, body) → the JSON, or { status, json }, or a Response, or a promise of it
//   b.render(b.h(b.M.X, { … }));
//   await b.until(() => b.doc.querySelector("…"), "what is waited for");
//   await b.close();
// Waiting is for a condition, checked after every task of the page and given up when the page has nothing left to do: no deadline
// measures the machine. What comes from outside the page — the answer of a real server, the arithmetic of the vault in its own threads — takes
// the machine's time and not turns: it goes through `underway`, and both kinds of waiting reckon with it. A test holds an answer back with a promise of its own and so decides the order of the answers. One bench per
// process at a time (the page's globals are the process's).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { JSDOM } from "jsdom";

/** Ends the bundler, a process of its own; the next bench starts another one. For who ends every process below the test. */
export { stop as endBundler } from "esbuild";

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const srcDir = path.join(webDir, "src");

/** `replace`: { "<path under src>": [[old, fresh], …] } — a sabotage in memory; each `old` must stand there exactly once. */
const REACT_KEYS = ["Fiber", "Props", "Container", "Events", "Listeners", "Handles", "Resources", "Marker"].map((k) => `__react${k}$bench`);
/** React hangs its whole tree on every element as plain properties. A failed `assert.equal(element, …)` prints all of it, hundreds of thousands
 *  of lines, and the comparison of these lines takes hundreds of gigabytes. Here they are properties nobody prints; React notices nothing. */
function hideReactFromPrinting(w) {
  for (const key of REACT_KEYS) Object.defineProperty(w.EventTarget.prototype, key, {
    configurable: true, get() { return undefined; },
    set(value) { Object.defineProperty(this, key, { value, writable: true, configurable: true, enumerable: false }); },
  });
}

export async function bundle(entry, { replace = {}, stub = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-component-bench-"));
  const outfile = path.join(dir, "bundle.cjs");
  const plugin = {
    name: "bench",
    setup(b) {
      b.onResolve({ filter: /\.css$/ }, (a) => ({ path: a.path, namespace: "empty" }));
      b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "" }));
      b.onLoad({ filter: /react-dom-client\.development\.js$/ }, (a) => {
        const parts = fs.readFileSync(a.path, "utf8").split("randomKey = Math.random().toString(36).slice(2)");
        if (parts.length !== 2) throw new Error("React names its properties in another way: hideReactFromPrinting needs a look");
        return { contents: parts.join('randomKey = "bench"'), loader: "js", resolveDir: path.dirname(a.path) };
      });
      b.onLoad({ filter: /\.tsx?$/ }, (a) => {
        const rel = path.relative(srcDir, a.path);
        const loader = a.path.endsWith("x") ? "tsx" : "ts";
        if (stub[rel]) return { contents: stub[rel], loader: "tsx", resolveDir: path.dirname(a.path) };
        if (!replace[rel]) return undefined;
        let text = fs.readFileSync(a.path, "utf8");
        for (const [old, fresh] of replace[rel]) {
          if (text.split(old).length !== 2) throw new Error(`anchor not exactly once in ${rel}: ${old}`);
          text = text.replace(old, () => fresh);
        }
        return { contents: text, loader, resolveDir: path.dirname(a.path) };
      });
    },
  };
  await build({
    stdin: { contents: `${entry}\nexport { createElement } from "react"; export { createRoot } from "react-dom/client";`, resolveDir: srcDir, loader: "tsx" },
    outfile, bundle: true, format: "cjs", platform: "browser", mainFields: ["module", "main"], conditions: ["import", "browser"],
    jsx: "automatic", nodePaths: [path.join(webDir, "node_modules")], alias: { "@": srcDir }, tsconfig: path.join(webDir, "tsconfig.json"),
    define: { "process.env.NODE_ENV": '"development"', "process.env.NEXT_PUBLIC_API_BASE": '""' },
    loader: { ".svg": "dataurl", ".png": "dataurl", ".woff2": "empty" }, logLevel: "silent", plugins: [plugin],
  });
  return { outfile, dir };
}

/** Longer than any timer a component sets to show something that is already there, chained ones included. */
const SHORT_TIMER = 1000;

let running = 0, begun = 0;
/** Work outside of the page that arrives by itself. Not for an answer the test holds back: nobody could wait for that. */
export async function underway(work) {
  running++; begun++;
  try { return await work; } finally { running--; }
}
const subtle = Object.getPrototypeOf(globalThis.crypto.subtle);
for (const name of ["importKey", "deriveBits", "deriveKey", "encrypt", "decrypt", "digest", "sign", "verify", "generateKey", "exportKey"]) {
  const real = subtle[name];
  subtle[name] = function (...args) { return underway(real.apply(this, args)); };
}

export async function bench({ entry, replace, stub, url = "http://localhost/" }) {
  const { outfile, dir } = await bundle(entry, { replace, stub });
  const dom = new JSDOM('<!doctype html><html lang="en"><body><div id="cbase-topnav-center"></div><div id="root"></div></body></html>', { url, pretendToBeVisual: true });
  const w = dom.window;
  hideReactFromPrinting(w);
  const set = (k, v) => { Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true }); };
  for (const k of ["document", "navigator", "localStorage", "sessionStorage", "Element", "Node", "NodeFilter", "Text", "Range", "Event", "CustomEvent",
    "MouseEvent", "KeyboardEvent", "InputEvent", "FocusEvent", "StorageEvent", "DOMParser", "MutationObserver", "DocumentFragment", "SVGElement", "ShadowRoot", "history", "location",
    ...Object.getOwnPropertyNames(w).filter((n) => /^HTML\w*Element$/.test(n))]) if (w[k] !== undefined) set(k, w[k]);
  set("window", w); set("self", w); set("Window", w.Window);
  set("getComputedStyle", w.getComputedStyle.bind(w));
  class Observer { observe() {} unobserve() {} disconnect() {} }
  set("ResizeObserver", Observer); w.ResizeObserver = Observer;
  set("IntersectionObserver", Observer); w.IntersectionObserver = Observer;
  w.matchMedia = (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
  set("matchMedia", w.matchMedia);
  set("requestAnimationFrame", w.requestAnimationFrame.bind(w)); set("cancelAnimationFrame", w.cancelAnimationFrame.bind(w));
  w.HTMLElement.prototype.scrollIntoView = () => {}; w.HTMLElement.prototype.scrollTo = () => {};
  w.Range.prototype.getClientRects = () => []; w.Range.prototype.getBoundingClientRect = () => ({ top: 0, left: 0, width: 0, height: 0, right: 0, bottom: 0 });

  const routes = [], calls = [];
  const on = (method, re, answer) => routes.unshift([method, re, answer]);
  const fetch = async (u, o = {}) => {
    const method = o.method ?? "GET";
    const at = String(u).replace(/^http:\/\/localhost/, "");
    let body = o.body;
    if (typeof body === "string") { try { body = JSON.parse(body); } catch { /* raw text */ } }
    calls.push({ method, path: at, body });
    for (const [m, re, answer] of routes) {
      const hit = m === method && re.exec(at);
      if (!hit) continue;
      let r = await answer(hit, body);
      if (r instanceof Response) return r; // a file's bytes
      if (!r || typeof r !== "object" || !("status" in r && "json" in r)) r = { status: 200, json: r };
      const text = JSON.stringify(r.json ?? null);
      return { ok: r.status < 400, status: r.status, statusText: "", headers: { get: () => "application/json" }, json: async () => JSON.parse(text), text: async () => text };
    }
    return { ok: false, status: 404, statusText: "", headers: { get: () => "application/json" }, json: async () => ({ error: `no route ${method} ${at}` }), text: async () => "" };
  };
  set("fetch", fetch); w.fetch = fetch;

  const streams = [];
  class Stream {
    static CONNECTING = 0; static OPEN = 1; static CLOSED = 2;
    constructor(address) { this.url = String(address); this.readyState = 1; this.listeners = {}; streams.push(this); }
    addEventListener(k, f) { (this.listeners[k] ??= []).push(f); }
    removeEventListener(k, f) { this.listeners[k] = (this.listeners[k] ?? []).filter((x) => x !== f); }
    close() { this.readyState = 2; }
    emit(data) { const e = { data: JSON.stringify(data) }; for (const f of this.listeners.message ?? []) f(e); this.onmessage?.(e); }
  }
  set("EventSource", Stream); w.EventSource = Stream;

  const M = createRequire(import.meta.url)(outfile);
  const root = M.createRoot(w.document.getElementById("root"));
  const tick = () => new Promise((r) => { setImmediate(r); });
  const until = async (condition, what = String(condition)) => {
    // Given up is a page in which nothing moves any more: after many turns AND after every short timer it had set. The page has some of
    // its own (React keeps a "Loading…" for 300 ms), and how many turns fit into them is the machine's affair. Timers fire in the order
    // of their end, so one set here with SHORT_TIMER fires after all of them — an order, no deadline.
    // Something from outside that is under way then, or arrived in that time, may start more: once again, but not for ever, a page may ask in a circle.
    let quiet = false, set = false, again = 3;
    for (let i = 0; i < 20_000 || !quiet; i++) {
      const v = condition();
      if (v) return v;
      if (i >= 20_000 && !set) { set = true; const seen = begun; setTimeout(() => { if ((running || begun !== seen) && again-- > 0) set = false; else quiet = true; }, SHORT_TIMER); }
      await tick();
    }
    const v = condition();
    if (v) return v;
    throw new Error(`never happened: ${what}\n${w.document.body.textContent.slice(0, 600)}`);
  };
  const type = (el, text) => {
    const proto = el.tagName === "TEXTAREA" ? w.HTMLTextAreaElement.prototype : w.HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, text);
    el.dispatchEvent(new w.Event("input", { bubbles: true }));
  };
  const click = (el) => el.dispatchEvent(new w.MouseEvent("click", { bubbles: true, cancelable: true }));
  const key = (el, k, more = {}) => el.dispatchEvent(new w.KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...more }));
  const button = (label) => [...w.document.querySelectorAll("button")].find((b) => b.textContent.trim() === label || b.getAttribute("aria-label") === label) ?? null;
  return {
    /** The open event stream of an address, to `emit` on (the newest one). */
    stream: (address) => [...streams].reverse().find((s) => s.url === address && s.readyState !== 2) ?? null,
    w, doc: w.document, M, h: M.createElement, on, calls, until, type, click, key, button,
    render: (element) => root.render(element),
    /** Lets everything already on its way arrive, for "nothing happened": a number of turns in a row in which nothing comes from outside any more.
     *  Turns alone are over before the answer of a server on a busy machine, and nothing has happened THEN for the wrong reason. */
    settle: async () => { for (let i = 0, seen = begun; i < 60; i++) { await tick(); if (running || begun !== seen) { i = 0; seen = begun; } } },
    close: async () => {
      root.unmount();
      await tick();
      w.close(); // its globals stay until the next bench: a component's last timer may still read `window`
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** A promise the test resolves itself: the answer comes when the test says so. */
/** Chooses a workspace in the menu of the header (components/WorkspaceSwitch.tsx). */
export async function chooseWorkspace(b, id) {
  b.click(await b.until(() => b.doc.querySelector("[data-workspace-switch]"), "the workspace switch"));
  b.click(await b.until(() => b.doc.querySelector(`[data-workspace="${id}"]`), `the workspace ${id} in the menu`));
}

export function held() {
  let give;
  const promise = new Promise((r) => { give = r; });
  return { promise, give };
}
