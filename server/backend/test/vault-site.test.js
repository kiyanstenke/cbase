// Which website a login belongs to (server/vault/site.js), as a table, and the same rule at the gateway (server/gateway/vault-grants.js).
//
//   (1) What an address is worth: its origin, whether a login may be typed there. Other schemes, http, addresses, ports, dots, users.
//   (2) An entry fits exactly its origins: no subdomain, no parent, no other port or scheme, no look-alike in another script.
//   (3) One website or two: endings of the list, wildcards and exceptions, private endings, ports and spellings of this machine.
//   (4) A form in a frame, and where a form may send a password to.
//   (5) The gateway: whatever counts as fillable here it accepts as an origin and matches by the same letters, and both call the same
//       addresses readable on the way. Its regular expression is read out of its file; if it is not found there, this is red.
//   (6) The list is whole, sorted, ASCII; the names for an entry have the contract's form.
//   (7) An answer over http that came straight from this machine or a project, by the other end of its connection.
//
// Sabotages, each red in the test of its number: `safeOnTheWay` always true, the dot at the end allowed (1); `fits` with `sameWebsite` (2);
// no wildcard, no exception, `registeredName` as the last two labels, no question for the port, each spelling of this machine for itself (3); `around` not asked, `mayBeSentTo` without
// `safeOnTheWay` (4); `cbase` out of MACHINE (5); the port not asked, every address taken for a project's (7).
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { cameStraight, domainsOf, fillable, fits, mayBeSentTo, originOf, publicSuffix, refusedPlace, registeredName, sameWebsite, safeOnTheWay } from "../electron/server/vault/site.js";
import { candidatesFor, openedRequest, mayStand } from "../../gateway/vault-grants.js";
import { LIMITS } from "../../gateway/vault-contract.js";

// address → [origin, fillable]
const ADDRESSES = {
  "https://login.example.com/a?b#c": ["https://login.example.com", true],
  "HTTPS://LOGIN.Example.COM:443/": ["https://login.example.com", true],
  "https://login.example.com:8443/": ["https://login.example.com:8443", true],
  "https://bank.example@evil.example/": ["https://evil.example", true],
  "https://bank.example:pw@evil.example:444/": ["https://evil.example:444", true],
  "https://example.com./": ["https://example.com.", false],
  "http://example.com/": ["http://example.com", false],
  "http://192.168.0.7/": ["http://192.168.0.7", false],
  "http://0.0.0.0:3000/": ["http://0.0.0.0:3000", false],
  "http://localhost.example.com/": ["http://localhost.example.com", false],
  "http://127.0.0.1.example.com/": ["http://127.0.0.1.example.com", false],
  "https://192.0.2.1/": ["https://192.0.2.1", true],
  "https://[2001:db8::1]:444/": ["https://[2001:db8::1]:444", true],
  "http://localhost:3000/login": ["http://localhost:3000", true],
  "http://app.localhost/": ["http://app.localhost", true],
  "http://127.1:80/": ["http://127.0.0.1", true],
  "http://2130706433/": ["http://127.0.0.1", true],
  "http://[::1]:5173/": ["http://[::1]:5173", true],
  "http://shop.cbase:8080/": ["http://shop.cbase:8080", true],
  "http://cbase/": ["http://cbase", false],
  "https://b\u00fccher.example/": ["https://xn--bcher-kva.example", true],
  "https://ex\u0430mple.com/": ["https://xn--exmple-4nf.com", true], // a Cyrillic a
  "https://e\uff58ample.com/": ["https://example.com", true], // a full-width x is the same name
  "about:blank": [null, false], "about:srcdoc": [null, false], "data:text/html,x": [null, false], "file:///etc/hosts": [null, false],
  "blob:https://example.com/0-1": [null, false], "javascript:1": [null, false], "chrome://settings": [null, false], "ftp://example.com/": [null, false],
  "wss://example.com/": [null, false], null: [null, false], "": [null, false], "example.com": [null, false], "https://": [null, false],
};
ADDRESSES[`https://${"a.".repeat(160)}example.com/`] = [null, false];

