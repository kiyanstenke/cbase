// The works of the import: each opens the real sheet with a file, plays one course through the real gateway and checks what it promises. vault-import.test.mjs
// runs them as they are and says what each is about, vault-import-sabotages-*.test.mjs with one thing broken (vault-import-sabotages.mjs).
import assert from "node:assert/strict";
import { ALL, GOOD, SECRET, SITE, TOTP, vaultPage } from "./vault-ui.mjs";

const DELETE = "The file still holds all passwords in readable form.";
const within = (work, options) => async (more = {}) => { const w = await vaultPage({ ...options, ...more }); try { await work(w); } finally { await w.end(); } };
/** Chooses a file in the sheet: text (as UTF-8) or bytes. */
async function choose({ v, b }, content) {
  await v.press("[data-vault-import]");
  const input = await b.until(() => b.doc.querySelector("[data-vault-file]"), "the file"), bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  Object.defineProperty(input, "files", { value: [{ name: "x.csv", size: bytes.length, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) }] });
  input.dispatchEvent(new b.w.Event("change", { bubbles: true }));
}
const preview = ({ b }) => b.until(() => b.doc.querySelector("[data-vault-preview]"), "the preview");
const names = ({ vault }) => vault.snapshot().state.entries.map((e) => `${e.sites.join("+")} ${e.username}`).sort();

export const whole = within(async (w) => {
  const { v, b, vault } = w, LONG = `https://${"a".repeat(40)}.${"b".repeat(40)}.example.com`;
  await choose(w, ["login_uri,login_username,login_password,login_totp,notes,fields", `${SITE},ada,${SECRET},${TOTP.secret},,`, `"${LONG}/x,https://pay.example.com",eve,placeholder-b,,,PIN: 1234`,
    '"https://sso.example.com/start?return=x,https://evil.example.net/cb",sso,placeholder-e,?,,', "https://c.example.com,ida,placeholder-c,,,", ",nobody,placeholder-d,,,"].join("\n"));
  const rows = await preview(w), text = rows.textContent;
  for (const site of [LONG.slice(8), "pay.example.com", "sso.example.com"]) assert.ok(text.includes(site), site);
  assert.deepEqual([...rows.querySelectorAll("[data-site]")].filter((x) => x.getAttribute("data-site").includes("evil")), [], "bound to a website that stands in another one's address");
  for (const said of ["already there, without its one-time code", "column \u201cfields\u201d left out", "left out: https://evil.example.net/cb", "code not readable, left out"]) assert.ok(text.includes(said), said);
  await v.press("[data-vault-all]");
  b.click([...rows.querySelectorAll("input")].at(-1)); // not c.example.com
  await v.submit();
  await v.see("3 of 3 logins are in the vault now.");
  const left = await b.until(() => b.doc.querySelector("[data-vault-left]"), "what only the file has"), page = w.sheet().textContent;
  for (const said of ["Line 3: ", "column \u201cfields\u201d left out", "Line 4: sso.example.com", "evil.example.net/cb", "Line 5: c.example.com \u00b7 ida: not chosen", "Line 6: no website"]) assert.ok(left.textContent.includes(said), said);
  assert.ok(page.indexOf("Only the file has") < page.indexOf(DELETE), "first what is missing, then the advice");
  assert.deepEqual([left.textContent.includes("1234"), left.textContent.includes("placeholder"), v.sent("placeholder-"), v.sent(TOTP.secret)], [false, false, 0, 0]);
  assert.deepEqual(names(w), [`${LONG}+https://pay.example.com eve`, "https://shop.example.com ada", "https://sso.example.com sso"]);
  assert.deepEqual([await vault.read(w.entry()), w.entry().scopes], [{ password: SECRET, note: "", totp: TOTP }, ALL]);
});

export const headless = within(async (w) => {
  const { v, b } = w;
  await choose(w, "https://a.example.com/x,ada,placeholder-first\nhttps://b.example.com,eve,placeholder-second\n");
  await v.see("names no columns");
  assert.deepEqual(v.leaks("placeholder-first", true), [], "a value of the first login is drawn");
  const options = [...b.doc.querySelector('[data-vault-column="url"]').options].map((o) => o.textContent);
  assert.deepEqual(options, ["not in the file", "Column 1 (a.example.com)", "Column 2", "Column 3"]);
  for (const [f, at] of [["url", "0"], ["username", "1"], ["password", "2"]]) {
    const el = b.doc.querySelector(`[data-vault-column="${f}"]`);
    el.value = at; el.dispatchEvent(new b.w.Event("change", { bubbles: true }));
  }
  await v.submit();
  await preview(w);
  await v.press("[data-vault-all]");
  await v.submit();
  await v.see("2 of 2 logins are in the vault now.");
  assert.ok(names(w).includes("https://a.example.com ada"), "the first login is lost");
});

