// What of an import may come in (electron/server/logins/incoming.js), on its own. That it is asked, and what happens then: logins-import.test.js.
//   (1) never: the accounts of every provider, this server and its session cookie, what was sent in the open. By itself, below it, and as the page around a frame
//   (2) the desktop app and this server refuse the same: the same cases through both, the same caps, the same name of the gateway's cookie and header
//   (3) a cookie is taken in the form the stock keeps, or not at all; nothing else that came with it is
//   (4) another website's cookie or origin is not taken; a website is a registered name or a host of this machine
//   (5) more than may come, or no such form: nothing of it
//   (6) which hosts are this server's: behind a gateway only what that says, and nothing is not "none"
//   (7) what the desktop app reads out of a browser's database comes in as it is, every kind of it
//
// Sabotages, each seen red: a provider out of ACCOUNT_SITES, `top` not asked in cookieFrom, the dot not asked in goesHome, GATEWAY_COOKIE not asked, the last line of cookieFrom always the cookie, isOwn without the
// names of this machine ⇒ (1); a cap changed, the name of the cookie ⇒ (2); sourceScheme as it came, the week for a session, `...c` in place of the fields ⇒ (3); cookieIsUnder not asked, `below` with a plain ending,
// registeredName not asked ⇒ (4); each comparison of TOO_LARGE, isItem ⇒ (5); the host of the request behind a gateway, `[]` for nothing ⇒ (6); another name for a field of the cookie, `partitionKey` as a text ⇒ (7).
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { CAPS, SESSION_DAYS as THEIR_DAYS, cookiesOf } from "../../../client/import/profile.js";
import * as app from "../../../client/import/website.js";
import { PUBLIC_HOST_HEADER } from "../../gateway/vault-contract.js";
import { GATEWAY_COOKIE, HOST_HEADER, IMPORT_MAX, SESSION_DAYS, checkSite, ownHosts, readPart } from "../electron/server/logins/incoming.js";

const read = (file) => fs.readFileSync(new URL(file, import.meta.url), "utf8");
const PROVIDERS = JSON.parse(read("../electron/server/providers/account-sites.json"));
const NOW = 1_800_000_000_000, OWN = ["cbase.example.org"], source = { browser: "chrome", profile: "Default", profileLabel: "Ada", device: "a Mac" };
const cookie = (over = {}) => ({ name: "sid", value: "placeholder", domain: ".example.com", path: "/", expires: NOW / 1000 + 100, httpOnly: true, secure: true, sameSite: "Lax", priority: "High", sourceScheme: "Secure", sourcePort: 8443, ...over });
const part = (cookies = [], storage = [], site = "example.com", own = OWN) => readPart({ source, cookies, storage }, site, own, NOW);
const taken = (c, site, own) => part([c], [], site, own).cookies.length === 1;
const around = (host) => ({ partitionKey: { topLevelSite: `https://${host}`, hasCrossSiteAncestor: true } });

