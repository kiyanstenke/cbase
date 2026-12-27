// A real gateway behind the fixture, for the UI tests of the sign-in and the password vault: server/gateway/gateway-harness.mjs in a throwaway folder,
// with the fixture's own routes as the user's container. `POST /fixture/vault-gateway { do, … }`; the answer to `start` names the address.
//   start  { legacy?, vault?, logins? }  a new one in place of the one before: "root" (admin) and "ada" with a password of her own. `legacy`: ada's account is one
//                                        from before 0.16. `vault`: she has one, with `logins` (default 3) in it
//   reset  { }                           an administrator sets ada's password anew
//   again  { }                           the vault is deleted and set up anew by another device
//   behind { revision? , keyGen? }       the server was set back: the numbers in its database
//   change { username, password } · remove { username } · allow { username, code? }   another device writes, or gives a standing permission
//   place  { username, scopes }          the places of a login · never { origin }   a website whose logins are never offered for saving
//   noPassword { }                       the wrap of the password is gone, as after a lost key file: only devices open the vault
//   browsers { away }                    the environment does not answer about its browsers
//   hold   { on }                        the gateway stands still: what the app has sent stays under way
//   opens  { password }                  whether this password signs ada in, as another device would try it: `{ ok }`
//   signOut { }                          ada's sessions end, as if she had been signed out elsewhere
//   login  { site?, frame?, agent?, account?, code?, quiet? }   an agent of the main chat waits for a sign-in (logins.mjs). `frame`: the page around the form; `quiet`: its rows lie before the
//                                        loaded window, so only `GET …/logins` knows it
//   outcome { status, site? }            what the filled form came to · `card { … }` anything else the backend writes on the card
//   add    { count }                     that many more logins for the website of the first one
//   lose   { on }                        the container takes a value and its answer gets lost
//   notNow { code?, status?, detail? }   the page of the agent can't be answered (logins.mjs); without a code it can again
//   field  { kind?, site?, agent? }      the person at the streamed browser stepped into a field (logins.mjs browserContainer); `agent`: one waits for this very sign-in · formEnds { status } what that form came to
//   typed  { password, username?, kind? }   the website took what was typed there: the offer to save
//   imports { sites, failing? }          websites whose sign-in was imported, the same at every place; `failing`: the list cannot be read
//   stop   { }
// `GET` tells what the server holds. Every value is made up here (PASSWORDS) and lives as long as the folder.
import crypto from "node:crypto";
import path from "node:path";
import { sayToViewers, upgradeBrowserStream } from "./browser-stream.mjs";
import { browserContainer, loginContainer } from "./logins.mjs";
import { NEXT, S, SERVICES_AGENT_BROWSER, body, browserId, chatEvent, chatId, globalEvent, json, projectId, workspaceId } from "./state.mjs";

export const PASSWORDS = { own: "anchor velvet cactus orbit tulip", reset: "reset-placeholder", root: "root-placeholder" };
const LOGINS = [
  { sites: ["https://shop.example.com"], username: "ada@example.com", password: "placeholder/one", note: "Customer number 1024", totp: { secret: "GEZDGNBVGY3TQOJQ", algorithm: "SHA1", digits: 6, period: 30 } },
  { sites: ["https://git.example.org:8443"], username: "ada", password: "placeholder/two", scopes: [{ kind: "workspace", id: "10000000-0000-4000-8000-000000000001" }] },
  { sites: ["http://printer.local"], username: "admin", password: "placeholder/three" },
];
let running = null;
let handle = null;
/** The entry gives its own request handler, which becomes the user's container. */
export const answerAsContainer = (fixture) => { handle = fixture; };

/** A step the gateway refused is a fault of the test, never a silent one. */
const must = async (step) => { const r = await step; if (r.status !== 200) throw new Error(`the gateway answered ${r.status}: ${r.text}`); return r; };

