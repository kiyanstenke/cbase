// The server's key file (vault-key.js), without a gateway. What it does inside one: vault-routes.test.js.
//   (1) created once, with the first thing to seal: 32 bytes, 0600, in a 0700 folder, whole or not at all; two at once end with one key
//   (2) sealed rows and no file, or another file ⇒ nothing is sealed or opened, no new file appears, the start says so; the right file
//       back ⇒ ready again without a restart. Gone while the gateway runs ⇒ `lost`: said once, opens, seals nothing new
//   (3) a path inside the data folder is refused, through a link too
//   (4) a sealed value opens only in its own place
// Sabotages, each seen red: `ids.length ? "missing"` → always "none" ⇒ (2); the "foreign" line out ⇒ (2); `inside` without realPath ⇒ (3);
// boundOf ignoring its parts ⇒ (4); mode 0o600 → 0o644 ⇒ (1); `rename` for `link` ⇒ (1); the state `lost` dropped, told every time ⇒ (2).
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { serverKey } from "./vault-key.js";

function place(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "gw-vault-key-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dataDir = path.join(root, "data");
  fs.mkdirSync(dataDir);
  const ids = [];
  return { root, dataDir, ids, file: path.join(root, "secrets", "vault-key"), key(file = this.file) { return serverKey({ file, dataDir, sealedKeyIds: () => ids }); } };
}
const text = Buffer.from("placeholder");

test("(1) the file comes with the first thing to seal, for its owner alone", (t) => {
  const p = place(t);
  const key = p.key();
  assert.equal(key.state(), "none");
  assert.deepEqual(key.warnings(), []);
  assert.equal(fs.existsSync(p.file), false, "created before anything needs it");
  const { keyId, sealed } = key.seal(text, ["a"]);
  assert.equal(key.state(), "ready");
  assert.equal(fs.statSync(p.file).size, 32);
  assert.equal(fs.statSync(p.file).mode & 0o777, 0o600);
  assert.equal(fs.statSync(path.dirname(p.file)).mode & 0o777, 0o700);
  assert.deepEqual(fs.readdirSync(path.dirname(p.file)), ["vault-key"], "a half-written file stayed behind");
  assert.equal(sealed.includes("placeholder"), false);
  p.ids.push(keyId);
  assert.deepEqual(p.key().open(sealed, ["a"]), text, "another process with the same file");
  fs.chmodSync(p.file, 0o644);
  assert.match(p.key().warnings().join(), /other users of this machine/);
});

test("(2) missing or foreign: nothing is sealed, no new file, and the right one coming back is enough", (t) => {
  const p = place(t);
  const { keyId, sealed } = p.key().seal(text, ["a"]);
  p.ids.push(keyId);
  const right = fs.readFileSync(p.file);
  fs.rmSync(p.file);
  const key = p.key();
  assert.equal(key.state(), "missing");
  assert.deepEqual([key.usable(), key.seal(text, ["b"]), key.open(sealed, ["a"])], [false, null, null]);
  assert.equal(fs.existsSync(p.file), false, "a new key hides that the old one is gone");
  assert.match(key.warnings().join(), /missing/);
  for (const other of [Buffer.alloc(32, 9), Buffer.alloc(0), Buffer.alloc(33, 9)]) {
    fs.writeFileSync(p.file, other, { mode: 0o600 });
    assert.equal(key.state(), "foreign");
    assert.deepEqual([key.seal(text, ["b"]), key.open(sealed, ["a"])], [null, null]);
    assert.match(key.warnings().join(), /not the one/);
  }
  fs.writeFileSync(p.file, right);
  assert.equal(key.state(), "ready");
  assert.deepEqual(key.open(sealed, ["a"]), text);
});

