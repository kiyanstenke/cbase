// Credentials → "Logins" of a workspace or a project (web/src/lib/vault/place.ts, components/vault/PlaceLogins.tsx, components/CredentialsTab.tsx), and
// "Never ask to save" in the settings. The rule is held to the cases the gateway writes, the page runs MOUNTED against the REAL gateway.
//   (1) sections, switches, "not used here", what can be added and what a switch makes of the places: server/gateway/vault-place-cases.json, all of it
//   (2) a switch only in the first section; what comes from further out says where, and leads to the login; no switch for it, by no name
//   (3) switched off: the row stays with its switch off, and on again everything is as it was; whoever comes back finds the row gone
//   (4) the first switch asks for the passkey; without one it leads to a passkey and then goes on by itself
//   (5) a login is read anew before its places change: what another device did meanwhile stays; between the reading and the change the gateway refuses
//       (`accessRev`), the new state appears and nothing is overwritten. An older server gets no key it would refuse
//   (6) the last place: a question with "Open login" instead of a refusal, and nothing is changed. The list is read again first: a login another device has allowed
//       elsewhere since is switched off, and a list that cannot be read is no answer
//   (7) adding: the logins that do not count here; what it costs, in a project ("again"), in a workspace a login that was a project's ("once"), and also in the form
//       of a new one; that a login is used without asking; "New login…" with this place chosen
//   (8) in the Mac app every one of these ways opens the app's window with this place or this login, and the page changes nothing and asks for no passkey
//   (9) no vault: the way to one; no gateway: no kinds, the values alone; the bar carries no figure; the kind outlives a reload
//   (10) "Never ask to save": there only when it holds something, "Remove" takes a website off without the vault being open
// Sabotages (vault-place-sabotages.test.mjs, in memory, each red): a switch for what is inherited · the row switched off goes · the places as they stood on the screen ·
// `accessRev` left out, or sent to an older server · the last place asked of the server, or judged by the screen · the cost of a login not said, in the sheet, in the
// form · "without asking" not said, in the list, in the sentence · a workspace that costs nothing, or signs in "again" · only 16 websites named · a new login allowed everywhere ·
// the page of the Mac app changes by itself · after the passkey nothing goes on · a workspace seen as a project · the list for "never" always there.
//
// Run:  node --test web/test/vault-place.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { bench } from "./fixtures/component-bench.mjs";
import { vaultLib } from "./fixtures/vault-lib.mjs";
import { FILE, MORE, P2, PLACE, adds, addsStanding, enrols, extends_, forms, id, inTheApp, lastPlace, lastPlaceNoMore, meanwhile, never, offAndOn, older, rule, sections, world } from "./fixtures/vault-place-works.mjs";
import { PW, SITE, vaultUi, withGateway } from "./fixtures/vault-ui.mjs";

const lib = await vaultLib();
after(lib.drop);

test("(1) the web sees what the gateway's cases say", () => {
  assert.ok(FILE.cases.length > 8 && FILE.switches.length > 5);
  rule(lib.M);
});

test("(2) sections and switches of a project and of its workspace", () => sections());

test("(3)(4) off and on again; the first switch asks for the passkey", () => offAndOn());

test("(4) without a passkey the switch leads to one and then goes on", () => enrols());

test("(5) what another device did meanwhile is never overwritten", () => meanwhile());

test("(5) an older server gets the places alone", () => older());

test("(6) the last place is a question, not a refusal", () => lastPlace());
test("(6) the screen is older than what another device did: the login is not the last one there any more", () => lastPlaceNoMore());

test("(7) adding a login, and what it costs", () => adds());

test("(7) a login that is used without asking says so before it is allowed here", () => addsStanding());
test("(7) from a project to its workspace: agents sign in there once", () => extends_());
test("(7) a new login says what its website costs the project chosen for it", () => forms());

test("(7) many websites are all named, each once", async () => {
  const b = await bench({ entry: 'export { PlaceCost } from "@/components/vault/PlaceCost";' }), again = Array.from({ length: 30 }, (_, i) => `site-${i}.example.com`);
  try {
    b.render(b.h(b.M.PlaceCost, { kind: "project", name: "front", cost: { again, maybe: [] } }));
    assert.equal((await b.until(() => b.doc.querySelector("[data-place-again]"), "the cost")).textContent, `Agents of front have to sign in to ${again.join(", ")} again.`);
  } finally { await b.close(); }
});
test("(7) a website the project has already costs nothing", async () => {
  await world(async ({ b, v }) => {
    await v.press("[data-place-add]");
    await v.press(`[data-place-choose="${id(15)}"]`);
    await b.settle();
    assert.ok(!b.doc.querySelector("[data-place-again]"));
  }, { more: [[id(15), SITE, "second", [P2]]] });
});

test("(8) in the Mac app the app's window does it", () => inTheApp());

const TAB = `${MORE} export { savedVarsKind } from "@/lib/coding-tabs";`;
test("(9) no vault: the way to one", () => withGateway(async (gw) => {
  gw.users.createUser({ username: "ada", password: PW });
  await gw.start();
  const v = await vaultUi({ gw, more: MORE }), { b } = v;
  try {
    assert.equal((await v.pass("POST", "/gw/login", { username: "ada", password: PW })).status, 200);
    b.render(b.h(b.M.GatewayGate, null, b.h(b.M.PlaceLogins, { place: PLACE.project, name: "front" })));
    await v.see("No vault yet");
    assert.ok(!b.doc.querySelector("[data-place-add], [data-place-section]"));
    await v.press("[data-vault-setup]");
    await b.until(() => b.doc.querySelector('[role="dialog"]'), "the set-up");
  } finally { await v.end(); await gw.end(); }
}));
test("(9) the kinds: two behind a gateway, without a figure; none without one", async () => {
  const kinds = (b) => [...b.doc.querySelectorAll("[data-vars-kind]")].map((x) => x.textContent);
  const props = { workspaceId: "w1", workspaceName: "Shop", project: { id: "p1", name: "front" }, kind: "values", onKindChange: () => {}, onChanged: () => {} };
  await world(async ({ b, away }) => {
    await away();
    b.on("GET", /^\/api\/projects\/p1\/vars/, () => []);
    b.render(b.h(b.M.GatewayGate, null, b.h(b.M.CredentialsTab, { ...props, kind: "logins" })));
    await b.until(() => b.doc.querySelector('[data-place-logins="project"]'), "the logins of the project");
    assert.deepEqual(kinds(b), ["Values", "Logins"]);
    b.render(b.h(b.M.GatewayGate, null, b.h(b.M.CredentialsTab, { ...props, kind: "logins", project: null })));
    await b.until(() => b.doc.querySelector('[data-place-logins="workspace"]'), "the logins of the workspace");
    b.render(b.h(b.M.GatewayGate, null, b.h(b.M.CredentialsTab, props)));
    await b.until(() => !b.doc.querySelector("[data-place-logins]"), "the values");
    assert.deepEqual(kinds(b), ["Values", "Logins"]);
  });
  const b = await bench({ entry: TAB });
  try {
    b.on("GET", /^\/api\/projects\/p1\/vars/, () => []);
    b.render(b.h(b.M.CredentialsTab, { ...props, kind: "logins" })); // remembered from a time with a gateway
    await b.settle();
    assert.deepEqual([kinds(b), !!b.doc.querySelector("[data-place-logins]")], [[], false]);
    assert.deepEqual(["logins", "values", "gone", null].map(b.M.savedVarsKind), ["logins", "values", "values", "values"]);
  } finally { await b.close(); }
});

test("(10) never ask to save: the list and the way back", () => never());
