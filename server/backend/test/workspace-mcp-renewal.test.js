// A workspace's `.mcp.json` from the time when the browser of a `claude` the human starts by hand opened a debugging port (toolchain/
// mcp-config.js renewWorkspaceMcpJson, playwright.js opensPort): the server renews at its start exactly what cbase wrote itself.
//
//   (1) Each of the forms cbase used to write, in B's container and outside it, becomes today's: no port in the configuration the entry
//       names; the other servers and other keys of the file stay. A second time nothing is written.
//   (2) Whatever a person changed stays byte for byte: the entry, its arguments, the configuration behind it, a link, a broken file.
//   (3) The start of the server does it, for every workspace; a broken file costs nobody else theirs.
//
// Sabotages (each red): the port no longer looked for, one of the two known entries removed, `--test-type` not ignored (1); the entry or
// the configuration not compared, `isFile` not asked (2); no call in server.js (3).
//
// Run:  CBASE_EMBED_OFFLINE=1 node --test --test-reporter=tap server/backend/test/workspace-mcp-renewal.test.js
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { renewWorkspaceMcpJson } from "../electron/server/toolchain/mcp-config.js";
import { PLAYWRIGHT_CAPABILITIES, playwrightConfigPath, playwrightProfileDir } from "../electron/server/toolchain/playwright.js";
import { json as call, withAgentsServer } from "./agent-harness.mjs";

const PORT = "--remote-debugging-port=0";
// As the versions before wrote them: the configuration and the entry.
const FORMS = {
  "outside the container": { container: false, form: (dir) => ({ launchOptions: { headless: true, args: [PORT] }, contextOptions: { viewport: { width: 1440, height: 900 } }, userDataDir: dir }) },
  "in the container, headless (the first version)": {
    container: true,
    form: (dir) => ({ launchOptions: { headless: true, args: [PORT, "--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"], executablePath: "/usr/bin/chromium" }, contextOptions: { viewport: { width: 1440, height: 900 } }, userDataDir: dir, browserName: "chromium" }),
  },
  ...Object.fromEntries([[], ["--test-type"]].map((more) => [`in the container, on a display${more.length ? ", without the bar" : ""}`, {
    container: true, display: true,
    form: (dir) => ({ launchOptions: { headless: false, args: [PORT, "--window-size=1440,900", "--window-position=0,0", "--force-device-scale-factor=1.5", "--no-sandbox", ...more, "--disable-dev-shm-usage", "--disable-gpu"], executablePath: "/usr/bin/chromium" }, contextOptions: { viewport: null }, userDataDir: dir, browserName: "chromium" }),
  }])),
};
function write(ws, { form, display }) {
  const dir = playwrightProfileDir(ws.id), config = playwrightConfigPath(dir, true);
  fs.mkdirSync(path.dirname(config), { recursive: true });
  fs.writeFileSync(config, JSON.stringify({ browser: form(dir), capabilities: [...PLAYWRIGHT_CAPABILITIES] }, null, 2));
  const args = ["-y", "@playwright/mcp@0.0.84", "--config", config];
  const playwright = display ? { command: "/usr/bin/cbase-display-run", args: ["--display-file", path.join(dir, "cbase-display"), "npx", ...args] } : { command: "npx", args };
  const file = path.join(ws.path, ".mcp.json");
  fs.rmSync(file, { force: true });
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { mine: { command: "x" }, playwright }, note: 1 }, null, 2));
  return { file, config, read: () => [fs.readFileSync(file, "utf8"), fs.readFileSync(config, "utf8")] };
}
async function inContainer(yes, fn) {
  const prior = process.env.CBASE_CONTAINER, chromium = process.env.CBASE_CHROMIUM;
  if (yes) process.env.CBASE_CONTAINER = "1"; else delete process.env.CBASE_CONTAINER;
  delete process.env.CBASE_CHROMIUM;
  try { return await fn(); } finally {
    if (prior === undefined) delete process.env.CBASE_CONTAINER; else process.env.CBASE_CONTAINER = prior;
    if (chromium !== undefined) process.env.CBASE_CHROMIUM = chromium;
  }
}

test("(1)(2) what cbase wrote is renewed, what a person changed stays", () => withAgentsServer(async ({ ws }) => {
  for (const [name, o] of Object.entries(FORMS)) {
    await inContainer(o.container, () => {
      const w = write(ws, o);
      assert.equal(renewWorkspaceMcpJson(ws.path, ws.id), true, name);
      const cfg = JSON.parse(w.read()[0]);
      assert.deepEqual([cfg.mcpServers.mine, cfg.note, Object.keys(cfg.mcpServers)], [{ command: "x" }, 1, ["mine", "playwright"]], name);
      const named = cfg.mcpServers.playwright.args.at(-1);
      assert.doesNotMatch(fs.readFileSync(named, "utf8"), /remote-debugging-port/, name);
      assert.equal(cfg.mcpServers.playwright.args.includes("--display-file"), false);
      const after = w.read();
      assert.equal(renewWorkspaceMcpJson(ws.path, ws.id), false, `${name}: once`);
      assert.deepEqual(w.read(), after);

      const change = (what, fn) => {
        const c = write(ws, o);
        fn(c);
        const before = c.read();
        let renewed = false;
        try { renewed = renewWorkspaceMcpJson(ws.path, ws.id); } catch { /* a broken file: server.js says so */ }
        assert.deepEqual([renewed, c.read()], [false, before], `${name}: ${what}`);
      };
      const edit = (file, fn) => { const v = JSON.parse(fs.readFileSync(file, "utf8")); fn(v); fs.writeFileSync(file, JSON.stringify(v)); };
      change("an argument more", (c) => edit(c.file, (v) => v.mcpServers.playwright.args.push("--isolated")));
      change("an environment", (c) => edit(c.file, (v) => { v.mcpServers.playwright.env = { A: "1" }; }));
      change("another package", (c) => edit(c.file, (v) => { v.mcpServers.playwright.args = v.mcpServers.playwright.args.map((a) => a.replace("@0.0.84", "@latest")); }));
      change("no playwright", (c) => edit(c.file, (v) => { delete v.mcpServers.playwright; }));
      change("a changed window", (c) => edit(c.config, (v) => { v.browser.contextOptions = { viewport: { width: 1, height: 1 } }; }));
      change("a fixed port", (c) => edit(c.config, (v) => { v.browser.launchOptions.args[0] = "--remote-debugging-port=9222"; }));
      change("no JSON", (c) => fs.writeFileSync(c.file, "{"));
      change("a link", (c) => { const real = `${c.file}.real`; fs.renameSync(c.file, real); fs.symlinkSync(real, c.file); });
    });
  }
}));

test("(3) the start of the server renews every workspace", () => withAgentsServer(async (ctx) => {
  const folder = path.join(ctx.root, "second");
  fs.mkdirSync(folder);
  const other = await call(`${ctx.base}/api/workspaces`, { method: "POST", body: JSON.stringify({ name: "Second", path: folder }) });
  const files = [ctx.ws, other].map((w) => write(w, FORMS["outside the container"]));
  fs.writeFileSync(files[0].file, "{");
  await ctx.restart();
  assert.equal(files[0].read()[0], "{");
  assert.doesNotMatch(files[1].read()[1], /remote-debugging-port/);
}));
