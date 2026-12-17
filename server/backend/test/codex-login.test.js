// The ONE Codex login (providers/connectors/codex-login.js): B's `~/.codex/auth.json` is a link into `~/.codex-login`, the folder
// every project container mounts, and the project's CODEX_HOME carries the same link (projectbox-creation.test.js).
//
// Counter-tests (each turns this file red):
//   - healCodexLogin: the hard link before the rename struck (rename the plain file straight over) => "adopted keeps the inode" red;
//     `fs.rmSync(file, …)` in the logout branch struck => "a logout logs every project out" red; the readlink comparison struck
//     (every link counts as ours) => "a foreign link stays" red;
//   - healOwnCodexLogin: the marker check struck => "never without the image's marker" red (it would rearrange the real ~/.codex);
//   - a call site struck (server start, codexAuthStatus, runOnceCodex, runChatCodex, the logout route) => "every place a login may
//     have changed heals" red;
//   - the ENV line in the Dockerfile struck => "the image sets the marker" red;
//   - CODEX_LOGIN_FOLDER of creation.js renamed alone => "one name" red.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { CODEX_LOGIN_FOLDER, CODEX_LOGIN_MARKER, codexLoginPaths, healCodexLogin, healOwnCodexLogin } from "../electron/server/providers/connectors/codex-login.js";
import { CODEX_LOGIN_FOLDER as CREATION_FOLDER, codexAuthLink } from "../electron/server/projectbox/creation.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, "..", "electron", "server");

function home() {
  const h = fs.mkdtempSync(path.join(os.tmpdir(), "codex-login-"));
  fs.mkdirSync(path.join(h, ".codex"), { recursive: true });
  return { h, ...codexLoginPaths(h), cleanUp: () => fs.rmSync(h, { recursive: true, force: true }) };
}
const isOurLink = (p, target) => fs.lstatSync(p).isSymbolicLink() && fs.readlinkSync(p) === target;

test("adopted keeps the inode: a plain auth.json moves into the shared folder, B's place becomes the link, content and inode stay", () => {
  const t = home();
  try {
    fs.writeFileSync(t.link, "{\"tokens\":\"a\"}\n", { mode: 0o644 });
    const ino = fs.statSync(t.link).ino;
    assert.equal(healCodexLogin({ home: t.h }), "adopted");
    assert.ok(isOurLink(t.link, t.file), "B's auth.json is not the link to the shared file");
    assert.equal(fs.readFileSync(t.link, "utf8"), "{\"tokens\":\"a\"}\n");
    // The same inode: a project container that still binds the old file reads the same login until its recreation.
    assert.equal(fs.statSync(t.file).ino, ino, "the adoption copied instead of moving — old binds would read a dead file");
    assert.equal(fs.statSync(t.file).mode & 0o777, 0o600);
    assert.equal(healCodexLogin({ home: t.h }), "linked", "a second call changed something");
    assert.deepEqual(fs.readdirSync(t.folder), ["auth.json"], "a temp file stayed behind");
  } finally { t.cleanUp(); }
});

test("a login or refresh through either link is seen by both — the replace-by-rename Codex does lands next to the target", () => {
  const t = home();
  try {
    fs.writeFileSync(t.link, "{\"tokens\":\"old\"}\n");
    healCodexLogin({ home: t.h });
    const project = codexAuthLink({ home: t.h, cliHome: path.join(t.h, "p1-home") });
    fs.mkdirSync(path.dirname(project.link), { recursive: true });
    fs.symlinkSync(project.target, project.link);
    assert.equal(project.target, t.file, "the project's link and B's point at different files");
    // What Codex does (measured at 0.177.3): resolve the link, write a temp file NEXT TO THE TARGET, rename it over.
    const real = fs.realpathSync(project.link);
    fs.writeFileSync(`${real}.tmp`, "{\"tokens\":\"new\"}\n");
    fs.renameSync(`${real}.tmp`, real);
    assert.equal(fs.readFileSync(t.link, "utf8"), "{\"tokens\":\"new\"}\n", "B does not see the project's refresh");
    assert.ok(isOurLink(project.link, t.file) && isOurLink(t.link, t.file), "a link broke");
  } finally { t.cleanUp(); }
});

test("a logout logs every project out: `codex logout` removed only the link — the shared file goes, the link returns dangling", () => {
  const t = home();
  try {
    fs.writeFileSync(t.link, "{\"tokens\":\"a\"}\n");
    healCodexLogin({ home: t.h });
    fs.rmSync(t.link); // what `codex logout` does (measured): the link goes, its target stays
    assert.equal(healCodexLogin({ home: t.h }), "loggedOut");
    assert.equal(fs.existsSync(t.file), false, "the projects keep the logged-out login");
    assert.ok(isOurLink(t.link, t.file), "no link for the next login — it would write a plain file in B only");
    // The next `codex login` writes through the dangling link into the shared folder (measured).
    fs.writeFileSync(t.link, "{\"tokens\":\"b\"}\n");
    assert.equal(fs.readFileSync(t.file, "utf8"), "{\"tokens\":\"b\"}\n");
    // A fresh home without any login: the same state, nothing to adopt.
    const u = home();
    try {
      assert.equal(healCodexLogin({ home: u.h }), "loggedOut");
      assert.ok(isOurLink(u.link, u.file));
    } finally { u.cleanUp(); }
  } finally { t.cleanUp(); }
});

