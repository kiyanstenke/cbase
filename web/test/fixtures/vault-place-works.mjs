// The work of the tests of the logins of a place: MORE, the world with its logins, and every promise as a function that takes a sabotage
// (`replace`). Used by vault-place.test.mjs, where the numbers are said, and by vault-place-sabotages.test.mjs.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { REPO } from "./vault-lib.mjs";
import { GOOD, ID, SECRET, SITE, vaultPage } from "./vault-ui.mjs";

export const FILE = JSON.parse(fs.readFileSync(path.join(REPO, "server/gateway/vault-place-cases.json"), "utf8"));
export function rule(m) {
  for (const { name, entries, views } of FILE.cases) for (const { place, sections, rest } of views) {
    const live = entries.filter((e) => !e.deleted);
    assert.deepEqual(m.loginsAt(live, place), sections, `${name}, ${place.kind}`);
    assert.deepEqual(m.restAt(live, place), rest, `${name}, ${place.kind}: what can be added`);
  }
  for (const { name, entries, login, place, cost } of FILE.forms) assert.deepEqual(m.costOf(entries, login, place), cost, name);
  for (const { scopes, place, on, then } of FILE.switches) assert.deepEqual(m.switched(scopes, place, on), then);
}

export const MORE = 'export { PlaceLogins } from "@/components/vault/PlaceLogins"; export { CredentialsTab } from "@/components/CredentialsTab";';
const P1 = { kind: "project", id: "p1" };
export const P2 = { kind: "project", id: "p2" }, W1 = { kind: "workspace", id: "w1" }, ALL = { kind: "all", id: "" };
export const PLACE = { project: { ...P1, workspaceId: "w1" }, workspace: W1 };
export const id = (n) => `00000000-0000-4000-8000-0000000000${n}`;
export const MINE = id(11), SHARED = id(12), FAR = id(13), BLOG = id(14), OWN = "https://own.example.com", WIKI = "https://wiki.example.org", FARSITE = "https://far.example.net", BLOGSITE = "https://blog.example.com";
/** `ada` everywhere at the shop (the login of `vaultPage`), an own one for the shop in the project, one of the workspace, one of another project, one that is allowed here alone. */
const LOGINS = [[MINE, SITE, "front", [P1, P2]], [SHARED, WIKI, "team", [W1]], [FAR, FARSITE, "far", [P2]], [BLOG, BLOGSITE, "blog", [P1]]];
export async function world(work, { kind = "project", more = [], ...options } = {}) {
  const p = await vaultPage({ more: MORE, ...options }), { b, v, vault } = p;
  try {
    for (const [i, site, username, scopes, standing = null] of [...LOGINS, ...more]) await vault.save({ id: i, rev: 0, sites: [site], username, secret: { password: SECRET, note: "", totp: null }, scopes, standing });
    const show = (at = kind) => b.render(b.h(b.M.GatewayGate, null, b.h(b.M.PlaceLogins, { place: PLACE[at], name: at === "project" ? "front" : "Shop" })));
    const section = (k) => b.doc.querySelector(`[data-place-section="${k}"]`);
    const row = (i) => b.doc.querySelector(`[data-place-login="${i}"]`), sw = (i) => row(i)?.querySelector('[role="switch"], [aria-checked], [aria-pressed]') ?? null;
    const on = (i) => { const s = sw(i); return s && (s.getAttribute("aria-checked") ?? s.getAttribute("aria-pressed")) === "true"; };
    show();
    await b.until(() => row(ID) || b.doc.querySelector("[data-place-section]"), "the sections");
    await b.until(() => !vault.snapshot().open, "leaving the page of the settings closes the vault");
    v.log.length = 0;
    const changes = () => v.log.filter((l) => l.startsWith("PUT ")).map((l) => { const [, at, body] = /^PUT (\S+) (.*)$/.exec(l); return [at.split("/").slice(-2).join("/"), JSON.parse(body)]; });
    const flip = async (i, now) => { b.click(await b.until(() => sw(i), `the switch of ${i}`)); if (now !== undefined) await b.until(() => on(i) === now && !sw(i).disabled, `the switch of ${i} is ${now}`); };
    /** Leaves the page: what comes next is drawn from nothing. */
    const away = async () => { b.render(null); await b.until(() => !b.doc.querySelector("#root > *"), "an empty page"); };
    const places = (i) => vault.entry(i)?.scopes.map((s) => s.id).sort();
    await work({ ...p, show, away, places, section, row, sw, on, changes, flip });
  } finally { await p.end(); }
}

