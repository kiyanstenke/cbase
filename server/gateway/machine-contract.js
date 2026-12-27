// The connected machines at the gateway: every route, what it takes, every refusal, every limit. A leaf without imports; the gateway
// dispatches from this list (machine-routes.js), the clients and the service on the machine (`machine/`) read their half from it. What it
// means in prose: README.md, "Connected machines". The channel itself is `machine/protocol.js`.
//
// WHO DECIDES. The gateway knows who may connect and what is WISHED: a permission ("grant") stands here at once and is worth nothing until the
// machine has noted its id, after a person confirmed it there or with a signature of an iPhone the machine knows. So nobody who has only the
// cookie, this gateway or an admin's password can let more run on a machine. Taking away works with every session, at once.

/** What the machine signs with its own key: the purposes "session", "start" and "disconnect". The same text in machine/approval.js. */
export const requestText = (purpose, { id, at, nonce }) => `cbase-machine:1:${purpose}:${id}:${at}:${nonce}`;

export const LIMITS = Object.freeze({
  machines: 10, approvers: 5, grants: 500, approvals: 20, name: 40, ref: 128, grantName: 120, maxChats: 8,
  pairingMs: 10 * 60_000,       // a pairing and its code: once, this long
  codeTries: 5,                 // wrong codes per session within pairingMs
  pairingsPerHour: 10,          // asked for by one address
  packagesPerHour: 20,          // fetched by one address
  openPairings: 10_000,         // asked for by machines and not confirmed yet, of all addresses together; a session has one of its own at a time
  tokenMs: 10 * 60_000,         // opens the channel; one that stands is not ended by it
  clockMs: 60_000,              // how far `at` of a signed request may lie from the gateway's clock
  tellAgainMs: 1000,            // the container did not take the list: after 1, 2, 4 … seconds again
  tellAgainMaxMs: 60_000,       // … and then once a minute, as long as it runs
  approvalMs: 7 * 24 * 3600_000,
  approvalAheadMs: 3600_000,
  pendingApproverMs: 24 * 3600_000, // an iPhone the machine never took up
  logMs: 90 * 24 * 3600_000,
  body: 1024 * 1024,            // of a signed-in user's request
  machineBody: 128 * 1024,      // of a machine's: nobody has signed in there
  approvalBody: 192 * 1024,
});

/** Of the codes a person reads aloud or types: without I, O, 0 and 1. Case, spaces and dashes do not count. */
export const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 8;

export const GRANT_KINDS = Object.freeze(["workspace", "project"]);

/** Every refusal: `{ error, code }` with this status. REV brings `machine` as it is now. STOP_OTHER to a `start`: another stop holds by now, so the
 *  machine gives its start up, asks `session` and stays stopped. */
export const CODES = Object.freeze({
  BODY: 400, SIGNATURE: 400, PAGE: 403, NOT_FOUND: 404, CODE_UNKNOWN: 404, PAIRING_UNKNOWN: 404, APPROVER_UNKNOWN: 404, MACHINE_UNKNOWN: 404, NO_PACKAGE: 404,
  REV: 409, NAME: 409, FULL: 409, KEY_USED: 409, STOP_OTHER: 409, GRANT_OTHER: 409, TOO_MANY: 429,
});

/** The fields of a machine as a signed-in client gets it. */
export const MACHINE_FIELDS = Object.freeze(["id", "name", "platform", "version", "maxChats", "state", "stopId", "connected", "lastSeenAt", "createdAt", "rev", "grants", "approvers", "startApproved", "log"]);
export const GRANT_FIELDS = Object.freeze(["grant", "kind", "ref", "name", "confirmed", "approved"]);
export const APPROVER_FIELDS = Object.freeze(["id", "name", "known", "createdAt"]);

// With a session (the cookie). `body`: exactly these keys, `optional` besides; an unknown one is refused.
export const OWN_ROUTES = Object.freeze([
  { id: "list", method: "GET", path: "/gw/machines" },
  { id: "openPairing", method: "POST", path: "/gw/machines/pairings", body: [] },
  { id: "readPairing", method: "GET", path: "/gw/machines/pairings/:code" },
  { id: "approvePairing", method: "POST", path: "/gw/machines/pairings/:code/approve", body: [] },
  { id: "change", method: "PATCH", path: "/gw/machines/:id", body: ["rev"], optional: ["name", "maxChats"] },
  { id: "remove", method: "DELETE", path: "/gw/machines/:id", body: [] },
  { id: "grants", method: "PUT", path: "/gw/machines/:id/grants", body: ["rev", "grants"] },
  { id: "addApprover", method: "POST", path: "/gw/machines/:id/approvers", body: ["name", "publicKey", "mac"] },
  { id: "removeApprover", method: "DELETE", path: "/gw/machines/:id/approvers/:sub", body: [] },
  { id: "approve", method: "POST", path: "/gw/machines/:id/approvals", body: ["approver", "body", "signature"] },
  { id: "stop", method: "POST", path: "/gw/machines/:id/stop", body: [] },
]);

// Of the machine, without a session. Unknown keys are passed over: a machine may be newer than its server. A POST that comes from a page is
// refused (PAGE). `start` takes `stopId` besides: the stop it lifts.
export const MACHINE_ROUTES = Object.freeze([
  { id: "askPairing", method: "POST", path: "/gw/machine/pairings" },
  { id: "pair", method: "POST", path: "/gw/machine/pair" },
  { id: "session", method: "POST", path: "/gw/machine/session" },
  { id: "start", method: "POST", path: "/gw/machine/start" },
  { id: "disconnect", method: "POST", path: "/gw/machine/disconnect" },
  { id: "install", method: "GET", path: "/gw/machine/install" },
  { id: "package", method: "GET", path: "/gw/machine/package/:id" },
]);

/** The upgrade of the machine, with `Authorization: Bearer <token of the session>`. */
export const CHANNEL_PATH = "/gw/machine/channel";
/** What the channel becomes in the container, and the header that names the machine there. Only the gateway may set it. */
export const BACKEND_CHANNEL = "/api/machines/channel";
export const MACHINE_HEADER = "x-cbase-machine";
/** What the gateway tells the container: `PUT { machines: [{ id, name, platform, version, maxChats, state, stopId, lastSeenAt, createdAt, grants }] }`, always
 *  the whole list, removed machines too. No client gets here. */
export const BACKEND_KNOWN = "/api/machines/known";
