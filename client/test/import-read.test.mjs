// What the desktop app reads of another browser on this Mac (client/import/): may it, which names, and only then the values of what was chosen. Over profiles the
// bench makes itself (import-bench.mjs), with a key of its own. Not covered here: what macOS really answers, the question for the key (client/README.md, "The vault
// window"), and a real Chromium reading the older form of Local Storage; the form of both was compared with profiles Chromium 151 wrote.
//
// The promises and what breaks them (each seen red):
//  (1) a cookie arrives with every field: for its host alone or the whole domain, partitioned, of a session (a week), with an empty value or name. Sabotages: the dot of
//      `domain` cut; `partitionKey` out; `expires` of a session as 0 ⇒ red.
//  (2) a value that does not come out exactly is "unreadable", never guessed: the hash of another host, another key, another prefix, a value in the open, a newer database.
//      Sabotages: the hash only cut off (`plain.subarray(32)` without the comparison); `r.value !== "" ? null` out; `oldest <= known` out ⇒ red.
//  (3) names cost no key: it is asked for after the choice, once, not at all when there is nothing to read, and overwritten. Sabotages: `withKey` around `websites`; `if (offered.length)` out;
//      `key.fill(0)` out ⇒ red. Why there is none is told apart: opening the browser helps only where it has no key yet. Sabotage: every error as NO_KEY ⇒ red.
//  (4) the accounts of all providers, the person's own server and what came over http are neither offered nor read, whoever names them. Sabotages: `isAccountSite(host)` out of mayGo, out of
//      refusedOrigin; `below` out of goesTo; the scheme out of mayGo; `there.has(s)` out; `isLoopback` out of isOwn; the port out of refusedOrigin; GATEWAY_COOKIE out of mayGo ⇒ red.
//  (5) the copy: a change that was broken off is taken back, a write-ahead log is read, the browser's own files stay byte for byte, nothing stays behind, also after a throw.
//      Sabotages: "-journal" or "-wal" out of BESIDE; the `finally` of inFolder out ⇒ red.
//  (6) a file that changes while it is copied is copied anew, and "busy" in the end. Sabotage: the comparison of the prints ⇒ red.
//  (7) refused is not empty: first the folder is chosen, then Full Disk Access; another folder opens nothing. Sabotages: DENIED as NO_DATA in faultOf; `chosen.add` out; the comparison of the
//      folders out ⇒ red.
//  (8) passwords: both lists of a profile, each with what cannot be taken and why, where it comes from and since when it has its password; notes. Sabotages: the second file out;
//      `blacklisted_by_user = 0` out; `list` the same for both; `hasColumns` out of `dated` ⇒ red.
//  (9) Local Storage: which of the two ways a profile has is looked at first, long values are unpacked, an unknown form is not "empty", too much is left out and said. Sabotages: the folder is read although
//      the database is newer; the key as a text; `Object.entries(localStorage)` instead of asking by number ⇒ red.
// (10) what one website may bring along. Sabotage: `o.cookies.length >= CAPS.cookies` out ⇒ red.
// (11) whose a website is, is decided as in the backend. Sabotage: `*.` out of publicSuffix here ⇒ red.
// (12) one website that cannot be read takes no other with it. Sabotages: `isLoopback(site)` out of `cookies`; `URL.canParse` out ⇒ red.
//
// Run:  node --test client/test/import-read.test.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { zstdCompressSync } from "node:zlib";
import * as backend from "../../server/backend/electron/server/vault/site.js";
import { copyAtOnce } from "../import/database.js";
import { CAPS, openValue } from "../import/profile.js";
import { levelDbReader } from "../import/storage.js";
import { GATEWAY_COOKIE, isAccountSite, markOf, publicSuffix, registeredName, websiteOf } from "../import/website.js";
import { addCookie, cookieDb, DAY, KEY, keyOf, locked, mac, NOW } from "./import-bench.mjs";

const REPO = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const PROVIDERS = JSON.parse(fs.readFileSync(path.join(REPO, "server/backend/electron/server/providers/account-sites.json"), "utf8"));
const code = (c) => (e) => { assert.equal(e.code, c, e.stack); return true; };
const only = async (m, ...sites) => { const r = await m.cookies(...sites); assert.equal(r.length, sites.length); return r[0]; };

