// The logins at the streamed browser in the iOS app (mobile/CbaseMobile/Models/BrowserLogins.swift, VaultAside.swift, PasswordSuggestion.swift), COMPILED for this Mac and driven against the REAL gateway; the
// container's half is played by mobile/test-fixtures/chat-gateway/logins.mjs (browserContainer).
//   (1) what is offered at a field: the logins of the nearest place, none without a way to open the vault, none for an event that is not in the agreed form; a new password only where it can be set aside
//   (2) a sign-in from the bar: the login goes sealed to the form, the browser is locked meanwhile, the code of the same request follows, and what became of it is said without a word of an agent
//       Whoever looks up the code in another app comes back over a new connection and finds the sheet as it was, or hears that it is over
//   (3) closed without a yes gives the browser back; not where an agent waits for the same sign-in, whose request is answered instead: never with the tap on the bar alone, and under the agent's words.
//       What was said and closed is said again the next time it happens
//   (4) a suggested password is in the vault before it is in the page; refused, it is gone from the vault; for a field with short passwords there is none
//   (5) an offer to save: fetched once, sealed; the login that is there gets it and its former password is set aside; the same password writes nothing; a new one goes where the browser belongs; a second try
//       after a lost answer leaves no second login; the suggested one is confirmed; "Never" keeps the question away. A login that is allowed nowhere gets a place with it
//   (6) a new key takes everything set aside along; what nobody can open any more does not stand in its way
//   (7) nothing readable leaves the phone
// Sabotages: ios-browser-logins-sabotages-1.test.mjs and -2, each compiled in and driven through the scenario (fixtures/ios-browser-scenarios.mjs) that has to turn out differently.
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-browser-logins.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { OTHER } from "./lib/ios-phone.mjs";
import { OLD, SITE, TYPED, awayAtTheCode, closed, looking, lostAnswer, newKey, newKeyOverDamage, notes, nowhere, replaced, signIn, suggested } from "./fixtures/ios-browser-scenarios.mjs";

test("(1) what is offered at a field", async () => {
  await looking(async (w) => {
    assert.equal((await w.field()).help, "one ada");
    assert.equal((await w.field({ kind: "code" })).help, "one ada");
    assert.equal((await w.field({ kind: "new" })).help, "new");
    assert.equal((await w.field({ origin: "https://git.example.org", topOrigin: SITE })).help, "-", "a frame of another website is asked by its own name");
    await w.phone.ok("write", { a: "bob", b: "other/placeholder" });
    assert.equal((await w.field()).help, "many");
    assert.equal((await w.field({ kind: "code" })).help, "one ada", "bob has none");
    await w.phone.ok("allow", { a: "bob", b: "p1" });
    assert.equal((await w.field({ workspaceId: "w1", projectId: "p1" })).help, "one bob", "the one of the project comes first");
    assert.equal((await w.field({ workspaceId: "w1", projectId: "p2" })).help, "one ada");
    w.web.noField();
    assert.equal((await w.hears()).help, "-");
    for (const bad of [{ origin: "shop.example.com" }, { origin: `${SITE}/login` }, { kind: "survey" }, { id: "short" }, { projectId: 7 }, { requestId: "x y" }]) {
      await w.field();
      assert.equal((await w.field(bad)).help, "-", JSON.stringify(bad));
    }
    await w.field();
    assert.equal((await w.says("locked", { locked: true })).help, "-", "nothing while cbase signs in");
    assert.equal((await w.says("hello", { locked: false })).help, "-", "a new connection says anew what stands");
  });
});

test("(1) without a vault, or without a way to open it, nothing is offered", async () => {
  await looking(async (w) => {
    w.proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: (v) => { const { aside: _, ...before } = v; return before; } } : null);
    await w.phone.ok("load");
    assert.deepEqual([(await w.field()).help, (await w.field({ kind: "new" })).help], ["one ada", "-"], "a server that keeps nothing aside");
    w.proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: (v) => ({ ...v, password: { ...v.password, state: "locked" }, wraps: [] }) } : null);
    await w.phone.ok("load");
    assert.deepEqual([(await w.field()).help, (await w.offers(TYPED)).asks], ["-", "-"]);
  });
});

test("(2) a sign-in from the bar, with its code", async () => {
  await looking(async (w) => {
    const [offered, taken, filling, code, over] = await signIn(w);
    assert.equal(offered.help, "one ada");
    assert.deepEqual([taken.sheet, taken.atOnce, taken.own, taken.help, taken.card], ["answer", "ada", true, "-", "waiting "]);
    assert.deepEqual([filling.locked, filling.card, filling.note], [true, "signing_in ", ""]);
    assert.deepEqual([code.wantsCode, code.sheet, code.card], [true, "answer", "needs_code code"]);
    assert.deepEqual([over.locked, over.note], [false, "The website did not accept the code. Enter a new one."]);
    assert.equal((await w.phone.ok("closeNote")).is.note, "");
    const [login, digits] = w.gate.got.map((g) => g.value);
    assert.deepEqual(login, { username: "ada", password: OLD });
    assert.match(digits.code, /^\d{6}$/);
    assert.equal(w.web.gaveUp, 0, "a yes was given: nothing is taken back");
    assert.ok(!w.proxy.text().includes(OLD), "readable on the way");
  });
});

