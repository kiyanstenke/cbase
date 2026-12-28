// The start of a streamed browser: its program, its profile folder, its switches, its process and the pipe to it. browsers.js holds
// the sessions; it calls `launchBrowser` for the browsers of humans (chat, workspace, project) and for those of the agents alike.
//
// NO PORT. Every browser is started with `--remote-debugging-pipe`: it speaks the debugging protocol on its descriptors 3 and 4, and
// B holds the other ends (browser-gate.js). A port would be open to every process on the same loopback, in a project container to
// every process of the project. On B's side the two are always the child's stdin and stdout, because a start in a project container is
// a `docker exec`, which carries nothing else. Who maps them to 3 and 4 depends on the place:
//   with a display      cbase-display-run --cdp-pipe (server/backend/cbase-display-run);
//   without one         a one-line shell (PIPE) that replaces itself with the browser: same pid, same process group;
//   project container   its image can be older than B: it is recreated only when idle (projectbox/recreate.js), and a script without
//                       `--cdp-pipe` would take that word for the program. So the start asks the script in the container (ANY_IMAGE)
//                       and otherwise puts PIPE behind it, which every version runs.
// Nothing but the protocol may reach stdout. Guard: server/backend/test/browser-launch.test.js.
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { CdpGate } from "./browser-gate.js";
import { DISPLAY_RUN, DISPLAY_SCALE, displayFromText, displayRunner } from "./browser-display.js";
import { browserCall } from "./browser-process.js";
import { prepareStreamedProfile } from "./browser-profiles.js";
import { T } from "./i18n.js";
import { createFolderInRuntimeFolder, removeInRuntimeFolder } from "./runs/runtime-write.js";
import { inProject } from "./runtime/inProject.js";
import { endGroup, trackGroup } from "./runtime/process-group.js";

const inContainer = () => process.env.CBASE_CONTAINER === "1";

// ── Find the Chromium binary ─────────────────────────────────────────────────
/** The program, or null. A browser that is named (CBASE_CHROMIUM) is the only one: if it is not there, none starts, rather than the person's own. */
export function resolveChromium() {
  const named = process.env.CBASE_CHROMIUM, cands = [];
  if (named) return fs.existsSync(named) ? named : null;
  if (process.platform === "darwin") {
    cands.push(
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    );
    // Playwright cache (if no Chrome is installed)
    const cache = path.join(process.env.HOME || "", "Library", "Caches", "ms-playwright");
    try {
      for (const d of fs.readdirSync(cache)) {
        if (!d.startsWith("chromium-")) continue;
        for (const sub of ["chrome-mac/Chromium.app/Contents/MacOS/Chromium", "chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium"])
          cands.push(path.join(cache, d, sub));
      }
    } catch { /* no cache */ }
  } else {
    cands.push("/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome");
  }
  for (const c of cands) { if (fs.existsSync(c)) return c; }
  return null;
}

// The profile folder before the start. In the runtime folder without links (runs/runtime-write.js): `browser-profiles → /somewhere`
// would otherwise create the folder in B, and the lock files below would fall there — also those of a LIVING Chromium in B, whose
// profile a second browser would then open. If the path leads out, no browser starts (EOUTSIDE). Otherwise as before.
export function profilePrepare(profileDir) {
  if (!createFolderInRuntimeFolder(profileDir)) fs.mkdirSync(profileDir, { recursive: true });
  // Remove orphaned singleton locks: if the container is ended hard (docker rm -f, idle stop), Chromium does not clean up its locks; on
  // restart the container has another hostname → Chromium refuses the profile ("in use by another computer"). Our ensure refcount
  // guarantees that never two instances open the same profile.
  // DevToolsActivePort is a leftover of the time when the browsers had a debugging port; nobody reads it any more.
  for (const f of ["SingletonLock", "SingletonSocket", "SingletonCookie", "DevToolsActivePort"]) {
    try { if (!removeInRuntimeFolder(path.join(profileDir, f))) fs.rmSync(path.join(profileDir, f), { force: true }); } catch { /* ignore */ }
  }
}

// stdin and stdout become the descriptors 3 and 4 of the program behind it.
const PIPE = 'exec "$@" 3<&0 4>&1 </dev/null >/dev/null';
// $0 is the display script of the container.
const ANY_IMAGE = `if grep -q -e --cdp-pipe "$0"; then exec "$0" --cdp-pipe "$@"; else exec "$0" sh -c '${PIPE}' sh "$@"; fi`;

/**
 * The call with the way to the pipe in front of the browser `bin`: `bin …` becomes `<prefix> bin …`, `setpriv … -- bin …` becomes
 * `setpriv … -- <prefix> bin …` (the death signal then hits the prefix; the group end reaches all of them).
 */
