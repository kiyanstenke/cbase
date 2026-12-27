// The sentences of the vault: per code of a refusal, kind of the log, outcome and reason of the password rule. A person who has never heard
// of cryptography reads them. An unknown code gets a sentence of ours, never the server's. `t` comes from the caller (lib/i18n.ts).
import { detailOf } from "../login-card.js";
import { LIMITS, NO_FORM_STATUSES, type PasswordFault } from "./contract.js";
import { codeOf, noAnswer, onTheWay, sessionOver, statusOf } from "./fault.js";

type T = (key: string, params?: Record<string, string | number>) => string;

/** What a change ended of a standing permission (`Written.ended`). */
export const endedText = (ended: "all" | "code", t: T): string => (ended === "all" ? t("Its standing permission is off now. You can switch it on again in Settings → Logins.")
  : t("Its standing permission no longer covers the one-time code. You can switch that on again in Settings → Logins."));

export function faultText(e: unknown, t: T): string {
  switch (codeOf(e)) {
    case "PROOF": case "PASSWORD": return t("Wrong password.");
    case "BRAKE": return t("Too many attempts. Wait a few minutes and try again.");
    case "VAULT_LOCKED": case "LOCKED": return t("The vault is closed. Open it and try again.");
    case "NO_VAULT": return t("There is no vault any more.");
    case "NOT_FOUND": return t("This is no longer there.");
    case "VAULT_EXISTS": return t("A vault was already set up, perhaps on another device.");
    case "NEW_PASSWORD": return t("The server or an admin has seen this password. Choose a new one first.");
    case "VAULT_REWRAP": return t("The vault has to change along with the password. Reload the page and try again.");
    case "SIGN_IN_AGAIN": return t("Sign out and in again once, then try again.");
    case "REV": return t("This login was changed on another device in the meantime.");
    case "OLDER_ENTRY": return t("The server shows an older state of this login than this page has seen. Nothing was saved.");
    case "PASSWORD_UNKNOWN": return t("The server did not answer: nobody can tell yet whether the password was changed. Sign in with the new one, and if that is wrong, with the old one.");
    case "KEY_GEN": return t("The vault got a new key on another device. Open it again.");
    case "ENTRY": return t("This login does not fit this website any more.");
    case "FULL": return t("The vault is full.");
    case "GRANT_GONE": return t("Too late: this request has already been answered or has run out.");
    // The browser of the agent has nothing to fill in right now: the refusal says why, in the words of the card.
    case "NO_FORM": { const { status, detail, person } = e as { status?: unknown; detail?: unknown; person?: unknown }; if (person) return humanResultText(typeof status === "string" ? status : "no_form", "login", t) ?? t("The field is no longer there. Click into it once more."); return loginResultText(NO_FORM_STATUSES.find((s) => s === status) ?? "no_form", "login", t, detailOf(status, detail))!; }
    case "BUSY": return t("Somebody is answering this sign-in right now.");
    case "STANDING_HTTP": return t("A standing permission needs a website over https.");
    case "REQUEST_GONE": return (e as { person?: unknown }).person ? t("This sign-in is over: the page went on, or it took too long.") : t("The agent is no longer waiting for this sign-in.");
    case "TOO_LARGE": return t("This is too long. Shorten the note.");
    case "VAULT_KEY": return t("The server cannot do this right now: its key file is missing. Tell the person who runs it.");
    case "BACKEND": return t("Your server environment did not answer. Try again in a moment.");
    case "BODY": return t("The server did not accept this input.");
    // The container, about imported sign-ins (server/backend/electron/server/logins/routes.js).
    case "SCOPE": return t("This place no longer exists.");
    case "STOCK": return t("The kept sign-ins cannot be opened right now. Try again in a moment.");
    // The three the gateway sends in front of the routes of the sheet (index.js).
    case "SETUP_TOKEN": return t("The setup token is wrong.");
    case "ORIGIN": return t("The server does not know this address as its own. Tell the person who runs it.");
    case "HTTPS": return t("This server only works over https.");
    case "KDF": return t("The server asked for an unsafe sign-in. Nothing was sent.");
    case "PUBLIC_KEY": return t("The server sent an unusable key. Nothing was sent.");
    case "SCHEME_DOWN": return t("This server asks for your password in readable form, although it no longer needs it. Your password was not sent.");
    case "OLD_SERVER": return t("This server is too old for this. It needs cbase 0.16 or newer.");
    case "SAME_PASSWORD": return t("The new password is the same as the old one.");
    case "PRESENT_PASSWORD": return t("The present password is wrong.");
    case "OTHER_NAME": return t("The server answered for another account than the one you signed in with. Tell the person who runs it.");
    case "FORMER_PASSWORD": return t("The password from before the reset is wrong.");
    case "WRAP": return t("The vault does not open with this. It may have been set up again.");
    case "UNREADABLE": return t("This login cannot be read. It does not match what the server shows for it.");
    case "PAGE_CHANGED": return t("The page has changed in the meantime. Look at the website again, then confirm.");
    case "OLD_KEY": return t("The server has an older vault than this browser has seen. It stays closed here.");
    case "OTHER_VAULT": return t("The vault was set up again. Confirm that first.");
    case "OTHER_ACCOUNT": return t("Somebody else is signed in here by now. Reload the page.");
    case "PASSKEY_NONE": return t("There is no passkey for this address yet.");
    case "PASSKEY_CANCELLED": return t("The passkey was not confirmed.");
    case "PASSKEY_UNFIT": return t("This browser or password manager cannot open the vault with a passkey. You can delete the passkey it just made.");
    case "PASSKEY_KNOWN": return t("Your password manager already has the passkey for this vault. Open the vault with it.");
    case "LAST_PLACE": return t("This login is allowed nowhere else. Open it to choose another place, or delete it.");
    case "ASIDE_FULL": return t("Too many suggested passwords wait to be confirmed. Discard some under Settings → Logins first.");
    case "TYPED_GONE": return t("The login is no longer kept. Add it in Settings → Logins.");
    case "FIELD_GONE": return t("The field is no longer there. Click into it once more.");
    case "AGENT_INSIDE": return t("An agent is working in this browser right now.");
    case "BROWSER_LOCKED": return t("cbase is already signing in here.");
    case "SHORT_PASSWORDS": return t("This website takes only short passwords. cbase suggests none that is shorter than 12 characters.");
    case "MANY_PLACES": return t("A login can be allowed in at most {n} places.", { n: LIMITS.scopes });
    case "LISTS": return t("The word list could not be loaded. Reload the page.");
    // A server that knows a refusal we do not: its own words are not drawn here.
    default: return noAnswer(e) ? t("The server did not answer. Check the connection and try again.")
      : onTheWay(e) ? t("No proper answer came from the server (error {status}). Try again in a moment.", { status: statusOf(e)! })
      : sessionOver(e) ? t("Your session has ended. Sign in again.") : statusOf(e) !== null ? t("The server refused this (error {status}).", { status: statusOf(e)! })
      : (e as Error | null)?.name === "Unfit" ? t("The server sent something that is not an answer of the vault.")
      // What a browser itself throws is worded by every browser in its own way, in English.
      : e instanceof TypeError || (e as Error | null)?.name !== "Error" ? t("That did not work in this browser.") : (e as Error).message;
  }
}

