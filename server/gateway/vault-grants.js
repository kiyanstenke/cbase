// A sign-in in the user's container and the value it gets. The container never asks the gateway for anything: it announces on its event
// stream that something waits (an id, nothing more), the gateway opens the request there and learns which website, workspace and
// project it is for, with a public key made for this one opening. From that comes a GRANT — one value, sealed to that key, once:
//   · a person's device seals it (openFor → approve); the gateway passes it on, and a gateway that hands out the container's key as it
//     got it cannot read it (one that is taken over hands out its own: README.md);
//   · for an entry with a standing permission the gateway seals it itself (waiting → standing), within the caps.
// What the container sets off by itself — an announcement, an outcome — is answered to a container that runs, and never starts one; only
// a person's request does (`running`, `backend`). Everything the container says is a claim. A mistaken agent is held by the scopes and the exact website; a taken-over container can
// claim any website and project, and gets at most what the caps let through (README.md, "What this does not protect from").
//
// The order that must not change: a grant is gone and its row of the log written BEFORE the value leaves. Two approvals at the same
// instant, a repeated request, a restart in the middle — none of them delivers twice, and none uses a cap for free.
import crypto from "node:crypto";
import http from "node:http";
import { BACKEND_ROUTES, BYTE_FIELDS, EVENTS, FILL_FIELDS, FORMAT, LIMITS, NO_FORM_STATUSES, OUTCOME_FIELDS, OUTCOMES, PURPOSES, REQUEST_ID_FORM, SCOPE_KINDS, STANDING_SITE } from "./vault-contract.js";
import { namesAnother } from "./proxy.js";
import * as store from "./vault-store.js";
import { boundData, fromBase64url, sealFill, totpCode, validPublicKey } from "./vault-crypto.js";

const ASK_MS = 15_000; // measuring the browser takes a moment; a fill itself is not waited for
const ASK_CAP = 64 * 1024;
/** After a failed sending of what belongs to one project (`owned`): so long until the next, and the last one again and again. */
export const OWNED_AGAIN_MS = Object.freeze([5_000, 30_000, 60_000]);
const OWNED_BODY_MAX = 4 * 1024 * 1024;
// A question for an outcome that got no answer is asked again after 5, 10, 20 … seconds, about ten minutes in all.
const AGAIN_MS = 5_000;
const AGAIN_TIMES = 7;
/** `(ms, fn)` → what calls it off. It does not keep the process alive. */
export const realTimer = (ms, fn) => { const t = setTimeout(fn, ms); t.unref(); return () => clearTimeout(t); };

/** One request to the container with a total deadline and a cap: `{ status, json }`, or `{ error }` — "unreachable" only when no
 *  connection came about, so that nothing of the body can have arrived; "foreign" when the container of another user than `user` answered. */
export function askBackend(port, method, path, body, { deadlineMs = ASK_MS, capBytes = ASK_CAP, user = null } = {}) {
  return new Promise((resolve) => {
    const payload = body === null ? "" : JSON.stringify(body);
    let clock = null;
    const end = (value) => { clearTimeout(clock); resolve(value); };
    const req = http.request({ host: "127.0.0.1", port, method, path, agent: false, headers: body === null ? {} : { "content-type": "application/json", "content-length": Buffer.byteLength(payload) } }, (res) => {
      if (user !== null && namesAnother(res.headers, user)) { end({ error: "foreign" }); req.destroy(); return; }
      const parts = [];
      let size = 0;
      res.on("data", (c) => { size += c.length; if (size > capBytes) { end({ error: "too-big" }); req.destroy(); } else parts.push(c); });
      res.on("end", () => {
        let json = null;
        try { json = JSON.parse(Buffer.concat(parts).toString("utf8")); } catch { /* not JSON */ }
        end({ status: res.statusCode || 0, json });
      });
      res.on("error", () => end({ error: "broken-off" }));
      res.on("close", () => end({ error: "broken-off" }));
    });
    clock = setTimeout(() => { end({ error: "deadline" }); req.destroy(); }, deadlineMs);
    let connected = false;
    req.on("socket", (s) => s.once("connect", () => { connected = true; }));
    req.on("error", () => end({ error: connected ? "broken-off" : "unreachable" }));
    // Without an answer and without an error: the container switched protocols although nobody had asked.
    req.on("close", () => end({ error: "broken-off" }));
    req.end(payload);
  });
}

