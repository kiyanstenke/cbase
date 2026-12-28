// Why a host said no although it was given an access. git tells apart what one sentence used to hold ("the access was rejected"): the token is not taken
// at all, or it is and has no right to this repository. The way out is a different one each time, so the person is told which it is: for the clone of a new
// project and its submodules (projectbox/setup/clone.js) and for the git bar (workspaces/git-auth.js).
//
//   refusal(message, { host, secret, url })  → { reason, why, host } or null: git says nothing about it (then the caller's own words stand)
//     reason  "token"     the host does not take this token
//             "password"  the same, and it can be none: GitHub takes no password from git
//             "right"     the token is taken, but it may not do this with this repository. A host that keeps its private repositories quiet says "not found"
//                         here, as it does for a wrong address: then the sentence names both
//     why     the sentence, in the language of the person
//
// `secret` is only looked at for its form. Neither it nor a piece of it is in the answer; an address is named by its host and path alone.
import { T } from "./i18n.js";

const NOT_TAKEN = /authentication failed|invalid username or (?:password|token)|password authentication (?:is not supported|was removed)|support for password authentication was removed|http basic: access denied|invalid credentials|bad credentials|returned error: 401/i;
/** An organisation that wants its own sign-in for a token says so with its address, and a protected branch is no matter of the access. Both stay as git says them. */
const OF_ITS_OWN = /SAML SSO|protected branch/i;
export const NOT_FOUND = /repository not found|repository '[^']*' not found|could not be found or you don't have permission/i;
const NO_RIGHT = /write access to repository not granted|permission to \S+ denied to |not allowed to (?:download code from|push code to) this project|returned error: 403/i;
/** ghp_, gho_, ghu_, ghs_, ghr_, github_pat_, and the forty digits of before 2021. */
const GITHUB_TOKEN = /^(?:gh[a-z]_\w{10,}|github_pat_\w{10,}|[0-9a-f]{40})$/;

/** Host and path of the repository git names in its message, or of `url`. */
function named(message, url) {
  for (const text of [/'(https:\/\/[^'\s]{1,2000})'/i.exec(message)?.[1], url]) {
    try {
      const u = new URL(text);
      const repo = decodeURIComponent(u.pathname).replace(/^\/+|\/+$/g, "").replace(/\.git$/, "").replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 200);
      if (u.protocol === "https:" && repo) return { host: u.hostname.toLowerCase(), repo };
    } catch { /* the next one */ }
  }
  return { host: "", repo: "" };
}

export function refusal(message, { host = "", secret = "", url = "" } = {}) {
  const text = String(message || "");
  if (OF_ITS_OWN.test(text)) return null;
  const at = named(text, url), where = at.host || host, github = where === "github.com";
  if (NOT_TAKEN.test(text)) {
    // GitHub adds "Password authentication is not supported" to every token it does not take: only the form of what is stored tells whether that is the matter.
    if (github && secret && !GITHUB_TOKEN.test(secret.trim())) return { reason: "password", host: where, why: T("GitHub takes no password here, only a personal access token.") };
    return { reason: "token", host: where, why: github ? T`${where} does not accept this token.` : T`${where} does not accept this token or password.` };
  }
  const hidden = NOT_FOUND.test(text);
  if (!hidden && !NO_RIGHT.test(text)) return null;
  const repo = at.repo || T("this repository");
  return { reason: "right", host: where, why: github
    ? hidden ? T`This token has no right to ${repo}, or there is no such repository. Choose it in the token's settings and allow Contents.`
      : T`This token has no right to ${repo}. Choose the repository in the token's settings and allow Contents.`
    : hidden ? T`This access has no right to ${repo}, or there is no such repository.` : T`This access has no right to ${repo}.` };
}
