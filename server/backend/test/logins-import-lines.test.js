// What an import does to the Local Storage of the browsers around it, and what of it a browser can hold (electron/server/logins/{import,session,site-data,browser-steps,rules}.js). The real server and its
// databases; the browsers are played, but their Local Storage lies in their profile (login-browser.mjs FiledBrowser), so it goes from one to the next as it does with real ones.
//   (1) what a person imports into a project never gets to the workspace: not after it was removed under an agent, nor from an address nobody knew of. And from the import on nothing of the workspace's comes in
//   (2) a browser that was open goes on with the line of the project: what the website renews there is what the next one has. Not if another one has already given back something newer, nor with a sign-in of
//       the workspace still in it
//   (3) an import into the workspace leaves a project's own website alone, also when a further one follows
//   (4) an import while a browser starts: it has it when it is ready, an agent's too, and it is not done once more at the next start. The same between the profile and the browser
//   (5) more cookies than a browser holds: no website loses all of its own, those of a sign-in go last, and the answer, the list and the log say how many are left out
//   (6) taken out: no profile of a chat at rest has it any more, whosever line it is on; the stocks give the others back. One whose line is not that of its place gives up what it has when it ends
//
// Sabotages, each seen red: lineNow left out of write() ⇒ (1); moveOver left out, without its question for the folder, or for the project's own websites ⇒ (2); the filter for `owned` out of storage() ⇒ (3); the body
// of start() beside the queue, renew() left out at its end, the project's line not asked there ⇒ (4); `share` left out of fillOf, `httpOnly` out of it, `over` always 0, the log line ⇒ (5); giveUpAtRest left out, with the
// line of the workspace alone, without its question who is in it, giveBack that leaves a profile of another line as it is, or one that is behind ⇒ (6).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DIRS } from "../electron/server/app-state.js";
import { siteDataDir, workspaceProfiles } from "../electron/server/logins/forget.js";
import { FILL_MAX, fillOf } from "../electron/server/logins/rules.js";
import { readAllLogins, takeOwned } from "../electron/server/logins/session.js";
import * as stock from "../electron/server/logins/stock.js";
import { FiledBrowser, cookie, localStorageFile } from "./login-browser.mjs";
import { LS, world } from "./login-import-world.mjs";

const filed = { browserOn: (profile) => new FiledBrowser(profile), stocks: (workspaceId) => [workspaceProfiles(workspaceId)[1]] };
const TOKEN = (v) => ({ token: `placeholder-${v}` }), COM = "https://example.com", APP = "https://app.example.com", ORG = "https://example.org";
const account = (v) => ({ cookies: [cookie("sid", v)], storage: [LS("example.com", v)] });
/** What the next browser of `who` has in its Local Storage. */
const nextOf = async (start, who = null) => { const b = await start(who), ls = { ...b.ls }; await b.end(); return ls; };
const onDisk = (profile) => { try { return fs.readFileSync(localStorageFile(profile), "utf8"); } catch { return ""; } };

test("(1) what is a project's stays there", () => world(async ({ project, start, bring, remove }) => {
  const p = await project("one"), q = await project("two"), scope = { kind: "project", id: p }, b = await start(p);
  await bring(scope, account("project"));
  assert.deepEqual(b.ls, { [COM]: TOKEN("project") }, "starting point: the open one has it");
  b.logins.free = () => false; // an agent begins
  assert.deepEqual(await remove(scope), { ok: true, live: 0, waits: 1 });
  await b.end();
  assert.deepEqual([await nextOf(start), await nextOf(start, q)], [{}, {}], "removed under an agent: its account is in the workspace");

  const r = await project("three"), third = { kind: "project", id: r }, c = await start(r);
  await bring(third, account("project"));
  c.ls[APP] = TOKEN("project"); // the page itself wrote there, and no cookie says so
  assert.equal((await remove(third)).live, 1);
  await c.end();
  assert.deepEqual([await nextOf(start), await nextOf(start, q)], [{}, {}], "an address nobody knew of");

  // The other way: its first browser begins long after the import.
  const s = await project("four"), fourth = { kind: "project", id: s };
  await bring(fourth, account("project"));
  assert.ok(fs.existsSync(siteDataDir(s)));
  const w = await start();
  w.ls[APP] = TOKEN("workspace");
  await w.end();
  assert.deepEqual([await nextOf(start, s), await nextOf(start, q)], [{ [COM]: TOKEN("project") }, { [APP]: TOKEN("workspace") }]);
}, filed));

