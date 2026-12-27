// What a browser's cookies mean for what is kept (electron/server/logins/rules.js). Pure. With real browsers: login-lines.test.js; with the state of the gateway: login-start.test.js.
//   (1) how a cookie is set: of one host alone with an address, for everything below with its domain; nothing Chromium does not take
//   (2) what a browser gets: each website whole, from the project where it is its own or the project has a copy, else from the workspace; the last changed ones win when there are too many
//   (3) which website a cookie belongs to, as a table: exactly one, also for a frame, and the project's own one first
//   (4) what has changed: new, another value, gone. What is over, what became a cookie of a session, what a full browser let go and what went at once
//
// Sabotages, each seen red: `domain` for a host alone, the scheme always https, `size` kept in stateOf ⇒ (1); `!theirs(…)` or the first filter out of `wanted`, `copies` not asked, `slice` without its order ⇒ (2);
// `own` first, the page around it, or the `try` out of homeOf ⇒ (3); `expires <=`, each of the three numbers of FULL, the crowd without cookies of a session, `CLEARED_MIN`, or half of all ⇒ (4).
import assert from "node:assert/strict";
import test from "node:test";
import { CLEARED_MIN, FILL_MAX, FULL, differences, fillOf, homeOf, stateOf, theirsOf, toSet, websiteOfHost } from "../electron/server/logins/rules.js";
import { cookieKey } from "../electron/server/logins/stock.js";

const NOW = 1_800_000_000_000, LATER = NOW / 1000 + 86_400;
const cookie = (name, over = {}) => ({ name, value: `placeholder-${name}`, domain: ".example.com", path: "/", expires: LATER, size: 20, httpOnly: true, secure: true, session: false, priority: "Medium", sourceScheme: "Secure", sourcePort: 443, ...over });
const row = (c, at = 1) => ({ key: cookieKey(c), at, cookie: c });
const names = (list) => list.map((c) => c.name);

test("(1) how a cookie is set", () => {
  const { size: _s, session: _n, ...plain } = cookie("a"), { domain: _d, ...hostless } = plain;
  const kept = (c) => [...stateOf([c]).cookies.values()][0];
  assert.deepEqual(toSet(kept(cookie("a"))), plain);
  assert.deepEqual(toSet(kept(cookie("a", { domain: "shop.example.com" }))), { ...hostless, url: "https://shop.example.com/" });
  const open = { secure: false, sourceScheme: "NonSecure", sourcePort: 80 };
  assert.deepEqual(toSet(kept(cookie("a", { domain: "127.0.0.1", ...open }))), { ...hostless, ...open, url: "http://127.0.0.1/" });
  assert.equal(toSet(kept(cookie("a", { domain: "shop.example.com", secure: false }))).url, "https://shop.example.com/", "set over TLS without being marked");
  assert.deepEqual(["login.shop.example.co.uk", "example.com", "localhost", "127.0.0.1"].map(websiteOfHost), ["example.co.uk", "example.com", "localhost", "127.0.0.1"]);
});

test("(2) what a browser gets", () => {
  const own = cookie("own", { domain: "login.example.com" }), frame = cookie("frame", { domain: ".cdn.example.net", partitionKey: { topLevelSite: "https://example.com", hasCrossSiteAncestor: true } });
  const other = cookie("other", { domain: ".example.org" }), alike = cookie("alike", { domain: ".notexample.com" });
  const workspace = [own, frame, other, alike].map((c) => row(c)), project = [cookie("mine"), cookie("former", { domain: ".example.net" })].map((c) => row(c));
  assert.deepEqual(names(fillOf({ workspace })).sort(), ["alike", "frame", "other", "own"]);
  assert.deepEqual(names(fillOf({ workspace, project, owned: ["example.com"] })).sort(), ["alike", "mine", "other"]);
  assert.deepEqual(names(fillOf({ workspace, project, owned: [] })).sort(), ["alike", "frame", "other", "own"], "a website that is no longer its own");
  const copies = new Map([["example.org", {}]]), org = row(cookie("theirs", { domain: ".example.org" }));
  assert.deepEqual(names(fillOf({ workspace, project: [...project, org], owned: ["example.com"], copies })).sort(), ["alike", "mine", "theirs"], "a copy comes whole, and nothing of it from the workspace");
  assert.deepEqual(names(fillOf({ workspace, project, owned: ["example.com"], copies })).sort(), ["alike", "mine"], "also when the project was signed out there");
  const many = Array.from({ length: FILL_MAX + 100 }, (_, i) => row(cookie(`c${i}`, { domain: ".example.org" }), 1e6 - i));
  const filled = names(fillOf({ workspace: many, project, owned: ["example.com"] }));
  assert.deepEqual([filled.length, filled.at(-1), filled.at(-2), filled.includes(`c${FILL_MAX}`)], [FILL_MAX, "mine", "c0", false], "the most important one is set last");
  assert.ok(FILL_MAX < FULL.browser, "a browser that was just filled is not full");
});