export const sections = (options) => world(async ({ b, show, section, row, sw, on, vault }) => {
  const ids = (k) => [...section(k).querySelectorAll("[data-place-login]")].map((r) => r.dataset.placeLogin), title = (k) => section(k).querySelector("h4").textContent;
  assert.deepEqual([...b.doc.querySelectorAll("[data-place-section]")].map((s) => s.dataset.placeSection), ["project", "workspace", "all"]);
  assert.deepEqual(["project", "workspace", "all"].map(title), ["This project", "From the workspace", "Everywhere"]);
  assert.deepEqual([ids("project"), ids("workspace"), ids("all")], [[BLOG, MINE], [SHARED], [ID]], "by the name of the website");
  assert.deepEqual([MINE, BLOG].map(on), [true, true]);
  assert.deepEqual([SHARED, ID].map((i) => [!!sw(i), row(i).querySelectorAll("button").length]), [[false, 1], [false, 1]], "what is inherited has no switch, only the way to the login");
  assert.equal(row(ID).querySelector("[data-place-displaced]").textContent, "Not used here: the project has its own login.");
  assert.ok(!row(SHARED).querySelector("[data-place-displaced]"));
  b.click(row(SHARED).querySelector("[data-place-open]"));
  assert.ok((await b.until(() => b.doc.querySelector('[role="dialog"]'), "the login")).textContent.includes("wiki.example.org"));
  await vault.load();
  show("workspace");
  await b.until(() => !section("project"), "the workspace");
  assert.deepEqual(["workspace", "all"].map(title), ["This workspace", "Everywhere"]);
  assert.deepEqual([ids("workspace"), ids("all"), !!sw(SHARED), !!sw(ID), !!row(ID).querySelector("[data-place-displaced]")], [[SHARED], [ID], true, false, false]);
}, options);

