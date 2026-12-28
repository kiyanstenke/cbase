// What a host says when it refuses an access that went along, in its own words, and what the person is told (server/git-refusal.js). The way through a clone
// and the git bar, with a store: project-clone.test.js (K2), (K3); what the pages show: web/test/clone-ios-binding.test.mjs, git-login.test.mjs (5).
//
// Counter-tests, each red: GITHUB_TOKEN as /./ (a password is called a token that is not accepted); without OF_ITS_OWN (SAML, the protected branch); NO_RIGHT
// before NOT_TAKEN (the old 403 for a password); `hidden` always false.
import assert from "node:assert/strict";
import test from "node:test";
import { refusal } from "../electron/server/git-refusal.js";
import { setUiLang } from "../electron/server/i18n.js";

const HUB = "https://github.com/ada/shop.git/", LAB = "https://gitlab.com/team/shop.git/", TOKEN = `ghp_${"a1".repeat(18)}`, FINE = `github_pat_${"b2".repeat(20)}`, WORD = "placeholder-word";
const HUB_NO = `remote: Invalid username or token. Password authentication is not supported for Git operations.\nfatal: Authentication failed for '${HUB}'`;
const TOKEN_SAYS = "github.com does not accept this token.", PASSWORD_SAYS = "GitHub takes no password here, only a personal access token.";
const RIGHT = "This token has no right to ada/shop. Choose the repository in the token's settings and allow Contents.";
const HIDDEN = "This token has no right to ada/shop, or there is no such repository. Choose it in the token's settings and allow Contents.";
const CASES = [
  ["GitHub, a token that ended or was mistyped", HUB_NO, TOKEN, ["token", TOKEN_SAYS]],
  ["… of the newer kind", HUB_NO, FINE, ["token", TOKEN_SAYS]],
  ["… of before 2021", HUB_NO, "0123456789".repeat(4), ["token", TOKEN_SAYS]],
  ["GitHub, a password", HUB_NO, WORD, ["password", PASSWORD_SAYS]],
  ["GitHub, a password, as it said it before", `remote: Support for password authentication was removed on August 13, 2021.\nremote: Please see the documentation for information on currently recommended modes of authentication.\nfatal: unable to access '${HUB}': The requested URL returned error: 403`, WORD, ["password", PASSWORD_SAYS]],
  ["GitHub, the older words", `remote: Invalid username or password.\nfatal: Authentication failed for '${HUB}'`, TOKEN, ["token", TOKEN_SAYS]],
  ["GitHub, a repository the token was not given", `remote: Repository not found.\nfatal: repository '${HUB}' not found`, FINE, ["right", HIDDEN]],
  ["GitHub, a token that may only read", `remote: Write access to repository not granted.\nfatal: unable to access '${HUB}': The requested URL returned error: 403`, FINE, ["right", RIGHT]],
  ["GitHub, somebody else's repository", `remote: Permission to ada/shop.git denied to bob.\nfatal: unable to access '${HUB}': The requested URL returned error: 403`, TOKEN, ["right", RIGHT]],
  ["GitHub, an organisation with its own sign-in: its words hold the way out", `remote: The 'ada' organization has enabled or enforced SAML SSO.\nremote: To access this repository, you must use the HTTPS remote with a personal access token\nremote: or SSH with an SSH key and passphrase\nremote: that has been authorized for this organization.\nfatal: unable to access '${HUB}': The requested URL returned error: 403`, TOKEN, null],
  ["GitLab, a wrong token", `remote: HTTP Basic: Access denied. The provided password or token is incorrect or your account has 2FA enabled and you must use a personal access token instead of a password. See https://gitlab.com/help/topics/git/troubleshooting_git#error-on-git-fetch-http-basic-access-denied\nfatal: Authentication failed for '${LAB}'`, WORD, ["token", "gitlab.com does not accept this token or password."]],
  ["GitLab, a project it does not show", `remote: The project you were looking for could not be found or you don't have permission to view it.\nfatal: repository '${LAB}' not found`, WORD, ["right", "This access has no right to team/shop, or there is no such repository."]],
  ["GitLab, a role that may not push", `remote: You are not allowed to push code to this project.\nfatal: unable to access '${LAB}': The requested URL returned error: 403`, WORD, ["right", "This access has no right to team/shop."]],
  ["GitLab, a role that may not read the code", `remote: You are not allowed to download code from this project.\nfatal: unable to access '${LAB}': The requested URL returned error: 403`, WORD, ["right", "This access has no right to team/shop."]],
  ["GitLab, a protected branch: the access is fine", "remote: GitLab: You are not allowed to push code to protected branches on this project.\n ! [remote rejected] main -> main (pre-receive hook declined)\nerror: failed to push some refs to 'https://gitlab.com/team/shop.git'", WORD, null],
  ["no network", `fatal: unable to access '${HUB}': Could not resolve host: github.com`, TOKEN, null],
  ["work of somebody else came first", " ! [rejected] main -> main (fetch first)\nerror: failed to push some refs to 'https://github.com/ada/shop.git'", TOKEN, null],
];

test("each host's words are told apart: not accepted, no password here, no right to this repository", () => {
  setUiLang("en");
  assert.deepEqual(CASES.map(([name, text, secret]) => { const r = refusal(text, { secret }); return [name, r && [r.reason, r.why]]; }), CASES.map(([name, , , says]) => [name, says]));
});

test("the sentence names the host and the repository and nothing of the access, not of an address either", () => {
  setUiLang("en");
  for (const [name, text, secret] of CASES) for (const address of [HUB, `https://ada:${secret}@github.com/ada/shop.git`]) {
    const said = JSON.stringify(refusal(text.replaceAll(HUB, address), { secret, url: address }) ?? "");
    for (const piece of [secret, secret.slice(0, 8), "ada:"]) assert.ok(!said.includes(piece), name);
  }
  // Where git names no address, the one that was asked for counts.
  assert.equal(refusal("remote: Repository not found.", { url: HUB }).why, HIDDEN);
  assert.equal(refusal("remote: Repository not found.", { host: "git.example.com" }).why, "This access has no right to this repository, or there is no such repository.");
});

test("in German too", () => {
  setUiLang("de");
  try {
    for (const [name, text, secret, says] of CASES) if (says) assert.ok(/nimmt|Recht/.test(refusal(text, { secret }).why), name);
  } finally { setUiLang("en"); }
});
