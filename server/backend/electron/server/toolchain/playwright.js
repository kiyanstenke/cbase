// Playwright MCP: pinned version, prewarming, entry point, configuration and profile paths, browser modes and
// resolveChatHeadless (visibility of the browser per chat).

import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { prepareStreamedProfile, workspaceProfileDir } from "../browser-profiles.js";
import * as store from "../store.js";
import { DIRS } from "../app-state.js";
import { playwrightConfigFile } from "../runs/runtime-location.js";
import { writeInRuntimeFolder } from "../runs/runtime-write.js";


// Playwright MCP for browser debugging (official @playwright/mcp, started via npx).
// It starts NO browser in a run: it connects to one of the backend's (browsers.js), through a gate with a ticket — the address and, in
// a project container, its token are in the configuration file. The browser itself starts with the first tool that needs it. No
// browser opens a debugging port, so no other process can reach one.
// Only without a chat (the `.mcp.json` in a workspace folder, for a `claude` the human starts there) the server starts a browser itself:
// the backend may not even know that it runs. That browser has no debugging port either and is therefore in no browser list.
// userDataDir = its persistent profile, deliberately under the app data folder instead of ~/Library/Caches (which macOS may purge
// under storage pressure) → lasting logins.
// Configured through a --config file instead of CLI flags: headers and launch arguments exist only there.
//
// Version PINNED instead of @latest: npx resolves "latest" through the registry on EVERY start — and the server is started
// anew for every chat turn or workflow step (per CLI process). The local cbase MCP connected at once while playwright hung as
// "pending" and then reported all tools as "readded" — an agent read that as "server constantly disconnecting" and avoided the
// browser entirely. An exact version comes from the npx cache without network; it is updated deliberately with an app update.
const PLAYWRIGHT_MCP_VERSION = "0.0.86";
const playwrightMcpPkg = `@playwright/mcp@${PLAYWRIGHT_MCP_VERSION}`;
// Fill the cache once in the background so that even the FIRST browser chat connects at once.
const prewarmPlaywrightMcp = () => {
  try {
    execFile(process.env.NPX_BIN || "npx", ["-y", playwrightMcpPkg, "--version"], { timeout: 300_000 }, () => {});
  } catch { /* best effort — on failure the first real start downloads it */ }
};
// `output`: the folder for screenshots, recordings and downloads (devtools/agent-browser.js playwrightOutput); without it the key is
// absent and the server takes `.playwright-mcp/` in its working folder.
//
// `gate` ({ address, token }): the way to the backend's browser. No `userDataDir`, no `launchOptions` (they would apply only to a
// launch); `userDataDir` then only names the configuration file. At the end Playwright only disconnects.
//
// Tools and window: by default the MCP exposes only the `core*` groups (click, type, tabs, navigation, snapshot, screenshot,
// console, network list, evaluate). Added via `PLAYWRIGHT_CAPABILITIES`: `network` (mock responses, offline), `storage`
// (cookies, local/sessionStorage, login state), `testing` (assertions, locators for e2e tests), `vision` (mouse by
// coordinates — canvases like the workflow editor). Deliberately NOT: `devtools` (video, trace), `pdf`, `config` — rarely
// needed, and every description costs context every turn. The window of the agent's OWN browser is 1440×900 (desktop layouts
// as a human sees them; default 1280×720); never at the chat's browser — the human's window applies there.
const PLAYWRIGHT_CAPABILITIES = Object.freeze(["network", "storage", "testing", "vision"]);
const PLAYWRIGHT_WINDOW = Object.freeze({ width: 1440, height: 900 });
// How long the server waits for the gate: above the longest time a browser can be locked (browsers.js LOCK_TAKING_MS, LOCK_DEADLINE_MS, its grace and what `unlock` takes) or
// needs to start. The default of 30 s would fail the call that has to wait.
const GATE_TIMEOUT_MS = 150_000;
// How long a client waits for ONE call of the tools: the wait at the gate, and then what a call needs for its own work. Without it each
// provider has its own default, and a shorter one than the gate cuts off the call that waits for a sign-in, without the notice why.
const CALL_TIMEOUT_MS = GATE_TIMEOUT_MS + 120_000;
// In the container a browser of its own runs HEADFUL on a virtual display (cbase-display-run: Xvfb + openbox), as the backend's do.
// Outside it (a developer's Mac) headless.
const DISPLAY_RUN = "/usr/bin/cbase-display-run";
const DISPLAY_SCALE = 1.5; // = browser-display.js DISPLAY_SCALE (a leaf here: no import of the browser module)
const playwrightMcpEntry = (npxCmd, { headless = true, userDataDir = "", output = "", gate = null } = {}) => {
  const cfg = gate ? connection(gate) : ownBrowser({ headless, userDataDir });
  if (!gate && onDisplay(userDataDir)) prepareStreamedProfile(userDataDir); // no "Restore pages?" (browser-profiles.js)
  cfg.capabilities = [...PLAYWRIGHT_CAPABILITIES];
  if (output) cfg.outputDir = output;
  const cfgPath = playwrightConfigPath(userDataDir, headless);
  // In a project's runtime folder (`<runtime>/playwright-configs/…`) via the descriptor (runs/runtime-write.js): a link in
  // place of the file or folder would otherwise make B write the configuration through a file of B. Otherwise directly.
  if (!writeInRuntimeFolder(cfgPath, JSON.stringify(cfg, null, 2))) {
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  }
  const mcpArgs = ["-y", playwrightMcpPkg, "--config", cfgPath];
  if (gate) return { command: npxCmd, args: mcpArgs, timeout: CALL_TIMEOUT_MS };
  return inContainer() ? { command: DISPLAY_RUN, args: [npxCmd, ...mcpArgs] } : { command: npxCmd, args: mcpArgs };
};
const inContainer = () => process.env.CBASE_CONTAINER === "1";
function connection({ address, token = "" }) {
  // The token of the project container: from there the backend lets nothing pass without it (projectbox/fence.js).
  const headers = token ? { cdpHeaders: { "x-cbase-token": String(token) } } : {};
  return { browser: { browserName: "chromium", cdpEndpoint: String(address), ...headers, cdpTimeout: GATE_TIMEOUT_MS } };
}
const onDisplay = (userDataDir) => inContainer() && Boolean(userDataDir);
function ownBrowser({ headless, userDataDir, shown = onDisplay(userDataDir) }) {
  const cfg = shown
    ? { browser: { launchOptions: { headless: false, args: [`--window-size=${PLAYWRIGHT_WINDOW.width},${PLAYWRIGHT_WINDOW.height}`, "--window-position=0,0", `--force-device-scale-factor=${DISPLAY_SCALE}`] }, contextOptions: { viewport: null } } }
    : { browser: { launchOptions: { headless: !!headless, args: [] }, contextOptions: { viewport: { ...PLAYWRIGHT_WINDOW } } } };
  if (userDataDir) cfg.browser.userDataDir = userDataDir;
  if (inContainer()) {
    // There is no Google Chrome in the container — use the apt Chromium explicitly.
    cfg.browser.browserName = "chromium";
    cfg.browser.launchOptions.executablePath = process.env.CBASE_CHROMIUM || "/usr/bin/chromium";
    // --test-type: without it the shown browser carries Chromium's warning bar about the missing sandbox (as the user's, browsers.js).
    cfg.browser.launchOptions.args.push("--no-sandbox", "--test-type", "--disable-dev-shm-usage", "--disable-gpu");
  }
  return cfg;
}
/**
 * Is `entry` (of a `.mcp.json`) the one cbase wrote for this profile while the browser still opened a debugging port? Then nobody has
 * changed it, and it may be renewed: the port stands in the configuration file it names, and with it every process on the machine could
 * reach the browser. `false` for a renewed one and for everything a person has changed, in the entry or in that file.
 */
