// What the web decides on its own about sign-in and vault (web/src/lib/vault), against made-up servers: the ones that are old, lie or came
// back from a backup. The way through the real gateway is in vault-flows.test.mjs.
//   (1) sign-in per server and account: what goes out. Old server ⇒ the password; scheme 1 ⇒ the password with the proof; scheme 2 ⇒ the proof.
//       A name known to be at the proof gets SCHEME_DOWN and NOTHING further goes out, in any spelling, after a reload too; a derivation with
//       too few rounds is refused. A name that never signed in is not written down (people type passwords into that field)
//   (2) memory: a lower key generation stays closed and writes nothing; a lower revision is told; another epoch opens only after a yes; without
//       storage it holds for the page; "forget this server" ends it
//   (3) the key: overwritten by lock and after the idle time, not while something computes with it; a lock in the middle encrypts nothing with zeros
//   (4) an older list never lands on a newer change; a change that skipped a revision makes the next read bring what lies between
// Sabotages (in memory, each red): no pin · the pin written before the sign-in went through · the generation not compared · the epoch not
// compared · lock without overwriting · the key handed out without a copy · the revision taken over a gap.
//
// Run:  node --test web/test/vault-client.test.mjs
import { test, after, mock } from "node:test";
import assert from "node:assert/strict";
import { store, vaultLib, VECTORS as V } from "./fixtures/vault-lib.mjs";

const lib = await vaultLib();
// An open vault has its idle clock running, which would keep this process for two minutes.
const open = [];
after(() => { for (const v of open) v.lock(); lib.drop(); });
const { salt, iterations } = V.derivation[0], PW = V.derivation[0].password;
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** `answer(method, path, body)` → a Response. → every request that went out. */
async function against(answer, work) {
  const real = globalThis.fetch, sent = [];
  globalThis.fetch = async (path, o = {}) => { const body = o.body ? JSON.parse(o.body) : null; sent.push({ method: o.method ?? "GET", path, body }); return answer(o.method ?? "GET", path, body); };
  try { return { value: await work(), sent }; } catch (e) { return { code: e.code ?? String(e.message), sent }; } finally { globalThis.fetch = real; }
}
const SERVERS = {
  "from before, without the route": () => json({ error: "Not found" }, 404),
  "from before, asks for a sign-in": () => json({ error: "Not signed in", gateway: true }, 401),
  "scheme 1": () => json({ scheme: 1, salt: null, iterations: null }),
  "scheme 2": () => json({ scheme: 2, salt, iterations }),
  "one round": () => json({ scheme: 2, salt, iterations: 1 }),
  "scheme 3": () => json({ scheme: 3, salt, iterations }),
};
const server = (kind, login = () => json({ user: { username: "ada", role: "user" }, upgraded: true })) => (method, path, body) => (path === "/gw/login/start" ? SERVERS[kind](body) : login(body));
const outOf = (r) => r.sent.slice(1).map((s) => Object.keys(s.body).sort().join(","));

async function signIns(m) {
  const run = (kind, memory, login) => against(server(kind, login), () => m.signIn("ada", PW, memory));
  for (const [kind, expected] of Object.entries({
    "from before, without the route": ["password,username"], "from before, asks for a sign-in": ["password,username"], "scheme 1": ["password,upgrade,username"], "scheme 2": ["proof,username"],
  })) {
    const r = await run(kind, new m.Memory(() => store()));
    assert.deepEqual([r.code, outOf(r)], [undefined, expected], kind);
  }
  for (const kind of ["one round", "scheme 3"]) { const r = await run(kind, new m.Memory(() => store())); assert.deepEqual([r.code, outOf(r)], ["KDF", []], kind); }

  // Known to be at the proof: remembered over a reload, in any spelling.
  const storage = store();
  await run("scheme 2", new m.Memory(() => storage));
  for (const kind of ["from before, without the route", "from before, asks for a sign-in", "scheme 1"]) for (const work of [
    (known) => m.signIn(" ADA ", PW, known), (known) => m.ownSecret("ada", PW, known), (known) => m.deleteAccount("Ada", PW, known),
  ]) {
    const r = await against(server(kind), () => work(new m.Memory(() => storage)));
    assert.deepEqual([r.code, r.sent.length], ["SCHEME_DOWN", 1], kind);
  }
  // A new password for a known account: never readable, whatever scheme the account is said to have.
  assert.deepEqual(Object.keys((await against(server("scheme 1"), () => m.secretFields("ada", PW, new m.Memory(() => storage)))).value).sort(), ["iterations", "proof", "salt"]);
  assert.equal((await against(server("from before, without the route"), () => m.secretFields("ada", PW, new m.Memory(() => storage)))).code, "SCHEME_DOWN");
  // Refused: nothing is written down, but this page does not go back to the readable password either.
  const fresh = store(), known = new m.Memory(() => fresh);
  assert.match((await run("scheme 2", known, () => json({ error: "Login failed" }, 401))).code, /Login failed|401/);
  assert.deepEqual(fresh.all(), {});
  assert.equal((await run("scheme 1", known)).code, "SCHEME_DOWN");
  for (const [spelt, same] of V.signInNames.map((x) => [x.typed, x.name])) assert.equal(m.signInName(spelt), same);
}
test("(1) what goes out per server and account; an account at the proof never gives the password again", () => signIns(lib.M));

