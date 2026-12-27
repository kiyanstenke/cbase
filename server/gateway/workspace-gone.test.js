// A workspace is deleted (workspace-gone.js): what the gateway keeps for it goes too.
//   (1) its own place and those of its projects leave the entries, every other place stays; an entry left without a place is in the vault,
//       given to nobody, and its standing permission ends — where a place is left, the permission stays; devices learn of it (revision, accessRev)
//   (2) the public links to files of its chats and folders go, everybody else's stay
//   (3) what the container says counts only for a workspace a signed-in person asked to delete here, once, and only for this user
//   (4) through the real gateway: the request on its way in, the event on its way out
//   (6) what was wished for or allowed for it and its projects on the connected machines goes, on every machine of this user and on no other; the
//       machine hears it, and the container; a list somebody saw before does not bring it back
//   (5) an entry left without a place can be changed as it is; everything else needs a place
//   (7) the container hears at once which websites are a project's own now, and only if a place went
// Counter-tests, each seen red: `asked` not asked, or not taken off ⇒ (3); the projects left out, the permission kept ⇒ (1); `from` or the
// folders left out ⇒ (2); either line in index.js removed ⇒ (4); `dropGrants` not called, the projects left out, `rev` left as it is, `cut` or
// `changed` left out (hangs) ⇒ (6); `nowhere` always false, or always true, in vault-routes.js ⇒ (5); `placesChanged` always, or never; `ownedChanged` out
// of index.js ⇒ (7).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { RIPCORD_MS } from "../../server/backend/test/ripcord.mjs";
import { prepareSetup } from "./gateway-harness.mjs";
import { withGateway } from "./machine-bench.mjs";
import { openChannel, pairedMachine } from "./machine-device.mjs";
import { BACKEND_ROUTES } from "./vault-contract.js";
import { newDevice, passwordKeys } from "./vault-device.mjs";
import * as store from "./vault-store.js";
import * as users from "./users.js";
import { workspaceGone } from "./workspace-gone.js";

const SITE = "https://shop.example.com";
const W = "11111111-1111-4111-8111-111111111111", OTHER = "22222222-2222-4222-8222-222222222222";
const scope = (kind, id = "") => ({ kind, id });

function bench(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-gone-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  users.initUsers(root);
  const user = (username) => {
    const uid = users.createUser({ username, password: "correct-123" }).id;
    store.createVault(uid, { authHash: "x", wrap: { id: "w", keyGen: 1, wrap: "v1.", keyId: "k" }, proof: { hash: "h", salt: "s", kdfSalt: "", kdfIterations: 1 } });
    return uid;
  };
  const entry = (uid, id, scopes, standing = false) => {
    const r = store.putEntries(uid, [{ id, rev: 0, keyGen: 1, sites: [SITE], username: id, hasPassword: true, hasTotp: false, hasNote: false, cipher: "v1.", scopes, standing: standing ? { keyId: "k", sealed: "s", withTotp: false } : null }], "entry-added");
    assert.equal(r.code, undefined);
  };
  let n = 0;
  const link = (uid, source) => {
    const id = `link-${++n}`;
    users.publicLinkStore.create({ id, token: `token-${n}`, user_id: uid, source: JSON.stringify({ path: "a.md", ...source }), name: "a.md", created_at: n, expires_at: null });
    return id;
  };
  const told = [], gone = workspaceGone({ links: users.publicLinkStore, dropPlaces: store.dropPlaces, dropGrants: () => {}, placesChanged: (uid) => told.push(uid) });
  return { told, ada: user("ada"), bob: user("bob"), entry, link, gone, places: (uid) => Object.fromEntries(store.entriesFor(uid, SITE).map((e) => [e.id, e.scopes.map((s) => `${s.kind}:${s.id}`)])), links: (uid) => users.publicLinkStore.list(uid).map((r) => r.id).sort() };
}
const deleted = (over = {}) => ({ type: "workspace_deleted", workspaceId: W, projectIds: ["p1"], chatIds: ["c1"], folderIds: ["f1"], ...over });

