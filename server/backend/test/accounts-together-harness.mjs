// Real CLIs find their login by themselves. This harness puts that in front of the fakes of chat-tree-harness.mjs: the server is a process of its own
// (it can be killed), everything goes over its routes, and what counts is WHICH LOGIN each start found, not what the server says it gave.
//
//   together(fn)   three providers with a first login each. `ctx` of withProviders has in addition:
//     starts()                 every start of a CLI in order: { cli, what, claude, codex, at }. `claude` and `codex` are the logins a `claude` and a `codex`
//                              find in its environment, by the rules of the real ones ("none" without) — so also what one would use that an agent types
//                              itself —, `what` "run", "status", "logout" or "typed" (a shell, a hook), `at` its working folder
//     asked()                  whose usage the server asked the provider for: the logins, in order
//     add(provider, name)      a further account through the routes, signed in as the CLI does it → its id
//     signIn(id)               its login file, as the CLI writes it
//     choose(workspaceId, provider, account) → the body of the answer
//     limit(login, words)      the provider refuses everything of this login with these words (null: no longer); an OpenRouter key: with an answer 402
//     usage(login, percent)    what the usage endpoint says of a Claude login
//     terminal(url, body)      a shell opened there; types both CLIs into it → what they found
//   LOGIN     the first logins; the one of a further account is `placeholder-<id>`, for OpenRouter its key
//   TYPED     a command that writes down what `claude` and `codex` find where it runs
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { MODEL, withProviders } from "./chat-tree-harness.mjs";

export const LOGIN = Object.freeze({ claude: "placeholder-claude", codex: "placeholder-codex", openrouter: "test" });
export const TYPED = '"$CLAUDE_BIN" typed; "$CODEX_BIN" typed';

// Stands in the place of a fake and hands on to it. A login is found as the real CLI finds it: the folder for the login, the settings folder, the home.
const front = (cli, root) => `#!/bin/sh
claude=$(sed -n 's/.*"\\(placeholder-[0-9a-z-]*\\)".*/\\1/p' "\${CLAUDE_SECURESTORAGE_CONFIG_DIR:-\${CLAUDE_CONFIG_DIR:-$HOME/.claude}}/.credentials.json" 2>/dev/null)
codex=$(sed -n 's/.*"\\(placeholder-[0-9a-z-]*\\)".*/\\1/p' "\${CODEX_HOME:-$HOME/.codex}/auth.json" 2>/dev/null)
own=$${cli}
what=run
case "$1 $2" in "typed "*) what=typed;; "auth status"|"login status") what=status;; "auth logout"|"logout "*) what=logout;; "doctor "*|"app-server "*) what=other;; esac
printf '%s\\n' "${cli}|$what|\${claude:-none}|\${codex:-none}|$PWD" >> "${root}/logins.txt"
case $what in
  typed) exit 0;;
  status) [ -n "$own" ] || { ${cli === "claude" ? `echo '{"loggedIn":false}'` : "echo 'Not logged in' >&2"}; exit 1; }
    ${cli === "claude" ? `echo "{\\"loggedIn\\":true,\\"email\\":\\"$own@example.com\\",\\"orgId\\":\\"org-$own\\",\\"subscriptionType\\":\\"max\\"}"` : "echo 'Logged in using ChatGPT' >&2"}; exit 0;;
  logout) rm -f ${cli === "claude" ? '"${CLAUDE_SECURESTORAGE_CONFIG_DIR:-$HOME/.claude}/.credentials.json"' : '"${CODEX_HOME:-$HOME/.codex}/auth.json"'}; exit 0;;
  other) exit 1;;
esac
[ -n "$own" ] || { echo 'Not logged in' >&2; exit 1; }
[ -f "${root}/limited-$own" ] && { cat "${root}/limited-$own" >&2; exit 1; }
exec "${root}/fake-${cli}-itself" "$@"
`;
// In the server: nobody outside is asked. The usage endpoint knows what usage() has put down for a login, everything else is not there.
const NETWORK = `import fs from "node:fs";
const real = globalThis.fetch, root = process.env.TEST_NETWORK;
globalThis.fetch = async (url, init) => {
  const to = String(url?.url || url);
  if (!to.startsWith("https:")) return real(url, init);
  if (!to.endsWith("/api/oauth/usage")) return new Response("{}", { status: 404 });
  const login = String(init?.headers?.Authorization || "").replace("Bearer ", "");
  fs.appendFileSync(root + "/asked.txt", login + "\\n");
  try { return new Response(fs.readFileSync(root + "/usage-" + login + ".json", "utf8")); } catch { return new Response("{}", { status: 404 }); }
};
`;

