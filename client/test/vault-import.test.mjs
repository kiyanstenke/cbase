// Logins from outside, into the vault of the desktop app: a file of another password manager and the passwords of another browser (client/vault/imports.js, page-import.js), over the
// real gateway (vault-bench.mjs), the page's own scripts in a DOM (vault-page-bench.mjs) and a profile the test makes itself (import-bench.mjs). How the file is read is
// vault-csv.test.mjs, how the browser is read import-read.test.mjs.
//
// The promises and what breaks them (each seen red):
//  (1) nothing readable leaves the main process: not to the server, not to the page. Sabotages: `secret` in shownRow; the plain secret beside `cipher` ⇒ red.
//  (2) nothing is chosen for the person, and nothing that is there is overwritten: what a login lacks is added, everything else becomes its own or stays out, and what does not get in is
//      named. Sabotages: `there.password !== secret.password` out of complete; `chosen` filled in `choose`; `leftOf` out of the last page ⇒ red.
//  (3) an answer that is lost, a refusal or a lock in the middle: the same order goes on where it stopped, and nothing is there twice. Sabotages: the look at what arrived out of
//      importRows; new ids per attempt ⇒ red.
//  (4) the values end with the page, the window, the account and after ten minutes by the clock, asleep or in the middle of a run; a dialog that outlives its page begins nothing. Sabotages:
//      `imports.drop()` out of restart; the comparison of the account out of mine(); the timer out; `imports.wake()` out of wake; `overdue()` out of the `finally` of importRows; `v.stands()` out of
//      begin; `!closed` out of `stands` ⇒ red.
//  (5) a standing permission nobody gave at this Mac gets no password by an import. Sabotage: the STANDING line answers "keep" ⇒ red.
//  (6) refused by macOS is a screen of its own: first the folder, then what Full Disk Access means, and the reminder after the import as long as it is on. Sabotages: the step "full-disk" drawn like
//      "choose"; BROWSER_DENIED as a plain sentence in names(); the reminder out of the last page ⇒ red.
//  (7) the key of the browser is asked for after the choice, and only when the vault is open. Sabotage: `v.key()` out of importValues ⇒ red.
//  (8) a file that cannot be read whole is not read at all, and columns or letters nobody can be sure of are asked about. Sabotage: `sure` taken for true ⇒ red.
//  (9) no request of an agent takes a screen away on which something was chosen, is left to do or to read, and closing asks where it would be lost. Sabotages: each `keep(…)` and `keepUnless(…)` out of
//      page-import.js; `file !== null` or `sources.fullDisk` out of `V.reading`; `V.reading` out of occupied; `count.isConnected` out of finished ⇒ red.
// (10) what the browser has and the vault does not get is named: an account of a provider, the own server, a login that is gone or another one by then; and one login in both lists of the browser
//      is told apart and named at the end. Sabotages: "account" and "server" as `return []` in loginRows; the comparison with `site` and `username` out of importValues; `row.note` out; `twins` out ⇒ red.
// (11) before the import it says where agents have to sign in again, for everything chosen together, by name or, above ten websites, by their number. Sabotages, run here in memory: the login
//      out of the picker; its `price()` out of `count`; a login that is there already counted; no number ⇒ red.
//
// Run:  node --test client/test/vault-import.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { mac as browserOf } from "./import-bench.mjs";
import { bench, claims, everywhere, ready, second, shop, SHOP, somebodyElse, WORDS } from "./vault-bench.mjs";
import { withPage } from "./vault-page-bench.mjs";
import { createImports } from "../vault/imports.js";
import { TYPED_MS } from "../vault/vault.js";

/** A Mac whose dialog answers with a file of this text; everything it told the page is in `told`. */
function desk(device, gw, name = "one", more = {}) {
  const box = { file: path.join(gw.tmp, `${name}.csv`), settings: 0, told: [] };
  const m = device(name, { openFile: async () => box.file, openSettings: () => { box.settings++; }, ...more });
  const { call } = m.vault;
  m.vault.call = async (...a) => { const r = await call(...a); box.told.push(r); return r; };
  m.csv = (text) => { fs.writeFileSync(box.file, text); return box; };
  m.box = box;
  return m;
}
const look = async (m, text) => { m.csv(text); assert.equal((await m.do("importFile")).step, "ready"); return m.do("importLook"); };
const at = (r, username) => { const l = r.rows.find((x) => x.username === username); assert.ok(l, username); return l.i; };
const secretsOf = async (m) => { const s = await m.do("state"), out = {}; for (const e of s.entries) out[`${e.username} ${e.sites.join(" ")}`] = (await m.do("reveal", { id: e.id, what: "password" })).password; return out; };

