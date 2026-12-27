// The logins every child of a run gets: ONE function for both CLIs, because an agent of any provider can type `claude` or `codex`
// itself, and that call has to use the workspace's account too. Laid over the environment of each child — the two CLIs, the shells,
// hooks and external MCP servers of the loop engine, monitors, the hook "SubagentStop", a new shell of a workspace.
//
//   CLAUDE_SECURESTORAGE_CONFIG_DIR   the login folder of the workspace's Claude account
//   CODEX_HOME                        the Codex home of its Codex account, at the place the child runs
//
// A first account adds NOTHING, not even an empty value: `{}` means "as it always was", and an empty
// CLAUDE_SECURESTORAGE_CONFIG_DIR is a statement of the image (entry.sh sets it when the move of the login failed).
//
// ON A CONNECTED MACHINE it is always `{}`: a CLI there has the sign-in of that machine, and no folder of this server means anything there.
//
// A shell or a project container cannot be told later: the values hold until the child ends. So they are made right before a start,
// and the Codex home is complete by then (connectors/codex-home.js prepareCodexHome).
import { accountFor, loginFolder } from "./accounts.js";
import { prepareCodexHome } from "./connectors/codex-home.js";

/**
 * @param {string} workspaceId
 * @param {object|null} [instance]  the project container the child runs in; null = in the backend
 * @param {{ provider?: string, account?: string }} [own]  provider and account of the run itself, fixed since its start
 *   (`spec.account`); the other CLI's account comes from the workspace now. Left out (a shell, a monitor after a restart): both do.
 * @returns {Record<string, string>}
 */
export function accountEnvironment(workspaceId, instance = null, own = {}) {
  if (instance?.kind === "machine") return {};
  const of = (provider) => (own?.provider === provider && own.account ? own.account : accountFor({ workspaceId, provider }));
  const env = {};
  const claude = loginFolder(of("claude"));
  if (claude) env.CLAUDE_SECURESTORAGE_CONFIG_DIR = claude;
  const codex = prepareCodexHome(of("codex"), instance);
  if (codex) env.CODEX_HOME = codex;
  return env;
}

/** The environment of the server with these values over it — the server's own object when there is none (a start then is what it always was). */
export function withAccounts(env, workspaceId, instance = null, own = {}) {
  const values = accountEnvironment(workspaceId, instance, own);
  return Object.keys(values).length ? { ...env, ...values } : env;
}