test("(1) every field of a cookie, in the form the server keeps", async (t) => {
  const m = mac(t);
  m.write([
    { host: ".example.com", name: "whole", value: "placeholder \u00fc", httpOnly: 1, sameSite: 1, priority: 2, used: NOW + 6 },
    { name: "__Host-one", sameSite: 2, port: 8443, used: NOW + 5 },
    { host: "embed.example.net", top: "https://example.com", name: "frame", sameSite: 0, ancestor: 1, used: NOW + 4 },
    { name: "session", expires: null, used: NOW + 3 }, { name: "empty", value: "", used: NOW + 2 }, { name: "", value: "no name", priority: 0, used: NOW + 1 },
    { name: "old", expires: NOW - 1 }, { host: "www.example.net", name: "other" },
  ]);
  const r = await only(m, "example.com"), at = (NOW + 30 * DAY) / 1000, base = { path: "/", expires: at, httpOnly: false, secure: true, priority: "Medium", sourceScheme: "Secure", sourcePort: 443 };
  assert.deepEqual(r.cookies, [
    { ...base, name: "whole", value: "placeholder \u00fc", domain: ".example.com", httpOnly: true, sameSite: "Lax", priority: "High" },
    { ...base, name: "__Host-one", value: "placeholder", domain: "www.example.com", sameSite: "Strict", sourcePort: 8443 },
    { ...base, name: "frame", value: "placeholder", domain: "embed.example.net", sameSite: "None", partitionKey: { topLevelSite: "https://example.com", hasCrossSiteAncestor: true } },
    { ...base, name: "session", value: "placeholder", domain: "www.example.com", expires: NOW / 1000 + 7 * 86_400 },
    { ...base, name: "empty", value: "", domain: "www.example.com" },
    { ...base, name: "", value: "no name", domain: "www.example.com", priority: "Low" },
  ]);
  assert.deepEqual([r.state, r.left, r.tied], ["read", { unreadable: 0, expired: 1, large: 0, many: 0, storage: null }, false]);
  assert.deepEqual(await m.reader.open("chrome"), { step: "ready", profiles: [{ id: "Default", label: "Ada" }] });
  assert.deepEqual(await m.reader.browsers(), [{ id: "chrome", name: "Chrome" }]);
});

test("(1) version 23 has no hash and keeps an empty value as nothing", async (t) => {
  const m = mac(t);
  m.write([{ name: "a", value: "placeholder" }, { name: "b", raw: Buffer.alloc(0) }], { version: 23 });
  const r = await only(m, "example.com");
  assert.deepEqual([r.state, r.cookies.map((c) => [c.name, c.value])], ["read", [["a", "placeholder"], ["b", ""]]]);
});

test("(2) what does not come out exactly is unreadable", async (t) => {
  const m = mac(t), bad = {
    "the hash of another host": locked("placeholder", { host: "www.example.net" }), "no hash": locked("placeholder"), "another key": locked("placeholder", { host: "www.example.com", key: keyOf("another placeholder") }),
    "another prefix": locked("placeholder", { host: "www.example.com", prefix: "v11" }), "cut short": locked("placeholder", { host: "www.example.com" }).subarray(0, 40), "nothing": Buffer.alloc(0),
    "letters nobody can write": locked(Buffer.from([0xff, 0xfe, 0x41]), { host: "www.example.com" }), "a line break": locked("a\r\nb", { host: "www.example.com" }),
  };
  m.write([...Object.entries(bad).map(([name, raw]) => ({ name, raw })), { name: "in the open", raw: Buffer.alloc(0), plain: "placeholder" }, { name: "in the open, with a value behind it", plain: "placeholder" }, { name: "a level nobody knows", sameSite: 7 }, { host: "www.example.net", name: "good" }]);
  const [broken, good] = await m.cookies("example.com", "example.net");
  assert.deepEqual([broken.cookies, broken.state, broken.left.unreadable], [[], "unreadable", Object.keys(bad).length + 3]);
  assert.deepEqual([good.state, good.cookies.length], ["read", 1]);
  // Before version 24 only the padding speaks, and noise passes it now and then: whatever comes out of it is no text.
  let through = 0;
  for (let i = 0; i < 2_000; i++) if (openValue(KEY, locked(`placeholder ${i}`, { key: keyOf("another placeholder") })) !== null) through++;
  t.diagnostic(`${through} of 2000 values pass the padding under another key`);
  const old = mac(t);
  old.write(Array.from({ length: 300 }, (_, i) => ({ name: `n${i}`, raw: locked(`placeholder ${i}`, { key: keyOf("another placeholder") }) })), { version: 23 });
  assert.deepEqual([(await only(old, "example.com")).cookies, (await only(old, "example.com")).left.unreadable], [[], 300]);
});

test("(2) a database of a later kind is not guessed at; one that says it can still be read is", async (t) => {
  const m = mac(t);
  m.write([{}], { version: 26, compatible: 24 });
  assert.equal((await only(m, "example.com")).state, "read");
  const later = mac(t);
  later.write([{}], { version: 25 });
  for (const run of [() => later.reader.websites({ browser: "chrome", profile: "Default" }), () => later.cookies("example.com")]) await assert.rejects(run, code("UNREADABLE"));
  later.logins([{}], { version: 44, compatible: 44 });
  await assert.rejects(later.reader.logins({ browser: "chrome", profile: "Default" }), code("UNREADABLE"));
  assert.deepEqual(later.asked, []);
});

