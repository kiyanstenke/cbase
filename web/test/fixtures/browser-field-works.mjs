// The streamed browser with its logins, mounted whole: BrowserPane with a socket and a decoder of the test, the REAL gateway with a vault, and the backend's half of a sign-in as in the tests of the
// card (login-gate.mjs). Used by browser-field.test.mjs, where the numbers are said, and by browser-field-sabotages-*.test.mjs.
//   const w = await pane({ logins: [[…]] });
//   w.field({ kind: "new" })     the event of the stream;   w.event("offer", {…})   any other
import assert from "node:assert/strict";
import { sealTo } from "../../../server/backend/electron/server/vault/sealed.js";
import { loginGate, REQUEST } from "./login-gate.mjs";
import { ALL, ID, SECRET, SITE, vaultPage } from "./vault-ui.mjs";

export const R1 = REQUEST("b1"), TWO = "00000000-0000-4000-8000-000000000002", TYPED = "placeholder-typed-7", OFFER = "offer-0123456789abcdef";
export const LOCKED_OUT = "[data-browser-locked]", CHIP = "[data-browser-chip-take]";
/** The window is twice the picture in width and height: 1600 x 1200 in a pane of 800 x 600. */
export const DISPLAY = { w: 1600, h: 1200, scale: 1 }, BOX = { w: 800, h: 600 };
const P1 = [{ kind: "project", id: "p1" }], GONE = "22222222-2222-4222-8222-222222222222";

export async function pane(work, { logins = [], more = "", ...options } = {}) {
  const sockets = [];
  class Socket {
    static OPEN = 1;
    constructor(url) { this.url = url; this.readyState = 1; this.sent = []; sockets.push(this); }
    send(x) { this.sent.push(JSON.parse(x)); }
    close() { this.readyState = 3; }
  }
  class Decoder { constructor(o) { this.o = o; this.state = "configured"; } configure() {} decode() { this.o.output({ displayWidth: 1600, displayHeight: 1200, close() {} }); } close() { this.state = "closed"; } }
  const before = Object.fromEntries(["WebSocket", "VideoDecoder", "EncodedVideoChunk"].map((k) => [k, globalThis[k]]));
  const p = await vaultPage({ more: `export { BrowserPane } from "@/components/BrowserPane"; export { setLang } from "@/lib/i18n"; ${more}`, ...options }), { v, b, vault, gw } = p;
  const gate = loginGate(gw), w = { ...p, gate, sockets, taken: [], given: 0, dropped: [], request: R1 };
  try {
    Object.assign(globalThis, { WebSocket: Socket, VideoDecoder: Decoder, EncodedVideoChunk: class {} });
    b.w.HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {}, clearRect() {} });
    for (const [k, n] of [["clientWidth", BOX.w], ["clientHeight", BOX.h]]) Object.defineProperty(b.w.HTMLElement.prototype, k, { get: () => n, configurable: true });
    for (const [k, n] of [["offsetWidth", 120], ["offsetHeight", 30]]) Object.defineProperty(b.w.HTMLElement.prototype, k, { get: () => n, configurable: true });
    for (const l of logins) await vault.save({ rev: 0, sites: [SITE], secret: { password: SECRET, note: "", totp: null }, scopes: ALL, standing: null, ...l });
    vault.lock();
    b.on("POST", /^\/api\/browsers\/b1\/login$/, (_, body) => { w.begun = body.field; return w.refuse ?? { requestId: w.request }; });
    b.on("DELETE", /^\/api\/browsers\/b1\/login$/, () => { w.given++; return { ok: true }; });
    b.on("POST", /^\/api\/browsers\/b1\/offers\/([^/]+)\/take$/, ([, id], { publicKey }) => {
      if (id !== w.offered?.id || w.taken.length) return { status: 410, json: { error: "over", code: "OVER" } };
      w.taken.push(id);
      const { origin, username } = w.offered;
      return { sealed: sealTo(publicKey, { password: TYPED }, { offerId: id, origin, username }), ...w.offered };
    });
    b.on("DELETE", /^\/api\/browsers\/b1\/offers\/([^/]+)$/, ([, id]) => { w.dropped.push(id); return { ok: true }; });
    Object.assign(w, {
      event: (event, data) => { sockets.at(-1).onmessage({ data: JSON.stringify({ event, data }) }); },
      field: (over = {}) => { w.event("field", { id: "field-0123456789abcdef", kind: "login", origin: SITE, topOrigin: SITE, workspaceId: "w1", projectId: "p1", rect: { x: 200, y: 400, w: 600, h: 60 }, requestId: null, ...over }); },
      offer: (over = {}) => { w.offered = { id: OFFER, origin: SITE, username: "ada", kind: "login", workspaceId: "w1", projectId: "p1", until: 1, ...over }; w.event("offer", w.offered); },
      show: async () => {
        b.render(b.h(b.M.GatewayGate, null, b.h(b.M.BrowserPane, { browserId: "b1" })));
        await b.until(() => sockets.length, "the stream");
        const s = sockets.at(-1);
        s.onopen?.();
        w.event("hello", { kind: "user", label: "", held: false, locked: false, display: DISPLAY });
        const au = Uint8Array.from([0, 0, 0, 1, 0x67, 0x42, 0xe0, 0x1f, 1]), frame = new Uint8Array(9 + au.length);
        frame[0] = 1; frame.set(au, 9);
        s.onmessage({ data: frame.buffer });
      },
      chip: () => b.doc.querySelector(CHIP), chipIs: (text) => b.until(() => w.chip()?.textContent === text, `the chip “${text}”`),
      none: async () => { await b.settle(); assert.ok(!w.chip(), "no chip"); },
      keysOf: () => sockets.at(-1).sent.filter((m) => m.t === "key" || m.t === "text"),
      key: (el, key, more_ = {}) => { el.dispatchEvent(new b.w.KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true, ...more_ })); },
      keys: () => b.doc.querySelector("[data-browser-keys]"),
      box: () => b.doc.querySelector(LOCKED_OUT),
      aside: () => vault.snapshot().state.aside, asked: () => v.manager.log.filter((x) => x === "get").length,
      /** After every course: no readable password went anywhere, and none stands in the page. */
      clean: () => { for (const value of [SECRET, TYPED, ...(w.values ?? [])]) assert.deepEqual([value, v.sent(value), v.leaks(value, true)], [value, 0, []]); },
    });
    await w.show();
    await work(w);
    w.clean();
  } finally { b.render(null); await p.end(); Object.assign(globalThis, before); }
}
const course = (work, options) => (more = {}) => pane(work, { ...options, ...more });

