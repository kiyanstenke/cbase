// The routes of the sign-ins an agent waits for.
//   The gateway (server/gateway/README.md, "A sign-in in the container"; it never passes them on from outside, and from a project
//   container the fence has no row for them):
//     GET  /api/login-gate                       → { requestIds }
//     POST /api/login-gate/:requestId/open       { nonce } → what is asked for, and a key for one value
//     POST /api/login-gate/:requestId/deliver    { grantId, nonce, origin, entryId, sealed } → { accepted }, filled in afterwards
//     POST /api/login-gate/:requestId/decline    {} → {}
//     GET  /api/login-gate/:requestId/outcomes   → { outcomes }
//     PUT  /api/login-gate/owned                 { projects: [{ projectId, names }] } → { ok }: whose the sign-ins are (logins/session.js)
//   A person (vault/wire.js CLIENT_ROUTES):
//     GET  /api/chats/:id/logins                 → { cards }, the open ones
//     POST /api/chats/:id/logins/:cardId/done    {} → { card }
//     POST /api/chats/:id/logins/:cardId/anew    {} → { card }
//   A person at a browser (vault/wire.js BROWSER_ROUTES, human.js); its requests are opened and delivered over the routes of the gateway above:
//     POST   /api/browsers/:id/login                    { field } → { requestId }
//     DELETE /api/browsers/:id/login                    → { ok }
//     POST   /api/browsers/:id/offers/:offerId/take     { publicKey } → { sealed, origin, username, kind, workspaceId, projectId }, once
//     DELETE /api/browsers/:id/offers/:offerId          → { ok }
//   The tool cbase_login (mcp/tools/login.js):
//     POST /api/chats/:id/login                  { reason, url?, account?, ofProfile? } → { status, site?, note }
import { NEXT, readBodyOrEmpty, send } from "../runtime/http.js";
import { takeOwned } from "../logins/session.js";
import * as store from "../store.js";
import { callerOf, coreOfLiving } from "../runs/agents.js";
import { isOuterLoopProfile, profileKeyValue } from "../runs/agent-traces.js";
import { FOREIGN_INSTANCE } from "../communication/target-subagent.js";
import { turnIdentifier as currentTurn } from "../runs/human-input.js";
import { abortedRuns, running } from "../runs/state.js";
import { instanceFromIdentifier, turnIdentifier } from "../runs/instance.js";
import { humanGate, personAt } from "./human.js";
import { askLogin, loginAnew, loginDone, loginGate, openCards } from "./requests.js";
import { loginOffered } from "./seam.js";

const GATE = /^\/api\/login-gate(?:\/([A-Za-z0-9_-]{16,64})\/(open|deliver|decline|outcomes))?$/;
const OWNED = "/api/login-gate/owned";
const BROWSER = /^\/api\/browsers\/([0-9a-f-]+)\/(?:login|offers\/([0-9a-f]{32})(\/take)?)$/;
const CHAT = /^\/api\/chats\/([^/]+)\/(?:login|(logins)(?:\/([0-9a-f]{32})\/(done|anew))?)$/;

/** Is this agent in its turn? Only then can a call be its own, and only then does it hear the answer of one: a parked agent has no process. */
const inItsTurn = (chatId, agentId) => (agentId ? coreOfLiving(chatId, agentId)?.get(agentId)?.status === "running" : running.has(chatId));

/** The turn this agent is in, to compare; `null` when it is in none, or in one that is being stopped. */
const turnOf = (chatId, agentId) => (!inItsTurn(chatId, agentId) ? null : agentId ? coreOfLiving(chatId, agentId).origin(agentId).turn : abortedRuns.has(chatId) ? null : currentTurn(chatId));

/**
 * Who calls the tool? The MCP server names its profile, the main agent's names none. The name is only looked up: what goes on to the browser
 * half is built here, a string of the caller never does. `null` ⇒ nobody of this chat who works right now.
 */
function whoCalls(chatId, profile) {
  const main = profile === undefined || profile === null || profile === "";
  if (!main && (typeof profile !== "string" || isOuterLoopProfile(chatId, profile))) return null; // an outer-loop run only watches
  const agentId = main ? "" : callerOf(chatId, profile)?.parentAgent;
  if (agentId === undefined || !inItsTurn(chatId, agentId)) return null;
  if (!agentId) return { chatId, agentId, agentName: "", dynRun: "", profile: "", instance: turnIdentifier(chatId) || "" };
  const core = coreOfLiving(chatId, agentId), rec = core.get(agentId);
  return { chatId, agentId, agentName: rec.description || rec.name || agentId, dynRun: /^dynwf:([^:]+):\d+$/.exec(rec.parentToolUseId || "")?.[1] || "", profile: profileKeyValue(chatId, agentId), instance: core.instanceOf?.(agentId) || "" };
}

