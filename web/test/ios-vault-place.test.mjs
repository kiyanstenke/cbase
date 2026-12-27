// Credentials → "Logins" of a workspace or a project on the phone: the rule (mobile/CbaseMobile/Models/PlaceLogins.swift) and what a switch does to the
// vault (`allow(_:at:on:)`, `setNever` in Models/VaultStore.swift), COMPILED for this Mac, the second half against the REAL gateway.
//   (1) sections, switches, "not used here", what can be added and what a switch makes of the places: server/gateway/vault-place-cases.json, all of it
//   (2) a login is read anew before its places change: what another device did meanwhile stays; between the reading and the change the gateway refuses
//       (`accessRev`) and nothing is overwritten. An older server gets no key it would refuse
//   (3) the last place is a question ("lastPlace"), and no request; a login that is gone is said, and none is made of it
//   (4) "Never ask to save" goes on and off without the vault being opened, and holds although its answer got lost
//   (5) the page: a switch in the first section only, what comes from further out leads to the login; the last place asks instead of sending, and only the
//       store says that it is the last one: the screen can be older. The sheet that adds a login says what it costs, and that a login is used without asking; the form too
//   (6) "Allowed in" of a login: what another device changed since the page was opened is shown together with the person's change, and nothing is sent or lost; the
//       page keeps the login the choice began with, whatever the list says by then
// Sabotages, each compiled in and red, those of (2) to (6) in ios-vault-place-sabotages.test.mjs: a switch for what is inherited · a login that has only a code displaced by a password · the port kept in the host of
// a cookie · a place added twice · the places as they stood on the screen · `accessRev` left out · `accessRev` sent to an older server · the last place asked
// of the server, or judged by the screen · a lost answer taken for a refusal · the choice of "Allowed in" sent over what is there now · a refusal between reading and change thrown at the
// person · the places of the choice brought back as they were. In the source of the pages: a switch in every section · the last place not asked, or judged by the page · the choice
// following the list · the cost, or "without asking", not said.
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-vault-place.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { cut, read, replaced, runSwift } from "./lib/swift-run.mjs";
import { P1, SCENES, SITE, known, placesOf, puts } from "./fixtures/ios-place-scenes.mjs";
import { withVault, world } from "./lib/ios-phone.mjs";

const FILE = JSON.parse(fs.readFileSync(new URL("../../server/gateway/vault-place-cases.json", import.meta.url), "utf8"));

// ── (1) The rule ──

