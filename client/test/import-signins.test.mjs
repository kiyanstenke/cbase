// Sign-ins of another browser on their way to the agents: the part of the main process (client/vault/signins.js, client/import/kept.js), over the real gateway with the container's routes by the contract
// and a browser profile the test makes itself (signins-bench.mjs). The screens are import-page.test.mjs, how the profile is read import-read.test.mjs, how the cookies lie in this app's browser
// import-electron.test.mjs, and the real container takes the parts in server/backend/test/logins-import-desktop.test.js.
//
// The promises and what breaks them (each seen red):
//  (1) no value of a cookie leaves the main process but sealed, not to the page and not to the gateway. Sabotages: `cookies` into what `one` tells; `sealFill(…)` replaced by the value ⇒ red.
//  (2) the server is asked first, then the person for the key of the browser: where the server or the place takes no import, nobody is asked. Sabotage: `reader.cookies` before `open(place)` ⇒ red.
//  (3) an answer that is lost is asked for again under the same number, and an import whose time is over begins anew without a website twice. Sabotages: `d.n++` before the answer; `e.code !== "OVER"` as the
//      only word (no second key) ⇒ red.
//  (4) stopped in the middle, the same order goes on with the website it stopped at, without a second question for the key; the draft ends with the page, the window, the account and after ten minutes.
//      Any other order drops it, before anything is asked, and nothing of the former goes out. A page or a window that goes in the middle of a run ends the run with it, and a key that came by then goes back.
//      Sabotages: `signins.drop()` out of restart; the comparison of the account out of signinTake; the timer out; `signins.wake()` out of wake; `draft.asked !== askedFor(order)` out, or always true; `goesOn(d)`
//      out of sent; `letGo(d)` out of the end of a run; `signins.drop()` behind `closed = true` ⇒ red.
//  (5) one website the server refuses does not stop the others, and the page hears why. Sabotage: `ONE` empty ⇒ red.
//  (6) this app's browser gets what the server took, in the profile of the place, and for a workspace in those of its projects but for the ones the website belongs to, by a login or by an import of their own;
//      what cannot be found out counts as theirs. Sabotages: `kept.took` before `sent`; `theirs.has(site)` out; `continue` for an unread list out (all of them) ⇒ red.
//  (7) "Refresh" counts for exactly the website and the place this Mac took it for. Sabotages: `samePlace` or `sites.includes(site)` out of known ⇒ red.
//  (8) what was taken out on the server goes out of this app's browser, on whatever device it was; without a readable list nothing goes, and nothing that a later import of another place holds, and nothing
//      that came while the question was under way. Sabotages: any other status read as an empty list; `holds` as all scopes; the runs looked up after the question instead of before; the second question for the
//      account out ⇒ red. A second import of the same place that reaches fewer browsers forgets none of those the first one reached, and what writes its cookies anew stays noted. Sabotages: `left` out of took;
//      all scopes in place of `holds` there (what the project's own import went over is noted twice); the answer of `jar.take` not looked at ⇒ red.
//  (9) the notes of the Mac know websites, places and profiles, no cookie, and outlive the vault. Sabotage: `imports` out of `note(…, null)` ⇒ red.
//
// Run:  node --test client/test/import-signins.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { container, desk, signedIn } from "./signins-bench.mjs";
import { bench, OLD, ready, shop, somebodyElse } from "./vault-bench.mjs";
import { TYPED_MS } from "../vault/vault.js";

const VALUE = "placeholder-of-a-cookie";
const COOKIES = [{ host: ".example.com", name: "sid", value: VALUE }, { host: "www.example.net", name: "net", value: VALUE }, { host: "app.example.org", name: "org", value: VALUE }];
const W1 = { kind: "workspace", id: "w1" }, P1 = { kind: "project", id: "p1" }, W2 = { kind: "workspace", id: "w2" };
const order = (place, ...chosen) => ({ browser: "chrome", profile: "Default", place, chosen });
const states = (r) => r.results.map((x) => [x.site, x.state]);
const at = (t, fn, cookies = COOKIES, more = {}) => bench(async ({ gw, root, mac }) => { const c = container(gw), m = desk(t, mac, gw, cookies, more); await signedIn(m, OLD); await fn({ c, m, gw, root, mac }); });

