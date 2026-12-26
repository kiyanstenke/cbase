// Compiles client/native/vault-key.swift, the Secure Enclave helper of the password vault, to client/dist/native/. Part of `npm run dist`;
// electron-builder packs the result as Contents/Helpers/cbase Vault and signs it with the app. The file name is what the Touch ID prompt
// calls the asking program, hence the plain words. Needs Apple's command line tools (`xcode-select --install`), and only on a Mac.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CLIENT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = process.argv[2] ? path.resolve(process.argv[2]) : path.join(CLIENT, "dist", "native"); // another folder: client/test/vault-helper.test.mjs
const { version, build } = JSON.parse(fs.readFileSync(path.join(CLIENT, "package.json"), "utf8"));
const target = `${process.arch === "x64" ? "x86_64" : "arm64"}-apple-macos${build.mac.minimumSystemVersion}`;

const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${build.appId}.vault</string>
<key>CFBundleName</key><string>cbase Vault</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
</dict></plist>
`;

if (process.platform !== "darwin") { console.log("vault helper: skipped, there is no Secure Enclave outside a Mac"); process.exit(0); }
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "Info.plist"), plist);
const run = spawnSync("xcrun", ["swiftc", "-O", "-target", target, path.join(CLIENT, "native", "vault-key.swift"), "-o", path.join(OUT, "cbase Vault"),
  "-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist", "-Xlinker", path.join(OUT, "Info.plist")], { stdio: "inherit" });
if (run.status !== 0) {
  console.error("vault helper: not built. It needs Apple's command line tools: xcode-select --install");
  process.exit(1);
}
console.log(`vault helper: built for ${target}`);
