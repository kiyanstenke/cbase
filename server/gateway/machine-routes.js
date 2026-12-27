// The connected machines on the way: the routes of a signed-in user, those of the machine itself, and the channel into the user's container.
// The list of routes is machine-contract.js, the rows are machines.js; a route without a handler or a handler without a route ends the start
// of the gateway. Three things live only here, in memory: the tokens, the open channels, and what the container still has to be told.
//
// ONLY THE ANSWER OF `session` HAS A MEANING for the machine (`sessionMeans` in machine/protocol.js). It always is a 200 that names the machine;
// "unknown" ends nothing there, only "stopped" and "removed" do. Every status of the channel means "later again".
//
// WHO ASKS. The browser marks every request of a page (Origin, Sec-Fetch-Site), the service on a machine and the app's main process send neither. So
// a script in the app's window can neither open a pairing nor end one, by click or by code. With a helper outside it still can: whoever has the
// session can confirm a code (README.md).
//
// EVERY CHANGE CUTS THE CHANNEL and takes the token back (`cut`): the machine asks `session` anew and learns what holds now. Its processes notice
// nothing. The container is told as well (`tell`), before the channel comes to it and whenever something changed while it runs.
import fs from "node:fs";
import crypto from "node:crypto";
import { BACKEND_CHANNEL, BACKEND_KNOWN, CODES, LIMITS, MACHINE_HEADER, MACHINE_ROUTES, OWN_ROUTES } from "./machine-contract.js";
import * as store from "./machines.js";
import { addressKey } from "./outerShell.js";
import { bridgeUpgrade, closable, connectTo, destroyWhenLeft, refuseUpgrade, upgradeRequest } from "./proxy.js";
import { exactKeys } from "./resources.js";
import { askBackend, realTimer } from "./vault-grants.js";

const TEXT = {
  NOT_FOUND: "Unknown machine", CODE_UNKNOWN: "This code is unknown or has run out", PAIRING_UNKNOWN: "This pairing is unknown, used or has run out",
  APPROVER_UNKNOWN: "This iPhone is not known for this machine", MACHINE_UNKNOWN: "Unknown machine", NO_PACKAGE: "No such package",
  REV: "The machine was changed somewhere else meanwhile", NAME: "Another machine has this name already", KEY_USED: "This key belongs to another machine or a removed one — make a new one",
  STOP_OTHER: "The machine is not stopped, or by another stop, or it has not named its stop yet", GRANT_OTHER: "What is wished for on this machine has changed meanwhile",
  SIGNATURE: "The signature does not fit", TOO_MANY: "Too many attempts — try again later", PAGE: "Only the app itself may do this, not a page",
};

/** How often something happened per key within a window. In memory, capped, the oldest key goes first. */
function counter(windowMs, max, { clock = Date.now, most = 10_000 } = {}) {
  const seen = new Map(); // key → times
  const recent = (key) => (seen.get(key) || []).filter((t) => clock() - t < windowMs);
  return {
    full: (key) => recent(key).length >= max,
    book(key) { const list = [...recent(key), clock()]; seen.delete(key); seen.set(key, list); if (seen.size > most) seen.delete(seen.keys().next().value); },
    sweep() { for (const key of [...seen.keys()]) if (!recent(key).length) seen.delete(key); },
  };
}

const text = (v, max) => typeof v === "string" && v.length > 0 && v.length <= max && !/[\p{Cc}\s]/u.test(v);
const texts = (v, max) => Array.isArray(v) && v.length <= max && v.every((x) => text(x, 64));
const count = (v, min = 0) => Number.isSafeInteger(v) && v >= min;
// A list a machine need not name (one from before does not know it): none.
const orNone = (v) => v ?? [];

/**
 * `runningPort(uid)`: the port of the user's container as it is this moment, null when none runs. `wake(uid)`: starts it. `isActive(uid)`, `nameOf(uid)`:
 * the user. `sessionMark(token)`, `sessionStands(mark, uid)`: which session opened or confirmed a pairing, and whether it is there still.
 * `notice(uid, machine)`: the notification for a new one. `origin(req)`: this server as the caller reached it. `after(ms, fn)`: the timer.
 */