// The whole state or nothing: a part of it would end what is missing. A project nobody knows here is left out later on, whatever its id looks like: refused for it, the state of all others would be lost.
const aHost = (n) => typeof n === "string" && n.length > 0 && n.length <= 253 && !/[\s/@]/.test(n);
const wholeState = (b) => Array.isArray(b?.projects) && b.projects.every((p) => typeof p?.projectId === "string" && Array.isArray(p.names) && p.names.every(aHost));

export async function loginRoutes(ctx) {
  const { req, res, p, m } = ctx;
  if (p === OWNED) {
    if (m !== "PUT") return send(res, 405, { error: "method not allowed" });
    const body = await readBodyOrEmpty(req);
    if (!wholeState(body)) return send(res, 400, { error: "projects: a list of projectId and names", code: "BODY" });
    takeOwned(body.projects);
    return send(res, 200, { ok: true });
  }
  const gate = GATE.exec(p);
  if (gate) {
    const [, id, what] = gate;
    if (m !== (!what || what === "outcomes" ? "GET" : "POST")) return send(res, 405, { error: "method not allowed" });
    // An older gateway or none asks nothing; without the browser half there is nothing to answer, only what is over.
    const body = m === "POST" ? await readBodyOrEmpty(req) : null;
    const of = what && humanGate.has(id) ? humanGate : loginGate;
    const r = !what ? loginGate.waiting() : what === "open" ? await of.open(id, body) : what === "deliver" ? of.deliver(id, body) : of[what](id);
    return send(res, r.status, r.body);
  }
  const browser = BROWSER.exec(p);
  if (browser) {
    const [, id, offerId, take] = browser;
    if (m !== "POST" && m !== "DELETE" || (m === "POST" ? offerId && !take : take)) return send(res, 405, { error: "method not allowed" });
    const body = m === "POST" ? await readBodyOrEmpty(req) : null;
    const r = !offerId ? (body ? personAt.login(id, body) : personAt.cancel(id)) : body ? personAt.take(id, offerId, body) : personAt.discard(id, offerId);
    return send(res, r.status, r.body);
  }
  const chatRoute = CHAT.exec(p);
  if (chatRoute) return chatLogin(ctx, chatRoute);
  return NEXT;
}

/** The cards of a chat, "done" and "anew" at one of them, and the question of an agent. */
async function chatLogin(ctx, chatRoute) {
  const { req, res, m } = ctx;
  const id = decodeURIComponent(chatRoute[1]);
  if (!store.getChat(id)) return send(res, 404, { error: "chat not found" });
  if (chatRoute[3]) {
    if (m !== "POST") return send(res, 405, { error: "method not allowed" });
    const r = chatRoute[4] === "anew" ? await loginAnew(id, chatRoute[3]) : loginDone(id, chatRoute[3]);
    return send(res, r.status, r.body);
  }
  if (chatRoute[2]) return m === "GET" ? send(res, 200, { cards: openCards(id) }) : send(res, 405, { error: "method not allowed" });
  if (m !== "POST") return send(res, 405, { error: "method not allowed" });
  const b = await readBodyOrEmpty(req);
  if (!loginOffered()) return send(res, 404, { error: "Signing in through a person is not available on this server. Say what you need and go on without it." });
  const who = whoCalls(id, b.ofProfile);
  if (!who) return send(res, 409, { error: "No active run — a sign-in is asked for by an agent that is working." });
  // The browser it is typed into runs here, and the agent on the person's machine: it would never see that page.
  if (instanceFromIdentifier(who.instance)?.kind === "machine") return send(res, 409, { error: "This chat works on a connected machine and has no browser here. Say what you need and go on without it.", code: "MACHINE_PLACE" });
  // From a project network only an agent that lives in the token's own instance (communication/target-subagent.js, the same rule).
  if (ctx.fence && (who.instance || null) !== (ctx.fence.identifier ?? null)) return send(res, 403, { error: FOREIGN_INSTANCE });
  const turn = turnOf(id, who.agentId);
  let hungUp = false;
  res.on("close", () => { if (!res.writableFinished) hungUp = true; });
  const answer = await askLogin(who, { reason: b.reason, url: b.url, account: b.account }, { gone: () => hungUp || turn === null || turnOf(id, who.agentId) !== turn });
  return hungUp ? undefined : send(res, 200, answer);
}