test("(1) (2) places and links of the workspace go, everything else stays", (t) => {
  const b = bench(t);
  b.entry(b.ada, "its", [scope("workspace", W)], true);
  b.entry(b.ada, "its-project", [scope("project", "p1"), scope("project", "p2")], true);
  b.entry(b.ada, "elsewhere", [scope("workspace", OTHER), scope("all")], true);
  const before = Object.fromEntries(store.entriesFor(b.ada, SITE).map((e) => [e.id, e]));
  const chat = b.link(b.ada, { type: "output", chatId: "c1" }), from = b.link(b.ada, { type: "artifact", chatId: "c2", from: "c1" }), folder = b.link(b.ada, { type: "context", folderId: "f1" });
  const stays = [b.link(b.ada, { type: "output", chatId: "c2" }), b.link(b.ada, { type: "context", folderId: "f2" })];
  assert.deepEqual(b.links(b.ada), [chat, from, folder, ...stays].sort());
  b.gone.request(b.ada, "DELETE", `/api/workspaces/${W}`);
  b.gone.event(b.ada, deleted());
  assert.deepEqual(b.places(b.ada), { its: [], "its-project": ["project:p2"], elsewhere: [`workspace:${OTHER}`, "all:"].sort() });
  const after = Object.fromEntries(store.entriesFor(b.ada, SITE).map((e) => [e.id, e]));
  assert.deepEqual([after.its.standing, after["its-project"].standing, after.elsewhere.standing], [false, true, true]);
  assert.ok(after.its.accessRev > before.its.accessRev && after["its-project"].accessRev > before["its-project"].accessRev, "a device with the old list would bring the place back");
  assert.equal(after.elsewhere.accessRev, before.elsewhere.accessRev);
  assert.deepEqual(b.links(b.ada), [...stays].sort());
  // (6)
  assert.deepEqual(b.told, [b.ada]);
  b.gone.request(b.ada, "DELETE", `/api/workspaces/${W}`);
  b.gone.event(b.ada, deleted());
  assert.equal(b.told.length, 1, "no place went");
});

test("(3) a container's word counts only for what a person asked, once and for this user", (t) => {
  const b = bench(t);
  for (const uid of [b.ada, b.bob]) { b.entry(uid, "its", [scope("workspace", W)]); b.link(uid, { type: "output", chatId: "c1" }); }
  const untouched = () => assert.deepEqual([b.places(b.ada), b.links(b.ada).length], [{ its: [`workspace:${W}`] }, 1]);
  b.gone.event(b.ada, deleted());
  untouched();
  b.gone.request(b.bob, "DELETE", `/api/workspaces/${W}`); // somebody else
  for (const [method, at] of [["GET", `/api/workspaces/${W}`], ["DELETE", `/api/workspaces/${W}/projects/p1`], ["DELETE", `/api/workspaces/${OTHER}`]]) b.gone.request(b.ada, method, at);
  b.gone.event(b.ada, deleted());
  untouched();
  b.gone.request(b.ada, "DELETE", `/api/workspaces/${W}`);
  for (const odd of [null, {}, { type: "workspace_deleted" }, deleted({ type: "chat_meta" })]) b.gone.event(b.ada, odd);
  untouched();
  b.gone.event(b.ada, deleted({ projectIds: "p1", chatIds: [null, "c1"], folderIds: undefined }));
  assert.deepEqual([b.places(b.ada), b.links(b.ada)], [{ its: [] }, []]);
  store.setScopes(b.ada, "its", [scope("workspace", W)]);
  b.gone.event(b.ada, deleted());
  assert.deepEqual(b.places(b.ada), { its: [`workspace:${W}`] }, "one request, one deletion");
  assert.deepEqual([b.places(b.bob), b.links(b.bob).length], [{ its: [`workspace:${W}`] }, 1], "another user lost something");
});