/** Whether a request is for what the gateway alone may say to the backend — its login gate, and which machines are connected (machine-routes.js) —,
 *  so it is refused on the way through. The path is parsed as the backend parses it (dots and slashes resolved); a spelling that only turns
 *  into it by decoding is refused as well. */
export function isGatewayOnly(rawUrl) {
  const decode = (s) => s.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
  let path = "";
  try { path = new URL(String(rawUrl), "http://gateway").pathname; } catch { return true; }
  return [path, decode(path), decode(decode(path))].some((p) => /^\/api\/(login-gate|machines\/known|machines\/channel)(\/|$)/.test(p.toLowerCase().replace(/[\\/]+/g, "/")));
}

const requestIdForm = new RegExp(REQUEST_ID_FORM);
const validRequestId = (id) => typeof id === "string" && requestIdForm.test(id);
const BAD_ID = Object.freeze({ code: "BODY", error: "id: 16 to 64 letters, digits, - and _" });
// Cut by code points, whole ones only: half a character makes the whole answer unreadable for a strict JSON reader.
const oneLine = (v, max) => [...v.toWellFormed().replace(/[\s\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ").trim()].slice(0, max).join("");
const originOf = (v) => { try { const u = new URL(String(v)); return (u.protocol === "https:" || u.protocol === "http:") && u.origin === v && v.length <= LIMITS.site ? v : null; } catch { return null; } };
/** What belongs to an outcome (vault-contract.js OUTCOME_MORE), null when it is not in the form. Length and characters first: the container wrote it. */
export function detailOf(status, v) {
  if (typeof v !== "string" || v.length > LIMITS.detail || !/^[a-z0-9.:_[\]-]+$/.test(v)) return null;
  if (status === "too_long") return /^[1-9]\d{0,5}$/.test(v) && v !== "1" ? v : null;
  return status === "certificate_warning" && originOf(`https://${v}`) ? v : null;
}
const standingSite = new RegExp(STANDING_SITE);
/** Whether a standing permission can be used for this website (vault-contract.js STANDING_SITE). */
export const mayStand = (origin) => standingSite.test(origin);
/** An id in the container's words: null = none, undefined = not in the form. */
const idIn = (v) => (v === null || v === undefined || v === "" ? null : typeof v === "string" && v.length <= LIMITS.id && v.isWellFormed() && !/\p{Cc}/u.test(v) ? v : undefined);
/** What the container refused an opening or a no with, as the device hears it: only the two codes of the contract get through, and what
 *  belongs to them only in its form. */
export function refusalOf({ status, json }) {
  if (status === 404 || status === 410) return { code: "REQUEST_GONE", error: "This sign-in is no longer waiting" };
  if (status === 409 && json?.code === "BUSY") return { code: "BUSY", error: "Somebody is answering this sign-in right now" };
  if (status === 409 && json?.code === "NO_FORM" && NO_FORM_STATUSES.includes(json.status)) {
    const detail = detailOf(json.status, json.detail);
    return { code: "NO_FORM", error: "There is nothing in the agent's browser that can be filled in now", status: json.status, ...(detail ? { detail } : {}) };
  }
  return { code: "BACKEND", error: "Your environment did not answer as expected" };
}

/** `limits` of a request (vault-contract.js LIMITS_FIELDS): null where there are none, undefined for anything else than the form. A backend from before does not send it. */
function limitsIn(v) {
  if (v === null || v === undefined) return null;
  const whole = (n) => Number.isInteger(n) && n >= 1 && n <= LIMITS.password;
  return typeof v === "object" && whole(v.min) && whole(v.max) && v.min <= v.max ? { min: v.min, max: v.max } : undefined;
}

/** The container's answer to an opening in the contract's form, null when it is not. */
export function openedRequest(requestId, json) {
  if (!json || typeof json !== "object") return null;
  const origin = originOf(json.origin), topOrigin = originOf(json.topOrigin);
  const ids = { workspaceId: idIn(json.workspaceId), projectId: idIn(json.projectId), chatId: idIn(json.chatId), agentId: idIn(json.agentId) };
  const fields = Array.isArray(json.fields) ? FILL_FIELDS.filter((f) => json.fields.includes(f)) : [];
  // A code stands alone: a form that asks for all three is two requests, the second one for the code.
  const code = fields.includes("code");
  // So does a new password, and only a person at the page is ever asked for one.
  const fresh = fields.includes("new-password"), limits = limitsIn(json.limits);
  const reason = json.reason ?? "";
  if (json.requestId !== requestId || typeof reason !== "string" || !PURPOSES.includes(json.purpose) || !origin || !topOrigin || Object.values(ids).includes(undefined)
    || !fields.length || fields.length !== json.fields.length || (code && (fields.length > 1 || json.purpose === "login")) || (json.purpose === "code" && !code)
    || (fresh && (fields.length > 1 || json.purpose !== "human")) || limits === undefined || (limits && !fresh) || !validPublicKey(json.publicKey)) return null;
  return { requestId, purpose: json.purpose, origin, topOrigin, ...ids, reason: oneLine(reason, LIMITS.reason), fields, limits, publicKey: json.publicKey };
}

/** The entries that can answer this request: the exact website, the value it asks for, active where it comes from. The narrowest level
 *  with a hit wins — project, workspace, everywhere — and the wider ones are not looked at. */
export function candidatesFor(entries, request) {
  // No password that is kept belongs into a field for a new one, whatever a client makes of it.
  if (request.fields.includes("new-password")) return [];
  const code = request.fields.includes("code");
  const fits = entries.filter((e) => e.sites.includes(request.origin) && (code ? e.hasTotp : e.hasPassword));
  for (const kind of SCOPE_KINDS) {
    const here = { project: request.projectId, workspace: request.workspaceId, all: "" }[kind];
    if (here === null) continue;
    const level = fits.filter((e) => e.scopes.some((s) => s.kind === kind && s.id === here));
    if (level.length) {
      return level.map((e) => ({ entryId: e.id, sites: e.sites, username: e.username, hasTotp: e.hasTotp, scope: { kind, id: here }, standing: code ? e.standingTotp : e.standing, rejectedAt: e.rejectedAt, rejectedPurpose: e.rejectedPurpose }));
    }
  }
  return [];
}

/** Which websites a project keeps to itself, as the container hears it (BACKEND_ROUTES.owned). Without a vault: nothing does. All of its names: for one that were missing its browsers would have the workspace's account. */
export const ownedOf = (uid) => store.ownedNames(uid).slice(0, LIMITS.ownedProjects + 1);

/** `backend(uid)`: `{ port }` of the user's container, started if need be. `running(uid)`: the port of the one that runs and is connected,
 *  null otherwise. Both look the port up now, so they are asked again before each question: a port kept from before may be another user's.
 *  `after(ms, fn)`: → a function that calls it off. */
export function vaultGrants({ key, backend, running, isActive, notice, clock = Date.now, after = realTimer }) {
  const grants = new Map(); // id → { uid, session, request, nonce, expires, used, detail }
  const waiting = new Map(); // uid → { ids: [], outcomes: Set, reconnected: bool, running: bool }
  const unsettled = new Map(); // uid → { ids, times, callOff }: outcomes to ask for again
  const openings = new Map(); // uid → the times of the openings without a person within the last minute
  const standingBound = (uid, entryId, rev, sites) => ["standing", uid, entryId, rev, [...sites].sort()];
  const ask = (uid, port, route, requestId, body) => askBackend(port, route.method, route.path.replace(":requestId", requestId), body, { user: uid });

  // For a person: the port, null when the container cannot be had.
  const reached = async (uid) => { try { return (await backend(uid)).port; } catch { return null; } };
  const NOT_THERE = { code: "BACKEND", error: "Your environment does not answer right now" };

  // Opens the request in the container: it measures the browser now and makes a key for this opening.
  async function openAt(uid, port, requestId) {
    const nonce = crypto.randomBytes(BYTE_FIELDS.nonce).toString("base64url");
    const r = await ask(uid, port, BACKEND_ROUTES.open, requestId, { nonce });
    const request = r.status === 200 ? openedRequest(requestId, r.json) : null;
    return request ? { request, nonce } : refusalOf(r);
  }
  // The value leaves. Its grant is gone and its row is written — by the caller, in the same step. `failed` stands only for a value that
  // was surely not taken (no connection, a refusal, or another user's container, which has no key for it). Anything else — no answer in time, a line that broke, an error on the other
  // side — may have come after the form was filled: the row stays `sent` until the outcome is known.
  // A login the project has by name makes the project's browsers keep to themselves (`owned`). The container has to know that BEFORE the form is filled in, also when that news is still on its way or was lost:
  // else what the sign-in sets would be shared. Without its yes nothing leaves. One that does not know the question is an older version and shares nothing by it.
  async function deliver(uid, requestId, message, port, own) {
    const heard = own && port !== null ? await ask(uid, port, BACKEND_ROUTES.owned, "", { projects: ownedOf(uid) }) : null;
    const ready = !heard || (heard.status === 200 && heard.json?.ok === true) || heard.status === 404 || heard.status === 405;
    const r = port === null || !ready ? { error: "unreachable" } : await ask(uid, port, BACKEND_ROUTES.deliver, requestId, message);
    if (r.status >= 200 && r.status < 300) return { ok: true, confirmed: true };
    if (!["unreachable", "foreign"].includes(r.error) && !(r.status >= 400 && r.status < 500)) return { ok: true, confirmed: false };
    store.fillFailed(uid, message.grantId);
    // The container started anew or gave this opening up, and the request still waits: opened once more, it can be answered.
    if (r.status === 410 && r.json?.code === "NONCE") return { code: "GRANT_GONE", error: "This opening is over — open the request again" };
    return [404, 409, 410].includes(r.status) ? { code: "REQUEST_GONE", error: "This sign-in is no longer waiting" }
      : { code: "BACKEND", error: "Your environment did not take the value — open the request again" };
  }
  const ofProject = (entry, request) => request.projectId !== null && entry.scopes.some((s) => s.kind === "project" && s.id === request.projectId);
  const logFill = (uid, { request, grantId, entry, device, standing }) => store.logRow(uid, "fill", {
    at: clock(), entryId: entry?.id ?? null, entryRev: entry?.rev ?? null, site: request.origin, username: entry?.username ?? null, chatId: request.chatId, agentId: request.agentId,
    // By what was given, not by who asked: a refused code of a person must not stand in the way of the password (vault-store.js `purpose`).
    device, purpose: request.fields.includes("code") ? "code" : request.purpose, standing, requestId: request.requestId, grantId, outcome: "sent",
  });

  // ── Without asking ──
  // null = the person decides. No await in here: what is found out holds until the row is written.
  function permitted(uid, request) {
    // The page around the form counts too: over http anyone on the way can put the real form into a page of their own.
    if (request.purpose === "human" || !mayStand(request.origin) || !mayStand(request.topOrigin) || store.answeredBefore(uid, request.requestId)) return null;
    const found = candidatesFor(store.entriesFor(uid, request.origin), request);
    if (found.length !== 1 || !found[0].standing || !found[0].sites.includes(request.topOrigin)) return null;
    // A refused password blocks both, a refused code only the code.
    if (found[0].rejectedAt && (request.purpose === "code" || found[0].rejectedPurpose !== "code")) return null;
    const entry = store.entryOf(uid, found[0].entryId);
    // The page asks for a name and there is none: a person has to say who signs in.
    if (request.fields.includes("username") && !entry.username) return null;
    const uses = store.standingUses(uid, entry.id, request.purpose, clock());
    if (uses.entry >= LIMITS.standingPerEntryHour || uses.user >= LIMITS.standingPerUserDay) return null;
    const copy = store.standingOf(uid, entry.id);
    const plain = key.open(copy.sealed, standingBound(uid, entry.id, entry.rev, entry.sites));
    if (!plain) return null;
    const secret = JSON.parse(plain.toString("utf8"));
    plain.fill(0);
    const value = request.purpose === "code" ? { code: totpCode(secret.totp, clock()) }
      : Object.fromEntries(Object.entries({ username: entry.username, password: secret.password }).filter(([f]) => request.fields.includes(f)));
    return { entry, value };
  }
  /** Whether one more opening without a person is within the limit of this minute. */
  function mayOpen(uid) {
    const recent = (openings.get(uid) ?? []).filter((at) => at > clock() - 60_000);
    const may = recent.length < LIMITS.unattendedPerMinute;
    if (may) recent.push(clock());
    openings.set(uid, recent);
    return may;
  }
  async function answerStanding(uid, requestId) {
    // The cheap questions first: a container can announce as fast as it likes, and up to the limit of a minute all of it is two lookups.
    if (!store.hasStanding(uid) || store.answeredBefore(uid, requestId)) return;
    const port = await running(uid);
    if (port === null || !mayOpen(uid) || !key.opens()) return;
    const opened = await openAt(uid, port, requestId);
    if (opened.code || !isActive(uid)) return;
    const { request, nonce } = opened;
    const first = permitted(uid, request);
    if (!first) return;
    // The last use may have been refused by the website and the news of it got lost: asked before the same password goes out again.
    // Without an answer to that it may still be so: then the person decides.
    if (!await settle(uid, store.openFills(uid, first.entry.id))) return;
    // Started anew meanwhile, the container has another port and no key for this opening; the old port may be another user's by now.
    if (await running(uid) !== port) return;
    const use = isActive(uid) ? permitted(uid, request) : null;
    if (!use) return;
    const grantId = crypto.randomUUID();
    const bound = { grantId, nonce, origin: request.origin, entryId: use.entry.id };
    const sealed = sealFill(use.value, request.publicKey, boundData("fill", bound));
    logFill(uid, { request, grantId, entry: use.entry, device: null, standing: true });
    await deliver(uid, requestId, { ...bound, sealed, standing: true }, port, ofProject(use.entry, request));
    // Also when the container did not confirm it: the value has left, and a lost answer looks the same as a hidden one.
    notice(uid, { grantId, chatId: request.chatId, site: request.origin, username: use.entry.username, purpose: request.purpose });
  }

  // ── What became of a fill ──
  // The backend announces it once, the gateway fetches it — after a reconnect for whatever is still open (`requestIds`), and again where
  // it got no answer. true = every question was answered.
  async function settle(uid, requestIds) {
    const left = await fetchOutcomes(uid, requestIds);
    const u = unsettled.get(uid) ?? { ids: new Set(), times: 0, callOff: null };
    for (const id of requestIds) if (!left.includes(id)) u.ids.delete(id);
    for (const id of left) u.ids.add(id);
    if (!u.ids.size || u.times >= AGAIN_TIMES) { u.callOff?.(); unsettled.delete(uid); return !left.length; }
    unsettled.set(uid, u);
    u.callOff ??= after(AGAIN_MS * 2 ** u.times, () => {
      u.callOff = null;
      u.times += 1;
      return enqueue(uid, (w) => { for (const id of u.ids) w.outcomes.add(id); });
    });
    return !left.length;
  }
  const callOff = (uid) => { unsettled.get(uid)?.callOff?.(); unsettled.delete(uid); };
  /** Returns the ids that got no answer. */
  async function fetchOutcomes(uid, requestIds) {
    for (const [i, requestId] of requestIds.entries()) {
      const port = await running(uid);
      if (port === null) return []; // the next connection asks again
      const r = await ask(uid, port, BACKEND_ROUTES.outcomes, requestId, null);
      if (r.error || r.status >= 500) return requestIds.slice(i);
      if (r.status === 404 || r.status === 410) { store.closeFills(uid, requestId); continue; } // it no longer knows this request
      for (const o of Array.isArray(r.json?.outcomes) ? r.json.outcomes.slice(0, 20) : []) {
        if (!o || OUTCOME_FIELDS.some((f) => !Object.hasOwn(o, f)) || !OUTCOMES.includes(o.status) || typeof o.grantId !== "string" || !Array.isArray(o.domains)) continue;
        const booked = store.reportOutcome(uid, { requestId, grantId: o.grantId, status: o.status, domains: o.domains.filter((d) => typeof d === "string" && validDomainForm(d)).slice(0, LIMITS.domains) }, clock());
        if (booked && o.status === "signed_in" && o.domains.length) void ownedChanged(uid); // the entry may have learned one
        // Only beside the grant, for the device that follows it: it goes with the grant and never into the log.
        const grant = booked ? grants.get(o.grantId) : null;
        if (grant) grant.detail = detailOf(o.status, o.detail);
      }
    }
    return [];
  }
  const validDomainForm = (d) => d.length <= 253 && /^(?=.*[a-z])[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(d);

  // What was announced while nobody listened. Only worth a question where something could be answered without a person.
  async function stillWaiting(uid) {
    const port = store.hasStanding(uid) ? await running(uid) : null;
    if (port === null) return [];
    const r = await ask(uid, port, BACKEND_ROUTES.waiting, "", null);
    return r.status === 200 && Array.isArray(r.json?.requestIds) ? r.json.requestIds.slice(0, LIMITS.waitingPerUser) : [];
  }
  // What is above the limit waits for the person, who can open it any time.
  const announce = (w, id) => { if (validRequestId(id) && w.ids.length < LIMITS.waitingPerUser && !w.ids.includes(id)) w.ids.push(id); };

  // One thing after the other per user: a flood of announcements costs the container's owner time, nobody else anything.
  async function work(uid) {
    const w = waiting.get(uid);
    if (w.running) return;
    w.running = true;
    try {
      while (w.ids.length || w.outcomes.size || w.reconnected) {
        try {
          if (w.reconnected) {
            w.reconnected = false;
            await settle(uid, store.openFills(uid));
            for (const id of await stillWaiting(uid)) announce(w, id);
          } else if (w.outcomes.size) {
            const ids = [...w.outcomes];
            w.outcomes.clear();
            await settle(uid, ids);
          } else await answerStanding(uid, w.ids.shift());
        } catch (e) { console.error(`[gateway] Vault of ${uid}: ${e?.message || e}`); }
      }
    } finally { waiting.delete(uid); }
  }
  // ── What belongs to one project ──
  // The mark that the container does not know the state yet goes only with its answer. One that does not run is not started: it hears it when it is connected.
  const listening = new Set(); // the users whose event stream stands
  const owing = new Map(); // uid → { tries, sending, again: a change while it was on the way, stop: of the next try }
  async function tellOwned(uid) {
    const o = owing.get(uid);
    if (o.sending) { o.again = true; return; }
    o.stop?.();
    Object.assign(o, { sending: true, again: false, stop: null });
    let port, r = { status: 0 }, fits = true;
    try {
      port = await running(uid);
      const body = { projects: ownedOf(uid) };
      fits = Buffer.byteLength(JSON.stringify(body)) <= OWNED_BODY_MAX;
      if (port !== null && fits) r = await ask(uid, port, BACKEND_ROUTES.owned, "", body);
    } catch (e) { console.error(`[gateway] Which websites belong to one project (${uid}):`, e?.code || "could not be read"); }
    o.sending = false;
    if (owing.get(uid) !== o) return; // disconnected meanwhile
    if (o.again) return tellOwned(uid);
    if (r.status === 200 && r.json?.ok === true) return void owing.delete(uid);
    // No port although its stream stands: docker gave no answer, or the container is just coming or going. That ends with an answer or with the stream.
    const unsure = port === null && listening.has(uid);
    // It does not know the question (an older version) or not the form of it: the same words again would not help.
    if ((port === null && !unsure) || !fits || (r.status >= 400 && r.status < 500)) {
      if (port != null) console.warn(`[gateway] The environment of ${uid} did not take which websites belong to one project (${fits ? r.status : "too many"})`);
      return void owing.delete(uid);
    }
    o.stop = after(OWNED_AGAIN_MS[Math.min(o.tries++, OWNED_AGAIN_MS.length - 1)], () => tellOwned(uid));
  }
  /** An entry, its places or its domains have changed, or the vault is gone. */
  function ownedChanged(uid) {
    if (!owing.has(uid)) owing.set(uid, { tries: 0, sending: false, again: false, stop: null });
    return tellOwned(uid);
  }
  function enqueue(uid, change) {
    if (!waiting.has(uid)) waiting.set(uid, { ids: [], outcomes: new Set(), reconnected: false, running: false });
    change(waiting.get(uid));
    return work(uid);
  }

  return {
    standingBound, ownedChanged,
    /** An event of the user's container (push.js). The promise is the work it set off (for the tests). */
    event(uid, event) {
      if (!validRequestId(event?.id)) return undefined;
      if (event.type === EVENTS.outcome) return store.hasFill(uid, event.id) ? enqueue(uid, (w) => { w.outcomes.add(event.id); }) : undefined;
      return event.type === EVENTS.request ? enqueue(uid, (w) => announce(w, event.id)) : undefined;
    },
    /** The event stream stands (again): what was reported and announced meanwhile is fetched. */
    connected(uid) {
      listening.add(uid);
      const fills = store.openFills(uid).length || store.hasStanding(uid) ? enqueue(uid, (w) => { w.reconnected = true; }) : undefined;
      return Promise.all([fills, ownedChanged(uid)]);
    },
    /** The container is stopped, or nobody listens to it any more: what it announced is off. */
    disconnected(uid) {
      listening.delete(uid);
      callOff(uid);
      owing.get(uid)?.stop?.();
      owing.delete(uid);
      const w = waiting.get(uid);
      if (w) { w.ids.length = 0; w.outcomes.clear(); w.reconnected = false; }
    },

    // ── A person ──
    async openFor(uid, session, requestId) {
      if (!validRequestId(requestId)) return BAD_ID;
      const port = await reached(uid);
      const opened = port === null ? NOT_THERE : await openAt(uid, port, requestId);
      if (opened.code) return opened;
      const { request, nonce } = opened;
      const own = [...grants].filter(([, g]) => g.uid === uid);
      for (const [id] of own.slice(0, Math.max(0, own.length - LIMITS.grantsPerUser + 1))) grants.delete(id);
      const id = crypto.randomUUID();
      const expires = clock() + LIMITS.grantMs;
      grants.set(id, { uid, session, request, nonce, expires, used: false });
      return { grant: { id, nonce, expiresAt: expires }, request, candidates: store.hasVault(uid) ? candidatesFor(store.entriesFor(uid, request.origin), request) : [] };
    },
    async approve(uid, session, grantId, { entryId, sealed }, device) {
      const grant = grants.get(grantId);
      if (!grant || grant.uid !== uid || grant.session !== session) return { code: "NOT_FOUND", error: "Not found" };
      if (grant.used || grant.expires <= clock()) return { code: "GRANT_GONE", error: "This approval was used or is over — open the request again" };
      const { request, nonce } = grant;
      const least = FORMAT.publicKeyBytes + FORMAT.nonceBytes + FORMAT.padTo + FORMAT.tagBytes;
      if (typeof sealed !== "string" || sealed.length > LIMITS.sealed || !sealed.startsWith(FORMAT.prefix) || (fromBase64url(sealed.slice(FORMAT.prefix.length))?.length ?? 0) < least) {
        return { code: "BODY", error: "sealed: not in the agreed form" };
      }
      const entry = entryId === null ? null : store.entryOf(uid, String(entryId));
      if (entryId !== null && !(entry && candidatesFor([entry], request).length && candidatesFor(store.entriesFor(uid, request.origin), request).some((c) => c.entryId === entry.id))) {
        return { code: "ENTRY", error: "This entry does not belong to the website or the project of the request" };
      }
      // Used from here on, whatever happens to the value: a second approval finds it gone.
      grant.used = true;
      logFill(uid, { request, grantId, entry, device, standing: false });
      if (entry) store.clearRejected(uid, entry.id, request.fields.includes("code") ? "code" : "login", clock());
      return deliver(uid, request.requestId, { grantId, nonce, origin: request.origin, entryId: entry?.id ?? "-", sealed, standing: false }, await reached(uid), entry !== null && ofProject(entry, request));
    },
    /** What became of a grant of this user: `outcome` null while it is not used. The row of the log answers, so it outlives a restart; `detail` does not. */
    outcomeOf(uid, grantId) {
      const open = grants.get(grantId), fill = store.fillOf(uid, grantId);
      if (fill) return open?.uid === uid && open.detail ? { ...fill, detail: open.detail } : fill;
      return open?.uid === uid ? { id: grantId, requestId: open.request.requestId, outcome: null } : { code: "NOT_FOUND", error: "Not found" };
    },
    async decline(uid, requestId, device) {
      if (!validRequestId(requestId)) return BAD_ID;
      const port = await reached(uid);
      if (port === null) return NOT_THERE;
      const r = await ask(uid, port, BACKEND_ROUTES.decline, requestId, {});
      if (r.status !== 200) return refusalOf(r);
      const given = [...grants.values()].filter((g) => g.uid === uid && g.request.requestId === requestId);
      for (const g of given) g.used = true;
      store.logRow(uid, "declined", { at: clock(), requestId, device, outcome: "declined", site: originOf(r.json?.origin) ?? given[0]?.request.origin ?? null, chatId: idIn(r.json?.chatId) ?? given[0]?.request.chatId ?? null });
      return { ok: true };
    },
    /** The vault or the user is gone: nothing given out before may still be used. */
    forget(uid) { callOff(uid); for (const [id, g] of grants) if (g.uid === uid) grants.delete(id); },
    sweep() {
      for (const [id, g] of grants) if (g.expires + 10 * LIMITS.grantMs <= clock()) grants.delete(id);
      for (const [uid, at] of openings) if (at.every((t) => t <= clock() - 60_000)) openings.delete(uid);
    },
    get size() { return grants.size; },
  };
}
