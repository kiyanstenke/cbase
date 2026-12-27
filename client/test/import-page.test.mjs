// The page "import" of the vault window for sign-ins: from the browser to the last screen (client/vault/page-signins.js, page-import.js), the page's own scripts in a DOM over the real gateway, with the
// container's routes by the contract and a profile the test makes itself (signins-bench.mjs). What the main process does is import-signins.test.mjs.
//
// The promises and what breaks them (each seen red; a sabotage named `edits` runs here, in memory, in the test that holds it):
//  (1) nothing is chosen for the person: no website, no place where none was named; banks, mail and sign-in services stand first and say what they are; the notice stands before the choice and once more before
//      the import, and only then the key is asked for. Sabotages: `chosen: new Set()` filled with everything; the notice out of summary ⇒ red (edits).
//  (2) "Refresh": a website the page of the server names counts only when this Mac says itself that it took it for this place; otherwise it is the first screen with nothing chosen, and the name does not even
//      show. Sabotage: `r.known` replaced by what was asked for ⇒ red (edits).
//      A profile that is gone is said, and no other one takes its place, a single one included. Sabotage: `&& !pick` out of browser ⇒ red (edits).
//  (3) refused by macOS is a screen of its own and never "signed in nowhere", and a browser without sign-ins is not refused; the reminder about Full Disk Access stands before and after as long as it is on.
//      Sabotages: BROWSER_DENIED out of names; `sources.fullDisk` out of finished ⇒ red (edits).
//  (4) at the end every chosen website has its line, those that did not get in too, with the reason; "Done" asks nothing. Sabotages: `rest` out;
//      `V.dirty = null` out of "Done" ⇒ red (edits).
//  (5) stopped in the middle, "Go on" goes on, and "Stop here" tells what is in; a refusal before the start stays on its screen. A session that ends in the middle, and
//      a sign-in the person closes, is such a stop: what is in is told, and another choice begins anew. Sabotages: `results` out of the refusal; `last` out of take ⇒ red (edits).
//  (6) no vault is needed; passwords do need one, and say so. Sabotage: the look at `V.state.exists` out of importLogins ⇒ red (edits).
//  (7) no request of an agent takes a screen on which something is chosen or to be read. Sabotages: `keep(…)` out of where or websites; `V.reading` out of finished ⇒ red (edits).
//  (8) for a workspace it says what comes along, and how many projects run programs of their own. Sabotage: `own` out of placesView ⇒ red.
//
// Run:  node --test client/test/import-page.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { cookieDb } from "./import-bench.mjs";
import { container, desk, signedIn } from "./signins-bench.mjs";
import { OLD, ready, REQUEST } from "./vault-bench.mjs";
import { withPage } from "./vault-page-bench.mjs";

const COOKIES = [{ host: ".example.com", name: "sid" }, { host: "www.example.net", name: "net" }, { host: "app.example.org", name: "org" }, { host: "my-bank.example", name: "money" }, { host: ".google.com", name: "g" }];
const P1 = { kind: "project", id: "p1" }, W1 = { kind: "workspace", id: "w1" };
const at = (t, fn, more = {}) => withPage(async ({ gw, gate, mac, page }) => {
  const c = container(gw), m = desk(t, mac, gw, more.cookies ?? COOKIES, more);
  await signedIn(m, OLD);
  await fn({ c, m, gate, open: (asked = {}, edits) => page(m, { page: "import", requestId: null, ...asked }, edits) });
});
const boxes = (p, kind) => [...p.document.querySelectorAll(`input[type=${kind}]`)];
const tick = (p, ...names) => { for (const n of names) { const l = [...p.document.querySelectorAll("label.row")].find((x) => x.textContent.includes(n)); assert.ok(l, `no row “${n}”`); l.querySelector("input").click(); } };
const chooseBrowser = async (p) => { await p.until(() => p.text().includes("Chrome"), "Chrome is not offered"); p.row("Chrome"); await p.sees("Sign-ins of Chrome"); };
const rows = (p) => [...p.document.querySelectorAll(".card.scroll .row")].map((r) => r.textContent);
const NOTICE = "are then signed in as you", ALONE = "A project with a sign-in of its own keeps every new one to itself, and a website may ask for it again, in the workspace or in the project.";

