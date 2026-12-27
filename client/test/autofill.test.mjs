// The chip at a sign-in form in the native browser, and what goes into the page after its click: the decisions (client/autofill/autofill.js, rules.js), over tabs of this
// file. The page itself is in autofill-electron.test.mjs, the vault's part in autofill-vault.test.mjs.
//
// The promises and what breaks them (each seen red):
//  (1) nothing before a person did something in the page, and nothing while it cannot be seen. Sabotages: `soon(tab)` in `loaded`; `!tab.area()` out of `stale`.
//  (2) the login of a website for this website alone: the browser's word for the document, its address and the page itself agree. Sabotages: `at === tab.origin()` out; `at === seen.origin` out.
//  (3) https alone; this Mac only behind a tunnel into a project of this place, at the same number, with nobody beside it. Sabotages: the port not compared (`localPortsForScope(…).has(port)`);
//      `f.localPort === f.port`; `around.projects.includes`; `stranger` out. And the document itself came through that tunnel: the page of another project stays when the port changes hands.
//      Sabotage: `served` out of `allowed`; the instance out of tunnelAt.
//  (4) unknown is no "none". Sabotage: `if (!around) return null` with the project alone.
//  (5) project before workspace before everywhere, as the gateway chooses. Sabotage: SCOPE_KINDS read from the end.
//  (6) between the click and the value the page may have changed: then nothing goes in, and where nobody knows what did, that is said. Sabotages: `tab.document === document` out; the second `there()` out;
//      `allowed` out of `put`; `typed` false for a page that did not answer.
//  (7) the sentence about the agents once per place. Sabotage: `told.add` out.
//  (8) the keys: Escape and the arrow belong to the chip while it stands, everything else to the page. Sabotage: `!mine()` out of `key`.
//  (9) the detector of forms and the rule of one website are the backend's. Sabotage: a copy with other bytes; `registeredName(…)` compared by its last label.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { candidatesFor } from "../../server/gateway/vault-grants.js";
import { sameWebsite as backendSame } from "../../server/backend/electron/server/vault/site.js";
import { question } from "../autofill/in-page.js";
import { candidatesAt, chipBounds, sameWebsite, staysHere, trusted } from "../autofill/rules.js";
import { bench, entry, everywhere, forward, inProject, inWorkspace, settle, SHOP, TOKEN } from "./autofill-bench.mjs";

test("(1) a page that loads, scrolls or moves its own cursor is not looked at; a click is, and Tab, but no other key", async () => {
  const b = bench(), tab = b.tab();
  tab.does.loaded();
  tab.does.moved();
  for (const type of ["mouseMove", "mouseWheel", "keyDown", "char"]) tab.does.input({ type, key: "a" });
  tab.does.input({ type: "keyUp", key: "a" });
  await b.pass(1_000);
  assert.deepEqual([b.asked, b.shown], [[], null]);
  tab.does.input({ type: "keyUp", key: "Tab" });
  await b.pass(200);
  assert.equal(b.text(), "Fill in as ada");
  tab.does.input({ type: "mouseWheel" });
  assert.equal(b.shown, null, "the chip stays where the field no longer is");
  await tab.click();
  assert.ok(b.shown);
  tab.area = null;
  tab.does.moved();
  assert.equal(b.shown, null, "the page is out of sight, its chip is not");
  const n = b.asked.length;
  await tab.click();
  assert.deepEqual([b.shown, b.asked.length], [null, n]);
});

test("(1) one chip: the last look counts, and an answer that comes late brings none", async () => {
  const b = bench(), one = b.tab(), other = b.tab();
  let answer;
  b.logins.known = () => new Promise((r) => { answer = r; });
  await one.click();
  one.go("https://evil.example.net/");
  answer(b.known);
  await settle();
  assert.equal(b.shown, null, "a chip for a document that is gone");
  b.logins.known = async () => b.known;
  await one.click();
  one.go(`${SHOP}/login`);
  await one.click();
  other.seen = null;
  await other.click();
  assert.equal(b.shown, null, "the chip of another tab stays");
  await one.click();
  one.does.closed();
  assert.equal(b.shown, null);
});

