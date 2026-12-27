// The logins of one place in the vault window (client/vault/page-place.js) and "Never ask to save": the page's real scripts in a DOM over the real
// vault.js and the real gateway (vault-page-bench.mjs).
//
// The promises and what breaks them (each seen red; those with * run here, in memory):
//  (1) sections, "not used here", what can be added and what a switch makes of the places: every case of server/gateway/vault-place-cases.json.
//      Sabotages: * a workspace seen as a project; * whose login counts; * `domains` forgotten; * hosts letter by letter; * a workspace that costs nothing; `switched` of vault/entry.js drops the rest ⇒ red.
//  (2) a switch only in the first section; what comes from further out leads to the login, and from there back to the place. Sabotages: * a switch
//      for every section; * "Back" to the whole list ⇒ red.
//  (3) switched off, the row stays with its switch off, and on again everything is as it was. Sabotage: * `off.add` out ⇒ red.
//  (4) what another device did meanwhile stays, and between the reading and the change the gateway refuses. An older server gets no key it
//      would refuse. Sabotages: `await load()` out of `allow`; `...since` out of `scopes`; `view.placesByState` as true ⇒ red.
//  (5) the last place: a question, nothing changed. The list is read again first: a login another device has allowed elsewhere since is switched off, and
//      a list that cannot be read is no answer. Sabotages: * both questions out of `flip`; * judged by the screen; * an unread list taken for an answer ⇒ red.
//  (6) adding: what does not count here yet, what it costs a project ("again") or a workspace ("once"), also in the forms; that a login is used without
//      asking; a new login with this place chosen. Sabotages: * the cost not said, * for a workspace as for a project, * in a form, * not anew while the
//      website is typed; * "without asking" not marked, * not said; * a new login allowed everywhere ⇒ red.
//  (7) names that are not there are unknown, not empty; a place that no longer exists can be given nothing. Sabotages: * the unknown workspace as
//      "None yet."; * the button left on ⇒ red.
//  (8) the page of the server asks for a login or a place by its id; a login that is gone is said; a typed form is not taken away; "Back" from a login asked
//      for leads to the list, not to a place shown before. Sabotages: its word in `open` of page.js; * the sentence for the missing one; * `from` kept ⇒ red.
//  (9) "Never ask to save": in "More" only when it holds something; "Remove" needs no open vault. Sabotage: * the row always there ⇒ red.
//
// Run:  node --test client/test/vault-place.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { switched } from "../vault/entry.js";
import { second, SHOP, shop, WORDS } from "./vault-bench.mjs";
import { withPage } from "./vault-page-bench.mjs";

const FILE = JSON.parse(fs.readFileSync(new URL("../../server/gateway/vault-place-cases.json", import.meta.url), "utf8"));
const P1 = { kind: "project", id: "p1" }, P2 = { kind: "project", id: "p2" }, W1 = { kind: "workspace", id: "w1" }, AT = { page: "logins", requestId: null, place: P1 };
const PLACE = "page-place.js", LIST = "page-logins.js";