const REST = { rev: 1, accessRev: 1, hasNote: false, totp: null, keyGen: 1, cipher: "", standingTotp: false, createdAt: 1, updatedAt: 1, lastUsedAt: null };
/** What the cases leave out of an answer of the gateway. */
const whole = (e) => (e.deleted ? e : { ...REST, domains: [], ...e });
const RULE = {
  "PlaceLogins.swift": read("Models", "PlaceLogins.swift"),
  "SignInCrypto.swift": read("Models", "SignInCrypto.swift"),
  "VaultCrypto.swift": read("Models", "VaultCrypto.swift"),
  "VaultMemory.swift": read("Models", "VaultMemory.swift"),
  "VaultModels.swift": read("Models", "VaultModels.swift"),
  "JSONValue.swift": read("Models", "JSONValue.swift"),
  "Shims.swift": `import Foundation
${cut(read("Models", "APIClient.swift"), "struct APIError: LocalizedError", "final class APIClient")}
func L(_ s: String, _ p: [String: CustomStringConvertible] = [:]) -> String { s }
`,
};
const DRIVER = `import Foundation
struct Place: Decodable { let kind: VaultScope.Kind; let id: String; let workspaceId: String?; var it: LoginPlace { LoginPlace(kind: kind, id: id, workspaceId: workspaceId) } }
struct Case: Decodable { struct View: Decodable { let place: Place }; let entries: [VaultChange]; let views: [View] }
struct Switch: Decodable { let scopes: [VaultScope]; let place: Place; let on: Bool }
struct Form: Decodable { struct Login: Decodable { let sites, domains: [String]; let scopes: [VaultScope] }; let entries: [VaultChange]; let login: Login; let place: Place }
struct File: Decodable { let cases: [Case]; let switches: [Switch]; let forms: [Form] }
let file = try JSONDecoder().decode(File.self, from: try Data(contentsOf: URL(fileURLWithPath: CASES)))
func scopes(_ all: [VaultScope]) -> [[String: String]] { all.map { ["kind": $0.kind.rawValue, "id": $0.id] } }
let cases = file.cases.map { one in let entries = one.entries.compactMap { if case .entry(let e) = $0 { e } else { nil } }; return one.views.map { view -> [String: Any] in
  ["sections": PlaceLogins.sections(entries, view.place.it).map { s -> [String: Any] in
    ["kind": s.kind.rawValue, "switches": s.switches, "rows": s.rows.map { r -> [String: Any] in
      ["id": r.id, "wider": r.wider.map(\\.rawValue), "last": r.last, "displaced": r.displaced, "by": r.by?.rawValue ?? NSNull(), "standing": r.standing, "refused": r.refused ?? NSNull()] as [String: Any] }] },
   "rest": PlaceLogins.rest(entries, view.place.it).map { ["id": $0.id, "again": $0.cost.again, "maybe": $0.cost.maybe] as [String: Any] }] } }
let forms = file.forms.map { one -> [String: Any] in
  let entries = one.entries.compactMap { if case .entry(let e) = $0 { e } else { nil } }, cost = PlaceLogins.cost(entries, .init(sites: one.login.sites, domains: one.login.domains, scopes: one.login.scopes), one.place.it.scope)
  return ["again": cost.again, "maybe": cost.maybe] }
let switches = file.switches.map { scopes(PlaceLogins.switched($0.scopes, $0.place.it.scope, on: $0.on)) }
print(String(data: try JSONSerialization.data(withJSONObject: ["cases": cases, "switches": switches, "forms": forms]), encoding: .utf8)!)
`;
/** What a compiled rule says to the cases. */
function says(dir, edit = null) {
  const file = `${dir}/cases.json`;
  fs.writeFileSync(file, JSON.stringify({ cases: FILE.cases.map((c) => ({ ...c, entries: c.entries.map(whole) })), switches: FILE.switches, forms: FILE.forms.map((f) => ({ ...f, entries: f.entries.map(whole) })) }));
  const rule = edit ? { ...RULE, "PlaceLogins.swift": replaced(RULE["PlaceLogins.swift"], edit) } : RULE;
  return runSwift({ ...rule, "Given.swift": `let CASES = ${JSON.stringify(file)}\n` }, DRIVER);
}
const RIGHT = { cases: FILE.cases.map((c) => c.views.map(({ sections, rest }) => ({ sections, rest }))), switches: FILE.switches.map((s) => s.then), forms: FILE.forms.map((f) => f.cost) };

test("(1) the phone sees what the gateway's cases say", (t) => {
  const dir = fs.mkdtempSync(`${fs.realpathSync(process.env.TMPDIR ?? "/tmp")}/cbase-place-`);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.ok(FILE.cases.length > 8 && FILE.switches.length > 5);
  assert.deepEqual(says(dir), RIGHT);
  for (const edit of [
    ["switches: kind == place.kind", "switches: true"],
    ["answers($0.entry).contains(what)", "!what.isEmpty"],
    ["URLComponents(string: site)?.encodedHost ?? site", "site"],
    ["others.count < scopes.count ? scopes : scopes + [place]", "scopes + [place]"],
    ["entry.sites.map(PlaceLogins.host) + entry.domains", "entry.sites.map(PlaceLogins.host)"],
    ["above.contains(name ?? host) || upwards(name ?? host).contains(where: own.contains)", "own.contains(host)"],
    ["if place.kind == .workspace, !login.scopes", "if place.kind == .workspace || !login.scopes"],
  ]) assert.notDeepEqual(says(dir, edit), RIGHT, `stayed green: ${edit[0]}`);
});

// ── (2) to (4) The vault ──

for (const [name, run, right] of SCENES) test(name, () => world(async (w) => right(await run(w))));

test("(2)(3) off and on again; a login that is gone is said", () => world(async (w) => {
  const other = await known(w), { id } = await other.entry("ada");
  await w.phone.ok("place", { a: "ada", ...P1, on: true });
  await w.phone.ok("place", { a: "ada", b: "project", c: "p0", on: false });
  assert.deepEqual(await placesOf(other), ["p1"]);
  // Twice the same is one change.
  const before = puts(w.proxy).length;
  await w.phone.ok("place", { a: "ada", ...P1, on: true });
  assert.equal(puts(w.proxy).length, before);
  assert.ok(puts(w.proxy).every((b) => Number.isInteger(b.accessRev)));
  assert.equal((await other.vault("DELETE", `/gw/vault/entries/${id}`, { rev: (await other.entry("ada")).rev })).status, 200);
  const { error, state } = await w.phone("place", { d: id, ...P1, on: false });
  assert.deepEqual([error, state.names, puts(w.proxy).length], ["NOT_FOUND", [], before]);
}));

