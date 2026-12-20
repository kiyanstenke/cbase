// The web client's npm packages. The promise: no package comes into web/package.json unnoticed, and nothing the browser bundle may
// carry stands under a license cbase cannot ship.
//
// (1) web/package.json names exactly the packages of ALLOWED below (runtime and dev apart), each with the license its own
//     package.json declares (read from web/node_modules) — a new package, a package moved between runtime and dev, or a changed license
//     is red until it is entered here.
// (2) Every package a runtime dependency pulls in (direct or transitive, walked in the lockfile) declares a license from PERMISSIVE.
//     A copyleft or unknown license in the bundle is red. `next` is the build tool of the static export: its own dependencies (the
//     compiler, sharp for images on a server) never reach the browser, so its tree is not walked — only `next` itself is checked.
// The packages are not third-party CODE taken over (that is web/public/THIRD_PARTY_NOTICES.txt, web/test/thirdParty.test.mjs); they
// stay packages and keep their own license files in node_modules.
//
// Counter-tests built in: each sabotage changes one input and must be caught.
//
// Run:  node --test web/test/web-dependencies.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const json = (...p) => JSON.parse(fs.readFileSync(path.join(webDir, ...p), "utf8"));

/** name -> [kind, license]. The file viewer (spec "Datei-Viewer") brought markdown-it with two plugins, Shiki, KaTeX, Mermaid,
 *  DOMPurify, and jsdom for its tests; its step 2 yaml and smol-toml for the tree of YAML and TOML files. */
const ALLOWED = {
  "@codemirror/autocomplete": ["runtime", "MIT"],
  "@codemirror/commands": ["runtime", "MIT"],
  "@codemirror/lang-markdown": ["runtime", "MIT"],
  "@codemirror/language": ["runtime", "MIT"],
  "@codemirror/language-data": ["runtime", "MIT"],
  "@codemirror/lint": ["runtime", "MIT"],
  "@codemirror/merge": ["runtime", "MIT"],
  "@codemirror/search": ["runtime", "MIT"],
  "@codemirror/state": ["runtime", "MIT"],
  "@codemirror/view": ["runtime", "MIT"],
  "@lezer/common": ["runtime", "MIT"],
  "@lezer/highlight": ["runtime", "MIT"],
  "@lezer/javascript": ["runtime", "MIT"],
  "@lezer/python": ["runtime", "MIT"],
  "@replit/codemirror-minimap": ["runtime", "MIT"],
  "@uiw/react-codemirror": ["runtime", "MIT"],
  "@xterm/addon-fit": ["runtime", "MIT"],
  "@xterm/xterm": ["runtime", "MIT"],
  dompurify: ["runtime", "(MPL-2.0 OR Apache-2.0)"],
  katex: ["runtime", "MIT"],
  "markdown-it": ["runtime", "MIT"],
  "markdown-it-footnote": ["runtime", "MIT"],
  "markdown-it-github-alerts": ["runtime", "MIT"],
  mermaid: ["runtime", "MIT"],
  next: ["runtime", "MIT"],
  react: ["runtime", "MIT"],
  "react-dom": ["runtime", "MIT"],
  shiki: ["runtime", "MIT"],
  "smol-toml": ["runtime", "BSD-3-Clause"],
  yaml: ["runtime", "ISC"],
  "@tailwindcss/postcss": ["dev", "MIT"],
  "@types/jsdom": ["dev", "MIT"],
  "@types/node": ["dev", "MIT"],
  "@types/react": ["dev", "MIT"],
  "@types/react-dom": ["dev", "MIT"],
  esbuild: ["dev", "MIT"],
  jsdom: ["dev", "MIT"],
  postcss: ["dev", "MIT"],
  tailwindcss: ["dev", "MIT"],
  typescript: ["dev", "Apache-2.0"],
};

/** Licenses cbase (AGPL-3.0-only) may ship in its bundle. */
const PERMISSIVE = new Set(["MIT", "MIT-0", "ISC", "Apache-2.0", "BSD-2-Clause", "BSD-3-Clause", "0BSD", "CC0-1.0", "BlueOak-1.0.0",
  "Unlicense", "PSF-2.0", "(MPL-2.0 OR Apache-2.0)", "(MIT OR Apache-2.0)", "(Apache-2.0 OR MIT)", "(MIT OR CC0-1.0)", "MIT OR Apache-2.0"]);

function declared(pkg) {
  return [
    ...Object.keys(pkg.dependencies ?? {}).map((n) => [n, "runtime"]),
    ...Object.keys(pkg.devDependencies ?? {}).map((n) => [n, "dev"]),
  ];
}
function licenseOf(name) {
  const l = json("node_modules", ...name.split("/"), "package.json").license;
  return typeof l === "object" && l ? l.type : l;
}