test("(1)(4)(6) from the browser to the end, without a vault: nothing chosen in advance, and the key last", (t) => at(t, async ({ c, m, open }) => {
  const p = await open();
  await p.sees("Import sign-ins");
  assert.ok(p.text().includes(NOTICE) && p.text().includes("database of the browser"));
  await chooseBrowser(p);
  assert.deepEqual(rows(p), ["google.comGoogle ties its sign-ins to this Mac: elsewhere they may end after a short time.Signs you in elsewhere", "my-bank.exampleBank", "example.com", "example.net", "example.org"]);
  assert.deepEqual([boxes(p, "checkbox").filter((x) => x.checked).length, p.button("Continue").disabled], [0, true], "something is chosen in advance");
  tick(p, "example.com", "example.net", "example.org");
  tick(p, "example.org");
  p.press("Continue with 2");
  await p.sees("For which agents?");
  await p.sees("Storefront");
  assert.deepEqual([boxes(p, "radio").filter((x) => x.checked).length, p.button("Continue").disabled], [0, true], "a place is chosen in advance");
  tick(p, "Storefront");
  p.press("Continue");
  await p.sees("Webshop / Storefront");
  assert.ok(p.text().includes(NOTICE) && p.text().includes("Choose “Allow”"));
  assert.ok(p.text().includes(ALONE), "for a project it says what else that changes");
  assert.equal(m.browser.asked.length, 0, "the key of the browser was asked for before the last look");
  p.press("Import 2");
  await p.sees("Import done");
  assert.deepEqual([rows(p), c.got.map((g) => [g.scope, g.site]), m.jar.lies()], [["example.comtaken over", "example.nettaken over"], [[P1, "example.com"], [P1, "example.net"]], ["proj:p1 example.com", "proj:p1 example.net"]]);
  p.press("Done");
  assert.deepEqual([p.closed, p.asked], [1, 0]);
}));

test("(1) seen red: everything ticked, and no notice before the import", (t) => at(t, async ({ open }) => {
  const p = await open({ place: P1 }, { "page-signins.js": [["chosen: new Set() }", "chosen: new Set(r.sites.map((s) => s.site)) }"], ["V.ownRule(), notice(),", "V.ownRule(),"]] });
  await chooseBrowser(p);
  assert.equal(boxes(p, "checkbox").filter((x) => x.checked).length, 5);
  p.press("Continue with 5");
  await p.sees("Storefront");
  p.press("Continue");
  await p.sees("Choose “Allow”");
  assert.ok(!p.text().includes(NOTICE));
}));

test("(2) “Refresh”: known to this Mac it leads to the last look, unknown to the start, with nothing chosen", (t) => at(t, async ({ c, m, open }) => {
  const unknown = await open({ place: P1, site: "example.com" });
  await unknown.sees("This Mac did not import this website for this place");
  assert.ok(!unknown.text().includes("example.com"), "the page of the server puts words into this window");
  await chooseBrowser(unknown);
  assert.equal(boxes(unknown, "checkbox").filter((x) => x.checked).length, 0);
  await m.do("signinTake", { browser: "chrome", profile: "Default", place: P1, chosen: ["example.com"] });
  const p = await open({ place: P1, site: "example.com" });
  await p.sees("Webshop / Storefront");
  assert.deepEqual([rows(p), p.has("Import 1"), p.text().includes(NOTICE), m.browser.asked.length], [["example.com"], true, true, 1]);
  p.press("Import 1");
  await p.sees("Import done");
  assert.equal(c.got.length, 2);
  const other = await open({ place: W1, site: "example.com" });
  await other.sees("This Mac did not import this website for this place");
  // The sabotage: whatever the page of the server says is taken for known.
  const fooled = await open({ place: W1, site: "my-bank.example" }, { "page-signins.js": [["if (!r.ok || !r.known) {", "r.known ??= { site, tied: false, browser: { id: \"chrome\", name: \"Chrome\" }, profile: { id: \"Default\", label: \"Ada\" } };\n    if (!r.ok || !r.known) {"]] });
  await fooled.sees("Import 1");
  assert.deepEqual(rows(fooled), ["my-bank.example"]);
}));