test("(1) what an address is worth", () => {
  for (const [address, [origin, ok]] of Object.entries(ADDRESSES)) {
    assert.equal(originOf(address), origin, address);
    assert.equal(fillable(origin), ok, `fillable: ${address}`);
  }
  assert.equal(fillable("https://example.com/"), false, "an address is no origin");
  assert.equal(fillable("null"), false, "a frame without an origin");
});

test("(2) an entry fits exactly its origins", () => {
  const sites = ["https://login.example.com", "http://localhost:3000"];
  for (const origin of sites) assert.ok(fits(origin, sites));
  for (const origin of ["https://example.com", "https://www.example.com", "https://a.login.example.com", "https://login.example.com:8443", "http://login.example.com", "https://login.example.com.",
    "https://login.example.com.evil.example", "https://xn--exmple-4nf.com", "http://localhost:3001", "https://localhost:3000", "http://127.0.0.1:3000", "null", ""]) assert.equal(fits(origin, sites), false, origin);
  assert.equal(fits("http://example.com", ["http://example.com"]), false, "not even its own, when everybody can read it");
});

test("(3) one website or two", () => {
  const suffixes = { "www.example.com": "com", "example.co.uk": "co.uk", "a.github.io": "github.io", "github.io": "github.io", "foo.ck": "foo.ck", "a.foo.ck": "foo.ck", "www.ck": "ck",
    "city.kobe.jp": "kobe.jp", "a.b.kobe.jp": "b.kobe.jp", "host.unknown-ending": "unknown-ending", localhost: "localhost" };
  for (const [host, suffix] of Object.entries(suffixes)) assert.equal(publicSuffix(host), suffix, host);
  const names = { "a.b.example.co.uk": "example.co.uk", "co.uk": null, "x.y.github.io": "y.github.io", "www.ck": "www.ck", "a.www.ck": "www.ck", "192.0.2.1": null, "[::1]": null, localhost: null, "example.com.": null };
  for (const [host, name] of Object.entries(names)) assert.equal(registeredName(host), name, host);
  const one = [["https://www.example.com", "https://login.example.com"], ["https://example.com:8443", "https://example.com"], ["http://localhost:1", "http://localhost:1"], ["https://a.b.example.co.uk", "https://example.co.uk"], ["http://a.shop.cbase:80", "http://shop.cbase"],
    ["http://localhost:3000", "http://127.0.0.1:3000"], ["http://[::1]:3000", "http://a1.localhost:3000"], ["http://127.0.0.2:3000", "http://localhost:3000"]];
  const two = [["https://a.example.co.uk", "https://b.other.co.uk"], ["https://one.github.io", "https://two.github.io"], ["https://example.com", "http://example.com"], ["http://localhost:1", "http://localhost:2"],
    ["http://127.0.0.1:1", "http://127.0.0.1:2"], ["https://192.0.2.1", "https://192.0.2.1:444"], ["https://example.com", "https://xn--exmple-4nf.com"], ["https://example.com", "https://example.com.evil.example"],
    ["http://shop.cbase", "http://blog.cbase"], ["http://localhost:3000", "http://192.0.2.1:3000"], ["http://localhost:3000", "http://127.0.0.1:3001"], ["http://shop.cbase:1", "http://a.shop.cbase:2"], ["https://example.com", null], [null, null]];
  for (const [a, b] of one) assert.ok(sameWebsite(a, b) && sameWebsite(b, a), `${a} ${b}`);
  for (const [a, b] of two) assert.ok(!sameWebsite(a, b) && !sameWebsite(b, a), `${a} ${b}`);
});

