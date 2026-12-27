// The state of an account as its own login says it: signed in or not, address, plan. What was read is noted with the account
// (providers/accounts.js `seen`), so that a list has a name for it while it is signed out — and `accounts_changed` goes out when a
// screen would show something else. With one account per provider nothing is noted and nothing goes out.
//
// WHILE A SIGN-IN IS OPEN (sign-in.js) the account is what it was: what its login says goes to the gate of that sign-in first, and nothing of it is noted or
// shown before it counts. The gate is taken before the CLI is asked: an answer from before a refusal is no answer after it.
//
// THE FIRST CLAUDE ACCOUNT. The status command takes the name from the settings folder all runs share, and every `claude -p` writes the
// account IT ran with into it (usage.js). While the file names somebody else, the command says whether the first account is signed in
// (that comes from its login) but not who it is: then the name read last stands.
import { getConnector, runningWith } from "../providers/index.js";
import { accountLabel, accountProvider, isFirstAccount, noteSeen, openRouterKey, seenOf, severalOf } from "../providers/accounts.js";
import { codexIdentity } from "../providers/connectors/codex-account.js";
import * as store from "../store.js";
import { broadcast } from "../runtime/sse.js";
import { emitWaitsAnew } from "../runs/auto-continue.js";
import { ACCOUNTS_EVENT } from "./accounts-contract.js";
import { claudeAuth, namesAnother, rememberMark } from "./usage.js";

/** A screen has to ask GET /api/accounts again, and a chat that waits at a limit may have another account to offer. */
export function accountsChanged() {
  try { broadcast({ type: ACCOUNTS_EVENT }); } catch { /* the event is only the fast path */ }
  emitWaitsAnew();
}

const gates = new Map(); // account → { ended(), judge(now, ended) }
export const signInOpens = (account, gate) => { gates.set(account, gate); };
export const signInCloses = (account, gate) => { if (gates.get(account) === gate) gates.delete(account); };
export const signInOpen = (account) => gates.has(account);
/** Taken before the login is read, asked with what it says. → does that count? */
function gateOf(account) {
  const gate = gates.get(account), ended = gate?.ended();
  return async (now) => !gate || gate.judge(now, ended);
}

const SHOWN = ["connected", "address", "plan", "orgName"]; // what the label is made of, too
function note(account, fields) {
  const before = seenOf(account);
  noteSeen(account, fields);
  const after = seenOf(account);
  if (SHOWN.some((k) => (before[k] ?? "") !== (after[k] ?? ""))) accountsChanged();
}

// The last SUCCESSFULLY read sign-in state per Claude account. If the CLI runs into an error or its time limit (under load), it stands —
// otherwise the usage ring disappears although the login is unchanged. Per account: one value for all would show one's sign-out at another.
const lastConnected = new Map();

/**
 * `{ connected, status, error }` of a Claude account. `status`: what `claude auth status --json` printed, with the name of the RIGHT
 * account; null when it could not be read.
 */
export async function claudeStatus(account = "claude") {
  const first = isFirstAccount(account);
  const before = first && namesAnother(), counts = gateOf(account);
  const { err, stdout } = await claudeAuth(["auth", "status", "--json"], account);
  let j;
  try { j = JSON.parse(stdout); if (!j || typeof j !== "object") throw new Error("no object"); }
  catch { return { connected: lastConnected.get(account) ?? seenOf(account).connected ?? false, status: null, error: err || null }; }
  if (!(await counts(claudeSeen(j)))) return { connected: Boolean(seenOf(account).connected), status: null, error: null };
  const connected = Boolean(j.loggedIn);
  lastConnected.set(account, connected);
  if (first && (before || namesAnother())) {
    const seen = seenOf(account);
    const { email, orgId, orgName, subscriptionType, planTier, ...rest } = j;
    note(account, { connected });
    return { connected, status: connected ? { ...rest, email: seen.address, orgId: seen.org, orgName: seen.orgName, subscriptionType: seen.plan } : rest, error: null };
  }
  note(account, claudeSeen(j));
  if (!first) rememberMark(account);
  return { connected, status: j, error: null };
}
// A signed-out account keeps the name it had: the list says who has to sign in again.
const claudeSeen = (j) => (!j.loggedIn ? { connected: false }
  : { connected: true, address: String(j.email || ""), plan: String(j.subscriptionType || ""), org: String(j.orgId || ""), orgName: String(j.orgName || "") });

/** The login of a refused sign-in is deleted. */
export function signedOut(account) {
  if (accountProvider(account) === "claude") lastConnected.set(account, false);
  note(account, { connected: false });
}

/** The status of a Codex account, as its connector gives it. */
export async function codexStatus(account = "codex") {
  const counts = gateOf(account), s = await getConnector("codex").authStatus(account).catch((e) => ({ connected: false, raw: String(e?.message || e), authMethod: "" }));
  const kind = s.authMethod ? { kind: s.authMethod } : {}, who = codexIdentity(account);
  if (!(await counts({ connected: Boolean(s.connected), ...who }))) return { ...s, connected: Boolean(seenOf(account).connected), authMethod: "" };
  note(account, s.connected ? { connected: true, ...who, ...(isFirstAccount(account) ? {} : kind) } : { connected: false });
  return s;
}

/** The key of the first OpenRouter account was stored or taken away (it has a route of its own). With one account nobody is told. */
export function firstKeyChanged() {
  if (!severalOf("openrouter")) return;
  noteSeen("openrouter", { connected: Boolean(openRouterKey("openrouter")) });
  accountsChanged();
}

/** What is known of an account now, for its row (`seen`): asked of the login itself. */
export async function readAccount(account) {
  const provider = accountProvider(account);
  if (provider === "openrouter") return { connected: Boolean(openRouterKey(account)) };
  if (provider === "codex") { const { connected } = await codexStatus(account); return connected ? { connected, ...codexIdentity(account) } : { connected }; }
  const { connected, status } = await claudeStatus(account);
  return status ? claudeSeen(status) : { connected };
}

/** An account in the form of the contract (accounts-contract.js ACCOUNT_FIELDS, in that order). `now`: what `readAccount` just said. */
export function accountView(id, now = {}) {
  const provider = accountProvider(id), seen = { ...seenOf(id), ...now }, name = store.providerAccount(id)?.name || "";
  return {
    id, provider, first: isFirstAccount(id), name,
    label: accountLabel(id, seen),
    address: seen.address || "", plan: seen.plan || "", connected: Boolean(seen.connected),
    workspaces: store.workspacesOfAccount(id).map((w) => w.id),
    running: runningWith(id).length,
  };
}
