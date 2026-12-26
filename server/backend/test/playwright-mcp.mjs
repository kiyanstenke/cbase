// The pinned Playwright MCP server as a test drives it: the way a CLI starts it, over stdio. Offline — from the npx cache.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";

export const PW_MCP = "@playwright/mcp@0.0.86"; // = toolchain/playwright.js PLAYWRIGHT_MCP_VERSION

/** The bundle of the pinned version's playwright-core, for guards that read what it sends or starts. From the npx cache, as the server itself. */
export function playwrightCoreFile() {
  const print = "console.log(require.resolve('playwright-core/package.json', { paths: process.env.PATH.split(require('path').delimiter) }))";
  const pkg = execFileSync(process.env.NPX_BIN || "npx", ["-y", "-p", PW_MCP, "node", "-e", print], { encoding: "utf8" }).trim();
  return path.join(path.dirname(pkg), "lib", "coreBundle.js");
}

// The real @playwright/mcp over stdio — the way the CLI starts it (npx -y <package> --config <file>).
export function startMcp(cfgFile, { cwd = undefined } = {}) {
  const child = spawn(process.env.NPX_BIN || "npx", ["-y", PW_MCP, "--config", cfgFile], { cwd, stdio: ["pipe", "pipe", "pipe"] });
  let buf = "";
  let stderr = "";
  const wait = new Map();
  let nid = 1;
  let end = null;
  const ended = new Promise((r) => child.on("exit", (code, sig) => { end = `${code}/${sig}`; for (const f of wait.values()) f({ error: { message: `MCP ended ${end}: ${stderr.slice(-400)}` } }); r(end); }));
  child.stderr.on("data", (d) => { stderr += d; });
  child.stdout.on("data", (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf("\n")) >= 0) {
      const row = buf.slice(0, i); buf = buf.slice(i + 1);
      try { const m = JSON.parse(row); wait.get(m.id)?.(m); wait.delete(m.id); } catch { /* not a JSON line */ }
    }
  });
  const rpc = (method, params) => new Promise((resolve) => {
    if (end) return resolve({ error: { message: `MCP ended ${end}` } });
    const id = nid++;
    wait.set(id, resolve);
    child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  });
  // The answer of a tool, also when it is an error.
  const answer = async (name, args = {}) => {
    const r = await rpc("tools/call", { name, arguments: args });
    assert.ok(!r.error, `${name}: ${JSON.stringify(r.error)}`);
    const text = r.result?.content?.map((c) => c.text || "").join("\n") || "";
    return { text, failed: Boolean(r.result?.isError) || text.startsWith("### Error") };
  };
  const tool = async (name, args = {}) => {
    const { text, failed } = await answer(name, args);
    assert.ok(!failed, `${name}: ${text.slice(0, 300)}`); // a tool error is no result
    return text;
  };
  return {
    async start() {
      const r = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "cbase-test", version: "1" } });
      assert.ok(!r.error, `initialize: ${JSON.stringify(r.error)} ${stderr.slice(-400)}`);
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) + "\n");
    },
    async tools() { const r = await rpc("tools/list", {}); assert.ok(!r.error, JSON.stringify(r.error)); return (r.result?.tools || []).map((x) => x.name); },
    tool, answer,
    // The end of a turn: the CLI closes stdin (measured: SIGTERM has the same effect).
    async end() { child.stdin.end(); return ended; },
    kill() { try { child.kill("SIGKILL"); } catch { /* already gone */ } },
  };
}