test("(4) a form in a frame, and where it may send a password", () => {
  const login = "https://login.example.com", www = "https://www.example.com";
  for (const [origin, around, refused] of [
    [login, [], null], [login, [www], null], [login, [www, "https://example.com"], null], [login, ["https://evil.example"], "foreign_frame"],
    [login, [www, "https://evil.example"], "foreign_frame"], [login, ["https://evil.example", www], "foreign_frame"], [null, [www], "foreign_frame"], [login, [null], "foreign_frame"],
    ["http://example.com", [], "unsupported"], [login, ["http://www.example.com"], "foreign_frame"], [null, [], "unsupported"], ["https://example.com.", [], "unsupported"],
  ]) assert.equal(refusedPlace(origin, around), refused, `${origin} in ${around}`);
  for (const to of [`${login}/x`, `${www}/session`, "https://example.com:9000/"]) assert.ok(mayBeSentTo(login, to), to);
  for (const to of ["https://evil.example/", "http://login.example.com/", "javascript:void 0", "data:,", "mailto:a@example.com", ""]) assert.ok(!mayBeSentTo(login, to), to);
  assert.ok(!mayBeSentTo("http://localhost:3000", "http://localhost:4000/"));
  assert.ok(!mayBeSentTo("http://example.com", "http://example.com/session"), "the same website, but in the open");
});

test("(5) the gateway goes by the same rule", () => {
  const publicKey = Buffer.from("BGsX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKWT-NC4v4af5uO5-tKfA-eFivOM1drMV7Oy7ZAaDe_UfU", "base64url").toString("base64url"); // the curve's own base point
  const origins = [...new Set(Object.values(ADDRESSES).map(([o]) => o).filter(Boolean))];
  assert.ok(origins.length > 15);
  for (const origin of origins) {
    assert.equal(safeOnTheWay(origin), mayStand(origin), origin);
    const id = "r".repeat(16);
    const request = openedRequest(id, { requestId: id, purpose: "login", origin, topOrigin: origin, workspaceId: "w", projectId: null, chatId: "c", agentId: null, reason: "", fields: ["username", "password"], publicKey });
    if (fillable(origin)) assert.equal(request?.origin, origin, `the gateway takes ${origin}`);
    if (!request) continue;
    for (const site of origins) {
      const entry = { id: "e", sites: [site], username: "ada", hasPassword: true, hasTotp: false, scopes: [{ kind: "all", id: "" }], standing: false, standingTotp: false, rejectedAt: null };
      assert.equal(fits(origin, [site]), fillable(origin) && candidatesFor([entry], request).length === 1, `${origin} for an entry of ${site}`);
    }
  }
  assert.equal(originOf(`https://${"a".repeat(LIMITS.site - 12)}.com`)?.length, LIMITS.site);
  assert.equal(originOf(`https://${"a".repeat(LIMITS.site - 11)}.com`), null);
});

test("(6) the list, and the names for an entry", (t) => {
  const text = fs.readFileSync(new URL("../electron/server/vault/public-suffixes.txt", import.meta.url), "utf8");
  const lines = text.split("\n");
  assert.equal(lines.pop(), "");
  assert.ok(lines.length > 5000 && ["com", "co.uk", "github.io", "*.ck", "!www.ck"].every((l) => lines.includes(l)));
  assert.deepEqual(lines, [...new Set(lines)].sort());
  assert.deepEqual(lines.filter((l) => !/^(!|\*\.)?[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(l)), []);
  t.diagnostic(`${lines.length} rules`);
  assert.deepEqual(domainsOf(["https://login.example.com", "https://sso.example.net:1", "https://www.example.com", "http://127.0.0.1:1", "http://localhost:3"]), ["example.com", "example.net", "localhost"]);
});

test("(7) straight from this machine", () => {
  for (const [address, from, straight] of [
    ["http://localhost:5173/x", "127.0.0.1 5173", true], ["http://localhost:5173/", "[::1] 5173", true], ["http://localhost:5173/", "::1 5173", true], ["http://localhost/", "127.0.0.1 80", true],
    ["http://shop.cbase:3000/", "172.18.0.4 3000", true], ["http://shop.cbase:3000/", "127.0.0.1 3000", true],
    ["http://localhost:5173/", "127.0.0.1 8080", false], ["http://localhost:5173/", "10.0.0.7 5173", false], ["http://localhost:5173/", " ", false], ["http://localhost:5173/", "", false],
    ["http://shop.cbase:3000/", "172.18.0.4 3128", false], ["http://shop.cbase:3000/", "203.0.113.7 3000", false], ["http://shop.cbase:3000/", "192.0.2.4 3000", false],
  ]) assert.equal(cameStraight(address, from), straight, `${address} from ${from}`);
});
