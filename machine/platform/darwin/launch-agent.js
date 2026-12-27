// The autostart of macOS: one LaunchAgent of the person's own login. Its program lies behind `current`, so an update changes nothing here.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { native } from "./starter.js";

export const LABEL = "dev.cbase.machine";
const escaped = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/** `KeepAlive`: it comes back after every end. `Interactive`: otherwise the system throttles processor and disk of everything below it. */
export const plist = ({ program, logs }) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key><array><string>${escaped(program)}</string><string>run</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ProcessType</key><string>Interactive</string>
  <key>ExitTimeOut</key><integer>30</integer>
  <key>AssociatedBundleIdentifiers</key><string>${LABEL}</string>
  <key>StandardErrorPath</key><string>${escaped(path.join(logs, "service.err"))}</string>
</dict>
</plist>
`;

/** → done or not. This file only writes the description; that the system takes it up is the starter's doing, so without one nothing happens. */
export async function setAutostart(on, { program, logs, home = os.homedir() }) {
  const file = path.join(home, "Library", "LaunchAgents", `${LABEL}.plist`);
  if (on) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.mkdirSync(logs, { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, plist({ program, logs }), { mode: 0o644 });
  }
  const done = Boolean((await native("autostart", [on ? "on" : "off", LABEL, file]))?.done);
  if (!on) fs.rmSync(file, { force: true });
  return done;
}
