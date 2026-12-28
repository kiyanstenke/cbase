// Why a host said no although it was given an access. git tells apart what one sentence used to hold ("the access was rejected"): the token is not taken
// at all, or it is and has no right to this repository. The way out is a different one each time, so the person is told which it is: for the clone of a new
// project and its submodules (projectbox/setup/clone.js) and for the git bar (workspaces/git-auth.js).
//
//   refusedAt(message, remotes, { hooks })  → where git was turned away, or null: `{ host, url, ssh, fatal, said, access, denied, closed }`. Only git's own `fatal:`
//                                            line counts, and only one about an address of `remotes`: the text of a hook, of a program it calls and of the
//                                            repository stays what it is. `hooks: false` for a step that runs none (a clone): there the host may have sent
//                                            git on to another address, and any address of a `fatal:` counts.
//     said    what the host itself wrote (the `remote:` lines before it), bounded, without control characters and without anything that opens a door
//     access  git asks for an access or for another one (401, 403, no name to log in with, no key); false for the rest ("not found", no network)
//     denied  403: the host knows who asks and says no
//     closed  the host says something no access changes: archived, read-only, full
//   refusal(at, { secret })                 → what is wrong with the access that went along, `{ reason, why, said }`, or null: nothing is
//     reason  "token"     the host does not take this token
//             "password"  the same, and it can be none: GitHub takes no password from git
//             "right"     the token is taken, but it may not do this with this repository. A host that keeps its private repositories quiet says "not found"
//                         here, as it does for a wrong address: then the sentence names both
//             "host"      it said no for a reason of its own (an address that is not allowed, a kind of token an organisation forbids, a suspended account).
//                         Only sentences known here are put into other words, so `why` is what the host wrote
//     why     the sentence, in the language of the person. `said` stands beside it, quietly
//
// `secret` is only looked at for its form, and taken out of what the host wrote. Neither it nor a piece of it is in the answer; an address is named by its
// host and path alone.
import { T } from "./i18n.js";

const NOT_TAKEN = /authentication failed|invalid username or (?:password|token)|password authentication (?:is not supported|was removed)|support for password authentication was removed|http basic: access denied(?:\.?\s*$|\. (?:the provided|if a password))|invalid credentials|bad credentials|returned error: 401/im;
/** The host names its own reason, which another token of the same person may or may not get around: its words stay. */
const OF_ITS_OWN = /SAML SSO|terms of service|forbids access via|IP allow list|account (?:is|was|has been|is currently) (?:suspended|blocked|locked|deactivated|disabled)/i;
/** No access changes this: the repository takes nothing from anybody. */
const NOT_THE_ACCESS = /protected branch|archived|read-only (?:\w+ )?instance|storage (?:limit|quota)|size limit|repository (?:'[^']*' )?(?:is|has been) disabled/i;
const NOT_FOUND = /repository not found|repository '[^']*' not found|could not be found or you don't have permission/i;
const NO_RIGHT = /write access to repository not granted|permission to \S+ denied to |not allowed to (?:download code from|push code to) this project/i;
const ASKS = /authentication failed for '|could not read (?:username|password) for '|returned error: 40[13]\b/i;
const NO_KEY = /permission denied \(publickey|host key verification failed/i;
/** ghp_, gho_, ghu_, ghs_, ghr_, github_pat_, and the forty digits of before 2021. */
const GITHUB_TOKEN = /^(?:gh[a-z]_\w{10,}|github_pat_\w{10,}|[0-9a-f]{40})$/;
const TOKENS = /\b(?:gh[a-z]_|github_pat_|gl[a-z]{2,8}-)[\w-]{6,}/g;
const SAID_MAX = 600, SAID_LINES = 12;

/** An address as `{ host, port, repo }`; null = not one of the web. */
function addressOf(text) {
  try {
    const u = new URL(text);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const repo = decodeURIComponent(u.pathname).replace(/^\/+|\/+$/g, "").replace(/\.git$/, "").replace(/[\p{Cc}\p{Cf}]/gu, "").slice(0, 200);
    return { host: u.hostname.toLowerCase(), port: u.port, repo };
  } catch { return null; }
}
/** git names only the host where it asks for a name or a password. */
const same = (a, b) => a.host === b.host && a.port === b.port && (!a.repo || a.repo.toLowerCase() === b.repo.toLowerCase());

export function refusedAt(message, remotes = [], { hooks = true } = {}) {
  const lines = String(message || "").split(/\r?\n/), known = remotes.map(addressOf).filter(Boolean);
  // git says this when the other side was reached and a hook here, or the host there, turned the commits away: nobody was refused at the door.
  if (hooks && lines.some((l) => /^error: failed to push some refs to /.test(l))) return null;
  for (const [i, line] of lines.entries()) {
    if (!/^fatal: /.test(line)) continue;
    if (/^fatal: could not read from remote repository/i.test(line)) {
      if (lines.slice(0, i).some((l) => NO_KEY.test(l))) return { host: "", url: "", ssh: true, fatal: line, said: "", access: true, denied: false, closed: false };
      continue;
    }
    const url = /'(https?:\/\/[^'\s]{1,2000})'/i.exec(line)?.[1], at = url && addressOf(url);
    if (!at || (hooks && !known.some((k) => same(at, k)))) continue;
    let from = i;
    while (from && /^remote:/.test(lines[from - 1])) from -= 1;
    return { host: at.host, url: at.repo ? url : remotes.find((r) => { const k = addressOf(r); return k && same(at, k); }) || url, ssh: false, fatal: line,
      said: lines.slice(from, i).map((l) => l.replace(/^remote: ?/, "")).join("\n"), access: ASKS.test(line), denied: /returned error: 403\b/i.test(line),
      closed: NOT_THE_ACCESS.test(lines.slice(from, i).join("\n")) };
  }
  return null;
}

