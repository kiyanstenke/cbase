// What a workspace or a project shows of the vault (vault-place-cases.mjs, vault-place-cases.json). The clients reproduce the file, so it has to be right.
//   (1) the file is what the reference computes today
//   (2) by hand: the cases that decide what a person can switch and what "not used here" means
//   (4) by hand: which logins can be added here, for which websites agents then have to sign in again (in a project, or once in a workspace), and what a switch makes of the places
//   (3) "not used here" is what the gateway does: for every case and website, a login is chosen for the password or for the code exactly when it is not displaced there
//
// Sabotages, each seen red: a case changed in the file ⇒ (1); after the file is written anew: every section with switches, `last` from the sections instead of from all places, a login in every section it is
// allowed for ⇒ (2); a narrower login displacing whatever it can answer, the comparison with a wider section instead of a narrower one, the workspace of the project left out ⇒ (3);
// `by` the widest instead of the narrowest ⇒ (2); a login of the whole vault offered, `domains` of the place left out,
// `domains` of the login left out, hosts compared letter by letter, `maybe` as `again`, a workspace that costs nothing, a switch that drops "everywhere" ⇒ (4).
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { candidatesFor } from "./vault-grants.js";
import { loginsAt, placeCases } from "./vault-place-cases.mjs";

const FILE = JSON.parse(fs.readFileSync(new URL("./vault-place-cases.json", import.meta.url), "utf8"));
const views = FILE.cases.flatMap((c) => c.views.map((v) => ({ ...v, name: c.name, entries: c.entries })));

test("(1) the file is what the reference computes", () => {
  assert.deepEqual(FILE, JSON.parse(JSON.stringify(placeCases())), "write it anew with `node server/gateway/vault-place-cases.mjs > server/gateway/vault-place-cases.json`");
});

test("(2) by hand: sections, switches, the last place, not used here", () => {
  const at = (name, kind) => Object.fromEntries(views.find((v) => v.name.startsWith(name) && v.place.kind === kind).sections.map((s) => [s.kind, s.rows]));
  for (const v of views) assert.deepEqual(v.sections.map((s) => [s.kind, s.switches]), v.place.kind === "project" ? [["project", true], ["workspace", false], ["all", false]] : [["workspace", true], ["all", false]], v.name);
  const same = at("the same website on every level", "project"), shop = ["https://shop.example.com"];
  assert.deepEqual([same.project, same.workspace, same.all].map(([r]) => [r.id, r.displaced]), [["near", []], ["mid", shop], ["far", shop]]);
  assert.deepEqual(at("the same website on every level", "workspace").all.map((r) => r.displaced), [shop], "the login of one project is nothing to the workspace");
  assert.deepEqual(at("allowed on two levels", "project"), { project: [{ id: "both", wider: ["all"], last: false, displaced: [], by: null, standing: false, refused: null }, { id: "three", wider: ["workspace", "all"], last: false, displaced: [], by: null, standing: false, refused: null }], workspace: [], all: [] });
  assert.deepEqual(at("allowed in two projects", "project").project.map((r) => [r.wider, r.last]), [[[], false]], "the other place is none of this view, but it is one");
  assert.deepEqual(at("one per level", "project").project.map((r) => r.last), [true]);
  assert.deepEqual(at("only one of two websites", "project").all.map((r) => r.displaced), [shop]);
  assert.deepEqual(at("used without asking", "project").project.map((r) => [r.id, r.standing, r.refused]), [["standing", true, null], ["password", false, "login"]]);
  assert.deepEqual([at("used without asking", "project").workspace[0].refused, at("used without asking", "project").all[0].refused], ["code", "login"]);
  assert.deepEqual(at("a deleted one", "project").project.map((r) => r.id), ["a"]);
  assert.deepEqual([same.project, same.workspace, same.all].map(([r]) => r.by), [null, "project", "project"], "whose login it is that counts");
  assert.deepEqual(at("the same website on every level", "workspace").all.map((r) => r.by), ["workspace"]);
  assert.deepEqual(at("two narrower ones together", "project").all.map((r) => r.by), ["project"]);
});

test("(4) by hand: what can be added, and what that costs; a switch leaves every other place alone", () => {
  const rest = (name, kind) => views.find((v) => v.name.startsWith(name) && v.place.kind === kind).rest.map((r) => [r.id, r.again, r.maybe]), free = (id) => [id, [], []];
  const has = "not here yet: a website the project has", led = "not here yet: its sign-in leads", unknown = "not here yet: neither has signed in";
  assert.deepEqual(rest(has, "project"), [free("same host"), free("behind"), free("beside"), ["half", ["mail.example.org"], []]], "what counts here already is not offered; a subdomain of a name the project has is its own");
  assert.deepEqual(rest(led, "project"), [["led", ["mail.example.org", "example.net"], []], ["the same way", ["id.example.net"], []]], "every website its sign-in leads through is named, once");
  assert.deepEqual(rest(unknown, "project"), [["beside", [], ["admin.example.com"]], free("above"), ["no name", ["192.0.2.1"], []], ["other", ["myshop.example.net"], []]], "what nobody can tell is said as such");
  assert.deepEqual(rest("not here yet: addresses", "project"), [["alike", ["127.0.2.1"], []], free("same")]);
  assert.deepEqual(rest("not here yet: what another login", "project"), [free("taught"), free("beside")]);
  assert.deepEqual(rest("from a project to its workspace", "workspace"), [["shop of one", ["shop.example.com"], []], free("mail of one"), free("of a workspace")], "the sign-in of a project stays with it");
  assert.deepEqual(rest("a deleted one", "project"), []);
  assert.deepEqual(FILE.forms.map((f) => [f.cost.again, f.cost.maybe]), [[["new.example.net"], []], [[], []], [[], []], [["mail.example.org"], []], [["shop.example.com"], []], [[], []]]);
  const p1 = { kind: "project", id: "p1" }, all = { kind: "all", id: "" }, w1 = { kind: "workspace", id: "w1" }, p2 = { kind: "project", id: "p2" };
  assert.deepEqual(FILE.switches.map((s) => s.then), [[all, p1], [p2, w1, p1], [w1, p2], [], [p1, all], [all], [{ kind: "project", id: "w1" }]]);
});

test("(3) not used here is what the gateway does", () => {
  let asked = 0;
  for (const { name, entries, place, sections } of views) {
    const live = entries.filter((e) => !e.deleted), rows = sections.flatMap((s) => s.rows);
    const request = { projectId: place.kind === "project" ? place.id : null, workspaceId: place.kind === "project" ? place.workspaceId : place.id };
    for (const site of new Set(live.flatMap((e) => e.sites))) {
      const chosen = new Set([["username", "password"], ["code"]].flatMap((fields) => candidatesFor(live, { ...request, origin: site, fields }).map((c) => c.entryId)));
      for (const e of live.filter((x) => x.sites.includes(site) && (x.hasPassword || x.hasTotp))) {
        const row = rows.find((r) => r.id === e.id);
        assert.equal(!!row && !row.displaced.includes(site), chosen.has(e.id), `${name}, ${place.kind}: ${e.id} at ${site}`);
        asked++;
      }
    }
  }
  assert.ok(asked > 30, String(asked));
  assert.deepEqual(loginsAt([], { kind: "project", id: "p", workspaceId: null }).map((s) => s.rows), [[], [], []], "a project whose workspace is not known");
});
