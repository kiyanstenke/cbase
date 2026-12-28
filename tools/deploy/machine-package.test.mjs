// The package of the service for connected machines (lib/machine-package.mjs, targets/machine.mjs): what is in it, whose versions it
// carries, and that nothing unsigned leaves this computer. Nothing is built here: that takes a certificate and the network.
//
// SABOTAGE (each seen red): a folder of platform/ left out, the tests packed → "everything the service loads"; an unpinned version let through → "the
// versions"; a wrong size, or none too large → "the server is told"; another name of the app at the machine → "the name"; a Node with foreign libraries let through → "only a Node"; no certificate asked for → "without
// a certificate".
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { REPO, config } from "./config.mjs";
import { doneRow, parseArgs } from "./deploy.mjs";
import { APP, listFault, manifest, nodeFault, pinnedPrograms, programVersion, serviceFiles, sizeFault, sizeOf } from "./lib/machine-package.mjs";
import { packaged } from "../../machine/platform/darwin.js";
import { deployMachine } from "./targets/machine.mjs";

const MACHINE = path.join(REPO, "machine");

test("the name the machine and the installer take a package under is the one it is built with", () => {
  assert.equal(packaged().folder, APP);
  assert.ok(fs.readFileSync(path.join(REPO, "tools/deploy/targets/machine.mjs"), "utf8").includes('swift("starter", "cbase-machine")'));
  assert.equal(packaged().program, "Contents/MacOS/cbase-machine");
  const script = fs.readFileSync(path.join(MACHINE, "install.sh"), "utf8");
  assert.ok(script.includes(`app="${APP}"`) && script.includes(`$app/${packaged().program}"`));
});

const DOCKERFILE = fs.readFileSync(path.join(REPO, "server/backend/Dockerfile"), "utf8");

