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

/**
 * What a program needs in its environment so that nothing it starts opens that dialog, by whatever way it finds the door: with a folder of tools NAMED, a door that has
 * nothing behind it says "missing DEVELOPER_DIR path: …" and ends with 1. Nothing where the tools are there, or where a folder is named already.
 */
export function noDialogBelow(root, env) {
  if (env.DEVELOPER_DIR || !standInsBelow(root, env).includes(path.join(root, "usr/bin/git"))) return {};
  return { DEVELOPER_DIR: path.join(root, "Library/Developer/not-installed-here") };
}
