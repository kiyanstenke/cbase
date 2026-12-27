// The contract "accounts" between server, web and iOS — ONE leaf without imports, like usage-contract.js: the server answers with
// these fields, the binding tests hold both clients to them. What an account IS stands in ../store/accounts.js and
// ../providers/accounts.js: the first one of a provider has the provider's own id, a further one `<provider>-<8 hex>`.
//
// Every refusal answers `{ error, code }` plus the fields named at its code. No answer and no event ever carries a key or a token.
//
// ── New routes ──────────────────────────────────────────────────────────────────────────────────
// GET    /api/accounts                 200 { accounts: Account[], refused: [{ account, error }] }
//          Claude's, Codex's, OpenRouter's (order of PROVIDER), within a provider the first, then the further ones, oldest first. The
//          first one of each is always there. Reads the status of every login: settings and the sign-in window ask, nobody polls it.
//          `refused`: sign-ins the server has ended because that account is connected already (sign-in.js), with a sentence that names it. An account
//          made for the sign-in is gone with it, another one is signed out. Stands until that account signs in again. Missing = none.
// POST   /api/accounts                 { provider, name?, apiKey? } → 201 { account: Account }
//          openrouter: `name` and `apiKey` required. claude, codex: no `apiKey` (400); the account starts signed out, the client opens
//          the sign-in with `{ account }`, and removes the account when the person cancels.
//          400 (field missing, empty, too long, unknown provider) · 409 KEY_KNOWN
// PATCH  /api/accounts/:id             { name } and/or { apiKey } → 200 { account: Account }
//          `name` "" = back to the address; not for a further openrouter account (400). `apiKey` for openrouter only (400), "" is a 400. The FIRST account
//          has a name here too as soon as there is a second one (the only account of a provider: 400), but its key belongs to PUT /api/openrouter (400).
//          400 (no known field) · 404 UNKNOWN_ACCOUNT · 409 KEY_KNOWN
// DELETE /api/accounts/:id             200 { ok: true }
//          400 FIRST_ACCOUNT · 404 UNKNOWN_ACCOUNT · 409 ACCOUNT_IN_USE { workspaces: [{ id, name }], running: [{ chatId, title }] }
// PUT    /api/workspaces/:id/accounts  { provider, account } → 200 { accounts: Choice, continued: n }
//          Both fields required (400). `continued`: how much waiting work goes on because of it; 0 when it was the choice already.
//          400 UNKNOWN_ACCOUNT (no such account of this provider) · 409 SIGNED_OUT · 404 (no such workspace)
//
// ── Routes that were there ──────────────────────────────────────────────────────────────────────
// Path and meaning stay. WITHOUT the new field or parameter they mean the FIRST account, so an installed client goes on as before.
// GET /api/workspaces, /api/workspaces/:id   each workspace + `accounts: Choice`, always all three ids
// GET /api/providers?workspace=<id>          `connected`, `authMethod`, `models`, `defaultModel` for the accounts of that workspace;
//                                            404 for an unknown one
// The routes in ACCOUNT_IN_BODY              body { account }; one that is not an account of the route's provider: 404 UNKNOWN_ACCOUNT
//                                            /api/account/codex/connect also { device: true }: a code to enter on the provider's page, where
//                                            nothing brings the browser's answer back to `codex login`
// The routes in ACCOUNT_IN_QUERY             ?account=<id>; the same 404 — never the first account's numbers instead
//          /api/usage/consumption and /history answer with one field more, the last: `account`, the id they counted, or null for all of
//          the provider. Without the parameter the windows `session` and `week` count the FIRST account (they begin at the reset of one),
//          `30d`, `total` and the history count all.
//          /api/usage and /api/usage/codex say whose numbers they are, `accountLabel`, where the provider has several accounts.
// The wait view (`wait`, `limit`, `limitWait` of the chat and run routes and their events) may carry `others: Other[]`: the other
//          accounts of that provider somebody can choose now, only where the chat waits for a limit or the gate. Missing = none.
//          The event comes again when they change (runs/auto-continue.js emitWaitsAnew).

/** An account in every answer. */
export const ACCOUNT_FIELDS = Object.freeze([
  "id", "provider",
  "first",       // boolean: cannot be removed, only signed out
  "name",        // what the person typed, "" without
  "label",       // what every screen shows: name, else address, else "<Provider> <n>"; never twice within a provider — computed in the server only
  "address",     // what the login says, "" when it says nothing (always "" for openrouter)
  "plan",        // the same
  "connected",   // boolean
  "workspaces",  // [workspaceId]: those that work with it — for the first one those that chose no other
  "running",     // number: what runs with it now
]);
/** The choice of a workspace: one account id per provider, never empty. */
export const CHOICE_FIELDS = Object.freeze(["claude", "codex", "openrouter"]);
/** An entry of `others` in the wait view. */
export const OTHER_FIELDS = Object.freeze(["id", "label"]);

export const ACCOUNT_NAME_MAX = 80;
/** The codes of the refusals above. */
export const ACCOUNT_CODES = Object.freeze({
  known: "KEY_KNOWN",             // 409: this key is an account already; the sentence names it (also at PUT /api/openrouter)
  first: "FIRST_ACCOUNT",         // 400: the first account is not removed
  inUse: "ACCOUNT_IN_USE",        // 409: a workspace has chosen it, or something runs with it
  unknown: "UNKNOWN_ACCOUNT",     // 404 (400 at the choice): no such account of this provider
  signedOut: "SIGNED_OUT",        // 409: a signed-out account is not chosen
});
export const IN_USE_FIELDS = Object.freeze(["workspaces", "running"]);
/** An entry of `refused` in the list. */
export const REFUSED_FIELDS = Object.freeze(["account", "error"]);

// The paths stay: installed desktop clients arm their sign-in relay on exactly `/api/account/codex/connect`.
export const ACCOUNT_IN_BODY = Object.freeze([
  "/api/account/connect", "/api/account/logout", "/api/account/codex/connect", "/api/account/codex/logout",
]);
export const ACCOUNT_IN_QUERY = Object.freeze([
  "/api/usage", "/api/usage/codex", "/api/usage/claude-limits", "/api/usage/openrouter-credit", "/api/usage/consumption", "/api/usage/history",
]);

// ── Events on /api/events ───────────────────────────────────────────────────────────────────────
/** `{ type: "workspace_accounts", workspaceId, accounts: Choice }`: a choice was stored. */
export const CHOICE_EVENT = "workspace_accounts";
export const CHOICE_EVENT_FIELDS = Object.freeze(["type", "workspaceId", "accounts"]);
/** `{ type: "accounts_changed" }`: an account was added, renamed, signed in or out, removed — ask GET /api/accounts again. */
export const ACCOUNTS_EVENT = "accounts_changed";