const KEY = V.derivation[0];
const base = { userId: "u1", needsNewPassword: false, standing: { key: "ready" }, oldClients: [] };
const vaultOf = (over = {}) => ({ ...base, exists: true, epoch: "e1", keyGen: 2, revision: 9, createdAt: 1, password: { state: "none", id: null, keyGen: null, salt: null, iterations: null }, wraps: [], full: true, entries: [], ...over });
const load = async (m, storage, answer) => { const v = new m.Vault(new m.Memory(() => storage)); const r = await against(() => json(answer), () => v.load()); return { v, s: v.snapshot().state, r }; };

async function remembered(m) {
  const storage = store();
  await load(m, storage, vaultOf());
  const seen = () => JSON.parse(storage.all()["cbase-vault-seen"]).u1;
  assert.deepEqual(seen(), { epoch: "e1", keyGen: 2, revision: 9 });
  await load(m, storage, vaultOf({ revision: 12 }));
  const at = async (over) => { const x = await load(m, storage, vaultOf(over)); const open = await against(() => json({}, 500), () => x.v.openWithPassword(PW)); return { ...x, open: open.code, asked: open.sent.length }; };
  const old = await at({ keyGen: 1, revision: 20 });
  assert.deepEqual([old.s.judgement, old.open, old.asked], ["oldKey", "OLD_KEY", 0]);
  const back = await at({ revision: 5 });
  assert.equal(back.s.judgement, "older");
  assert.equal(seen().revision, 12, "the server went back and the memory with it");
  back.v.acceptState();
  assert.deepEqual([back.v.snapshot().state.judgement, seen().revision], ["ok", 5]);
  const other = await at({ epoch: "e2", keyGen: 1, revision: 1 });
  assert.deepEqual([other.s.judgement, other.open, other.asked], ["other", "OTHER_VAULT", 0]);
  assert.equal(seen().epoch, "e1");
  other.v.acceptState();
  assert.deepEqual(seen(), { epoch: "e2", keyGen: 1, revision: 1 });
  const none = await load(m, storage, { ...base, exists: false });
  assert.deepEqual([none.s.is, none.s.gone], ["none", true]);
  await against(() => json(vaultOf({ keyGen: 1 })), () => none.v.forgetServer());
  assert.deepEqual([none.v.snapshot().state.judgement, seen().epoch], ["ok", "e1"]);
}
test("(2) an older vault stays closed or is told, another one waits for a yes, and it can be forgotten", () => remembered(lib.M));
test("(2) without storage it holds for the page; what was stored by hand and broken counts as nothing", async () => {
  const none = new lib.M.Memory(() => { throw new Error("denied"); });
  none.rememberProof("Ada");
  none.raise("u1", { epoch: "e", keyGen: 1, revision: 3 });
  assert.deepEqual([none.knowsProof("ada"), none.seen("u1")], [true, { epoch: "e", keyGen: 1, revision: 3 }]);
  const broken = new lib.M.Memory(() => store({ "cbase-sign-in-proof": "[", "cbase-vault-seen": '{"u1":{"epoch":1}}' }));
  assert.deepEqual([broken.knowsProof("ada"), broken.seen("u1")], [false, null]);
  assert.equal(new lib.M.Memory(() => store()).knowsProof("__proto__"), false);
});

const ENTRY = "11111111-1111-4111-8111-111111111111", WRAP = "22222222-2222-4222-8222-222222222222";
/** A vault behind PW with one entry, and the server for it. `hold`: a request to wait for. */
async function opened(m) {
  const key = m.randomBytes(32), kept = key.slice(), k = await m.passwordKeys(PW, KEY);
  const bound = { userId: "u1", entryId: ENTRY, keyGen: 2, rev: 1, sites: ["https://a.example.com"], username: "ada" };
  const entry = { id: ENTRY, rev: 1, accessRev: 1, keyGen: 2, sites: bound.sites, username: "ada", hasPassword: true, hasTotp: false, hasNote: false, cipher: await m.sealEntry(key, { password: "placeholder", note: "", totp: null }, bound), scopes: [], domains: [], standing: false, standingTotp: false, rejectedAt: null, createdAt: 1, updatedAt: 1 };
  const wrap = { id: WRAP, keyGen: 2, cipher: await m.sealWrap(k.kek, key, { kind: "password", userId: "u1", wrapId: WRAP, keyGen: 2 }) };
  const s = { vault: vaultOf({ password: { state: "current", id: WRAP, keyGen: 2, salt: KEY.salt, iterations: KEY.iterations }, entries: [entry] }), hold: null, sent: [], change: (body) => ({ entry: { ...entry, ...body, rev: body.rev + 1 }, revision: ++s.vault.revision }) };
  const answer = async (method, path, body) => {
    s.sent.push({ method, path, body });
    if (s.hold) await s.hold;
    return json(path === "/gw/vault/password-wrap" ? wrap : method === "GET" ? s.vault : s.change(body));
  };
  const v = new m.Vault(new m.Memory(() => store()));
  open.push(v);
  const do_ = async (work) => { const r = await against(answer, work); if (r.code) throw Object.assign(new Error(r.code), { code: r.code }); return r.value; };
  await do_(() => v.load());
  await do_(() => v.openWithPassword(PW));
  return { v, s, entry, kept, do: do_, bound };
}
const draftOf = (e, password) => ({ id: e.id, rev: e.rev, accessRev: e.accessRev, sites: e.sites, username: e.username, secret: { password, note: "", totp: null }, scopes: [], standing: null });