export const letters = within(async (w) => {
  const { v, b, vault } = w, old = (text) => new Uint8Array(Buffer.from(text, "latin1"));
  await choose(w, old("url,username,password\nhttps://a.example.com,j\u00f6rg,placeholder\u00fc\n"));
  const shown = await b.until(() => b.doc.querySelector("[data-vault-doubt]"), "the letters");
  assert.deepEqual([shown.textContent, v.leaks("placeholder", true)], ["j\u00f6rg", []]);
  await v.submit();
  await preview(w);
  await v.press("[data-vault-all]");
  await v.submit();
  await v.see("1 login is in the vault now.");
  await v.press("[data-vault-close]");
  const e = vault.snapshot().state.entries.find((x) => x.username === "j\u00f6rg");
  assert.equal((await vault.read(e)).password, "placeholder\u00fc");
  await choose(w, old("url,username,password\nhttps://b.example.com,eve,placeholder\u00fc\n"));
  await v.see("Only passwords have such letters");
});

export const stopped = within(async (w) => {
  const { v, b, vault } = w;
  await choose(w, ["url,username,password", ...Array.from({ length: 150 }, (_, i) => `https://s${i}.example.com,ada,placeholder-${i}`)].join("\n"));
  await preview(w);
  await v.press("[data-vault-all]");
  // The second batch arrives, its answer does not, and the line stays away.
  let batch = 0;
  v.between = async (m, p, body) => { if (p === "/gw/vault/import" && ++batch === 2) await v.pass(m, p, body); if (batch >= 2) throw new TypeError("Failed to fetch"); return null; };
  await v.submit();
  await v.see("Import stopped");
  await v.see("100 of 150 logins are in the vault now.");
  assert.ok(!w.sheet().textContent.includes(DELETE) && w.sheet().textContent.includes("Keep the file"), "told to delete a file that is still needed");
  // The line is back, the session is not: signed in on the spot, then it goes on behind what is in.
  v.between = null; v.cookie = "";
  await v.press("Go on");
  await v.fill("session", GOOD);
  await v.press("[data-vault-again-go]");
  await v.see("150 of 150 logins are in the vault now.");
  assert.deepEqual([vault.snapshot().state.entries.length, new Set(names(w)).size], [151, 151], "something is there twice");
  assert.ok(w.sheet().textContent.includes(DELETE) && !b.doc.querySelector("[data-vault-left]"));
});

const leftOver = ({ b }) => b.until(() => b.doc.querySelector("[data-vault-left]"), "what only the file has").then((x) => x.textContent);
export const twoNotes = within(async (w) => {
  const { v, vault } = w;
  await vault.save({ id: "00000000-0000-4000-8000-000000000002", rev: 0, sites: ["https://b.example.com"], username: "eve", secret: { password: "placeholder-b", note: "", totp: null }, scopes: ALL, standing: null });
  await choose(w, ["url,username,password,note,Recovery code", `${SITE},ada,${SECRET},code 1111,`, `${SITE},ada,${SECRET},PIN 2222,`, "https://b.example.com,eve,placeholder-b,hers,", "https://c.example.com,ida,placeholder-c,,9999"].join("\n"));
  const text = (await preview(w)).textContent;
  for (const said of ["already there, without its note", "already there, with another note", "column \u201cRecovery code\u201d left out"]) assert.ok(text.includes(said), said);
  await v.press("[data-vault-all]");
  // Another device writes a note for eve before this one does.
  await w.elsewhere(async (o) => { const e = o.snapshot().state.entries.find((x) => x.username === "eve"); await o.save({ id: e.id, rev: e.rev, accessRev: e.accessRev, sites: e.sites, username: e.username, secret: { ...(await o.read(e)), note: "theirs" }, scopes: e.scopes, standing: null }); });
  await vault.load();
  await v.submit();
  await v.see("3 of 3 logins are in the vault now.");
  const left = await leftOver(w);
  for (const said of [/Line 3: shop\.example\.com \u00b7 ada: not chosen/, /Line 4: b\.example\.com \u00b7 eve: already there, with another note/, /Line 5: c\.example\.com \u00b7 ida: column \u201cRecovery code\u201d left out/]) assert.match(left, said);
  assert.deepEqual([/1111|2222|9999/.test(left), (await vault.read(w.entry())).note], [false, "code 1111"]);
});
export const website = within(async (w) => {
  const { v, vault } = w;
  await choose(w, `login_uri,login_username,login_password\n"${SITE},https://pay.example.com",ada,${SECRET}\n`);
  const text = (await preview(w)).textContent;
  assert.ok(text.includes("already there, without pay.example.com") && !text.includes("another password"), text);
  await v.press("[data-vault-all]");
  await v.submit();
  await v.see("1 login is in the vault now.");
  assert.deepEqual([vault.snapshot().state.entries.length, w.entry().sites, (await vault.read(w.entry())).password], [1, ["https://pay.example.com", SITE], SECRET]);
});