export function pipeCall(call, bin, { runner = null, instance = null } = {}) {
  const prefix = !runner ? ["sh", "-c", PIPE, "sh"] : instance ? ["sh", "-c", ANY_IMAGE, runner] : [runner, "--cdp-pipe"];
  const all = [call.cmd, ...call.args];
  const i = all.indexOf(bin);
  const [cmd, ...args] = i < 0 ? all : [...all.slice(0, i), ...prefix, ...all.slice(i)];
  return { ...call, cmd, args };
}

// The browser of an agent gets what Playwright gives a browser it starts itself: background downloads off, a popup without a click, a page
// that keeps running while another tab is in front, WebGL without a graphics card. Word for word the list of the pinned version, bound to
// it by server/backend/test/browser-switches.test.js; the last one is what its MCP server adds (`navigator.webdriver` stays false).
const AGENT_SWITCHES = Object.freeze([
  "--disable-field-trial-config", "--disable-background-networking", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
  "--disable-breakpad", "--disable-component-update", "--disable-default-apps",
  "--disable-dev-shm-usage", "--disable-edgeupdater",
  `--disable-features=${["AvoidUnnecessaryBeforeUnloadCheckSync", "DestroyProfileOnBrowserClose", "HttpsUpgrades", "HttpsFirstBalancedModeAutoEnable",
    "LensOverlay", "MediaRouter", "PaintHolding", "ThirdPartyStoragePartitioning", "AvoidCorsURLLoaderRestartOnRedirect", "TcpPortRandomizationWin",
    "OptimizationHints", "NetworkTimeServiceQuerying", "AimEnabled", "PreconnectToSearch", "msForceBrowserSignIn",
    "msEdgeUpdateLaunchServicesPreferredVersion"].join(",")}`,
  "--enable-features=CDPScreenshotNewSurface,SkipListAccountsWithoutGaiaCookies",
  "--allow-pre-commit-input", "--disable-hang-monitor", "--disable-ipc-flooding-protection", "--disable-popup-blocking", "--disable-prompt-on-repost",
  "--disable-renderer-backgrounding", "--disable-updater-scheduler", "--force-color-profile=srgb", "--metrics-recording-only",
  "--optimization-guide-performance-class=8", "--no-service-autorun", "--disable-search-engine-choice-screen",
  "--unsafely-disable-devtools-self-xss-warnings", "--enable-unsafe-swiftshader", "--edge-skip-compat-layer-relaunch", "--disable-stack-profiler",
  "--disable-infobars", "--disable-sync", "--do-not-de-elevate",
  "--disable-blink-features=AutomationControlled",
]);
// The same without a display. Playwright then set the page to its window's size, scale 1 and a light scheme by emulation; here the browser
// itself is that way: the screen is the window, the window that much higher than the page as its frame, and the last blink setting is "light".
const HEADLESS_FRAME = 87;
const agentHeadless = ({ w, h }) => ["--hide-scrollbars", "--mute-audio",
  "--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4,preferredColorScheme=1",
  `--window-size=${w},${h + HEADLESS_FRAME}`, `--screen-info={${w}x${h}}`];

/** The switches of a browser. `shown`: on a display; `agent`: an agent's own. */
export function browserSwitches({ profileDir, window, agent = false, shown = false }) {
  return [
    ...(shown ? [] : ["--headless=new"]),
    "--remote-debugging-pipe",
    `--user-data-dir=${profileDir}`,
    "--no-first-run", "--no-default-browser-check", "--disable-session-crashed-bubble", "--window-position=0,0",
    // The video is the window times this (browser-display.js DISPLAY_SCALE: sharpness against encoding cost, measured).
    ...(agent && !shown ? agentHeadless(window) : [`--window-size=${window.w},${window.h}`, `--force-device-scale-factor=${DISPLAY_SCALE}`]),
    // Nobody is asked for a keychain. The key of the cookies in the file is a public one: a resting profile has none (logins/session.js).
    "--password-store=basic", "--use-mock-keychain",
    // A page left behind must be gone: "back" would bring the same document again, with everything that was typed into it.
    "--disable-back-forward-cache",
    // An extension's script sees every page of the browser, whoever loaded it, and Chrome brings some of its own whose background a client
    // could be attached to. On purpose also in the browsers of humans, where one could
    // install extensions before (devtools/BROWSER-LOCK.md).
    "--disable-extensions", "--disable-component-extensions-with-background-pages",
    // An agent's list begins with the same switch: a Chromium built for tests turns on whatever Google is trying out. One of these trials
    // brings the tabs of the last time back by itself, and cbase does that already (cbase-tabs.json): then every tab was there twice.
    ...(agent ? AGENT_SWITCHES : ["--disable-field-trial-config"]),
    // --test-type: without it Chromium shows its warning bar about the missing sandbox above every page of the streamed window.
    // --disable-gpu takes WebGL along; the software renderer brings it back.
    ...(inContainer() ? ["--no-sandbox", "--test-type", "--disable-dev-shm-usage", "--disable-gpu", "--enable-unsafe-swiftshader"] : []),
  ];
}