test("(1) every case of the gateway: the page's copy of the rule", () => withPage(async ({ mac: device, page }) => {
  const rule = async (edits) => {
    const { V } = await page(device(`rule${edits ? Object.values(edits)[0][0][0].length : ""}`), undefined, edits);
    for (const { name, entries, views } of FILE.cases) for (const { place, sections, rest } of views) {
      // As vault.js shows an entry: without the deleted ones, and with one word for what the website refused.
      const live = entries.filter((e) => !e.deleted).map((e) => ({ ...e, refused: e.rejectedAt === null ? null : e.rejectedPurpose ?? "login" })), plain = (x) => JSON.parse(JSON.stringify(x));
      assert.deepEqual(plain(V.loginsAt(live, place)), sections, `${name}, ${place.kind}`);
      assert.deepEqual(plain(V.restAt(live, place)), rest, `${name}, ${place.kind}: what can be added`);
    }
    for (const { name, entries, login, place, cost } of FILE.forms) assert.deepEqual(JSON.parse(JSON.stringify(V.costOf(entries, login, place))), cost, name);
  };
  await rule();
  for (const edit of [["KINDS.slice(KINDS.indexOf(place.kind))", "KINDS.slice(0)"], ["=== kind)))) ?? null", '=== kind)))) ?? "all"'], ["[...e.sites.map(nameIn), ...(e.domains ?? [])]", "e.sites.map(nameIn)"], ["above.has(name ?? host) || upwards(name ?? host).some((n) => own.has(n))", "own.has(host)"],
    ["place.kind === \"workspace\" && (!scopes", "place.kind === \"workspace\" || (!scopes"]]) await assert.rejects(rule({ [PLACE]: [edit] }), assert.AssertionError, edit[0]);
}));
test("(1) every case of the gateway: what a switch makes of the places", () => { for (const { scopes, place, on, then } of FILE.switches) assert.deepEqual(switched(scopes, place, on), then); });

/** `ada` everywhere at the shop, an own one of the project for it, one of the workspace, one of another project, one allowed here alone. */
const LOGINS = () => [shop(), shop({ username: "front", scopes: [P1, P2] }), shop({ sites: ["https://wiki.example.org"], username: "team", scopes: [W1] }),
  shop({ sites: ["https://far.example.net"], username: "far", scopes: [P2] }), shop({ sites: ["https://blog.example.com"], username: "blog", scopes: [P1] })];
const titles = (p) => [...p.document.querySelectorAll("#page h2")].map((x) => x.textContent);
const rows = (p, title) => { const h = [...p.document.querySelectorAll("#page h2")].find((x) => x.textContent === title); return [...(h?.parentElement.querySelectorAll(".card > .row") ?? [])]; };
const names = (p, title) => rows(p, title).map((r) => r.querySelector(".dim.small").textContent);
const row = (p, name) => [...p.document.querySelectorAll("#page .card > .row")].find((r) => r.querySelector(".dim.small")?.textContent === name);
const sw = (p, name) => row(p, name)?.querySelector("input") ?? null;
const scopes = (m, name) => m.do("state").then((s) => s.entries.find((e) => e.username === name).scopes.map((x) => x.id).sort());
const puts = (m) => m.sent.filter((r) => r.method === "PUT").map((r) => [r.target.split("/").at(-1), r.body]);
const flip = async (p, name) => { sw(p, name).click(); await p.idle(); };
/** The window at this project, its names there. */
async function world(edits, work, at = AT) {
  await withPage(async ({ mac: device, open }) => {
    const m = device("one"), all = LOGINS(), p = await open(m, all, at, edits);
    await p.sees("Webshop / Storefront");
    m.sent.length = 0;
    await work({ m, p, id: (name) => all.find((e) => e.username === name).id, elsewhere: async (fn) => fn(await second(device)) });
  });
}