test("(1)(9) sign-ins go to the container sealed, without a vault, and the page hears names and numbers", (t) => at(t, async ({ c, m }) => {
  assert.deepEqual((await m.do("signinNames", { browser: "chrome", profile: "Default" })).sites.map((s) => s.site), ["example.com", "example.net", "example.org"]);
  assert.equal(m.browser.asked.length, 0, "the key was asked for to show names");
  const r = await m.do("signinTake", order(P1, "example.com", "example.net"));
  assert.deepEqual([r.done, r.of, states(r)], [2, 2, [["example.com", "read"], ["example.net", "read"]]]);
  assert.deepEqual(c.got.map((g) => [g.scope, g.site, g.source.browser, g.source.profile, g.source.profileLabel, g.cookies.map((x) => [x.name, x.value])]), [[P1, "example.com", "chrome", "Default", "Ada", [["sid", VALUE]]], [P1, "example.net", "chrome", "Default", "Ada", [["net", VALUE]]]]);
  assert.ok(c.got.every((g) => g.source.device === "Ada’s Mac"), "by its own name");
  assert.equal(await c.over(1), 1, "the container keeps its key for nothing");
  for (const [where, text] of [["the page", JSON.stringify([m.told, m.events])], ["the server", JSON.stringify(m.sent)], ["the notes", fs.readFileSync(m.file, "utf8")]]) for (const secret of [VALUE, Buffer.from(VALUE).toString("base64")]) assert.ok(!text.includes(secret), `a cookie reaches ${where}`);
  assert.deepEqual(m.events.filter(([e]) => e === "import").map(([, d]) => d.done), [0, 1, 2]);
  const [run, ...others] = m.runs();
  assert.deepEqual([others.length, Object.keys(run).sort(), run.sites, run.scopes], [0, ["browser", "id", "label", "place", "profile", "scopes", "sites"], ["example.com", "example.net"], ["proj:p1"]]);
}, undefined, { vault: { computerName: async () => "Ada’s Mac" } }));

test("(2) nobody is asked for the key of the browser while the server or the place takes no import, nor for a website or a profile that is none", (t) => at(t, async ({ c, m }) => {
  c.old = true;
  await m.no("NO_IMPORTS", "signinTake", order(P1, "example.com"));
  c.old = false;
  for (const code of ["SCOPE", "STOCK", "HOST"]) {
    c.refuse = (what) => (what === "POST import" ? [code === "SCOPE" ? 404 : code === "HOST" ? 409 : 503, { code }] : null);
    assert.equal((await m.no(code, "signinTake", order(P1, "example.com"))).done, undefined, "it had not begun");
  }
  c.refuse = null;
  for (const wrong of [{ place: null }, { place: { kind: "all", id: "" } }, { place: { kind: "project", id: "a b" } }, { chosen: [] }, { chosen: [7] }]) await m.no("BODY", "signinTake", { ...order(P1, "example.com"), ...wrong });
  await m.no("BROWSER_DENIED", "signinTake", { ...order(P1, "example.com"), profile: "../Other" });
  assert.deepEqual([m.browser.asked.length, c.got.length], [0, 0]);
  m.browser.answer = () => ({ error: "cancelled" });
  await m.no("BROWSER_CANCELLED", "signinTake", order(P1, "example.com"));
  assert.deepEqual([c.got.length, await c.over(1)], [0, 1], "the key of an import that never came stays with the container");
}));

test("(3) a lost answer: the same website under the same number; an import that is over: a new one, nothing twice", (t) => at(t, async ({ c, m }) => {
  let lost = 0;
  m.lose = (method, target) => method === "POST" && /logins\/import\/./.test(target) && lost++ === 0;
  await m.do("signinTake", order(P1, "example.com", "example.net"));
  m.lose = null;
  assert.deepEqual([c.parts.map((p) => [p.n, p.site]), c.got.map((g) => g.site)], [[[0, "example.com"], [0, "example.com"], [1, "example.net"]], ["example.com", "example.net"]]);
  c.got.length = c.parts.length = c.began.length = 0;
  let over = false;
  c.refuse = (what, body) => (what === "POST part" && body.site === "example.net" && !over ? (over = true, [410, { code: "OVER" }]) : null);
  const r = await m.do("signinTake", order(P1, "example.com", "example.net", "example.org"));
  assert.deepEqual([r.done, c.began.length, c.got.map((g) => g.site), m.browser.asked.length], [3, 2, ["example.com", "example.net", "example.org"], 2]);
  c.refuse = (what) => (what === "POST part" ? [410, { code: "OVER" }] : null);
  await m.no("OVER", "signinTake", order(P1, "example.com"));
  assert.equal(c.began.length, 4, "it goes on asking for new keys");
}));

