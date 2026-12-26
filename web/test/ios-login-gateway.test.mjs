// Answering a sign-in from the iOS app (mobile/CbaseMobile/Models/LoginStore.swift and LoginModels.swift), COMPILED for this Mac and driven against the REAL gateway, with the container's
// half played by mobile/test-fixtures/chat-gateway/logins.mjs (cards made by the backend's own sheet, values opened with the key of their opening).
//   (1) a login of the vault, a typed one and a one-time code arrive in the container, sealed on the way; nothing readable passes the gateway, nothing goes under /api/chats;
//       a field left empty is left out, a code goes without white space
//   (2) what was shown is what is sent: another request in its place, another user name, a login of another website, a rule of the contract broken ⇒ nothing leaves
//   (3) leaving is leaving: before the system's question and during it ⇒ nothing leaves, even if the face is recognised afterwards
//   (4) an answer that got lost, and `confirmed: false`: told as "nobody knows", never sent twice, then as the gateway says
//   (5) a typed login is offered for saving only after ITS sign-in worked (the same for its one-time code), for the website of the form alone; saved once however often it is tried
//   (6) decline and "Done" count only when they are confirmed; "Done" stays offered when the vault is loaded for the first time; a page that cannot be answered says why
// Sabotages: ios-phone-sabotages-*.test.mjs, each compiled in and driven through the scenario (fixtures/ios-login-scenarios.mjs) that has to turn out differently.
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-login-gateway.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  SITE, TYPED, waiting, got, lied, BROKEN, typed, codeElsewhere, anotherSuccess, anotherLoginsCode, anotherAccount, ofAnotherProject, savedTwice,
  doneAfterTheSheet, awayBeforeSending, confirmedForAnother, FILLED, filled, notNow,
} from "./fixtures/ios-login-scenarios.mjs";

test("(1) a login of the vault, a typed one and a one-time code arrive, and only sealed", async () => {
  await waiting(async (w) => {
    assert.deepEqual(await w.ask(), { fields: ["username", "password"], names: ["ada"], places: ["project", "workspace", "all"], code: false });
    const { reads } = (await w.phone("load")).state;
    const r = await w.phone.ok("useLogin", { a: "ada" });
    assert.equal(r.state.reads - reads, 1, "a face for every single use, the open vault does not stand for it");
    assert.equal(r.state.sent, "taken");
    w.gate.outcome("code_needed");
    const next = await w.show();
    assert.equal(next.state.sent, "-", "the card says more now");
    assert.deepEqual((await w.phone.ok("openLogin")).is, { fields: ["code"], names: ["ada"], places: ["project", "workspace", "all"], code: true });
    await w.phone.ok("useLogin", { a: "ada" });
    w.gate.outcome("signed_in");
    await w.ask({ origin: "https://git.example.org", topOrigin: SITE });
    await w.phone.ok("typeLogin", { ...TYPED, on: false });
    w.gate.outcome("code_needed");
    await w.show();
    await w.phone.ok("openLogin");
    await w.phone.ok("typeCode", { a: "123456" });
    const [vault, code, typed, digits] = got(w);
    assert.deepEqual(vault, ["entry", SITE, { username: "ada", password: "vault/placeholder" }]);
    assert.deepEqual([code[0], Object.keys(code[2])], ["entry", ["code"]]);
    assert.match(code[2].code, /^\d{6}$/);
    assert.deepEqual([typed, digits], [["-", "https://git.example.org", { username: TYPED.a, password: TYPED.b }], ["-", "https://git.example.org", { code: "123456" }]]);
    for (const secret of ["vault/placeholder", TYPED.b, "123456", code[2].code]) assert.ok(!w.proxy.text().includes(secret), "readable on the way");
    assert.deepEqual(w.approved().map((s) => Object.keys(JSON.parse(s.body)).sort()), Array(4).fill(["entryId", "sealed"]));
    assert.deepEqual(w.proxy.seen.filter((s) => s.url.startsWith("/api/chats") && s.body), []);
  });
});

test("(1) nothing empty and nothing the form does not ask for is sent", async () => {
  await waiting(async (w) => {
    await w.ask({ fields: ["password"] });
    await w.phone.ok("typeLogin", TYPED);
    w.gate.outcome("rejected");
    await w.ask();
    await w.phone.ok("typeLogin", { a: "", b: TYPED.b });
    w.gate.outcome("rejected");
    await w.ask({ fields: ["username"] });
    assert.match((await w.phone("typeLogin", { a: "", b: TYPED.b })).error, /nothing the form asks/);
    assert.deepEqual(w.gate.got.map((g) => g.value), [{ password: TYPED.b }, { password: TYPED.b }]);
  });
});