test("(2) a website gets its own logins: another one, a host below it, another scheme or port, a page that says something else of itself: nothing", async () => {
  const b = bench(), tab = b.tab();
  await tab.click();
  assert.ok(b.shown);
  for (const at of ["https://evil.example.net/login", "https://a.shop.example.com/", "https://example.com/", "http://shop.example.com/", "https://shop.example.com:8443/", "https://shop.example.com./"]) {
    tab.go(at);
    await tab.click();
    assert.equal(b.shown, null, at);
  }
  // The three words for one document. Any of them alone may be behind.
  for (const change of [{ at: "https://evil.example.net/" }, { says: "https://evil.example.net" }, { says: null }, { says: "null" }, { at: "about:blank" }]) {
    tab.go(`${SHOP}/login`);
    Object.assign(tab, change);
    await tab.click();
    assert.equal(b.shown, null, JSON.stringify(change));
  }
  tab.go(`${SHOP}/login`);
  tab.seen.origin = "https://evil.example.net";
  await tab.click();
  assert.equal(b.shown, null);
});

test("(2) a form that leads to another website, into the address or nowhere readable gets no chip", () => {
  const to = (action, method = "post") => staysHere(SHOP, [{ action, method }, null]);
  assert.deepEqual([to(`${SHOP}/go`), to("https://login.example.com/go"), to(`${SHOP}/go`, null), staysHere(SHOP, [null, null])], [true, true, true, true]);
  for (const [action, method] of [["https://evil.example.net/"], ["http://shop.example.com/go"], [`${SHOP}/go`, "get"], ["javascript:go()"], ["mailto:a@example.com"], [""]]) assert.equal(to(action, method), false, `${action} ${method}`);
  assert.equal(staysHere(SHOP, [{ action: `${SHOP}/go`, method: "post" }, { action: "https://evil.example.net/", method: "post" }]), false, "the button is right and the form is not");
});

test("(3) this Mac: only behind a tunnel of cbase into a project of this place, at the number it has there, and with nobody beside it", async () => {
  const at = "http://localhost:3000", entries = [entry("ada", { sites: [at, "http://localhost:4000", "http://127.0.0.1:3000", "http://[::1]:3000", "http://app.localhost:3000", "https://localhost:3000"] })];
  const chip = async (more, url = `${at}/login`) => { const b = bench({ entries, ...more }), tab = b.tab(url); if (more.stranger) b.strangers.add(3000); await tab.click(); return b.text(); };
  assert.equal(await chip({ forwards: [forward(3000)] }), "Fill in as ada");
  assert.equal(await chip({ forwards: [forward(3000)] }, "http://127.0.0.1:3000/login"), "Fill in as ada");
  assert.equal(await chip({ forwards: [forward(3000)], scope: "ws:w1" }), "Fill in as ada", "the browser of the workspace the project belongs to");
  const no = {
    "nothing of cbase listens there": {}, "a tunnel at another port": { forwards: [forward(4000)] }, "it moved aside: localhost:3000 is somebody else": { forwards: [forward(3000, { localPort: 3001 })] },
    "another number inside": { forwards: [forward(8000, { localPort: 3000 })] }, "a project of another place": { forwards: [forward(3000, { instance: "p2/main" })] }, "a tunnel nobody knows the project of": { forwards: [forward(3000, { instance: null })] },
    "a project of another workspace": { forwards: [forward(3000, { instance: "p9/main" })], scope: "ws:w1" }, "somebody listens beside the tunnel": { forwards: [forward(3000)], stranger: true },
  };
  for (const [why, more] of Object.entries(no)) assert.equal(await chip(more), null, why);
  for (const url of ["http://[::1]:3000/", "http://app.localhost:3000/", "https://localhost:3000/", "http://localhost:4000/"]) assert.equal(await chip({ forwards: [forward(3000)] }, url), null, url);
  const around = { projectId: "p1", workspaceId: "w1", projects: ["p1"] };
  for (const origin of ["file://", "null", "about:blank", "data:text/html,x", "ftp://shop.example.com", "http://192.168.1.2", "http://shop.example.com"]) assert.equal(trusted(origin, "proj:p1", around, []).ok, false, origin);
});