const sections = (edits) => world(edits, async ({ p }) => {
  assert.deepEqual(titles(p), ["This project", "From the workspace", "Everywhere"]);
  assert.deepEqual([names(p, "This project"), names(p, "From the workspace"), names(p, "Everywhere")], [["blog", "front"], ["team"], ["ada"]]);
  assert.deepEqual(["blog", "front", "team", "ada"].map((n) => sw(p, n)?.checked ?? null), [true, true, null, null]);
  assert.match(row(p, "ada").textContent, /Not used here: the project has its own login\./);
  assert.doesNotMatch(row(p, "team").textContent, /Not used/);
  row(p, "team").querySelector("button").click();
  await p.sees("Allowed in");
  assert.ok(p.text().includes("wiki.example.org"));
  p.press("‹ Back");
  assert.deepEqual(titles(p)[0], "This project", "back to the place it was opened from");
  p.press("‹ All logins");
  assert.ok(p.has("Devices"));
  p.row("wiki.example.org"); p.press("‹ Back");
  assert.ok(p.has("Devices"), "from the list back to the list");
});
const offAndOn = (edits) => world(edits, async ({ m, p }) => {
  await flip(p, "front");
  assert.deepEqual([sw(p, "front")?.checked, names(p, "This project")], [false, ["blog", "front"]]);
  assert.deepEqual(await scopes(m, "front"), ["p2"]);
  await flip(p, "front");
  assert.deepEqual([sw(p, "front").checked, await scopes(m, "front")], [true, ["p1", "p2"]]);
  assert.deepEqual(puts(m).map(([what, b]) => [what, b.scopes, typeof b.accessRev]), [["scopes", [P2], "number"], ["scopes", [P2, P1], "number"]]);
  await flip(p, "front");
  p.press("‹ All logins");
  p.event("open", AT);
  await p.sees("This project");
  assert.deepEqual(names(p, "This project"), ["blog"], "whoever comes back finds what counts");
});
test("(2) sections, switches, the way to a login and back", () => sections());
test("(3) off and on again", () => offAndOn());

test("(3) a locked vault asks for the password, and then the switch goes on", () => world(undefined, async ({ m, p }) => {
  await m.do("lock");
  sw(p, "front").click();
  await p.sees("Open the vault");
  p.type({ Password: WORDS });
  p.press("Open");
  await p.until(() => !p.sheet() && sw(p, "front")?.checked === false);
  assert.deepEqual(await scopes(m, "front"), ["p2"]);
}));

test("(4) what another device did meanwhile stays; between the reading and the change the gateway refuses", () => world(undefined, async ({ m, p, id, elsewhere }) => {
  await elsewhere(async (b) => {
    const more = { kind: "project", id: "p9" }, set = async (list) => { await b.do("state"); await b.do("scopes", { id: id("front"), scopes: list }); };
    await set([P1, P2, more]);
    await flip(p, "front");
    assert.deepEqual(await scopes(m, "front"), ["p2", "p9"]);
    m.answer = async (method) => { if (method === "PUT") { m.answer = null; await set([P1, W1]); } return null; };
    await flip(p, "front");
    await p.sees("This was changed on another device in the meantime.");
    assert.deepEqual([await scopes(m, "front"), sw(p, "front").checked], [["p1", "w1"], true]);
    // "Allowed in" of the login itself: the list it was drawn from is older than what stands there.
    row(p, "front").querySelector("button").click();
    p.row("Allowed in");
    await set([P2]);
    p.press("Save");
    await p.sees("This was changed on another device in the meantime.");
    assert.deepEqual(await scopes(m, "front"), ["p2"]);
  });
}));
test("(4) an older server gets the places alone", () => world(undefined, async ({ m, p }) => {
  m.change = (_method, target, json) => { if (target !== "/gw/vault" || !json) return json; const { aside: _a, never: _n, ...rest } = json; return rest; };
  await m.do("state");
  await flip(p, "front");
  assert.deepEqual(puts(m), [["scopes", { scopes: [P2] }]]);
}));

