// The seam between a run and its browser: what the Playwright MCP server of a REAL turn and of a REAL subagent is told, in a converted
// project (project container, here a stand-in for docker) and outside one. The pieces have their own tests; this one is about what the
// two callers (runs/do-run.js, runs/agents.js → toolchain/mcp-config.js) hand over. Without the token the fence lets nobody through,
// with the wrong instance the browser starts in the wrong container, and with the wrong folder a download lands where nobody looks.
//
// Sabotages (each red): `token` not given to playwrightMcpEntry; `instance` not given to agentBrowserTicket in mcp-config.js, or to userBrowserForRun
// in do-run.js; `cwd` not given to writeMcpConfig in do-run.js, in agents.js.
//
// Waits for states, never for a deadline.
// Run:  CBASE_EMBED_OFFLINE=1 node --test --test-reporter=tap server/backend/test/browser-seam.test.js
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { browserTicket } from "../electron/server/browser-tickets.js";
import { closeAllBrowsers } from "../electron/server/browsers.js";
import { tokenFor } from "../electron/server/projectbox/token.js";
import { instanceFromIdentifier } from "../electron/server/runs/instance.js";
import * as store from "../electron/server/store.js";
import { fakeClaude, json, waitForTruthy, withAgentsServer } from "./agent-harness.mjs";
import { FAKE_CHROMIUM_PATH } from "./fake-chromium.mjs";
import { fakeDocker } from "./fake-docker.mjs";

// The turn starts one subagent in the background; both write down how they were called and stay at their gate.
const WRITE = (name) => `
  { const at = argv.indexOf("--mcp-config"); const mcp = JSON.parse(fs.readFileSync(argv[at + 1], "utf8")).mcpServers.playwright;
    fs.writeFileSync(path.join(LOCATION, "called-${name}.tmp"), JSON.stringify({ cwd: process.cwd(), browser: JSON.parse(fs.readFileSync(mcp.args[mcp.args.indexOf("--config") + 1], "utf8")) }));
    fs.renameSync(path.join(LOCATION, "called-${name}.tmp"), path.join(LOCATION, "called-${name}")); }`;
const claude = fakeClaude({
  main: `
  if (text.includes("GO")) {
    ${WRITE("main")}
    const input = { description: "side", prompt: "look", run_in_background: true };
    say({ type: "assistant", message: { id: "a1", content: [{ type: "tool_use", id: "toolu_ag", name: "mcp__cbase__cbase_agent", input }] } });
    await mcpCall("cbase_agent", input);
    await gate("main");
  }
  finished(); say({ type: "result", result: "done", session_id: "main-session" });`,
  sub: `
    ${WRITE("sub")}
    await gate("sub");
    finished(); say({ type: "result", result: "done", session_id: "sub-session" });`,
});

async function withEnvironment(values, fn) {
  const saved = Object.fromEntries(Object.keys(values).map((k) => [k, process.env[k]]));
  Object.assign(process.env, values);
  try { return await fn(); } finally { for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v; }
}

for (const converted of [true, false]) {
  test(`the browser of a turn and of a subagent, ${converted ? "in a converted project" : "outside one"}`, async () => {
    const docker = await fakeDocker();
    try {
      await withAgentsServer(async (ctx) => {
        const { base, chat, root, ws, dataRoot } = ctx;
        await withEnvironment({ CBASE_CHROMIUM: FAKE_CHROMIUM_PATH, CBASE_CHAT_BROWSER_OFF: "0", ...(converted ? { CBASE_CONTAINER: "1", CBASE_DIND: "1", CBASE_DOCKER_BIN: docker.bin } : {}) }, async () => {
          const folder = path.join(root, "workspace", "till");
          fs.mkdirSync(folder, { recursive: true });
          const project = await ctx.projectWithoutInstance({ name: "Till", path: folder });
          if (converted) {
            const name = `cbase-p-${project.id}`;
            execFileSync(docker.bin, ["run", "-d", "--name", name, "cbase-projectbox:test"], { env: { ...process.env, ...docker.env } });
            store.createProjectInstance({ projectId: project.id, state: "ready", convertedAt: Date.now(), containerId: name, ip: "127.0.0.1", gateway: "127.0.0.1", subnet: "10.230.5.0/24" });
          }
          await json(`${base}/api/chats/${chat.id}`, { method: "PATCH", body: JSON.stringify({ projectId: project.id }) });
          await json(`${base}/api/chats/${chat.id}/message`, { method: "POST", body: JSON.stringify({ text: "GO" }) });
          try {
            for (const who of ["main", "sub"]) {
              await ctx.gate.reached(who);
              const file = path.join(root, `called-${who}`);
              await waitForTruthy(() => fs.existsSync(file), `${who} has said how it was called`);
              const { cwd, browser: { browser, outputDir } } = JSON.parse(fs.readFileSync(file, "utf8"));
              const entry = browserTicket(browser.cdpEndpoint.split("/").at(-1));
              assert.ok(entry, `${who}: ${browser.cdpEndpoint}`);
              assert.equal(entry.agentId === "", who === "main");
              if (converted) {
                const identifier = `${project.id}/main`;
                assert.ok(instanceFromIdentifier(identifier), "the instrument");
                assert.deepEqual(browser.cdpHeaders, { "x-cbase-token": tokenFor(instanceFromIdentifier(identifier)) }, `${who}: the token of its container`);
                assert.equal(entry.instance, identifier, `${who}: only from there, and there it starts`);
                assert.equal(outputDir, path.join(dataRoot, "data", "projects", project.id, "outputs", chat.id, "playwright"), `${who}: the chat's output folder`);
              } else {
                assert.equal(browser.cdpHeaders, undefined, who);
                assert.equal(entry.instance, "", who);
                assert.deepEqual([fs.realpathSync(path.dirname(outputDir)), path.basename(outputDir)], [fs.realpathSync(cwd), ".playwright-mcp"], `${who}: where the server would put it itself`);
              }
            }
          } finally { ctx.gate.open("sub"); ctx.gate.open("main"); await ctx.waitForQuiet(); await closeAllBrowsers(); }
        });
      }, { claude });
    } finally { docker.cleanUp(); }
  });
}