export const outdated = within(async (w) => {
  const { v, b, vault } = w;
  await w.elsewhere((o) => o.save({ id: "00000000-0000-4000-8000-000000000003", rev: 0, sites: ["https://b.example.com"], username: "eve", secret: { password: "placeholder-b", note: "", totp: null }, scopes: ALL, standing: null }));
  assert.equal(vault.snapshot().state.entries.length, 1, "this page does not know it yet");
  v.between = (m, p) => { if (m === "GET" && p.startsWith("/gw/vault")) throw new TypeError("Failed to fetch"); return null; };
  await choose(w, "url,username,password\nhttps://b.example.com,eve,placeholder-b\n");
  await b.until(() => w.sheet().textContent.includes("The server did not answer."), "the reason in the sheet");
  assert.ok(!b.doc.querySelector("[data-vault-preview]"), "compared with a list nobody could read");
  v.between = null;
  await v.press("[data-vault-close]");
  await choose(w, "url,username,password\nhttps://b.example.com,eve,placeholder-b\n");
  assert.ok((await preview(w)).textContent.includes("already there"));
});

export const changed = within(async (w) => {
  const { v, vault } = w;
  await choose(w, `url,username,password,note\n${SITE},ada,${SECRET},mine\n`);
  await preview(w);
  await v.press("[data-vault-all]");
  await w.elsewhere(async (o) => { const e = o.entry(w.entry().id); await o.save({ id: e.id, rev: e.rev, accessRev: e.accessRev, sites: e.sites, username: e.username, secret: { ...(await o.read(e)), password: "placeholder-newer" }, scopes: e.scopes, standing: null }); });
  await vault.load();
  await v.submit();
  assert.match(await leftOver(w), /Line 2: shop\.example\.com \u00b7 ada: there with another password/);
  assert.equal((await vault.read(w.entry())).note, "", "the note of another login by now");
});
/** Since the file was compared the login got as many websites as it can hold, and another one-time code: both are named, neither goes in. */
export const full = within(async (w) => {
  const { v, vault } = w, OTHER = { ...TOTP, secret: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP" }, more = Array.from({ length: 9 }, (_, i) => `https://s${i}.example.com`);
  await choose(w, `login_uri,login_username,login_password,login_totp,notes\n"${SITE},https://pay.example.com",ada,${SECRET},${TOTP.secret},mine\n`);
  await preview(w);
  await v.press("[data-vault-all]");
  await w.elsewhere(async (o) => { const e = o.entry(w.entry().id); await o.save({ id: e.id, rev: e.rev, accessRev: e.accessRev, sites: [SITE, ...more], username: e.username, secret: { ...(await o.read(e)), totp: OTHER }, scopes: e.scopes, standing: null }); });
  await v.submit();
  assert.match(await leftOver(w), /Line 2: shop\.example\.com, pay\.example\.com \u00b7 ada: left out: https:\/\/pay\.example\.com, already there, with another one-time code$/);
  const now = await vault.read(w.entry());
  assert.deepEqual([w.entry().sites.length, now.totp.secret, now.note], [10, OTHER.secret, "mine"]);
});

/** Between the preview and the import another device took the permission away, or places: neither comes back through a file. */
export const taken = within(async (w) => {
  const { v, vault } = w, LAB = [{ kind: "workspace", id: "w2" }];
  await vault.standingOn(w.entry(), false);
  v.log.length = 0;
  await choose(w, `url,username,password,note\n${SITE},ada,${SECRET},mine\n`);
  await preview(w);
  await v.press("[data-vault-all]");
  await w.elsewhere(async (o) => { await o.standingOff(o.entry(w.entry().id)); await o.setScopes(o.entry(w.entry().id), LAB); });
  await v.submit();
  await v.see("1 login is in the vault now.");
  assert.deepEqual([w.entry().standing, w.entry().scopes, (await vault.read(w.entry())).note, v.sent(SECRET)], [false, LAB, "mine", 0]);
});

/** A quotation mark that is not doubled: everything behind it would vanish in one cell. */
export const broken = within(async (w) => {
  const { v, b, vault } = w;
  await choose(w, `url,username,password\nhttps://a.example.com,ada,placeholder-a\nhttps://b.example.com,eve,"pla"ce\nhttps://c.example.com,ida,placeholder-c\n`);
  await b.until(() => w.sheet().textContent.includes("do not fit together, from line 3 on"), "the line");
  assert.ok(!b.doc.querySelector("[data-vault-preview]"));
  assert.equal(vault.snapshot().state.entries.length, 1);
});

export const enrols = within(async (w) => {
  const { v, b, vault } = w;
  await vault.removeWay(vault.snapshot().state.waysIn[0].id);
  v.manager.forget?.();
  await v.press("[data-vault-import]");
  vault.lock();
  await v.press("[data-vault-enrol]", w.sheet());
  await v.fill("password", GOOD);
  await v.press("[data-vault-submit]");
  // The vault is open now, and the import behind it is at its next step: the passkey is still being made.
  await v.press("[data-vault-passkey]");
  await b.until(() => b.doc.querySelectorAll('[role="dialog"]').length === 1 && w.sheet().querySelector('input[type="file"]'), "back at the file, open");
  assert.equal(vault.snapshot().state.waysIn.length, 1);
});

export const permission = within(async (w) => {
  const { v, b } = w;
  await w.elsewhere((o) => o.standingOn(o.entry(w.entry().id), false));
  await choose(w, `url,username,password,note\n${SITE},ada,${SECRET},mine\n`);
  await preview(w);
  await v.press("[data-vault-all]");
  await v.submit();
  await v.see("1 login is in the vault now.");
  assert.equal(w.entry().standing, false);
  assert.match((await b.until(() => b.doc.querySelector("[data-vault-over]"), "the permission that ended")).textContent, /^shop\.example\.com \u00b7 ada: Its standing permission is off now\./);
});

export const costs = within(async (w) => {
  const { v, b, vault } = w, own = "https://own.example.com", many = Array.from({ length: 11 }, (_, i) => `https://site-${i}.example.net`);
  await vault.save({ id: "00000000-0000-4000-8000-000000000002", rev: 0, sites: [own], username: "own", secret: { password: "placeholder-own", note: "", totp: null }, scopes: [{ kind: "project", id: "p1" }], standing: null });
  // The first one is there and lacks its code: it is completed where it is, whatever place is chosen here.
  await choose(w, ["url,username,password,totp", `${SITE},ada,${SECRET},${TOTP.secret}`, `${own},second,placeholder-b,`, "https://new.example.org,new,placeholder-c,", ...many.map((s, i) => `${s},m${i},placeholder-m,`)].join("\n"));
  const rows = [...(await preview(w)).querySelectorAll("input")], tick = async (...at) => { for (const i of at) b.click(rows[i]); await b.settle(); }, cost = () => b.doc.querySelector("[data-place-again]")?.textContent ?? null;
  await tick(0, 1, 2);
  assert.equal(cost(), null, "allowed everywhere");
  b.click([...w.sheet().querySelectorAll("button")].find((x) => x.textContent === "Only in\u2026"));
  const place = () => [...b.doc.querySelectorAll('[data-vault-places] [role="switch"]')].find((x) => x.getAttribute("aria-label") === "front" || x.title === "front");
  b.click(await b.until(place, "the switch of the project")); await b.settle();
  assert.equal(cost(), "Agents of front have to sign in to new.example.org again.", "not at the website the project has, nor for the login that is there already");
  await tick(2);
  assert.equal(cost(), null);
  await tick(...many.map((_, i) => i + 3));
  assert.equal(cost(), "Agents of front have to sign in to 11 websites again.");
});