test("(4) stopped in the middle: the same order goes on where it stopped, without the key once more", (t) => at(t, async ({ c, m }) => {
  let shut = true;
  c.refuse = (what, body) => (what === "POST part" && body.site === "example.net" && shut ? [503, { code: "STOCK" }] : null);
  const r = await m.no("STOCK", "signinTake", order(P1, "example.com", "example.net", "example.org"));
  assert.deepEqual([r.done, r.of, states(r)], [1, 3, [["example.com", "read"]]]);
  shut = false;
  const done = await m.do("signinTake", { on: true });
  assert.deepEqual([states(done).map(([s]) => s), c.got.map((g) => g.site), m.browser.asked.length], [["example.com", "example.net", "example.org"], ["example.com", "example.net", "example.org"], 1]);
  await m.no("DRAFT_GONE", "signinTake", { on: true });
}));

test("(4) another order begins anew: nothing of the former goes out, and the key is asked for once more", (t) => at(t, async ({ c, m }) => {
  let shut = true;
  c.refuse = (what) => (what === "POST part" && shut ? [503, { code: "STOCK" }] : null);
  await m.no("STOCK", "signinTake", order(P1, "example.com", "example.net"));
  shut = false;
  const r = await m.do("signinTake", order(W2, "example.org"));
  assert.deepEqual([states(r), c.got.map((g) => [g.scope, g.site]), m.browser.asked.length], [[["example.org", "read"]], [[W2, "example.org"]], 2]);
  for (const other of [order(P1, "example.com"), order(W1, "example.com", "example.net"), { ...order(P1, "example.com", "example.net"), profile: "../Other" }, { ...order(P1, "example.com", "example.net"), browser: "edge" }]) {
    shut = true;
    await m.no("STOCK", "signinTake", order(P1, "example.com", "example.net"));
    shut = false;
    c.got.length = 0;
    await m.call("signinTake", other);
    assert.ok(!c.got.some((g) => g.site === "example.net" && g.scope.kind === "project"), JSON.stringify(other));
    await m.no("DRAFT_GONE", "signinTake", { on: true });
  }
  // The same one, as after a sign-in in between: on where it stopped, with nothing asked.
  shut = true;
  await m.no("STOCK", "signinTake", order(P1, "example.com", "example.net"));
  shut = false;
  const asked = m.browser.asked.length;
  await m.do("signinTake", order(P1, "example.com", "example.net"));
  assert.equal(m.browser.asked.length, asked);
}));

test("(4) the page or the window goes in the middle of a run: not one website more, and every key goes back", (t) => at(t, async ({ c, m }) => {
  const all = order(P1, "example.com", "example.net", "example.org"), once = (hit) => { let done = false; m.after = async (method, target) => { if (!done && method === "POST" && hit(target)) { done = true; m.vault.restart(); } }; };
  once((target) => /logins\/import\/./.test(target));
  const r = await m.no("CANCELLED", "signinTake", all);
  assert.deepEqual([r.done, c.got.map((g) => g.site), c.began.length, await c.over(1)], [1, ["example.com"], 1, 1]);
  await m.no("DRAFT_GONE", "signinTake", { on: true });
  // The container has started anew, and the page goes while a new key is on its way.
  c.got.length = c.began.length = c.dropped.length = 0;
  c.refuse = (what) => (what === "POST part" ? [410, { code: "OVER" }] : null);
  once((target) => target === "/api/logins/import" && c.began.length === 2);
  await m.no("CANCELLED", "signinTake", all);
  assert.deepEqual([c.got.length, c.began.length, await c.over(2), c.runs.size], [0, 2, 2, 0], "a key stays with the container");
  c.refuse = (what) => (what === "POST part" ? [503, { code: "STOCK" }] : null);
  m.after = null;
  await m.no("STOCK", "signinTake", all);
  m.vault.close();
  assert.equal(await c.over(3), 3, "the window closed and said nothing");
}));

test("(4) what was read ends with the page, the account and after ten minutes, awake or asleep", (t) => at(t, async ({ c, m, root }) => {
  c.refuse = (what) => (what === "POST part" ? [503, { code: "STOCK" }] : null);
  const stop = () => m.no("STOCK", "signinTake", order(P1, "example.com"));
  for (const [name, end] of [["the page", () => m.vault.restart()], ["a word of the page", () => m.do("signinDrop")], ["ten minutes", () => m.pass(TYPED_MS)], ["ten minutes asleep", () => { m.sleep(TYPED_MS); m.vault.wake(); }]]) {
    await stop();
    const before = c.dropped.length;
    await end();
    assert.equal(await c.over(before + 1), before + 1, name);
    await m.no("DRAFT_GONE", "signinTake", { on: true });
  }
  await stop();
  const { cookie } = m;
  assert.equal((await root.ask("POST", "/gw/admin/users", { username: "bob", role: "user", password: OLD })).status, 201);
  m.cookie = "";
  await m.do("signIn", { username: "bob", password: OLD });
  await m.do("state");
  assert.notEqual(m.cookie, cookie);
  await m.no("DRAFT_GONE", "signinTake", { on: true });
}));

