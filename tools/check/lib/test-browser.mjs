// The browser of the tests on a Mac: the Chromium Playwright has downloaded for tests, not the Google Chrome of whoever runs them.
//
// WHY. `resolveChromium` (server/backend/electron/server/browser-launch.js) takes the installed Chrome first. For its own updates
// that one starts from a copy of itself, and macOS now and then refuses to load its framework from there ("Library not loaded …
// library load denied by system policy"): a few of some hundred starts died so in full gates, before the first answer, each time another
// test turned red. It also starts Google's updater. The build for tests does neither.
// Without that build, and on other systems, nothing is set and the choice stays with the program. A CBASE_CHROMIUM that is set wins.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const INSIDE = ["chrome-mac-arm64", "chrome-mac-x64", "chrome-mac"].flatMap((dir) => ["Google Chrome for Testing", "Chromium"].map((app) => path.join(dir, `${app}.app`, "Contents", "MacOS", app)));

/** → the path of the newest one, or "" (leave the choice to the program). */
export function testBrowser({ env = process.env, platform = process.platform, home = os.homedir() } = {}) {
  if (env.CBASE_CHROMIUM) return env.CBASE_CHROMIUM;
  if (platform !== "darwin") return "";
  const cache = env.PLAYWRIGHT_BROWSERS_PATH || path.join(home, "Library", "Caches", "ms-playwright");
  let builds = [];
  try { builds = fs.readdirSync(cache).map((d) => d.match(/^chromium-(\d+)$/)).filter(Boolean); } catch { return ""; }
  for (const [folder] of builds.sort((a, b) => b[1] - a[1])) {
    const found = INSIDE.map((p) => path.join(cache, folder, p)).find((p) => fs.existsSync(p));
    if (found) return found;
  }
  return "";
}