const VARS = ["HOME", "CODEX_HOME", "CLAUDE_CONFIG_DIR", "CLAUDE_SECURESTORAGE_CONFIG_DIR", "CLAUDE_CODE_OAUTH_TOKEN", "NPX_BIN", "NODE_OPTIONS", "TEST_NETWORK", "SHELL"];
const loginText = (cli, login) => JSON.stringify(cli === "codex" ? { tokens: { access_token: login, account_id: login } } : { claudeAiOauth: { accessToken: login, expiresAt: Date.now() + 1e9 } });
const lines = (file) => { try { return fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean); } catch { return []; } };

export async function together(fn) {
  const before = Object.fromEntries(VARS.map((k) => [k, process.env[k]]));
  const spot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cbase-together-")));
  try {
    const home = path.join(spot, "home");
    for (const d of [".claude", ".codex"]) fs.mkdirSync(path.join(home, d), { recursive: true });
    fs.writeFileSync(path.join(home, ".claude", ".credentials.json"), loginText("claude", LOGIN.claude));
    fs.writeFileSync(path.join(home, ".codex", "auth.json"), loginText("codex", LOGIN.codex));
    fs.writeFileSync(path.join(spot, "network.mjs"), NETWORK);
    fs.writeFileSync(path.join(spot, "npx"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    for (const k of VARS) delete process.env[k];
    Object.assign(process.env, { HOME: home, CODEX_HOME: path.join(home, ".codex"), NPX_BIN: path.join(spot, "npx"), SHELL: "/bin/sh", TEST_NETWORK: spot, NODE_OPTIONS: `--import=${pathToFileURL(path.join(spot, "network.mjs"))}` });
    await withProviders(async (ctx) => {
      const { root, call, dataRoot, engine, waitForTruthy } = ctx;
      for (const cli of ["claude", "codex"]) {
        const f = path.join(root, `fake-${cli}`);
        fs.renameSync(f, `${f}-itself`);
        fs.writeFileSync(f, front(cli, root), { mode: 0o755 });
      }
      await call("PUT", "/api/auto-continue", { enabled: true });
      const ok = async (...a) => { const r = await call(...a); if (r.status >= 300) throw new Error(`${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
      const starts = () => lines(path.join(root, "logins.txt")).map((l) => { const [cli, what, claude, codex, at] = l.split("|"); return { cli, what, claude, codex, at }; });
      const signIn = (id) => {
        const cli = id.split("-")[0];
        fs.writeFileSync(path.join(dataRoot, "data", "account-logins", id, cli === "codex" ? "auth.json" : ".credentials.json"), loginText(cli, `placeholder-${id}`));
      };
      await fn({
        ...ctx, ok, starts, signIn,
        asked: () => lines(path.join(spot, "asked.txt")),
        add: async (provider, name) => {
          const { account } = await ok("POST", "/api/accounts", { provider, name, ...(provider === "openrouter" ? { apiKey: `placeholder-${name}` } : {}) });
          if (provider !== "openrouter") signIn(account.id);
          return account.id;
        },
        workspace: async (name) => { const folder = path.join(root, name); fs.mkdirSync(folder); return ok("POST", "/api/workspaces", { name, path: folder }); },
        choose: (workspaceId, provider, account) => ok("PUT", `/api/workspaces/${workspaceId}/accounts`, { provider, account }),
        limit: (login, words) => {
          const file = path.join(root, `limited-${login}`);
          if (words === null) { fs.rmSync(file, { force: true }); engine.refused.delete(login); return; }
          fs.writeFileSync(file, words);
          engine.refused.set(login, { status: 402, body: { error: { code: 402, message: "Insufficient credits." } } });
        },
        usage: (login, percent) => fs.writeFileSync(path.join(spot, `usage-${login}.json`), JSON.stringify({
          five_hour: { utilization: 3, resets_at: new Date(Date.now() + 3 * 3_600_000).toISOString() }, seven_day: { utilization: percent, resets_at: new Date(Date.now() + 48 * 3_600_000).toISOString() },
        })),
        terminal: async (url, body = {}) => {
          const { id, available, error } = await ok("POST", url, body);
          if (!available) throw new Error(`no terminal: ${error}`);
          const typed = () => starts().filter((s) => s.what === "typed").length, n = typed();
          await ok("POST", `/api/terminal/${id}/input`, { data: `${TYPED}\n` });
          await waitForTruthy(() => typed() === n + 2, "both typed");
          const found = starts().filter((s) => s.what === "typed").slice(n);
          return { id, claude: found.find((s) => s.cli === "claude").claude, codex: found.find((s) => s.cli === "codex").codex };
        },
        chatIn: (workspaceId, provider, title, more = {}) => ctx.chatAt(provider, { workspaceId, title, ...more }),
        model: (p) => MODEL[p].split("::")[1],
      });
    }, { childProcess: true });
  } finally {
    for (const [k, v] of Object.entries(before)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    fs.rmSync(spot, { recursive: true, force: true, maxRetries: 20, retryDelay: 150 });
  }
}