async function start({ legacy = false, vault = false, logins = LOGINS.length }) {
  await stop();
  const [{ prepareSetup }, { newDevice, passwordKeys }, { DatabaseSync }] = await Promise.all([
    import("../../../server/gateway/gateway-harness.mjs"), import("../../../server/gateway/vault-device.mjs"), import("node:sqlite")]);
  const gw = await prepareSetup();
  // No card, notice or row of the test before.
  S.addenda = [];
  S.notices = [];
  let quiet = false;
  const waiting = loginContainer({ chatId, workspaceId, projectId, announce: globalEvent, publish: (card) => {
    if (quiet) return;
    S.addenda.push({ role: "login", text: JSON.stringify(card), ts: Date.now(), attachments: [] });
    chatEvent({ type: "harness", subtype: "login", card });
  } });
  running = { logins: waiting, web: browserContainer({ gate: waiting, browserId, say: sayToViewers }), quietly: (on) => { quiet = on; }, gw, passwordKeys, database: () => {
    const db = new DatabaseSync(path.join(gw.data, "gateway.db"));
    // The gateway may be writing right now: without waiting the answer to the test would be an error.
    db.exec("PRAGMA busy_timeout = 5000");
    return db;
  } };
  gw.users.createUser({ username: "root", password: PASSWORDS.root, role: "admin" });
  const ada = gw.users.createUser({ username: "ada", password: legacy ? PASSWORDS.own : PASSWORDS.reset, role: "user" });
  running.id = ada.id;
  if (legacy) {
    const { hash, salt } = await gw.users.newPassword(PASSWORDS.own), db = running.database();
    db.prepare("UPDATE users SET kdf_scheme = 1, kdf_salt = NULL, kdf_iterations = NULL, kdf_hash = NULL, raw_seen_at = NULL, provisional = 0, pass_hash = ?, salt = ? WHERE id = ?").run(hash, salt, ada.id);
    db.close();
  }
  gw.echo.answer = (req, res) => {
    // The gateway asks for notices itself all the time; what a test wrote there comes from the fixture.
    if (req.url.startsWith("/api/services/events") && !S.notices.length) return false;
    // The agent's browser, where a person can sign in by hand.
    if (req.url.startsWith("/api/browsers") && req.method === "GET" && req.url.split("?")[0] === "/api/browsers") return running?.browsersAway ? json(res, 502, { error: "away" }) ?? true : json(res, 200, { browsers: waiting.cards().length ? [{ ...SERVICES_AGENT_BROWSER, profile: `chat-${chatId}`, chatId, agentId: "" }] : [] }) ?? true;
    const at = new URL(req.url, "http://x").pathname;
    if (at === "/api/logins/imports" && running?.imports) {
      const { sites, failing } = running.imports;
      if (failing) { json(res, 503, { error: "The kept sign-ins cannot be opened on this server.", code: "STOCK" }); return true; }
      if (req.method === "GET") { json(res, 200, { imports: sites.map((site, i) => ({ site, browser: "chrome", profile: "Default", profileLabel: "Work", device: "Studio", cookies: 3, storage: i, at: 1_798_113_600_000 })), over: 0 }); return true; }
      void body(req).then((b) => { running.imports.sites = sites.filter((s) => s !== b.site); running.removed = b; json(res, 200, { ok: true, live: 0, waits: 1 }); });
      return true;
    }
    void running.web.answer(req, res).then((done) => done || waiting.answer(req, res)).then((done) => done || handle(req, res));
    return true;
  };
  gw.echo.upgrade = upgradeBrowserStream;
  await gw.start();
  if (legacy) return;
  const device = running.device = newDevice(gw.base);
  const { keys } = await device.signIn("ada", PASSWORDS.reset);
  running.keys = await passwordKeys(PASSWORDS.own);
  await must(device.ask("POST", "/gw/account/password", { currentProof: keys.proof, proof: running.keys.proof, salt: running.keys.salt, iterations: running.keys.iterations }));
  if (vault) await fill(logins);
}
async function fill(count) {
  const { device, keys } = running;
  await must(device.createVault(keys));
  for (let i = 0; i < count; i++) await must(device.add(LOGINS[i] ?? { sites: [`https://site-${i}.example.com`], username: `ada+${i}@example.com` }));
}
async function stop() {
  // One that stands still would not hear that it has to go.
  if (running?.held) process.kill(running.gw.pid(), "SIGCONT");
  await running?.gw.end();
  running = null;
}
async function write(b) {
  const { device } = running, { entries } = (await device.ask("GET", "/gw/vault")).json;
  const e = entries.find((x) => x.username === b.username);
  if (b.do === "allow") {
    const { password, totp } = LOGINS.find((l) => l.username === b.username);
    return device.vault("PUT", `/gw/vault/entries/${e.id}/standing`, { rev: e.rev, password, totp: b.code ? totp : null });
  }
  if (b.do === "remove") return device.vault("DELETE", `/gw/vault/entries/${e.id}`, { rev: e.rev });
  if (b.do === "place") return device.vault("PUT", `/gw/vault/entries/${e.id}/scopes`, { scopes: b.scopes, accessRev: e.accessRev });
  return device.vault("PUT", `/gw/vault/entries/${e.id}`, device.entryBody(e.id, { rev: e.rev, accessRev: e.accessRev, sites: e.sites, username: e.username, scopes: e.scopes, password: b.password }));
}
async function asRoot(ask) {
  const root = (await import("../../../server/gateway/vault-device.mjs")).newDevice(running.gw.base);
  await root.signIn("root", PASSWORDS.root);
  return ask(root);
}

