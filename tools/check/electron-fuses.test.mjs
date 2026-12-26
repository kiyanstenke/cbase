// What the built client holds against foreign code (tools/check/lib/electron-fuses.mjs), and that client/package.json asks for it. The
// verdict on a real bundle comes with every client deploy (tools/deploy/targets/client.mjs), before anything is installed.
//
// The promises and what breaks them (each seen red):
//  · the wire is read by position: every fuse in the wrong state is named, a binary without a wire or with another version is no pass.
//    Sabotages: index of onlyLoadAppFromAsar 5 → 4; `if (!wires.length) throw` out ⇒ red.
//  · an app.asar other than the one Info.plist names is a fault. Sabotage: the comparison with asarHeaderSha out ⇒ red.
//  · package.json sets exactly these fuses, and the deploy refuses a bundle with a fault. Sabotage: one name in package.json, or the
//    `throw` in client.mjs ⇒ red.
//
// Run:  node --test tools/check/electron-fuses.test.mjs
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { asarHeaderSha, bundleFaults, FUSES, fuseWires, SENTINEL } from "./lib/electron-fuses.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const wire = (states, version = 1) => Buffer.concat([Buffer.from("padding"), Buffer.from(SENTINEL), Buffer.from([version, states.length]), Buffer.from(states), Buffer.from("more")]);
const GOOD = "00001100"; // cookie encryption (1) and the snapshot of the browser process (6) stay as Electron ships them

/** A bundle in the shape the checks read: framework, app.asar with its header, Info.plist, helper. */
function bundle(t, { states = GOOD, hash = null, plist = null, helper = '#!/bin/sh\necho \'{"secureEnclave":true,"biometry":"ready"}\'\n', files = { "native/vault-key.swift": "x" } } = {}) {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-fuses-"));
  t.after(() => fs.rmSync(app, { recursive: true, force: true }));
  const put = (rel, content, mode) => { const f = path.join(app, "Contents", rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, content, { mode }); return f; };
  put("Frameworks/Electron Framework.framework/Versions/A/Electron Framework", wire(states));
  const tree = { files: {} };
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const parts = name.split("/"), last = parts.pop();
    let at = tree;
    for (const p of parts) at = at.files[p] ??= { files: {} };
    at.files[last] = { size: content.length, offset: String(offset) };
    offset += content.length;
  }
  const json = Buffer.from(JSON.stringify(tree)), padded = Math.ceil(json.length / 4) * 4, head = Buffer.alloc(16 + padded);
  head.writeUInt32LE(4, 0); head.writeUInt32LE(padded + 8, 4); head.writeUInt32LE(padded + 4, 8); head.writeUInt32LE(json.length, 12);
  json.copy(head, 16);
  const asar = put("Resources/app.asar", Buffer.concat([head, Buffer.from(Object.values(files).join(""))]));
  assert.equal(asarHeaderSha(asar), crypto.createHash("sha256").update(json).digest("hex"));
  put("Info.plist", plist ?? `<dict><key>Other</key><string>${"0".repeat(64)}</string><key>ElectronAsarIntegrity</key><dict><key>Resources/app.asar</key><dict><key>algorithm</key><string>SHA256</string><key>hash</key><string>${hash ?? asarHeaderSha(asar)}</string></dict></dict></dict>`);
  if (helper !== null) put("Helpers/cbase Vault", helper, 0o755);
  return app;
}

test("the wire: each fuse by its position, every wire of the binary, no pass without one", () => {
  assert.deepEqual(fuseWires(wire(GOOD)), [Object.fromEntries(FUSES.map(([n, , want]) => [n, want]))]);
  assert.equal(fuseWires(Buffer.concat([wire(GOOD), wire("10110000")])).length, 2);
  assert.equal(fuseWires(wire("000"))[0].onlyLoadAppFromAsar, "missing");
  assert.throws(() => fuseWires(Buffer.from("nothing here")), /no fuse wire/);
  assert.throws(() => fuseWires(wire(GOOD, 2)), /version 2/);
});

test("a bundle: whole, and red for each thing that is missing or wrong", (t) => {
  assert.deepEqual(bundleFaults(bundle(t)), []);
  for (const [name, i, want] of FUSES) {
    const faults = bundleFaults(bundle(t, { states: GOOD.slice(0, i) + (want === "0" ? "1" : "0") + GOOD.slice(i + 1) }));
    assert.equal(faults.length, 1);
    assert.match(faults[0], new RegExp(`^fuses: ${name} is`));
  }
  assert.match(bundleFaults(bundle(t, { hash: "0".repeat(64) })).join(), /^asar integrity: Info.plist names another/);
  assert.match(bundleFaults(bundle(t, { plist: `<dict><key>x</key><dict><key>hash</key><string>${"0".repeat(64)}</string></dict></dict>` })).join(), /no hash/);
  assert.match(bundleFaults(bundle(t, { helper: null })).join(), /^vault helper: does not answer/);
  assert.match(bundleFaults(bundle(t, { helper: "#!/bin/sh\nexit 1\n" })).join(), /^vault helper: does not answer/);
  assert.match(bundleFaults(bundle(t, { files: { "main.js": "x" } })).join(), /^vault helper: its source/);
  assert.equal(bundleFaults(path.join(os.tmpdir(), "cbase-no-such.app")).length, 3, "no bundle is no pass");
});

test("client/package.json sets these fuses and packs the helper; the deploy looks before it installs", () => {
  const { build, scripts } = JSON.parse(fs.readFileSync(path.join(REPO, "client/package.json"), "utf8"));
  assert.deepEqual(build.electronFuses, Object.fromEntries(FUSES.map(([name, , want]) => [name, want === "1"])));
  assert.deepEqual(build.extraFiles, [{ from: "dist/native/cbase Vault", to: "Helpers/cbase Vault" }]);
  assert.match(scripts.dist, /^node tools\/build-helper\.mjs && electron-builder /);
  const deploy = fs.readFileSync(path.join(REPO, "tools/deploy/targets/client.mjs"), "utf8");
  const looks = deploy.indexOf("const faults = bundleFaults(BUILT);"), stops = deploy.search(/if \(faults\.length\) throw new Error\(/), installs = deploy.indexOf('await act("ditto", [BUILT, app]);');
  assert.ok(looks > 0 && stops > looks && installs > stops, `${looks} · ${stops} · ${installs}`);
});