test("(1)(2) a file: seen without its passwords, taken as chosen, and nothing overwritten", () => bench(async ({ gw, mac: device }) => {
  const m = desk(device, gw);
  await ready(m);
  await m.do("save", shop({ username: "same", password: "placeholder-same" }));
  await m.do("save", shop({ username: "lacks", password: "placeholder-lacks" }));
  await m.do("save", shop({ username: "other", password: "placeholder-mine" }));
  const before = m.sent.length;
  const r = await look(m, [
    "url,username,password,note,otpauth,PIN", `${SHOP},same,placeholder-same,,,`, `${SHOP},lacks,placeholder-lacks,a note,GEZDGNBVGY3TQOJQ,`, `${SHOP},other,placeholder-theirs,,,`, `${SHOP},new,"placeholder,new",,,4711`,
    "http://nas.example.com:8080,nas,placeholder-nas,,,", ",nowhere,placeholder-nowhere,,,", `${SHOP},ignored,placeholder-ignored,,,`,
  ].join("\n"));
  assert.deepEqual(r.rows.map((l) => [l.row, l.username, l.state, l.adds, l.left.columns]), [[2, "same", "same", [], []], [3, "lacks", "lacks", ["code", "note"], []], [4, "other", "other", [], []], [5, "new", "new", [], ["PIN"]], [6, "nas", "new", [], []], [8, "ignored", "new", [], []]]);
  assert.deepEqual([r.skipped, r.room], [[{ row: 7, name: "", why: "no-website" }], 1_997]);
  assert.ok(m.sent.slice(before).every((x) => x.method === "GET"), "something was sent before anybody chose");
  const done = await m.do("importRows", { chosen: [at(r, "lacks"), at(r, "new"), at(r, "nas"), at(r, "other")], scopes: [{ kind: "project", id: "p1" }] });
  assert.deepEqual([done.done, done.of, done.left, done.over], [4, 4, [], []]);
  assert.deepEqual(m.events.filter(([e]) => e === "import").map(([, d]) => d), [{ done: 1, of: 4 }, { done: 4, of: 4 }]);
  const b = await second(device), s = await b.do("state");
  assert.deepEqual(await secretsOf(b), {
    [`same ${SHOP}`]: "placeholder-same", [`lacks ${SHOP}`]: "placeholder-lacks", [`other ${SHOP}`]: "placeholder-theirs", [`new ${SHOP}`]: "placeholder,new", "nas http://nas.example.com:8080": "placeholder-nas",
  });
  assert.equal(s.entries.filter((e) => e.username === "other").length, 2, "the login that was there is gone");
  const [lacks, fresh] = ["lacks", "new"].map((u) => s.entries.find((e) => e.username === u));
  assert.deepEqual([lacks.hasTotp, lacks.hasNote, lacks.scopes, fresh.scopes], [true, true, everywhere, [{ kind: "project", id: "p1" }]]);
  assert.equal((await b.do("reveal", { id: lacks.id, what: "note" })).note, "a note");
  for (const [where, text] of [["a request", JSON.stringify(m.sent)], ["the page", JSON.stringify([m.box.told, m.events])]]) for (const x of ["placeholder-lacks", "placeholder,new", "placeholder-nas", "placeholder-ignored", "GEZDGNBV", "a note", "4711"]) assert.ok(!text.includes(x), `${x} went to ${where}`);
  await m.no("DRAFT_GONE", "importRows", { chosen: [0], scopes: everywhere });
}));

test("(3) many rows: a lost answer, a refusal and a lock cost nothing, and nothing is there twice", () => bench(async ({ gw, mac: device }) => {
  const m = desk(device, gw);
  await ready(m);
  const text = (n) => ["url,username,password", ...Array.from({ length: n }, (_, i) => `https://s${i}.example.com,u${i},placeholder-${i}`)].join("\n");
  const r = await look(m, text(250)), order = { chosen: r.rows.map((l) => l.i), scopes: everywhere }, batches = () => m.sent.filter((x) => x.target === "/gw/vault/import").length;
  // The first batch arrives and its answer does not; the second one is refused by something in between; before the third the vault locks.
  let n = 0;
  m.lose = (method, target) => target === "/gw/vault/import" && ++n === 1;
  m.answer = (method, target) => (target === "/gw/vault/import" && batches() === 2 ? { status: 503, json: { code: "BUSY" } } : null);
  const stopped = await m.no("BUSY", "importRows", order);
  assert.deepEqual([stopped.done, stopped.of, (await m.do("state")).entries.length], [100, 250, 100]);
  await m.do("lock");
  await m.no("LOCKED", "importRows", order);
  await m.do("unlock", { password: WORDS });
  // This time the answer is lost and the state cannot be asked for either: nobody knows, until the order comes again.
  let gone = false;
  m.answer = (method, target) => (gone && method === "GET" ? { status: 0, json: null } : null);
  m.lose = (method, target) => { if (target === "/gw/vault/import" && !gone) { gone = true; return true; } return false; };
  assert.equal((await m.no("OFFLINE", "importRows", order)).done, 100);
  m.answer = m.lose = null;
  const sent = batches(), end = await m.do("importRows", order);
  assert.deepEqual([end.done, end.of, batches() - sent], [250, 250, 1], "a batch that had arrived was sent again");
  const s = await m.do("state");
  assert.deepEqual([s.entries.length, new Set(s.entries.map((e) => e.username)).size], [250, 250]);
}));