test("(2) the code is in another app", async () => {
  await looking(async (w) => {
    const [code, , back] = await awayAtTheCode(w, ["hello", { locked: true }], ["login", { state: "code", status: "code_needed" }]);
    assert.deepEqual([back.card, back.sheet, back.wantsCode], [code.card, "answer", true], "it waits as before");
    await w.phone.ok("cardNow");
    await w.phone.ok("openLogin");
    await w.phone.ok("useLogin", { a: "ada" });
    assert.match(w.gate.got.at(-1).value.code, /^\d{6}$/);
  });
  await looking(async (w) => {
    const [, hello, over] = await awayAtTheCode(w, ["hello", { locked: false }], ["login", { state: "over", status: null }]);
    assert.deepEqual([hello.card, over.card, over.sheet], ["waiting code", "result code", "answer"], "the sheet stands and says that it is over");
    await w.phone.ok("cardNow");
    w.gate.next(w.web.request, { state: "withdrawn" });
    assert.match((await w.phone("openLogin")).error, /the page went on/);
  });
});

test("(3) closed without a yes, and an agent that waits for the same sign-in", async () => {
  await looking(async (w) => { assert.equal(await closed(w), 1); });
  await looking(async (w) => {
    const { requestId } = w.gate.wait({ reason: "I need last month's\u2028invoices." });
    assert.equal(await closed(w, { requestId }), 0, "it stays with the agent");
    const { own, atOnce } = (await w.phone.ok("beside")).is;
    assert.deepEqual([own, atOnce, w.gate.got], [false, "-", []], "the bar was no yes to an agent");
    await w.phone.ok("cardNow");
    await w.phone.ok("openLogin");
    assert.equal((await w.phone.ok("reason")).is, "I need last month's invoices.");
    await w.phone.ok("useLogin", { a: "ada" });
    assert.deepEqual(w.gate.got.map((g) => g.requestId), [requestId]);
  });
});

test("(3) over, gone and busy are said in words for the person who sits there", async () => {
  await looking(async (w) => {
    await w.field();
    await w.phone.ok("take");
    w.gate.next(w.web.request, { state: "withdrawn" });
    assert.match((await w.phone("openLogin")).error, /the page went on/);
    await w.phone.ok("sheetGoes");
    await w.field();
    w.web.field(); // the page has another one by now, and the phone has not heard of it
    assert.match((await w.phone.ok("take")).is.note, /field is no longer there/);
    await w.hears();
    for (const status of ["captcha", "timeout", "no_form", "second_step", "never_heard"]) {
      await w.field();
      await w.phone.ok("take");
      const { note } = await w.says("login", { requestId: w.web.request, state: "over", status });
      assert.ok(note && !/agent|Done/i.test(note), status);
      await w.phone.ok("sheetGoes");
    }
    assert.match((await w.says("cleared", {})).note, /./);
  });
});

test("(3) what was said and closed is said again the next time", async () => {
  await looking(async (w) => {
    const refused = "The website did not accept this login. Try another one.", taken = "An agent starts working here. The password was taken out of the page.", gone = "The field is no longer there. Click into it once more.";
    assert.deepEqual(await notes(w), [refused, refused, taken, taken, "", gone, gone]);
  });
});

test("(4) a suggested password is in the vault before it is in the page", async () => {
  await looking(async (w) => {
    const { page, list, error } = await suggested(w);
    assert.equal(error, undefined);
    assert.match(page, /^[a-zA-Z2-9-]{20}$/);
    assert.deepEqual(list, [`${SITE} ${page}`]);
    const routes = w.proxy.seen.map((s) => s.route), aside = routes.findIndex((r) => r.startsWith("PUT /gw/vault/aside/")), sent = routes.findIndex((r) => r.endsWith("/approve"));
    assert.ok(aside >= 0 && aside < sent);
    assert.ok(!w.proxy.text().includes(page));
    const short = await suggested(w, { limits: { min: 1, max: 11 } });
    assert.match(short.error, /short passwords/);
    assert.equal(short.list.length, 1);
    assert.equal((await suggested(w, { limits: { min: 1, max: 14 } })).page.length, 14);
    // It did not get into the page.
    const before = (await w.phone.ok("suggested")).is.length;
    w.proxy.lies = (s) => (s.route.endsWith("/approve") ? { status: 410, json: { error: "GRANT_GONE", code: "GRANT_GONE" } } : null);
    const refused = await suggested(w);
    assert.equal(refused.error, "GRANT_GONE");
    assert.equal(refused.list.length, before);
  });
});