test("(5) one website the server does not take: the others go on, and it is told why", (t) => at(t, async ({ c, m }) => {
  c.refuse = (what, body) => (what === "POST part" && body.site === "example.com" ? [403, { code: "EXCLUDED" }] : what === "POST part" && body.site === "example.net" ? [413, { code: "TOO_LARGE" }] : null);
  c.say["example.org"] = { cookies: { set: 1, refused: 2 }, waits: 3, over: 9 };
  const r = await m.do("signinTake", order(P1, "example.com", "example.net", "example.org", "nowhere.example"));
  assert.deepEqual(r.results.map((x) => [x.site, x.state, x.why, x.left.refused, x.waits, x.here]), [["example.com", "refused", "EXCLUDED", 0, 0, null], ["example.net", "refused", "TOO_LARGE", 0, 0, null], ["example.org", "partial", null, 2, 3, "all"], ["nowhere.example", "empty", null, 0, 0, null]]);
  assert.equal(r.over, 9);
  assert.deepEqual(m.jar.lies(), ["proj:p1 example.org"], "this app's browser has what the server refused");
}));

test("(6) this app's browser: the place itself, the projects of a workspace, and none the website belongs to", (t) => at(t, async ({ c, m }) => {
  c.projects = ["p1", "p2", "p3", "p4"].map((id) => ({ id, name: id }));
  await ready2(m);
  await m.do("save", shop({ sites: ["https://login.example.com"], scopes: [P1] }));
  c.add({ kind: "project", id: "p2" }, "example.net");
  c.refuse = (what, _b, u) => (what === "GET list" && u.searchParams.get("id") === "p3" ? [503, { code: "STOCK" }] : null);
  await m.do("signinTake", order(W1, "example.com", "example.net"));
  assert.deepEqual(m.jar.lies(), ["proj:p1 example.net", "proj:p2 example.com", "proj:p4 example.com", "proj:p4 example.net", "ws:w1 example.com", "ws:w1 example.net"]);
  m.jar.fail = true;
  const r = await m.do("signinTake", order(P1, "example.org"));
  assert.deepEqual([r.results[0].state, r.results[0].here], ["read", "none"], "the server has it, whatever becomes of this browser");
  Object.assign(m.jar, { fail: false, out: 2 });
  assert.equal((await m.do("signinTake", order(P1, "example.org"))).results[0].here, "part");
}));
const ready2 = async (m) => { m.cookie = ""; await ready(m); };

test("(7) “Refresh”: the website and the place this Mac took it for, and no other", (t) => at(t, async ({ m }) => {
  const known = async (place, site) => (await m.do("signinKnown", { place, site })).known;
  assert.equal(await known(P1, "example.com"), null);
  await m.do("signinTake", order(P1, "example.com"));
  assert.deepEqual(await known(P1, "example.com"), { site: "example.com", tied: false, browser: { id: "chrome", name: "Chrome" }, profile: { id: "Default", label: "Ada" } });
  for (const [place, site] of [[P1, "example.net"], [W1, "example.com"], [W2, "example.com"], [{ kind: "workspace", id: "p1" }, "example.com"], [null, "example.com"], [P1, undefined]]) assert.equal(await known(place, site), null, JSON.stringify([place, site]));
}));

test("(8) taken out on the server: it goes out of this app's browser, and only what is known to be gone", (t) => at(t, async ({ c, m }) => {
  await m.do("signinTake", order(W1, "example.com", "example.net"));
  await m.do("signinTake", order(P1, "example.net"));
  const all = ["proj:p1 example.com", "proj:p1 example.net", "ws:w1 example.com", "ws:w1 example.net"];
  assert.deepEqual(m.jar.lies(), all);
  c.remove(W1, "example.com");
  c.remove(W1, "example.net");
  for (const no of [[503, { code: "STOCK" }], [500, {}], [404, { error: "not found" }], [200, { imports: null }], [200, { imports: [{ site: 7 }] }]]) {
    c.refuse = (what) => (what === "GET list" ? no : null);
    await m.kept.settle();
    assert.deepEqual([m.jar.lies(), m.runs().length], [all, 2], JSON.stringify(no));
  }
  c.refuse = null;
  await m.kept.settle();
  assert.deepEqual(m.jar.lies(), ["proj:p1 example.net"], "the import of the project is its own");
  assert.deepEqual(m.runs().map((r) => [r.place, r.sites]), [[P1, ["example.net"]]]);
  c.refuse = (what) => (what === "GET list" ? [404, { code: "SCOPE" }] : null); // the project was deleted
  await m.kept.settle();
  assert.deepEqual([m.jar.lies(), m.runs()], [[], []]);
}));

