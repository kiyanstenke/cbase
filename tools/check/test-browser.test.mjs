// Which browser the tests run in (lib/test-browser.mjs): on a Mac the newest build Playwright has for tests, never the installed Chrome.
// Counter-tests: sorted as text (999 before 1234), a folder without the program taken, CBASE_CHROMIUM overwritten ⇒ each red; and
// check.mjs has to hand it to the suites.
//
// Run:  node --test --test-reporter=tap tools/check/test-browser.test.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { testBrowser } from "./lib/test-browser.mjs";

test("the newest build that is really there, on a Mac, unless one is named", (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-test-browser-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cache = path.join(home, "Library", "Caches", "ms-playwright"), app = (n, dir, name) => path.join(cache, `chromium-${n}`, dir, `${name}.app`, "Contents", "MacOS", name);
  const pick = (over = {}) => testBrowser({ env: {}, platform: "darwin", home, ...over });
  assert.equal(pick(), "", "nothing downloaded");
  const old = app(999, "chrome-mac", "Chromium"), fresh = app(1234, "chrome-mac-arm64", "Google Chrome for Testing");
  for (const f of [old, fresh]) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, ""); }
  for (const d of ["chromium-1300", "chromium_headless_shell-1400", "ffmpeg-1500"]) fs.mkdirSync(path.join(cache, d)); // broken off, or something else
  assert.equal(pick(), fresh);
  fs.rmSync(fresh);
  assert.equal(pick(), old);
  assert.equal(pick({ env: { CBASE_CHROMIUM: "/named" } }), "/named");
  assert.equal(pick({ platform: "linux" }), "");
});

test("the gate hands it to the suites", () => {
  const check = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "targets", "check.mjs"), "utf8");
  assert.match(check, /const browser = testBrowser\(\);\n\s+if \(browser\) testEnv\.CBASE_CHROMIUM = browser;/);
});