test("(3) names without a key; then one question, a key that is overwritten, and none for nothing", async (t) => {
  const m = mac(t, { lang: () => "de" }), at = { browser: "chrome", profile: "Default" };
  m.write([{ host: "www.zoo.example.com", name: "a" }, { host: "mail.example.net", name: "b" }, { host: ".example-bank.com", name: "c" }, { host: "embed.three.example", top: "https://example.com", name: "d" }]);
  m.logins([{}]);
  assert.deepEqual(await m.reader.websites(at), [{ site: "example-bank.com", mark: "bank" }, { site: "example.com", mark: null }, { site: "example.net", mark: null }], "a frame alone is no website somebody is signed in at");
  await m.reader.logins(at);
  assert.deepEqual(m.asked, []);
  const keys = [], real = crypto.createDecipheriv;
  t.mock.method(crypto, "createDecipheriv", (...a) => { keys.push(a[1]); return real(...a); });
  await m.cookies("example.com", "example.net");
  await m.reader.passwords({ ...at, ids: ["0.1"] });
  assert.deepEqual(m.asked, [{ browser: "chrome", lang: "de" }, { browser: "chrome", lang: "de" }]);
  assert.ok(keys.length >= 3 && keys.every((k) => k.every((b) => b === 0)), "a key stands in the memory still");
  assert.equal((await only(m, "four.example")).state, "empty");
  assert.deepEqual(await m.reader.passwords({ ...at, ids: ["0.99", "1.1"] }), []);
  assert.equal(m.asked.length, 2, "asked for a key with nothing to read");
});

test("(3) no key: the person said no, there is none, or the window is gone meanwhile", async (t) => {
  const m = mac(t);
  m.write([{}]);
  for (const [answer, c] of [[{ error: "cancelled" }, "CANCELLED"], [{ error: "absent" }, "NO_KEY"], ...["failed", "locked", "interaction", "unavailable"].map((error) => [{ error }, "NOT_CONFIRMED"]), [{ key: "AAAA" }, "UNREADABLE"], [{}, "UNREADABLE"]]) {
    m.answer = () => answer;
    await assert.rejects(m.cookies("example.com"), code(c));
  }
  m.answer = () => { m.reader.stop(); return { key: KEY.toString("base64url") }; };
  await assert.rejects(m.cookies("example.com"), code("CANCELLED"));
  m.answer = null;
  assert.equal((await only(m, "example.com")).state, "read");
  assert.deepEqual(m.left(), []);
});

test("(4) accounts of the providers, the own server and http: not offered, and not read when somebody names them", async (t) => {
  const m = mac(t, { server: "https://cbase.example.org:8443" }), accounts = Object.values(PROVIDERS).flat(), at = { browser: "chrome", profile: "Default" };
  assert.ok(accounts.length >= 3);
  m.write([
    ...accounts.flatMap((name) => [{ host: `.${name}`, name: "a" }, { host: `auth.${name}`, name: "b" }, { host: "frame.example.com", top: `https://${name}`, name: `in ${name}` }, { host: `x.${name}`, top: "https://www.example.com", name: `of ${name}` }]),
    { host: "cbase.example.org", name: "own" }, { host: ".example.org", name: "reaches the own" }, { host: "shop.example.org", name: "beside" }, { host: "example.org", name: "above, for itself alone" },
    { host: "old.example.net", name: "http", scheme: 1, secure: 0, port: 80 }, { host: "older.example.net", name: "nobody knows", scheme: 0, secure: 0 }, { host: "sure.three.example", name: "no scheme, but secure", scheme: 0 },
    { host: "localhost", name: "here", scheme: 1, secure: 0, port: 3000 }, { host: "192.0.2.7", name: "an address" },
  ]);
  assert.deepEqual((await m.reader.websites(at)).map((s) => s.site), ["example.org", "localhost", "three.example"]);
  const names = async (...sites) => (await m.cookies(...sites)).flatMap((r) => r.cookies.map((c) => c.name)).sort();
  assert.deepEqual(await names("example.org", "three.example", "localhost"), ["above, for itself alone", "beside", "here", "no scheme, but secure"]);
  const before = m.asked.length;
  assert.deepEqual(await names(...accounts, "example.net", "192.0.2.7", "cbase.example.org"), []);
  assert.equal(m.asked.length, before, "the key was asked for");
  m.logins([...accounts.map((name) => ({ url: `https://auth.${name}/login` })), { url: "https://cbase.example.org:8443/" }, { url: "http://old.example.net/" }, { url: "http://localhost:3000/", username: "dev" }]);
  assert.deepEqual((await m.reader.logins(at)).map((l) => [l.site, l.why]), [...accounts.map((name) => [`https://auth.${name}`, "account"]), ["https://cbase.example.org:8443", "server"], ["http://old.example.net", "http"], ["http://localhost:3000", null]]);
  // Whoever names a row that cannot be taken gets nothing of it.
  assert.deepEqual((await m.reader.passwords({ ...at, ids: Array.from({ length: accounts.length + 3 }, (_, i) => `0.${i + 1}`) })).map((l) => l.site), ["http://localhost:3000"]);
});