test("(2) the browser that was open goes on with the project's line", () => world(async ({ project, workspace, start, bring }) => {
  const p = await project("one"), scope = { kind: "project", id: p }, a = await start(p), busy = await start(p);
  busy.logins.free = () => false;
  await bring(scope, account("imported"));
  a.ls[COM] = TOKEN("renewed"); a.put(cookie("sid", "renewed"));
  await a.end();
  const b = await start(p);
  assert.deepEqual([b.has(), b.ls], [["sid=renewed"], { [COM]: TOKEN("renewed") }], "the cookie is the renewed one and the token is not");
  await b.end();
  // The other one gets it only now, as it was brought: the newer one has been given back meanwhile.
  busy.logins.free = () => true;
  await readAllLogins();
  assert.deepEqual(busy.ls, { [COM]: TOKEN("imported") });
  await busy.end();
  assert.deepEqual(await nextOf(start, p), { [COM]: TOKEN("renewed") }, "an older one wrote over it");

  // Another website became the project's own while the workspace's sign-in was in the browser.
  await bring(workspace, { cookies: [cookie("org", "shared", { domain: ".example.org" })], storage: [LS("example.org", "shared")] }, "example.org");
  const q = await project("two"), c = await start(q);
  assert.deepEqual(c.ls, { [ORG]: TOKEN("shared") });
  takeOwned([{ projectId: q, names: ["example.org"] }]);
  await bring({ kind: "project", id: q }, account("imported"));
  assert.deepEqual(c.ls, { [ORG]: TOKEN("shared"), [COM]: TOKEN("imported") }, "starting point");
  await c.end();
  assert.deepEqual(await nextOf(start, q), { [COM]: TOKEN("imported") }, "the workspace's account came into the project");
}, filed));

test("(3) an import into the workspace, and a project with its own", () => world(async ({ project, workspace, start, bring }) => {
  const p = await project("one"), q = await project("two"), b = await start(p), shared = await start(q), late = await start(p);
  late.logins.free = () => false; // stays on the line it began on
  await bring({ kind: "project", id: p }, account("project"));
  late.logins.free = () => true;
  await start(p).then((x) => x.end()); // somebody has given back
  await readAllLogins();
  assert.deepEqual([late.logins.line, late.ls], [`ws:${workspace.id}`, { [COM]: TOKEN("project") }], "starting point");
  await bring(workspace, account("workspace"));
  await bring(workspace, { cookies: [cookie("net", "all", { domain: ".example.net" })], storage: [LS("example.net", "all")] }, "example.net");
  for (const x of [b, late]) assert.deepEqual([x.has(), x.ls], [["net=all", "sid=project"], { [COM]: TOKEN("project"), "https://example.net": TOKEN("all") }], "the cookies of one account and the storage of another");
  assert.deepEqual([shared.has(), shared.ls[COM]], [["net=all", "sid=workspace"], TOKEN("workspace")]);
  for (const x of [b, late, shared]) await x.end();
}, filed));