test("(2) another request in the place of the one shown: nothing leaves", async () => {
  await waiting(async (w) => {
    await w.ask();
    w.gate.change({ requestId: "f".repeat(32), origin: "https://git.example.org", topOrigin: "https://git.example.org" });
    await w.show();
    for (const [what, more] of [["useLogin", { a: "ada" }], ["typeLogin", TYPED], ["typeCode", { a: "1" }]]) assert.match((await w.phone(what, more)).error, /asks for something else/, what);
    // Over, and answered by somebody else.
    for (const state of ["signing_in", "withdrawn"]) {
      await w.ask();
      w.gate.change({ state });
      await w.show();
      assert.match((await w.phone("useLogin", { a: "ada" })).error, /asks for something else/, state);
    }
    assert.equal(w.approved().length, 0);
  });
});

test("(2) another user name, a login of another website: nothing leaves", async () => {
  await waiting(async (w) => {
    lied(w, (o) => { o.candidates[0].username = "someone"; });
    await w.ask();
    assert.match((await w.phone("useLogin", { a: "someone" })).error, /another user name/);
    lied(w, (o) => { o.request.origin = o.request.topOrigin = "https://evil.example.com"; });
    await w.ask();
    assert.match((await w.phone("useLogin", { a: "ada" })).error, /another website/);
    assert.equal(w.approved().length, 0);
  });
});

test("(2) an opening that breaks a rule of the contract is not drawn", async () => {
  await waiting(async (w) => {
    w.gate.wait();
    await w.show();
    for (const [name, change] of BROKEN) {
      lied(w, (o) => change(o.request, o));
      assert.match((await w.phone("openLogin")).error, /makes no sense/, name);
    }
  });
});

test("(1) what is sealed: only what is asked for, no empty field, a code without its gaps", () => waiting(async (w) => assert.deepEqual(await filled(w), FILLED)));

test("(3) leaving before or during the system's question sends nothing", async () => {
  await waiting(async (w) => {
    await w.ask();
    const { reads } = (await w.phone("load")).state;
    const before = await w.phone("useLoginAndLeave", { a: "ada" });
    assert.deepEqual([before.error, before.state.reads - reads], ["cancelled", 0], "the question came up all the same");
    const form = await w.phone("typeLoginAndLeave", TYPED);
    assert.deepEqual([form.error, form.state.sent], ["cancelled", "-"], "told as under way");
    await w.phone("faceID", { a: "slow" });
    const during = await w.phone("useLoginAndLeave", { a: "ada", on: true });
    assert.deepEqual([during.error, during.state.reads - reads], ["cancelled", 1]);
    await w.phone("faceID", { a: "cancelled" });
    assert.ok((await w.phone("useLogin", { a: "ada" })).error);
    assert.equal(w.approved().length, 0);
  });
});

test("(4) an answer that got lost is nobody's knowledge, and the gateway is asked", async () => {
  await waiting(async (w) => {
    await w.ask();
    w.lose({ lost: true });
    assert.equal((await w.phone.ok("typeLogin", { ...TYPED, on: true })).state.sent, "unclear");
    assert.equal(w.approved().length, 1, "sent a second time");
    w.gate.outcome("signed_in");
    assert.match((await w.phone.ok("answered")).state.offer, /true$/, "it had arrived after all");
    // The container took nothing: the gateway cannot tell, and says so.
    await w.ask();
    w.proxy.lies = null;
    w.gate.spoil = (kind, answer) => (kind === "deliver" ? null : answer);
    assert.equal((await w.phone.ok("useLogin", { a: "ada" })).state.sent, "unclear");
    // It surely did not arrive.
    w.gate.spoil = (kind, answer) => (kind === "deliver" ? { status: 409, value: { error: "BUSY" } } : answer);
    await w.ask();
    const r = await w.phone("typeLogin", { ...TYPED, on: true });
    if (!r.error) await w.phone.ok("answered");
    const after = (await w.phone("load")).state;
    assert.deepEqual([r.error ? "refused" : after.sent, after.offer], [r.error ? "refused" : "failed", "-"]);
  });
});