test("(4) a server on this machine is itself under every name of this machine, and its session goes nowhere", async (t) => {
  const at = { browser: "chrome", profile: "Default" }, names = ["localhost", "127.0.0.1", "[::1]", "app.localhost"];
  for (const server of names.slice(0, 3)) {
    const m = mac(t, { server: `http://${server}:7719` });
    // A cookie goes to every port: beside a server that runs here, none of it is anybody else's.
    m.write([...names.map((host) => ({ host, name: "dev", scheme: 1, secure: 0, port: 3000 })), { host: "www.example.com", name: "beside" }]);
    m.logins(names.flatMap((host) => [{ url: `http://${host}:7719/`, username: "own" }, { url: `http://${host}:3000/`, username: "dev" }]));
    assert.deepEqual((await m.reader.websites(at)).map((s) => s.site), ["example.com"], server);
    assert.deepEqual((await m.cookies("example.com", ...names)).map((r) => r.cookies.length), [1, 0, 0, 0, 0], server);
    assert.deepEqual((await m.reader.logins(at)).map((l) => [l.site, l.why]), names.flatMap((host) => [[`http://${host}:7719`, "server"], [`http://${host}:3000`, null]]), `${server}: a password belongs to one port`);
  }
  // Under a name nobody can know as the server's, or of another server, the session is told by its own name.
  assert.match(fs.readFileSync(path.join(REPO, "server/gateway/index.js"), "utf8"), new RegExp(`^const COOKIE = "${GATEWAY_COOKIE}";$`, "m"));
  const m = mac(t);
  m.write([{ host: "192-0-2-7.example.net", name: GATEWAY_COOKIE }, { host: "tunnel.example.com", name: GATEWAY_COOKIE }, { host: "www.example.com", name: "sid" }]);
  assert.deepEqual((await m.reader.websites(at)).map((s) => s.site), ["example.com"]);
  assert.deepEqual((await only(m, "example.com")).cookies.map((c) => c.name), ["sid"]);
});

test("(12) every website that is offered can be read beside the others, one of this machine too", async (t) => {
  const m = mac(t), asked = [];
  m.write([{ host: "127.0.0.1", name: "dev", scheme: 1, secure: 0, port: 3000 }, { host: "app.localhost", name: "app", scheme: 1, secure: 0, port: 8080 }, { host: "[::1]", name: "six", scheme: 1, secure: 0, port: 80 }, { name: "sid" }, { host: "www.example.net", name: "good" }, { host: "no host.example.net", name: "odd" }]);
  levelDb(m, new Date(NOW));
  m.readLevelDb = async (_folder, origins) => { asked.push(...origins); return origins.map((origin) => ({ origin, items: [["at", origin]] })); };
  const offered = (await m.reader.websites({ browser: "chrome", profile: "Default" })).map((s) => s.site);
  assert.deepEqual(offered, ["127.0.0.1", "[::1]", "app.localhost", "example.com", "example.net"]);
  const all = await m.cookies(...offered);
  assert.deepEqual(all.map((r) => [r.site, r.state, r.cookies.map((c) => c.name).sort(), r.left.storage]), [["127.0.0.1", "read", ["dev"], null], ["[::1]", "read", ["six"], null], ["app.localhost", "read", ["app"], null], ["example.com", "read", ["sid"], null], ["example.net", "partial", ["good", "odd"], "unreadable"]]);
  assert.deepEqual(asked, ["http://127.0.0.1:3000", "http://[::1]", "http://app.localhost:8080", "https://example.com", "https://www.example.com", "https://example.net", "https://www.example.net"]);
});

const bytes = (folder) => fs.readdirSync(folder).sort().map((f) => [f, crypto.createHash("sha256").update(fs.readFileSync(path.join(folder, f))).digest("hex")]);
test("(5) the copy: a change broken off, a write-ahead log, and the browser's own files untouched", async (t) => {
  const m = mac(t), file = path.join(m.profile, "Cookies");
  // In the middle of a large change: what it had before stands in the journal, the database itself is half new.
  const live = path.join(m.root, "live");
  cookieDb(live, Array.from({ length: 400 }, (_, i) => ({ host: `h${i}.example.com`, name: `n${i}` })));
  const db = new DatabaseSync(live);
  try {
    db.exec("PRAGMA cache_size = 1; PRAGMA journal_mode = DELETE; BEGIN; UPDATE cookies SET name = 'half', encrypted_value = zeroblob(3000);");
    fs.mkdirSync(m.profile, { recursive: true });
    for (const end of ["", "-journal"]) fs.copyFileSync(live + end, file + end);
  } finally { db.exec("ROLLBACK"); db.close(); }
  assert.ok(fs.readFileSync(file).includes("half"), "the change never reached the file: the test shows nothing");
  const before = bytes(m.profile), r = await only(m, "example.com");
  assert.deepEqual([r.state, r.cookies.length, r.left.many, r.cookies.some((c) => c.name === "half")], ["partial", CAPS.cookies, 400 - CAPS.cookies, false]);
  assert.deepEqual([bytes(m.profile), m.left()], [before, []]);
  // What was written last stands in the log alone, and the browser still has it open.
  const w = mac(t);
  w.write([]);
  const open = new DatabaseSync(path.join(w.profile, "Cookies"));
  try {
    open.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0;");
    addCookie(open, { name: "in the log" });
    const untouched = bytes(w.profile);
    assert.deepEqual((await only(w, "example.com")).cookies.map((c) => c.name), ["in the log"]);
    assert.deepEqual(bytes(w.profile), untouched);
  } finally { open.close(); }
});