export const offAndOn = (options) => world(async ({ b, v, show, away, row, on, flip, changes, places, vault }) => {
  const asked = v.manager.log.length;
  await flip(MINE, false);
  assert.ok(vault.snapshot().open, "the first switch opened the vault");
  assert.equal(v.manager.log.length - asked, 1, "one passkey dialog");
  assert.deepEqual(places(MINE), ["p2"]);
  await b.settle();
  assert.equal(on(MINE), false, "the row stays, with its switch off");
  assert.deepEqual([...b.doc.querySelectorAll('[data-place-section="project"] [data-place-login]')].map((r) => r.dataset.placeLogin), [BLOG, MINE], "in its place");
  assert.ok(!row(ID).querySelector("[data-place-displaced]"), "now the one from everywhere counts");
  await flip(MINE, true);
  assert.deepEqual(places(MINE), ["p1", "p2"]);
  assert.deepEqual(changes().map(([at, x]) => [at, x.scopes, typeof x.accessRev]), [[`${MINE}/scopes`, [P2], "number"], [`${MINE}/scopes`, [P2, P1], "number"]]);
  await flip(MINE, false);
  await away(); show();
  await b.until(() => row(ID), "back");
  assert.ok(!row(MINE), "whoever comes back finds what counts");
}, options);
export const enrols = (options) => world(async ({ b, v, vault, flip, on, places }) => {
  // This browser holds no passkey for the address any more.
  await vault.load(); await vault.openWithPasskey();
  for (const w of vault.snapshot().state.waysIn.filter((w) => w.kind === "passkey")) await vault.removeWay(w.id);
  vault.lock();
  await b.settle();
  await flip(MINE);
  await v.fill("password", GOOD);
  await v.submit();
  await v.press("[data-vault-passkey]");
  await b.until(() => on(MINE) === false, "the switch goes on after the passkey");
  assert.deepEqual(places(MINE), ["p2"]);
}, options);
export const meanwhile = (options) => world(async ({ b, v, flip, elsewhere, places, on, changes }) => {
  const P9 = { kind: "project", id: "p9" };
  await elsewhere((o) => o.setScopes(o.entry(MINE), [P1, P2, P9]));
  v.log.length = 0;
  await flip(MINE, false);
  assert.deepEqual(places(MINE), ["p2", "p9"], "what the other device allowed stays");
  await elsewhere((o) => o.setScopes(o.entry(MINE), [P9])); // while the vault stands open here
  await flip(MINE, true);
  assert.deepEqual(places(MINE), ["p1", "p9"]);
  // Between the reading and the change.
  let once = true;
  v.between = async (method, at) => {
    if (!once || method !== "PUT" || !at.endsWith("/scopes")) return null;
    once = false;
    await elsewhere((o) => o.setScopes(o.entry(MINE), [P1, W1]));
    return null;
  };
  const before = changes().length;
  await flip(MINE);
  await v.see("This login was changed on another device in the meantime.");
  assert.equal(changes().length - before, 2, "the other device's and ours, no second try");
  assert.deepEqual([places(MINE), on(MINE)], [["p1", "w1"], true], "the new state, nothing overwritten");
}, options);
export const older = (options) => world(async ({ v, vault, flip, changes }) => {
  v.between = async (method, at, body) => {
    if (method === "PUT") { const { accessRev, ...rest } = body; if (accessRev !== undefined) return new Response(JSON.stringify({ error: "unknown key", code: "BAD_BODY" }), { status: 400 }); return v.pass(method, at, rest); }
    if (method !== "GET" || !/^\/gw\/vault(\?|$)/.test(at)) return null;
    const r = await v.pass(method, at, body), { never: _n, aside: _a, ...x } = await r.json();
    return new Response(JSON.stringify(x), { status: r.status, headers: { "content-type": "application/json" } });
  };
  await vault.load();
  assert.deepEqual([vault.snapshot().state.never, vault.snapshot().state.placesByState], [null, false]);
  await flip(MINE, false);
  assert.deepEqual(changes().map(([, x]) => x), [{ scopes: [P2] }]);
}, options);
export const lastPlace = (options) => world(async ({ b, v, flip, changes, on }) => {
  await flip(BLOG);
  const sheet = await b.until(() => b.doc.querySelector('[role="dialog"]'), "the question");
  assert.ok(sheet.textContent.includes("This login is allowed nowhere else. Open it to choose another place, or delete it."));
  assert.deepEqual([changes(), on(BLOG)], [[], true]);
  await v.press("Open login");
  await b.until(() => b.doc.querySelector('[role="dialog"] [data-vault-edit], [role="dialog"] [data-vault-open]'), "the login itself");
  assert.ok(b.doc.querySelector('[role="dialog"]').textContent.includes("blog.example.com"));
}, options);
/** The screen says "allowed nowhere else", and another device has allowed it in the workspace since. */
export const lastPlaceNoMore = (options) => world(async ({ b, v, flip, elsewhere, places, vault }) => {
  await elsewhere((o) => o.setScopes(o.entry(BLOG), [P1, W1]));
  await flip(BLOG);
  await b.until(() => places(BLOG)[0] === "w1" || b.doc.querySelector('[role="dialog"]'), "switched off, or a question");
  assert.deepEqual([places(BLOG), !!b.doc.querySelector('[role="dialog"]')], [["w1"], false]);
  // Its only place again, and by now another one: nothing is left to switch off here.
  await elsewhere((o) => o.setScopes(o.entry(BLOG), [P1])); await vault.load();
  await elsewhere((o) => o.setScopes(o.entry(BLOG), [P2]));
  v.log.length = 0;
  await flip(BLOG);
  await b.until(() => places(BLOG)[0] === "p2", "the new state");
  await b.settle();
  assert.deepEqual([v.log.filter((l) => l.startsWith("PUT ")), !!b.doc.querySelector('[role="dialog"]')], [[], false]);
  // A list that cannot be read is no answer: neither a question nor a change.
  await elsewhere((o) => o.setScopes(o.entry(BLOG), [P1])); await vault.load();
  v.log.length = 0;
  v.between = async (method) => (method === "GET" ? new Response("{}", { status: 503 }) : null);
  await flip(BLOG);
  await b.until(() => vault.snapshot().failure, "the failed reading");
  await b.settle();
  assert.deepEqual([v.log.filter((l) => l.startsWith("PUT ")), !!b.doc.querySelector('[role="dialog"]')], [[], false]);
}, options);