test("(4) the values of a file end with the page, the account and after ten minutes", () => bench(async ({ gw, root, mac: device }) => {
  const m = desk(device, gw), text = `url,username,password\n${SHOP},ada,placeholder-1`;
  await ready(m);
  const gone = async (what) => { await what(); await m.do("state"); if (!(await m.do("state")).open) await m.do("unlock", { password: WORDS }); await m.no("DRAFT_GONE", "importLook"); };
  await look(m, text);
  await gone(() => m.do("importDrop"));
  await look(m, text);
  await gone(() => m.vault.restart());
  await look(m, text);
  await gone(() => m.pass(TYPED_MS));
  // Asleep no timer runs: the clock counts, at waking up and with the next order at the latest.
  await look(m, text);
  await gone(() => { m.sleep(TYPED_MS); m.vault.wake(); m.sleep(-TYPED_MS); });
  await look(m, text);
  m.sleep(TYPED_MS);
  await m.no("DRAFT_GONE", "importLook");
  await m.do("unlock", { password: WORDS });
  await look(m, text);
  await somebodyElse(root, m);
  await m.no("DRAFT_GONE", "importRows", { chosen: [0], scopes: everywhere });
  assert.deepEqual((await m.do("state")).entries, []);
}));

test("(4) the ten minutes end in the middle of a run: it comes to its end, and what a refusal leaves of it goes", () => bench(async ({ gw, mac: device }) => {
  const m = desk(device, gw), text = ["url,username,password", ...Array.from({ length: 150 }, (_, i) => `https://s${i}.example.com,u${i},placeholder-${i}`)].join("\n");
  await ready(m);
  let batches = 0;
  // The timer alone, with a clock that stands a moment before the end, as a timer of Node can.
  m.answer = (method, target) => { if (target !== "/gw/vault/import") return null; if (++batches === 1) { m.pass(TYPED_MS); m.sleep(-1); } return batches === 2 ? { status: 503, json: { code: "BUSY" } } : null; };
  const r = await look(m, text), stopped = await m.call("importRows", { chosen: r.rows.map((l) => l.i), scopes: everywhere });
  assert.deepEqual([stopped.ok, stopped.done, stopped.of], [false, 100, 150]);
  await m.do("unlock", { password: WORDS });
  await m.no("DRAFT_GONE", "importRows", { chosen: [], scopes: everywhere });
  // Here every order looks at the clock first. That it goes by itself, also when no order ever comes, shows without the vault around it.
  class Refusal extends Error { constructor(code) { super(code); this.code = code; } }
  const refuse = (code) => { throw new Refusal(code); }, timers = [], lent = { userId: "u1", keyGen: 1, entries: [] };
  const { actions } = createImports({
    refuse, Refusal, reader: null, view: () => lent, key: () => Buffer.alloc(32, 7), settled() {}, async load() {}, async ask() { timers.at(-1)(); refuse("BUSY"); }, emit() {}, openFile: async () => m.box.file, now: () => 0, later: (fn) => timers.push(fn), stop() {}, keepMs: 1, stands: () => true,
  });
  await actions.importFile();
  await actions.importLook();
  await assert.rejects(actions.importRows({ chosen: [0], scopes: everywhere }), { code: "BUSY" });
  await assert.rejects(actions.importLook(), { code: "DRAFT_GONE" }, "what was left of the run is kept");
}));

test("(4) a dialog or a question that outlives its page brings nothing back", (t) => bench(async ({ gw, mac: device }) => {
  const b = browserOf(t), order = { browser: "chrome", profile: "Default", chosen: [{ id: "0.1", site: SHOP, username: "ada" }] };
  b.logins([{}]);
  for (const [name, action, args] of [["file", "importFile", {}], ["browser", "importValues", order]]) for (const end of ["restart", "close"]) {
    let here, go;
    const comes = new Promise((r) => { here = r; }), answered = new Promise((r) => { go = r; }), wait = async (v) => { here(); await answered; return v(); };
    const m = desk(device, gw, `${name}-${end}`, { reader: { ...b.reader, passwords: (q) => wait(() => b.reader.passwords(q)) }, openFile: () => wait(() => m.box.file) });
    if (name === "file" && end === "restart") await ready(m);
    else { await m.do("signIn", { username: "ada", password: WORDS }); await m.do("state"); await m.do("unlock", { password: WORDS }); }
    m.csv(`url,username,password\n${SHOP},ada,placeholder-1`);
    const asked = m.call(action, args);
    await comes;
    m.vault[end]();
    const timers = m.open;
    go();
    const r = await asked;
    assert.deepEqual([r.ok, r.code, m.open], [false, "CANCELLED", timers], `${action} after ${end}`);
    if (end === "restart") { await m.do("unlock", { password: WORDS }); await m.no("DRAFT_GONE", "importLook"); }
  }
}));