test("(5) nothing of a copy stays: after a damaged database, a throw, a crash; and only this user can enter", async (t) => {
  const m = mac(t);
  m.write(Array.from({ length: 200 }, (_, i) => ({ name: `n${i}` })));
  const file = path.join(m.profile, "Cookies"), whole = fs.readFileSync(file), broken = Buffer.from(whole);
  broken.fill(0x5a, 8_192, whole.length - 4_096);
  for (const text of [broken, Buffer.from("no database at all, but long enough to be looked at as one"), Buffer.alloc(0)]) {
    fs.writeFileSync(file, text);
    await assert.rejects(m.cookies("example.com"), code("UNREADABLE"));
    assert.deepEqual(m.left(), []);
  }
  assert.deepEqual(m.asked, []);
  fs.writeFileSync(file, whole);
  let seen = null;
  const real = fsp.copyFile;
  t.mock.method(fsp, "copyFile", async (from, to, ...more) => { const r = await real(from, to, ...more); seen ??= [path.dirname(to), m.work].map((d) => fs.statSync(d).mode & 0o777); return r; });
  await m.cookies("example.com");
  assert.deepEqual(seen, [0o700, 0o700]);
  fs.mkdirSync(path.join(m.work, "read-left"), { recursive: true });
  await m.reader.sweep();
  assert.deepEqual(m.left(), []);
});

test("(6) a file that changes while it is copied is copied anew, and in the end the browser is busy", async (t) => {
  const m = mac(t), from = path.join(m.root, "from"), to = path.join(m.root, "to"), real = fsp.copyFile;
  fs.writeFileSync(from, "0");
  let left = 2, copies = 0;
  t.mock.method(fsp, "copyFile", async (...a) => { copies++; await real(...a); if (left-- > 0) fs.appendFileSync(from, "+"); });
  await copyAtOnce([[from, to], [`${from}-journal`, `${to}-journal`]]);
  assert.deepEqual([copies, fs.readFileSync(to, "utf8"), fs.existsSync(`${to}-journal`)], [3, "0++", false]);
  left = Infinity;
  await assert.rejects(copyAtOnce([[from, to]]), code("BUSY"));
});

test("(7) refused is not empty: the folder by hand, then Full Disk Access, and nothing opens by itself", async (t) => {
  const m = mac(t), at = { browser: "chrome", profile: "Default" };
  m.write([{}]);
  m.logins([{}]);
  fs.chmodSync(m.folder, 0o000);
  if ((() => { try { fs.readdirSync(m.folder); return true; } catch { return false; } })()) assert.fail("nobody is refused anything here (run as root?): the test shows nothing");
  assert.deepEqual(await m.reader.browsers(), [{ id: "chrome", name: "Chrome" }], "a browser that is refused is still there");
  for (let i = 0; i < 2; i++) assert.deepEqual(await m.reader.open("chrome"), { step: "choose" });
  for (const run of [() => m.reader.websites(at), () => m.cookies("example.com"), () => m.reader.logins(at), () => m.reader.passwords({ ...at, ids: ["0.1"] })]) await assert.rejects(run, code("DENIED"));
  assert.deepEqual(await m.reader.choose("chrome"), { step: "choose", cancelled: true });
  for (const wrong of [m.home, path.dirname(m.folder)]) { m.choice = wrong; assert.deepEqual(await m.reader.choose("chrome"), { step: "choose", wrong: true }); }
  assert.deepEqual(await m.reader.open("chrome"), { step: "choose" }, "another folder counted as the right one");
  assert.deepEqual([...new Set(m.chosen)], [m.folder], "the dialog has to open in the folder it is about");
  m.choice = m.folder;
  assert.deepEqual(await m.reader.choose("chrome"), { step: "full-disk" });
  assert.deepEqual(await m.reader.open("chrome"), { step: "full-disk" });
  fs.chmodSync(m.folder, 0o700);
  assert.equal((await m.reader.open("chrome")).step, "ready");
  // One file alone can be refused, too.
  fs.chmodSync(path.join(m.profile, "Cookies"), 0o000);
  await assert.rejects(m.reader.websites(at), code("DENIED"));
  fs.chmodSync(m.profile, 0o000);
  for (const run of [() => m.reader.websites(at), () => m.reader.logins(at)]) await assert.rejects(run, code("DENIED"));
  assert.deepEqual(m.asked, []);
});