function checkDeclared(pkg, license) {
  const found = declared(pkg);
  const unknown = found.filter(([n]) => !ALLOWED[n]).map(([n]) => n);
  assert.deepEqual(unknown, [], "packages not entered in ALLOWED (enter them with kind and license, after reading the license)");
  const missing = Object.keys(ALLOWED).filter((n) => !found.some(([m]) => m === n));
  assert.deepEqual(missing, [], "entered in ALLOWED but gone from web/package.json (remove the entry)");
  const moved = found.filter(([n, k]) => ALLOWED[n][0] !== k).map(([n, k]) => `${n}: ${k}`);
  assert.deepEqual(moved, [], "runtime and dev mixed up");
  const changed = found.map(([n]) => [n, license(n)]).filter(([n, l]) => l !== ALLOWED[n][1]).map(([n, l]) => `${n}: ${l}`);
  assert.deepEqual(changed, [], "the installed license differs from the entry");
}

/** The lockfile paths a runtime dependency pulls in (node's resolution: the nearest node_modules upward). */
function runtimeClosure(lock, roots) {
  const packages = lock.packages ?? {};
  const resolve = (from, name) => {
    for (let at = from; ; at = at.slice(0, Math.max(0, at.lastIndexOf("/node_modules/")))) {
      const k = `${at ? `${at}/` : ""}node_modules/${name}`;
      if (packages[k]) return k;
      if (!at) return null;
    }
  };
  const seen = new Set();
  const todo = roots.map((n) => `node_modules/${n}`);
  while (todo.length) {
    const k = todo.pop();
    if (seen.has(k) || !packages[k]) continue;
    seen.add(k);
    if (k === "node_modules/next") continue; // the build tool: see the header
    for (const d of Object.keys({ ...packages[k].dependencies, ...packages[k].optionalDependencies })) {
      const r = resolve(k, d);
      if (r) todo.push(r);
    }
  }
  return [...seen];
}

function checkLock(lock, roots = Object.keys(PKG.dependencies)) {
  const closure = runtimeClosure(lock, roots);
  assert.ok(closure.length > roots.length, `the walk found ${closure.length} packages (declaration: the lockfile carries the tree)`);
  const bad = closure.filter((k) => !PERMISSIVE.has(lock.packages[k].license ?? "?"))
    .map((k) => `${k.replace(/^.*node_modules\//, "")}: ${lock.packages[k].license ?? "none"}`);
  assert.deepEqual(bad, [], "a runtime package (direct or transitive) under a license not in PERMISSIVE");
}

const PKG = json("package.json");
const LOCK = json("package-lock.json");

test("(1) web/package.json names exactly the allowed packages with their licenses", () => {
  checkDeclared(PKG, licenseOf);
  console.log(`# ${Object.keys(ALLOWED).length} packages`);
});

test("(2) every runtime package in the lockfile stands under a permissive license", () => {
  checkLock(LOCK);
});

test("counter-tests: each sabotage is caught", () => {
  const cases = [
    ["a new package", () => checkDeclared({ ...PKG, dependencies: { ...PKG.dependencies, "left-pad": "1" } }, licenseOf)],
    ["a package gone", () => { const d = { ...PKG.dependencies }; delete d.mermaid; checkDeclared({ ...PKG, dependencies: d }, licenseOf); }],
    ["a dev package in the runtime", () => { const dev = { ...PKG.devDependencies }; delete dev.jsdom; checkDeclared({ ...PKG, dependencies: { ...PKG.dependencies, jsdom: "1" }, devDependencies: dev }, licenseOf); }],
    ["a changed license", () => checkDeclared(PKG, (n) => (n === "katex" ? "GPL-3.0" : licenseOf(n)))],
    ["a copyleft package in the bundle", () => checkLock({ packages: { ...LOCK.packages, "node_modules/x": { license: "GPL-3.0" } } }, [...Object.keys(PKG.dependencies), "x"])],
    ["a transitive copyleft package", () => checkLock({ packages: { ...LOCK.packages, "node_modules/katex": { ...LOCK.packages["node_modules/katex"], dependencies: { ...LOCK.packages["node_modules/katex"].dependencies, z: "1" } }, "node_modules/z": { license: "AGPL-1.0" } } })],
    ["a package without a license in the bundle", () => checkLock({ packages: { ...LOCK.packages, "node_modules/y": {} } }, [...Object.keys(PKG.dependencies), "y"])],
  ];
  const green = cases.filter(([, f]) => { try { f(); return true; } catch { return false; } }).map(([n]) => n);
  assert.deepEqual(green, [], "these sabotages stayed green");
});
