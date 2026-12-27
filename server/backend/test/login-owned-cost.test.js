// What the clients say that allowing a login costs a project ("Agents of … have to sign in to … again") against what then happens: the cases every client reproduces (server/gateway/vault-place-cases.json),
// each with its logins in the real store of the gateway, told to the backend as the gateway tells it (vault-grants.js `ownedOf`), and brought to websites there (logins/session.js `takeOwned`).
// The sentence is made from hosts alone, because no client has the list of endings; the backend has it. This is where the two meet.
//   (1) a project: every website that becomes its own is named, as `again` or as `maybe`; what `again` names does become its own; what is not named costs nothing
//
// Sabotages, each seen red: ownedNames in server/gateway/vault-store.js without `domains`, or with the places of a workspace; `websiteOfHost` out of takeOwned (a host for a website); in vault-place-cases.mjs
// `maybe` left out of costAt, or `domains` out of groundOf, and the cases written anew.
//
// Run:  node --test server/backend/test/login-owned-cost.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { ownedOf } from "../../gateway/vault-grants.js";
import * as vault from "../../gateway/vault-store.js";
import * as users from "../../gateway/users.js";
import { websiteOfHost } from "../electron/server/logins/rules.js";
import { takeOwned } from "../electron/server/logins/session.js";
import * as store from "../electron/server/store.js";

const FILE = JSON.parse(fs.readFileSync(new URL("../../gateway/vault-place-cases.json", import.meta.url), "utf8"));
const root = fs.mkdtempSync(path.join(os.tmpdir(), "login-cost-"));
for (const half of ["backend", "gateway"]) fs.mkdirSync(path.join(root, half));
store.initStore(path.join(root, "backend"));
users.initUsers(path.join(root, "gateway"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

let n = 0;
/** One user with these logins. `owned()`: the websites of the project after the gateway has said how things stand; `allow(id)`: that login for the project as well. */
function person(entries, project) {
  const uid = users.createUser({ username: `person-${++n}`, password: "correct-123" }).id, ws = `ws-${n}`, pid = `${ws}-${project}`;
  store.createWorkspace({ id: ws, name: "W", path: root, createdAt: n });
  store.addProject(ws, { id: pid, name: project, path: root, createdAt: n });
  vault.createVault(uid, { authHash: "x", wrap: { id: `wrap-${n}`, keyGen: 1, wrap: "sealed", keyId: "k" }, proof: { hash: "h", salt: "s", kdfSalt: "", kdfIterations: 1 } });
  const put = (e, scopes) => {
    const r = vault.putEntries(uid, [{ id: `${ws} ${e.id}`, rev: 0, keyGen: 1, sites: e.sites, username: e.username, hasPassword: e.hasPassword, hasTotp: e.hasTotp, hasNote: false, cipher: "v1.", scopes, standing: null }]);
    assert.equal(r.code, undefined, r.code);
    if (e.domains?.length) vault.setDomains(uid, `${ws} ${e.id}`, e.domains);
  };
  for (const e of entries) put(e, e.scopes);
  return {
    allow: (e) => put({ ...e, id: `${e.id} here` }, [{ kind: "project", id: project }]),
    // Every person here has a project of the same id in the cases; in the backend each has one of its own.
    owned() { takeOwned(ownedOf(uid).filter((p) => p.projectId === project).map((p) => ({ ...p, projectId: pid }))); return store.ownedLogins(pid); },
  };
}

test("(1) what becomes a project's own is what the clients said it would be, for every case", () => {
  let named = 0, unsure = 0, free = 0;
  for (const { name, entries, views } of FILE.cases) {
    const live = entries.filter((e) => !e.deleted);
    for (const { place, rest } of views.filter((v) => v.place.kind === "project")) for (const { id, again, maybe } of rest) {
      const p = person(live, place.id), before = p.owned(), what = `${name}: ${id}`;
      p.allow(live.find((e) => e.id === id));
      const fresh = p.owned().filter((site) => !before.includes(site)), said = (hosts) => [...new Set(hosts.map(websiteOfHost))];
      for (const site of said(again)) assert.ok(fresh.includes(site), `${what}: ${site} was the project's own already`);
      for (const site of fresh) assert.ok(said([...again, ...maybe]).includes(site), `${what}: nobody said a word of ${site}`);
      named += again.length; unsure += maybe.length; free += !again.length && !maybe.length ? 1 : 0;
    }
  }
  assert.ok(named && unsure && free, "the cases no longer hold each of the three answers");
});