const lastPlace = (edits) => world(edits, async ({ m, p }) => {
  await flip(p, "blog");
  await p.sees("This login is allowed nowhere else. Open it to choose another place, or delete it.");
  assert.ok(p.sheet());
  assert.deepEqual([puts(m), sw(p, "blog").checked], [[], true]);
  p.press("Open login");
  await p.until(() => !p.sheet() && p.text().includes("Allowed in"));
  assert.ok(p.text().includes("blog.example.com"));
});
test("(5) the last place", () => lastPlace());
/** The screen says "allowed nowhere else", and another device has allowed it in the workspace since. */
const lastNoMore = (edits) => world(edits, async ({ m, p, id, elsewhere }) => {
  await elsewhere(async (b) => {
    const set = async (list) => { await b.do("state"); await b.do("scopes", { id: id("blog"), scopes: list }); };
    await set([P1, W1]);
    await flip(p, "blog");
    assert.deepEqual([await scopes(m, "blog"), p.sheet()], [["w1"], false]);
    // Its only place again, and by now another one: nothing is left to switch off here.
    await set([P1]);
    p.event("open", AT); await p.until(() => sw(p, "blog")?.checked);
    await set([P2]);
    m.sent.length = 0;
    await flip(p, "blog");
    assert.deepEqual([puts(m), p.sheet(), sw(p, "blog")?.checked ?? false], [[], false, false]);
    // A list that cannot be read is no answer: neither a question nor a change.
    await set([P1]);
    p.event("open", AT); await p.until(() => sw(p, "blog")?.checked);
    m.sent.length = 0;
    m.answer = (method) => (method === "GET" ? { status: 503, json: null } : null);
    await flip(p, "blog");
    m.answer = null;
    assert.deepEqual([puts(m), p.sheet(), sw(p, "blog").checked, !!p.document.querySelector("#page .hint.warn")], [[], false, true, true]);
  });
});
test("(5) the screen is older than what another device did", () => lastNoMore());

const ALONE = "A project with a sign-in of its own keeps every new one to itself, and a website may ask for it again, in the workspace or in the project.";
const adds = (edits) => world(edits, async ({ m, p }) => {
  p.press("Add…");
  assert.ok(p.text().includes("far.example.net") && !p.text().includes("wiki.example.org") && !p.text().includes("sign in to"));
  assert.equal(p.button("Allow").disabled, true);
  p.document.querySelector("#page input[type=radio]").click();
  assert.ok(p.text().includes("Agents of Storefront have to sign in to far.example.net again.") && p.text().includes(ALONE), p.text());
  p.press("Allow");
  await p.sees("This project");
  assert.deepEqual([names(p, "This project"), await scopes(m, "far")], [["blog", "far", "front"], ["p1", "p2"]]);
  p.press("Add…"); // nothing is left to choose
  await p.sees("New login");
  p.type({ Website: "own.example.com", "User name": "own", Password: "placeholder-own" });
  p.press("Save");
  await p.until(() => p.has("Delete…"));
  assert.deepEqual(await scopes(m, "own"), ["p1"]);
  p.press("‹ Back");
  assert.ok(names(p, "This project").includes("own"));
});
test("(6) adding a login, and what it costs", () => adds());
/** A login agents use without asking: the page says so before it is allowed here. */
const standing = (edits) => world(edits, async ({ m, p, id }) => {
  await m.do("save", { ...shop({ sites: ["https://bank.example.net"], username: "bank", scopes: [P2] }), standing: null });
  const e = (await m.do("state")).entries.find((x) => x.username === "bank");
  await m.do("standing", { id: e.id, rev: e.rev, accessRev: e.accessRev, on: true, withCode: false, answer: null });
  for (const [at, asks, uses] of [[P1, "Agents of Storefront may then ask for it.", "Agents of Storefront may then use it without asking you."],
    [W1, "Agents of Webshop and all its projects may then ask for it.", "Agents of Webshop and all its projects may then use it without asking you."]]) {
    p.event("open", { ...AT, place: at });
    await p.idle();
    await p.sees(at === P1 ? "This project" : "This workspace");
    p.press("Add…");
    const mark = (name) => row(p, name).querySelector(".mark")?.textContent ?? null, choose = (name) => row(p, name).querySelector("input").click();
    assert.deepEqual([mark("bank"), mark("far"), p.text().includes(asks)], ["without asking", null, true]);
    choose("bank");
    assert.deepEqual([p.text().includes(uses), p.text().includes(asks)], [true, false]);
    choose("far");
    assert.deepEqual([p.text().includes(uses), p.text().includes(asks)], [false, true]);
  }
  assert.ok(id("far"));
});
test("(6) a login that is used without asking says so before it is allowed here", () => standing());
const once = (edits) => world(edits, async ({ p }) => {
  p.event("open", { ...AT, place: W1 });
  await p.sees("This workspace");
  p.press("Add…");
  row(p, "far").querySelector("input").click();
  assert.ok(p.text().includes("Agents of Webshop have to sign in to far.example.net once.") && !p.text().includes(ALONE), p.text());
  row(p, "blog").querySelector("input").click();
  assert.ok(p.text().includes("Agents of Webshop may have to sign in to blog.example.com once."), "the workspace has a shop.example.com");
});
test("(6) from a project to its workspace: agents sign in there once", () => once());
const forms = (edits) => world(edits, async ({ p }) => {
  p.press("Add…"); p.press("New login…");
  await p.sees("The exact address of the sign-in page.");
  const cost = () => p.document.querySelector("#page .hint.warn")?.textContent ?? null, says = (text) => { p.type({ Website: text }); return cost(); };
  assert.equal(cost(), null);
  assert.equal(says("brandnew.example.org"), "Agents of Storefront have to sign in to brandnew.example.org again.");
  assert.equal(says("brandnew"), null);
  assert.equal(says("https://blog.example.com:8443"), null, "a website the project has");
  assert.ok(p.text().includes(ALONE), "what the project does with every other sign-in is said all the same");
  assert.equal(says("admin.example.com"), "Agents of Storefront may have to sign in to admin.example.com again.");
  p.type({ Website: "" });
  p.press("Cancel");
  // "Allowed in" of a login that exists: the place that is chosen now.
  row(p, "team").querySelector("button").click();
  p.row("Allowed in");
  const box = (name) => [...p.document.querySelectorAll("#page label.row")].find((x) => x.textContent === name).querySelector("input");
  assert.ok(!p.text().includes(ALONE));
  box("Webshop").click(); box("Storefront").click();
  assert.ok(p.text().includes(ALONE));
  assert.equal(cost(), "Agents of Storefront have to sign in to wiki.example.org again.");
  box("Storefront").click();
  assert.equal(cost(), null);
});
test("(6) a form says what its website costs the places chosen in it", () => forms());