test("(2)(5) a login that changed meanwhile, and a permission this Mac knows nothing of, stay as they are and are named", () => bench(async ({ gw, mac: device }) => {
  const m = desk(device, gw);
  await ready(m);
  const { id: claimed } = await m.do("save", shop({ username: "claimed", password: "placeholder-claimed" })), { id: moved } = await m.do("save", shop({ username: "moved", password: "placeholder-moved" })), { id: deleted } = await m.do("save", shop({ username: "deleted", password: "placeholder-deleted" }));
  const b = await second(device);
  m.change = claims(claimed, { standing: true });
  const r = await look(m, ["url,username,password,note", `${SHOP},claimed,placeholder-claimed,first`, `${SHOP},moved,placeholder-moved,second`, `${SHOP},deleted,placeholder-deleted,third`].join("\n"));
  assert.deepEqual(r.rows.map((l) => l.state), ["lacks", "lacks", "lacks"]);
  await b.do("save", { id: moved, rev: 1, password: "placeholder-newer" });
  await b.do("remove", { id: deleted, rev: 1 });
  await m.do("state");
  const done = await m.do("importRows", { chosen: [0, 1, 2], scopes: everywhere });
  assert.deepEqual(done.left, [{ row: 2, what: ["standing"] }, { row: 3, what: ["password"] }]);
  assert.ok(!JSON.stringify(m.sent).includes("placeholder-claimed"), "the password went out in readable form");
  await b.do("state");
  assert.deepEqual(await secretsOf(b), { [`claimed ${SHOP}`]: "placeholder-claimed", [`moved ${SHOP}`]: "placeholder-newer", [`deleted ${SHOP}`]: "placeholder-deleted" });
}));

test("(8) a file nobody can be sure of", () => bench(async ({ gw, mac: device }) => {
  const m = desk(device, gw);
  await ready(m);
  for (const [text, code] of [["", "FILE_EMPTY"], ["url,username,password\n", "FILE_EMPTY"], [Buffer.from([0x89, 0x50, 0, 0, 1]), "FILE_FORM"], ['url,password\nhttps://a.example.com,"open', "FILE_BROKEN"]]) { m.csv(text); await m.no(code, "importFile"); }
  assert.equal((await m.no("FILE_BROKEN", "importFile")).line, 2);
  m.box.file = path.join(gw.tmp, "nowhere.csv");
  await m.no("FILE_READ", "importFile");
  m.box.file = null;
  assert.deepEqual(await m.do("importFile"), { ok: true, cancelled: true });
  m.box.file = path.join(gw.tmp, "one.csv");
  // Without names the page gets nothing out of the cells but a website.
  m.csv("https://a.example.com/x,ada,Secret.Word\n");
  const c = await m.do("importFile");
  assert.deepEqual([c.step, c.named, c.columns], ["columns", false, [{ name: "", sample: "a.example.com" }, { name: "", sample: "" }, { name: "", sample: "" }]]);
  for (const columns of [null, {}, { url: 0, username: 1, password: 9, note: null, totp: null }]) await m.no("BODY", "importColumns", { columns });
  await m.no("EMPTY", "importColumns", { columns: { url: 0, username: 1, password: null, note: null, totp: null } });
  await m.do("importColumns", { columns: { url: 0, username: 1, password: 2, note: null, totp: null } });
  assert.deepEqual((await m.do("importLook")).rows.map((l) => [l.row, l.sites, l.username]), [[1, ["https://a.example.com"], "ada"]]);
  m.csv(Buffer.from("url,username,password\nhttps://a.example.com,ren\xe9,placeholder\n", "latin1"));
  await m.do("importFile");
  assert.deepEqual(await m.do("importLook"), { ok: true, step: "letters", words: ["ren\u00e9"] });
  await m.do("importLetters");
  assert.equal((await m.do("importLook")).rows.length, 1);
}));