test("a foreign link stays, so does a folder — reported, never followed or replaced", () => {
  const t = home();
  try {
    const elsewhere = path.join(t.h, "elsewhere.json");
    fs.writeFileSync(elsewhere, "{}\n");
    fs.symlinkSync(elsewhere, t.link);
    assert.equal(healCodexLogin({ home: t.h }), "foreign");
    assert.equal(fs.readlinkSync(t.link), elsewhere);
    assert.equal(fs.readFileSync(elsewhere, "utf8"), "{}\n");
    fs.rmSync(t.link);
    fs.mkdirSync(t.link);
    assert.equal(healCodexLogin({ home: t.h }), "foreign");
    assert.ok(fs.statSync(t.link).isDirectory());
  } finally { t.cleanUp(); }
});

test("never without the image's marker: the ops markers and a real HOME are not enough — with the marker, HOME and CODEX_HOME count", () => {
  const t = home();
  try {
    fs.writeFileSync(t.link, "{}\n");
    const logs = [];
    for (const env of [{ HOME: t.h }, { HOME: t.h, CBASE_CONTAINER: "1", CBASE_DIND: "1" }, { HOME: t.h, [CODEX_LOGIN_MARKER]: "1" }]) {
      assert.equal(healOwnCodexLogin({ env, log: (x) => logs.push(x) }), "off");
      assert.ok(fs.lstatSync(t.link).isFile(), `rearranged without the marker: ${JSON.stringify(env)}`);
    }
    assert.equal(healOwnCodexLogin({ env: { HOME: t.h, [CODEX_LOGIN_MARKER]: "shared" }, log: (x) => logs.push(x) }), "adopted");
    assert.ok(isOurLink(t.link, t.file));
    // CODEX_HOME elsewhere: the link goes there, the folder stays in HOME.
    const other = path.join(t.h, "codex-home");
    assert.equal(healOwnCodexLogin({ env: { HOME: t.h, CODEX_HOME: other, [CODEX_LOGIN_MARKER]: "shared" }, log: () => {} }), "loggedOut");
    assert.ok(isOurLink(path.join(other, "auth.json"), t.file));
    // A failure is a log line, not a throw (the run path).
    const blocked = path.join(t.h, "blocked");
    fs.writeFileSync(blocked, "");
    assert.equal(healOwnCodexLogin({ env: { HOME: blocked, [CODEX_LOGIN_MARKER]: "shared" }, log: (x) => logs.push(x) }), "error");
    assert.ok(logs.some((x) => /could not be healed/.test(x)));
  } finally { t.cleanUp(); }
});

test("every place a login may have changed heals: server start, status check, both run paths, the logout route", () => {
  const src = (f) => fs.readFileSync(path.join(SERVER, f), "utf8");
  const codex = src("providers/connectors/codex.js");
  const bodyOf = (text, head) => {
    const i = text.indexOf(head);
    assert.ok(i >= 0, `missing: ${head}`);
    return text.slice(i, i + 400);
  };
  assert.match(bodyOf(codex, "export function codexAuthStatus()"), /healOwnCodexLogin\(\)/, "codexAuthStatus");
  assert.match(bodyOf(codex, "export function runOnceCodex("), /healOwnCodexLogin\(\)/, "runOnceCodex");
  assert.match(bodyOf(codex, "export function runChatCodex("), /healOwnCodexLogin\(\)/, "runChatCodex");
  const routes = src("account/routes.js");
  const logout = routes.slice(routes.indexOf('"/api/account/codex/logout"'), routes.indexOf('"/api/account/codex/logout"') + 900);
  assert.match(logout, /forgetAccountKind\("codex"\);\s*healOwnCodexLogin\(\);/, "the logout route");
  assert.match(src("server.js"), /healOwnCodexLogin\(\);[^\n]*\n\s*setCodexHomeSource\(/, "the server start");
});

test("the image sets the marker, and the folder has one name", () => {
  const dockerfile = fs.readFileSync(path.join(HERE, "..", "Dockerfile"), "utf8");
  assert.match(dockerfile, new RegExp(`^\\s*${CODEX_LOGIN_MARKER}=shared \\\\$`, "m"), "the image does not set CBASE_CODEX_LOGIN=shared");
  assert.equal(CREATION_FOLDER, CODEX_LOGIN_FOLDER);
});
