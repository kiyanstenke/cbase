// The window for connected machines in the real Electron: what Chromium keeps to, and what a gateway sees of the requests behind it (machine-app/main.mjs, one run for the whole file). The
// decisions stand in machine-window.test.mjs and machine-connect.test.mjs. Without Electron's own binary there is nothing to start: on a system other than macOS it is skipped.
//
// SABOTAGES seen red: the filter of the session AND the CSP (either alone holds); `trusted-types` out of page.html; `setWindowOpenHandler` out of machine.js (a navigation is held twice, by its events and by the session: machine-window.test.mjs);
// `credentials: "omit"` out of packageFetch; `redirect: "error"` out of machine/gateway.js.
import test, { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { DE } from "../machine/i18n-de.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const skip = process.platform === "darwin" ? false : "the app is one for macOS";
let running = null;
after(() => { running?.kill("SIGKILL"); });

async function run() {
  const pkg = path.join(here, "..", "node_modules", "electron"), binary = path.join(pkg, "dist", fs.readFileSync(path.join(pkg, "path.txt"), "utf8").trim());
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-")), out = path.join(data, "seen.json");
  const env = { ...process.env, CBASE_BENCH_OUT: out, CBASE_BENCH_DATA: path.join(data, "profile") };
  for (const k of ["ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "NODE_TEST_CONTEXT"]) delete env[k];
  try {
    running = spawn(binary, [path.join(here, "machine-app"), "-ApplePersistenceIgnoreState", "YES"], { env, stdio: "ignore" });
    await new Promise((resolve, reject) => { running.once("exit", resolve); running.once("error", reject); });
    return JSON.parse(fs.readFileSync(out, "utf8"));
  } finally { running = null; fs.rmSync(data, { recursive: true, force: true, maxRetries: 5 }); }
}
const seen = skip ? null : await run();

test("the bench went through to its end, and nothing was installed", { skip }, () => {
  assert.equal(seen.error, undefined);
  assert.deepEqual(seen.status, { installed: false, id: null, server: null, state: "none" });
  assert.deepEqual(seen.home, []);
});

test("the page runs under its own policy: drawn, styled, in the language of the web client, and an app nobody signed connects nothing", { skip }, () => {
  assert.ok(seen.page.text.includes(DE["This copy of the app is not signed, so it cannot check who made the service. Connect with a signed one."]), seen.page.text);
  assert.deepEqual([seen.page.radius, seen.page.bridge, seen.page.node, seen.page.lang], ["999px", ["call", "onEvent"], "undefinedundefined", "de"]);
  assert.deepEqual(seen.faults, []);
});

test("nothing comes in and nothing goes out of the page, whatever runs in it", { skip }, () => {
  assert.deepEqual(seen.tries, ["refused", "refused", "null", "refused", "refused"]);
  assert.deepEqual([seen.still, seen.heard, seen.stands, seen.left], [true, 0, true, [true, false]]);
});

test("the gateway hears the app and not a page; the package is loaded without the session, whole, and never from elsewhere", { skip }, () => {
  const [pairing, whole, moved] = seen.requests;
  assert.deepEqual(pairing.slice(0, 2), ["POST", "/gw/machines/pairings"]);
  assert.deepEqual([pairing[2].cookie, pairing[2].origin, [null, "none"].includes(pairing[2].site)], ["cbase_gw=session-placeholder", null, true], JSON.stringify(pairing));
  assert.deepEqual([whole[2].cookie, moved[2].cookie, seen.whole, seen.redirected, seen.aborted, seen.requests.length], [null, null, true, "refused", "refused", 3]);
});