const unnamed = (edits) => withPage(async ({ mac: device, open }) => {
  const m = device("one");
  m.answer = (_m, t) => (t === "/api/workspaces" ? { status: 503, json: null } : null);
  const p = await open(m, LOGINS(), AT, edits);
  await p.sees("The names of the workspaces cannot be loaded right now.");
  await p.idle();
  assert.deepEqual([names(p, "This project"), names(p, "Everywhere")], [["blog", "front"], ["ada"]]);
  const part = [...p.document.querySelectorAll("#page h2")].find((x) => x.textContent === "From the workspace").parentElement.textContent;
  assert.match(part, /cannot be loaded right now/);
  assert.doesNotMatch(part, /None yet/);
  m.answer = null;
  p.event("open", { ...AT, place: { kind: "project", id: "p-gone" } });
  await p.sees("This place no longer exists.");
  assert.deepEqual([p.button("Add…").disabled, titles(p)], [true, []]);
});
test("(7) names that cannot be loaded, and a place that is gone", () => unnamed());

const asked = (edits) => world(edits, async ({ p, id }) => {
  p.event("open", { page: "logins", requestId: null, entryId: id("far") });
  await p.sees("far.example.net");
  assert.ok(p.has("Delete…"));
  p.press("Edit");
  p.type({ "User name": "typed" });
  p.event("open", AT);
  await p.idle();
  assert.equal(p.field("User name").value, "typed", "a form somebody types in is not taken away");
  p.type({ "User name": "far" });
  p.press("Cancel");
  // The window stood on a place before; the page of the server asked for the login itself.
  p.press("‹ Back");
  assert.ok(p.has("Devices"), "back to the list, not to the place shown before");
  p.event("open", AT);
  await p.sees("This project");
  p.event("open", { page: "logins", requestId: null, entryId: "00000000-0000-4000-8000-0000000000ff" });
  await p.sees("This is no longer there.");
  assert.ok(p.has("Devices"));
});
test("(8) asked for a login, for a place, and for one that is gone", () => asked());

