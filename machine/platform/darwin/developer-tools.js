// git, python3 and xcodebuild in /usr/bin are only doors to Apple's developer tools: without these, starting one opens the dialog of the system that wants
// to install them. Whether the tool behind a door is there is seen at the folder of the tools, in the order xcode-select(1) names; a folder that was
// chosen and is gone is not replaced by another one.
import fs from "node:fs";
import path from "node:path";

const DOORS = ["git", "python3", "xcodebuild"];

function toolsFolder(root, env) {
  const below = (p) => path.join(root, p);
  const inApp = (folder) => (fs.existsSync(path.join(folder, "Contents/Developer")) ? path.join(folder, "Contents/Developer") : folder);
  if (env.DEVELOPER_DIR) return inApp(env.DEVELOPER_DIR);
  try { return below(fs.readlinkSync(below("var/db/xcode_select_link"))); } catch { /* nobody has chosen */ }
  return ["Applications/Xcode.app/Contents/Developer", "Library/Developer/CommandLineTools"].map(below).find((p) => fs.existsSync(p)) ?? null;
}
/** The doors with nothing behind them. `root`: "/", another one in the test. */
export function standInsBelow(root, env) {
  const tools = toolsFolder(root, env);
  return DOORS.filter((name) => !tools || !fs.existsSync(path.join(tools, "usr/bin", name))).map((name) => path.join(root, "usr/bin", name));
}
