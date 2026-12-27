// The accounts a workspace works with (one per provider): the field `accounts` in the answers of a workspace, and
// PUT /api/workspaces/:id/accounts { provider, account } — fields, codes and the event: ../account/accounts-contract.js.
// Storing a choice lets go on what waits at the limit of the account before it (../runs/account-switch.js).
import { ACCOUNT_CODES, CHOICE_EVENT } from "../account/accounts-contract.js";
import { T } from "../i18n.js";
import { isProviderId } from "../providers/index.js";
import { accountFor, accountLabel, accountUsable, accountsOf, workspaceAccounts } from "../providers/accounts.js";
import { continueWithAccount } from "../runs/account-switch.js";
import { NEXT, readBody, send } from "../runtime/http.js";
import { broadcast } from "../runtime/sse.js";
import * as store from "../store.js";

export const withAccounts = (ws) => (ws ? { ...ws, accounts: workspaceAccounts(ws.id) } : ws);

export async function accountsWorkspaceRoutes(ctx) {
  const { m, sub } = ctx;
  if (sub === "/accounts" && m === "PUT") return choose(ctx);
  return NEXT;
}

async function choose({ req, res, wid }) {
  const { provider, account } = (await readBody(req)) || {};
  // Both are required: a missing one is no instruction, least of all "the first account".
  if (!isProviderId(provider)) return send(res, 400, { error: T("Unknown provider") });
  if (typeof account !== "string" || !account) return send(res, 400, { error: T("“account” is missing") });
  // From here on without an `await`: an account is not removed between the look and the row.
  if (!accountsOf(provider).includes(account)) return send(res, 400, { error: T("This account no longer exists."), code: ACCOUNT_CODES.unknown });
  const answer = (continued) => send(res, 200, { accounts: workspaceAccounts(wid), continued });
  // The second of two screens, or two clicks: nothing changes, and nothing that waits is touched again.
  if (accountFor({ workspaceId: wid, provider }) === account) return answer(0);
  if (accountUsable(account) === false) {
    return send(res, 409, { error: T`The account “${accountLabel(account)}” is signed out. Sign in under Settings → Providers first.`, code: ACCOUNT_CODES.signedOut });
  }
  store.setWorkspaceAccount(wid, provider, account);
  broadcast({ type: CHOICE_EVENT, workspaceId: wid, accounts: workspaceAccounts(wid) });
  return answer(continueWithAccount(wid, provider));
}