test("(4) (5) (7) through the real gateway", async () => {
  const gw = await prepareSetup();
  const own = []; // the projects with a website of their own, as the container heard it last
  let heard = () => {};
  gw.echo.answer = (req, res) => {
    if (req.url === BACKEND_ROUTES.owned.path) {
      let text = "";
      req.on("data", (c) => { text += c; }).on("end", () => { own.push(JSON.parse(text).projects.map((p) => p.projectId)); res.writeHead(200, { "content-type": "application/json" }); res.end('{"ok":true}'); heard(); });
      return true;
    }
    if (req.method !== "DELETE" || !req.url.startsWith("/api/workspaces/")) return false;
    gw.echo.event(deleted({ workspaceId: req.url.split("/").pop() }));
    res.writeHead(200, { "content-type": "application/json" });
    res.end('{"ok":true}');
    return true;
  };
  try {
    const keys = await passwordKeys("anchor velvet cactus orbit tulip");
    gw.users.createUser({ username: "ada", proof: keys.proof, salt: keys.salt, iterations: keys.iterations });
    await gw.start();
    const d = newDevice(gw.base);
    await d.signIn("ada", "anchor velvet cactus orbit tulip");
    assert.equal((await d.createVault(keys)).status, 200);
    const { id } = await d.add({ password: "placeholder", scopes: [scope("workspace", W), scope("workspace", OTHER)] });
    await d.add({ password: "placeholder", username: "projects", scopes: [scope("project", "p1"), scope("project", "p2")] });
    assert.equal((await d.ask("GET", "/api/chats")).status, 200); // wakes the container and its event stream
    await gw.echo.waitForTruthy((e) => e.url === "/api/events");
    const hears = async (which) => { while (own.at(-1)?.join() !== which) await new Promise((r) => { heard = r; }); };
    await hears("p1,p2");
    const streams = () => gw.echo.seen.filter((e) => e.url === "/api/events").length, stood = streams();
    const places = async () => (await d.ask("GET", "/gw/vault")).json.entries.find((e) => e.id === id).scopes.map((s) => s.id);
    assert.deepEqual(await places(), [W, OTHER]);
    assert.equal((await d.ask("DELETE", `/api/workspaces/${W}`, { name: "Shop" })).status, 200);
    // Asks until it is gone; the emergency brake (no deadline) makes a red line of an event nobody heard.
    const since = Date.now();
    const down = async (n) => { while ((await places()).length > n) assert.ok(gw.alive() && Date.now() - since < RIPCORD_MS, `the place stayed\n${gw.log()}`); };
    await down(1);
    assert.deepEqual(await places(), [OTHER]);
    await hears("p2"); // (6)
    assert.equal(streams(), stood, "told only when the event stream was connected again, which tells everything anew");
    // (5) without a place it still can be changed; nobody else gets there.
    const put = async (at, over) => { const e = (await d.ask("GET", "/gw/vault")).json.entries.find((x) => x.id === at); return (await d.vault("PUT", `/gw/vault/entries/${at}`, { ...d.entryBody(at, { rev: e?.rev ?? 0, password: "placeholder-new", scopes: [], ...(e ? { accessRev: e.accessRev } : {}) }), ...over })).code; };
    const fresh = "33333333-3333-4333-8333-333333333333";
    assert.equal(await put(id), "BODY", "it has one");
    assert.equal((await d.ask("DELETE", `/api/workspaces/${OTHER}`, { name: "Other" })).status, 200);
    await down(0);
    assert.deepEqual([await put(id), await places()], [null, []]);
    assert.deepEqual([await put(id, { scopes: null }), await put(id, { username: "a\nb" }), await put(fresh)], ["BODY", "BODY", "BODY"]);
    assert.equal((await d.vault("PUT", `/gw/vault/entries/${id}/scopes`, { scopes: [] })).code, "BODY");
    assert.equal((await d.vault("POST", "/gw/vault/import", { entries: [{ id: fresh, ...d.entryBody(fresh, { scopes: [] }) }] })).code, "BODY");
  } finally { await gw.end(); }
});

test("(6) what was allowed for it on the machines goes with it, through the real gateway", () => withGateway(async ({ gw, as, other, known }) => {
  const listed = gw.echo.answer;
  gw.echo.answer = (req, res) => {
    if (req.method !== "DELETE" || !req.url.startsWith("/api/workspaces/")) return listed(req, res);
    gw.echo.event(deleted({ workspaceId: req.url.split("/").pop() }));
    res.writeHead(200, { "content-type": "application/json" });
    res.end('{"ok":true}');
    return true;
  };
  const wish = (kind, ref) => ({ kind, ref, name: ref });
  const its = [wish("workspace", W), wish("project", "p1")], stays = [wish("workspace", OTHER), wish("project", "p2")];
  const [one, two, his] = [await pairedMachine(gw, as), await pairedMachine(gw, as, { name: "Laptop" }), await pairedMachine(gw, other)];
  const put = (who, m, rev, grants) => who("PUT", `/gw/machines/${m.id}/grants`, { rev, grants });
  for (const [who, m, grants] of [[as, one, [...its, ...stays]], [as, two, stays], [other, his, its]]) assert.equal((await put(who, m, 1, grants)).status, 200);
  one.confirmed = (await one.session()).grants.map((g) => g.grant); // it has noted them: they count
  const of = async (who, m) => { const x = (await who("GET", "/gw/machines")).json.machines.find((y) => y.id === m.id); return [x.rev, x.grants.map((g) => g.ref).sort()]; };
  const refs = (list) => list.map((g) => g.ref).sort();
  const { token } = await one.session();
  const [seen, untouched, foreign] = [(await of(as, one))[0], await of(as, two), await of(other, his)];
  assert.equal((await as("GET", "/api/chats")).status, 200); // wakes the container and its event stream
  await gw.echo.waitForTruthy((e) => e.url === "/api/events");
  assert.equal((await as("DELETE", `/api/workspaces/${W}`, { name: "Shop" })).status, 200);
  await known.until((list) => list.some((m) => m.id === one.id && m.grants.length === stays.length));
  assert.deepEqual(await of(as, one), [seen + 1, refs(stays)]);
  assert.deepEqual([await of(as, two), await of(other, his)], [untouched, foreign], "another machine or another user lost something");
  assert.equal((await put(as, one, seen, [...its, ...stays])).json.code, "REV", "a page from before does not bring it back");
  assert.equal((await openChannel(gw, token)).status, 401, "its channel ended: only the next session says what holds");
  assert.deepEqual(refs((await one.session()).grants), refs(stays));
}));