test("(2) the file goes away while the gateway runs: said at once, nothing new is sealed, what is stored still opens", (t) => {
  const p = place(t);
  const said = t.mock.method(console, "error", () => {});
  const key = p.key();
  const { keyId, sealed } = key.seal(text, ["a"]);
  const right = fs.readFileSync(p.file);
  // Nothing sealed any more: the key in memory protects nothing, a new file is as good as the old one.
  fs.rmSync(p.file);
  assert.equal(key.state(), "none");
  assert.notEqual(key.seal(text, ["a"]).keyId, keyId, "sealed with a key only this process knows");
  assert.ok(fs.existsSync(p.file));
  fs.writeFileSync(p.file, right);
  assert.equal(key.seal(text, ["a"]).keyId, keyId);
  p.ids.push(keyId);
  assert.equal(said.mock.callCount(), 0);
  for (const change of [() => fs.rmSync(p.file), () => fs.writeFileSync(p.file, Buffer.alloc(32, 9)), () => fs.writeFileSync(p.file, "")]) {
    change();
    assert.deepEqual([key.state(), key.opens(), key.usable(), key.seal(text, ["b"])], ["lost", true, false, null]);
    assert.deepEqual(key.open(sealed, ["a"]), text);
    assert.match(key.warnings().join(), /BEFORE the next restart/);
    assert.notEqual(p.key().state(), "ready", "after a restart it is over");
  }
  assert.equal(said.mock.callCount(), 1, "said once, not with every question");
  fs.writeFileSync(p.file, right);
  fs.chmodSync(p.file, 0o600);
  assert.deepEqual([key.state(), key.warnings()], ["ready", []]);
  fs.rmSync(p.file);
  assert.equal(key.state(), "lost");
  assert.equal(said.mock.callCount(), 2, "the next time is another one");
});

test("(1) two that create the file at the same moment end with the same key", (t) => {
  const p = place(t);
  const one = p.key(), other = p.key();
  // The other one comes exactly between "there is no file" and the file of this one.
  let theirs = null;
  const sync = fs.fsyncSync;
  t.mock.method(fs, "fsyncSync", (fd) => { if (!theirs) { theirs = true; theirs = other.seal(text, ["b"]); } return sync(fd); });
  const mine = one.seal(text, ["a"]);
  assert.equal(mine.keyId, theirs.keyId);
  assert.deepEqual(p.key().open(theirs.sealed, ["b"]), text, "the first key was written over");
});

test("(3) a key inside the data folder is not used", (t) => {
  const p = place(t);
  fs.symlinkSync(p.dataDir, path.join(p.root, "elsewhere"));
  for (const file of [path.join(p.dataDir, "vault-key"), path.join(p.dataDir, "deep", "er", "vault-key"), path.join(p.root, "elsewhere", "vault-key"), path.join(p.root, "secrets", "..", "data", "k")]) {
    const key = p.key(file);
    assert.equal(key.state(), "refused", file);
    assert.equal(key.seal(text, []), null);
    assert.match(key.warnings().join(), /inside GW_DATA/);
  }
  assert.deepEqual(fs.readdirSync(p.dataDir), []);
  assert.equal(p.key(path.join(p.root, "data-secrets", "vault-key")).state(), "none", "a neighbour whose name only begins the same");
});

test("(4) a sealed value opens only in the place it was sealed for", (t) => {
  const p = place(t);
  const key = p.key();
  const { sealed } = key.seal(text, ["standing", "u1", "e1", 1, ["https://a.example.com"]]);
  assert.deepEqual(key.open(sealed, ["standing", "u1", "e1", 1, ["https://a.example.com"]]), text);
  for (const other of [["standing", "u2", "e1", 1, ["https://a.example.com"]], ["standing", "u1", "e1", 2, ["https://a.example.com"]], ["standing", "u1", "e1", 1, ["https://b.example.com"]], []]) assert.equal(key.open(sealed, other), null);
  assert.equal(key.open(`${sealed.slice(0, -2)}AA`, ["standing", "u1", "e1", 1, ["https://a.example.com"]]), null);
  assert.equal(key.open("not sealed", []), null);
});