test("(3) the page came from another project and still stands when its port changes hands: no chip, no value, no offer, until it is loaded anew", async () => {
  const at = "http://localhost:3000", b = bench({ entries: [entry("ada", { sites: [at], scopes: inProject })], forwards: [forward(3000, { instance: "p2/main" })] }), tab = b.tab(`${at}/login`);
  await tab.click();
  assert.equal(b.shown, null, "the app of p2 in the browser of p1");
  const sends = async () => { tab.sent = { origin: at, kind: "login", username: "eve", password: "placeholder-typed" }; tab.does.input({ type: "mouseDown", button: "left", x: 1, y: 1 }); await settle(); Object.assign(tab, { sent: null, still: false }); await b.pass(2_500); };
  for (const instance of ["p1/main", "p1/copy"]) {
    b.forwards = [forward(3000, { instance })];
    await tab.click();
    assert.equal(b.shown, null, `${instance}: the document is still the one of p2`);
    await sends();
    assert.equal(b.shown, null, `${instance}: what was typed at p2 is offered as a login of p1`);
  }
  tab.go(`${at}/login`);
  await tab.click();
  assert.equal(b.text(), "Fill in as ada");
  b.autofill.act("go");
  b.forwards = [forward(3000)];
  assert.deepEqual([await b.opened[0].put({ username: "ada", password: "placeholder" }), tab.filled], [{ code: "MOVED", typed: false }, []], "another instance of the same project is another program");
  b.forwards = [forward(3000, { instance: "p1/copy" })];
  await tab.click();
  assert.equal(b.text(), "Fill in as ada", "the one it came from is back");
  // Sent while the port belonged to p1, and somebody else has it by the time the form is gone.
  tab.does.input({ type: "mouseWheel" });
  tab.still = true;
  tab.sent = { origin: at, kind: "login", username: "eve", password: "placeholder-typed" };
  tab.does.input({ type: "mouseDown", button: "left", x: 1, y: 1 });
  await settle();
  b.forwards = [forward(3000)];
  tab.go(`${at}/account`);
  tab.still = false;
  await b.pass(2_500);
  assert.equal(b.shown, null, "typed into another program than the one that stands there now");
});

test("(4) unknown is no \"none\": without the list or the places of the workspaces, without a vault, in a place that is gone: no chip", async () => {
  for (const change of [{ known: null }, { known: { exists: false, entries: [entry("ada")] } }, { workspaces: null }, { workspaces: [] }]) {
    const b = bench(), tab = b.tab();
    Object.assign(b, change);
    await tab.click();
    assert.equal(b.shown, null, JSON.stringify(change));
  }
});

test("(5) the logins of the nearest place, exactly as the gateway chooses for an agent", async () => {
  const some = [entry("everywhere"), entry("workspace", { scopes: inWorkspace }), entry("project", { scopes: inProject, hasTotp: true }), entry("other", { scopes: [{ kind: "project", id: "p2" }] }), entry("bare", { hasPassword: false, hasTotp: true }), entry("far", { sites: ["https://other.example.com"] })];
  for (const [projectId, workspaceId] of [["p1", "w1"], ["p5", "w1"], ["p5", "w5"], ["p2", "w1"], [null, "w1"], [null, "w9"]]) for (const code of [false, true]) {
    const theirs = candidatesFor(some.map((e) => ({ standing: false, ...e })), { origin: SHOP, projectId, workspaceId, fields: code ? ["code"] : ["username", "password"] }).map((c) => c.entryId);
    assert.deepEqual(candidatesAt(some, { origin: SHOP, projectId, workspaceId, code }).map((e) => e.id), theirs, JSON.stringify([projectId, workspaceId, code]));
  }
  const b = bench({ entries: some }), tab = b.tab();
  await tab.click();
  assert.equal(b.text(), "Fill in as project");
  const wide = bench({ entries: [entry("ada"), entry("bob")], scope: "ws:w1" }), page = wide.tab();
  await page.click();
  assert.equal(wide.text(), "Choose a login");
  page.seen.name = "BOB";
  await page.click();
  assert.equal(wide.text(), "Fill in as bob", "the name stands there already");
  page.seen.kind = "code";
  await page.click();
  assert.equal(wide.shown, null, "neither of them has a code");
  wide.known.entries = [entry("")];
  page.seen.kind = "login";
  await page.click();
  assert.equal(wide.text(), "Fill in");
});