/** The stored access, whatever looks like one, and the name and password in an address. */
export function withoutAccess(said, secret = "") {
  let text = String(said || "");
  for (const piece of new Set([secret, secret && encodeURIComponent(secret)])) if (piece) text = text.replaceAll(piece, "…");
  return text.replace(TOKENS, "…").replace(/(\w+:\/\/)[^\s/@]*@/g, "$1");
}

/** What the host wrote, fit to be shown: no frame of signs, no control characters, no access, no more than a few lines. */
export function hostWords(said, secret = "") {
  const lines = withoutAccess(said, secret).split("\n").map((l) => l.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim()).filter((l) => /[\p{L}\p{N}]/u.test(l));
  const short = lines.slice(0, SAID_LINES).join("\n"), cut = [...short].slice(0, SAID_MAX).join("");
  return cut.length < short.length || lines.length > SAID_LINES ? `${cut}…` : cut;
}

export function refusal(at, { secret = "" } = {}) {
  if (!at || at.ssh || at.closed) return null;
  const text = `${at.said}\n${at.fatal}`, said = hostWords(at.said, secret), where = at.host, github = where === "github.com";
  const own = () => ({ reason: "host", why: said.replace(/\n/g, " ") || hostWords(at.fatal, secret), said: "" });
  if (OF_ITS_OWN.test(at.said)) return own();
  if (NOT_TAKEN.test(text)) {
    // GitHub adds "Password authentication is not supported" to every token it does not take: only the form of what is stored tells whether that is the matter.
    if (github && secret && !GITHUB_TOKEN.test(secret.trim())) return { reason: "password", said, why: T("GitHub takes no password here, only a personal access token.") };
    return { reason: "token", said, why: github ? T`${where} does not accept this token.` : T`${where} does not accept this token or password.` };
  }
  const hidden = NOT_FOUND.test(text);
  if (!hidden && !NO_RIGHT.test(text)) return at.denied ? own() : null;
  const repo = addressOf(at.url)?.repo || T("this repository");
  return { reason: "right", said, why: github
    ? hidden ? T`This token has no right to ${repo}, or there is no such repository. Choose it in the token's settings and allow Contents.`
      : T`This token has no right to ${repo}. Choose the repository in the token's settings and allow Contents.`
    : hidden ? T`This access has no right to ${repo}, or there is no such repository.` : T`This access has no right to ${repo}.` };
}
