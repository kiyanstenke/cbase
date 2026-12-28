// What a host says when it refuses an access that went along, in its own words, and what the person is told (server/git-refusal.js). The way through a clone
// and the git bar, with a store: project-clone.test.js (K2), (K3); what the pages show: web/test/clone-ios-binding.test.mjs, git-login.test.mjs (5).
//
// Counter-tests, each red: GITHUB_TOKEN as /./ (a password is called a token that is not accepted); without OF_ITS_OWN (SAML, the protected branch); NO_RIGHT
// before NOT_TAKEN (the old 403 for a password); `hidden` always false; `returned error: 403` back in NO_RIGHT (every reason of the host becomes "no right");
// refusedAt without the comparison of the address, without "failed to push some refs", or with any line instead of `fatal:`; hostWords without the masks.
import assert from "node:assert/strict";
import test from "node:test";
import { refusal, refusedAt } from "../electron/server/git-refusal.js";
import { setUiLang } from "../electron/server/i18n.js";

const HUB = "https://github.com/ada/shop.git/", LAB = "https://gitlab.com/team/shop.git/", TOKEN = `ghp_${"a1".repeat(18)}`, FINE = `github_pat_${"b2".repeat(20)}`, WORD = "placeholder-word";
/** The whole way: git's text, the addresses the repo talks to, the access that went along. */
const asked = (text, { secret = "", remotes = [HUB, LAB], ...more } = {}) => refusal(refusedAt(text, remotes, more), { secret });
const e403 = (url) => `fatal: unable to access '${url}': The requested URL returned error: 403`;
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
  ["GitHub, an organisation with its own sign-in", `remote: The 'ada' organization has enabled or enforced SAML SSO.\nremote: To access this repository, you must use the HTTPS remote with a personal access token\nremote: or SSH with an SSH key and passphrase\nremote: that has been authorized for this organization.\n${e403(HUB)}`, TOKEN,
    ["host", "The 'ada' organization has enabled or enforced SAML SSO. To access this repository, you must use the HTTPS remote with a personal access token or SSH with an SSH key and passphrase that has been authorized for this organization."]],
  ["GitHub, an address that is not allowed", `remote: The 'ada' organization has an IP allow list enabled, and your IP address is not permitted to access this resource.\n${e403(HUB)}`, TOKEN,
    ["host", "The 'ada' organization has an IP allow list enabled, and your IP address is not permitted to access this resource."]],
  ["GitHub, a kind of token the organisation forbids", `remote: \`ada\` forbids access via a personal access token (classic). Please use a fine-grained one.\n${e403(HUB)}`, TOKEN,
    ["host", "`ada` forbids access via a personal access token (classic). Please use a fine-grained one."]],
  ["GitHub, a suspended account", `remote: Your account is suspended. Please contact the support.\n${e403(HUB)}`, TOKEN, ["host", "Your account is suspended. Please contact the support."]],
  ["a 403 nobody has seen yet", `remote: Something new.\n${e403(HUB)}`, TOKEN, ["host", "Something new."]],
  ["a 403 without a word", e403(HUB), TOKEN, ["host", e403(HUB)]],
  ["GitHub, archived: no access helps", `remote: This repository was archived so it is read-only.\n${e403(HUB)}`, TOKEN, null],
  ["GitLab, terms to accept", `remote: HTTP Basic: Access denied. You must accept the Terms of Service in order to perform this action.\n${e403(LAB)}`, WORD,
    ["host", "HTTP Basic: Access denied. You must accept the Terms of Service in order to perform this action."]],
  ["GitLab, a blocked account", `remote: Your account has been blocked.\n${e403(LAB)}`, WORD, ["host", "Your account has been blocked."]],
  ["GitLab, an instance that takes nothing now", `remote: You can't push code to a read-only GitLab instance.\n${e403(LAB)}`, WORD, null],
  ["GitLab, full", `remote: Your push to this repository has been rejected because the namespace storage limit of 5 GB has been exceeded.\n${e403(LAB)}`, WORD, null],
  ["a proxy on the way", `fatal: unable to access '${HUB}': CONNECT tunnel failed, response 403`, TOKEN, null],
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
  assert.deepEqual(CASES.map(([name, text, secret]) => { const r = asked(text, { secret }); return [name, r && [r.reason, r.why]]; }), CASES.map(([name, , , says]) => [name, says]));
});