export function passwordFaultText(f: PasswordFault, t: T): string {
  switch (f) {
    case "short": return t("At least 14 characters.");
    case "name": return t("Leave out your user name and the name of the server.");
    case "common": return t("Many people use this password.");
    case "weak": return t("Too easy to guess: it repeats itself or consists of common words and rows of keys.");
    default: return f;
  }
}

export function logKindText(kind: string, t: T): string {
  switch (kind) {
    case "fill": return t("Filled in");
    case "declined": return t("Declined");
    case "created": return t("Vault set up");
    case "rotated": return t("Vault got a new key");
    case "rewrapped": return t("Vault opens with a new password");
    case "entry-added": return t("Login added");
    case "entry-changed": return t("Login changed");
    case "entry-deleted": return t("Login deleted");
    case "imported": return t("Logins imported");
    case "scopes": return t("“Allowed in” changed");
    case "domains": return t("Websites after sign-in changed");
    case "standing-on": return t("Standing permission on");
    case "standing-off": return t("Standing permission off");
    case "wrap-added": return t("Device or passkey added");
    case "wrap-removed": return t("Device or passkey removed");
    case "exported": return t("Logins exported");
    case "password-reset": return t("Password reset by an admin");
    case "never": return t("Never offered to save for this website");
    default: return t("Something this version does not know");
  }
}