test("(4) an import while a browser starts", () => world(async ({ w, project, workspace, prepared, start, bring, remove }) => {
  for (const agents of [false, true]) {
    await bring(workspace, { cookies: [cookie("org", "one", { domain: ".example.org" })], storage: [LS("example.org")] }, "example.org");
    const b = await prepared();
    let reached, go, once = false;
    const there = new Promise((r) => { reached = r; }), on = new Promise((r) => { go = r; });
    b.gate = (method) => { if (method !== "Page.navigate" || once) return null; once = true; reached(); return on; }; // it writes the first website
    if (agents) b.logins.free = () => false;
    const started = b.begin();
    await there;
    const coming = bring(workspace, account("imported"));
    while (!b.logins.due.size && !b.ls[COM]) await new Promise(setImmediate); // it has heard of it
    go();
    await started;
    const ready = [b.has(), b.ls];
    await coming;
    if (agents) assert.deepEqual(ready, [["org=one", "sid=imported"], { [ORG]: TOKEN("one"), [COM]: TOKEN("imported") }], "the agent begins without it");
    assert.deepEqual([b.ls[COM], stock.profileOf(b.profile).chore, b.logins.due.size], [TOKEN("imported"), stock.lastChore(w), 0]);
    b.ls[COM] = TOKEN("renewed");
    await b.end();
    const again = await start(null, { profile: b.profile });
    assert.deepEqual(again.ls[COM], TOKEN("renewed"), "it was done once more");
    await again.end();
    await remove(workspace);
  }
  // Its profile was made ready for the workspace's line, and before the browser is there the project gets one of its own.
  const x = await start();
  x.ls[COM] = TOKEN("workspace");
  await x.end();
  const p = await project("one"), scope = { kind: "project", id: p }, b = await prepared(p);
  await bring(scope, account("project"));
  await b.begin();
  assert.deepEqual([b.has(), b.ls[COM]], [["org=one", "sid=project"], TOKEN("project")]);
  b.ls[COM] = TOKEN("renewed");
  await b.end();
  assert.deepEqual((await nextOf(start, p))[COM], TOKEN("renewed"));
}, filed));

test("(5) more than a browser holds", async (t) => {
  const warned = t.mock.method(console, "warn", () => {}), lines = () => warned.mock.calls.map((c) => c.arguments.join(" ")).filter((l) => l.includes("[logins]"));
  await world(async ({ ws, workspace, project, start, bring, ask }) => {
    const p = await project("one"), site = (i) => `site${i}.example`, EACH = 25, WEBSITES = 110;
    assert.ok(EACH * WEBSITES > FILL_MAX);
    const before = await bring(workspace, { cookies: [cookie("sid", "first", { httpOnly: true })] });
    assert.equal(before.over, 0);
    let last;
    for (let i = 0; i < WEBSITES; i++) last = await bring(workspace, { cookies: Array.from({ length: EACH }, (_, k) => cookie(`c${k}`, "x", { domain: `.${site(i)}`, httpOnly: k === 7 })) }, site(i));
    const over = EACH * WEBSITES + 1 - FILL_MAX;
    assert.deepEqual([last.cookies, last.over], [{ set: EACH, refused: 0 }, over]);
    const told = async (kind, id) => (await ask("GET", `imports?scope=${kind}&id=${id}`)).body.over;
    assert.deepEqual([await told("workspace", ws.id), await told("project", p)], [over, over]);
    assert.deepEqual(lines(), []);
    const b = await start(), all = [...b.jar.values()], of = (i) => all.filter((c) => c.domain === `.${site(i)}`);
    assert.equal(all.length, FILL_MAX);
    assert.ok(all.some((c) => c.name === "sid"), "the oldest website is gone altogether");
    for (let i = 0; i < WEBSITES; i++) assert.ok(of(i).some((c) => c.httpOnly) && of(i).length >= Math.floor(FILL_MAX / WEBSITES) - 1, site(i));
    assert.deepEqual(lines(), [`[logins] a browser holds ${FILL_MAX} cookies, ${over} more are kept for its place and not put in`]);
    await b.end();
    // For a project with a website of its own, what it does not get does not count.
    const mine = await bring({ kind: "project", id: p }, { cookies: [cookie("own", "x", { domain: `.${site(3)}` })] }, site(3));
    assert.deepEqual([mine.over, await told("project", p)], [over - EACH + 1, over - EACH + 1]);
  });
  // One website with a great many leaves the others alone.
  const row = (name, domain, at) => ({ key: name, at, cookie: cookie(name, "x", { domain }) });
  const got = fillOf({ workspace: [...Array.from({ length: FILL_MAX * 2 }, (_, i) => row(`m${i}`, ".example.org", 9)), row("a", ".example.com", 1), row("b", ".example.com", 1)] }).map((c) => c.name);
  assert.deepEqual([got.length, got.includes("a"), got.includes("b"), got.at(-1)], [FILL_MAX, true, true, "m0"]);
});