test("(1) never: an account of a provider, this server, what was sent in the open", () => {
  const accounts = Object.values(PROVIDERS).flat();
  assert.deepEqual([Object.keys(PROVIDERS).sort(), accounts.length >= 6], [["claude", "codex", "openrouter"], true]);
  for (const site of accounts) {
    assert.throws(() => part([cookie({ domain: `.${site}` })], [], site), { code: "EXCLUDED" }, site);
    assert.equal(taken(cookie({ domain: "widget.example.com", ...around(site) })), false, `a frame in ${site}`);
    assert.equal(taken(cookie({ domain: `.${site}`, ...around("example.com") })), false, `${site} in a frame`);
  }
  assert.ok(taken(cookie({ domain: "widget.example.com", ...around("example.net") })), "the counter-test");
  // This server: a cookie of its host, and one for everything above it; its neighbour is another website.
  assert.deepEqual(["cbase.example.org", ".cbase.example.org", ".example.org", "example.org", "shop.example.org"].map((domain) => taken(cookie({ domain }), "example.org")), [false, false, false, true, true]);
  assert.deepEqual(part([], ["https://cbase.example.org", "https://shop.example.org"].map((origin) => ({ origin, items: [["k", "v"]] })), "example.org").storage.map((s) => s.origin), ["https://shop.example.org"]);
  assert.equal(taken(cookie({ name: "cbase_gw" })), false, "its session, under whatever host");
  for (const site of ["localhost", "shop.localhost", "127.0.0.1"]) assert.throws(() => checkSite(site, ["localhost"]), { code: "EXCLUDED" }, site);
  // In the open.
  const open = { secure: false, sourceScheme: "NonSecure", sourcePort: 80 };
  assert.deepEqual([taken(cookie(open)), taken(cookie({ ...open, domain: "shop.localhost" }), "shop.localhost"), taken(cookie({ secure: false }))], [false, true, true]);
  assert.deepEqual(part([], [{ origin: "http://example.com", items: [] }]).refused.storage, 1);
});

test("(2) the desktop app leaves out the same, and sends no more than may come", () => {
  const { websites, ...rest } = CAPS;
  assert.deepEqual({ ...rest, websites, perPlace: IMPORT_MAX.perPlace }, { ...IMPORT_MAX });
  assert.equal(SESSION_DAYS, THEIR_DAYS);
  assert.deepEqual([app.GATEWAY_COOKIE, /^const COOKIE = "(\w+)"/m.exec(read("../../gateway/index.js"))[1]], [GATEWAY_COOKIE, GATEWAY_COOKIE]);
  assert.equal(HOST_HEADER, PUBLIC_HOST_HEADER);
  const hosts = [...Object.values(PROVIDERS).flat().flatMap((s) => [s, `a.${s}`, `x${s}`]), "example.com", "shop.example.com", "example.org", "cbase.example.org", "a.cbase.example.org", "localhost", "a.localhost", "127.0.0.1"];
  let refused = 0;
  for (const server of ["https://cbase.example.org", "http://localhost:7000"]) {
    const own = [new URL(server).hostname];
    for (const host of hosts) {
      const site = app.websiteOf(host);
      for (const domain of [host, `.${host}`]) {
        const mine = (() => { try { return taken(cookie({ domain }), site, own); } catch (e) { assert.equal(e.code, "EXCLUDED"); return false; } })();
        assert.equal(mine, !(app.isAccountSite(host) || app.goesTo(domain, own[0])), `${domain} at ${server}`);
        if (!mine) refused++;
      }
      for (const scheme of ["https", "http"]) {
        const origin = `${scheme}://${host}`, mine = (() => { try { return part([], [{ origin, items: [["k", "v"]] }], site, own).storage.length === 1; } catch { return false; } })();
        assert.equal(mine, app.refusedOrigin(origin, new URL(server)) === null, `${origin} at ${server}`);
      }
    }
  }
  assert.ok(refused > 20 && refused < hosts.length * 4, `${refused} refused`);
});