test("(2)(3) the page, a file: nothing is ticked, the rest is named, and the file has to go", () => withPage(async ({ gw, mac: device, open }) => {
  const m = desk(device, gw), p = await open(m, [shop({ username: "there", password: "placeholder-there" })]);
  m.csv(["url,username,password,PIN", `${SHOP},there,placeholder-there,`, `${SHOP},new,placeholder-new,4711`, `${SHOP},left,placeholder-left,`, ",x,placeholder-x,"].join("\n"));
  await p.sees("shop.example.com");
  p.press("More");
  p.row("Import…");
  await p.sees("Neither Chrome, Edge nor Brave is on this Mac.");
  p.row("Choose a file…");
  await p.sees("1 login is left out");
  const ticks = () => [...p.document.querySelectorAll(".card.scroll input")];
  assert.deepEqual(ticks().map((x) => x.checked), [false, false, false]);
  assert.equal(p.button("Import").disabled, true);
  assert.match(p.text(), /there · already there.*new · column “PIN” left out.*Line 5: no website/);
  p.press("Select everything new");
  assert.deepEqual(ticks().map((x) => x.checked), [false, true, true]);
  ticks()[2].click();
  // The vault locks before the order goes out: it is opened in between, and the choice stands.
  m.vault.lock("time");
  p.press("Import 1");
  await p.until(() => p.sheet(), "nobody is asked to open the vault");
  p.type({ Password: WORDS });
  p.press("Open");
  await p.sees("Import done");
  assert.match(p.text(), /1 login is in the vault now\..*Only the file has:.*Line 3: shop\.example\.com · new: column “PIN” left out.*Line 4: shop\.example\.com · left: not chosen.*Line 5: no website.*delete it, and empty the trash/);
  assert.doesNotMatch(p.text(), /Full Disk Access|placeholder/);
  p.press("Done");
  await p.sees("new");
  assert.equal((await m.do("state")).entries.length, 2);
}));

const costs = (edits) => withPage(async ({ gw, mac: device, open }) => {
  // `there` lacks its note: it is completed where it is, whatever place is chosen here.
  const own = shop({ username: "own", scopes: [{ kind: "project", id: "p1" }] }), there = shop({ sites: ["https://wiki.example.org"], username: "there", password: "placeholder-there" });
  const m = desk(device, gw), p = await open(m, [own, there], undefined, edits), many = Array.from({ length: 11 }, (_, i) => `https://site-${i}.example.net`);
  m.csv(["url,username,password,note", "https://wiki.example.org,there,placeholder-there,a note", `${SHOP},second,placeholder-b,`, "https://new.example.net,new,placeholder-c,", ...many.map((s, i) => `${s},m${i},placeholder-m,`)].join("\n"));
  await p.sees("shop.example.com");
  p.press("More");
  p.row("Import…");
  await p.sees("Neither Chrome");
  p.row("Choose a file…");
  await p.sees("Allowed in");
  const cost = () => [...p.document.querySelectorAll("#page .hint.warn")].map((x) => x.textContent).find((x) => x.startsWith("Agents of")) ?? null;
  const tick = (name) => [...p.document.querySelectorAll(".card.scroll label.row")].find((x) => x.querySelector(".dim.small").textContent.split(" · ")[0] === name).querySelector("input").click();
  tick("there"); tick("second"); tick("new");
  assert.equal(cost(), null, "allowed everywhere");
  p.document.querySelectorAll('#page input[name="where"]')[1].click();
  await p.sees("Storefront");
  [...p.document.querySelectorAll("#page label.row")].find((x) => x.textContent === "Storefront").querySelector("input").click();
  assert.equal(cost(), "Agents of Storefront have to sign in to new.example.net again.", "not at the website the project has, nor for the login that is there already");
  tick("new");
  assert.equal(cost(), null);
  for (const i of many.keys()) tick(`m${i}`);
  assert.equal(cost(), "Agents of Storefront have to sign in to 11 websites again.");
  tick("m0");
  assert.match(cost(), /sign in to site-1\.example\.net, .*site-10\.example\.net again\.$/);
});
test("(11) what the chosen place costs its agents stands under it, for everything chosen", () => costs());
for (const [what, file, edit] of [
  ["not said", "page-logins.js", ["login ? V.costHint(", "false ? V.costHint("]], ["not anew with another choice", "page-import.js", ["      picker.price();\n", ""]],
  ["a login that is there counted", "page-import.js", ["chosen.has(r.key) && !r.adds).flatMap", "chosen.has(r.key)).flatMap"]], ["every name", "page-import.js", ["flatMap((r) => r.sites))] }), 10);", "flatMap((r) => r.sites))] }));"]],
]) test(`(11) sabotage: ${what}`, () => assert.rejects(costs({ [file]: [edit] }), (e) => { if (/not exactly once/.test(e.message)) throw e; return true; }, what));

