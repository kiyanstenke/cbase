// The tickets for the gate of a streamed browser (browser-gate.js): what an agent's Playwright MCP carries in its address
// `ws://<B>/api/browsers/cdp/<ticket>`. A leaf (only node:crypto), in memory: after a backend restart all are gone, until the next
// run writes a new file — the same rule as the run tokens of the Coding MCP airlock (toolchain/airlock-token.js).
//
// ONE ticket per run of a chat's main agent and per run of a subagent or workflow agent. It says who may come (chat, agent), from
// where (`instance`: the identifier of the project container, empty = B; from anywhere else it is refused, browsers.js cdpAccept and
// projectbox/fence.js) and to which browser: `open` finds it, or starts it. So the browser of an agent starts with its first real use,
// and one that crashed or was closed comes back with the next tool call. A new ticket for the same agent replaces the old one.
//
// It ends with the run (runs/do-run.js) or with the agent (runs/agent-traces.js cleanUpAgent): `onExpire` tells the owner of the
// browsers, which cuts whoever still hangs on it.
import crypto from "node:crypto";

const TICKETS = new Map(); // ticket -> entry
const HOLDERS = new Map(); // chat + agent -> ticket
const holderOf = (chatId, agentId) => `${chatId}\u0000${agentId}`;

let expired = null;
/** Set by browsers.js: `(entry) => void` for every ticket that ends. */
export function onTicketExpired(fn) { expired = fn; }

/** Issue a ticket; an earlier one of the same chat and agent ends. `open()` → promise of the browser session's id. */
export function issueBrowserTicket({ chatId, agentId = "", instance = "", open }) {
  if (!chatId || typeof open !== "function") throw new Error("browser ticket: chat and open are required");
  expireBrowserTicket(chatId, agentId);
  const ticket = crypto.randomBytes(24).toString("base64url");
  TICKETS.set(ticket, { chatId: String(chatId), agentId: String(agentId), instance: String(instance || ""), open });
  HOLDERS.set(holderOf(chatId, agentId), ticket);
  return ticket;
}
/** The entry of a ticket — `null` if it is unknown or has ended. */
export const browserTicket = (ticket) => (typeof ticket === "string" && ticket && TICKETS.get(ticket)) || null;
/** Is a run of this agent (empty: the main agent) still allowed to come? */
export const browserTicketAlive = (chatId, agentId = "") => HOLDERS.has(holderOf(chatId, agentId));
/** End the ticket of the main agent (agentId empty) or of an agent. */
export function expireBrowserTicket(chatId, agentId = "") {
  const key = holderOf(chatId, agentId);
  const ticket = HOLDERS.get(key);
  if (!ticket) return;
  const entry = TICKETS.get(ticket);
  HOLDERS.delete(key);
  TICKETS.delete(ticket);
  expired?.(entry);
}