export async function routesVaultGateway({ req, res, path: route, method }) {
  if (route !== "/fixture/vault-gateway") return NEXT;
  if (method === "GET") {
    if (!running) return json(res, 200, { running: false });
    const db = running.database();
    const one = (sql) => db.prepare(sql).get(running.id);
    const out = {
      running: true, scheme: one("SELECT kdf_scheme AS n FROM users WHERE id = ?").n, provisional: one("SELECT provisional AS n FROM users WHERE id = ?").n === 1, vault: !!one("SELECT 1 FROM vaults WHERE user_id = ?"),
      logins: one("SELECT COUNT(*) AS n FROM vault_entries WHERE user_id = ? AND deleted_at IS NULL").n, devices: one("SELECT COUNT(*) AS n FROM vault_wraps WHERE user_id = ? AND kind = 'device'").n, standing: one("SELECT COUNT(*) AS n FROM vault_standing WHERE user_id = ?").n,
      logged: running.logins.got.length, declined: running.logins.declined.length, got: running.logins.got.map((g) => g.value), card: running.logins.cards().at(-1) ?? null,
      keyGen: one("SELECT key_gen AS n FROM vaults WHERE user_id = ?")?.n ?? 0, passwords: PASSWORDS,
    };
    db.close();
    return json(res, 200, out);
  }
  const b = (await body(req)) || {};
  if (b.do === "start") {
    await start(b);
    return json(res, 200, { server: running.gw.base, passwords: PASSWORDS });
  }
  if (b.do === "imports" && running) { running.imports = { sites: b.sites ?? [], failing: b.failing === true }; return json(res, 200, { ok: true, removed: running.removed ?? null }); }
  if (b.do === "stop") { await stop(); return json(res, 200, { ok: true }); }
  if (!running) return json(res, 409, { error: "start it first" });
  if (b.do === "reset") {
    const { proof, salt, iterations } = await running.passwordKeys(PASSWORDS.reset, crypto.randomBytes(16).toString("base64url"));
    const r = await asRoot((root) => root.ask("POST", `/gw/admin/users/${running.id}/password`, { proof, salt, iterations }));
    return json(res, r.status, r.json);
  }
  if (b.do === "again") {
    await must(running.device.ask("DELETE", "/gw/vault", { proof: running.keys.proof }));
    await fill(1);
    return json(res, 200, { ok: true });
  }
  if (b.do === "behind") {
    const db = running.database();
    if (b.revision !== undefined) db.prepare("UPDATE vaults SET revision = ? WHERE user_id = ?").run(b.revision, running.id);
    if (b.keyGen !== undefined) db.prepare("UPDATE vaults SET key_gen = ? WHERE user_id = ?").run(b.keyGen, running.id);
    db.close();
    return json(res, 200, { ok: true });
  }
  if (b.do === "login") {
    const origin = b.site || "https://shop.example.com";
    running.quietly(b.quiet === true);
    const card = running.logins.wait({ origin, topOrigin: b.frame || origin, account: b.account || null, ...(b.agent ? { agentId: "agent-7", agentName: b.agent } : {}), ...(b.code ? { purpose: "code", fields: ["code"], state: "needs_code", status: "code_needed" } : {}) });
    running.quietly(false);
    return json(res, 200, { card });
  }
  if (b.do === "outcome") return json(res, 200, { card: running.logins.outcome(b.status, { origin: b.site || null }) });
  if (b.do === "card") return json(res, 200, { card: running.logins.change(b.card) });
  if (b.do === "lose") {
    running.logins.spoil = (kind, answer) => (b.on !== false && kind === "deliver" ? null : answer);
    return json(res, 200, { ok: true });
  }
  if (b.do === "notNow") { running.logins.notNow = b.code ? { code: b.code, status: b.status, detail: b.detail } : null; return json(res, 200, { ok: true }); }
  if (b.do === "hold") {
    running.held = b.on !== false;
    process.kill(running.gw.pid(), running.held ? "SIGSTOP" : "SIGCONT");
    return json(res, 200, { ok: true });
  }
  if (b.do === "opens") {
    const { newDevice } = await import("../../../server/gateway/vault-device.mjs");
    return json(res, 200, { ok: await newDevice(running.gw.base).signIn("ada", b.password).then((r) => r.status === 200, () => false) });
  }
  if (b.do === "signOut") {
    const db = running.database();
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(running.id);
    db.close();
    return json(res, 200, { ok: true });
  }
  if (b.do === "field") {
    const origin = b.site || "https://shop.example.com";
    const requestId = b.agent ? running.logins.wait({ origin, topOrigin: origin, quiet: true }).requestId : null;
    return json(res, 200, { field: running.web.field({ kind: b.kind || "login", origin, topOrigin: origin, workspaceId, requestId }) });
  }
  if (b.do === "formEnds") { running.web.outcome(b.status); return json(res, 200, { ok: true }); }
  if (b.do === "typed") return json(res, 200, { offer: running.web.offer(b.password, { username: b.username || "", kind: b.kind || "login", workspaceId }) });
  if (b.do === "browsers") { running.browsersAway = b.away !== false; return json(res, 200, { ok: true }); }
  if (b.do === "noPassword") {
    const db = running.database();
    db.prepare("DELETE FROM vault_wraps WHERE user_id = ? AND kind = 'password'").run(running.id);
    db.close();
    return json(res, 200, { ok: true });
  }
  if (b.do === "add") {
    for (let i = 0; i < b.count; i++) await must(running.device.add({ sites: LOGINS[0].sites, username: `ada+${i}@example.com` }));
    return json(res, 200, { ok: true });
  }
  if (b.do === "never") { await must(running.device.ask("PUT", "/gw/vault/never", { origin: b.origin, on: true })); return json(res, 200, { ok: true }); }
  if (["change", "remove", "allow", "place"].includes(b.do)) {
    const r = await write(b);
    return json(res, r.status, r.json);
  }
  return json(res, 400, { error: "do: start, reset, again, behind, add, change, remove, allow, place, never, noPassword, browsers, login, outcome, card, lose, notNow, hold, opens, field, formEnds, typed, signOut or stop" });
}
export const stopVaultGateway = stop;
