// The works of the page of the logins: each builds a gateway and a vault, plays one course and checks what it promises. vault-kept.test.mjs runs them as
// they are and says what each is about, vault-kept-sabotages-*.test.mjs with one thing broken (vault-kept-sabotages.mjs).
import { after } from "node:test";
import assert from "node:assert/strict";
import { vaultLib } from "./vault-lib.mjs";
import { GOOD, ID, PW, SECRET, SITE, TOTP, vaultPage as world } from "./vault-ui.mjs";

export const { M, drop } = await vaultLib();
after(drop);
const NEXT = "placeholder-next-2";

const within = (work, options) => async (more = {}) => { const w = await world({ ...options, ...more }); try { await work(w); } finally { await w.end(); } };

export const clock = within(async (w) => {
  const { v, b, vault } = w;
  await w.edit("");
  await b.until(() => w.value() === SECRET, "the form");
  vault.lock();
  await b.until(() => w.value() === undefined, "an untouched form goes with the vault");
  await v.press("Close");
  await vault.openWithPasskey();
  await w.edit();
  vault.lock();
  await v.see("The vault has closed.");
  assert.equal(w.value(), NEXT, "what was typed went with the vault");
  b.key(b.doc.body, "Escape");
  await v.press("[data-vault-keep]");
  assert.equal(w.value(), NEXT);
  await v.press("[data-vault-open]", w.sheet());
  await b.until(() => !b.doc.querySelector("[data-vault-submit]").disabled, "open again");
  await v.submit();
  await w.closed();
  assert.equal((await vault.read(w.entry())).password, NEXT);
});

export const session = within(async (w) => {
  const { v, b, vault } = w;
  await w.edit();
  v.cookie = "";
  await v.submit();
  await v.see("Your session has ended.");
  await v.press("Not now");
  await v.see("Sign in again.");
  assert.equal(w.value(), NEXT);
  await v.submit();
  await v.fill("session", "wrong-password");
  await v.press("[data-vault-again-go]");
  await v.see("Wrong password.");
  await v.fill("session", GOOD);
  await v.press("[data-vault-again-go]");
  await w.closed();
  assert.equal((await vault.read(w.entry())).password, NEXT);
  assert.deepEqual([v.sent(NEXT), v.sent(GOOD), v.leaks(NEXT, true)], [0, 0, []]);
});

export const gone = within(async (w) => {
  const { v, b, vault } = w;
  await w.edit();
  // Somebody deletes the vault on another device.
  const { scheme, salt, iterations } = await (await v.pass("POST", "/gw/login/start", { username: "ada" })).json();
  assert.equal(scheme, 2);
  const keys = await M.passwordKeys(GOOD, { salt, iterations });
  assert.equal((await v.pass("DELETE", "/gw/vault", { proof: keys.proof })).status, 200);
  await v.submit();
  await v.see("There is no vault any more.");
  await b.until(() => vault.snapshot().state.is === "none", "the page knows it");
  assert.equal(w.value(), NEXT, "the form went with the page behind it");
});

export const lost = within(async (w) => {
  const { v, b } = w;
  const loseOnce = (method) => { v.between = async (m, p, body) => { if (m !== method) return null; v.between = null; await v.pass(m, p, body); throw new TypeError("Failed to fetch"); }; };
  await w.edit();
  loseOnce("PUT");
  await v.submit();
  await w.closed();
  assert.deepEqual([w.entry().rev, b.doc.body.textContent.includes("in the meantime")], [2, false], "one's own change taken for somebody else's");
  await v.press("[data-vault-entry]");
  await v.press("[data-vault-delete]");
  loseOnce("DELETE");
  await v.submit();
  await w.closed();
  assert.equal(w.entry(), undefined);
});

export const outdated = within(async (w) => {
  const { v, b, vault } = w;
  // The proof of the open vault, as this page sends it.
  let auth = "";
  v.between = async (m) => { auth ||= v.headers["x-cbase-vault"] ?? ""; return null; };
  await vault.setScopes(w.entry(), [{ kind: "all", id: "" }]);
  v.between = null;
  assert.ok(auth);
  const stale = w.entry(), raw = (await (await v.pass("GET", "/gw/vault")).json()).entries[0];
  // Changed on another device, under this page's hands.
  const elsewhere = async () => {
    const e = (await (await v.pass("GET", "/gw/vault")).json()).entries[0];
    v.headers = { ...v.headers, "x-cbase-vault": auth };
    const r = await v.pass("PUT", `/gw/vault/entries/${ID}`, { rev: e.rev, accessRev: raw.accessRev, keyGen: raw.keyGen, sites: raw.sites, username: `theirs-${e.rev}`, hasPassword: true, hasTotp: false, hasNote: false, cipher: raw.cipher, scopes: raw.scopes });
    assert.equal(r.status, 200, await r.clone().text());
  };
  await elsewhere();
  await assert.rejects(() => vault.standingOn(stale, false), (e) => e.code === "REV" || e.code === "UNREADABLE");
  await b.until(() => w.entry().rev === 2, "read anew after the standing permission");
  const old = w.entry();
  await elsewhere();
  await assert.rejects(() => vault.remove(old), (e) => e.code === "REV");
  assert.equal(w.entry().rev, 3, "read anew after the deletion");
});