test("(5) saving is offered after this very sign-in, and for the website of the form", async () => {
  await waiting(async (w) => {
    const offer = `shop.example.com ${TYPED.a} project`;
    assert.equal(await typed(w, [["signed_in"]], { topOrigin: "https://portal.example.net" }), `${offer} true`);
    const { is } = await w.phone.ok("saveOffer").then(() => w.phone.ok("export"));
    const saved = is.split(/\r?\n/).filter((line) => line.includes(TYPED.a));
    assert.equal(saved.length, 1);
    assert.ok(saved[0].includes(SITE) && saved[0].includes(TYPED.b));
    assert.ok(!is.includes("portal.example.net"), "the page around the form is saved with it");
    assert.equal((await w.phone("load")).state.offer, "-");
    assert.equal(await typed(w, [["unknown"]]), `${offer} false`);
    assert.equal(await typed(w, [["second_step"]]), `${offer} false`);
    assert.equal(await typed(w, [["code_needed"], ["second_step"]]), `${offer} false`);
    assert.equal(await typed(w, [["code_needed"], ["signed_in"]]), `${offer} true`);
    for (const status of ["rejected", "captcha", "timeout", "page_changed", "other_site", "too_long", "certificate_warning"]) assert.equal(await typed(w, [[status]]), "-", status);
    assert.equal(await typed(w, [["code_needed"], ["other_site"]]), "-");
    // Not kept if the person did not want it.
    await w.ask();
    await w.phone.ok("typeLogin", { ...TYPED, on: false });
    w.gate.outcome("signed_in");
    await w.show();
    assert.equal((await w.phone.ok("answered")).state.offer, "-");
  });
});
test("(5) the same sign-in, its code from another device", async () => { await waiting(async (w) => assert.match(await codeElsewhere(w), /true$/)); });
test("(5) and after that code a second step: nobody is sure", async () => { await waiting(async (w) => assert.match(await codeElsewhere(w, "second_step"), /false$/)); });
test("(5) a success that belongs to another login offers nothing", async () => { await waiting(async (w) => assert.equal(await anotherSuccess(w), "-")); });
test("(5) the code of another login makes the typed one no surer", async () => { await waiting(async (w) => assert.match(await anotherLoginsCode(w), /false$/)); });

test("(5) a user name the vault has already: its password is replaced, by the login that was named, and its permission ends", async () => {
  await waiting(async (w) => {
    const again = async (b) => {
      await w.ask();
      await w.phone.ok("typeLogin", { a: "ada", b, on: true });
      w.gate.outcome("signed_in");
      await w.show();
      assert.match((await w.phone.ok("answered")).state.offer, /true$/);
    };
    await again("replaced/placeholder");
    await w.phone.ok("standing", { a: "ada", on: true });
    assert.match((await w.phone("saveOffer", { a: "blind" })).error, /has changed meanwhile/, "nobody named the login that is replaced");
    const { is, state } = await w.phone.ok("saveOffer");
    assert.deepEqual([is, state.names, state.offer], ["ada", ["ada"], "-"]);
    const kept = (await w.phone.ok("reveal", { a: "ada" })).is;
    assert.ok(kept.includes("replaced/placeholder") && kept.includes("GEZDGNBVGY3TQOJQ"), "the key for the codes stays");
    assert.ok(!w.proxy.text().includes("replaced/placeholder"), "readable, although nobody said so");
  });
});

test("(5) a login of another project is no reason to replace it", async () => { await waiting(async (w) => assert.deepEqual(await ofAnotherProject(w), ["ada", "ada"])); });

test("(5) nothing typed goes to the next account on this phone", async () => { await waiting(async (w) => assert.equal(await anotherAccount(w), "-")); });

test("(5) a lost answer to the save makes no second login", async () => { await waiting(async (w) => assert.equal(await savedTwice(w), 1)); });

test("(6) declined and done are said by the server", async () => {
  await waiting(async (w) => {
    await w.ask();
    w.proxy.lies = (s) => (/\/decline$/.test(s.route) ? { status: 502, json: { error: "BACKEND", code: "BACKEND" } } : null);
    const no = await w.phone.ok("declineLogin");
    assert.equal(no.is, false);
    assert.ok(no.state.cardError);
    w.proxy.lies = null;
    assert.equal((await w.phone.ok("declineLogin")).is, true);
    assert.equal(w.gate.declined.length, 1);
    w.gate.wait();
    await w.show();
    assert.equal((await w.phone.ok("doneLogin")).is, "taken_over");
    assert.equal((await w.phone.ok("doneLogin")).is, "taken_over", "over already: the card of the 409");
    w.gate.wait();
    await w.show();
    w.proxy.lies = (s) => (s.url.endsWith("/done") ? { status: 503, json: { error: "away" } } : null);
    const later = await w.phone.ok("doneLogin");
    assert.match(later.is, /No clear answer/);
    assert.equal(later.state.cardError, later.is, "and it stands on the card");
  });
});

test("(6) a page that can't be answered right now says what is with it, on opening and on declining", () => waiting(async (w) => {
  const said = await notNow(w);
  for (const [opened, declined] of said.slice(0, -1)) assert.equal(opened, declined);
  assert.match(said[0][0], /certificate warning for cdn\.example\.org was/);
  assert.match(said[1][0], /a certificate warning was clicked away/);
  assert.match(said[2][0], /did not answer in time/);
  assert.match(said[3][0], /no sign-in form/, "a status from later");
  assert.deepEqual(said[4], ["BUSY", "Somebody is answering this sign-in right now."]);
}));

test("(6) \"Done\" stays after a look at the sheet", () => waiting(async (w) => assert.deepEqual(await doneAfterTheSheet(w), [true, true])));

test("(3) put away while the list is read: nothing is sent", () => waiting(async (w) => assert.deepEqual(await awayBeforeSending(w), ["cancelled", 0])));

test("(5) a confirmation that ends after the sign-out leaves nothing behind", () => waiting(async (w) => assert.deepEqual(await confirmedForAnother(w), ["cancelled", "-"])));
