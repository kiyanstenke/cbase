// The two folders of a further account (providers/account-folders.js). A project container writes into the login folder of the user
// container, so what lies there is never trusted:
//   (1) in the image the login lies directly in the shared folder every project mounts, what the CLI obeys beside it where none reaches;
//       everywhere else both lie in the data folder and nothing appears in the home
//   (2) only the id of a further Claude or Codex account becomes a path
//   (3) both are created 0700; what is already there is an error, and nothing half stays
//   (4) a link, a file or nothing in the place of the login folder: not used, said once; the account is not usable
//   (5) the login is read from a file only: no link, no FIFO (it would stand still), nothing that is no login
//   (6) removal takes a link away and not what it points to, and leaves neither folder
//
// Counter-tests, each seen red:
//   loginFolder: ALWAYS the shared folder                        => (1)
//   configFolder: the login folder                               => (1), (3)
//   providerOf without the anchors of its form                   => (2)
//   createAccountFolders: mkdir recursive; no rmdir after a miss => (3)
//   usableLoginFolder: `stat` for `lstat`                        => (4)
//   readLogin: without O_NOFOLLOW                                => (5) (without O_NONBLOCK the file stands still at the FIFO)
//   removeAccountFolders: rmSync of `<login>/` without the rename => (6)
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { afterEach, beforeEach } from "node:test";

import { setDirs } from "../electron/server/app-state.js";
import { CODEX_LOGIN_FOLDER, LOGIN_FOLDER } from "../electron/server/projectbox/creation.js";
import {
  ACCOUNT_CONFIG, SHARED_LOGIN, configFolder, createAccountFolders, loginFile, loginFolder, readLogin, removeAccountFolders, usableLoginFolder,
} from "../electron/server/providers/account-folders.js";
import { accountUsable, newAccountId } from "../electron/server/providers/accounts.js";
import * as store from "../electron/server/store.js";

const before = { HOME: process.env.HOME, CBASE_CODEX_LOGIN: process.env.CBASE_CODEX_LOGIN };
let root, home, data;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "cbase-account-folders-"));
  [home, data] = ["home", "data"].map((d) => path.join(root, d));
  fs.mkdirSync(home); fs.mkdirSync(data);
  process.env.HOME = home;
  delete process.env.CBASE_CODEX_LOGIN;
  setDirs({ data });
  store.initStore(data);
});
afterEach(() => {
  for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  setDirs(null);
  fs.rmSync(root, { recursive: true, force: true });
});
const CODEX = "codex-0a1b2c3d", CLAUDE = "claude-0a1b2c3d";
const mode = (p) => (fs.statSync(p).mode & 0o777).toString(8);
const quiet = () => {};

test("(1) where the folders lie: the login in the mount, the config beside it; outside the image in the data folder", () => {
  assert.deepEqual(SHARED_LOGIN, { claude: LOGIN_FOLDER, codex: CODEX_LOGIN_FOLDER }, "the folders every project container mounts");
  for (const [id, p] of [[CLAUDE, "claude"], [CODEX, "codex"]]) {
    assert.deepEqual([loginFolder(id), configFolder(id)], [path.join(data, "account-logins", id), path.join(data, "account-config", id)]);
    createAccountFolders(id);
    process.env.CBASE_CODEX_LOGIN = "shared";
    assert.deepEqual([loginFolder(id), configFolder(id)], [path.join(home, SHARED_LOGIN[p], id), path.join(home, ACCOUNT_CONFIG[p], id)]);
    assert.equal(path.dirname(loginFolder(id)), path.join(home, SHARED_LOGIN[p]), "one part of the path can be swapped, not two");
    delete process.env.CBASE_CODEX_LOGIN;
  }
  assert.deepEqual(fs.readdirSync(home), [], "nothing appears in a real home");
});

test("(2) nothing else becomes a path", () => {
  for (const id of ["claude", "codex", "openrouter", "openrouter-0a1b2c3d", "", null, "claude-0a1b2c3d/..", "../claude-0a1b2c3d", "claude-0a1b2c3d\n", "Claude-0a1b2c3d"]) {
    assert.deepEqual([loginFolder(id), configFolder(id), loginFile(id), usableLoginFolder(id), readLogin(id)], [null, null, null, null, null], JSON.stringify(id));
    assert.throws(() => createAccountFolders(id), /no further account/);
    assert.doesNotThrow(() => removeAccountFolders(id));
  }
  assert.deepEqual(fs.readdirSync(data).filter((f) => f.startsWith("login")), []);
});

