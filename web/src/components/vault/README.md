# `components/vault/` — signing in, and the password vault

What a person sees of `lib/vault/` (formats, rules and the vault itself live there). The page of all logins is `settings/VaultSettings.tsx`, the one of a workspace or a project
`PlaceLogins.tsx` (Credentials → "Logins", `../CredentialsTab.tsx`).

| File | What |
|---|---|
| `SignIn.tsx` | the sign-in and the first account of a server, shown by `GatewayGate` (`lib/gateway.tsx`) |
| `ChangePassword.tsx` | the sheet for a new sign-in password: Settings → Environment, the page of the logins, and once after an admin chose the present one |
| `NewPassword.tsx` | choosing it: typed twice or five suggested words; the rule of the vault where there is one, otherwise the server's eight characters |
| `SetUp.tsx` | the set-up: a new password where the server knows the present one, then the passkey |
| `WaysIn.tsx` | opening with the passkey, making one, the list of devices and passkeys |
| `EntrySheet.tsx` | one login: values while the vault is open, live code, form, what to do when another device was faster |
| `PlaceLogins.tsx` | the logins that count in a workspace or a project, by where they come from; switches for what is allowed right here, "Allow a login here". Nothing is stored for it: it reads and changes the places of the logins (`lib/vault/place.ts`) |
| `ImportedSites.tsx` | below them: the websites whose sign-in somebody took over from a browser of their own (`lib/api/logins.ts`), with "Remove"; no vault is needed. "Import…" and "Refresh" open the window of the Mac app and stand there only where it has that page (`shellVaultHas`). A list that cannot be read is said, a server without one shows nothing |
| `PlaceCost.tsx` | what it costs that a login is allowed at a place: where its agents have to sign in once more. Said in "Allow a login here" and under "Allowed in" of the form and of an import, before it is saved |
| `places.tsx` | "Allowed in": which agents may ask for a login. It guards against mistakes and is no wall: with a standing permission every agent that runs commands on the server could get at the password, and the form says so |
| `LoginSheet.tsx` | the sheet behind the sign-in card in the chat (`../LoginCard.tsx`): accounts of the vault or the empty form; saving a typed login afterwards |
| `BrowserLogins.tsx`, `FieldChip.tsx`, `FreshSheet.tsx`, `SaveOffer.tsx` | the logins at the streamed browser (`../BrowserPane.tsx`): the button at a field, a new password, "Save this login?", what stands over the picture while a sign-in has locked it |
| `SetAside.tsx` | the passwords beside the logins: suggested ones no website has confirmed, and at a login the one it had before an offer replaced it |
| `ImportSheet.tsx`, `Manage.tsx`, `NeverSheet.tsx` | the file of another password manager; export, new key, deleting the vault, log; the websites whose logins are not offered for saving |
| `SecretField.tsx`, `SiteName.tsx`, `ListUnread.tsx`, `parts.tsx` | the field for secrets; a website in full; the list that could not be read; sheet, one step at a time, signing in again on the spot, dates |

- **Every password, note and code secret goes through `SecretField`/`SecretArea`.** A controlled `<input value>` writes the text into the document as an attribute.
- **Nothing typed gets lost.** `Sheet` asks before Escape or a click beside it throws something away; a step that finds the session ended waits for signing in again
  (`Again`) and goes on; a sheet stands beside the page, not in what the page draws for one state. Guard: `web/test/vault-kept.test.mjs`.
- **In the Mac app** (`cbaseShell.vault`, `lib/shell-bridge.ts`) the app's own window signs in, sets up, shows the logins, changes the password and deletes the account.
  No page of the web asks for the password of the account there: the one of the page comes from the server, and the app promises that only its own window asks. After an admin's
  reset a sheet without a field says why and opens the window (`ChangePassword.tsx`, `InTheApp`). Only the first account of a new server is made here.
  Guard: `web/test/vault-ui.test.mjs`, "no page asks for the password".
- **The standing permission is for websites over https** (`standingSite`): where a login has none, its switch is shut, and where only some are, the ones that keep asking are named.
- A value read from the vault lives in the component that shows it, and leaves with it or when the vault closes (`useVault().open`).

- **A switch changes one place and nothing else.** The login is read anew before its places change, and the server refuses a change on an older state (`accessRev`): what another
  device allowed meanwhile stays. The last place cannot be switched off; a sheet leads to the login instead, after the list was read again: the screen may be older.
- **At the streamed browser nobody chooses for the person** (`BrowserLogins.tsx`). The button names a login only where the gateway will name the same one; with one that is named the passkey is asked for at
  once, and anything a person should read first (a frame, no encryption, a password that was refused) keeps the button of the sheet. A sheet that is closed without a yes gives the browser back.
  An agent's sign-in is answered from there too, but never cancelled.
- **A suggested password is in the vault before it is in a page**, and nothing is left of one that surely did not get there. The person sends the form themselves.

Guards: `web/test/browser-field.test.mjs`, `web/test/vault-ui.test.mjs`, `web/test/vault-place.test.mjs` (mounted, against the real gateway).