test("(3) which website a cookie belongs to, and which place has it", () => {
  const S = "example.com", O = "example.org", here = cookie("a", { domain: "login.example.com" }), elsewhere = cookie("b", { domain: "x.example.net" }), frame = cookie("c", { domain: ".example.org", partitionKey: { topLevelSite: "https://www.example.com", hasCrossSiteAncestor: true } });
  for (const [what, c, owned, copies, home, theirs] of [
    ["nobody's own", elsewhere, [], [], "example.net", false],
    ["the project's own", here, [S], [], S, true],
    ["another one is", elsewhere, [S], [], "example.net", false],
    ["the project has a copy", elsewhere, [S], ["example.net"], "example.net", true],
    ["a frame belongs to the page around it", frame, [], [], S, false],
    ["and goes with a copy of that one", frame, [O + ".uk"], [S], S, true],
    ["not with one of its own website", frame, [], ["example.net"], S, false],
    ["the project's own page around it", frame, [S], [], S, true],
    ["the project's own website in a page of another one", frame, [O], [], O, true],
    ["a page around it that is no address", { ...frame, partitionKey: { topLevelSite: "opaque", hasCrossSiteAncestor: true } }, [], [], O, false],
  ]) assert.deepEqual([homeOf(c, owned), theirsOf({ owned, copies: new Map(copies.map((site) => [site, {}])) })(c)], [home, theirs], what);
});

test("(4) what has changed", () => {
  const [a, b] = [cookie("a"), cookie("b")];
  const diff = (before, after) => { const d = differences(stateOf(before), stateOf(after), NOW); return { put: d.put.map((p) => p.cookie.value), gone: d.gone.map((g) => g.cookie.name), lapsed: d.lapsed.length, cleared: d.cleared }; };
  const nothing = { put: [], gone: [], lapsed: 0, cleared: 0 };
  assert.deepEqual(diff([a, b], [b, a]), nothing);
  assert.deepEqual(diff([a, b], [{ ...a, size: 999 }, b]), nothing);
  assert.deepEqual(diff([a], [{ ...a, value: "placeholder-new" }, b]), { ...nothing, put: ["placeholder-new", "placeholder-b"] });
  assert.deepEqual(diff([a], [{ ...a, expires: LATER + 1 }]), { ...nothing, put: ["placeholder-a"] });
  assert.deepEqual(diff([a, b], [b]), { ...nothing, gone: ["a"] });
  assert.deepEqual(diff([{ ...a, expires: NOW / 1000 - 1 }, b], [b]), { ...nothing, lapsed: 1 }, "over is not signed out");
  assert.deepEqual(diff([a, b], [{ ...a, expires: -1, session: true }, b]), { ...nothing, gone: ["a"] });
  assert.deepEqual(diff([b], [b, { ...a, expires: -1, session: true }]), nothing, "a cookie of a session is not kept");

  // Full: as many as Chromium counts, also those of a session.
  const each = (n, over) => Array.from({ length: n }, (_, i) => cookie(`x${i}`, over(i)));
  const spread = (n, over = {}) => each(n, (i) => ({ domain: `.site${i}.example`, ...over }));
  assert.deepEqual(diff([a, ...spread(FULL.browser - 1)], spread(FULL.browser - 1)), { ...nothing, lapsed: 1 });
  assert.deepEqual(diff([a, ...spread(FULL.browser - 2)], spread(FULL.browser - 2)), { ...nothing, gone: ["a"] });
  assert.deepEqual(diff([a, ...spread(FULL.browser - 1, { expires: -1 })], []), { ...nothing, lapsed: 1 });
  const site = (n, over = {}) => each(n, () => ({ domain: "shop.example.com", ...over }));
  assert.deepEqual(diff([a, ...site(FULL.website - 1)], site(FULL.website - 1)), { ...nothing, lapsed: 1 });
  assert.deepEqual(diff([a, ...site(FULL.website - 2)], site(FULL.website - 2)), { ...nothing, gone: ["a"] });
  assert.deepEqual(diff([a, b], [b, ...site(FULL.website - 1)]), { put: site(FULL.website - 1).map((c) => c.value), gone: [], lapsed: 1, cleared: 0 }, "it became full in between");
  const partitionKey = { topLevelSite: "https://example.org", hasCrossSiteAncestor: true }, p = cookie("p", { partitionKey });
  const heavy = cookie("heavy", { partitionKey, value: "x".repeat(FULL.partitionBytes) });
  assert.deepEqual(diff([p, heavy], [heavy]), { ...nothing, lapsed: 1 });
  assert.deepEqual(diff([p, a, { ...heavy, partitionKey: { ...partitionKey, topLevelSite: "https://example.net" } }], [a, { ...heavy, partitionKey: { ...partitionKey, topLevelSite: "https://example.net" } }]), { ...nothing, gone: ["p"] }, "another partition is full");

  // Everything at once.
  const all = spread(CLEARED_MIN + 1);
  assert.deepEqual(diff(all, []), { ...nothing, lapsed: CLEARED_MIN + 1, cleared: CLEARED_MIN + 1 });
  assert.equal(diff(all.slice(1), []).gone.length, CLEARED_MIN, "so many can be sign-outs");
  assert.equal(diff([...all, ...spread(CLEARED_MIN + 1, { path: "/x" })], spread(CLEARED_MIN + 1, { path: "/x" })).gone.length, CLEARED_MIN + 1, "half of all is still there");
});
