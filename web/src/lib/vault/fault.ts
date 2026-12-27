// A refusal this client makes itself, by a code; the gateway's refusals arrive as errors with `code` too (lib/api/core.ts). texts.ts has a
// sentence for each. No imports.

/** SCHEME_DOWN: the server asks for the readable password of an account that is known to be at the proof. OLD_KEY: the vault's key is an
 *  older one than this browser has seen. OTHER_ACCOUNT: somebody else is signed in at this address by now. PAGE_CHANGED: the browser of the agent shows another page than the one confirmed. OTHER_VAULT: another vault than the one this browser knows, not confirmed yet.
 *  OLDER_ENTRY: a refusal says "changed meanwhile", and the list shows an older state of the login. PASSWORD_UNKNOWN: the answer to a change of the password
 *  was lost, and so was the one to the question which one counts. PRESENT_PASSWORD, FORMER_PASSWORD: which password of a form with several is wrong.
 *  OTHER_NAME: a sign-in answered for another account than the one that was typed.
 *  STANDING_HTTP: no website of the login can use a standing permission. LAST_PLACE: switched off here, the login would be allowed nowhere.
 *  ASIDE_FULL: no more suggested passwords can be kept. TYPED_GONE: what was to be saved is no longer there. FIELD_GONE: the field a login was chosen for is not there any more. BROWSER_LOCKED: a sign-in is being filled in there. AGENT_INSIDE: an agent works in that browser. SHORT_PASSWORDS: the website takes none as long as a suggested one. */
export type OwnCode =
  | "KDF" | "PUBLIC_KEY" | "SCHEME_DOWN" | "OLD_SERVER" | "SAME_PASSWORD" | "WRAP" | "UNREADABLE" | "LOCKED" | "OLD_KEY" | "OTHER_VAULT" | "OTHER_ACCOUNT" | "FORMER_PASSWORD"
  | "ENTRY" | "OLDER_ENTRY" | "PASSWORD_UNKNOWN" | "PRESENT_PASSWORD" | "OTHER_NAME" | "PAGE_CHANGED" | "STANDING_HTTP" | "PASSKEY_NONE" | "PASSKEY_CANCELLED" | "PASSKEY_UNFIT" | "PASSKEY_KNOWN" | "LISTS" | "LAST_PLACE" | "MANY_PLACES" | "ASIDE_FULL" | "TYPED_GONE" | "FIELD_GONE" | "BROWSER_LOCKED" | "AGENT_INSIDE" | "SHORT_PASSWORDS";
export class VaultFault extends Error {
  readonly code: OwnCode;
  constructor(code: OwnCode) { super(code); this.name = "VaultFault"; this.code = code; }
}
export const codeOf = (e: unknown): string | null => { const c = (e as { code?: unknown } | null)?.code; return typeof c === "string" ? c : null; };
export const statusOf = (e: unknown): number | null => { const s = (e as { httpStatus?: unknown } | null)?.httpStatus; return typeof s === "number" ? s : null; };
/** The request found no answer (marked in lib/api/core.ts). */
export const noAnswer = (e: unknown): boolean => (e as { noAnswer?: unknown } | null)?.noAnswer === true;
/** An error of something on the way, a proxy or a tunnel: every refusal of the gateway has a code. */
export const onTheWay = (e: unknown): boolean => (statusOf(e) ?? 0) >= 500 && codeOf(e) === null;
/** No answer, or one that is none: nobody knows whether the server did it. Whoever asked looks at the state before saying that it failed. */
export const unanswered = (e: unknown): boolean => noAnswer(e) || onTheWay(e) || (e as { name?: unknown } | null)?.name === "Unfit";
/** The session has ended: only the gateway says that. A 401 from the container behind it is a matter of that container. */
export const sessionOver = (e: unknown): boolean => statusOf(e) === 401 && codeOf(e) === null && String((e as { askedAt?: unknown }).askedAt ?? "").startsWith("/gw/");