test("(6) the click opens the vault for exactly this page; the value goes in while it is still the same one", async () => {
  const b = bench(), tab = b.tab();
  await tab.click();
  b.autofill.act("go");
  const [job] = b.opened;
  assert.deepEqual([job.kind, job.origin, job.projectId, job.workspaceId, job.name, b.shown], ["login", SHOP, "p1", "w1", "ada", null]);
  const values = { username: "ada", password: "placeholder" };
  assert.deepEqual(await job.put(values), { code: null });
  assert.deepEqual(tab.filled, [{ token: TOKEN, origin: SHOP, href: `${SHOP}/login`, sends: tab.seen.sends, values }]);
  assert.equal(b.opened.length, 1);
  b.autofill.act("go");
  assert.equal(b.opened.length, 1, "a chip that is gone was pressed");
  for (const [answer, said] of [["moved", { code: "MOVED", typed: false }], [null, { code: "MOVED", typed: true }], ["partly", { code: "MOVED", typed: true }], [{ refused: true, typed: false }, { code: "REFUSED_THERE", typed: false }], [{ refused: true, typed: true }, { code: "REFUSED_THERE", typed: true }], [{ tooLong: 6 }, { code: "NO_FORM", status: "too_long", detail: "6", typed: false }]]) { tab.answer = answer; assert.deepEqual(await job.put(values), said); }
});

test("(6) wrong origin, a new document, a tunnel that ended or a tab that is gone by the time the vault is open: the value goes nowhere", async () => {
  const values = { username: "ada", password: "placeholder" }, at = "http://localhost:3000";
  const change = {
    "another document of the same website": ({ tab }) => tab.does.loaded(), "another website": ({ tab }) => tab.go("https://evil.example.net/"), "the browser names another document": ({ tab }) => { tab.says = "https://evil.example.net"; },
    "the tab was closed": ({ tab }) => tab.does.closed(), "the tunnel leads elsewhere": ({ b }) => { b.forwards = [forward(3000, { instance: "p9/main" })]; }, "the tunnel ended": ({ b }) => { b.forwards = []; },
    "somebody else listens there now": ({ b }) => b.strangers.add(3000),
    "it goes while the port is asked about": ({ b, tab }) => { const { workspaces } = b.logins; b.logins.workspaces = async () => { tab.go("https://evil.example.net/"); return workspaces(); }; },
  };
  for (const [why, how] of Object.entries(change)) {
    const b = bench({ entries: [entry("ada", { sites: [at] })], forwards: [forward(3000)] }), tab = b.tab(`${at}/login`);
    await tab.click();
    b.autofill.act("go");
    how({ b, tab });
    assert.deepEqual(await b.opened[0].put(values), { code: "MOVED", typed: false }, why);
    assert.deepEqual(tab.filled, [], why);
  }
});

test("(7) that this does not sign in the agents is said once per place, and not again after the person did something at the chip", async () => {
  const b = bench(), tab = b.tab(), note = "Signing in here does not sign in your agents. They use their own browser.";
  await tab.click();
  assert.equal(b.shown.note, note);
  await tab.click();
  assert.equal(b.shown.note, note, "it was only shown, and nobody did anything");
  b.autofill.act("dismiss");
  assert.deepEqual([[...b.told], b.shown, tab.focused, b.opened], [["proj:p1"], null, 1, []]);
  await tab.click();
  assert.equal(b.shown.note, null);
});