test("(6)(7) the page, a browser macOS refuses: the folder, then what Full Disk Access means, then its passwords, and the reminder", (t) => withPage(async ({ gw, mac: device, open }) => {
  const b = browserOf(t), m = desk(device, gw, "one", { reader: b.reader });
  b.logins([{ username: "ada", password: "placeholder-chrome", note: "mine" }, { url: "https://b.example.com/", username: "eve", password: "placeholder-eve" }, { url: "https://c.example.com/", username: "broken", raw: Buffer.from("v99placeholder") }, { url: "http://old.example.com/", username: "old" }]);
  fs.chmodSync(b.folder, 0o000);
  const p = await open(m, [shop({ username: "ada", password: "placeholder-mine" })]);
  await p.sees("shop.example.com");
  p.press("More");
  p.row("Import…");
  await p.idle();
  p.row("Chrome");
  await p.sees("macOS does not let cbase read the data of Chrome.");
  assert.ok(!p.text().includes("Full Disk Access"), "the largest switch is offered first");
  b.choice = b.home;
  p.press("Choose the folder…");
  await p.sees("That was another folder.");
  b.choice = b.folder;
  p.press("Choose the folder…");
  await p.sees("One way is left: Full Disk Access.");
  assert.match(p.text(), /may read every file on this Mac.*Switch on “cbase Client”.*switch it off again/);
  p.press("Open System Settings");
  await p.idle();
  assert.equal(m.box.settings, 1);
  p.press("Try again");
  await p.idle();
  assert.match(p.text(), /One way is left/);
  // Switched on: the folder opens, and so does what only Full Disk Access opens.
  fs.chmodSync(b.folder, 0o700);
  const proof = path.join(b.home, "Library", "Application Support", "com.apple.TCC");
  fs.mkdirSync(proof);
  fs.writeFileSync(path.join(proof, "TCC.db"), "x");
  p.press("Try again");
  await p.sees("Passwords of Chrome");
  assert.match(p.text(), /old\.example\.com: only over http/);
  assert.deepEqual(b.asked, [], "the key was asked for before anybody chose");
  p.press("Select all");
  m.vault.lock("time");
  b.answer = () => ({ error: "cancelled" });
  p.press("Import 3");
  await p.until(() => p.sheet(), "nobody is asked to open the vault");
  assert.deepEqual(b.asked, [], "the key of the browser came before the vault");
  p.type({ Password: WORDS });
  p.press("Open");
  await p.sees("Cancelled. Nothing was imported.");
  assert.equal(b.asked.length, 1);
  b.answer = null;
  await p.again("Import 3");
  await p.sees("Import done");
  assert.match(p.text(), /1 login is in the vault now\..*Not taken over:.*c\.example\.com · broken: cannot be read/);
  assert.match(p.text(), /shop\.example\.com · ada: there with another password/);
  assert.match(p.text(), /cbase has Full Disk Access: it may read every file on this Mac\..*switch it off again now/);
  assert.equal(p.V.reading, true, "a request would take the reminder away");
  assert.doesNotMatch(p.text(), /Delete it, and empty the trash/);
  assert.deepEqual(await secretsOf(m), { [`ada ${SHOP}`]: "placeholder-mine", "eve https://b.example.com": "placeholder-eve" });
  for (const [where, text] of [["a request", JSON.stringify(m.sent)], ["the page", JSON.stringify(m.box.told.filter((r) => !r.password))]]) assert.doesNotMatch(text, /placeholder-(chrome|eve)/, where);
  assert.deepEqual(b.left(), []);
}));

/** From the list of logins to the choice of a file. */
const toFile = async (p, sees) => { await p.idle(); p.press("More"); p.row("Import…"); await p.idle(); p.row("Choose a file…"); await p.sees(sees); };
const toChrome = async (p) => { await p.idle(); p.press("More"); p.row("Import…"); await p.idle(); p.row("Chrome"); await p.sees("Passwords of Chrome"); };