test("(4) and off again", () => world(async (w) => {
  await withVault(w.phone);
  assert.deepEqual((await w.phone("nevers")).is, []);
  for (const [on, is] of [[true, [SITE]], [false, []]]) {
    await w.phone.ok("never", { a: SITE, on });
    assert.deepEqual((await w.phone("nevers")).is, is);
  }
}));

test("(6) Allowed in: only the answer got lost, or somebody else did the same: it is done", () => world(async (w) => {
  const other = await known(w), { id } = await other.entry("ada");
  await w.phone.ok("choose", { a: "ada", b: "p1" });
  w.proxy.lies = (s) => (/\/scopes$/.test(s.url) ? { lost: true } : null);
  assert.equal((await w.phone.ok("saveChoice")).is, "done");
  assert.deepEqual(await placesOf(other), ["p0", "p1"]);
  w.proxy.lies = null;
  await w.phone.ok("choose", { a: "ada", c: "p0" });
  await other.vault("PUT", `/gw/vault/entries/${id}/scopes`, { scopes: [{ kind: "project", id: "p1" }] });
  w.proxy.seen.length = 0;
  assert.deepEqual([(await w.phone.ok("saveChoice")).is, puts(w.proxy)], ["done", []]);
}));

// ── (5) The page ──

test("(5) the page: a switch in the first section only, and the last place asks", () => {
  const page = read("Code", "PlaceLoginsPane.swift");
  const holds = (source) => {
    const row = cut(source, "private func row(", "/// Why a login does not count here"), flip = cut(source, "private func flip(", "private func vaultFits");
    const [own, inherited] = row.slice(row.indexOf("if switches {")).split("} else {");
    return /CbToggleRow\(/.test(own) && inherited !== undefined && !/Toggle/.test(inherited) && /sheet = \.entry\(entry\.id\)/.test(inherited) && row.split("CbToggleRow(").length === 2
      && /switches: section\.switches\)/.test(source) && /catch VaultProblem\.lastPlace \{\s*last = entry\.id/.test(flip) && !/\.last\b/.test(flip);
  };
  assert.ok(holds(page));
  for (const edit of [["switches: section.switches)", "switches: true)"], ["        if switches {\n", "        if true {\n"], ["guard running == nil else { return }\n", "guard running == nil else { return }\n        if row?.last == true { last = entry.id; return }\n"], ["                last = entry.id\n", ""]]) assert.ok(!holds(replaced(page, edit)), `stayed green: ${edit[0]}`);
});

test("(5)(6) the pages: the cost and the permission are said, and the choice keeps its login", () => {
  const says = {
    [["Code", "PlaceLoginsPane.swift"]]: [/if !cost\.none \{ VaultNoticeSection\(text: vaultCostText\(place\.kind, name, cost\)/, /Text\(meaning\(standing: .*\.standing == true\) \+ \(place\.kind == \.project \? " " \+ vaultOwnRule\(\) : ""\)\)/, /entry\.standing \? L\("Without asking"\)/],
    [["Settings", "VaultEntryEditor.swift"]]: [/\n            if !cost\.isEmpty \{ VaultNoticeSection\(text: cost, identifier: "vault-edit-cost"\) \}/, /\n                        if !cost\.isEmpty \{ VaultNoticeSection\(text: cost, identifier: "vault-scope-cost"\) \}/],
    [["Settings", "VaultEntryPage.swift"]]: [/private struct VaultScopePage: View \{\n(?! *let entry)[\s\S]*@State private var choice: PlaceChoice\n[\s\S]*if let now = try await vault\.allow\(choice\) \{\n +choice = now\n/, /if !cost\.isEmpty \{ VaultNoticeSection\(text: cost, identifier: "vault-scope-cost"\) \}/],
  };
  // What a project with a login of its own does with every other sign-in, for each place that is chosen and not one of the login yet.
  assert.match(read("Settings", "VaultSettings.swift"), /let alone = !login\.sites\.isEmpty && chosen\.contains \{ \$0\.kind == \.project && !login\.scopes\.contains\(\$0\) \}\n.*\(alone \? \[vaultOwnRule\(\)\] : \[\]\)/);
  for (const [file, all] of Object.entries(says)) for (const one of all) assert.match(read(...file.split(",")), one);
});
