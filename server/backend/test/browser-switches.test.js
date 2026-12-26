// The switches of an agent's own browser against those the pinned Playwright MCP server would start one with (server/browser-launch.js).
// B starts that browser since it opens no debugging port; what a page finds in it is to stay what Playwright's own had: no background
// downloads, WebGL without a graphics card, popups, `navigator.webdriver` false. The real server says it itself: its "browser" is a script
// that writes down how it was called.
//
//   (1) Every switch of Playwright's is there, headless and on a display, or named here with the reason why not. A new version that adds
//       one is red. Ours that Playwright does not have are named too.
//   (2) In the container WebGL comes back for every browser that runs with --disable-gpu, a human's too.
//
// Sabotages (each red): one of AGENT_SWITCHES removed, one changed, one added, agentHeadless empty (1); --enable-unsafe-swiftshader taken off the container's (2).
// Run:  node --test --test-reporter=tap server/backend/test/browser-switches.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { browserSwitches } from "../electron/server/browser-launch.js";
import { startMcp } from "./playwright-mcp.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-switches-"));
test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const window = { w: 1440, h: 900 };

// How the pinned server starts a browser with this configuration.
async function playwrights(headless) {
  const dir = fs.mkdtempSync(path.join(root, "pw-"));
  const said = path.join(dir, "argv"), stub = path.join(dir, "browser"), config = path.join(dir, "config.json");
  fs.writeFileSync(stub, `#!/bin/sh\nprintf '%s\\n' "$@" > "${said}"\nexit 1\n`, { mode: 0o755 });
  fs.writeFileSync(config, JSON.stringify({ browser: { browserName: "chromium", userDataDir: path.join(dir, "profile"), launchOptions: { headless, executablePath: stub } } }));
  const mcp = startMcp(config, { cwd: dir });
  try {
    await mcp.start();
    await mcp.answer("browser_navigate", { url: "about:blank" }); // fails: the stub is no browser
    return fs.readFileSync(said, "utf8").trim().split("\n");
  } finally { mcp.kill(); }
}

for (const shown of [false, true]) {
  test(`(1) an agent's browser ${shown ? "on a display" : "without one"} has the switches of Playwright's own`, async () => {
    const theirs = await playwrights(!shown);
    assert.ok(theirs.length > 30, `the instrument: ${theirs.length} switches`);
    const ours = browserSwitches({ profileDir: "/p", window, agent: true, shown });
    const missing = theirs.filter((x) => !ours.includes(x)).map((x) => x.replace(/^(--user-data-dir)=.*/, "$1"));
    assert.deepEqual(missing.toSorted(), [
      "--user-data-dir", // the profile, ours has its own
      "about:blank", // the first page, launchBrowser puts it behind
      ...(theirs.includes("--no-sandbox") ? ["--no-sandbox"] : []), // ours only in the container (tools/check/sandbox-condition.test.mjs)
      ...(shown ? [] : ["--headless", // =new says the same
        "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4"]), // ours adds the light scheme
    ].toSorted());
    const blink = (list) => list.find((x) => x.startsWith("--blink-settings=")) || "";
    if (!shown) assert.ok(blink(ours).startsWith(blink(theirs)), "the hover settings are the same");
    const more = ours.filter((x) => !theirs.includes(x)).map((x) => x.replace(/=.*/, ""));
    assert.deepEqual(more.toSorted(), [
      "--user-data-dir",
      "--disable-extensions", // a script of one sees every page; Playwright has the switch, its MCP server takes it off
      "--disable-session-crashed-bubble", // B ends browsers hard when they hang
      "--window-position", "--window-size", // the size Playwright emulates or its configuration gave
      ...(shown ? ["--force-device-scale-factor"] : ["--headless", "--blink-settings", "--screen-info"]),
    ].toSorted());
    assert.equal(new Set(ours.map((x) => x.replace(/=.*/, ""))).size, ours.length, "none twice: Chromium takes only the last one");
  });
}

test("(2) WebGL where the graphics card is switched off", () => {
  const prior = process.env.CBASE_CONTAINER;
  process.env.CBASE_CONTAINER = "1";
  try {
    for (const agent of [false, true]) {
      const all = browserSwitches({ profileDir: "/p", window, agent, shown: true });
      assert.ok(all.includes("--disable-gpu") && all.includes("--enable-unsafe-swiftshader"), `agent: ${agent}`);
    }
  } finally { if (prior === undefined) delete process.env.CBASE_CONTAINER; else process.env.CBASE_CONTAINER = prior; }
});