export const claims = within(async (w) => {
  const { v, b, vault } = w, standing = (l) => /"standing":\{/.test(l);
  // The server says that agents may use it. Nobody here ever said so.
  const lie = async (m, p) => { if (m !== "GET" || !p.startsWith("/gw/vault")) return null; const j = await (await v.pass(m, "/gw/vault")).json(); return Response.json({ ...j, entries: (j.entries ?? []).map((e) => ({ ...e, standing: true })) }); };
  v.between = lie;
  await vault.load();
  assert.equal(w.entry().standing, true);
  await w.edit();
  await v.see("This browser does not know that from you.");
  v.between = null;
  await v.submit();
  await w.closed();
  assert.deepEqual([v.sent(NEXT), v.log.filter(standing).length], [0, 0], "a readable password on the server's word");
  // Switched on by hand it goes once, and along with the next change.
  await w.edit("");
  await v.press('[role="switch"][title="Standing permission"]');
  await v.submit();
  await w.closed();
  assert.equal(v.sent(NEXT), 1);
  await w.edit("placeholder-third-3");
  assert.ok(!b.doc.body.textContent.includes("does not know that from you"));
  await v.submit();
  await w.closed();
  assert.deepEqual([v.sent("placeholder-third-3"), w.entry().standing], [1, true]);
});

const ENTRY = { id: ID, rev: 1, accessRev: 1, keyGen: 1, sites: [SITE], username: "ada", hasPassword: true, hasTotp: false, hasNote: false, cipher: "v1.x", scopes: [{ kind: "all", id: "" }], domains: [], standing: false, standingTotp: false, rejectedAt: null, createdAt: 1, updatedAt: 1 };
const WAY = { id: "w", kind: "device", keyGen: 1, cipher: "x" };
const VAULT = { userId: "u", needsNewPassword: false, exists: true, epoch: "e", keyGen: 1, revision: 1, standing: { key: "ready" }, oldClients: [], full: true, entries: [ENTRY], wraps: [],
  password: { state: "current", id: "w", keyGen: 1, salt: "s", iterations: 600_000 } };
export function forms(m) {
  assert.equal(m.normVault(VAULT).entries.length, 1);
  const t = (k) => `t:${k}`;
  for (const [what, x] of [
    ["website", { entries: [{ ...ENTRY, sites: ["shop.example.com"] }] }], ["website with a path", { entries: [{ ...ENTRY, sites: [`${SITE}/x`] }] }], ["script", { entries: [{ ...ENTRY, sites: ["javascript:alert(1)"] }] }],
    ["user name", { entries: [{ ...ENTRY, username: { toString: "x" } }] }], ["long user name", { entries: [{ ...ENTRY, username: "x".repeat(5000) }] }], ["switch", { entries: [{ ...ENTRY, standing: "yes" }] }],
    ["place", { entries: [{ ...ENTRY, scopes: [{ kind: "planet", id: "" }] }] }], ["revision", { entries: [{ ...ENTRY, rev: "1" }] }], ["negative", { revision: -1 }], ["way in", { wraps: [{ id: "w", kind: "backdoor", keyGen: 1 }] }],
    ["state", { password: { state: "other" } }], ["list", { entries: "none" }], ["twice", { entries: [ENTRY, { ...ENTRY, username: "eve" }] }], ["way in twice", { wraps: [WAY, WAY] }], ["a time no calendar has", { entries: [{ ...ENTRY, rejectedAt: 8.64e15 + 1 }] }],
    ["what was refused", { entries: [{ ...ENTRY, rejectedAt: 1, rejectedPurpose: "all" }] }], ["a permission for nothing", { entries: [{ ...ENTRY, hasPassword: false, standing: true }] }], ["for the code alone", { entries: [{ ...ENTRY, hasTotp: true, standingTotp: true }] }], ["for a code that is not there", { entries: [{ ...ENTRY, standing: true, standingTotp: true }] }], ["key", { standing: { key: "fine" } }],
  ]) assert.throws(() => m.normVault({ ...VAULT, ...x }), (e) => m.faultText(e, t) === "t:The server sent something that is not an answer of the vault.", what);
}

export const slow = within(async (w) => {
  const { v, b } = w;
  assert.ok(b.doc.querySelector("[data-vault-entry]").textContent.includes("shop.example.com"));
  await w.edit();
  await v.submit();
  await w.closed();
});

// ── (9) to (17) ──
const NOTE = "placeholder-note-4", saveAs = (vault, more) => { const e = vault.entry(ID); return vault.read(e).then((secret) => vault.save({ id: ID, rev: e.rev, accessRev: e.accessRev, sites: e.sites, username: e.username, scopes: e.scopes, standing: null, ...more, secret: { ...secret, ...more.secret } })); };
export const together = within(async (w) => {
  const { v, b, vault } = w, now = async () => { const e = w.entry(), s = await vault.read(e); return [e.username, s.password, s.note]; };
  // Different fields: no question at all.
  await w.edit();
  await w.elsewhere((o) => saveAs(o, { username: "theirs", secret: { note: NOTE } }));
  await v.submit();
  await w.closed();
  assert.deepEqual(await now(), ["theirs", NEXT, NOTE]);
  // The password in both: asked, by name, and the rest is put together either way.
  for (const [button, kept] of [["[data-vault-theirs]", "placeholder-b-0"], ["[data-vault-submit]", "placeholder-mine-1"]]) {
    const n = kept.at(-1);
    await w.edit(`placeholder-mine-${n}`);
    b.type(w.sheet().querySelector("textarea"), `my note ${n}`);
    await w.elsewhere((o) => saveAs(o, { username: `eve${n}`, secret: { password: `placeholder-b-${n}` } }));
    await v.submit();
    const asked = await b.until(() => b.doc.querySelector("[data-vault-clash]"), "the question");
    assert.match(asked.textContent, /here and there: Password\./);
    await v.press(button);
    await b.until(() => w.value() === kept, "back in the form with the chosen one");
    await v.submit();
    await w.closed();
    assert.deepEqual(await now(), [`eve${n}`, kept, `my note ${n}`]);
  }
});

export const again = within(async (w) => {
  const { v, b, vault } = w;
  await w.edit();
  // The save arrives, and then the line is gone for a while: nobody can tell.
  let cut = false;
  v.between = async (m, p, body) => { if (m === "PUT" && !cut) { cut = true; await v.pass(m, p, body); } if (cut) throw new TypeError("Failed to fetch"); return null; };
  await v.submit();
  await v.see("The server did not answer.");
  v.between = null;
  await v.fill("secret", "placeholder-third-3");
  await v.submit();
  await w.closed();
  assert.deepEqual([w.entry().rev, (await vault.read(w.entry())).password], [3, "placeholder-third-3"]);
  assert.ok(!b.doc.body.textContent.includes("in the meantime"));
});

export const closed = within(async (w) => {
  const { v, b, vault } = w;
  await w.edit("");
  await b.until(() => w.value() === SECRET && w.sheet().querySelector("[data-vault-code]"), "the form with its values");
  b.type([...w.sheet().querySelectorAll("input")].find((x) => x.value === "ada"), "eve");
  vault.lock();
  await v.see("The vault has closed.");
  await b.settle();
  const held = [...w.sheet().querySelectorAll("input, textarea")].map((x) => x.value);
  assert.ok(!held.includes(SECRET) && !held.includes(NOTE), "a stored value stands in the closed form");
  assert.deepEqual([held.includes("eve"), !!w.sheet().querySelector("[data-vault-code]"), [...w.sheet().querySelectorAll("button")].some((x) => x.textContent === "Show")], [true, false, false]);
  await v.press("[data-vault-open]", w.sheet());
  await b.until(() => w.value() === SECRET, "read again");
  await v.submit();
  await w.closed();
  assert.deepEqual([w.entry().username, await vault.read(w.entry())], ["eve", { password: SECRET, note: NOTE, totp: TOTP }]);
}, { secret: { note: NOTE, totp: TOTP } });

export const covered = within(async (w) => {
  const { v, vault } = w;
  // Switched on here for the password alone. The server says: for the code as well.
  v.between = async (m, p) => { if (m !== "GET" || !p.startsWith("/gw/vault")) return null; const j = await (await v.pass(m, "/gw/vault")).json(); return Response.json({ ...j, entries: j.entries.map((e) => ({ ...e, standingTotp: true })) }); };
  await vault.load();
  assert.deepEqual([w.entry().standingTotp, vault.standingByHand(w.entry())], [true, { totp: false }]);
  await w.edit();
  await v.see("covers the one-time code as well");
  v.between = null;
  await v.submit();
  await w.closed();
  assert.deepEqual([v.sent(NEXT), v.sent(TOTP.secret), w.entry().standing, w.entry().standingTotp], [1, 0, true, false]);
  // Switched on here for both: both go along.
  await vault.standingOn(w.entry(), true);
  assert.deepEqual(vault.standingByHand(w.entry()), { totp: true });
}, { secret: { totp: TOTP }, standing: { totp: false } });

export const late = within(async (w) => {
  const { v, b, vault } = w, clock = Date.now;
  vault.lock();
  // The password manager is still open when the page is left; its answer comes afterwards.
  const get = v.manager.get;
  let go;
  v.manager.get = async function (o) { await new Promise((r) => { go = r; }); return get.call(this, o); };
  const opening = assert.rejects(() => vault.openWithPasskey(), (e) => e.code === "LOCKED");
  await b.until(() => go, "the password manager");
  vault.lock();
  go();
  await opening;
  assert.equal(vault.snapshot().open, false);
  v.manager.get = get;
  try {
    // The machine slept: no timer ran, but three minutes are over.
    for (const step of ["touch", "read"]) {
      Date.now = clock;
      await vault.openWithPasskey();
      Date.now = () => clock() + 3 * 60_000;
      if (step === "touch") vault.touch(); else await assert.rejects(() => vault.read(w.entry()), (e) => e.code === "LOCKED");
      assert.equal(vault.snapshot().open, false, step);
    }
    Date.now = clock;
    await vault.openWithPasskey();
    Date.now = () => clock() + 3 * 60_000;
    b.w.dispatchEvent(new b.w.Event("focus"));
    assert.equal(vault.snapshot().open, false, "the window came back to the front");
  } finally { Date.now = clock; }
});

export const other = within(async (w) => {
  const { v, b, gw } = w;
  gw.users.createUser({ username: "eve", password: PW });
  await w.edit();
  // In another tab: the same cookie, another person.
  v.cookie = "";
  assert.equal((await v.pass("POST", "/gw/login", { username: "eve", password: PW })).status, 200);
  await v.submit();
  await v.see("Somebody else is signed in here by now.");
  await b.settle();
  assert.ok(!w.sheet(), "the form of the former account is still there");
  assert.ok(!b.doc.body.textContent.includes("shop.example.com") && !v.log.some((l) => l.startsWith("POST /gw/vault ")));
  assert.deepEqual([w.vault.snapshot().state, w.vault.snapshot().open], [null, false]);
});

export const leaves = within(async (w) => {
  const { v, b } = w, limits = [], timeout = AbortSignal.timeout;
  AbortSignal.timeout = () => { const c = new AbortController(); limits.push(c); return c.signal; };
  try {
    let give;
    v.between = (m, p) => (p.startsWith("/gw/vault/log") ? new Promise((r) => { give = r; }) : null);
    await v.press("[data-vault-log-open]");
    await b.until(() => give, "the log is asked for");
    await b.settle();
    await v.press("[data-vault-close]");
    await w.closed();
    give(Response.json({ rows: [] }));
    await b.settle();
    // A save nobody answers: no way out while it may still arrive, and an end when its time is over.
    await w.edit();
    let put = false;
    v.between = (m) => (m === "PUT" ? new Promise(() => { put = true; }) : null);
    await v.submit();
    await b.until(() => put, "asked");
    assert.ok(b.doc.querySelector("[data-vault-close]").disabled);
    limits.at(-1).abort(new DOMException("x", "TimeoutError"));
    await v.see("The server did not answer.");
    assert.equal(w.value(), NEXT);
  } finally { AbortSignal.timeout = timeout; }
});

export const understood = within(async (w) => {
  const { v, b, vault, gw } = w;
  // The search as people do it.
  for (let i = 0; i < 6; i++) await vault.save({ id: `10000000-0000-4000-8000-00000000000${i}`, rev: 0, sites: [i ? `https://s${i}.example.com` : "https://xn--mnchen-3ya.example"], username: `u${i}`, secret: { password: SECRET, note: "", totp: null }, scopes: [{ kind: "all", id: "" }], standing: null });
  const search = await b.until(() => b.doc.querySelector('input[placeholder="Search by website or user name"]'), "the search");
  for (const [typed, name] of [["https://shop.example.com/login?x=1", "ada"], ["m\u00fcnchen.example", "u0"], ["s3", "u3"]]) {
    b.type(search, typed);
    await b.until(() => b.doc.querySelectorAll("[data-vault-entry]").length === 1, typed);
    assert.ok(b.doc.querySelector("[data-vault-entry]").textContent.includes(name));
  }
  b.type(search, "ada");
  // Without a clipboard (a page over http) nothing offers to copy.
  Object.defineProperty(b.w.navigator, "clipboard", { value: undefined, configurable: true });
  await v.press("[data-vault-entry]");
  assert.ok(!b.doc.querySelector("[data-vault-copy]"));
  await v.press("[data-vault-close]");
  // No passkey for this address: the password, before everything goes into a file.
  const { waysIn } = vault.snapshot().state;
  await vault.removeWay(waysIn[0].id);
  await v.press("Export\u2026");
  assert.ok((await b.until(() => b.doc.querySelector("[data-vault-submit]"), "the export")).disabled);
  await v.fill("password", "wrong-password");
  await v.submit();
  await v.see("Wrong password.");
  assert.ok(!v.log.some((l) => l.includes("/exported")));
  await v.see("Do not open it in a spreadsheet");
  await v.press("[data-vault-close]");
  await v.press("[data-vault-throw]");
  await w.closed();
  // The session is over: signing in on the spot, where the list says so. Then the vault is gone, and what this browser knows of the server stays.
  v.cookie = "";
  await vault.load();
  await v.see("Your session has ended.");
  await v.press("[data-vault-reread]");
  await v.fill("session", GOOD);
  await v.press("[data-vault-again-go]");
  await b.until(() => !w.sheet() && !b.doc.querySelector("[data-vault-reread]"), "read after signing in");
  const { userId } = vault.snapshot().state;
  gw.users.createUser({ username: "root", password: PW, role: "admin" });
  v.between = (m, p) => (m === "GET" && p.startsWith("/gw/vault") ? Response.json({ userId, needsNewPassword: false, exists: false, standing: { key: "ready" }, oldClients: [] }) : null);
  await vault.load();
  await v.press("[data-vault-gone]");
  await b.until(() => !b.doc.querySelector("[data-vault-gone]"), "understood");
  assert.ok(b.M.memory.knowsProof("ada"), "the server may ask for the readable password again");
  v.between = null;
  // A 401 of the container is no end of the session.
  const t = (k, p) => k.replace("{status}", p?.status);
  assert.equal(b.M.faultText(Object.assign(new Error("x"), { httpStatus: 401, askedAt: "/api/x" }), t), "The server refused this (error 401).");
  assert.equal(b.M.faultText(Object.assign(new Error("x"), { httpStatus: 401, askedAt: "/gw/vault" }), t), "Your session has ended. Sign in again.");
  assert.equal(b.M.faultText(new TypeError("x is undefined"), t), "That did not work in this browser.");
}, { more: 'export { faultText } from "@/lib/vault/texts";' });

export const account = within(async (w) => {
  const { v, b } = w;
  b.render(b.h(b.M.GatewayGate, null, b.h(b.M.EnvironmentSettings)));
  await v.press('[data-account-action="delete"]');
  b.type(await b.until(() => b.doc.querySelector('[data-account-action="delete-password"]'), "the password"), GOOD);
  v.between = (m, p) => { if (p === "/gw/login/start") throw new TypeError("Failed to fetch"); return null; };
  await v.press('[data-account-action="delete-confirm"]');
  await v.see("The server did not answer.");
  v.between = (m, p) => (p === "/gw/login/start" ? Response.json({ scheme: 1, salt: null, iterations: null }) : null);
  await v.press('[data-account-action="delete-confirm"]');
  await v.see("Your password was not sent.");
  assert.equal(v.sent(GOOD), 0);
});

export const putBack = within(async (w) => {
  const { v, b, vault } = w, NEW = "placeholder-phone-7";
  await w.edit();
  await v.fill("secret", SECRET);
  await v.press("Another website");
  b.type(w.sheet().querySelector("textarea"), "my note");
  await w.elsewhere((o) => saveAs(o, { sites: [SITE, "https://pay.example.com"], secret: { password: NEW } }));
  await v.submit();
  await w.closed();
  const e = w.entry(), secret = await vault.read(e);
  assert.deepEqual([secret.password, secret.note, [...e.sites].sort()], [NEW, "my note", ["https://pay.example.com", SITE]], "an old value went over the new one");
  // Asked about one field, the form keeps nothing of the one that was put back either.
  await w.edit("placeholder-x");
  await v.fill("secret", NEW);
  b.type(w.sheet().querySelector("textarea"), "mine again");
  await w.elsewhere((o) => saveAs(o, { secret: { password: "placeholder-phone-8", note: "theirs" } }));
  await v.submit();
  assert.match((await b.until(() => b.doc.querySelector("[data-vault-clash]"), "the question")).textContent, /here and there: Notes\./);
  await v.press("[data-vault-submit]");
  await b.until(() => w.value() === "placeholder-phone-8", "the password of the other device");
  await v.submit();
  await w.closed();
  assert.deepEqual(Object.values(await vault.read(w.entry())).slice(0, 2).sort(), ["mine again", "placeholder-phone-8"]);
});

export const reopened = within(async (w) => {
  const { v, b, vault } = w;
  await w.edit();
  v.between = async (m) => { if (m === "PUT") throw new TypeError("Failed to fetch"); return null; };
  await v.submit();
  await v.see("The server did not answer.");
  v.between = null;
  vault.lock();
  await v.see("The vault has closed.");
  await v.press("[data-vault-open]", w.sheet());
  await b.until(() => !b.doc.querySelector("[data-vault-submit]").disabled, "it can be saved again");
  await v.submit();
  await w.closed();
  assert.equal((await vault.read(w.entry())).password, NEXT);
});

export const newKey = within(async (w) => {
  const { v, b, vault } = w, enrolled = async () => {
    await v.press("[data-vault-enrol]", w.sheet());
    await v.fill("password", GOOD);
    await v.press("[data-vault-submit]");
    await v.press("[data-vault-passkey]");
    await b.until(() => b.doc.querySelectorAll('[role="dialog"]').length === 1 && vault.snapshot().open, "back in the form, open");
  };
  const rotated = async (then = async () => {}) => { await w.elsewhere(async (o) => { await o.rotate("ada", GOOD); await then(o); }); v.manager.forget?.(); await vault.load(); await v.see("The vault has closed."); };
  await w.edit();
  await rotated();
  await enrolled();
  await b.until(() => !b.doc.querySelector("[data-vault-submit]").disabled, "the form stands on the login with the new key");
  await v.submit();
  await w.closed();
  assert.deepEqual([(await vault.read(w.entry())).password, w.entry().keyGen], [NEXT, 2]);
  // A new key, and the login changed after that: the password in both is asked about, the name comes from there.
  await w.edit("placeholder-mine-9");
  await rotated((o) => saveAs(o, { username: "theirs", secret: { password: "placeholder-phone-9" } }));
  await enrolled();
  assert.match((await b.until(() => b.doc.querySelector("[data-vault-clash]"), "the question")).textContent, /here and there: Password\./);
  await v.press("[data-vault-submit]");
  await b.until(() => w.value() === "placeholder-mine-9", "mine");
  await v.submit();
  await w.closed();
  assert.deepEqual([w.entry().username, (await vault.read(w.entry())).password], ["theirs", "placeholder-mine-9"]);
  // A new key, and the login deleted: what can still be read goes into the new one, what cannot is named.
  await vault.setScopes(w.entry(), LAB);
  await w.edit("placeholder-mine-10");
  await rotated((o) => o.remove(o.entry(ID)));
  await enrolled();
  assert.match((await b.until(() => b.doc.querySelector("[data-vault-lost]"), "what is lost")).textContent, /read these values any more: One-time code, Notes\./);
  await v.press("Keep mine as a new login");
  await v.submit();
  await w.closed();
  const [e] = vault.snapshot().state.entries;
  assert.deepEqual([e.id === ID, e.sites, e.username, e.scopes, (await vault.read(e)).password], [false, [SITE], "theirs", LAB, "placeholder-mine-10"]);
}, { secret: { totp: TOTP, note: "placeholder-old-note" } });

/** The passkey of this address is in another browser: the form of this one leads to a passkey of its own once the question for it has failed. */
export const lacking = within(async (w) => {
  const { v, b, vault } = w, inForm = (what) => w.sheet().querySelector(what);
  await w.edit();
  v.manager.keys.clear();
  vault.lock();
  await v.see("The vault has closed.");
  assert.ok(!inForm("[data-vault-enrol]"), "offered before anybody missed it");
  await v.press("[data-vault-open]", w.sheet());
  await b.until(() => inForm("[data-vault-missed]"), "the way out");
  await v.press("[data-vault-enrol]", w.sheet());
  await v.fill("password", GOOD);
  await v.press("[data-vault-submit]");
  await v.press("[data-vault-passkey]");
  await b.until(() => b.doc.querySelectorAll('[role="dialog"]').length === 1 && vault.snapshot().open, "back in the form, open");
  await v.submit();
  await w.closed();
  assert.equal((await vault.read(w.entry())).password, NEXT);
});

export const ended = within(async (w) => {
  const { v, vault, b } = w;
  await w.edit("");
  await b.until(() => w.value() === SECRET, "the form");
  b.type(w.sheet().querySelector("textarea"), "my note");
  await w.elsewhere((o) => o.standingOn(o.entry(ID), false));
  await v.submit();
  await v.see("Its standing permission is off now.");
  assert.equal(w.entry().standing, false);
  await v.press("[data-vault-close]");
  await w.closed();
  // Nothing to tell where there was none.
  await w.edit();
  await v.submit();
  await w.closed();
  assert.equal((await vault.read(w.entry())).password, NEXT);
});
export const codeOut = within(async (w) => {
  const { v, vault, b } = w;
  await vault.standingOn(w.entry(), false);
  await w.edit("");
  await b.until(() => w.value() === SECRET, "the form");
  b.type(w.sheet().querySelector("textarea"), "my note");
  await w.elsewhere((o) => o.standingOn(o.entry(ID), true));
  v.log.length = 0;
  await v.submit();
  await v.see("Its standing permission no longer covers the one-time code.");
  assert.deepEqual([w.entry().standing, w.entry().standingTotp, v.sent(TOTP.secret)], [true, false, 0]);
}, { secret: { totp: TOTP } });
export const lostEnd = within(async (w) => {
  const { v, vault } = w;
  await w.elsewhere((o) => o.standingOn(o.entry(ID), false));
  await vault.load();
  const e = w.entry(), change = async (note, x = w.entry()) => vault.save({ id: ID, rev: e.rev, accessRev: e.accessRev, sites: e.sites, username: e.username, scopes: e.scopes, standing: null, secret: { ...(await vault.read(x)), note } });
  let cut = false;
  v.between = async (m, p, body) => { if (m === "PUT" && !cut) { cut = true; await v.pass(m, p, body); } if (cut) throw new TypeError("Failed to fetch"); return null; };
  await assert.rejects(change("one"));
  v.between = null;
  assert.deepEqual([(await change("two")).ended, w.entry().standing, w.entry().rev], ["all", false, 3]);
  assert.equal((await vault.save({ id: ID, rev: 3, accessRev: w.entry().accessRev, sites: e.sites, username: "x", scopes: e.scopes, standing: null, secret: await vault.read(w.entry()) })).ended, null, "said once");
});

const LAB = [{ kind: "workspace", id: "w2" }];
export const revoked = within(async (w) => {
  const { v, vault, b } = w, off = (o) => o.standingOff(o.entry(ID)), readable = () => v.log.filter((l) => /"standing":\{/.test(l)).length;
  const note = async (text) => { await w.edit(""); await b.until(() => w.value() === SECRET, "the form"); b.type(w.sheet().querySelector("textarea"), text); };
  const done = async (text) => { await v.see("Its standing permission is off now."); await v.press("[data-vault-close]"); await w.closed(); assert.deepEqual([w.entry().standing, (await vault.read(w.entry())).note, vault.standingByHand(w.entry()), readable()], [false, text, null, 0], text); };
  const allowed = async () => { await vault.standingOn(w.entry(), false); assert.deepEqual(vault.standingByHand(w.entry()), { totp: false }); v.log.length = 0; };
  await allowed();
  await note("one");
  await w.elsewhere(off);
  await v.submit();
  await done("one");
  // The form stands while the vault closes and opens again, and the list was read in between.
  await allowed();
  await note("two");
  await w.elsewhere(off);
  vault.lock();
  await vault.load();
  await vault.openWithPasskey();
  await b.until(() => w.value() === SECRET, "filled again");
  assert.equal(w.sheet().querySelector('[role="switch"][title="Standing permission"]').getAttribute("aria-checked"), "true", "the form changes nothing by itself: the save puts it together");
  await v.submit();
  await done("two");
  // Seen off, in a list or in the answer to a change, and on again there: that one is not from the person at this browser, and nothing readable goes.
  const on = async () => { await w.elsewhere((o) => o.standingOn(o.entry(ID), false)); await vault.load(); assert.deepEqual([w.entry().standing, vault.standingByHand(w.entry())], [true, null]); };
  await allowed();
  await w.elsewhere(off);
  await assert.rejects(vault.setScopes(w.entry(), LAB), (e) => e.code === "REV"); // the refusal brings the list
  await on();
  // An older server takes the change without being told the state it stands on.
  v.between = async (method, at, body) => {
    if (method !== "GET" || !/^\/gw\/vault(\?|$)/.test(at)) return null;
    const r = await v.pass(method, at, body), { aside: _, ...x } = await r.json();
    return new Response(JSON.stringify(x), { status: r.status, headers: { "content-type": "application/json" } });
  };
  await vault.load();
  await allowed();
  await w.elsewhere(off);
  await vault.setScopes(w.entry(), LAB);
  v.between = null;
  await on();
  await allowed();
  await w.elsewhere(off);
  await vault.load();
  await on();
  v.log.length = 0;
  await note("three");
  await v.submit();
  await w.closed();
  assert.deepEqual([readable(), w.entry().standing], [0, false]);
  assert.equal((await vault.read(w.entry())).note, "three");
});
export const bothSwitched = within(async (w) => {
  const { v, vault, b } = w;
  await vault.standingOn(w.entry(), false);
  await w.edit();
  await v.press('[role="switch"][title="Standing permission"]'); // off here
  await w.elsewhere((o) => o.standingOn(o.entry(ID), true)); // more there
  await v.submit();
  assert.match((await b.until(() => b.doc.querySelector("[data-vault-clash]"), "the question")).textContent, /here and there: Standing permission\./);
  await v.press("[data-vault-submit]");
  await v.submit();
  await w.closed();
  assert.deepEqual([w.entry().standing, (await vault.read(w.entry())).password, v.sent(NEXT)], [false, NEXT, 0]);
}, { secret: { totp: TOTP } });
export const fewer = within(async (w) => {
  const { v, vault, b } = w;
  await w.edit();
  await w.elsewhere((o) => o.setScopes(o.entry(ID), LAB));
  await v.submit();
  await w.closed();
  assert.deepEqual([w.entry().scopes, (await vault.read(w.entry())).password], [LAB, NEXT]);
  assert.ok(!b.doc.querySelector("[data-vault-clash]"));
});
const SWITCH = '[role="switch"][title="Standing permission"]';
/** Over http the server would have the readable password and never use it: the switch stays off, and nothing readable leaves whatever stood there. */
export const overHttp = within(async (w) => {
  const { v, vault, b } = w, says = () => w.sheet().querySelector("[data-vault-standing-says]").textContent, readable = () => v.log.filter((l) => /"standing":\{/.test(l)).length;
  const site = (text) => b.type([...w.sheet().querySelectorAll('input[placeholder="shop.example.com"]')].at(-1), text), box = () => w.sheet().querySelector(SWITCH);
  await w.edit("");
  await b.until(() => w.value() === SECRET, "the form");
  assert.match(says(), /Any of your agents that runs commands on this server could get at it, not only those in the chosen places\.$/);
  await v.press(SWITCH);
  assert.equal(box().getAttribute("aria-checked"), "true");
  // One of two websites: named, and the permission stands for the other.
  await v.press("Another website");
  site("http://wiki.example.com");
  await b.until(() => w.sheet().querySelector("[data-vault-asking]"), "which one keeps asking");
  assert.match(w.sheet().querySelector("[data-vault-asking]").textContent, /^Only for websites over https\. Agents keep asking you for: http:\/\/wiki\.example\.com\.$/);
  assert.equal(box().getAttribute("aria-checked"), "true");
  await v.submit();
  await w.closed();
  assert.deepEqual([w.entry().standing, w.entry().sites.length, readable()], [true, 2, 1]);
  // Only the one over http is left: the switch is off and shut, and the save takes the permission away.
  v.log.length = 0;
  await w.edit("");
  await b.until(() => w.value() === SECRET, "the form");
  await v.press("Remove");
  await b.until(() => w.sheet().querySelectorAll('input[placeholder="shop.example.com"]').length === 1, "one website");
  assert.deepEqual([says(), box().disabled, box().getAttribute("aria-checked")], ["Only for websites over https.", true, "false"]);
  await v.submit();
  await w.closed();
  assert.deepEqual([w.entry().standing, w.entry().sites, readable()], [false, ["http://wiki.example.com"], 0]);
  // And below the form: no step of the vault sends the password for it.
  await assert.rejects(() => vault.standingOn(w.entry(), false), (e) => e.code === "STANDING_HTTP");
  const e = w.entry();
  await vault.save({ id: ID, rev: e.rev, accessRev: e.accessRev, sites: e.sites, username: e.username, secret: await vault.read(e), scopes: e.scopes, standing: { totp: false } });
  assert.deepEqual([readable(), v.sent(SECRET), w.entry().standing], [0, 0, false]);
});

/** What was refused is named: the code, or the password. */
export const refusedCode = within(async (w) => {
  const { v, vault, b } = w, at = 1_800_000_000_000;
  let what = "code";
  v.between = async (m, p) => {
    if (m !== "GET" || !p.startsWith("/gw/vault")) return null;
    if (p.startsWith("/gw/vault/log")) return Response.json({ rows: ["code", "login"].map((purpose, i) => ({ id: 2 - i, at, kind: "fill", purpose, outcome: "rejected", site: SITE })) });
    const j = await (await v.pass(m, "/gw/vault")).json();
    return Response.json({ ...j, entries: j.entries.map((e) => ({ ...e, rejectedAt: at, rejectedPurpose: what })) });
  };
  for (const [purpose, row, hint] of [["code", "Code refused", "refused the one-time code on"], ["login", "Password refused", "refused this password on"]]) {
    what = purpose;
    await vault.load();
    await b.until(() => b.doc.querySelector("[data-vault-entry]").textContent.includes(row), row);
    await v.press("[data-vault-entry]");
    assert.ok((await b.until(() => b.doc.querySelector("[data-vault-refused]"), "the hint")).textContent.includes(hint), hint);
    await v.press("[data-vault-close]");
    await w.closed();
  }
  await v.press("[data-vault-log-open]");
  const rows = await b.until(() => b.doc.querySelector("[data-vault-log]"), "the log");
  assert.deepEqual([...rows.children].map((x) => /The website refused the (code|password)/.exec(x.textContent)?.[0]), ["The website refused the code", "The website refused the password"]);
}, { secret: { totp: TOTP } });

/** The list here is newer than what the form stands on: the change still carries what the form stood on. */
export const staleList = within(async (w) => {
  const { v, vault } = w;
  await w.edit();
  await w.elsewhere((o) => o.setScopes(o.entry(ID), LAB));
  await vault.load();
  await v.submit();
  await w.closed();
  assert.deepEqual([w.entry().scopes, (await vault.read(w.entry())).password], [LAB, NEXT]);
});
