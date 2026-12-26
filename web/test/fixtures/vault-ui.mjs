// The components of the vault, mounted (component-bench.mjs), against the REAL gateway: every request to `/gw/` goes there with this page's
// cookie. Used by vault-ui.test.mjs.
//   const v = await vaultUi({ gw, more: 'export { X } from "@/components/X";' });
//   v.log                 every request with its body, as text: "no readable password went out"
//   await vaultPage({ secret: { totp: TOTP } })   the same with a vault, one login and its page open
//   v.leaks("secret")     where the document holds a value it must not hold: attributes; with `true` also text
import assert from "node:assert/strict";
import { prepareSetup } from "../../../server/gateway/gateway-harness.mjs";
import { bench, underway } from "./component-bench.mjs";
import { passwordManager } from "./gateway-page.mjs";

export const WORKSPACES = [{ id: "w1", name: "Shop", path: "/w", createdAt: 1, projects: [{ id: "p1", name: "front", path: "/w/f", createdAt: 1 }] }, { id: "w2", name: "Lab", path: "/l", createdAt: 1, projects: [] }];
/** Node's own: a bench that ran before in this file leaves its fetch behind. */
const real = globalThis.fetch;
/** A sabotage has to be noticed by what a person sees or a check says, not by its own anchor or by a page that does not build. */
export const noticed = (work, what) => assert.rejects(work, (e) => { if (/anchor not exactly once|Build failed/.test(e.message)) throw e; return true; }, `unnoticed: ${what}`);
/** A gateway for one test; whatever fails while its world is built, it ends with it: left open it would keep the process alive. */
export async function withGateway(build) {
  const gw = await prepareSetup();
  try { return await build(gw); } catch (e) { await gw.end(); throw e; }
}
export const PW = "correct-123", GOOD = "anchor velvet cactus orbit tulip", SECRET = "placeholder-secret-1", SITE = "https://shop.example.com", ID = "00000000-0000-4000-8000-000000000001";
export const TOTP = { secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", algorithm: "SHA1", digits: 6, period: 30 }, ALL = [{ kind: "all", id: "" }];
/** Signed in, a vault with a passkey and one login (`secret`: more of its values), the page of the logins open. */
export const vaultPage = (options = {}) => withGateway(async (gw) => {
  gw.users.createUser({ username: "ada", password: PW });
  await gw.start();
  const v = await vaultUi({ gw, ...options }), { b } = v, { vault } = b.M;
  assert.equal((await v.pass("POST", "/gw/login", { username: "ada", password: PW })).status, 200);
  await vault.load();
  await vault.changePassword({ username: "ada", current: PW, fresh: GOOD });
  await vault.setUp("ada", GOOD);
  await vault.addPasskey("Test", "ada");
  await vault.save({ id: ID, rev: 0, sites: [SITE], username: "ada", secret: { password: SECRET, note: "", totp: null, ...options.secret }, scopes: ALL, standing: options.standing ?? null });
  v.log.length = 0;
  b.render(b.h(b.M.GatewayGate, null, b.h(b.M.VaultSettings)));
  await b.until(() => b.doc.querySelector("[data-vault-entry]"), "the list");
  return {
    gw, v, b, vault, entry: () => vault.entry(ID),
    sheet: () => b.doc.querySelector('[role="dialog"]'),
    closed: () => b.until(() => !b.doc.querySelector('[role="dialog"]'), "the sheet is closed"),
    async edit(password = "placeholder-next-2") { await v.press("[data-vault-entry]"); await v.press("[data-vault-edit]"); if (password) await v.fill("secret", password); },
    value: () => b.doc.querySelector('[data-vault-field="secret"]')?.value,
    /** The same person on another device: a vault of its own with a memory of its own. */
    async elsewhere(work) {
      const other = new b.M.Vault(new b.M.Memory(() => null));
      await other.load(); await other.openWithPassword(GOOD);
      try { return await work(other); } finally { other.lock(); }
    },
    async end() { vault.lock(); await v.end(); await gw.end(); },
  };
});
export async function vaultUi({ gw, more = "", replace, manager = passwordManager(), shell = null, secure = true, storage = {} }) {
  const log = [];
  const b = await bench({
    replace, url: "http://localhost/workspaces/",
    entry: `export * from "@/components/vault/SignIn"; export { VaultSettings } from "@/components/settings/VaultSettings"; export { EnvironmentSettings } from "@/components/settings/EnvironmentSettings";
      export { AdministrationSettings } from "@/components/settings/AdministrationSettings"; export { GatewayGate } from "@/lib/gateway"; export { vault, Vault } from "@/lib/vault/vault"; export { memory, Memory } from "@/lib/vault/memory"; ${more}`,
  });
  Object.defineProperty(globalThis, "isSecureContext", { value: secure, configurable: true, writable: true });
  Object.defineProperty(b.w.navigator, "credentials", { value: manager, configurable: true });
  const clipboard = [];
  Object.defineProperty(b.w.navigator, "clipboard", { value: { writeText: async (t) => { clipboard.push(t); } }, configurable: true });
  Object.defineProperty(globalThis, "PublicKeyCredential", { value: class { static async getClientCapabilities() { return {}; } }, configurable: true, writable: true });
  for (const [k, x] of Object.entries(storage)) b.w.localStorage.setItem(k, x);
  if (shell) b.w.cbaseShell = shell;
  const v = {
    b, log, clipboard, manager, cookie: "", between: null,
    leaks(value, text = false) {
      const out = [];
      for (const el of b.doc.querySelectorAll("*")) for (const a of el.attributes) if (a.value.includes(value)) out.push(`<${el.tagName.toLowerCase()} ${a.name}>`);
      if (text && b.doc.body.textContent.includes(value)) out.push("text");
      for (const s of [b.w.localStorage, b.w.sessionStorage]) for (let i = 0; i < s.length; i++) if (`${s.key(i)}${s.getItem(s.key(i))}`.includes(value)) out.push("storage");
      return out;
    },
    /** How many requests carry it in readable form. */
    sent: (value) => log.filter((l) => l.includes(JSON.stringify(value).slice(1, -1))).length,
    field: (name) => b.until(() => [...b.doc.querySelectorAll(`[data-vault-field="${name}"]`)].at(-1), `the field ${name}`),
    async fill(name, text) { b.type(await v.field(name), text); },
    async press(what, from = b.doc) { b.click(await b.until(() => { const el = what.startsWith("[") ? [...from.querySelectorAll(what)].at(-1) : [...from.querySelectorAll("button")].reverse().find((x) => x.textContent.trim() === what); return el && !el.disabled ? el : null; }, `the button ${what}, ready`)); },
    /** A form is sent by its button: jsdom turns the click into the submit. */
    submit: () => v.press("[data-vault-submit]"),
    see: (text) => b.until(() => b.doc.body.textContent.includes(text), text),
    async end() { b.M.vault.lock(); globalThis.fetch = real; await b.close(); },
  };
  const forward = async (method, path, body) => {
    log.push(`${method} ${path} ${body === undefined ? "" : JSON.stringify(body)}`);
    const instead = await v.between?.(method, path, body);
    if (instead) return instead;
    return v.pass(method, path, body);
  };
  /** To the gateway and back, counted from the first byte to the last (`underway`). */
  v.pass = (method, path, body) => underway((async () => {
    const headers = { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(v.cookie ? { cookie: v.cookie } : {}), ...(v.headers ?? {}) };
    const r = await real(gw.base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const cookie = r.headers.get("set-cookie");
    if (cookie) v.cookie = cookie.split(";")[0];
    const bytes = await r.arrayBuffer();
    return new Response(bytes.byteLength ? bytes : null, { status: r.status, statusText: r.statusText, headers: r.headers });
  })());
  // The bench keeps no headers; the vault proves itself with one.
  const bench_ = globalThis.fetch;
  globalThis.fetch = async (u, o = {}) => {
    const path = String(u);
    if (!path.startsWith("/gw/")) { if (path.startsWith("/vault-")) return new Response((await import("./vault-lib.mjs")).served(path.slice(1))); log.push(`${o.method ?? "GET"} ${path} ${o.body ?? ""}`); return bench_(u, o); }
    v.headers = Object.fromEntries(Object.entries(o.headers ?? {}).filter(([k]) => /^x-/i.test(k)));
    const answer = forward(o.method ?? "GET", path, o.body ? JSON.parse(o.body) : undefined);
    if (!o.signal) return answer;
    answer.catch(() => {}); // given up below, it may still fail
    return Promise.race([answer, new Promise((_, no) => { o.signal.addEventListener("abort", () => no(o.signal.reason), { once: true }); })]);
  };
  b.on("GET", /^\/api\/workspaces$/, () => WORKSPACES);
  assert.ok(b.M.VaultSettings);
  return v;
}