test("(8) once more for the same place, with fewer browsers in reach: what the first import left in the others goes with the website", (t) => at(t, async ({ c, m }) => {
  const unread = (on) => { c.refuse = (what, _b, u) => (on && what === "GET list" && u.searchParams.get("id") === "p1" ? [503, { code: "STOCK" }] : null); };
  await m.do("signinTake", order(W1, "example.com", "example.net", "example.org"));
  unread(true);
  await m.do("signinTake", order(W1, "example.com"));
  await m.do("signinTake", order(W1, "example.org"));
  unread(false);
  assert.deepEqual(m.runs().map((r) => [r.scopes, r.sites]), [[["ws:w1", "proj:p1"], ["example.net"]], [["proj:p1"], ["example.org", "example.com"]], [["ws:w1"], ["example.com"]], [["ws:w1"], ["example.org"]]]);
  await m.do("signinTake", order(P1, "example.org")); // from here on it is the project's own
  await m.do("signinTake", order(W1, "example.org"));
  assert.deepEqual(m.runs().filter((r) => r.scopes.includes("proj:p1") && r.sites.includes("example.org")).map((r) => r.place), [P1]);
  for (const site of ["example.com", "example.net", "example.org"]) c.remove(W1, site);
  await m.kept.settle();
  assert.deepEqual([m.jar.lies(), m.runs().map((r) => [r.place, r.sites])], [["proj:p1 example.org"], [[P1, ["example.org"]]]]);
}));

test("(8) a login of the project in between: its browser is left alone by the next import, and signed out with the website", (t) => at(t, async ({ c, m }) => {
  await ready2(m);
  await m.do("signinTake", order(W1, "example.com"));
  await m.do("save", shop({ sites: ["https://login.example.com"], scopes: [P1] }));
  m.jar.order.length = 0;
  await m.do("signinTake", order(W1, "example.com"));
  assert.deepEqual(m.jar.order, [["put", ["ws:w1"], "example.com"]]);
  c.remove(W1, "example.com");
  await m.kept.settle();
  assert.deepEqual([m.jar.lies(), m.runs()], [[], []]);
}));

test("(8) a website that writes its cookies anew while they are taken out stays noted, until a look finds nothing", (t) => at(t, async ({ c, m }) => {
  await m.do("signinTake", order(P1, "example.com"));
  c.remove(P1, "example.com");
  m.jar.stuck = true;
  await m.kept.settle();
  assert.equal(m.runs().length, 1, "nobody would look for it again");
  m.jar.stuck = false;
  await m.kept.settle();
  assert.deepEqual([m.jar.lies(), m.runs()], [[], []]);
}));

test("(8) what comes while the list is asked for stays, and so does everything when somebody else signs in", (t) => at(t, async ({ c, m }) => {
  await m.do("signinTake", order(P1, "example.com"));
  const meanwhile = async (fn) => { let once = true; m.after = async (method, target) => { if (once && target.startsWith("/api/logins/imports")) { once = false; await fn(); } }; await m.kept.settle(); m.after = null; };
  await meanwhile(() => m.do("signinTake", order(P1, "example.net")));
  assert.deepEqual(m.jar.lies(), ["proj:p1 example.com", "proj:p1 example.net"]);
  c.remove(P1, "example.com");
  const { cookie } = m;
  await meanwhile(() => { m.cookie = ""; });
  assert.equal(m.jar.lies().length, 2, "the answer was perhaps for somebody else");
  m.cookie = cookie;
  await m.kept.settle();
  assert.deepEqual(m.jar.lies(), ["proj:p1 example.net"]);
}));

test("(9) the vault goes, what was imported stays known", (t) => at(t, async ({ m }) => {
  await ready2(m);
  await m.do("signinTake", order(P1, "example.com"));
  await m.do("deleteAll", { username: "ada", password: "anchor velvet cactus orbit tulip" });
  assert.deepEqual(m.runs().map((r) => r.sites), [["example.com"]]);
}));
