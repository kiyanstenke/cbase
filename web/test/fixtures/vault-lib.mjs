// The modules under web/src/lib/vault in Node, bundled like the components (component-bench.mjs) — for the tests of the vault.
//   const { M, drop } = await vaultLib();                       // the real ones
//   const { M, drop } = await vaultLib({ replace: { "lib/vault/crypto.ts": [[old, fresh]] } });   // a sabotage in memory
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { bundle } from "./component-bench.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO = path.resolve(HERE, "..", "..", "..");
export const VECTORS = JSON.parse(fs.readFileSync(path.join(REPO, "server/gateway/vault-vectors.json"), "utf8"));
const MODULES = fs.readdirSync(path.join(REPO, "web/src/lib/vault")).filter((n) => n.endsWith(".ts")).sort();

export async function vaultLib({ replace, more = "" } = {}) {
  const { outfile, dir } = await bundle(`${MODULES.map((n) => `export * from "@/lib/vault/${n.slice(0, -3)}";`).join("\n")}\n${more}`, { replace });
  const M = createRequire(import.meta.url)(outfile);
  return { M, drop: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
/** The two lists as the page serves them. */
export const served = (name) => fs.readFileSync(path.join(REPO, "web/public", name), "utf8");
/** A localStorage of its own. */
export function store(start = {}) {
  const m = new Map(Object.entries(start));
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, all: () => Object.fromEntries(m) };
}