test("everything the service loads is in the package, and nothing else", () => {
  const files = serviceFiles(MACHINE);
  assert.ok(files.includes("main.js") && files.includes("platform/darwin/starter.js") && files.includes("package-lock.json"));
  assert.deepEqual(files.filter((f) => /test|native|\.mjs$|\.sh$|node_modules|dist/.test(f)), []);
  const reached = new Set(["main.js"]);
  const system = /import\(`\.\/\$\{/; // platform/index.js names its file by the system
  for (const f of reached) {
    const text = fs.readFileSync(path.join(MACHINE, f), "utf8");
    for (const [, to] of text.matchAll(/(?:from|import)\s*\(?"(\.[^"]+)"/g)) reached.add(path.posix.join(path.posix.dirname(f), to));
    if (system.test(text)) for (const n of files.filter((x) => /^platform\/[^/]+\.js$/.test(x))) reached.add(n);
  }
  assert.deepEqual(files.filter((f) => f.endsWith(".js")), [...reached].sort());
});

test("the versions of the CLIs are those of the backend image; an unpinned one stops the build", () => {
  const pinned = pinnedPrograms(DOCKERFILE);
  for (const some of Object.values(pinned)) for (const [name, version] of Object.entries(some)) assert.ok(DOCKERFILE.includes(`${name}@${version}`), name);
  assert.deepEqual(Object.keys(pinned), ["claude", "codex", "lsp"]);
  assert.ok("typescript" in pinned.lsp && "basedpyright" in pinned.lsp);
  assert.equal(programVersion("claude", pinned.claude), Object.values(pinned.claude)[0]);
  assert.notEqual(programVersion("lsp", pinned.lsp), programVersion("lsp", { ...pinned.lsp, typescript: "0.0.1" }));
  for (const [from, to] of [[/claude-code@[\d.]+/, "claude-code"], [/codex@[\d.]+/, "codex@latest"], [/typescript-language-server@[\d.]+/, "x@1.0.0"]]) assert.throws(() => pinnedPrograms(DOCKERFILE.replace(from, to)), /pins no version/);
});

test("the list of the language servers is that of the backend image, every package from the registry with its checksum", () => {
  const { lsp } = pinnedPrograms(DOCKERFILE);
  const read = (n) => JSON.parse(fs.readFileSync(path.join(MACHINE, "lists", "lsp", n), "utf8"));
  const [pkg, lock] = [read("package.json"), read("package-lock.json")];
  assert.equal(listFault(lsp, pkg, lock), null);
  assert.match(listFault({ ...lsp, typescript: "0.0.1" }, pkg, lock), /the backend image/);
  assert.match(listFault({ ...lsp, typescript: "0.0.1" }, { dependencies: { ...lsp, typescript: "0.0.1" } }, lock), /holds typescript in version/);
  for (const odd of [{ integrity: undefined }, { resolved: "https://example.com/x.tgz" }]) {
    const packages = { ...lock.packages, "node_modules/basedpyright": { ...lock.packages["node_modules/basedpyright"], ...odd } };
    assert.match(listFault(lsp, pkg, { packages }), /basedpyright is not from the registry/);
  }
});

test("the server is told version, checksum and size of exactly this file", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-machine-package-"));
  assert.equal(sizeFault(200_000_000), null);
  assert.match(sizeFault(2_000_000_000), /unpacks at most/);
  try {
    fs.mkdirSync(path.join(dir, "a/b"), { recursive: true });
    fs.writeFileSync(path.join(dir, "a/b/x"), "12345");
    fs.writeFileSync(path.join(dir, "a/y"), Buffer.alloc(5000));
    assert.deepEqual(manifest(path.join(dir, "a/b/x"), "1.2.3"), { version: "1.2.3", sha256: crypto.createHash("sha256").update("12345").digest("hex"), size: 5 });
    assert.equal(sizeOf(dir), 3 * 4096);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test("only a Node goes in that starts on every Mac", () => {
  const official = { version: "v22.17.1", archs: ["x86_64", "arm64"], libraries: ["/usr/lib/libSystem.B.dylib", "/System/Library/Frameworks/Security.framework/Versions/A/Security"] };
  assert.equal(nodeFault(official, "arm64"), null);
  assert.equal(nodeFault(official, "x64"), null);
  assert.match(nodeFault({ ...official, version: "v24.1.0" }, "arm64"), /runs on 22/);
  assert.match(nodeFault({ ...official, archs: ["arm64"] }, "x64"), /not on x64/);
  assert.match(nodeFault({ ...official, libraries: [...official.libraries, "/opt/homebrew/lib/libuv.1.dylib"] }, "arm64"), /homebrew.*nodejs\.org/);
});

test("without a certificate nothing is built for the server; `machine` is in no collective target", async () => {
  assert.equal(config.machine.identity, "", "the tree names nobody");
  await assert.rejects(deployMachine(), /machine\.identity/);
  // Nor with a certificate alone: Apple has to check it, or no machine takes it. It ends before anything is built, so nothing reports a rollout.
  const { identity } = config.machine, key = { ...config.mobile.apiKey };
  try {
    config.machine.identity = "Developer ID Application: Nobody (ABCDE12345)";
    for (const missing of ["id", "issuer", "path"]) {
      Object.assign(config.mobile.apiKey, { id: "x", issuer: "x", path: "/x", [missing]: "" });
      await assert.rejects(deployMachine(), /Nothing was built or uploaded.*mobile\.apiKey.*keep running the version they have/, missing);
    }
  } finally { config.machine.identity = identity; Object.assign(config.mobile.apiKey, key); }
  assert.ok(!parseArgs(["all"]).targets.includes("machine"));
  assert.throws(() => parseArgs(["web", "--unsigned"]), /belongs to `machine`/);
  const src = fs.readFileSync(path.join(REPO, "tools/deploy/targets/machine.mjs"), "utf8");
  assert.ok(src.indexOf("if (unsigned) { log.warn") > 0 && src.indexOf("if (unsigned) { log.warn") < src.indexOf("rsyncUp(f,"), "an unsigned one never reaches the upload");
  // … and the end of the run does not say it did.
  assert.deepEqual(doneRow(parseArgs(["machine"]), ["machine"]), ["rolled out", "machine", "ok"]);
  assert.deepEqual(doneRow(parseArgs(["machine", "--unsigned"]), ["machine"]), ["only built", "machine (not signed, not uploaded)", "warn"]);
  assert.match(fs.readFileSync(path.join(REPO, "tools/deploy/deploy.mjs"), "utf8"), /^    doneRow\(o, done\),$/m, "the row stands in the final table");
  assert.throws(() => parseArgs(["machine", "--unsigned", "--commit"]), /only builds/);
});