test("the sentence names the host and the repository and nothing of the access, not of an address either", () => {
  setUiLang("en");
  for (const [name, text, secret] of CASES) for (const address of [HUB, `https://ada:${secret}@github.com/ada/shop.git`]) {
    const said = JSON.stringify(asked(text.replaceAll(HUB, address), { secret, remotes: [address, LAB] }) ?? "");
    for (const piece of [secret, secret.slice(0, 8), "ada:"]) assert.ok(!said.includes(piece), name);
  }
});

test("in German too", () => {
  setUiLang("de");
  try {
    for (const [name, text, secret, says] of CASES) if (says && says[0] !== "host") assert.ok(/nimmt|Recht/.test(asked(text, { secret }).why), name);
  } finally { setUiLang("en"); }
});

test("only git's own line about an address the repo talks to counts, not the text of a hook", () => {
  const no = `fatal: Authentication failed for '${HUB}'`, pushed = "error: failed to push some refs to 'https://github.com/ada/shop.git'";
  const none = [
    ["a hook that asked another address", "fatal: Authentication failed for 'https://licences.example/list/'\nfix the header in a.js"],
    ["… another repository of the same host", "remote: Repository not found.\nfatal: repository 'https://github.com/ada/rules.git/' not found"],
    ["… this very one: the push had got through the door", `${no}\n${pushed}`],
    ["a program of a hook", "curl: (22) The requested URL returned error: 403\nHTTP Basic: Access denied\ninvalid credentials"],
    ["words of the host only", "remote: Invalid username or token.\nremote: fatal: Authentication failed for 'https://github.com/ada/shop.git/'"],
    ["a key a hook had no use for", `git@other.example: Permission denied (publickey).\n${pushed}`],
  ];
  for (const [name, text] of none) assert.equal(refusedAt(text, [HUB]), null, name);
  assert.equal(refusedAt(`checking …\n${no}`, ["https://ada@GitHub.com/ada/shop"]).host, "github.com", "one address, written differently");
  assert.equal(refusedAt("fatal: could not read Username for 'https://github.com': terminal prompts disabled", [LAB, HUB]).url, HUB, "git names the host alone");
  assert.equal(refusedAt("git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.", ["git@github.com:ada/shop.git"]).ssh, true);
  // A clone runs no hook, and the host may have sent it on.
  const moved = `fatal: Authentication failed for 'https://github.com/ada/store.git/'`;
  assert.deepEqual([refusedAt(moved, [HUB]), refusedAt(moved, [HUB], { hooks: false })?.host], [null, "github.com"]);
});

test("what the host wrote goes along: without its access, bounded, and only what stands before the refusal", () => {
  setUiLang("en");
  const said = (lines, secret = TOKEN) => asked(`remote: from another address\nfatal: unable to access 'https://x.example/': gone\n${lines.map((l) => `remote: ${l}`).join("\n")}\nfatal: Authentication failed for '${HUB}'`, { secret }).said;
  assert.equal(said(["Invalid username or token.", "", "=====", "See https://help.example/x"]), "Invalid username or token.\nSee https://help.example/x");
  assert.equal(said([`Bad: ${TOKEN}, ${FINE}, https://ada:${WORD}@h.example/x`]), "Bad: …, …, https://h.example/x");
  assert.equal(said([`Bad: ${WORD}`, `and p%40ss`], WORD), "Bad: …\nand p%40ss");
  assert.equal(said(["and p%40ss/"], "p@ss"), "and …/");
  assert.equal(said(["one\u202Etwo\u0007 \u200b"]), "one two");
  assert.equal([...said(["ø".repeat(5000)])].length, 601);
  assert.equal(said(Array(50).fill("row")).split("\n").length, 12);
  assert.equal(asked(HUB_NO, { secret: WORD }).said, "Invalid username or token. Password authentication is not supported for Git operations.");
});
