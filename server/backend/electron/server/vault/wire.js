// What a client is told about a sign-in an agent waits for: ONE leaf without imports, like `preview/contract.js`. The backend
// builds every card with `cardOf`; the fixture server/backend/test/fixtures/login-wire/cases.json holds one of every kind for the
// tests of web and iOS, and server/backend/test/login-wire.test.js holds the fixture to this sheet.
//
// ONE CARD, TWO WAYS, THE SAME JSON.
//   History  a row of role `login`, its `text` is the card as JSON.
//   Stream   `{ type: "harness", subtype: "login", card }` on the chat's event stream.
// Every change of state APPENDS a row with the whole card (a client notices what it missed by `total`/`lastId`, a row changed in
// place it would never see). So a client keeps cards by `card.id`: the first one with an id sets the place in the history, every
// later one replaces the content. A row that comes twice changes nothing. An older state never comes after a newer one.
// A long history is read in windows: `GET …/logins` names the cards still open, whose rows may lie before the window.
//
// FROM THE CARD TO THE VAULT. `requestId` is what `POST /gw/vault/requests/:id/open` takes. It CHANGES within one card (the one-time
// code is a request of its own, so is a second page that asks again): always take the one of the latest card. It is null exactly
// when the card is over. The accounts to choose from and what is sealed come from the gateway's answer, never from here.
// "Decline" goes to the gateway too; "Done" (the person signed in by hand in the browser) goes to the backend, it carries no secret.
// While the browser is kept locked for a one-time code nobody can do anything in it: the card then offers `anew` in place of `done`.

/** The history role, and the subtype of the stream event. */
export const LOGIN_ROLE = "login";
export const LOGIN_SUBTYPE = "login";

/**
 * `waiting`     for a person (or a standing permission): user name and password.
 * `needs_code`  the same sign-in now asks for a one-time code.
 * `signing_in`  a value was delivered, the form is being filled in.
 * `result`      what came of it, in `status`. Over only with `signed_in`; with any other status the agent still waits.
 * `declined`    a person said no.
 * `taken_over`  a person signed in by hand in the browser and said "Done".
 * `withdrawn`   nobody waits any more: the agent was stopped, the chat archived, the next run of the plan began.
 */
export const CARD_STATES = Object.freeze(["waiting", "needs_code", "signing_in", "result", "declined", "taken_over", "withdrawn"]);
/** How a filled form can end — the gateway's list (server/gateway/vault-contract.js OUTCOMES, bound in the test). */
export const STATUSES = Object.freeze(["signed_in", "rejected", "code_needed", "captcha", "unknown", "page_changed", "foreign_frame", "ambiguous",
  "unsupported", "no_form", "timeout", "other_site", "second_step", "too_long", "certificate_warning", "name_missing", "filled"]);
/** These leave open whether somebody was signed in: a code that comes after them may still end it well (vault-contract.js OUTCOMES_OPEN, bound in the test). */
export const OUTCOMES_OPEN = Object.freeze(["code_needed", "second_step", "captcha", "unknown"]);
/** These say only what the page or the browser looked like, nothing about the login: gone from the card as soon as a look finds a form that
 *  can be filled in. The gateway passes them on when an opening finds none (vault-contract.js NO_FORM_STATUSES, bound in the test). */
export const PAGE_STATUSES = Object.freeze(["no_form", "timeout", "certificate_warning", "ambiguous", "unsupported", "foreign_frame", "page_changed"]);
export const PURPOSES = Object.freeze(["login", "code", "human"]);
/** `new-password` stands alone and only with purpose `human`: a person has a suggested password put into the form of a website that does not know it yet. No agent asks for one. */
export const FIELDS = Object.freeze(["username", "password", "code", "new-password"]);
/** What the card offers. `confirm` opens the request at the gateway, `decline` says no there, `done` and `anew` are the routes below. `anew` gives up what was
 *  begun in the browser and hands it to the person, at the sign-in page; an open card offers either that or `done`. */
export const ACTIONS = Object.freeze(["confirm", "decline", "done", "anew"]);

/**
 * `id` the card · `requestId` see above · `state`, `status` (null before the first result; kept while the person tries again) ·
 * `purpose`, `fields` what is asked for now · `origin` of the frame with the form, `topOrigin` of the page, `site` the host of
 * `origin` to show · `reason` the AGENT'S words, shown as a quotation · `account` which account the agent means, also its words, or
 * null · `detail` what belongs to a `status`, or null: with `too_long` how many characters the field takes, with `certificate_warning` the host; the gateway gets the same with the outcome (vault-contract.js OUTCOME_MORE) · `chatId` · `agentId`, `agentName` the subagent that waits, null for the chat itself · `open` whether somebody still waits ·
 * `actions` of ACTIONS · `createdAt`, `updatedAt`, `endedAt` (null while open) in ms.
 */