test("(4) what is made of a length", async () => {
  await looking(async (w) => {
    const makes = async (limits) => (await w.phone.ok("makes", { a: JSON.stringify({ limits }) })).is;
    for (const [limits, length] of [[null, 20], [{ min: 1, max: 128 }, 20], [{ min: 1, max: 12 }, 12], [{ min: 30, max: 64 }, 30]]) {
      const s = await makes(limits);
      assert.equal(s.length, length);
      assert.ok(/[a-z]/.test(s) && /[A-Z]/.test(s) && /\d/.test(s) && /-/.test(s) && !/[lIO01]/.test(s), s);
    }
    for (const limits of [{ min: 1, max: 11 }, { min: 129, max: 200 }]) assert.equal(await makes(limits), "none");
  });
});

test("(5) the login that is there gets the password, and its former one is set aside", async () => {
  await looking(async (w) => {
    assert.deepEqual(await replaced(w), { whose: { twin: "ada", elsewhere: "-", among: [] }, saved: "fine", now: TYPED, former: [OLD] });
    assert.deepEqual([w.web.stands, (await w.phone.ok("beside")).is.asks], [null, "-"]);
    const writes = w.proxy.seen.filter((s) => s.route.startsWith("PUT")).length;
    assert.equal((await replaced(w)).saved, "same");
    assert.equal(w.proxy.seen.filter((s) => s.route.startsWith("PUT")).length, writes, "nothing is written for the same password");
    assert.ok(!w.proxy.text().includes(TYPED) && !w.proxy.text().includes(OLD));
  });
});

test("(5) a new login, a second try, a password without a name, and \"Never\"", async () => {
  await looking(async (w) => { assert.deepEqual(await lostAnswer(w), ["fine", ["ada", "eve"]]); });
  await looking(async (w) => {
    const { page } = await suggested(w);
    assert.equal((await w.offers(page, { kind: "new", workspaceId: "w1" })).asks, `new ${SITE} `);
    assert.deepEqual((await w.phone.ok("keep")).is, { twin: "-", elsewhere: "-", among: ["ada"] }, "the form named nobody: the logins used here are asked about");
    await w.phone.ok("keepAs", { a: "eve", b: "w1" });
    assert.deepEqual((await w.phone.ok("scopes", { a: "eve" })).is, ["w1"]);
    assert.deepEqual((await w.phone.ok("suggested")).is, [], "it is confirmed");
    await w.offers(TYPED, { username: "eve", workspaceId: "w2" });
    assert.deepEqual((await w.phone.ok("keep")).is, { twin: "-", elsewhere: "eve", among: [] }, "one of another workspace is another one");
    // Handed out once: somebody else has it.
    w.web.offer(TYPED);
    assert.match((await w.phone("keepAs", { a: "late", b: "w1" })).error, /no longer kept/);
    await w.hears();
    assert.equal((await w.phone.ok("later-offer")).is.asks, "-");
    assert.equal(w.web.stands, null);
    await w.offers(TYPED);
    assert.equal((await w.phone.ok("never-offer")).is.asks, "-");
    assert.equal((await w.offers(TYPED)).asks, "-");
    assert.deepEqual((await w.phone.ok("nevers")).is, [SITE]);
  });
});

test("(5) a login that is allowed nowhere, for its workspace was deleted, gets a place with the password", async () => {
  await looking(async (w) => assert.deepEqual(await nowhere(w), ["fine", TYPED, [OLD], ["w1"]]));
  await looking(async (w) => assert.deepEqual(await nowhere(w, OLD), ["fine", OLD, [], ["w1"]], "also with the password it has: that is nothing to set aside"));
});

test("(5) a suggested password out of the list", async () => {
  await looking(async (w) => {
    const { page } = await suggested(w);
    assert.deepEqual((await w.phone.ok("keepSuggested")).is.among, ["ada"]);
    await w.phone.ok("keepAs", { a: "ada" });
    assert.equal(JSON.parse((await w.phone.ok("reveal", { a: "ada" })).is).password, page);
    assert.deepEqual([(await w.phone.ok("suggested")).is, (await w.phone.ok("former", { a: "ada" })).is], [[], [OLD]]);
    await suggested(w);
    await w.phone.ok("dropSuggested");
    assert.deepEqual((await w.phone.ok("suggested")).is, []);
  });
});

test("(6) a new key takes along what was set aside", async () => {
  await looking(async (w) => {
    const [before, after] = await newKey(w, OTHER);
    assert.deepEqual([before[0].length, before[1]], [1, [OLD]]);
    assert.deepEqual(after, before);
  });
});

test("(6) a new key, although one set aside opens no more", async () => {
  await looking(async (w) => { assert.deepEqual(await newKeyOverDamage(w, OTHER), ["done", [], [OLD]]); });
});
