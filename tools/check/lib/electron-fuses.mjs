// What a built client bundle holds against somebody on the same Mac who wants to run their own code as "cbase Client": the fuses of the
// Electron binary, the hash of app.asar in the signed Info.plist, and the Secure Enclave helper of the vault. Read from the finished
// bundle, not from the configuration: electron-builder flips the fuses in its own step, and a renamed option would silently do nothing.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { asarRead, readAsar } from "./asar.mjs";

export const SENTINEL = "dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX"; // stands before the fuse wire in every Electron: version, length, one letter per fuse
/** Name (the one of `build.electronFuses`), position in the wire, what it has to be. */
export const FUSES = Object.freeze([
  ["runAsNode", 0, "0"], ["enableNodeOptionsEnvironmentVariable", 2, "0"], ["enableNodeCliInspectArguments", 3, "0"],
  ["enableEmbeddedAsarIntegrityValidation", 4, "1"], ["onlyLoadAppFromAsar", 5, "1"],
]);
const WIRE_VERSION = 1;

/** Name → "0" (off), "1" (on) or another letter, for every wire in the binary (a universal one has two). Throws when there is none. */
export function fuseWires(binary) {
  const wires = [];
  for (let at = binary.indexOf(SENTINEL); at >= 0; at = binary.indexOf(SENTINEL, at + 1)) {
    const from = at + SENTINEL.length;
    if (binary[from] !== WIRE_VERSION) throw new Error(`fuse wire of version ${binary[from]}, known is ${WIRE_VERSION}`);
    const wire = binary.subarray(from + 2, from + 2 + binary[from + 1]).toString("latin1");
    wires.push(Object.fromEntries(FUSES.map(([name, i]) => [name, wire[i] ?? "missing"])));
  }
  if (!wires.length) throw new Error("no fuse wire found");
  return wires;
}
/** SHA-256 of the header of an asar archive: what Electron compares with `ElectronAsarIntegrity`. */
export function asarHeaderSha(file) {
  const raw = Buffer.alloc(16), fd = fs.openSync(file, "r");
  try {
    fs.readSync(fd, raw, 0, 16, 0);
    const json = Buffer.alloc(raw.readUInt32LE(12));
    fs.readSync(fd, json, 0, json.length, 16);
    return crypto.createHash("sha256").update(json).digest("hex");
  } finally { fs.closeSync(fd); }
}

/** Every reason why this bundle must not be installed; empty = none. */
export function bundleFaults(app) {
  const faults = [], attempt = (what, fn) => { try { const f = fn(); if (f) faults.push(`${what}: ${f}`); } catch (e) { faults.push(`${what}: ${e.message}`); } };
  attempt("fuses", () => {
    const wires = fuseWires(fs.readFileSync(path.join(app, "Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework")));
    return wires.flatMap((w) => FUSES.filter(([name, , want]) => w[name] !== want).map(([name, , want]) => `${name} is ${w[name]}, not ${want}`)).join(", ");
  });
  attempt("asar integrity", () => {
    const asar = path.join(app, "Contents/Resources/app.asar");
    readAsar(asar);
    const plist = fs.readFileSync(path.join(app, "Contents/Info.plist"), "utf8");
    const at = plist.indexOf("<key>ElectronAsarIntegrity</key>");
    const hash = at < 0 ? null : /<key>hash<\/key>\s*<string>([0-9a-f]{64})<\/string>/.exec(plist.slice(at))?.[1];
    return !hash ? "no hash in Info.plist" : hash === asarHeaderSha(asar) ? "" : "Info.plist names another app.asar";
  });
  attempt("vault helper", () => {
    if (!asarRead(path.join(app, "Contents/Resources/app.asar"), "native/vault-key.swift")) return "its source is not in the bundle";
    const r = spawnSync(path.join(app, "Contents/Helpers/cbase Vault"), ["probe"], { encoding: "utf8", timeout: 30_000 });
    const answer = r.status === 0 ? JSON.parse(r.stdout) : null;
    return typeof answer?.secureEnclave === "boolean" && typeof answer.biometry === "string" ? "" : `does not answer (${r.status ?? r.signal ?? r.error?.code})`;
  });
  return faults;
}