// Several at once on a slow disk take their time. Together with the end of a predecessor (browsers.js END_DEADLINE_MS) below what the
// agent's client waits for (toolchain/playwright.js GATE_TIMEOUT_MS).
export const START_DEADLINE_MS = 60_000;
// On a Mac a browser can come to a halt for good while macOS sets its application up, before its first word (seen in the system's log: about one in
// some thousand starts, whatever the load; the slowest of 600 healthy ones, twenty side by side, took 3 s). So there one that has said nothing by then is
// ended and started once more, within the same deadline. Elsewhere silence is a slow disk. CBASE_BROWSER_SILENT_MS replaces it (the tests); 0: never.
const silentMs = () => (process.env.CBASE_BROWSER_SILENT_MS ? Number(process.env.CBASE_BROWSER_SILENT_MS) : process.platform === "darwin" ? 15_000 : 0);
const DISPLAY_DEADLINE_MS = 2_000; // the script says it before it starts the browser; this only covers the order of two streams

/**
 * Start a browser on `profileDir` → `{ proc, gate, display }`, once it answers. `instance`: in that project container. `window`:
 * its size in CSS pixels. `agent`: it is an agent's own. `onProcess(proc)`: as soon as there is one, also if it never answers. The profile
 * must be free and prepared (`profilePrepare`, the logins). One that stays silent is ended and started once more (silentMs) as long as
 * `again()` says yes; `onProcess` then comes a second time, after the first process is gone.
 */
export async function launchBrowser({ again = () => true, ...what }) {
  const until = Date.now() + START_DEADLINE_MS, silent = what.instance ? 0 : silentMs();
  if (silent) {
    const first = await launchOnce(what, silent);
    if (first) return first;
    if (!again()) throw new Error("Chromium start: the browser said nothing");
    console.warn("[browser] a browser said nothing after its start, so it was ended and is started once more");
  }
  return launchOnce(what, Math.max(1_000, until - Date.now()), true);
}
// → the browser; or null: it was silent for `ms` and is gone. With `last` that is an error.
async function launchOnce({ profileDir, instance = null, window, agent = false, onProcess = null }, ms, last = false) {
  const bin = resolveChromium();
  if (!bin) throw new Error(process.env.CBASE_CHROMIUM ? T`The browser that CBASE_CHROMIUM names is not there: ${process.env.CBASE_CHROMIUM}` : T("No Chromium found (set CBASE_CHROMIUM or install Chrome)"));
  // Headful on a display of its own (cbase-display-run: Xvfb + openbox) wherever it runs — B or the project container (both images
  // carry the script). Without one (a developer's Mac) headless, and its viewers get no picture. A project container counts as able
  // exactly when B is (the same base image).
  const runner = displayRunner() && (instance ? DISPLAY_RUN : displayRunner());
  // After the logins (an initial fill may bring a whole profile): no window buttons, no "Restore pages?" (browser-profiles.js).
  if (runner) prepareStreamedProfile(profileDir);
  const args = [...browserSwitches({ profileDir, window, agent, shown: Boolean(runner) }), "about:blank"];
  // Its own process group, the death signal on Linux and the owner marker (browser-process.js) — without an instance; with one the
  // marker only rides along. With a display the script is the group's leader; Chromium, Xvfb and openbox are its children.
  const run = pipeCall(browserCall(bin, args, { stdio: ["pipe", "pipe", "pipe"] }, { instance }), bin, { runner, instance });
  const proc = trackGroup(inProject(instance, run.cmd, run.args, run.opts), { instance });
  onProcess?.(proc);
  const gate = new CdpGate({ input: proc.stdin, output: proc.stdout });
  let said = "", display = null, displayKnown = () => {};
  const announced = new Promise((r) => { displayKnown = r; });
  proc.stderr.on("data", (d) => {
    said = (said + d).slice(-8192);
    if (!display && (display = displayFromText(said))) displayKnown();
  });
  let late = null, silent = false;
  try {
    await new Promise((resolve, reject) => {
      late = setTimeout(() => { silent = true; reject(new Error(`Chromium start: timeout${said ? `: ${said.slice(-400)}` : ""}`)); }, ms);
      proc.once("error", reject);
      proc.once("exit", (code, signal) => { gate.end("the browser ended"); reject(new Error(`Chromium ended (${signal || `code ${code}`}): ${said.slice(-400)}`)); });
      // The gate fails too when the process ends; its exit says why.
      gate.send("Browser.getVersion").then(resolve, () => {});
    });
  } catch (e) {
    gate.end("the browser did not start");
    if (!silent || last) { void endGroup(proc); throw e; }
    await endGroup(proc, { graceMs: 0 }); // its successor gets the same profile
    return null;
  } finally { clearTimeout(late); }
  if (runner && !display) await Promise.race([announced, new Promise((r) => { setTimeout(r, DISPLAY_DEADLINE_MS).unref?.(); })]);
  return { proc, gate, display };
}