test("(7) no browser, no profile, nothing stored: said as what it is; Full Disk Access is looked at, not remembered", async (t) => {
  const m = mac(t, { profiles: { Default: { name: "Ada", active_time: 1 }, "Profile 2": { name: "", active_time: 9 }, "../../elsewhere": { name: "x" }, "..": {} } });
  assert.deepEqual(await m.reader.open("edge"), { step: "absent" });
  assert.deepEqual((await m.reader.open("chrome")).profiles, [{ id: "Profile 2", label: "Profile 2" }, { id: "Default", label: "Ada" }]);
  for (const profile of ["Default", "../../elsewhere", "Profile 3"]) for (const run of ["websites", "logins"]) await assert.rejects(m.reader[run]({ browser: "chrome", profile }), code("NO_DATA"));
  for (const browser of ["safari", "__proto__", null]) await assert.rejects(m.reader.open(browser), code("BODY"));
  fs.writeFileSync(path.join(m.folder, "Local State"), "{");
  await assert.rejects(m.reader.open("chrome"), code("UNREADABLE"));
  const proof = path.join(m.home, "Library", "Application Support", "com.apple.TCC", "TCC.db");
  assert.equal(await m.reader.fullDisk(), null);
  fs.mkdirSync(path.dirname(proof), { recursive: true });
  fs.writeFileSync(proof, "x");
  assert.equal(await m.reader.fullDisk(), true);
  fs.chmodSync(proof, 0o000);
  assert.equal(await m.reader.fullDisk(), false);
});

test("(8) passwords: both lists of a profile, what cannot be taken and why, and the notes", async (t) => {
  const m = mac(t), at = { browser: "chrome", profile: "Default" };
  m.logins([
    { note: "first\nsecond" }, { url: "https://shop.example.com/", username: "eve", password: "\u00fc placeholder" }, { url: "android://placeholder@app.example.com/" }, { url: "https://a.example.com/", realm: "android://placeholder@app.example.com/" },
    { url: "https://never.example.com/", never: 1 }, { url: "https://federated.example.com/", federation: "https://id.example.com" }, { url: "https://empty.example.com/", password: "" },
    { url: "chrome://settings/" }, { url: "https://b.example.com/", username: "x".repeat(400) }, { url: "https://c.example.com/", raw: locked("placeholder", { key: keyOf("another placeholder") }) },
    { url: "https://d.example.com/", note: Buffer.from("v99 nonsense") }, { url: "https://e.example.com/", raw: Buffer.from("placeholder") },
  ]);
  m.logins([{ url: "https://account.example.com/", password: "placeholder-2", changed: NOW }], undefined, "Login Data For Account");
  const all = await m.reader.logins(at);
  assert.deepEqual([all[0], all.at(-1)].map((l) => [l.list, l.changed]), [["mac", null], ["account", NOW]]);
  assert.deepEqual(all.map((l) => [l.id, l.site, l.username, l.why]), [
    ["0.1", "https://shop.example.com", "ada", null], ["0.2", "https://shop.example.com", "eve", null], ["0.3", null, "ada", "app"], ["0.4", null, "ada", "app"], ["0.8", null, "ada", "no-website"], ["0.9", "https://b.example.com", "", "username"],
    ["0.10", "https://c.example.com", "ada", null], ["0.11", "https://d.example.com", "ada", null], ["0.12", "https://e.example.com", "ada", null], ["1.1", "https://account.example.com", "ada", null],
  ]);
  const got = await m.reader.passwords({ ...at, ids: ["0.1", "0.2", "0.3", "0.10", "0.11", "0.12", "1.1"] });
  assert.deepEqual(got.map((l) => [l.id, l.password, l.note, l.noteLost]), [["0.1", "placeholder-1", "first\nsecond", false], ["0.2", "\u00fc placeholder", "", false], ["0.10", null, "", false], ["0.11", "placeholder-1", "", true], ["0.12", null, "", false], ["1.1", "placeholder-2", "", false]]);
  const older = new DatabaseSync(path.join(m.profile, "Login Data For Account"));
  try { older.exec("ALTER TABLE logins DROP COLUMN date_password_modified"); } finally { older.close(); }
  assert.equal((await m.reader.logins(at)).at(-1).changed, null, "a browser that keeps no such date");
  for (const ids of [[], ["0.1; DROP TABLE logins"], [1], null]) await assert.rejects(m.reader.passwords({ ...at, ids }), code("BODY"));
});