test("(3) created for the owner alone, and never over something that is there", () => {
  process.env.CBASE_CODEX_LOGIN = "shared";
  createAccountFolders(CLAUDE);
  assert.deepEqual([loginFolder(CLAUDE), configFolder(CLAUDE), path.dirname(configFolder(CLAUDE))].map(mode), ["700", "700", "700"]);
  assert.throws(() => createAccountFolders(CLAUDE), { code: "EEXIST" });
  const elsewhere = path.join(root, "elsewhere");
  fs.mkdirSync(elsewhere);
  fs.mkdirSync(path.dirname(loginFolder(CODEX)), { recursive: true });
  fs.symlinkSync(elsewhere, loginFolder(CODEX)); // a container was there first
  assert.throws(() => createAccountFolders(CODEX), { code: "EEXIST" });
  assert.equal(fs.existsSync(configFolder(CODEX)), false, "the other half does not stay");
});

test("(4) only a real folder is used, and the log says once why not", () => {
  const { id } = store.addProviderAccount({ id: newAccountId("codex") });
  createAccountFolders(id);
  const login = loginFolder(id), lines = [];
  const look = () => usableLoginFolder(id, { log: (l) => lines.push(l) });
  fs.writeFileSync(loginFile(id), JSON.stringify({ tokens: { access_token: "placeholder" } }));
  assert.deepEqual([look(), accountUsable(id), lines.length], [login, true, 0]);
  const moved = path.join(root, "moved");
  fs.renameSync(login, moved);
  fs.symlinkSync(moved, login);
  assert.deepEqual([look(), look(), lines.length], [null, null, 1], "a good login behind a link is no login");
  assert.match(lines[0], /a link lies in its place/);
  assert.equal(accountUsable(id), false);
  fs.unlinkSync(login);
  assert.deepEqual([look(), lines.length], [null, 2]);
  fs.writeFileSync(login, "");
  assert.deepEqual([look(), lines.length], [null, 3]);
  fs.unlinkSync(login);
  fs.renameSync(moved, login);
  assert.deepEqual([look(), accountUsable(id), lines.length], [login, true, 3]);
});

test("(5) a login is a file with a login in it", () => {
  createAccountFolders(CODEX);
  const file = loginFile(CODEX);
  assert.equal(readLogin(CODEX), null);
  const real = path.join(root, "real.json");
  fs.writeFileSync(real, JSON.stringify({ tokens: {} }));
  fs.symlinkSync(real, file);
  assert.equal(readLogin(CODEX, { log: quiet }), null, "a link");
  fs.unlinkSync(file);
  execFileSync("mkfifo", [file]);
  assert.equal(readLogin(CODEX, { log: quiet }), null, "a FIFO");
  fs.unlinkSync(file);
  for (const text of ["", "[]", "null", "{", "7"]) { fs.writeFileSync(file, text); assert.equal(readLogin(CODEX), null, JSON.stringify(text)); }
  fs.writeFileSync(file, "{\"tokens\":{}}");
  assert.deepEqual(readLogin(CODEX), { tokens: {} });
});

test("(6) removed are the folders, never what a link in their place points to", () => {
  process.env.CBASE_CODEX_LOGIN = "shared";
  createAccountFolders(CLAUDE);
  fs.writeFileSync(loginFile(CLAUDE), "{}");
  removeAccountFolders(CLAUDE);
  assert.deepEqual([loginFolder(CLAUDE), configFolder(CLAUDE)].map((p) => fs.existsSync(p)), [false, false]);
  const kept = path.join(root, "kept");
  fs.mkdirSync(kept);
  fs.writeFileSync(path.join(kept, "file"), "x");
  createAccountFolders(CODEX);
  fs.rmdirSync(loginFolder(CODEX));
  fs.symlinkSync(kept, loginFolder(CODEX));
  removeAccountFolders(CODEX);
  assert.deepEqual([fs.readdirSync(kept), fs.readdirSync(path.join(home, ".codex-login")), fs.readdirSync(path.join(home, ".codex-accounts"))], [["file"], [], []]);
  removeAccountFolders(CODEX); // gone already
});