test("(6) taken out, and the profiles at rest", () => world(async ({ w, project, workspace, start, prepared, bring, remove }) => {
  const own = await project("own"), scope = { kind: "project", id: own }, stocks = workspaceProfiles(workspace.id)[1];
  await bring(workspace, account("imported"));
  const chat = await start(), ofProject = await start(own);
  chat.ls[ORG] = TOKEN("stays");
  await ofProject.end(); await chat.end();
  // With a line of its own, another website: what was brought to the workspace is in there as well.
  await bring(scope, { cookies: [cookie("net", "own", { domain: ".example.net" })] }, "example.net");
  const onLine = await start(own), open = await start(), coming = await prepared(), toTheEnd = await start();
  toTheEnd.logins.free = () => false;
  await onLine.end();
  const tab = await start(own, { profile: path.join(DIRS.data, "browser-profiles", `proj-${own}`) });
  await tab.end();
  assert.equal(stock.profileOf(onLine.profile).line, `proj:${own}`);
  // A browser nobody here has started: its profile is in use.
  const strange = await start();
  await strange.end();
  const lock = path.join(strange.profile, "SingletonLock");
  fs.symlinkSync(`${os.hostname()}-${process.pid}`, lock);
  const all = [chat, ofProject, onLine, tab, strange];
  for (const x of all) assert.ok(onDisk(x.profile).includes("imported"), "starting point");
  assert.deepEqual(await remove(workspace), { ok: true, live: 1, waits: 1 });
  assert.deepEqual(all.map((x) => onDisk(x.profile).includes("imported")), [false, false, false, false, true]);
  assert.ok(onDisk(coming.profile).includes("imported"), "its browser is about to start: it clears it");
  fs.rmSync(lock);
  await coming.begin();
  assert.deepEqual([coming.ls, open.ls], [{ [ORG]: TOKEN("stays") }, { [ORG]: TOKEN("stays") }]);
  toTheEnd.ls[ORG] = TOKEN("later");
  await toTheEnd.end(); // an agent was in it
  assert.deepEqual([onDisk(toTheEnd.profile), onDisk(stocks).includes("later")], ["", true]);
  coming.ls[ORG] = TOKEN("stays");
  await open.end(); await coming.end();
  const again = await start(null, { profile: chat.profile });
  assert.deepEqual([again.ls, again.logins.line], [{ [ORG]: TOKEN("stays") }, w], "it has the rest from the stock");
  await again.end();
  assert.ok(onDisk(stocks).includes("stays"));

  // A project's account in a profile that began on the workspace's line, and an agent was in it to the end.
  const q = await project("two"), late = await start(q);
  await bring({ kind: "project", id: q }, account("project"));
  await start(q).then((x) => x.end());
  late.ls[COM] = TOKEN("project");
  late.logins.free = () => false;
  await late.end();
  assert.equal(late.logins.line, `proj:${q}`, "it went over");
  const r = await project("three"), stays = await start(r);
  stays.logins.free = () => false;
  await bring({ kind: "project", id: r }, account("project"));
  stays.ls[COM] = TOKEN("byhand"); // somebody signs in there by hand
  stays.ls[ORG] = TOKEN("ofThree");
  await stays.end();
  assert.deepEqual([stays.logins.line, onDisk(stays.profile), stock.profileOf(stays.profile)], [`proj:${r}`, "", null], "it lies there until that chat starts a browser again");
  assert.ok(!onDisk(stocks).includes("ofThree") && !onDisk(stocks).includes("byhand"));
  const next = await start(r);
  assert.deepEqual(next.ls, { [COM]: TOKEN("project"), [ORG]: TOKEN("ofThree") }, "the project has the rest of it, and of the website what was imported");
  await next.end();
}, filed));