test("(2) “Refresh” of a profile that is gone: said, and the other one is not taken for it", (t) => at(t, async ({ c, m, open }) => {
  cookieDb(path.join(m.browser.folder, "Profile 1", "Cookies"), [{ host: ".example.com", name: "work" }]);
  await m.do("signinTake", { browser: "chrome", profile: "Profile 1", place: P1, chosen: ["example.com"] });
  const asked = { place: P1, site: "example.com" }, there = await open(asked);
  await there.sees("Chrome, Work");
  fs.writeFileSync(path.join(m.browser.folder, "Local State"), JSON.stringify({ profile: { info_cache: { Default: { name: "Private", active_time: 1 } } } }));
  const p = await open(asked);
  await p.sees("This came from the profile “Work”, and that one is no longer there.");
  assert.ok(!p.has("Import 1"));
  p.row("Private");
  await p.sees("Chrome, Private");
  assert.equal(c.got.length, 1);
  const without = await open(asked, { "page-import.js": [["=== 1 && !pick)", "=== 1)"]] });
  await without.sees("Import 1");
}, { browser: { profiles: { Default: { name: "Private", active_time: 1 }, "Profile 1": { name: "Work", active_time: 2 } } } }));

test("(3) refused by macOS is a screen of its own; a profile without sign-ins is none", (t) => at(t, async ({ m, open }) => {
  const shut = fs.readdirSync(m.browser.profile).map((f) => `${m.browser.profile}/${f}`), p = await open({ place: P1 });
  fs.chmodSync(m.browser.folder, 0);
  await p.until(() => p.text().includes("Chrome"), "Chrome is not offered");
  p.row("Chrome");
  await p.sees("macOS does not let cbase read the data of Chrome.");
  assert.ok(!p.text().includes("signed in nowhere") && p.has("Try again") && p.has("Use a file instead"));
  fs.chmodSync(m.browser.folder, 0o700);
  p.press("Try again");
  await p.sees("Sign-ins of Chrome");
  p.press("‹ Back");
  await p.until(() => p.text().includes("Chrome"), "Chrome is not offered");
  for (const f of shut) fs.rmSync(f, { recursive: true });
  p.row("Chrome");
  await p.sees("signed in nowhere in this profile");
  assert.ok(!p.text().includes("macOS does not let"));
}));

test("(3) refused only at the cookies: the same screen, and the sentence of the sabotage is another one", (t) => at(t, async ({ m, open }) => {
  const names = m.browser.reader.websites;
  let denied = true;
  m.browser.reader.websites = async (o) => { if (!denied) return names(o); denied = false; fs.chmodSync(m.browser.folder, 0); const { ImportFault } = await import("../import/browsers.js"); throw new ImportFault("DENIED"); };
  for (const [edits, says] of [[undefined, "macOS does not let cbase read the data of Chrome."], [{ "page-signins.js": [["r.code === \"BROWSER_DENIED\"", "r.code === \"X\""]] }, "macOS did not let cbase read the data of the browser."]]) {
    denied = true;
    const p = await open({ place: P1 }, edits);
    await p.until(() => p.text().includes("Chrome"), "Chrome is not offered");
    p.row("Chrome");
    await p.sees(says);
    fs.chmodSync(m.browser.folder, 0o700);
  }
}));

test("(3)(4) the last screen: every website with what became of it, and the reminder while Full Disk Access is on", (t) => at(t, async ({ c, m, open }) => {
  m.browser.reader.fullDisk = async () => true;
  c.refuse = (what, body) => (what === "POST part" && body.site === "my-bank.example" ? [403, { code: "EXCLUDED" }] : null);
  c.say["example.net"] = { cookies: { set: 1, refused: 2 }, waits: 1, over: 4 };
  const run = async (edits) => {
    const p = await open({ place: P1 }, edits);
    await p.sees("cbase has Full Disk Access");
    await chooseBrowser(p);
    tick(p, "my-bank.example", "example.net", "google.com");
    p.press("Continue with 3");
    await p.until(() => !p.button("Continue").disabled, "the place it was opened from is not chosen");
    p.press("Continue");
    await p.sees("Import 3");
    p.press("Import 3");
    await p.sees("Import done");
    return p;
  };
  const p = await run();
  assert.deepEqual(rows(p), ["google.comtaken over", "my-bank.exampleaccount of an AI provider: sign in to it in cbase itself", "example.netpartly taken over: cookies that cannot be read or were refused: 2"]);
  for (const text of ["2 of 3 websites were taken over.", "cbase has Full Disk Access", "Google ties its sign-ins to this Mac", "as soon as it is done", "than a browser holds"]) assert.ok(p.text().includes(text), text);
  assert.equal(p.leaving(), true, "what did not get in stands nowhere else");
  p.press("Done");
  assert.deepEqual([p.closed, p.asked], [1, 0], "pressed, it was read");
  const without = await run({ "page-signins.js": [["sources.fullDisk === true && reminder(), ", ""]] });
  assert.ok(!without.text().includes("cbase has Full Disk Access"));
}));

