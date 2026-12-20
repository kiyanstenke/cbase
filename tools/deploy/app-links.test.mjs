// Universal Links in the deploy (spec "Datei-Viewer" E14):
//   (1) `appLinksAssociation` (targets/web.mjs): the app id is team + bundle id; only `/workspaces/*` links WITH `view=` open the app
//       (every other address of the server stays in the browser); no file without a well-formed team.
//   (2) the build scripts: every app build sources mobile/tools/prepare-build.sh (the file viewer is built first; with
//       CBASE_LINK_DOMAIN the associated domain), and every building xcodebuild call carries ${LINK_SETTING}; the mobile deploy hands
//       `mobile.linkDomain` over and builds the viewer before the UI tests.
// Counter-tests: each sabotage is caught.
//
// Run:  node --test tools/deploy/app-links.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appLinksAssociation } from "./targets/web.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (...p) => fs.readFileSync(path.join(REPO, ...p), "utf8");

function checkAssociation(make) {
  const raw = make("ABCDE12345", "dev.cbase.mobile");
  const a = JSON.parse(raw);
  const d = a.applinks.details;
  assert.equal(d.length, 1);
  assert.deepEqual(d[0].appIDs, ["ABCDE12345.dev.cbase.mobile"]);
  assert.deepEqual(d[0].components.map((c) => [c["/"], c["?"]]), [["/workspaces/*", { view: "?*" }]], "only file links");
  assert.equal(make("", "dev.cbase.mobile"), null, "no team: no file");
  assert.equal(make("abc", "dev.cbase.mobile"), null, "a malformed team: no file");
  assert.equal(make("ABCDE12345", "x/y"), null, "a malformed bundle id: no file");
}

function checkScripts(files, deploy) {
  for (const [name, s] of Object.entries(files)) {
    assert.match(s, /\. "\$SCRIPT_DIR\/tools\/prepare-build\.sh"/, `${name} builds the viewer first`);
    const builds = s.split(/\nxcodebuild /).slice(1).filter((c) => !/-exportArchive/.test(c.split("\n\n")[0]));
    assert.ok(builds.length > 0, `${name}: an xcodebuild (declaration)`);
    for (const c of builds) assert.match(c.split("\n\n")[0], /\$\{LINK_SETTING\}/, `${name}: every building xcodebuild carries the link entitlements`);
  }
  assert.match(deploy, /vars\.push\(`CBASE_LINK_DOMAIN=\$\{config\.mobile\.linkDomain\}`\)/, "the mobile deploy hands the link domain over");
  assert.match(deploy, /viewer-app\.mjs/, "the UI-test build builds the viewer");
}

const SCRIPTS = Object.fromEntries(["refresh-on-iphone.command", "make-ipa.command", "deploy-testflight.command"].map((f) => [f, read("mobile", f)]));
const DEPLOY = read("tools", "deploy", "targets", "mobile.mjs");

test("(1) the association file", () => checkAssociation(appLinksAssociation));

test("(2) the build scripts build the viewer and carry the link entitlements", () => {
  checkScripts(SCRIPTS, DEPLOY);
  const prep = read("mobile", "tools", "prepare-build.sh");
  assert.match(prep, /web\/tools\/viewer-app\.mjs/);
  assert.match(prep, /exit 1; \}/, "a failed viewer build stops the app build");
  assert.match(prep, /applinks:\$CBASE_LINK_DOMAIN/);
});

test("counter-tests: each sabotage is caught", () => {
  const ok = (f) => { try { f(); return true; } catch { return false; } };
  const cases = {
    "every path opens the app": () => checkAssociation((t, b) => appLinksAssociation(t, b)?.replace('"?": {\n                "view": "?*"\n              },', "")),
    "a script without the viewer": () => checkScripts({ ...SCRIPTS, "make-ipa.command": SCRIPTS["make-ipa.command"].replace('. "$SCRIPT_DIR/tools/prepare-build.sh"', "") }, DEPLOY),
    "a build without the link entitlements": () => checkScripts({ ...SCRIPTS, "refresh-on-iphone.command": SCRIPTS["refresh-on-iphone.command"].replace(" ${LINK_SETTING}", "") }, DEPLOY),
    "the domain not handed over": () => checkScripts(SCRIPTS, DEPLOY.replace("vars.push(`CBASE_LINK_DOMAIN=${config.mobile.linkDomain}`)", "void 0")),
  };
  const green = Object.entries(cases).filter(([, f]) => ok(f)).map(([n]) => n);
  assert.deepEqual(green, [], "these sabotages stayed green");
});