test("(3) a cookie in the form of the stock, or not at all", () => {
  const whole = cookie(around("example.net"));
  assert.deepEqual(part([{ ...whole, size: 7, session: false, url: "https://elsewhere.example", note: "x" }]).cookies, [whole]);
  const [bare] = part([{ name: "", value: "x", domain: "Shop.example.com", path: "/", secure: true }]).cookies;
  assert.deepEqual(bare, { name: "", value: "x", domain: "shop.example.com", path: "/", expires: NOW / 1000 + 7 * 86_400, httpOnly: false, secure: true, priority: "Medium", sourceScheme: "Secure", sourcePort: 443 });
  assert.equal(part([cookie({ sourceScheme: "Unset", sourcePort: -1 })]).cookies[0].sourcePort, 443);
  assert.equal(part([cookie(), cookie({ value: "second" })]).cookies.length, 1, "one and the same");
  for (const over of [{ name: 7 }, { value: null }, { name: "a=b" }, { name: "", value: "" }, { value: "a;b" }, { value: "a\nb" }, { value: "x".repeat(4_094) }, { path: "x" }, { path: undefined }, { expires: 5 }, { expires: "soon" }, { expires: Infinity },
    { httpOnly: 1 }, { sameSite: "none" }, { sameSite: "None", secure: false }, { priority: "Top" }, { sourceScheme: "https" }, { sourcePort: 70_000 }, { sourcePort: 1.5 }, { domain: undefined }, { domain: "a b.example.com" }, { domain: "example.com:80" },
    { domain: "example.com/x" }, { partitionKey: "https://example.net" }, { partitionKey: null }, { partitionKey: { topLevelSite: "https://example.net" } }, { partitionKey: { topLevelSite: "null", hasCrossSiteAncestor: true } }, { ...around("example.net"), secure: false },
    { name: "__Secure-a", secure: false }, { name: "__Host-a" }, { name: "__Host-a", domain: "example.com", path: "/a" }]) assert.equal(taken(cookie(over)), false, JSON.stringify(over).slice(0, 80));
  assert.ok(taken(cookie({ name: "__Host-a", domain: "example.com" })) && taken(cookie({ value: "x".repeat(4_093) })) && taken(cookie({ value: "a\tb" })));
});

test("(4) one website and no other", () => {
  assert.deepEqual([".shop.example", "a.b.shop.example", ".notshop.example", "example.net", "shop.example.net"].map((domain) => taken(cookie({ domain }), "shop.example")), [true, true, false, false, false]);
  assert.deepEqual(["https://a.shop.example", "https://a.shop.example:8443", "https://notshop.example", "https://shop.example/", "https://shop.example/x", "ftp://shop.example", "x"].map((origin) => part([], [{ origin, items: [] }], "shop.example").storage.length), [1, 1, 0, 0, 0, 0, 0]);
  const r = part([cookie(), cookie({ domain: "example.net" })], [{ origin: "https://example.net", items: [] }]);
  assert.deepEqual([r.cookies.length, r.storage.length, r.refused], [1, 0, { cookies: 1, storage: 1 }]);
  for (const site of ["com", "co.uk", "a.example.com", "Example.com", "example.com.", ".example.com", "192.0.2.1", "", "https://example.com", "example.com/x", "a\nb.example", null, 7, "x".repeat(260)]) assert.throws(() => checkSite(site, OWN), { code: "BODY" }, String(site).slice(0, 30));
  for (const site of ["example.com", "example.co.uk", "localhost", "a.b.localhost", "127.0.0.1"]) checkSite(site, OWN);
});

test("(5) too much, or no such form", () => {
  const many = (n) => Array.from({ length: n }, (_, i) => cookie({ name: `c${i}` })), at = (n, items = []) => Array.from({ length: n }, (_, i) => ({ origin: `https://s${i}.example.com`, items }));
  assert.deepEqual([part(many(300)).cookies.length, part([], at(20)).storage.length, part([], [{ origin: "https://example.com", items: [["k", "x".repeat(1024 * 1024 - 1)]] }]).storage.length], [300, 20, 1]);
  for (const [name, cookies, storage] of [["cookies", many(301), []], ["origins", [], at(21)], ["words", [], at(2, [["k", "x".repeat(600_000)]])], ["letters that take more bytes", [], at(1, [["k", "\u5bc6".repeat(400_000)]])], ["all of it", [cookie({ note: "x".repeat(2 * 1024 * 1024) })], []]]) {
    assert.throws(() => part(cookies, storage), { code: "TOO_LARGE" }, name);
  }
  const good = { source, cookies: [], storage: [] };
  for (const wrong of [null, 7, "x", [], {}, { ...good, cookies: {} }, { ...good, storage: null }, { ...good, cookies: [null] }, { ...good, storage: [{ origin: "https://example.com" }] }, { ...good, storage: [{ origin: "https://example.com", items: [["k"]] }] }, { ...good, storage: [{ origin: "https://example.com", items: [["k", 1]] }] },
    { ...good, source: null }, { ...good, source: { ...source, browser: "" } }, { ...good, source: { ...source, device: undefined } }, { ...good, source: { ...source, profileLabel: "a\nb" } }]) assert.throws(() => readPart(wrong, "example.com", OWN, NOW), { code: "BODY" }, JSON.stringify(wrong)?.slice(0, 80));
  const vectors = JSON.parse(read("../../gateway/vault-vectors.json")).import.values;
  assert.deepEqual(vectors.map((v) => { const r = readPart(v.value, v.site, OWN, NOW); return [r.cookies.length, r.storage.length, r.refused, r.source.browser]; }), vectors.map((v) => [v.value.cookies.length, v.value.storage.length, { cookies: 0, storage: 0 }, v.value.source.browser]));
});