export const CARD_FIELDS = Object.freeze(["id", "requestId", "state", "status", "purpose", "fields", "origin", "topOrigin", "site", "reason", "account", "detail",
  "chatId", "agentId", "agentName", "open", "actions", "createdAt", "updatedAt", "endedAt"]);

/** The ways a client goes. `:requestId`, `:cardId` and `:chatId` are fields of the card (`cardId` = `id`). */
export const CLIENT_ROUTES = Object.freeze({
  open: "POST /gw/vault/requests/:requestId/open",
  decline: "POST /gw/vault/requests/:requestId/decline",
  done: "POST /api/chats/:chatId/logins/:cardId/done", // {} → { card }; 409 when the card is over, with the card as it is
  anew: "POST /api/chats/:chatId/logins/:cardId/anew", // {} → { card }, when the browser can be used again; 409 like `done`
  list: "GET /api/chats/:chatId/logins", // → { cards }: the open ones, the oldest first
});

/** The state of a card from the row of its request (`ended`, `state`, `purpose`, `status`) — the ONE place that pairs state and status, for the
 *  backend and for the fixture. `other_site` waits: `origin` is the new website, and nothing was tried there yet. */
export function stateOf({ ended = null, state, purpose, status = null }) {
  if (ended) return ended === "signed_in" ? "result" : ended;
  if (state === "filling") return "signing_in";
  if (purpose === "code" && status === "code_needed") return "needs_code";
  return status === null || status === "other_site" ? "waiting" : "result";
}
export const isOver = (state, status) => state === "declined" || state === "taken_over" || state === "withdrawn" || (state === "result" && status === "signed_in");

const hostOf = (origin) => { try { return new URL(origin).host; } catch { return String(origin ?? ""); } };

/** The card, from what the backend knows. `kept`: the browser is locked and waits for the code. */
export function cardOf({ kept = false, id, requestId, state, status = null, purpose, fields, origin, topOrigin, reason, account = null, detail = null, chatId, agentId = null, agentName = null, createdAt, updatedAt, endedAt = null }) {
  const open = !isOver(state, status);
  const actions = !open ? [] : state === "signing_in" ? [] : ACTIONS.filter((a) => a !== (kept ? "done" : "anew"));
  return {
    id, requestId: open ? requestId : null, state, status, purpose, fields: [...fields], origin, topOrigin, site: hostOf(origin), reason, account, detail,
    chatId, agentId, agentName, open, actions, createdAt, updatedAt, endedAt: open ? null : endedAt ?? updatedAt,
  };
}

// ── A person at the browser (human.js) ───────────────────────────────────────────────────────────────────────────────────────
// Beside the picture a viewer of a chat's, project's or workspace's browser hears what cbase can do for them there, as `{ event, data }` on the same socket. Only
// while no agent is in it. A viewer that joins hears what stands.
//   field    { id, kind, origin, topOrigin, workspaceId, projectId, rect: { x, y, w, h }, requestId }, or { id: null }: none any more. The field somebody stepped into; `rect` in CSS pixels of
//            the window (of `display` w x h, where the pointer's coordinates are too); `requestId`: an agent already waits for this sign-in, and taking the offer answers it
//   login    { requestId, state, status }: `filling` · `code` (the same request now asks for a one-time code: open it again) · `over` with a `status` of STATUSES, or null when it
//            was given up, declined or took too long. Only of a request a person began here
//   offer    { id, origin, username, kind, workspaceId, projectId, until }, or { id: null }: over. The website took what was typed; `until` in ms. Never a password
//   cleared  {}: an agent begins to work here, and a password cbase had put into the page was taken out of it
export const VIEWER_EVENTS = Object.freeze({
  field: Object.freeze(["id", "kind", "origin", "topOrigin", "workspaceId", "projectId", "rect", "requestId"]),
  login: Object.freeze(["requestId", "state", "status"]),
  offer: Object.freeze(["id", "origin", "username", "kind", "workspaceId", "projectId", "until"]),
  cleared: Object.freeze([]),
});
/** `new`: a password the website does not know yet is asked for; as an offer: one was just set there. */
export const FIELD_KINDS = Object.freeze(["login", "code", "new"]);
export const OFFER_KINDS = Object.freeze(["login", "new"]);
export const LOGIN_STATES = Object.freeze(["filling", "code", "over"]);
/** `:id`: the browser. None of them has a row in the fence: no project container gets to them. */
export const BROWSER_ROUTES = Object.freeze({
  login: "POST /api/browsers/:id/login", // { field } → { requestId }, for POST /gw/vault/requests/:requestId/open; 409 AGENT, LOCKED, GONE
  cancel: "DELETE /api/browsers/:id/login", // → { ok }; the browser is given back
  take: "POST /api/browsers/:id/offers/:offerId/take", // { publicKey } → { sealed, origin, username, kind, workspaceId, projectId }, once; 400 BODY, 410 OVER
  discard: "DELETE /api/browsers/:id/offers/:offerId", // → { ok }
});

/** From this API level on a client knows the role `login` (VERSIONING.md, "API level"). */
export const LOGIN_SINCE = 3;