const never = (edits) => world(edits, async ({ m, p }) => {
  p.press("‹ All logins");
  p.press("More");
  assert.ok(!p.text().includes("Never ask to save"));
  await m.do("never", { origin: SHOP, on: true }); await m.do("never", { origin: "https://bank.example.org", on: true });
  await m.do("lock");
  await p.list();
  p.press("More");
  p.row("Never ask to save");
  assert.ok(p.text().includes("shop.example.com") && p.text().includes("bank.example.org"));
  m.sent.length = 0;
  p.press("Remove");
  await p.until(() => !p.text().includes("shop.example.com"));
  assert.deepEqual([puts(m), p.sheet()], [[["never", { origin: SHOP, on: false }]], false]);
  await m.no("BODY", "never", { origin: "shop.example.com", on: true });
});
test("(9) never ask to save: the list and the way back", () => never());

for (const [what, file, edits, work] of [
  ["a switch for every section", PLACE, [["      switches && h(\"input\"", "      h(\"input\""]], sections],
  ["back to the whole list", LIST, [["if (from) V.place(from, note); else draw(note);", "draw(note);"]], sections],
  ["the row goes", PLACE, [["if (r.ok && !on) off.add(id);", ""]], offAndOn],
  ["the last place", PLACE, [["if (now.ok && left?.length === 0) await nowhere(id);", ""], ["if (r.code === \"LAST_PLACE\" && entry(id)) await nowhere(id);", ""]], lastPlace],
  ["the last place judged by the screen", PLACE, [["const now = await V.ordered(() => call(\"state\"));", "V.place(at); await nowhere(id); return;"]], lastNoMore],
  ["an unread list taken for an answer", PLACE, [["if (now.ok && left?.length === 0)", "if (left?.length === 0)"]], lastNoMore],
  ["the cost", PLACE, [["lines.length > 0 && hint(\"warn\", ...lines), at.kind", "at.kind"]], adds],
  ["not said that the project keeps the rest to itself", PLACE, [["at.kind === \"project\" && V.ownRule()", "false"]], adds],
  ["said for a workspace too", PLACE, [["at.kind === \"project\" && V.ownRule()", "V.ownRule()"]], once],
  ["not said in a form", PLACE, [["alone && V.ownRule()", "false"]], forms],
  ["the cost for the workspace", PLACE, [["kind === \"project\" ? [", "true ? ["]], once],
  ["the cost in a form", LIST, [["login ? V.costHint(login(), read(), named) :", "login ? [] :"]], forms],
  ["the website typed after the form was drawn", LIST, [["sites.addEventListener(\"input\", () => picker?.price());", ""]], forms],
  ["without asking not marked", PLACE, [["e.standing && h(\"span.mark\"", "false && h(\"span.mark\""]], standing],
  ["without asking not said", PLACE, [["put(means, meaning(entry(id)?.standing));", ""]], standing],
  ["back to the place shown before", LIST, [["V.askedLogin = (id) => { from = null;", "V.askedLogin = (id) => {"]], asked],
  ["a new login everywhere", PLACE, [["V.newLogin([{ kind: at.kind, id: at.id }])", "V.newLogin()"]], adds],
  ["unknown as empty", PLACE, [["!s.switches && s.kind === \"workspace\" && !known ?", "false ?"]], unnamed],
  ["the button for a place that is gone", PLACE, [["add.disabled = gone;", ""]], unnamed],
  ["a login that is gone", LIST, [["detail(id, null, t(\"This is no longer there.\"))", "detail(id)"]], asked],
  ["the row always there", LIST, [["!!V.state.never?.length && row(", "row("]], never],
]) test(`sabotage: ${what}`, () => assert.rejects(work({ [file]: edits }), (e) => { if (/not exactly once/.test(e.message)) throw e; return true; }, `unnoticed: ${what}`));