/** `LocalStorage` as Chromium writes it: `{ key: [items] }`, a value packed where it says so. */
function storageDb(file, maps, version = 1) {
  const db = new DatabaseSync(file), letters = (s) => (/^[\0-\xff]*$/.test(s) ? Buffer.concat([Buffer.from([1]), Buffer.from(s, "latin1")]) : Buffer.concat([Buffer.from([0]), Buffer.from(s, "utf16le")]));
  db.exec(`CREATE TABLE maps(row_id INTEGER PRIMARY KEY AUTOINCREMENT,storage_key BLOB NOT NULL,last_accessed INTEGER,last_modified INTEGER,total_size INTEGER);
    CREATE TABLE map_entries(map_id INTEGER NOT NULL,value_compression_type INTEGER NOT NULL,key BLOB NOT NULL,value BLOB NOT NULL,PRIMARY KEY(map_id, key)) WITHOUT ROWID; CREATE TABLE meta(key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);`);
  db.prepare("INSERT INTO meta VALUES ('version', ?)").run(String(version));
  for (const [origin, items] of Object.entries(maps)) {
    const { lastInsertRowid } = db.prepare("INSERT INTO maps (storage_key) VALUES (?)").run(Buffer.from(origin));
    for (const [k, v, packed = 0] of items) db.prepare("INSERT INTO map_entries VALUES (?, ?, ?, ?)").run(lastInsertRowid, packed, letters(k), packed === 1 ? zstdCompressSync(letters(v)) : letters(v));
  }
  db.close();
}
const levelDb = (m, at) => { const folder = path.join(m.profile, "Local Storage", "leveldb"); fs.mkdirSync(folder, { recursive: true }); for (const f of ["CURRENT", "000003.log", "LOCK", "LOG"]) { fs.writeFileSync(path.join(folder, f), f); fs.utimesSync(path.join(folder, f), at, at); } fs.utimesSync(folder, at, at); };

test("(9) Local Storage as a database: letters, long values, forms nobody knows, and too much of it", async (t) => {
  const m = mac(t), file = path.join(m.profile, "LocalStorage"), state = async (site) => { const r = await only(m, site); return [r.storage, r.state, r.left.storage]; };
  m.write([{ host: ".example.com" }, { host: "app.example.com", port: 8443 }, { host: "a.example.net" }, { host: "a.three.example" }, { host: "a.four.example" }]);
  storageDb(file, {
    "https://www.example.com/": [["token", "\u00e9 \u5bc6"], ["long", "x".repeat(5_000), 1]], "https://app.example.com:8443/": [["k", "v"]], "https://elsewhere.example.net/": [["k", "not asked for"]], "https://www.example.com/^0https://example.net": [["k", "a frame"]],
    "https://a.example.net/": [["k", "v"], ["odd", "v", 9]], "https://a.three.example/": [["k", "x".repeat(CAPS.storage + 1), 1]], "https://four.example/": [["k", "x".repeat(600_000)]], "https://a.four.example/": [["k", "x".repeat(600_000)]],
  });
  assert.deepEqual(await state("example.com"), [[{ origin: "https://www.example.com", items: [["long", "x".repeat(5_000)], ["token", "\u00e9 \u5bc6"]] }, { origin: "https://app.example.com:8443", items: [["k", "v"]] }], "read", null]);
  assert.deepEqual(await state("example.net"), [[], "partial", "unreadable"]);
  assert.deepEqual(await state("three.example"), [[], "partial", "large"]);
  assert.deepEqual(await state("four.example"), [[], "partial", "large"], "two that fit alone and not together");
  fs.rmSync(file);
  storageDb(file, { "https://www.example.com/": [["k", "v"]] }, 2);
  assert.deepEqual(await state("example.com"), [[], "partial", "unreadable"], "a later form was read, or taken for empty");
});

test("(9) Local Storage as a folder: read by a Chromium over a copy; of two the one written last", async (t) => {
  const m = mac(t), seen = [];
  m.write([{ host: "www.example.com" }]);
  levelDb(m, new Date(NOW));
  m.readLevelDb = async (folder, origins) => { seen.push([fs.readdirSync(path.join(folder, "Local Storage", "leveldb")).sort(), origins]); return origins.map((origin) => ({ origin, items: origin.includes("www") ? [["from", "the folder"]] : [] })); };
  assert.deepEqual((await only(m, "example.com")).storage, [{ origin: "https://www.example.com", items: [["from", "the folder"]] }]);
  assert.deepEqual(seen, [[["000003.log", "CURRENT"], ["https://example.com", "https://www.example.com"]]]);
  const file = path.join(m.profile, "LocalStorage");
  storageDb(file, { "https://www.example.com/": [["from", "the database"]] });
  fs.utimesSync(file, new Date(NOW + DAY), new Date(NOW + DAY));
  assert.deepEqual((await only(m, "example.com")).storage[0].items, [["from", "the database"]]);
  fs.utimesSync(file, new Date(NOW - DAY), new Date(NOW - DAY));
  assert.deepEqual((await only(m, "example.com")).storage[0].items, [["from", "the folder"]]);
  m.readLevelDb = async () => { throw new Error("placeholder"); };
  assert.deepEqual([(await only(m, "example.com")).state, m.left()], ["partial", []]);
});