const STANDING = id(16), costs = (b) => b.doc.querySelector("[data-place-again]")?.textContent ?? null, dialog = (b) => b.doc.querySelector('[role="dialog"]').textContent;
const alone = (b) => b.doc.querySelector("[data-place-rule]")?.textContent ?? null, ALONE = "A project with a sign-in of its own keeps every new one to itself, and a website may ask for it again, in the workspace or in the project.";
/** A login agents use without asking: the sheet says so before it is allowed here. */
export const addsStanding = async (options) => {
  for (const [kind, asks, uses] of [["project", "Agents of front may then ask for it.", "Agents of front may then use it without asking you."],
    ["workspace", "Agents of Shop and all its projects may then ask for it.", "Agents of Shop and all its projects may then use it without asking you."]]) await world(async ({ b, v, vault, closed, places }) => {
    await v.press("[data-place-add]");
    const row = (i) => b.until(() => b.doc.querySelector(`[data-place-choose="${i}"]`), `the row of ${i}`);
    assert.deepEqual([(await row(STANDING)).textContent.includes("Without asking"), (await row(FAR)).textContent.includes("Without asking")], [true, false]);
    assert.ok(dialog(b).includes(asks));
    b.click(await row(STANDING)); await b.settle();
    assert.deepEqual([dialog(b).includes(uses), dialog(b).includes(asks)], [true, false]);
    b.click(await row(FAR)); await b.settle();
    assert.deepEqual([dialog(b).includes(uses), dialog(b).includes(asks)], [false, true]);
    b.click(await row(STANDING)); await v.submit(); await closed();
    assert.deepEqual([places(STANDING).includes(kind === "project" ? "p1" : "w1"), vault.entry(STANDING).standing], [true, true], "and it is true: the permission goes on there");
  }, { ...options, kind, more: [[STANDING, "https://bank.example.net", "free", [P2], { totp: false }]] });
};
/** The login of one project goes on to the workspace. */
export const extends_ = (options) => world(async ({ b, v }) => {
  await v.press("[data-place-add]");
  await v.press(`[data-place-choose="${FAR}"]`);
  await b.settle();
  assert.deepEqual([costs(b), alone(b)], ["Agents of Shop have to sign in to far.example.net once.", null]);
  await v.press(`[data-place-choose="${BLOG}"]`);
  await b.settle();
  assert.equal(costs(b), "Agents of Shop may have to sign in to blog.example.com once.", "the workspace has a shop.example.com");
}, { ...options, kind: "workspace", more: [] });
/** A form: every place chosen in it, by what the website costs there. */
export const forms = (options) => world(async ({ b, v }) => {
  await v.press("[data-place-add]"); await v.press("[data-place-new]");
  const site = await b.until(() => b.doc.querySelector('input[placeholder="shop.example.com"]'), "the form"), says = async (text) => { b.type(site, text); await b.settle(); return costs(b); };
  assert.deepEqual([costs(b), alone(b)], [null, null], "no website yet");
  assert.equal(await says(OWN.replace("own.example.com", "brandnew.example.org")), "Agents of front have to sign in to brandnew.example.org again.");
  assert.equal(await says("brandnew"), null);
  assert.equal(await says("https://blog.example.com:8443"), null, "a website the project has");
  assert.equal(alone(b), ALONE, "what the project does with every other sign-in is said all the same");
  assert.equal(await says("https://admin.example.com"), "Agents of front may have to sign in to admin.example.com again.", "nobody here knows whether it is the website of the project's shop");
  await says("https://brandnew.example.org");
  const place = (name) => [...b.doc.querySelectorAll('[data-vault-places] [role="switch"]')].find((x) => x.getAttribute("aria-label") === name || x.title === name);
  b.click(await b.until(() => place("front"), "the switch of the project")); await b.settle();
  assert.deepEqual([costs(b), alone(b)], [null, null], "no place, no cost");
}, options);
export const adds = (options) => world(async ({ b, v, on, places, closed, changes }) => {
  await v.press("[data-place-add]");
  const offered = await b.until(() => { const x = [...b.doc.querySelectorAll("[data-place-choose]")].map((r) => r.dataset.placeChoose); return x.length && x; }, "the logins");
  assert.deepEqual(offered, [FAR], "what counts here already is not offered");
  assert.ok(!b.doc.querySelector("[data-place-again]"));
  assert.equal(b.doc.querySelector("[data-vault-submit]").disabled, true, "nothing is chosen beforehand");
  await v.press("[data-place-choose]");
  assert.equal((await b.until(() => b.doc.querySelector("[data-place-again]"), "the cost")).textContent, "Agents of front have to sign in to far.example.net again.");
  assert.equal(alone(b), ALONE);
  await v.submit();
  await closed();
  assert.deepEqual([places(FAR), on(FAR)], [["p1", "p2"], true]);
  assert.equal(changes().length, 1);
  // Nothing is left to choose: straight to a new one, for this place.
  await v.press("[data-place-add]");
  b.type(await b.until(() => b.doc.querySelector('input[placeholder="shop.example.com"]'), "the form"), OWN);
  await v.fill("secret", "placeholder-new-1");
  await v.submit();
  await closed();
  const fresh = b.M.vault.snapshot().state.entries.find((e) => e.sites[0] === OWN);
  assert.deepEqual(fresh.scopes, [P1]);
}, options);
export const inTheApp = async (options) => {
  const opened = [];
  await world(async ({ b, v, vault, show, away, row, sw, flip, changes }) => {
    b.w.cbaseShell = { vault: { open: async (what) => { opened.push(what); }, pages: ["setup", "logins"] } };
    await away(); show();
    await b.until(() => row(MINE), "the list");
    await flip(MINE); await b.until(() => opened.length === 1, "the window");
    await v.press("[data-place-add]"); await b.until(() => opened.length === 2, "the window again");
    b.click(row(SHARED).querySelector("[data-place-open]")); await b.until(() => opened.length === 3, "the window for the login");
    b.click(row(BLOG).querySelector("[data-place-open]")); await b.until(() => opened.length === 4, "the window for the login");
    assert.deepEqual(opened, [{ page: "logins", place: P1 }, { page: "logins", place: P1 }, { page: "logins", entryId: SHARED }, { page: "logins", entryId: BLOG }]);
    await b.settle();
    assert.deepEqual([changes(), vault.snapshot().open, !!b.doc.querySelector('[role="dialog"]'), !!sw(MINE)], [[], false, false, true]);
  }, options);
};
export const never = (options) => world(async ({ b, v, vault, away, changes }) => {
  await away();
  b.render(b.h(b.M.GatewayGate, null, b.h(b.M.VaultSettings)));
  await b.until(() => b.doc.querySelector("[data-vault-log-open]"), "the settings");
  assert.ok(!b.doc.querySelector("[data-vault-never-open]"), "an empty list has no row");
  await vault.setNever(SITE, true); await vault.setNever(WIKI, true);
  await v.press("[data-vault-never-open]");
  const rows = () => [...b.doc.querySelectorAll("[data-vault-never]")].map((r) => r.dataset.vaultNever);
  assert.deepEqual(rows(), [SITE, WIKI]);
  v.log.length = 0;
  await v.press("Remove", b.doc.querySelector(`[data-vault-never="${SITE}"]`));
  await b.until(() => rows().length === 1, "taken off");
  assert.deepEqual([rows(), changes(), vault.snapshot().open], [[WIKI], [["vault/never", { origin: SITE, on: false }]], false]);
}, options);
