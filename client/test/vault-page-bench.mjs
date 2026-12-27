// The page of the vault window in a DOM (jsdom, from web/): its real scripts over the real client/vault/vault.js and the real gateway
// (vault-bench.mjs). The DOM has no layout and no policy: how the window looks and what Chromium refuses is not covered by it
// (client/README.md, "The vault window").
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { bench, ready } from "./vault-bench.mjs";

const VAULT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "vault");
const { JSDOM } = createRequire(path.join(VAULT, "..", "..", "web", "package.json"))("jsdom");
const read = (f) => fs.readFileSync(path.join(VAULT, f), "utf8");
export const turn = () => new Promise((r) => setImmediate(r));

/** One of its files; `edits`: a sabotage in memory, [old, fresh], each `old` there exactly once. */
const edited = (f, edits = []) => edits.reduce((text, [old, fresh]) => { assert.equal(text.split(old).length, 2, `anchor not exactly once in ${f}: ${old}`); return text.replace(old, () => fresh); }, read(f));
/** The window over `m.vault`. `opened`: what the page of the server asked for; `edits`: file → sabotages. */
export async function pageOf(m, opened = { page: "logins", requestId: null }, edits = {}) {
  const html = read("vault.html"), dom = new JSDOM(html.replace(/<script[^>]*><\/script>/g, ""), { runScripts: "outside-only", url: "https://window.example.com/", pretendToBeVisual: true });
  const { window } = dom, { document } = window, listeners = [];
  const calls = []; // under way
  const p = { window, document, closed: 0, asked: 0, called: [], held: null }; // `held`: a call the test keeps back, so nobody waits for it
  // What this DOM does not have. A dialog closes at once and says so later, as in Chromium.
  Object.assign(window.HTMLDialogElement.prototype, {
    showModal() { if (this.open) throw new Error("already open"); this.setAttribute("open", ""); },
    close() { if (!this.open) return; this.removeAttribute("open"); setImmediate(() => { if (!p.over) this.dispatchEvent(new window.Event("close")); }); },
  });
  window.HTMLElement.prototype.scrollIntoView = () => {};
  window.scrollTo = () => {};
  Object.defineProperty(window, "crypto", { value: { randomUUID: () => crypto.randomUUID() } });
  window.cbaseVault = {
    async call(action, args) {
      p.called.push(action);
      if (action === "boot") return { ...opened, lang: "en", texts: null, perHour: 3, server: { url: "http://gateway.test", host: "gateway.test", encrypted: true } };
      if (action === "close") { if (p.leaving()) p.asked++; else p.closed++; return { ok: true }; } // window.js: the person is asked, and stays
      calls.push(action);
      try { return structuredClone(await m.vault.call(action, args === undefined ? undefined : structuredClone({ ...args }))); } finally { calls.splice(calls.indexOf(action), 1); }
    },
    onEvent: (fn) => listeners.push(fn),
  };
  p.event = (event, data) => { if (p.over) return; for (const fn of listeners) fn(event, data); };
  m.onEvent = p.event;
  for (const [, f] of html.matchAll(/<script src="([^"]+)"/g)) new vm.Script(edited(f, edits[f]), { filename: f }).runInContext(dom.getInternalVMContext());
  p.V = new vm.Script("V").runInContext(dom.getInternalVMContext());
  /** Whether the window asks before it closes. */
  p.leaving = () => { const e = new window.Event("beforeunload", { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; };
  const box = () => (document.getElementById("sheet").open ? document.getElementById("sheet") : document.body);
  p.text = () => box().textContent.replace(/\s+/g, " ");
  /** Whether the screen takes nothing, because an order is on its way. This DOM does not enforce it. */
  p.busy = () => document.getElementById("page").inert === true;
  p.behind = () => document.getElementById("page").textContent.replace(/\s+/g, " ");
  p.sheet = () => document.getElementById("sheet").open;
  p.notice = () => document.getElementById("notices").textContent;
  /** Goes on when `what` holds. Red as soon as nothing is under way any more that could still bring it. */
  p.until = async (what, name = String(what)) => {
    for (let idle = 0; idle < 200; idle = calls.some((a) => a !== p.held) ? 0 : idle + 1) { if (what()) return; await turn(); }
    assert.fail(`${name}; the window shows: ${p.text().slice(0, 700)}`);
  };
  /** Until no call is under way and what it brought is drawn. */
  p.idle = async () => { for (let still = 0; still < 3; still = calls.some((a) => a !== p.held) ? 0 : still + 1) await turn(); };
  /** The list, from a new state. */
  p.list = async () => { p.event("open", { page: "logins", requestId: null }); await p.idle(); await p.sees("Logins"); };
  p.sees = (text) => p.until(() => p.text().includes(text), `“${text}” does not come up`);
  p.button = (name) => { const b = [...box().querySelectorAll("button")].filter((x) => x.textContent === name); assert.ok(b.length, `no button “${name}”: ${p.text().slice(0, 500)}`); return b.at(-1); };
  p.has = (name) => [...box().querySelectorAll("button")].some((x) => x.textContent === name);
  p.press = (name) => { const b = p.button(name); assert.ok(p.sheet() || !p.busy(), `“${name}”: the screen takes nothing right now`); assert.equal(b.disabled, false, `“${name}” is off`); b.click(); };
  /** After a sheet or an answer: the button counts again as soon as the call behind it is over. */
  p.again = async (name) => { await p.until(() => !p.button(name).disabled, `“${name}” stays off`); p.press(name); };
  p.field = (label) => { const l = [...box().querySelectorAll("label.field")].find((x) => x.firstChild.textContent === label); assert.ok(l, `no field “${label}”: ${p.text().slice(0, 500)}`); return l.querySelector("input, textarea"); };
  p.type = (values) => { for (const [label, value] of Object.entries(values)) { const f = p.field(label); f.value = value; f.dispatchEvent(new window.Event("input", { bubbles: true })); } };
  p.escape = () => document.getElementById("sheet").close();
  p.key = (key, target = document.body) => { const e = new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }); return target.dispatchEvent(e); };
  p.row = (text) => { const r = [...box().querySelectorAll("button.row")].find((x) => x.textContent.includes(text)); assert.ok(r, `no row “${text}”: ${p.text().slice(0, 500)}`); r.click(); };
  return p;
}
/** The window of a Mac that is signed in, with a vault and what is given in it. */
export async function windowOf(m, entries, opened, edits) {
  await ready(m);
  for (const e of entries) await m.do("save", e);
  return pageOf(m, opened, edits);
}
/** After a test that went through, what the page still does ends first; after a failed one nobody waits for an answer that is held back. */
export const withPage = (fn, on = bench) => on(async (b) => { const pages = []; let fine = false; try { await fn({ ...b, open: async (...a) => { const p = await windowOf(...a); pages.push(p); return p; }, page: async (...a) => { const p = await pageOf(...a); pages.push(p); return p; } }); fine = true; } finally { for (const p of pages) { if (fine) await p.idle(); p.over = true; p.window.close(); } } });
export const count = async (m) => (await m.do("state")).entries.length;