test("(9) the window that reads the folder: every request is answered here, and it is gone afterwards", async () => {
  const made = [], handled = {}, denied = [];
  const ses = { protocol: { handle: (scheme, fn) => { handled[scheme] = fn; } }, setPermissionRequestHandler: (fn) => fn(null, "media", (yes) => denied.push(yes)), setPermissionCheckHandler: (fn) => denied.push(fn()) };
  let fails = false;
  // As the real one: its entries are properties, and one that is called like something of the prototype is seen by number alone.
  class Storage {
    #all;
    constructor(all) { this.#all = new Map(Object.entries(all)); for (const [k, value] of this.#all) if (!(k in Storage.prototype)) Object.defineProperty(this, k, { value, enumerable: true }); }
    get length() { return this.#all.size; }
    key(i) { return [...this.#all.keys()][i] ?? null; }
    getItem(k) { return this.#all.get(k) ?? null; }
    clear() { this.#all.clear(); }
  }
  class BrowserWindow {
    constructor(o) { this.o = o; made.push(this); this.webContents = { setWindowOpenHandler: (fn) => denied.push(fn().action !== "deny"), executeJavaScript: async (code) => new Function("localStorage", "Storage", `return ${code}`)(new Storage(this.at.includes("large") ? { k: "x".repeat(CAPS.storage + 1) } : { k: this.at, key: "1", length: "2", clear: "3", getItem: "4" }), Storage) }; }
    async loadURL(u) { if (fails) throw new Error("placeholder"); this.at = u; }
    destroy() { this.gone = true; }
  }
  const read = levelDbReader({ BrowserWindow, session: { fromPath: (folder, o) => { ses.at = [folder, o]; return ses; } } });
  assert.deepEqual(await read("/copy", ["https://a.example.com", "https://large.example.com"]), [{ origin: "https://a.example.com", items: [["k", "https://a.example.com/"], ["key", "1"], ["length", "2"], ["clear", "3"], ["getItem", "4"]] }, { origin: "https://large.example.com", why: "large" }]);
  const { show, webPreferences: w } = made[0].o;
  assert.deepEqual([show, w.session === ses, w.sandbox, w.contextIsolation, w.nodeIntegration, w.preload, ses.at[0]], [false, true, true, true, false, undefined, "/copy"]);
  for (const scheme of ["https", "http"]) { const r = handled[scheme]({ url: `${scheme}://a.example.com/x.js` }); assert.match(r.headers.get("content-security-policy"), /^default-src 'none'$/); assert.doesNotMatch(await r.text(), /script/); }
  assert.deepEqual(denied, [false, false, false]);
  fails = true;
  await assert.rejects(read("/copy", ["https://a.example.com"]));
  assert.ok(made.length === 2 && made.every((x) => x.gone), "a window nobody sees stayed open");
});

test("(10) what one website may bring along: the cookies used last, none that is too large", async (t) => {
  const m = mac(t);
  m.write([...Array.from({ length: CAPS.cookies + 5 }, (_, i) => ({ name: `n${i}`, used: NOW + i })), { host: "www.example.net", name: "n", value: "x".repeat(CAPS.cookie) }, { host: "www.example.net", name: "fits", value: "x".repeat(CAPS.cookie - 4) }]);
  const [many, large] = await m.cookies("example.com", "example.net");
  assert.deepEqual([many.cookies.length, many.cookies[0].name, many.cookies.some((c) => c.name === "n4"), many.left.many, many.state], [CAPS.cookies, `n${CAPS.cookies + 4}`, false, 5, "partial"]);
  assert.deepEqual([large.cookies.map((c) => c.name), large.left.large, large.state], [["fits"], 1, "partial"]);
  for (const sites of [[], "example.com", [1], Array.from({ length: CAPS.websites + 1 }, (_, i) => `n${i}.example`)]) await assert.rejects(m.reader.cookies({ browser: "chrome", profile: "Default", sites }), code("BODY"));
});

test("(11) whose a website is: the rules and the lists of the backend; the marks", () => {
  const part = (text, name) => { const at = text.indexOf(`export function ${name}(`); assert.ok(at > 0, name); return text.slice(at, text.indexOf("\n}\n", at)); };
  const [ours, theirs] = ["client/import/website.js", "server/backend/electron/server/vault/site.js"].map((f) => fs.readFileSync(path.join(REPO, f), "utf8"));
  for (const name of ["publicSuffix", "registeredName"]) assert.equal(part(ours, name), part(theirs, name), `${name} is another one here`);
  for (const host of ["login.example.co.uk", "a.b.example.com", "x.github.io", "github.io", "a.kawasaki.jp", "b.a.kawasaki.jp", "city.kawasaki.jp", "com", "192.0.2.1", "localhost", "example.com."]) {
    assert.deepEqual([publicSuffix(host), registeredName(host)], [backend.publicSuffix(host), backend.registeredName(host)], host);
  }
  assert.deepEqual(["localhost", "app.localhost", "127.0.0.1", "192.0.2.1", "a.example.com"].map(websiteOf), ["localhost", "app.localhost", "127.0.0.1", null, "example.com"]);
  for (const name of Object.values(PROVIDERS).flat()) assert.deepEqual([name, `a.${name}`, `not${name}`].map(isAccountSite), [true, true, false], name);
  assert.deepEqual(["my-bank.example", "webmail.example", "example.com"].map(markOf), ["bank", "mail", null]);
});
