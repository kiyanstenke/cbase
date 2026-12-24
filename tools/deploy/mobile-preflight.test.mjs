// The Xcode account check of the mobile preflight — a check that could NOT fail.
//
// It used to read `accounts.stdout.trim().length > 0`. But `defaults read` returns a complete skeleton even for an EMPTY
// account list, i.e. 45 characters. The preflight therefore reported "Xcode account present" as long as Xcode had ever run —
// and `archive` runs through with the developer identity, only the upload breaks off.
//
// That is why the EMPTY output comes first here: it is the case the old version did not see, and the only one that justifies
// this test.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { REPO } from "./config.mjs";
import { apiKeyOf, hatAppleAccount, preflightVerdict } from "./targets/mobile.mjs";

// The verbatim output on a Mac with nobody logged in.
const EMPTY = '{\n    "IDE.Identifiers.Prod" =     (\n    );\n}\n';

test("an empty account list is NO account — even if `defaults read` prints 45 characters", () => {
  assert.equal(EMPTY.trim().length, 45, "the old check took exactly this length for \"present\"");
  assert.equal(hatAppleAccount(EMPTY), false);
});

test("an entered account counts", () => {
  const full = '{\n    "IDE.Identifiers.Prod" =     (\n        "maintainer@example.com"\n    );\n}\n';
  assert.equal(hatAppleAccount(full), true);
});

test("several lists: ONE filled one suffices", () => {
  const mixed = '{\n    "IDE.Identifiers.Prod" =     (\n    );\n    "IDE.Identifiers.Sandbox" =     (\n        "test@example.com"\n    );\n}\n';
  assert.equal(hatAppleAccount(mixed), true);
});

test("no output at all is no account", () => {
  // `defaults read` fails when the key is missing — the command ends in `|| true`, the output is then empty. "No account",
  // now for the right reason: there is nothing in the brackets because there are no brackets.
  assert.equal(hatAppleAccount(""), false);
  assert.equal(hatAppleAccount(undefined), false);
  assert.equal(hatAppleAccount("Domain … does not exist"), false);
});

// ── The verdict: who may go without an account? ──────────────────────────────────────────
//
// The repair of the account check (above) must not demand the account for EVERY mode: that would block the direct way to the
// iPhone — the only one in use here, which works without an account because identity and provisioning profile are local.
const OK = { hasIdentity: true, hasAccount: true, device: true };

test("without an account: the direct way to the iPhone stays open, the upload does not", () => {
  assert.equal(preflightVerdict({ ...OK, hasAccount: false, mode: "device" }), null);
  assert.equal(preflightVerdict({ ...OK, hasAccount: false, mode: "ipa" }), null);
  const hold = preflightVerdict({ ...OK, hasAccount: false, mode: "testflight" });
  assert.match(String(hold), /App Store Connect/, "the message must say WHAT is missing");
  assert.match(String(hold), /--device/, "and where the way leads anyway");
});

test("an API key takes the place of the account for the upload", () => {
  assert.equal(preflightVerdict({ ...OK, hasAccount: false, hasKey: true, mode: "testflight" }), null);
});

test("the API key reaches the script whole or not at all", () => {
  const key = { id: "KEY1", issuer: "issuer-1", path: "~/keys/a b.p8" };
  const there = { exists: (p) => p === "/home/x/keys/a b.p8", home: "/home/x" };
  assert.deepEqual(apiKeyOf(undefined), { vars: [], error: null }, "nothing configured is no error");
  assert.deepEqual(apiKeyOf(key, there).vars, ["CBASE_ASC_KEY_ID=KEY1", "CBASE_ASC_KEY_ISSUER=issuer-1", "CBASE_ASC_KEY_PATH=/home/x/keys/a b.p8"]);
  assert.match(apiKeyOf({ ...key, issuer: "" }, there).error, /mobile\.apiKey\.issuer/);
  assert.match(apiKeyOf(key, { ...there, exists: () => false }).error, /not found/);
});

// The script itself, with a fake xcodebuild that writes down its arguments: both calls carry the key, or none does.
for (const withKey of [true, false]) {
  test(`deploy-testflight.command ${withKey ? "hands the key to both xcodebuild calls" : "without a key adds nothing"}`, () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-testflight-"));
    try {
      const log = path.join(dir, "calls");
      fs.writeFileSync(path.join(dir, "xcodebuild"), `#!/bin/sh\nfor a in "$@"; do printf '%s|' "$a"; done >> "${log}"\necho >> "${log}"\n`, { mode: 0o755 });
      fs.writeFileSync(path.join(dir, "node"), "#!/bin/sh\nexit 0\n", { mode: 0o755 }); // no file viewer is built into the tree
      const env = { ...process.env, PATH: `${dir}:${process.env.PATH}`, CBASE_XCODE_APP: dir, CBASE_VERSION: "1.2.3", CBASE_BUILD_NUMBER: "7", CBASE_ARCHIVE_PATH: path.join(dir, "a.xcarchive") };
      for (const k of ["CBASE_ASC_KEY_ID", "CBASE_ASC_KEY_ISSUER", "CBASE_ASC_KEY_PATH", "CBASE_LINK_DOMAIN"]) delete env[k];
      if (withKey) Object.assign(env, { CBASE_ASC_KEY_ID: "KEY1", CBASE_ASC_KEY_ISSUER: "issuer-1", CBASE_ASC_KEY_PATH: "/keys/a b.p8" });
      const r = spawnSync(path.join(REPO, "mobile/deploy-testflight.command"), [], { env, encoding: "utf8" });
      assert.equal(r.status, 0, r.stderr);
      const calls = fs.readFileSync(log, "utf8").trim().split("\n");
      assert.equal(calls.length, 2);
      const key = "-authenticationKeyID|KEY1|-authenticationKeyIssuerID|issuer-1|-authenticationKeyPath|/keys/a b.p8|";
      for (const c of calls) assert.equal(withKey ? c.includes(key) : !c.includes("-authenticationKey"), true, c);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

test("with an account every mode is free", () => {
  for (const mode of ["device", "ipa", "testflight"]) {
    assert.equal(preflightVerdict({ ...OK, mode }), null, mode);
  }
});

test("without a signing identity nothing works — in every mode", () => {
  for (const mode of ["device", "ipa", "testflight"]) {
    assert.match(String(preflightVerdict({ ...OK, hasIdentity: false, mode })), /signing identity/, mode);
  }
});

test("no phone stops ONLY the direct way", () => {
  assert.match(String(preflightVerdict({ ...OK, device: false, mode: "device" })), /No iPhone/);
  assert.equal(preflightVerdict({ ...OK, device: false, mode: "testflight" }), null);
  assert.equal(preflightVerdict({ ...OK, device: false, mode: "ipa" }), null);
});

test("credentials in the source tree stop it, --force lifts that — broken files NOT", () => {
  assert.match(String(preflightVerdict({ ...OK, mode: "device", leaks: ["mobile/x.swift:1"] })), /Credentials/);
  assert.equal(preflightVerdict({ ...OK, mode: "device", leaks: ["mobile/x.swift:1"], force: true }), null);
  // An invalid Info.plist is no discretion: the build would fail anyway.
  assert.match(String(preflightVerdict({ ...OK, mode: "device", bad: ["Info.plist: broken"], force: true })), /plutil/);
});