test("(9) a request of an agent waits beside every screen of an import, and closing asks", () => withPage(async ({ gw, gate, mac: device, open }) => {
  const m = desk(device, gw), p = await open(m, []);
  let n = 0;
  /** A request comes: the screen stays, and the notice goes with it once it is answered. */
  const stays = async (sees, asks = true) => {
    await p.idle();
    p.event("open", { page: "confirm", requestId: gate.wait(++n) });
    await p.idle();
    assert.ok(p.behind().includes(sees), `“${sees}” was taken away: ${p.text().slice(0, 200)}`);
    assert.match(p.notice(), /An agent waits for you/, sees);
    assert.equal(p.leaving(), asks, `closing over “${sees}”`);
    p.V.forgetNotice("request");
  };
  const rows = (k) => Array.from({ length: k }, (_, i) => `https://s${i}.example.com,u${i},placeholder-${i}`);
  m.csv(rows(2).join("\n"));
  await toFile(p, "Which column holds what?");
  for (const s of p.document.querySelectorAll("select")) s.value = "";
  await stays("Which column holds what?");
  p.press("Cancel");
  await p.idle();
  m.csv(Buffer.from("url,username,password\nhttps://a.example.com,ren\xe9,placeholder\n", "latin1"));
  p.row("Choose a file…");
  await p.sees("Are these letters right?");
  await stays("Are these letters right?");
  // The vault is shut, and the person does not open it: what was read still stands.
  m.vault.lock("time");
  p.press("They are right");
  await p.until(() => p.sheet(), "nobody is asked to open the vault");
  p.escape();
  await p.sees("The vault is closed. Open it to go on.");
  await stays("The vault is closed.");
  await m.do("unlock", { password: WORDS });
  p.press("Cancel");
  await p.idle();
  m.csv(["url,username,password", ...rows(150), ",x,placeholder-x"].join("\n"));
  p.row("Choose a file…");
  await p.sees("Select everything new");
  assert.equal(p.leaving(), false, "nothing is chosen yet");
  p.press("Select everything new");
  await stays("Select none");
  let batches = 0;
  m.answer = (method, target) => (target === "/gw/vault/import" && ++batches === 2 ? { status: 503, json: { code: "BUSY" } } : null);
  p.press("Import 150");
  await p.sees("Import stopped");
  await stays("100 of 150 logins are in the vault now.");
  // While the last page is made ready, too: "state" runs beside the screen.
  const call = p.window.cbaseVault.call, id = gate.wait(++n);
  let ending = false;
  p.window.cbaseVault.call = async (a, x) => { const r = await call(a, x); if (a === "importSources") ending = true; else if (a === "state" && ending) { ending = false; p.event("open", { page: "confirm", requestId: id }); } return r; };
  p.press("Go on");
  await p.sees("Import done");
  await p.idle();
  assert.match(p.behind(), /Import done.*Line 152: no website/);
  assert.match(p.notice(), /An agent waits for you/);
  p.window.cbaseVault.call = call;
  p.V.forgetNotice("request");
  await stays("Line 152: no website");
  // Whoever goes to the agent now is asked first.
  p.event("open", { page: "confirm", requestId: gate.wait(++n) });
  p.press("Show");
  await p.sees("What you have not saved or read yet is lost.");
  p.press("Stay");
  p.V.forgetNotice("request");
  p.press("Done");
  await p.idle();
  // Nothing is left but the file, which has to go: that stays to be read, and closing does not ask.
  m.csv(["url,username,password", "https://last.example.com,last,placeholder"].join("\n"));
  await toFile(p, "Select everything new");
  p.press("Select everything new");
  p.press("Import 1");
  await p.sees("Import done");
  await stays("Delete it, and empty the trash.", false);
}));

test("(9) whoever leaves the last page before it is there stays where they went; an import that is gone holds nobody", () => withPage(async ({ gw, gate, mac: device, open }) => {
  const m = desk(device, gw), p = await open(m, []), call = p.window.cbaseVault.call;
  m.csv(`url,username,password,PIN\n${SHOP},ada,placeholder-1,4711`);
  await toFile(p, "Select everything new");
  p.press("Select everything new");
  let ending = false;
  p.window.cbaseVault.call = async (a, x) => {
    const r = await call(a, x);
    if (a === "importSources") ending = true;
    else if (a === "state" && ending) {
      ending = false;
      p.event("open", { page: "confirm", requestId: gate.wait(1) });
      p.button("Show").click(); // the bar lies beside the screen, which takes nothing itself right now
      p.press("Leave");
      await p.sees("An agent wants to sign in to"); // the answer to "state" comes only now
    }
    return r;
  };
  p.press("Import 1");
  await p.sees("An agent wants to sign in to");
  await p.idle();
  assert.doesNotMatch(p.text(), /Import done/);
  p.window.cbaseVault.call = call;
  await p.list();
  m.csv(`url,username,password\n${SHOP},eve,placeholder-2`);
  await toFile(p, "Select everything new");
  p.press("Select everything new");
  m.answer = (method, target) => (target === "/gw/vault/import" ? { status: 503, json: { code: "BUSY" } } : null);
  p.press("Import 1");
  await p.sees("Import stopped");
  m.pass(TYPED_MS);
  p.press("Go on");
  await p.sees("What was read is no longer there.");
  assert.equal(p.leaving(), false, "asked about something that is gone already");
  p.event("open", { page: "confirm", requestId: gate.wait(2) });
  await p.idle();
  assert.match(p.behind(), /What was read is no longer there\./);
}));