test("(4) everything was taken over, but for what this app's browser cannot keep: “Done” is done", (t) => at(t, async ({ m, open }) => {
  m.jar.out = 1;
  for (const [edits, end] of [[undefined, [1, 0]], [{ "page-signins.js": [["V.dirty = null; at.leave();", "at.leave();"], ["taken.some((r) => r.state === \"partial\");", "taken.some((r) => r.here !== \"all\");"]] }, [0, 1]]]) {
    const p = await open({ place: P1 }, edits);
    await chooseBrowser(p);
    tick(p, "example.com");
    p.press("Continue with 1");
    await p.until(() => !p.button("Continue").disabled, "no place");
    p.press("Continue");
    await p.sees("Import 1");
    p.press("Import 1");
    await p.sees("The browser of this app cannot keep everything");
    assert.equal(p.leaving(), end[1] === 1, "the note about this app's browser is no loss");
    p.press("Done");
    assert.deepEqual([p.closed, p.asked], end);
  }
}));

test("(4)(5) stopped in the middle: on with the rest, or the end with what is in; before the start the refusal stays where it is", (t) => at(t, async ({ c, open }) => {
  let shut = "POST import";
  c.refuse = (what, body) => (what === shut && (what !== "POST part" || body.site === "example.net") ? [503, { code: "STOCK" }] : null);
  const run = async (edits) => {
    const p = await open({ place: P1 }, edits);
    await chooseBrowser(p);
    tick(p, "example.com", "example.net", "example.org");
    p.press("Continue with 3");
    await p.until(() => !p.button("Continue").disabled, "no place");
    p.press("Continue");
    await p.sees("Import 3");
    p.press("Import 3");
    return p;
  };
  const p = await run();
  await p.sees("cannot be opened right now");
  assert.ok(p.has("Import 3"), "the choice is gone");
  shut = "POST part";
  await p.again("Import 3");
  await p.sees("Import stopped");
  assert.ok(p.text().includes("1 of 3 websites"));
  await p.again("Go on");
  await p.idle();
  assert.ok(p.text().includes("Import stopped"));
  shut = "";
  await p.again("Go on");
  await p.sees("Import done");
  assert.deepEqual(rows(p).map((r) => r.replace("taken over", "")), ["example.com", "example.net", "example.org"]);
  shut = "POST part";
  for (const [edits, rest] of [[undefined, ["example.netnot taken over", "example.orgnot taken over"]], [{ "page-signins.js": [["...rest.map((s) => [s.site, t(\"not taken over\")])", ""]] }, []]]) {
    const q = await run(edits);
    await q.sees("Import stopped");
    q.press("Stop here");
    await q.sees("1 of 3 websites were taken over.");
    assert.deepEqual(rows(q), ["example.comtaken over", ...rest]);
  }
}));

test("(5) the session ends in the middle and the sign-in is closed: stopped, with what is in, and another choice begins anew", (t) => at(t, async ({ c, m, open }) => {
  const { cookie } = m;
  let ends = true;
  c.refuse = (what, body) => { if (what !== "POST part" || body.site !== "example.net" || !ends) return null; ends = false; m.cookie = ""; return [401, { code: "AUTH" }]; };
  const run = async (edits) => {
    const p = await open({ place: P1 }, edits);
    await chooseBrowser(p);
    tick(p, "example.com", "example.net");
    p.press("Continue with 2");
    await p.until(() => !p.button("Continue").disabled, "no place");
    p.press("Continue");
    await p.sees("Import 2");
    p.press("Import 2");
    await p.until(() => p.sheet(), "no sign-in");
    p.press("Cancel");
    await p.idle();
    m.cookie = cookie;
    return p;
  };
  const p = await run();
  assert.ok(p.text().includes("Import stopped") && p.text().includes("1 of 2 websites"), p.text().slice(0, 200));
  p.press("Stop here");
  await p.sees("1 of 2 websites were taken over.");
  assert.deepEqual(rows(p), ["example.comtaken over", "example.netnot taken over"]);
  // The page of before, which fell back to the last look. Whatever a page makes of it: what goes out is what was chosen last.
  ends = true;
  const q = await run({ "page-signins.js": [["last = one; return one;", "return one;"]] });
  assert.ok(!q.text().includes("Import stopped"));
  q.press("‹ Back");
  await q.sees("For which agents?");
  q.press("‹ Back");
  await q.sees("Sign-ins of Chrome");
  tick(q, "example.com", "example.net", "example.org");
  q.press("Continue with 1");
  await q.sees("For which agents?");
  tick(q, "Office");
  q.press("Continue");
  await q.sees("Import 1");
  c.got.length = 0;
  q.press("Import 1");
  await q.sees("Import done");
  assert.deepEqual([rows(q), c.got.map((g) => [g.scope.id, g.site])], [["example.orgtaken over"], [["w2", "example.org"]]]);
}));

