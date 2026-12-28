// The seam between the Mac app and the container for imported sign-ins: the app's own code (client/vault/signins.js, client/import/) reads a browser profile the test makes itself, seals it, and the REAL routes
// take it (server/logins/). Each side has its tests with the other one played by the contract (client/test/import-signins.test.mjs, logins-import.test.js); here nothing is played.
//
// The promises and what breaks them (each seen red):
//  (1) what the app sends arrives as it was in the other browser, one website after another, and stands in the list with where it came from; the app understands every answer. Sabotages: `n` out of what is
//      sealed to; `profileLabel` called otherwise in client/vault/signins.js; `waits` called otherwise in the server's answer ⇒ red.
//  (2) taken out on the server, it goes out of the app's browser: the list of the one is what the other compares with. Sabotage: `imports` called otherwise in routes.js ⇒ red.
//  (3) a place that is gone, and an import that is over, are told with the codes the app knows. Sabotage: SCOPE as 409 in routes.js ⇒ red (the cookies stay).
//
// Run:  node --test server/backend/test/logins-import-desktop.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { importsKept } from "../../../client/import/kept.js";
import { mac as browserOf } from "../../../client/test/import-bench.mjs";
import { jarOf } from "../../../client/test/signins-bench.mjs";
import { deviceMemory } from "../../../client/vault/memory.js";
import { createSignIns } from "../../../client/vault/signins.js";
import * as store from "../electron/server/store.js";
import { world } from "./login-import-world.mjs";
import { json } from "./server-harness.mjs";

const ADA = "user-ada";
class Refusal extends Error { constructor(code, more = {}) { super(code); this.code = code; this.more = more; } }
/** The app's part of an import, asking this server. */
function app(t, base, projects = () => []) {
  const browser = browserOf(t), jar = jarOf(), memory = deviceMemory(path.join(browser.root, "device.json"));
  memory.belongs("cbase.example.org", "ada", ADA);
  // The gateway in between tells who is signed in and passes the rest on.
  const request = async (method, at, body) => (at === "/gw/info" ? { status: 200, json: { gateway: true, authenticated: true, user: { username: "ada" } } }
    : json(`${base}${at}`, { method, headers: { "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }).then((r) => ({ status: r.status, json: r.body })));
  const kept = importsKept({ memory, host: "cbase.example.org", request, jar }), refuse = (code, more) => { throw new Refusal(code, more); };
  const { actions } = createSignIns({
    refuse, Refusal, load: async () => {}, sound: () => {}, view: () => ({ userId: ADA, exists: false, entries: [] }), places: async () => projects(), emit: () => {}, reader: browser.reader, kept, device: async () => "Studio",
    now: Date.now, later: () => null, stop: () => {}, keepMs: 1e9, stands: () => true,
    ask: async (method, at, body) => { const r = await request(method, at, body); return r.status === 200 ? r.json : refuse(r.json?.code ?? "OLD_SERVER"); },
  });
  return { browser, jar, kept, runs: () => memory.account("cbase.example.org", ADA)?.imports ?? [], take: (place, ...chosen) => actions.signinTake({ browser: "chrome", profile: "Default", place, chosen }) };
}

test("(1)(2)(3) from the profile of another browser into the container, into the list, and out again", (t) => world(async ({ base, ws, w, workspace, project, kept, list, remove, ask }) => {
  const p1 = await project("one"), scope = { kind: "project", id: p1 }, a = app(t, base, () => [{ id: ws.id, name: "LI", projects: [{ id: p1, name: "one" }] }]);
  a.browser.write([{ host: ".example.com", name: "sid", value: "placeholder-1" }, { host: "www.example.com", name: "__Host-h", value: "placeholder-2" }, { host: "app.example.org", name: "session", value: "placeholder-3", expires: null }]);
  const r = await a.take(workspace, "example.com", "example.org", "nowhere.example");
  assert.deepEqual([r.done, r.over, r.results.map((x) => [x.site, x.state, x.waits, x.here])], [3, 0, [["example.com", "read", 0, "all"], ["example.org", "read", 0, "all"], ["nowhere.example", "empty", 0, null]]]);
  assert.deepEqual(kept(w), ["__Host-h=2", "session=3", "sid=1"]);
  const rows = await list(workspace);
  assert.deepEqual(rows.map(({ at, ...x }) => x), [{ site: "example.com", browser: "chrome", profile: "Default", profileLabel: "Ada", device: "Studio", cookies: 2, storage: 0 }, { site: "example.org", browser: "chrome", profile: "Default", profileLabel: "Ada", device: "Studio", cookies: 1, storage: 0 }]);
  const own = `ws:${ws.id}`, theirs = `proj:${p1}`;
  assert.deepEqual(a.jar.lies(), [`${own} example.com`, `${own} example.org`, `${theirs} example.com`, `${theirs} example.org`].sort());
  // An import of the project makes the website its own: the next one for the workspace leaves its profile alone.
  await a.take(scope, "example.org");
  a.jar.order.length = 0;
  await a.take(workspace, "example.org");
  assert.deepEqual(a.jar.order, [["put", [own], "example.org"]]);

  await remove(workspace, "example.com"); // from a phone, say
  await a.kept.settle();
  assert.deepEqual(a.jar.lies(), [`${own} example.org`, `${theirs} example.org`].sort());
  store.deleteProject(ws.id, p1);
  assert.equal((await ask("GET", `imports?scope=project&id=${p1}`)).status, 404);
  await a.kept.settle();
  assert.deepEqual([a.jar.lies(), a.runs().map((x) => x.sites)], [[`${own} example.org`], [["example.org"]]]);
  await assert.rejects(a.take(scope, "example.com"), (e) => e.code === "SCOPE");
  assert.ok(!fs.readFileSync(path.join(a.browser.root, "device.json"), "utf8").includes("placeholder"));
}));
