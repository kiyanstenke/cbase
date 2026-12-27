// A server with one workspace and what a test of an import needs (logins-import.test.js, logins-import-lines.test.js): parts sealed as the desktop app seals them, and played browsers.
import assert from "node:assert/strict";
import path from "node:path";
import { boundData, sealFill } from "../../gateway/vault-crypto.js";
import { DIRS } from "../electron/server/app-state.js";
import { loginsOf } from "../electron/server/logins/session.js";
import * as stock from "../electron/server/logins/stock.js";
import { Browser } from "./login-browser.mjs";
import { json, makeProject, makeWorkspace, withServer } from "./server-harness.mjs";

export const source = { browser: "chrome", profile: "Default", profileLabel: "Ada", device: "a Mac" }, VALUE = "placeholder-";
/** The Local Storage of one origin, as a part carries it. */
export const LS = (host, value = "one") => ({ origin: `https://${host}`, items: [["token", `${VALUE}${value}`]] });
let n = 0;
/** `browserOn(profile)`: which played browser. `stocks(workspaceId)`: the profiles it exchanges Local Storage with. `always`: headers of every question. */
export async function world(fn, { browserOn = () => new Browser(), stocks = () => [], always = {} } = {}) {
  await withServer(async ({ base, wsPath }) => {
    const ws = await makeWorkspace(base, "LI", wsPath), w = `ws:${ws.id}`, workspace = { kind: "workspace", id: ws.id };
    stock.setSeeded(w);
    const project = async (name) => (await makeProject(base, ws.id, path.join(wsPath, name), name)).id;
    /** Not started yet: `begin()` does. */
    const prepared = async (projectId = null, { profile = path.join(DIRS.data, "browser-profiles", `chat-t${++n}`) } = {}) => {
      const logins = loginsOf({ workspaceId: ws.id, projectId, profile, stocks: stocks(ws.id) });
      await logins.prepare();
      const browser = browserOn(profile);
      return Object.assign(browser, { logins, begin: () => logins.start(browser), end: async () => { await logins.end(); browser.save?.(); await logins.over(); } });
    };
    const start = async (...who) => { const browser = await prepared(...who); await browser.begin(); return browser; };
    const kept = (place) => stock.cookiesOf(place).map((r) => `${r.cookie.name}=${r.cookie.value.slice(VALUE.length)}`).sort();
    const ask = (method, way, body, headers = {}) => json(`${base}/api/logins/${way}`, { method, headers: { "Content-Type": "application/json", ...always, ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const begin = async (scope = workspace) => { const r = await ask("POST", "import", { scope }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
    const sealed = (key, site, value, at = 0) => ({ n: at, site, sealed: sealFill({ source, cookies: [], storage: [], ...value }, key.publicKey, boundData("import", { importId: key.importId, n: at, site }), { kind: "import" }) });
    /** One website, in an import of its own → the answer. */
    const bring = async (scope, value, site = "example.com") => { const key = await begin(scope), r = await ask("POST", `import/${key.importId}`, sealed(key, site, value)); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
    const remove = async (scope, site = "example.com") => { const r = await ask("DELETE", "imports", { scope, site }); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
    const list = async ({ kind, id }) => (await ask("GET", `imports?scope=${kind}&id=${id}`)).body.imports;
    await fn({ base, ws, w, workspace, project, prepared, start, kept, ask, begin, sealed, bring, remove, list });
  });
}