test("(8) Escape closes the chip and the arrow leads to it; without a chip, and with a modifier, the keys belong to the page", async () => {
  const b = bench(), tab = b.tab(), key = (k, more = {}) => tab.does.key({ type: "keyDown", key: k, ...more });
  assert.deepEqual([key("Escape"), key("ArrowDown")], [false, false]);
  await tab.click();
  assert.deepEqual([key("a"), key("Enter"), key("Escape", { shift: true }), key("ArrowDown", { alt: true }), tab.does.key({ type: "keyUp", key: "Escape" })], [false, false, false, false, false]);
  assert.equal(key("ArrowDown"), true);
  tab.does.left();
  await b.pass(1);
  assert.ok(b.shown, "the way to the chip closed it");
  assert.equal(key("Escape"), true);
  assert.equal(b.shown, null);
  b.chipHasKeys = false;
  await tab.click();
  tab.does.left();
  await b.pass(1);
  assert.equal(b.shown, null, "the keyboard is elsewhere and the chip still stands");
});

test("the chip stands below its field, above it at the lower edge, and never outside the page", () => {
  const area = { x: 100, y: 50, width: 800, height: 600 }, size = { width: 300, height: 40 }, at = (field, zoom = 1) => chipBounds(field, zoom, area, size);
  assert.deepEqual(at({ x: 10, y: 20, w: 200, h: 30 }), { x: 110, y: 104, width: 300, height: 40 });
  assert.deepEqual(at({ x: 10, y: 20, w: 200, h: 30 }, 1.5), { x: 115, y: 129, width: 300, height: 40 });
  assert.deepEqual(at({ x: 700, y: 560, w: 90, h: 30 }), { x: 600, y: 566, width: 300, height: 40 });
  assert.deepEqual(at({ x: -50, y: -10, w: 200, h: 600 }), { x: 100, y: 50, width: 300, height: 40 });
  for (const field of [{ x: 10, y: 600, w: 200, h: 30 }, { x: 10, y: -30, w: 200, h: 30 }, { x: 800, y: 0, w: 10, h: 10 }]) assert.equal(at(field), null);
});

test("(9) what a sign-in form is comes from the backend's file, and what one website is agrees with the backend", () => {
  const source = new URL("../../server/backend/electron/server/vault/field-detector.js", import.meta.url), text = fs.readFileSync(source, "utf8");
  assert.ok(question("look").includes(text.replace(/^export /gm, "")), "the page runs something else than the backend's detector");
  const beside = new URL("../autofill/field-detector.js", import.meta.url);
  if (fs.existsSync(beside)) assert.equal(fs.readFileSync(beside, "utf8"), text, "the copy beside the app's files is another one");
  const list = ["https://shop.example.com", "https://login.example.com", "https://example.com", "https://example.org", "http://shop.example.com", "https://example.co.uk", "https://b.other.co.uk", "https://a.example.co.uk", "https://one.github.io", "https://two.github.io", "https://127.0.0.1", "https://127.0.0.1:8443", "http://localhost:3000", "http://localhost:4000", "https://10.0.0.1"];
  for (const a of list) for (const b of list) assert.equal(sameWebsite(a, b), backendSame(a, b), `${a} ${b}`);
  assert.equal(sameWebsite("nothing", list[0]), false);
});

test("a question to the page is one expression whatever the values are, and it never speaks of them when it fails", () => {
  const values = { password: "\u2028`${x}`</script>\\\"'" };
  const run = (code) => new Function(`return ${code}`)();
  assert.equal(run(question("fill", { token: "t", values })), "moved");
  assert.equal(run(question("look")), null, "there is no document here: it fails inside, and says nothing");
});