const PORT = "--remote-debugging-port=0";
function opensPort(entry, { headless = true, userDataDir }) {
  const cfgPath = playwrightConfigPath(userDataDir, headless);
  const tail = ["-y", "@playwright/mcp", "--config", cfgPath];
  const known = [{ command: "npx", args: tail }, { command: DISPLAY_RUN, args: ["--display-file", path.join(userDataDir, "cbase-display"), "npx", ...tail] }];
  const said = { ...entry, args: Array.isArray(entry?.args) ? entry.args.map((a) => String(a).replace(/^(@playwright\/mcp)@\d+\.\d+\.\d+$/, "$1")) : null };
  if (!known.some((k) => isDeepStrictEqual(k, said))) return false;
  let cfg;
  try { cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8")); } catch { return false; }
  // Two shapes over time, headless and on a display; `--test-type` came later.
  const plain = (c) => ({ ...c, browser: { ...c.browser, launchOptions: { ...c.browser.launchOptions, args: c.browser.launchOptions.args.filter((a) => a !== PORT && a !== "--test-type") } } });
  return Boolean(cfg?.browser?.launchOptions?.args?.includes?.(PORT)) && [false, inContainer()].some((shown) => (
    isDeepStrictEqual(plain(cfg), plain({ ...ownBrowser({ headless, userDataDir, shown }), capabilities: [...PLAYWRIGHT_CAPABILITIES] }))));
}
// Config file per profile and visibility (h=headless, s=shown) — the cleanup path when deleting a chat needs this name too,
// hence its own function. It lives next to the profile root of its profile (in the project's runtime folder if the profile
// is there) — runs/runtime-location.js.
const playwrightConfigPath = (userDataDir, headless) => playwrightConfigFile(userDataDir, headless);
// Whether the Playwright browser runs headless (background): ALWAYS. The setting `playwright_headless` and the column
// `chats.browser_mode` remain but have no effect — watching and intervening goes through the browser stream.
const playwrightHeadless = () => true;
// Root of the profiles of manual `claude` calls, one per workspace (under the app data folder, not ~/Library/Caches). It stays FLAT, also for
// converted projects — the named exception of the path guard
// (server/backend/test/runtime-location.test.js). The profiles of chats and subagents live in their chat's runtime folder
// (runs/runtime-location.js playwrightProfileRoot) — flat, the same root as here.
const loginStockRoot = () => path.join(DIRS.data, "playwright-profiles");
// Workspace profile: that of manual claude calls in the workspace folder or a project's below it (writeWorkspaceMcpJson). What they sign in to stays in it: nobody
// can say for which project it was, so it exchanges nothing with the browsers of cbase (logins/forget.js byHandProfile). Chats do NOT browse in it — each gets
// its own profile (browser-profiles.js).
const playwrightProfileDir = (workspaceId) => workspaceProfileDir(loginStockRoot(), workspaceId);
// The visibility per chat (column chats.browser_mode: '', 'shown', 'hidden') no longer applies; every chat is headless
// whatever it says. `BROWSER_MODES` remains the list of values a PATCH accepts (legacy data).
const BROWSER_MODES = ["", "shown", "hidden"];
const resolveChatHeadless = (_chat) => playwrightHeadless();

export { BROWSER_MODES, PLAYWRIGHT_CAPABILITIES, PLAYWRIGHT_WINDOW, loginStockRoot, opensPort, playwrightConfigPath, playwrightHeadless, playwrightMcpEntry, playwrightProfileDir, prewarmPlaywrightMcp, resolveChatHeadless };