test("(6) passwords go into the vault: without one that is said, and it can be set up from there", (t) => at(t, async ({ m, open }) => {
  const p = await open({ place: P1 });
  await p.sees("From which browser?");
  p.press("Passwords");
  await p.sees("Passwords go into your vault.");
  p.press("Set up the vault");
  await p.sees("vault");
  m.cookie = "";
  await ready(m);
  const q = await open({ place: P1 });
  await q.sees("From which browser?");
  q.press("Passwords");
  await q.sees("Choose a file…");
  q.press("Sign-ins");
  await q.sees("From which browser?");
}));

test("(7) a request of an agent waits beside a choice, and beside the last screen", (t) => at(t, async ({ gate, open }) => {
  gate.wait(1);
  const p = await open({ place: P1 }), asks = () => p.event("open", { page: "confirm", requestId: REQUEST(1) }), waits = () => p.notice().includes("An agent waits for you");
  await chooseBrowser(p);
  tick(p, "example.com");
  asks();
  assert.ok(waits(), "it took the screen with the choice");
  p.press("Continue with 1");
  await p.until(() => !p.button("Continue").disabled, "no place");
  asks();
  p.press("Continue");
  await p.sees("Import 1");
  asks();
  assert.ok(p.has("Import 1") && waits());
  p.press("Import 1");
  await p.sees("Import done");
  asks();
  await p.idle();
  assert.ok(p.text().includes("Import done") && waits(), "it took the last screen");
  for (const [edits, till] of [[["    keep(() => chosen.size > 0);\n", ""], "Sign-ins of Chrome"], [["    V.whenNamed(list, draw);", "    V.dirty = null;\n    V.whenNamed(list, draw);"], "For which agents?"]]) {
    const q = await open({ place: P1 }, { "page-signins.js": [edits] });
    await chooseBrowser(q);
    tick(q, "example.com");
    if (till === "For which agents?") { q.press("Continue with 1"); await q.sees(till); }
    q.event("open", { page: "confirm", requestId: REQUEST(1) });
    await q.idle();
    assert.ok(!q.text().includes(till), "the sabotage changes nothing");
  }
}));

test("(8) a workspace brings its projects along, and says how many run programs of their own", (t) => at(t, async ({ c, open }) => {
  c.projects = [{ id: "p1", name: "Storefront", instance: { converted: true } }, { id: "p2", name: "Blog", instance: { converted: false } }, { id: "p3", name: "Wiki" }];
  const p = await open({ place: W1 });
  await chooseBrowser(p);
  tick(p, "example.com");
  p.press("Continue with 1");
  await p.sees("One of them works in a container of its own");
  tick(p, "Blog");
  assert.ok(!p.text().includes("container of its own"), "said of a project");
  tick(p, "Webshop");
  p.press("Continue");
  await p.sees("One of them works in a container of its own");
}));

test("(1) more than a run takes: said, and no way on", (t) => at(t, async ({ open }) => {
  const p = await open({ place: P1 });
  await chooseBrowser(p);
  for (const b of boxes(p, "checkbox").slice(1)) b.click();
  assert.equal(p.button("Continue with 200").disabled, false);
  boxes(p, "checkbox")[0].click();
  assert.ok(p.text().includes("At most 200 websites at once.") && p.button("Continue with 201").disabled);
}, { cookies: Array.from({ length: 201 }, (_, i) => ({ host: `n${i}.example`, name: "a" })) }));
