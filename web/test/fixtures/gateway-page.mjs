// Browser pages in Node against the REAL gateway (server/gateway/gateway-harness.mjs): a cookie, a localStorage, an address and a password
// manager each. The modules of web/src/lib/vault run in them unchanged.
//   const p = newPage(gw, M);  await p.do(() => M.signIn("ada", "…"));  await p.do(() => p.vault.load());
// What a page needs of the process (fetch, location, navigator) is put in place for the length of one `do`; pages take turns.
//
// Every request is held against the sheet: only routes it names, exactly their keys, the client named; every answer by `answerFault` of
// the reference device. `sent` keeps all bodies, for "the readable password is in none".
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { ROUTES, SIGN_IN_ROUTES } from "../../../server/gateway/vault-contract.js";
import { answerFault } from "../../../server/gateway/vault-device.mjs";
import { store } from "./vault-lib.mjs";

const SHEET = [...ROUTES.map((r) => ({ ...r, optional: r.optional })), ...Object.entries(SIGN_IN_ROUTES).map(([id, r]) => ({ id, ...r, optional: r.optional ?? [] }))]
  .map((r) => ({ ...r, pattern: new RegExp(`^${r.path.replace(":id", "[^/]+")}$`) }));
function requestFault(method, path, body) {
  const r = SHEET.find((x) => x.method === method && x.pattern.test(path));
  if (!r) return /^\/gw\/(vault|login)/.test(path) ? `${method} ${path}: not on the sheet` : null;
  if (method === "GET") return null;
  const keys = Object.keys(body ?? {}), must = r.legacy && keys.includes("password") ? r.legacy : r.body;
  const missing = must.filter((k) => !keys.includes(k)), foreign = keys.filter((k) => !must.includes(k) && !r.optional.includes(k));
  return missing.length || foreign.length ? `${r.id}: missing ${missing.join(", ") || "-"}, not on the sheet ${foreign.join(", ") || "-"}` : null;
}

/** A password manager: passkeys with the PRF extension. `prf: false` = it cannot; `moody` = another answer every time. */
export function passwordManager({ prf = true, moody = false } = {}) {
  const keys = new Map(), log = [];
  const result = (id, extensions) => ({ rawId: id, getClientExtensionResults: () => ({ prf: extensions }) });
  const text = (b) => Buffer.from(b).toString("base64url");
  return {
    keys, log, cancelled: false,
    async create({ publicKey: k }) {
      log.push("create");
      if (this.cancelled) throw Object.assign(new Error("no"), { name: "NotAllowedError" });
      if (k.excludeCredentials.some((c) => keys.has(text(c.id)))) throw Object.assign(new Error("known"), { name: "InvalidStateError" });
      const id = crypto.randomBytes(16);
      keys.set(text(id), crypto.randomBytes(32));
      return result(new Uint8Array(id).buffer, prf ? { enabled: true } : { enabled: false });
    },
    async get({ publicKey: k }) {
      log.push("get");
      const hit = k.allowCredentials.find((c) => keys.has(text(c.id)));
      if (this.cancelled || !hit) throw Object.assign(new Error("no"), { name: "NotAllowedError" });
      assert.equal(k.userVerification, "required");
      const name = text(hit.id), wanted = k.extensions.prf.eval ?? k.extensions.prf.evalByCredential[name];
      const first = crypto.createHmac("sha256", keys.get(name)).update(wanted.first).update(moody ? crypto.randomBytes(8) : "").digest();
      return result(new Uint8Array(hit.id).buffer, prf ? { results: { first: new Uint8Array(first).buffer } } : {});
    },
  };
}

const pages = [];
/** At the end of a test file: an open vault has its idle clock running, which would keep the process for two minutes. */
export const closePages = () => { for (const p of pages) p.vault.lock(); };
export function newPage(gw, M, { host = "cbase.example.com", manager = passwordManager(), storage = store() } = {}) {
  const memory = new M.Memory(() => storage);
  const p = {
    storage, manager, memory, vault: new M.Vault(memory), cookie: "", sent: [], fault: null,
    /** Set by a test: `(method, path) => "lose"` = the gateway gets the request, the page no answer; "spoil" = the page gets a proxy's 502 instead of it; `Response` = an answer from elsewhere. */
    between: null,
    async do(work) {
      const kept = ["fetch", "location", "isSecureContext", "navigator"].map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
      const set = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
      const real = globalThis.fetch;
      set("location", { hostname: host }); set("isSecureContext", true); set("navigator", { credentials: manager });
      set("fetch", async (path, o = {}) => {
        const method = o.method ?? "GET", body = o.body ? JSON.parse(o.body) : null;
        const wrong = requestFault(method, path.split("?")[0], body);
        if (wrong) p.fault = wrong;
        assert.equal(wrong, null, wrong);
        if (path.startsWith("/gw/")) assert.match(o.headers["X-Cbase-Client"] ?? "", /^web\/\S+; api=\d+$/, `${path}: the page does not name itself`);
        p.sent.push({ method, path, body, headers: o.headers ?? {} });
        const instead = p.between?.(method, path);
        if (instead instanceof Response) return instead;
        const r = await real(gw.base + path, { ...o, headers: { ...o.headers, ...(p.cookie ? { cookie: p.cookie } : {}) } });
        if (instead === "spoil") { await r.text(); return new Response("<html>Bad gateway</html>", { status: 502, headers: { "content-type": "text/html" } }); }
        if (instead === "lose") { await r.text(); throw new TypeError("Failed to fetch"); }
        const cookie = r.headers.get("set-cookie");
        if (cookie) p.cookie = cookie.split(";")[0];
        const text = await r.text();
        let json = null;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        const fault = answerFault(method, path, r.status, json);
        assert.equal(fault, null, `an answer the sheet does not know: ${fault}`);
        return new Response(text, { status: r.status, headers: { "content-type": r.headers.get("content-type") ?? "" } });
      });
      try { return await work(); } finally { for (const [k, d] of kept) if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
    },
    get state() { return p.vault.snapshot().state; },
    get open() { return p.vault.snapshot().open; },
    /** How often `password` went out in readable form. */
    readable: (password) => p.sent.filter((s) => JSON.stringify([s.path, s.body, s.headers]).includes(JSON.stringify(password).slice(1, -1))).length,
  };
  pages.push(p);
  return p;
}