// ── At the field ──
export const placed = course(async (w) => {
  w.field();
  await w.chipIs("Sign in as ada");
  const style = () => { const s = w.b.doc.querySelector("[data-browser-chip]").style; return [s.left, s.top]; };
  await w.b.until(() => style()[1] === "234px", "below its field: 460 of 1200 is 230 of 600, and 4 between");
  assert.deepEqual(style(), ["100px", "234px"]);
  // No room below: above it. Outside of the picture: none.
  w.field({ id: "field-1123456789abcdef", rect: { x: 1500, y: 1130, w: 90, h: 60 } });
  await w.b.until(() => style()[1] === "531px", "above");
  assert.deepEqual(style(), ["680px", "531px"], "and inside of the pane");
  w.field({ id: "field-2123456789abcdef", rect: { x: 0, y: 1300, w: 90, h: 60 } });
  await w.b.until(() => !w.chip(), "scrolled away");
  w.field(); await w.chipIs("Sign in as ada");
  w.event("field", { id: null });
  await w.b.until(() => !w.chip(), "left");
  for (const bad of [{ kind: "new", origin: "https://shop.example.com/x" }, { rect: { x: "1", y: 0, w: 1, h: 1 } }, { kind: "card" }, { id: 7 }]) { w.field(bad); await w.none(); }
});
export const named = course(async (w) => {
  w.field(); await w.chipIs("Choose a login");
  w.field({ id: "field-1123456789abcdef", projectId: null, workspaceId: "w2" }); await w.chipIs("Sign in as eve");
  w.field({ id: "field-2123456789abcdef", origin: "https://blog.example.com" }); await w.none();
  w.field({ id: "field-3123456789abcdef", kind: "code" }); await w.none();
  w.field({ id: "field-4123456789abcdef", kind: "new" }); await w.chipIs("Suggest a password");
}, { logins: [{ id: TWO, username: "eve", scopes: [{ kind: "workspace", id: "w2" }] }, { id: TWO.replace(/2$/, "3"), username: "front", scopes: P1 }, { id: TWO.replace(/2$/, "4"), username: "side", scopes: P1 }] });
export const without = course(async (w) => {
  // Not without a way to open the vault, and in no app that has no window for it.
  const { vault, b } = w, here = vault.passkeysHere;
  w.field(); await w.chipIs("Sign in as ada");
  const shell = { vault: { open: async () => {} } };
  b.w.cbaseShell = shell; w.field({ id: "field-1123456789abcdef" }); w.offer(); await w.none();
  assert.ok(!b.doc.querySelector("[data-browser-offer]"), "an older app");
  shell.vault.pages = ["confirm", "keep"]; w.field({ id: "field-2123456789abcdef" }); await w.chipIs("Sign in as ada");
  delete b.w.cbaseShell;
  w.event("offer", { id: null });
  for (const wrap of [...vault.snapshot().state.waysIn]) if (wrap.kind === "passkey") { await vault.openWithPasskey(); await vault.removeWay(wrap.id); }
  vault.lock();
  assert.deepEqual(here(), []);
  w.field({ id: "field-3123456789abcdef" }); w.offer(); await w.none();
  assert.ok(!b.doc.querySelector("[data-browser-offer]"), "nothing opens the vault here");
});
export const keyboard = course(async (w) => {
  const { b } = w;
  w.key(w.keys(), "Tab"); w.key(w.keys(), "Escape");
  assert.deepEqual(w.keysOf().map((k) => k.key), ["Tab", "Escape"], "without a chip both belong to the page");
  w.field(); await w.chipIs("Sign in as ada");
  w.key(w.keys(), "Tab");
  assert.ok(b.doc.activeElement === w.chip(), "Tab leads to it");
  w.key(w.chip(), "Tab");
  assert.ok(b.doc.activeElement === w.keys(), "back in the picture");
  assert.deepEqual(w.keysOf().map((k) => k.key), ["Tab", "Escape", "Tab"], "and on to the next field of the page");
  w.key(w.keys(), "a");
  assert.equal(w.keysOf().at(-1).text, "a", "typing goes to the page");
  w.key(w.keys(), "Escape");
  await w.none();
  assert.equal(w.keysOf().length, 4, "Esc closed it and did not reach the page");
  w.field({ id: "field-1123456789abcdef" }); await w.chipIs("Sign in as ada");
});
export const byHand = course(async (w) => {
  const { b } = w, sent = () => w.keysOf().map((k) => k.text ?? k.key), here = () => b.doc.activeElement === w.keys(), asked = w.asked();
  w.keys().focus();
  w.field(); await w.chipIs("Sign in as ada");
  for (const k of "eve") w.key(w.keys(), k);
  w.key(w.keys(), "Tab");
  for (const k of "a b") w.key(b.doc.activeElement, k);
  assert.deepEqual([sent(), here(), w.asked() - asked], [["e", "v", "e", "Tab", "a", " ", "b"], true, 0], "the name, on to the next field, and the password: all of it in the page");
  // In a field nobody has touched yet Tab leads to the button again; so after Enter, and where the person has clicked.
  w.key(w.keys(), "Enter"); w.key(w.keys(), "Tab");
  assert.ok(b.doc.activeElement === w.chip());
  w.key(w.chip(), "Tab"); w.key(w.keys(), "Backspace"); w.key(w.keys(), "Tab");
  assert.ok(here(), "a name that stood there was taken away");
  w.key(w.keys(), "x");
  const c = b.doc.querySelector("[data-browser-display]");
  c.getBoundingClientRect = () => ({ left: 0, top: 0, width: BOX.w, height: BOX.h, right: BOX.w, bottom: BOX.h, x: 0, y: 0 });
  c.dispatchEvent(new b.w.MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 200, clientY: 215 }));
  w.key(w.keys(), "Tab");
  assert.ok(b.doc.activeElement === w.chip(), "clicked into it anew");
});