test("(6) the hosts of this server", () => {
  const behind = (header) => ownHosts({ header, host: "127.0.0.1:7000", gateway: true });
  assert.deepEqual(behind("cbase.example.org, 192.0.2.7,[::1]"), ["cbase.example.org", "192.0.2.7", "[::1]"]);
  for (const header of [undefined, "", " , ", "a b"]) assert.equal(behind(header), null, String(header));
  assert.deepEqual(ownHosts({ header: "cbase.example.org", host: "127.0.0.1:7000", gateway: false }), ["127.0.0.1"]);
});

test("(7) from the database of a browser, through the desktop app", () => {
  const db = new DatabaseSync(":memory:"), key = Buffer.alloc(16, 7), at = (seconds) => BigInt(Math.round((seconds + 11_644_473_600) * 1e6));
  const COLUMNS = ["host_key", "top_frame_site_key", "has_cross_site_ancestor", "name", "value", "encrypted_value", "path", "expires_utc", "is_secure", "is_httponly", "last_access_utc", "has_expires", "is_persistent", "priority", "samesite", "source_scheme", "source_port"];
  db.exec(`CREATE TABLE meta (key TEXT, value TEXT); INSERT INTO meta VALUES ('version', '24'), ('last_compatible_version', '24'); CREATE TABLE cookies (${COLUMNS.join(", ")})`);
  const closed = (host, value) => { const c = crypto.createCipheriv("aes-128-cbc", key, Buffer.alloc(16, " ")); return Buffer.concat([Buffer.from("v10"), c.update(crypto.createHash("sha256").update(host).digest()), c.update(value), c.final()]); };
  const add = db.prepare(`INSERT INTO cookies VALUES (${COLUMNS.map(() => "?").join(", ")})`);
  const row = (name, { host = ".example.com", top = "", expires = at(NOW / 1000 + 1_000), secure = 1, lasts = 1, priority = 1, sameSite = 1, scheme = 2, port = 443 } = {}) => add.run(host, top, top ? 1 : 0, name, "", closed(host, `v-${name}`), "/", expires, secure, 1, at(1), lasts, lasts, priority, sameSite, scheme, port);
  row("wide"); row("host", { host: "shop.example.com", port: 8443, sameSite: -1 }); row("framed", { host: "widget.example.org", top: "https://example.com", sameSite: 0, priority: 2 }); row("of-session", { lasts: 0, expires: 0n, sameSite: 2, priority: 0 }); row("before-schemes", { scheme: 0, port: -1 });
  const read = cookiesOf(db, key, ["example.com"], "cbase.example.org", NOW).get("example.com").cookies;
  db.close();
  assert.equal(read.length, 5);
  const r = part(read);
  assert.equal(r.refused.cookies, 0);
  assert.deepEqual(r.cookies, read.map((c) => (c.sourceScheme === "Unset" ? { ...c, sourceScheme: "Secure", sourcePort: 443 } : c)));
});
