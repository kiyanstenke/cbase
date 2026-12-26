# `components/vault/` — signing in, and the password vault

What a person sees of `lib/vault/` (formats, rules and the vault itself live there). The page is `settings/VaultSettings.tsx`.

| File | What |
|---|---|
| `SignIn.tsx` | the sign-in and the first account of a server, shown by `GatewayGate` (`lib/gateway.tsx`) |
| `ChangePassword.tsx` | the sheet for a new sign-in password: Settings → Environment, the page of the logins, and once after an admin chose the present one |
| `NewPassword.tsx` | choosing it: typed twice or five suggested words; the rule of the vault where there is one, otherwise the server's eight characters |
| `SetUp.tsx` | the set-up: a new password where the server knows the present one, then the passkey |
| `WaysIn.tsx` | opening with the passkey, making one, the list of devices and passkeys |
| `EntrySheet.tsx` | one login: values while the vault is open, live code, form, what to do when another device was faster |
| `places.tsx` | "Allowed in": which agents may ask for a login. It guards against mistakes and is no wall: with a standing permission every agent that runs commands on the server could get at the password, and the form says so |
| `LoginSheet.tsx` | the sheet behind the sign-in card in the chat (`../LoginCard.tsx`): accounts of the vault or the empty form; saving a typed login afterwards |
| `ImportSheet.tsx`, `Manage.tsx` | the file of another password manager; export, new key, deleting the vault, log |
| `SecretField.tsx`, `parts.tsx` | the field for secrets; sheet, one step at a time, signing in again on the spot, dates |

- **Every password, note and code secret goes through `SecretField`/`SecretArea`.** A controlled `<input value>` writes the text into the document as an attribute.
- **Nothing typed gets lost.** `Sheet` asks before Escape or a click beside it throws something away; a step that finds the session ended waits for signing in again
  (`Again`) and goes on; a sheet stands beside the page, not in what the page draws for one state. Guard: `web/test/vault-kept.test.mjs`.
- **In the Mac app** (`cbaseShell.vault`, `lib/shell-bridge.ts`) the app's own window signs in, sets up, shows the logins, changes the password and deletes the account.
  No page of the web asks for the password of the account there: the one of the page comes from the server, and the app promises that only its own window asks. After an admin's
  reset a sheet without a field says why and opens the window (`ChangePassword.tsx`, `InTheApp`). Only the first account of a new server is made here.
  Guard: `web/test/vault-ui.test.mjs`, "no page asks for the password".
- **The standing permission is for websites over https** (`standingSite`): where a login has none, its switch is shut, and where only some are, the ones that keep asking are named.
- A value read from the vault lives in the component that shows it, and leaves with it or when the vault closes (`useVault().open`).

Guard: `web/test/vault-ui.test.mjs` (mounted, against the real gateway).
