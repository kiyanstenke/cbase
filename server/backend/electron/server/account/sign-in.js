// A sign-in with a CLI, from its window to what became of it. Somebody who picks an account in the browser that is connected already gets no second one: both
// would share one limit. Until it is known who signed in, the account is reported as it was before; then it counts, or the sign-in is refused.
//
//   signInBegins(account, start)   `start(ended)` opens the terminal → its session. With one account of the provider nothing is watched
//   refusedSignIns()               [{ account, error }]: who was refused, for GET /api/accounts. In memory, until the next sign-in of that account
//
// WHO IT IS says the login itself: Claude the address and the organisation, Codex the person and the workspace. Where it does not say both (an API key), it is
// connected as it always was. Refused is only what ANOTHER account of the provider is signed in as at that moment, asked of its login and not of what was
// remembered (unless it is in a sign-in itself). Not refused: the same person as before in this account, also where two have been the same for long.
//
// A REFUSAL LEAVES NOTHING BEHIND: the CLI ends and its login is deleted; an account that never was signed in goes with its folders. One that was stays, signed out.
//
// AND THE PROVIDER NEVER HEARS OF IT. Whether `claude auth logout` and `codex logout` end only the login they are called with or every login of that person
// is not known, and the other one is in use. So no logout here: the login is deleted on this computer (removal.js dropLogin), runs out unused, and
// the other one stays valid.
//
// THE FIRST CLAUDE ACCOUNT has its name in the file every Claude run writes ITS name into (usage.js). It is judged by what the file says right after its
// sign-in went well, while no other account of Claude is at work; otherwise it counts as it always did.
//
// BROKEN OFF: a further Codex account has lost its login by then (codex-home.js watchCodexSignIn), and is shown signed out. One of Claude keeps it.
//
// Guard: server/backend/test/accounts-twice.test.js.
import { T } from "../i18n.js";
import { accountLabel, accountProvider, accountsOf, isFirstAccount, seenOf, severalOf } from "../providers/accounts.js";
import { codexIdentity } from "../providers/connectors/codex-account.js";
import { watchCodexSignIn } from "../providers/connectors/codex-home.js";
import { runningWith } from "../providers/index.js";
import * as store from "../store.js";
import { endTerminal } from "../terminal.js";
import { accountsChanged, readAccount, signInCloses, signInOpen, signInOpens, signedOut } from "./account-status.js";
import { clearAway, dropLogin } from "./removal.js";
import { forgetUsage } from "./usage.js";

const REFUSED_MAX = 20;
const refused = new Map(); // account → the sentence
export const refusedSignIns = () => [...refused].map(([account, error]) => ({ account, error }));

/** "" = the login does not say it in full. */
const whoIs = (provider, seen) => (provider === "codex" ? seen.who || "" : seen.address && seen.org ? `${seen.address.toLowerCase()}/${seen.org}` : "");
const accepted = new Map(); // account → who, before that is noted with it

export function signInBegins(account, start) {
  refused.delete(account);
  const provider = accountProvider(account);
  if (!severalOf(provider)) return start();
  const it = { account, provider, before: seenOf(account), over: null, counts: undefined, terminal: null };
  const brokenOff = provider === "codex" && !isFirstAccount(account) ? watchCodexSignIn(account) : null;
  it.terminal = start((over) => {
    try { brokenOff?.(); } catch (e) { console.error(`[accounts] ${account}: the login its sign-in took back is still there: ${e?.message || e}`); }
    it.over = over;
    readAccount(account).catch((e) => console.error(`[accounts] ${account}: after its sign-in: ${e?.message || e}`)); // nobody else may ask
  });
  // `ended`: had the CLI ended before what is judged was read? Only then nothing more can come.
  it.gate = { ended: () => it.over !== null, judge: (now, ended) => inTurn(() => judge(it, now, ended)) };
  signInOpens(account, it.gate);
  return it.terminal;
}

// One after the other: of two sign-ins of the same person that end together one counts.
let line = Promise.resolve();
const inTurn = (fn) => { const run = line.then(fn); line = run.catch(() => {}); return run; };

/** Does what was read of the account count? */
async function judge(it, now, ended) {
  if (it.counts !== undefined) return it.counts;
  const { account, provider } = it, first = isFirstAccount(account), who = whoIs(provider, now);
  const says = (counts) => { it.counts = counts; signInCloses(account, it.gate); return counts; };
  if (!accountsOf(provider).includes(account)) return says(true); // its person has removed it
  if (!now.connected) return ended ? says(true) : true;
  if (provider === "claude" && first) {
    if (!ended) return false;
    if (!it.over.well || accountsOf(provider).some((a) => a !== account && runningWith(a).length)) return says(true);
  }
  if (!who) return ended || provider === "codex" ? says(true) : false;
  const same = who === whoIs(provider, it.before) || (provider === "codex" && !it.before.who && it.before.address && it.before.address.toLowerCase() === now.address.toLowerCase());
  if (same && !ended) return true; // it was that before: the browser may still bring somebody else
  const twin = same ? null : await twinOf(it, who);
  if (!twin) { accepted.set(account, who); return says(true); }
  await refuse(it, accountLabel(twin));
  return says(false);
}

/** The other account that is signed in as this person now. */
async function twinOf({ account, provider }, who) {
  for (const a of accountsOf(provider)) {
    if (a === account) continue;
    // In a sign-in itself: it is who it was before that. Its login is not read here, whoever reads it waits for this very turn.
    if (signInOpen(a)) { if (seenOf(a).connected && whoIs(provider, seenOf(a)) === who) return a; continue; }
    if (provider === "codex") { if (codexIdentity(a).who === who) return a; continue; }
    if (whoIs(provider, seenOf(a)) !== who && accepted.get(a) !== who) continue;
    const now = await readAccount(a);
    if (now.connected && (whoIs(provider, now) || who) === who) return a;
  }
  return null;
}

async function refuse(it, name) {
  const { account, before } = it;
  let stays = false;
  if (!it.over) await endTerminal(it.terminal.id);
  // An account that was never signed in was made for this sign-in.
  if (!isFirstAccount(account) && !("address" in before) && store.deleteProviderAccount(account).deleted) await clearAway(account, { refused: true });
  else {
    try { stays = (await dropLogin(account)) === "keychain"; } catch (e) { console.error(`[accounts] ${account} was refused, but its login is not deleted in full: ${e?.message || e}`); }
    signedOut(account);
  }
  if (it.provider === "claude") forgetUsage(account);
  refused.set(account, stays ? T`This account is already connected as “${name}”. Its login stays in the keychain of this computer until you sign in here as somebody else.` : T`This account is already connected as “${name}”.`);
  if (refused.size > REFUSED_MAX) refused.delete(refused.keys().next().value);
  accountsChanged();
}