test("(10) the page, a browser: what is not offered, what is gone by then and what is there twice, each named", (t) => withPage(async ({ gw, mac: device, open }) => {
  const b = browserOf(t), m = desk(device, gw, "one", { reader: b.reader }), p = await open(m, [shop({ username: "zed" })]);
  b.logins([{ username: "ada", password: "placeholder-old", changed: Date.UTC(2025, 0, 2, 12) }, { url: "https://b.example.com/", username: "eve" }, { url: "https://c.example.com/", username: "kim" }, { url: "https://claude.ai/login", username: "x" }, { url: "https://cbase.example.org/", username: "y" }]);
  b.logins([{ username: "ada", password: "placeholder-new", changed: Date.UTC(2026, 5, 7, 12) }], undefined, "Login Data For Account");
  await toChrome(p);
  assert.match(p.text(), /ada · from this Mac, password of Jan 2, 2025.*eve.*kim.*ada · from the account in the browser, password of Jun 7, 2026/);
  assert.doesNotMatch(p.text(), /(eve|kim) · from/);
  assert.match(p.text(), /2 logins are left out.*claude\.ai: account of an AI provider.*cbase\.example\.org: the sign-in of cbase itself/);
  // Why the key stays shut is said, and opening the browser is advised only where that helps.
  p.press("Select all");
  for (const [error, says] of [["failed", "did not confirm it"], ["locked", "did not confirm it"], ["absent", "Open the browser once"]]) {
    b.answer = () => ({ error });
    await p.again("Import 4");
    await p.sees(says);
    await p.until(() => !p.button("Import 4").disabled, "the button stays off");
  }
  b.answer = null;
  const db = new DatabaseSync(path.join(b.profile, "Login Data"));
  try { db.exec("DELETE FROM logins WHERE username_value = 'eve'; UPDATE logins SET username_value = 'tom' WHERE username_value = 'kim'"); } finally { db.close(); }
  p.press("Import 4");
  await p.sees("Import done");
  assert.match(p.text(), /2 of 2 logins are in the vault now\..*Not taken over:.*b\.example\.com · eve: deleted or changed in the browser.*c\.example\.com · kim: deleted or changed in the browser/);
  assert.match(p.text(), /In the vault more than once now\..*shop\.example\.com · ada/);
  assert.deepEqual((await m.do("state")).entries.map((e) => e.username).sort(), ["ada", "ada", "zed"]);
  assert.ok(p.leaving(), "the list would go without a word");
}));

test("(10) the page, a browser that holds an account of a provider alone", (t) => withPage(async ({ gw, mac: device, open }) => {
  const b = browserOf(t), m = desk(device, gw, "one", { reader: b.reader }), p = await open(m, []);
  b.logins([{ url: "https://chatgpt.com/", username: "ada" }]);
  await toChrome(p);
  assert.match(p.text(), /There is no password here that can be imported\..*1 login is left out.*chatgpt\.com: account of an AI provider/);
}));

test("the page, a browser: no passwords, no profile, several profiles; each said as what it is", (t) => withPage(async ({ gw, mac: device, open }) => {
  const b = browserOf(t, { profiles: { Default: { name: "Ada", active_time: 1 }, "Profile 1": { name: "Work", active_time: 2 } } }), m = desk(device, gw, "one", { reader: b.reader }), p = await open(m, []);
  const start = async () => { p.event("open", { page: "logins", requestId: null }); await p.idle(); p.press("More"); p.row("Import…"); await p.idle(); p.row("Chrome"); };
  await start();
  await p.sees("Which profile?");
  assert.match(p.text(), /Work.*Ada/);
  p.row("Ada");
  await p.sees("There are no passwords in this profile.");
  b.logins([{ url: "http://old.example.com/" }]);
  // Access that is taken back while the profiles are on the screen leads to the way out, not to a sentence without one.
  await start();
  await p.sees("Which profile?");
  fs.chmodSync(b.folder, 0o000);
  p.row("Ada");
  await p.sees("macOS does not let cbase read the data of Chrome.");
  assert.ok(p.has("Choose the folder…"));
  fs.chmodSync(b.folder, 0o700);
  await start();
  await p.sees("Which profile?");
  p.row("Ada");
  await p.sees("There is no password here that can be imported.");
  assert.match(p.text(), /1 login is left out/);
  fs.writeFileSync(path.join(b.folder, "Local State"), "{");
  await start();
  await p.sees("The data of this browser cannot be read");
  assert.ok(p.has("Use a file instead"));
}));

test("another account signs in while a file lies open: it gets nothing of it", () => bench(async ({ gw, root, mac: device }) => {
  const m = desk(device, gw);
  await ready(m);
  const r = await look(m, `url,username,password\n${SHOP},ada,placeholder-1`), ada = m.me;
  const o = await somebodyElse(root, device("bob"));
  m.cookie = o.cookie;
  for (const [action, args] of [["importLook", {}], ["importRows", { chosen: [at(r, "ada")], scopes: everywhere }], ["importFile", {}]]) await m.no("OTHER_USER", action, { userId: ada, ...args });
  assert.deepEqual((await o.do("state")).entries, []);
}));