// ── Signing in ──
export const atOnce = course(async (w) => {
  const { v, b, gate } = w, asked = w.asked();
  w.field(); await w.chipIs("Sign in as ada");
  gate.wait(R1, { purpose: "human", chatId: null });
  await v.press(CHIP);
  await b.until(() => gate.got.length, "it is filled in without a second button");
  assert.deepEqual([w.begun, gate.got[0].entryId, gate.got[0].value, w.asked() - asked], ["field-0123456789abcdef", ID, { username: "ada", password: SECRET }, 1]);
  await w.closed();
  await b.until(() => !w.vault.snapshot().open, "the vault is closed again");
  assert.equal(w.given, 0, "nothing to give up");
  w.event("locked", { locked: true }); w.event("login", { requestId: R1, state: "filling", status: null }); w.field({ id: null });
  await v.see("cbase is signing in…");
  w.event("login", { requestId: R1, state: "over", status: "rejected" }); w.event("locked", { locked: false });
  await v.see("The website did not accept this login. Try another one.");
  assert.ok(!w.box());
  w.field({ id: "field-1123456789abcdef" });
  await b.until(() => !b.doc.querySelector("[data-browser-note]"), "read by whoever goes on");
});
export const chosen = course(async (w) => {
  const { v, b, gate } = w, asked = w.asked();
  w.field(); await w.chipIs("Choose a login");
  gate.wait(R1, { purpose: "human", chatId: null });
  await v.press(CHIP);
  await b.until(() => b.doc.querySelectorAll("[data-login-use]").length === 2, "both");
  await b.settle();
  assert.deepEqual([w.asked() - asked, gate.got.length, !!b.doc.querySelector("[data-login-own]"), w.sheet().textContent.includes("agent")], [0, 0, false, false], "nobody chooses for the person");
  await v.press(`[data-login-use="${TWO}"]`);
  await w.closed();
  assert.equal(gate.got[0].entryId, TWO);
}, { logins: [{ id: TWO, username: "eve" }] });
export const givenUp = course(async (w) => {
  const { v, b, gate } = w;
  w.field(); await w.chipIs("Sign in as ada");
  gate.wait(R1, { purpose: "human", chatId: null });
  w.v.manager.cancelled = true;
  await v.press(CHIP);
  await v.see("The passkey was not confirmed.");
  assert.ok(b.doc.querySelector("[data-login-use]"), "the sheet stands, with its button");
  await v.press("[data-vault-close]");
  await w.closed();
  await b.until(() => w.given === 1, "the browser is not kept waiting");
  assert.equal(gate.got.length, 0);
  v.manager.cancelled = false;
  // While it is filled in: "Cancel" stands over the picture.
  w.event("locked", { locked: true }); w.event("login", { requestId: R1, state: "filling", status: null });
  await v.press("[data-browser-cancel]");
  await b.until(() => w.given === 2, "given up");
  // The lock of an agent's sign-in has no "Cancel": that one is declined at its card.
  w.event("login", { requestId: R1, state: "over", status: null });
  await b.until(() => w.box() && !b.doc.querySelector("[data-browser-cancel]"), "no cancel");
  w.event("locked", { locked: false });
  await b.until(() => !w.box(), "free");
});
export const oneTime = course(async (w) => {
  const { v, b, gate } = w;
  w.field(); await w.chipIs("Sign in as ada");
  gate.wait(R1, { purpose: "human", chatId: null });
  await v.press(CHIP);
  await b.until(() => gate.got.length, "the password");
  await w.closed();
  gate.wait(R1, { purpose: "code", chatId: null, fields: ["code"] });
  w.event("locked", { locked: true }); w.event("login", { requestId: R1, state: "code", status: "code_needed" });
  await v.fill("code", "482 913");
  await v.press("[data-vault-close]"); await v.press("[data-vault-throw]");
  await w.closed();
  await b.settle();
  assert.equal(w.given, 0, "the sign-in goes on without this sheet");
  await v.press("[data-browser-code]");
  await v.fill("code", "482 913"); await v.submit();
  await w.closed();
  assert.deepEqual(gate.got[1].value, { code: "482913" });
  w.event("login", { requestId: R1, state: "filling", status: null }); w.event("login", { requestId: R1, state: "over", status: "rejected" });
  await v.see("The website did not accept the code. Enter a new one.");
  // One that ended while the line was broken is still about the code.
  w.event("locked", { locked: false });
  w.request = REQUEST("c1"); w.field({ id: "field-1123456789abcdef" }); await w.chipIs("Sign in as ada"); gate.wait(w.request, { purpose: "human", chatId: null });
  await v.press(CHIP); await b.until(() => gate.got.length === 3, "the password"); await w.closed();
  w.event("login", { requestId: w.request, state: "code", status: "code_needed" }); await v.press("[data-vault-close]"); await w.closed();
  w.event("hello", { kind: "user", label: "", held: false, locked: false, display: DISPLAY }); w.event("login", { requestId: w.request, state: "over", status: "rejected" });
  await v.see("The website did not accept the code. Enter a new one.");
});
export const agents = course(async (w) => {
  const { v, b, gate } = w;
  gate.wait(R1, { reason: "I need last month's\u2028invoices." });
  const asked = w.asked();
  w.field({ requestId: R1 }); await w.chipIs("Sign in as ada");
  await v.press(CHIP);
  await v.see("An agent waits for this sign-in and goes on with it.");
  await b.until(() => b.doc.querySelector("[data-login-use]"), "the login, with its button");
  await b.settle();
  assert.deepEqual([b.doc.querySelector("[data-login-words]").textContent, w.asked() - asked, gate.got.length], ["I need last month's invoices.", 0, 0], "read first: its words are there, no passkey is asked for and nothing is sent");
  await v.press("[data-vault-close]"); await w.closed(); await b.settle();
  assert.equal(w.given, 0, "it is the agent's, and it waits on");
  w.field({ id: "field-3123456789abcdef", requestId: R1 }); await w.chipIs("Sign in as ada");
  await v.press(CHIP); await v.press("[data-login-use]"); await w.closed();
  assert.deepEqual([gate.got[0].id, gate.got[0].entryId, w.asked() - asked], [R1, ID, 1]);
  // Another word of the browser.
  w.refuse = { status: 409, json: { error: "x", code: "AGENT" } }; w.field({ id: "field-1123456789abcdef" });
  await v.press(CHIP); await v.see("An agent is working in this browser right now.");
  w.refuse = { status: 409, json: { error: "x", code: "LOCKED" } }; w.field({ id: "field-2123456789abcdef" });
  await v.press(CHIP); await v.see("cbase is already signing in here.");
  w.event("cleared", {}); w.event("field", { id: null });
  await b.until(() => !w.chip(), "gone"); 
});
export const taken = course(async (w) => {
  w.event("cleared", {});
  await w.v.see("An agent starts working here. The password was taken out of the page.");
  await w.v.press("[data-browser-note-close]");
  await w.b.until(() => !w.b.doc.querySelector("[data-browser-note]"), "closed");
});
/** Every time it happens it is said, also where the same was said and closed before. */
export const saidAgain = course(async (w) => {
  const { v, b, gate } = w, NOTE = "[data-browser-note]", REFUSED = "The website did not accept this login. Try another one.", TAKEN = "An agent starts working here. The password was taken out of the page.";
  const note = async () => { await b.settle(); return b.doc.querySelector(NOTE)?.querySelector("span span").textContent ?? null; }, close = () => v.press("[data-browser-note-close]");
  const refused = async (n) => {
    const got = gate.got.length;
    w.request = REQUEST(`c${n}`);
    w.field({ id: `field-${n}123456789abcdef` }); await w.chipIs("Sign in as ada"); gate.wait(w.request, { purpose: "human", chatId: null });
    await v.press(CHIP); await b.until(() => gate.got.length > got, "sent"); await w.closed();
    w.event("login", { requestId: w.request, state: "filling", status: null }); w.event("login", { requestId: w.request, state: "over", status: "rejected" });
    return note();
  };
  assert.equal(await refused(1), REFUSED);
  await close(); assert.equal(await note(), null);
  assert.equal(await refused(2), REFUSED, "a second time");
  await close();
  w.event("cleared", {}); assert.equal(await note(), TAKEN, "and what comes after it");
  // A new connection says once more how it ended: that was read.
  w.event("hello", { kind: "user", label: "", held: false, locked: false, display: DISPLAY }); w.event("login", { requestId: w.request, state: "over", status: "rejected" });
  assert.equal(await note(), TAKEN);
  await close(); assert.equal(await note(), null);
  w.event("cleared", {}); assert.equal(await note(), TAKEN, "the next agent");
  await close();
  // What a press came to.
  w.refuse = { status: 409, json: { error: "x", code: "LOCKED" } };
  for (const n of [3, 4]) { w.field({ id: `field-${n}123456789abcdef` }); await w.chipIs("Sign in as ada"); await v.press(CHIP); assert.equal(await note(), "cbase is already signing in here."); await close(); assert.equal(await note(), null); }
});