export function machineRoutes({ send, readBody, sessionOf, sessionTokenOf, clientAddress, isActive, nameOf, sessionMark, sessionStands, runningPort, wake, notice, packages, origin, clock = Date.now, after = realTimer }) {
  const refuse = (res, code, error = TEXT[code], more = {}) => send(res, CODES[code], { error, code, ...more });

  // ── The channels ───────────────────────────────────────────────────────────────────────────────────────────────────────
  const tokens = new Map();   // token → { id, uid, expires }
  const channels = new Map(); // machine → Set of { socket, connected }
  const connected = (id) => [...(channels.get(id) ?? [])].some((c) => c.connected);
  function newToken(id, uid) {
    revoke(id);
    const token = crypto.randomBytes(32).toString("base64url");
    const expires = clock() + LIMITS.tokenMs;
    tokens.set(token, { id, uid, expires });
    return { token, expiresAt: expires };
  }
  const revoke = (id) => { for (const [token, t] of tokens) if (t.id === id) tokens.delete(token); };
  const holder = (token) => { const t = tokens.get(token); return t && t.expires > clock() && store.ownMachine(t.uid, t.id)?.state === "ok" && isActive(t.uid) ? t : null; };
  function cut(id) {
    revoke(id);
    for (const c of [...(channels.get(id) ?? [])]) c.socket.destroy();
  }

  // The container hears the whole list, one question at a time per user: what changes meanwhile goes out once more behind it, so an older list
  // never arrives last. → the answer of the last one, `{ error: "asleep" }` when no container runs (it is not started for this). A list a running
  // container did not take is said again with growing pauses: a removed machine never opens a channel, so nothing else would bring it.
  const telling = new Map(); // uid → { again, done }
  function tell(uid) {
    const running = telling.get(uid);
    if (running) { running.again = true; return running.done; }
    const t = { again: true, done: null };
    telling.set(uid, t);
    t.done = (async () => {
      let answer;
      try {
        while (t.again) {
          t.again = false;
          if (!store.knownOf(uid).length) { answer = { status: 200 }; continue; } // most users have none: docker is not even asked
          const port = await runningPort(uid);
          answer = port ? await askBackend(port, "PUT", BACKEND_KNOWN, { machines: store.knownOf(uid) }, { user: uid }) : { error: "asleep" };
        }
      } catch (e) { answer = { error: String(e?.message || e) }; } finally { telling.delete(uid); }
      sayAgain(uid, answer);
      return answer;
    })();
    return t.done;
  }
  // An image from before the list has no route for it: there is nobody to tell.
  const taken = ({ status }) => (status >= 200 && status < 300) || status === 404;
  const untold = new Map(); // uid → { times, callOff }; without `callOff` nothing ran there when it was asked, or docker did not answer (`remind`)
  function sayAgain(uid, answer) {
    const { times = 0, callOff } = untold.get(uid) ?? {};
    callOff?.();
    untold.delete(uid);
    if (taken(answer)) return;
    if (answer.error === "asleep") { untold.set(uid, { times: 0, callOff: null }); return; }
    if (times === 0) console.error(`[gateway] The container of ${uid} did not take the list of machines (${answer.error ?? answer.status}); it is told again until it does`);
    untold.set(uid, { times: times + 1, callOff: after(Math.min(LIMITS.tellAgainMs * 2 ** times, LIMITS.tellAgainMaxMs), () => { tell(uid); }) });
  }
  const changed = (uid) => { tell(uid); };

  /**
   * The machine's upgrade. Its container is looked up now, never remembered: after a deploy it has another port, and the old one may be another
   * user's. And because even that may change between the look and the connection, the container has to name its user on the very connection
   * the channel then runs over (proxy.js connectTo) — a machine does what its container says, so here a missing name does not pass.
   * One that did not take the list gets no channel either: it would go by permissions from before.
   * It does not wake a container and does not count as use of one.
   */
  async function channel(req, socket, url, head) {
    if (socket.destroyed) return undefined;
    const t = holder(/^Bearer ([\w-]{43})$/.exec(req.headers.authorization || "")?.[1]);
    if (!t) return refuseUpgrade(socket, 401);
    // Known from here on, before anything is waited for: a change in between ends this one like any other.
    const entry = { socket, connected: false };
    if (!channels.has(t.id)) channels.set(t.id, new Set());
    channels.get(t.id).add(entry);
    const forget = closable(t.uid, socket);
    socket.on("close", () => {
      forget();
      const all = channels.get(t.id);
      all?.delete(entry);
      if (!all?.size) channels.delete(t.id);
      if (entry.connected) store.noteSeen(t.id, clock());
    });
    const lookEnds = destroyWhenLeft(socket);
    let up = null;
    try {
      const told = await tell(t.uid);
      const port = taken(told) ? await runningPort(t.uid).catch(() => null) : null;
      if (port && !socket.destroyed) up = await connectTo(port, t.uid);
      if (socket.destroyed) { up?.destroy(); return undefined; }
      if (!up) return refuseUpgrade(socket, 502);
    } finally { lookEnds(); }
    up.setNoDelay(true);
    socket.setNoDelay?.(true);
    socket.setTimeout?.(0);
    socket.setKeepAlive?.(true, 30_000);
    bridgeUpgrade(up, socket, {
      head, refusal: 502,
      onConnected() {
        entry.connected = true;
        store.noteSeen(t.id, clock());
        // One channel per machine: it is here anew, and the one before has just not noticed its end.
        for (const c of [...channels.get(t.id)]) if (c !== entry && c.connected) c.socket.destroy();
      },
    });
    up.write(upgradeRequest(req, url, up.remotePort, { path: BACKEND_CHANNEL, headers: { [MACHINE_HEADER]: t.id } }));
    return undefined;
  }

  // ── The routes of a signed-in user ─────────────────────────────────────────────────────────────────────────────────────
  const view = (r) => store.machineView(r, connected(r.id));
  const now = (uid, id) => view(store.ownMachine(uid, id));
  const wrongCodes = counter(LIMITS.pairingMs, LIMITS.codeTries, { clock });
  /** The pairing under this code, or the refusal is written and null comes back. */
  function byCode({ req, res, uid, id }) {
    const session = sessionTokenOf(req);
    if (wrongCodes.full(session)) { refuse(res, "TOO_MANY"); return null; }
    const p = store.pairingByCode(uid, id, clock());
    if (!p) { wrongCodes.book(session); refuse(res, "CODE_UNKNOWN"); }
    return p;
  }
  /** After a change of this user's machine: what holds now goes to the machine, the container and the caller. */
  function done({ res, uid, id }, code = null) {
    if (code) return refuse(res, code, TEXT[code], code === "REV" ? { machine: now(uid, id) } : {});
    cut(id);
    changed(uid);
    return send(res, 200, { machine: now(uid, id) });
  }
  const markOf = (req) => sessionMark(sessionTokenOf(req));
  const OWN = {
    list: ({ res, uid }) => send(res, 200, { machines: store.machinesOf(uid).map(view), packages: packages.targets(), offers: packages.offers() }),
    // A page that runs in the app's window may not begin this behind the person's back: the browser marks every request of a page.
    openPairing({ req, res, uid }) {
      const from = req.headers["sec-fetch-site"];
      if (from === undefined ? req.headers.origin !== undefined : from !== "none") return refuse(res, "PAGE");
      if (!store.roomForMachine(uid)) return refuse(res, "FULL", `At most ${LIMITS.machines} machines`);
      const p = store.openPairing({ uid, session: markOf(req), now: clock() });
      return send(res, 201, { pairing: p.pairing, secret: p.secret, expiresAt: p.expiresAt });
    },
    readPairing(c) { const p = byCode(c); return p && send(c.res, 200, { name: p.name, platform: p.platform, createdAt: p.createdAt }); },
    approvePairing(c) {
      const p = byCode(c);
      if (!p) return undefined;
      if (!store.roomForMachine(c.uid)) return refuse(c.res, "FULL", `At most ${LIMITS.machines} machines`);
      store.approvePairing(c.uid, p.id, markOf(c.req));
      return send(c.res, 200, { ok: true });
    },
    change(c) {
      const { rev, maxChats } = c.body;
      const name = c.body.name === undefined ? undefined : store.cleanName(c.body.name);
      if (!count(rev, 1) || name === "" || (maxChats !== undefined && !(count(maxChats, 1) && maxChats <= LIMITS.maxChats))) return refuse(c.res, "BODY", `rev: a number; name: 1 to ${LIMITS.name} characters; maxChats: 1 to ${LIMITS.maxChats}`);
      return done(c, store.change(c.uid, c.id, { rev, name, maxChats }));
    },
    remove({ res, uid, id }) {
      store.remove(id);
      cut(id);
      changed(uid);
      return send(res, 200, { ok: true });
    },
    grants(c) {
      const { rev, grants } = c.body;
      const fits = Array.isArray(grants) && grants.length <= LIMITS.grants && grants.every(store.validGrant) && new Set(grants.map((g) => `${g.kind} ${g.ref}`)).size === grants.length;
      if (!count(rev, 1) || !fits) return refuse(c.res, "BODY", `rev: a number; grants: at most ${LIMITS.grants}, each once, exactly kind, ref, name`);
      return done(c, store.setGrants(c.uid, c.id, rev, grants));
    },
    addApprover({ res, uid, id, body }) {
      // The name goes into the MAC of the iPhone, so it is not cleaned here but has to be clean.
      if (store.cleanName(body.name) !== body.name || body.name === "" || !store.validKey(body.publicKey) || !store.fromBase64(body.mac, 32)) return refuse(res, "BODY", "name, publicKey, mac: not in the agreed form");
      const r = store.addApprover(id, body, clock());
      if (r.code) return refuse(res, r.code, `At most ${LIMITS.approvers} iPhones`);
      cut(id);
      return send(res, 200, { id: r.id });
    },
    removeApprover({ res, id, sub }) {
      if (!store.removeApprover(id, sub)) return refuse(res, "APPROVER_UNKNOWN");
      cut(id);
      return send(res, 200, { ok: true });
    },
    approve({ res, uid, id, body }) {
      const code = store.addApproval(store.ownMachine(uid, id), body, clock());
      if (code) return refuse(res, code, code === "BODY" ? "body: not an approval for this machine, or too old" : TEXT[code]);
      cut(id);
      return send(res, 202, { ok: true });
    },
    stop(c) { store.stop(c.id); return done(c); },
  };

  // ── The routes of the machine ──────────────────────────────────────────────────────────────────────────────────────────
  const asked = counter(3600_000, LIMITS.pairingsPerHour, { clock });
  const fetched = counter(3600_000, LIMITS.packagesPerHour, { clock });
  const signedForm = (b) => text(b.id, 8) && /^[a-z0-9]{8}$/.test(b.id) && count(b.at) && text(b.nonce, 64) && b.nonce.length >= 16 && text(b.signature, 200);
  const logForm = (l) => l === null || (l && typeof l === "object" && count(l.count) && text(l.head, 128) && (l.broke === undefined || typeof l.broke === "boolean"));
  /** A signed wish of the machine itself: `{ ok }`, or it is none of ours, or `what` names the code of a refusal. */
  function wish(purpose, what, fits = () => true) {
    return ({ res, body }) => {
      if (!signedForm(body) || !fits(body)) return refuse(res, "BODY", `id, at, nonce, signature${purpose === "start" ? ", stopId" : ""}: not in the agreed form`);
      const { row, reason } = store.signedBy(purpose, body, clock());
      // Taken off already, by the user or by a request whose answer was lost: it has what it wants.
      if (row?.state === "removed" && purpose === "disconnect") return send(res, 200, { ok: true });
      if (!row || row.state === "removed" || !isActive(row.user_id)) return refuse(res, "MACHINE_UNKNOWN", TEXT.MACHINE_UNKNOWN, reason === "clock" ? { reason, now: clock() } : {});
      const code = what(row.id, body);
      if (code) return refuse(res, code);
      cut(row.id);
      changed(row.user_id);
      return send(res, 200, { ok: true });
    };
  }
  const MACHINE = {
    askPairing({ req, res, body }) {
      const name = store.cleanName(body.name), platform = store.platformIn(body.platform);
      if (!name || !platform) return refuse(res, "BODY", "name, platform: not in the agreed form");
      const from = addressKey(clientAddress(req));
      const p = asked.full(from) ? null : store.openPairing({ name, platform, now: clock() });
      if (!p) return refuse(res, "TOO_MANY");
      asked.book(from);
      return send(res, 201, p);
    },
    pair({ res, body }) {
      const platform = store.platformIn(body.platform), publicKey = body.publicKey ?? null;
      if (!text(body.pairing, 64) || !text(body.secret, 64) || (publicKey !== null && (!store.validKey(publicKey) || !platform))) return refuse(res, "BODY", "pairing, secret, platform, publicKey: not in the agreed form");
      const r = store.pair({ pairing: body.pairing, secret: body.secret, name: store.cleanName(body.name), platform, version: store.versionIn(body.version), publicKey, isActive, sessionStands, now: clock() });
      if (r.code) return refuse(res, r.code, r.code === "FULL" ? `At most ${LIMITS.machines} machines` : TEXT[r.code]);
      const user = r.userId ? nameOf(r.userId) : null;
      if (r.waits) return send(res, 202, { state: "open", ...(user ? { user } : {}) });
      if (r.created) { notice(r.userId, { id: r.id, name: r.name }); changed(r.userId); }
      return send(res, 200, { id: r.id, user, name: r.name });
    },
    async session({ res, body }) {
      const lists = { confirmed: orNone(body.confirmed), takenBack: orNone(body.takenBack), approvers: orNone(body.approvers), judged: orNone(body.judged) };
      const stopId = body.stopId ?? null, log = body.log ?? null;
      const fits = signedForm(body) && count(body.live) && (stopId === null || text(stopId, 64)) && logForm(log)
        && texts(lists.confirmed, 2 * LIMITS.grants) && texts(lists.takenBack, 2 * LIMITS.grants) && texts(lists.approvers, 100) && texts(lists.judged, 200);
      if (!fits) return refuse(res, "BODY", "id, at, nonce, signature, live, log, confirmed, takenBack, approvers, judged, stopId: not in the agreed form");
      const { id } = body;
      const signed = store.signedBy("session", body, clock());
      // Whoever cannot sign learns nothing, not even whether this machine exists. Who can, hears that only its clock is wrong.
      if (!signed.row) return send(res, 200, { id, state: "unknown", ...(signed.reason === "signature" ? {} : { reason: signed.reason, now: clock() }) });
      if (signed.row.state === "removed") return send(res, 200, { id, state: "removed" });
      const uid = signed.row.user_id;
      const { row, stopped, changed: news, before } = store.reported(id, { version: store.versionIn(body.version), ...lists, stopId, log }, clock());
      if (stopped) cut(id);
      if (news) changed(uid);
      // The lock of an account stops its machines (machinesStopped in machines.js). What lifts a stop is not handed out while it is locked, and no channel ever.
      const active = isActive(uid);
      if (!active && row.state !== "stopped") return send(res, 200, { id, state: "unknown" });
      const { grants, approvers, approvals } = store.forTheMachine(id);
      const always = { id, state: row.state, approvers, ...(active ? { approvals } : {}), log: before && { count: before.count, head: before.head } };
      if (row.state === "stopped") return send(res, 200, always);
      const token = newToken(id, uid); // before the wait: what changes during it takes this one back
      const ready = (await runningPort(uid).catch(() => null)) !== null;
      // Something runs or ended there that nobody has heard of: its history and its questions need the container.
      if (!ready && body.live > 0) wake(uid);
      return send(res, 200, { ...always, ...token, user: nameOf(uid), name: row.name, rev: row.rev, maxChats: row.max_chats, grants, package: packages.forPlatform(JSON.parse(row.platform)), ready });
    },
    start: wish("start", (id, { stopId }) => store.started(id, stopId), (b) => text(b.stopId, 64)),
    disconnect: wish("disconnect", (id) => { store.remove(id); }),
    install({ req, res }) {
      const here = origin(req);
      if (!here) return refuse(res, "BODY", "no usable Host");
      const script = packages.script(here);
      res.writeHead(200, { "content-type": "text/x-shellscript; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
      return res.end(script);
    },
    package({ req, res, id }) {
      const from = addressKey(clientAddress(req));
      if (fetched.full(from)) return refuse(res, "TOO_MANY");
      const file = /^[0-9a-f]{64}$/.test(id) ? packages.open(id) : null;
      if (!file) return refuse(res, "NO_PACKAGE");
      fetched.book(from);
      res.writeHead(200, { "content-type": "application/gzip", "content-length": file.size, "cache-control": "no-store", "x-content-type-options": "nosniff" });
      const stream = fs.createReadStream(null, { fd: file.fd });
      stream.on("error", () => res.destroy());
      res.on("close", () => stream.destroy());
      return stream.pipe(res);
    },
  };

  const table = (routes, handlers, what) => {
    const without = Object.keys(handlers).filter((id) => !routes.some((r) => r.id === id));
    if (without.length) throw new Error(`machine-routes.js: not in the contract: ${without.join(", ")}`);
    return routes.map((r) => {
      if (typeof handlers[r.id] !== "function") throw new Error(`machine-routes.js: no handler for ${what} ${r.id}`);
      return { ...r, run: handlers[r.id], pattern: new RegExp(`^${r.path.replace(/:\w+/g, "([^/]+)")}$`) };
    });
  };
  const own = table(OWN_ROUTES, OWN, "own"), machine = table(MACHINE_ROUTES, MACHINE, "machine");
  /** The route for this request; a 405 is written when only the method is wrong. */
  function routeOf(routes, req, res, pathname) {
    const hits = routes.filter((r) => r.pattern.test(pathname));
    const r = hits.find((h) => h.method === req.method);
    if (!r && hits.length) send(res, 405, { error: "method not allowed" });
    return r ? { ...r, ids: r.pattern.exec(pathname).slice(1) } : null;
  }
  const bodyOf = (req, limit) => (req.method === "GET" ? {} : readBody(req, limit));

  return {
    /** /gw/machine/*: true = answered. */
    async handleMachine(req, res, url) {
      if (!url.pathname.startsWith("/gw/machine/")) return false;
      const r = routeOf(machine, req, res, url.pathname);
      if (!r) { if (!res.headersSent) send(res, 404, { error: "unknown gateway endpoint" }); return true; }
      if (req.method === "POST" && (req.headers.origin ?? req.headers["sec-fetch-site"]) !== undefined) { refuse(res, "PAGE"); return true; }
      const body = await bodyOf(req, LIMITS.machineBody);
      if (!body || typeof body !== "object" || Array.isArray(body)) { refuse(res, "BODY", "Body must be a JSON object"); return true; }
      await r.run({ req, res, body, id: r.ids[0] });
      return true;
    },
    /** /gw/machines*: true = answered. `sess`: the session index.js has found. */
    async handleOwn(req, res, url, sess) {
      if (!/^\/gw\/machines(\/|$)/.test(url.pathname)) return false;
      const r = routeOf(own, req, res, url.pathname);
      if (!r) { if (!res.headersSent) send(res, 404, { error: "unknown gateway endpoint" }); return true; }
      const body = await bodyOf(req, LIMITS.body);
      const fault = r.body ? exactKeys(body, r.body, r.optional) : null;
      if (fault) { refuse(res, "BODY", fault); return true; }
      // The body was waited for: who asks and which machine is meant is looked up now, and from here nothing waits.
      const uid = sess.user.id;
      if (sessionOf(req)?.user.id !== uid) { send(res, 401, { error: "not signed in (the session ended during the request)", gateway: true }); return true; }
      const [id, sub] = r.ids;
      if (r.path.includes(":id") && !store.ownMachine(uid, id)) { refuse(res, "NOT_FOUND"); return true; }
      await r.run({ req, res, body, uid, id, sub });
      return true;
    },
    channel,
    /** A workspace of this user is gone (workspace-gone.js): its machines learn that nothing is allowed for it any more, the container too. */
    dropGrants(uid, gone) {
      const machines = store.dropGrants(uid, gone);
      for (const id of machines) cut(id);
      if (machines.length) changed(uid);
    },
    /** Something about this user's machines changed elsewhere (users.js), or the container is there anew. */
    changed,
    /** The minute tick: these users' containers run. Whoever was not told because none seemed to is told now. */
    remind(running) { for (const uid of running) if (untold.get(uid)?.callOff === null) tell(uid); },
    sweep() {
      for (const [token, t] of tokens) if (t.expires <= clock()) tokens.delete(token);
      for (const c of [wrongCodes, asked, fetched]) c.sweep();
      store.sweepMachines(clock());
    },
  };
}