/** What became of a sign-in. `purpose`: what was sent, so that a refused code is not called a refused password. */
export function outcomeText(outcome: string, t: T, purpose: string | null = null): string {
  switch (outcome) {
    case "signed_in": return t("Signed in");
    case "rejected": return purpose === "code" ? t("The website refused the code") : t("The website refused the password");
    case "code_needed": return t("The website asks for a one-time code");
    case "captcha": return t("The website asks for a check that only a person can do");
    case "unknown": return t("Unknown whether it worked");
    case "page_changed": return t("The page changed before it was filled in");
    case "foreign_frame": return t("The form belongs to another website");
    case "ambiguous": return t("More than one form on the page");
    case "unsupported": return t("This form cannot be filled in");
    case "no_form": return t("No sign-in form on the page");
    case "timeout": return t("The page did not answer in time");
    case "other_site": return t("The page is another website by now");
    case "second_step": return t("The website asks for a second step");
    case "too_long": return t("Longer than the field takes");
    case "certificate_warning": return t("A certificate warning was clicked away in the browser");
    case "name_missing": return t("This login has no user name");
    case "filled": return t("Filled in, not sent");
    case "sent": return t("Under way");
    case "failed": return t("Did not arrive");
    case "declined": return t("Declined");
    default: return t("Something this version does not know");
  }
}

/** What the last try of a sign-in came to and what the person can do now, for the card in the chat. null = nothing was tried yet.
 *  `detail`: what belongs to the result (login-card.ts), null where the server named none that can be shown. */
export function loginResultText(status: string | null, purpose: string, t: T, detail: string | null = null): string | null {
  switch (status) {
    case null: return null;
    case "rejected": return purpose === "code" ? t("The website did not accept the code. Enter a new one.") : t("The website did not accept this login. Try another one.");
    case "code_needed": return t("The website asks for a one-time code.");
    case "captcha": return t("The website wants to see that a person is there. Do that in the browser and press “Done”.");
    case "unknown": return t("It is not clear whether that worked. Look in the browser: if you are signed in there, press “Done”.");
    case "page_changed": return t("The page changed before anything was filled in. Try again.");
    case "foreign_frame": return t("The form belongs to a website that does not fit the page, so nothing was filled in. You can finish it in the browser.");
    case "ambiguous": return t("There is more than one form on the page, so nothing was filled in. You can finish it in the browser.");
    case "unsupported": return t("cbase cannot fill in this form. You can finish it in the browser.");
    case "no_form": return t("There is no sign-in form on the page any more. Look in the browser: if you are signed in there, press “Done”.");
    case "timeout": return t("The page did not answer in time. Try again, or finish it in the browser.");
    case "other_site": return t("The sign-in went on to another website: the one above. Confirm it only if you know it.");
    case "second_step": return t("The website asks for a second step, such as an approval on your phone. Do that in the browser and press “Done”.");
    case "too_long": return detail ? t("Nothing was filled in: the field takes only {n} characters. Try again with something shorter, or finish it in the browser.", { n: detail })
      : t("Nothing was filled in: the field takes fewer characters. Try again with something shorter, or finish it in the browser.");
    case "name_missing": return t("Nothing was filled in: this login has no user name, but the website asks for one. Add it to the login, or finish it in the browser.");
    case "filled": return t("It is filled in, but not sent. Go on in the browser.");
    case "certificate_warning": return detail ? t("Nothing was filled in: a certificate warning for {host} was clicked away in the agent’s browser. Close that browser and open it again, then try again.", { host: detail })
      : t("Nothing was filled in: a certificate warning was clicked away in the agent’s browser. Close that browser and open it again, then try again.");
    default: return t("The sign-in did not go through. You can finish it in the browser.");
  }
}

/** What came of a sign-in a person began at the streamed browser themselves, null where the page says it all. Nobody waits for it, so there is no "Done". */
export function humanResultText(status: string | null, purpose: "login" | "code" | "new", t: T): string | null {
  switch (status) {
    case null: case "signed_in": return null;
    case "filled": return purpose === "new" ? t("The new password is in the form and in your vault. Send the form yourself.") : t("It is filled in, but not sent. Go on in the browser.");
    case "rejected": return purpose === "code" ? t("The website did not accept the code. Enter a new one.") : t("The website did not accept this login. Try another one.");
    case "captcha": return t("The website wants to see that a person is there. Go on in the browser.");
    case "second_step": return t("The website asks for a second step, such as an approval on your phone. Go on in the browser.");
    case "page_changed": return t("The page changed before anything was filled in. Try again.");
    case "other_site": return t("The sign-in went on to another website, so nothing more was filled in.");
    case "no_form": return t("Nothing was filled in: there is no form on the page any more.");
    case "timeout": return t("Nothing was filled in: the page did not answer in time. Try again.");
    case "foreign_frame": case "ambiguous": case "unsupported": return t("cbase cannot fill in this form. Type the login yourself.");
    case "too_long": return t("Nothing was filled in: the field takes fewer characters.");
    case "name_missing": return t("Nothing was filled in: this login has no user name, but the website asks for one. Add it to the login.");
    case "certificate_warning": return t("Nothing was filled in: a certificate warning was clicked away in this browser. Close the browser and open it again, then try again.");
    default: return t("It is not clear whether that worked. Look at the page.");
  }
}