// ── A new password ──
export const fresh = course(async (w) => {
  const { v, b, gate, vault } = w;
  w.field({ kind: "new" }); await w.chipIs("Suggest a password");
  gate.wait(R1, { purpose: "human", chatId: null, fields: ["new-password"], limits: { min: 1, max: 16 } });
  let kept = null;
  v.between = async (method, path) => { if (method === "POST" && /\/approve$/.test(path)) kept = v.log.filter((l) => /^PUT \/gw\/vault\/aside\//.test(l)).length; return null; };
  await v.press(CHIP);
  await b.until(() => gate.got.length, "filled in");
  await w.closed();
  const { value, entryId } = gate.got[0], password = value["new-password"];
  w.values = [password];
  await b.settle(); // the sheet closes the vault behind it
  assert.deepEqual([kept, entryId, Object.keys(value), password.length], [1, "-", ["new-password"], 16], "set aside before it goes out");
  await vault.openWithPasskey();
  assert.deepEqual([w.aside().map((a) => [a.kind, a.origin, a.entryId]), await vault.readAside(w.aside()[0])], [[["new", SITE, null]], password]);
  w.event("login", { requestId: R1, state: "filling", status: null }); w.event("login", { requestId: R1, state: "over", status: "filled" });
  await v.see("Send the form yourself.");
  vault.lock();
});
export const freshRefused = course(async (w) => {
  const { v, b, gate } = w;
  // Too short to be any good.
  w.field({ kind: "new" }); await w.chipIs("Suggest a password");
  gate.wait(R1, { purpose: "human", chatId: null, fields: ["new-password"], limits: { min: 1, max: 11 } });
  await v.press(CHIP);
  await v.see("This website takes only short passwords.");
  assert.ok(!b.doc.querySelector("[data-vault-submit]"));
  await v.press("[data-vault-close]"); await w.closed();
  // The page went on before it arrived: nothing is left of it.
  gate.wait(R1, { purpose: "human", chatId: null, fields: ["new-password"], limits: null });
  v.between = async (method, path) => (method === "POST" && /\/approve$/.test(path) ? new Response(JSON.stringify({ error: "x", code: "REQUEST_GONE" }), { status: 409, headers: { "content-type": "application/json" } }) : null);
  w.field({ id: "field-1123456789abcdef", kind: "new" });
  await b.until(() => w.chip(), "the chip"); await v.press(CHIP);
  await v.see("This sign-in is over: the page went on, or it took too long.");
  await b.until(() => !w.vault.snapshot().open, "done");
  assert.ok(v.log.some((l) => l.startsWith("PUT /gw/vault/aside/")), "it was set aside");
  assert.deepEqual([w.aside(), gate.got.length], [[], 0]);
});

// ── "Save this login?" ──
const open = async (w) => { await w.vault.openWithPasskey(); };
export const saved = course(async (w) => {
  const { v, b, vault } = w;
  w.offer({ username: "eve" });
  await v.see("Save this login for shop.example.com?");
  await v.press("[data-offer-save]");
  assert.deepEqual(w.taken, [], "fetched only when the vault is open");
  await b.until(() => w.sheet(), "the sheet");
  await v.submit();
  await v.see("Saved in the vault.");
  await v.press("[data-vault-close]");
  const e = vault.snapshot().state.entries.find((x) => x.username === "eve");
  assert.deepEqual([e.sites, e.scopes, vault.snapshot().open], [[SITE], P1, false], "allowed where it was typed");
  await open(w); assert.equal((await vault.read(e)).password, TYPED);
  w.event("offer", { id: null }); await b.until(() => !b.doc.querySelector("[data-browser-offer]"), "over");
});
export const replaced = course(async (w) => {
  const { v, b, vault } = w;
  // Of the suggested ones the one that was taken is confirmed by this; the other stays.
  await open(w);
  for (const x of [TYPED, "placeholder-other-8"]) await vault.setAside({ kind: "new", entryId: null, origin: SITE, username: "" }, x);
  vault.lock();
  w.offer({ kind: "new", username: "" });
  await v.see("shop.example.com took the new password. Save it?");
  await v.press("[data-offer-save]");
  assert.equal((await b.until(() => b.doc.querySelector(`[data-offer-pick="${ID}"]`), "whose")).checked, true, "the only one is the guess");
  await v.submit();
  await v.see("Saved in the vault.");
  await v.press("[data-vault-close]");
  await open(w);
  const [former, rest] = ["former", "new"].map((k) => w.aside().filter((a) => a.kind === k));
  assert.deepEqual([(await vault.read(vault.entry(ID))).password, former.length, former[0].entryId, await vault.readAside(former[0]), rest.length, await vault.readAside(rest[0])], [TYPED, 1, ID, SECRET, 1, "placeholder-other-8"]);
  assert.deepEqual([w.asked() >= 2, vault.entry(ID).username], [true, "ada"]);
});
export const asks = course(async (w) => {
  const { v, b } = w;
  w.offer({ kind: "new", username: "" });
  await v.press("[data-offer-save]");
  await b.until(() => b.doc.querySelectorAll("[data-offer-pick]").length === 3, "two and a new one");
  assert.deepEqual([b.doc.querySelectorAll("[data-offer-pick]:checked").length, b.doc.querySelector("[data-vault-submit]").disabled], [0, true], "with two of them nobody guesses");
  b.click(b.doc.querySelector(`[data-offer-pick="${TWO}"]`));
  await v.submit();
  await v.see("Saved in the vault.");
  await open(w);
  assert.deepEqual([(await w.vault.read(w.vault.entry(TWO))).password, (await w.vault.read(w.vault.entry(ID))).password], [TYPED, SECRET]);
}, { logins: [{ id: TWO, username: "eve" }] });
export const same = course(async (w) => {
  const { v, vault } = w;
  const rev = vault.entry(TWO).rev;
  w.offer({ username: "eve" });
  await v.press("[data-offer-save]"); await v.see("Replace the password?"); await v.submit();
  await v.see("The vault already has this password.");
  assert.deepEqual([vault.entry(TWO).rev, w.aside()], [rev, []], "nothing is written");
}, { logins: [{ id: TWO, username: "eve", secret: { password: TYPED, note: "", totp: null } }] });
/** The workspace of both was deleted: they are allowed nowhere, and get a place with the password. */
export const nowhere = course(async (w) => {
  const { v, b, vault, gw } = w, THREE = TWO.replace(/2$/, "3");
  await v.pass("DELETE", `/api/workspaces/${GONE}`, { name: "Lab" });
  gw.echo.event({ type: "workspace_deleted", workspaceId: GONE, projectIds: [], chatIds: [], folderIds: [] });
  // One question after the other: the vault answers them in turn, and what a loop has asked too much stands before everything that follows.
  for (let asked = 0; [TWO, THREE].some((id) => vault.entry(id).scopes.length); asked++) { assert.ok(asked < 2_000, "allowed nowhere"); await vault.load(); }
  const now = async (id) => { await open(w); const e = vault.entry(id), at = [(await vault.read(e)).password, e.scopes]; vault.lock(); return at; };
  // Another one, as far as the browser knows: the question says where it will be allowed.
  w.offer({ username: "eve" });
  await v.press("[data-offer-save]");
  assert.match((await b.until(() => b.doc.querySelector("[data-offer-elsewhere]"), "the question")).textContent, /allowed nowhere\. Replace its password and allow it in: One place, or keep both\?/);
  await v.press("[data-offer-replace]"); await v.see("Saved in the vault."); await v.press("[data-vault-close]"); await w.closed();
  assert.deepEqual(await now(TWO), [TYPED, P1]);
  // One that is chosen for a suggested password, out of the list in the settings: no place belongs to that.
  await open(w);
  const id = await vault.setAside({ kind: "new", entryId: null, origin: SITE, username: "" }, TYPED);
  b.render(b.h(b.M.GatewayGate, null, b.h(b.M.VaultSettings)));
  await v.press("[data-vault-suggested-open]"); await v.press(`[data-aside-use="${id}"]`);
  b.click(await b.until(() => b.doc.querySelector(`[data-offer-pick="${THREE}"]`), "whose"));
  await v.see("It is allowed nowhere so far: its workspace or project was deleted.");
  await v.submit(); await v.see("Saved in the vault.");
  assert.deepEqual(await now(THREE), [TYPED, ALL], "the same password, and yet it gets its place");
}, { logins: [{ id: TWO, username: "eve", scopes: [{ kind: "workspace", id: GONE }] }, { id: TWO.replace(/2$/, "3"), username: "zoe", scopes: [{ kind: "workspace", id: GONE }], secret: { password: TYPED, note: "", totp: null } }] });
export const lost = course(async (w) => {
  const { v, b, vault } = w;
  w.offer({ username: "eve" });
  await v.press("[data-offer-save]"); await b.until(() => w.sheet(), "the sheet");
  // Fetched, and then the gateway does not take it: the second try still has it.
  v.between = async (method, path) => (method === "PUT" && /\/entries\//.test(path) ? new Response(JSON.stringify({ error: "x", code: "BACKEND" }), { status: 502, headers: { "content-type": "application/json" } }) : null);
  await v.submit(); await v.see("Your server environment did not answer.");
  assert.equal(w.taken.length, 1);
  w.event("offer", { id: null }); v.between = null;
  await v.submit(); await v.see("Saved in the vault.");
  assert.ok(vault.snapshot().state.entries.some((e) => e.username === "eve"));
  await v.press("[data-vault-close]"); await w.closed();
  // And one that has run out says so.
  w.offer({ username: "zoe" }); await v.press("[data-offer-save]"); await b.until(() => w.sheet(), "the sheet"); await v.submit();
  await v.see("The login is no longer kept.");
});
export const never = course(async (w) => {
  const { v, b, vault } = w;
  w.offer(); await v.press("[data-offer-later]");
  await b.until(() => w.dropped.length === 1, "not now");
  assert.deepEqual(vault.snapshot().state.never, []);
  await v.press("[data-offer-never]");
  await b.until(() => w.dropped.length === 2, "discarded there too");
  await b.until(() => !b.doc.querySelector("[data-browser-offer]"), "gone");
  assert.deepEqual(vault.snapshot().state.never, [SITE]);
  w.offer({ id: "offer-1123456789abcdef" }); await b.settle();
  assert.ok(!b.doc.querySelector("[data-browser-offer]"), "never again for this website");
  assert.equal(vault.snapshot().open, false, "and no vault was opened for that");
});
export const inApp = course(async (w) => {
  const { v, b, gate } = w, opened = [];
  b.w.cbaseShell = { vault: { pages: ["confirm", "keep"], open: async (x) => { opened.push(x); } } };
  w.field(); await w.chipIs("Sign in as ada"); gate.wait(R1, { purpose: "human", chatId: null });
  await v.press(CHIP); await b.until(() => opened.length === 1, "its window");
  w.event("login", { requestId: R1, state: "code", status: "code_needed" });
  await b.until(() => opened.length === 2, "for the code as well");
  w.event("login", { requestId: R1, state: "over", status: null });
  w.offer(); await v.press("[data-offer-save]"); await b.until(() => opened.length === 3, "for the offer");
  assert.deepEqual(opened, [{ page: "confirm", requestId: R1 }, { page: "confirm", requestId: R1 }, { page: "keep", browserId: "b1", offerId: OFFER }], "ids, no website and no name");
  assert.deepEqual([!w.sheet(), gate.opened, w.taken], [true, 0, []], "this page opens nothing and fetches nothing");
});

// ── Set aside ──
export const unclear = course(async (w) => {
  const { v, vault } = w, what = { kind: "new", entryId: null, origin: SITE, username: "" };
  await open(w);
  // The gateway did it, and something on the way answered instead of it.
  v.between = async (method, path, body) => { if (!/\/aside\//.test(path)) return null; await v.pass(method, path, body); return new Response("bad gateway", { status: 502 }); };
  const id = await vault.setAside(what, TYPED);
  assert.deepEqual(w.aside().map((a) => a.id), [id]);
  await vault.dropAside(id);
  assert.deepEqual(w.aside(), []);
  // It did not: said as a failure, by both.
  v.between = async (_, path) => (/\/aside\//.test(path) ? new Response("bad gateway", { status: 502 }) : null);
  await assert.rejects(vault.setAside(what, TYPED));
  v.between = null;
  const there = await vault.setAside(what, TYPED);
  v.between = async (_, path) => (/\/aside\//.test(path) ? new Response("bad gateway", { status: 502 }) : null);
  await assert.rejects(vault.dropAside(there));
  assert.equal(w.aside().length, 1);
});
export const setAside = course(async (w) => {
  const { v, b, vault } = w;
  await open(w);
  const id = await vault.setAside({ kind: "new", entryId: null, origin: SITE, username: "" }, TYPED);
  await vault.setAside({ kind: "new", entryId: null, origin: SITE, username: "" }, "placeholder-other-8");
  await vault.replacePassword(vault.entry(ID), "placeholder-third-9", SITE);
  // A new key of the vault takes them along.
  await vault.rotate("ada", "anchor velvet cactus orbit tulip");
  assert.equal(w.aside().length, 3, "all of them came along");
  await vault.addPasskey("again", "ada");
  b.render(b.h(b.M.GatewayGate, null, b.h(b.M.VaultSettings)));
  await v.press("[data-vault-suggested-open]");
  await b.until(() => b.doc.querySelectorAll("[data-vault-suggested]").length === 2, "both suggested ones, and not the former one");
  assert.match(b.doc.querySelector("[data-aside-until]").textContent, /^Suggested \d\d.*, kept until \d\d/, "a row says when it goes");
  if (!vault.snapshot().open) await v.press("[data-vault-open]");
  await v.press(`[data-aside-show="${id}"]`); await b.until(() => b.doc.querySelector("[data-aside-value]")?.textContent === TYPED, "shown");
  await v.press(`[data-aside-show="${id}"]`); await b.until(() => !b.doc.querySelector("[data-aside-value]"), "hidden");
  await v.press(`[data-aside-copy="${id}"]`); await b.until(() => v.clipboard.at(-1) === TYPED, "copied");
  await v.press(`[data-aside-use="${id}"]`); await v.submit(); await v.see("Saved in the vault."); await v.press("[data-vault-close]");
  await b.until(() => b.doc.querySelectorAll("[data-vault-suggested]").length === 1, "it is confirmed with that");
  await v.press("[data-aside-discard]"); await b.until(() => !b.doc.querySelector("[data-vault-suggested]"), "discarded");
  await v.press("[data-vault-close]"); await w.closed();
  if (!vault.snapshot().open) await open(w);
  assert.equal((await vault.read(vault.entry(ID))).password, TYPED);
  // At the login: what it had before, and until when.
  await v.press("[data-vault-entry]");
  await b.until(() => b.doc.querySelectorAll("[data-vault-former]").length === 2, "both former ones");
  assert.match(b.doc.querySelector("[data-vault-former]").textContent, /^Former password, kept until \d\d/);
  await v.press("[data-vault-former] [data-aside-show]");
  await b.until(() => ["placeholder-third-9", SECRET].some((x) => [...b.doc.querySelectorAll("[data-vault-former]")].some((r) => r.textContent.includes(x))), "readable");
  await v.press("[data-vault-close]"); await w.closed();
});
