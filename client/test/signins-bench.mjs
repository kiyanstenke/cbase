// The bench of the import of sign-ins: the vault's bench (vault-bench.mjs), a browser profile the test makes itself (import-bench.mjs), and the container's routes under /api/logins by the contract, with its
// real receiver for the sealed parts (server/backend/electron/server/vault/sealed.js). The real container is asked in server/backend/test/logins-import-desktop.test.js.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { newReceiver } from "../../server/backend/electron/server/vault/sealed.js";
import { importsKept } from "../import/kept.js";
import { deviceMemory } from "../vault/memory.js";
import { mac as browserOf } from "./import-bench.mjs";
import { turn } from "./vault-page-bench.mjs";

/** The container's side. `rows`: place → website → its row in the list; `got`: every part as it was opened; `parts`: every request with one. */
export function container(gw) {
  const c = { runs: new Map(), rows: new Map(), got: [], parts: [], began: [], dropped: [], listed: [], refuse: null, old: false, say: {}, projects: [{ id: "p1", name: "Storefront" }] };
  const vault = gw.echo.answer, key = (s) => `${s.kind}:${s.id}`, at = (s) => { if (!c.rows.has(key(s))) c.rows.set(key(s), new Map()); return c.rows.get(key(s)); };
  gw.echo.answer = (req, res) => {
    const reply = (status, json) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(json)); return true; };
    const u = new URL(req.url, "http://x");
    if (u.pathname === "/api/workspaces") return reply(200, [{ id: "w1", name: "Webshop", projects: c.projects }, { id: "w2", name: "Office", projects: [] }]);
    if (!u.pathname.startsWith("/api/logins/import")) return vault(req, res);
    if (c.old) return reply(404, { error: "not found" });
    (async () => {
      const chunks = [];
      for await (const x of req) chunks.push(x);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks)) : {}, id = u.pathname.split("/")[4] ?? null, what = `${req.method} ${id ? "part" : u.pathname.endsWith("s") ? "list" : "import"}`;
      const no = c.refuse?.(what, body, u);
      if (no) return reply(...no);
      if (what === "GET list") { const s = { kind: u.searchParams.get("scope"), id: u.searchParams.get("id") }; c.listed.push(key(s)); return reply(200, { imports: [...at(s)].map(([site, r]) => ({ site, ...r })), over: 0 }); }
      if (what === "DELETE list") { at(body.scope).delete(body.site); return reply(200, { ok: true, live: 0, waits: 0 }); }
      if (what === "POST import") { const importId = crypto.randomUUID(), receiver = newReceiver(null, "import"); c.runs.set(importId, { scope: body.scope, receiver, parts: new Map() }); c.began.push(body.scope); return reply(200, { importId, publicKey: receiver.publicKey, until: 1 }); }
      const run = c.runs.get(id);
      if (what === "DELETE part") { c.dropped.push(id); c.runs.delete(id); return reply(200, { ok: true }); }
      if (!run) return reply(410, { code: "OVER", error: "over" });
      c.parts.push({ id, n: body.n, site: body.site, raw: JSON.stringify(body) });
      if (!run.parts.has(body.n)) {
        const value = run.receiver.open(body.sealed, { importId: id, n: body.n, site: body.site });
        c.got.push({ scope: run.scope, site: body.site, ...value });
        at(run.scope).set(body.site, { ...value.source, cookies: value.cookies.length, storage: value.storage.length, at: 1 });
        run.parts.set(body.n, { site: body.site, cookies: { set: value.cookies.length, refused: 0 }, storage: { kept: value.storage.length, refused: 0 }, live: 0, waits: 0, over: 0, ...c.say[body.site] });
      }
      return reply(200, run.parts.get(body.n));
    })();
    return true;
  };
  /** Nobody waits for the word that an import is over. Red after so many answers of the gateway without it. */
  c.over = async (many) => { for (let i = 0; i < 200 && c.dropped.length < many; i++) await (await fetch(`${gw.base}/gw/info`)).text(); return c.dropped.length; };
  c.remove = (scope, site) => at(scope).delete(site);
  c.add = (scope, site) => at(scope).set(site, { browser: "chrome", profile: "Default", profileLabel: "Ada", device: "Mac", cookies: 1, storage: 0, at: 1 });
  return c;
}

/** This app's own browser: profile → website → names of cookies. `fail`: it takes nothing. `stuck`: a website that writes its cookies anew each time. `out`: how many it says stay out. */
export function jarOf() {
  const j = { held: new Map(), order: [], fail: false, out: 0, stuck: false,
    async put(scopes, site, cookies) { j.order.push(["put", [...scopes], site]); if (j.fail) throw new Error("full"); for (const s of scopes) j.held.set(`${s} ${site}`, cookies.map((c) => c.name)); return j.out; },
    async take(scopes, site) { j.order.push(["take", [...scopes], site]); if (j.stuck) return false; for (const s of scopes) j.held.delete(`${s} ${site}`); return true; },
    lies: () => [...j.held.keys()].sort() };
  return j;
}

/** One Mac with a browser that has these cookies. `m.browser`, `m.jar`, `m.kept`; everything the page was told is in `m.told`. */
export function desk(t, device, gw, cookies, more = {}) {
  const browser = browserOf(t, more.browser), jar = jarOf(), name = more.name ?? "one", file = path.join(gw.tmp, `${name}.json`), memory = deviceMemory(file);
  browser.write(cookies);
  let m = null;
  const kept = importsKept({ memory, host: new URL(gw.base).hostname, request: (...a) => m.request(...a), jar });
  m = device(name, { reader: browser.reader, memory, kept, openSettings: () => { m.settings++; }, ...more.vault });
  Object.assign(m, { browser, jar, kept, settings: 0, told: [], runs: () => { const s = Object.values(JSON.parse(fs.readFileSync(file, "utf8")).servers)[0]; return Object.values(s.accounts).flatMap((a) => a.imports ?? []); } });
  const { call } = m.vault;
  m.vault.call = async (...a) => { const r = await call(...a); m.told.push(r); return r; };
  return m;
}
/** Signed in, and nothing more: no vault. */
export async function signedIn(m, password) { await m.do("signIn", { username: "ada", password }); await m.do("state"); return m; }
export { turn };