async function theKey(m) {
  const { v, s, entry, kept, do: run, bound } = await opened(m);
  const inside = v.key;
  assert.deepEqual([...inside], [...kept]);
  // Locked while an entry is on its way out: it is encrypted with the key, not with what lock() leaves.
  const saving = run(() => { const p = v.save(draftOf(entry, "placeholder-new")); v.lock(); return p; });
  await saving;
  assert.ok(inside.every((x) => x === 0), "the key stays in memory after lock()");
  assert.equal(v.snapshot().open, false);
  const put = s.sent.find((x) => x.method === "PUT").body;
  assert.equal((await m.openEntry(kept, put.cipher, { ...bound, rev: 2 }))?.password, "placeholder-new", "encrypted with an overwritten key");
  await assert.rejects(v.read(entry), { code: "LOCKED" });
}
test("(3) lock overwrites the key; what is under way finishes with its own copy", () => theKey(lib.M));
test("(3) without a hand on it the vault closes, but not while something computes", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const { v, s, entry, do: run } = await opened(lib.M);
    mock.timers.tick(lib.M.IDLE_MS - 1);
    v.touch();
    mock.timers.tick(lib.M.IDLE_MS - 1);
    assert.equal(v.snapshot().open, true);
    let go;
    s.hold = new Promise((r) => { go = r; });
    const saving = run(() => v.save(draftOf(entry, "placeholder-new")));
    mock.timers.tick(lib.M.IDLE_MS);
    assert.equal(v.snapshot().open, true, "closed under a change");
    go();
    await saving;
    mock.timers.tick(lib.M.IDLE_MS);
    assert.equal(v.snapshot().open, false);
  } finally { mock.timers.reset(); }
});

async function order(m) {
  const { v, s, entry, do: run } = await opened(m);
  let go;
  s.hold = new Promise((r) => { go = r; });
  const both = run(() => Promise.all([v.load(), v.save(draftOf(entry, "placeholder-new"))]));
  go();
  await both;
  assert.deepEqual([v.snapshot().state.entries[0].rev, v.snapshot().state.revision], [2, 10], "an older list landed on the change");
  // Somebody else changed something between the last look and our change: 11 is theirs, 12 ours.
  const { change } = s;
  s.change = (body) => { s.vault.revision = 11; return change(body); };
  await run(() => v.save({ ...draftOf(entry, "placeholder-third"), rev: 2 }));
  assert.equal(v.snapshot().state.revision, 10, "the next read would never bring what lies between");
  await run(() => v.load());
  assert.equal(s.sent.at(-1).path, "/gw/vault?since=10&epoch=e1");
  v.lock();
}
test("(4) reads and changes one after the other; a gap in the revisions is read later", () => order(lib.M));

test("sabotages: each wrong client is noticed", async () => {
  for (const [file, change, work] of [
    ["sign-in.ts", ['if (known.knowsProof(username)) throw new VaultFault("SCHEME_DOWN");\n    return { by:', "return { by:"], signIns],
    ["sign-in.ts", ["known.askedForProof(username);", "known.rememberProof(username);"], signIns],
    ["memory.ts", ["now.keyGen < s.keyGen", "false"], remembered],
    ["memory.ts", ['if (s.epoch !== now.epoch) return "other";', ""], remembered],
    ["vault.ts", ["wipe(this.key);\n    this.key = null;", "this.key = null;"], theKey],
    ["vault.ts", ["const own = this.key.slice();", "const own = this.key;"], theKey],
    ["vault.ts", ["revision: next === s.revision + 1 ? next : s.revision", "revision: next"], order],
  ]) {
    const { M, drop } = await vaultLib({ replace: { [`lib/vault/${file}`]: [change] } });
    try { await assert.rejects(async () => work(M), { code: "ERR_ASSERTION" }, `unnoticed: ${change[0]}`); } finally { drop(); }
  }
});
