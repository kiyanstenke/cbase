// The passwords of the administration and of deleting the own account: each becomes a proof on the way out (sign-in.ts).
import { deleteOwnAccount, setPassword, setUpUser, type ACCOUNT_DELETE_CODES, type Role } from "../api/administration.js";
import { api } from "./ask.js";
import { codeOf, sessionOver, statusOf, unanswered } from "./fault.js";
import { memory, type Memory } from "./memory.js";
import { ownSecret, secretFields } from "./sign-in.js";
import { faultText } from "./texts.js";
import { vault as ofThePage, type Vault } from "./vault.js";

/** The user signs in with this password once and is then asked for one of their own (`provisional`). */
export async function createUser({ username, password, role }: { username: string; password: string; role: Role }, known: Memory = memory): Promise<void> {
  await setUpUser({ username, role, ...(await secretFields(username, password, known)) });
}
export async function resetPassword({ id, username }: { id: string; username: string }, password: string, known: Memory = memory): Promise<void> {
  await setPassword(id, await secretFields(username, password, known));
}
/** With the account goes what this browser remembers of its vault. A lost answer is no failure: whether the account still signs in tells. */
export async function deleteAccount(username: string, password: string, known: Memory = memory, vault: Pick<Vault, "forgetAccount"> = ofThePage): Promise<void> {
  const secret = await ownSecret(username, password, known);
  try { await deleteOwnAccount(secret); } catch (e) {
    const now = unanswered(e) ? await api<{ gateway?: unknown; authenticated?: unknown }>("/gw/info").catch(() => null) : null;
    if (!now?.gateway || now.authenticated !== false) throw e;
  }
  vault.forgetAccount(username);
}
/** Why the own account was not deleted, in the reader's language. The password is checked the way a sign-in is, so every fault of that may
 *  come here, too (texts.ts). Its own is the last admin; a refusal without a code brings the server's sentence, the only one that says why. */
export function accountDeleteErrorText(e: unknown, t: Parameters<typeof faultText>[1]): string {
  const code = codeOf(e) as (typeof ACCOUNT_DELETE_CODES)[number] | null, said = (e as Error | null)?.message;
  if (code === "LAST_ADMIN") return t("You are the last active admin. Make someone else an admin first, then delete your account.");
  return code === null && statusOf(e) !== null && !sessionOver(e) && said ? said : faultText(e, t);
}
