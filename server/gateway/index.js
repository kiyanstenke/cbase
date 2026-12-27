// cbase gateway — the control plane of client/server operation.
// Tasks: cbase login (cookie sessions), user administration (admin), container per user (ensure/stop/destroy), reverse proxy
// /api/* → container, serving the shared web UI (web/out). No external dependencies — only Node built-ins.
// The administration: users and the resources of their containers under /gw/admin/*; the UI is Settings → Administration in web
// and iOS.
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as users from "./users.js";
import { ensureSetupToken, removeSetupToken, setupTokenMatches } from "./setup-token.js";
import { startupWarnings } from "./startup-warnings.js";
import { scheduleWakeup } from "./schedule-wakeup.js";
import { buildStampReader, infoVersionFields } from "./build-info.js";
import * as containers from "./containers.js";
import { fetchFromBackend, fetchJsonFromBackend, proxyRequest, activeStreams, trackStream, closeStreams, destroyWhenLeft, bridgeUpgrade, isDevtoolsPath, refuseUpgrade, upgradeRequest } from "./proxy.js";
import { pushConfiguration, pushObserver, pushOwnNotice, sendTestPush, setBackendListener, setPortLookup, unwatchBackend, watchBackend } from "./push.js";
import {
  deviating, lastAdmin, userView, checkAccountDelete, checkCreate, checkPassword, checkPatch, checkResources, ramUnderConsumption, resourcesFields,
  writeDesiredFile, lowersRam, serverView, templateFromEnvironment, valuesFromInspect,
} from "./resources.js";
import { publicLinks } from "./public-links.js";
import { ACCOUNT_DELETE_PATH, CONTAINER_ACTIONS, ADMINISTRATION_JUMP } from "./administration-contract.js";
import { LEGACY_REFUSAL, clientOf, signIn } from "./sign-in.js";
import { SIGN_IN_ROUTES } from "./vault-contract.js";
import { serverKey, vaultKeyFile } from "./vault-key.js";
import { isGatewayOnly, vaultGrants } from "./vault-grants.js";
import { workspaceGone } from "./workspace-gone.js";
import { CHANNEL_PATH } from "./machine-contract.js";
import { machineConnected } from "./machine-notice.js";
import { machinePackages } from "./machine-packages.js";
import { machineRoutes } from "./machine-routes.js";
import { standingUsed } from "./vault-notice.js";
import { vaultRoutes } from "./vault-routes.js";
import { dropPlaces, sealedKeyIds, sweepVaults } from "./vault-store.js";
import { passwordWraps as passwordWrapsOf } from "./vault-wraps.js";
import {
  requestUrl, clientAddress, installErrorPolicy, loginBrake, parseCookies as cookiesFrom, checkSlots,
  forwardedProto, HSTS, httpsAddress, ownOrigin, sameOriginRequest, sessionConnections, tunnelTickets,
} from "./outerShell.js";

// An unhandled rejection is reported and does not end the gateway — the reasoning is in outerShell.js installErrorPolicy. A
// synchronous throw from an event still ends it; the answer to that is listeners at the seams (upgrade socket, read stream of the
// web UI).
installErrorPolicy();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.GW_PORT || 7719);
const HOST = process.env.GW_HOST || "127.0.0.1"; // production: 0.0.0.0 (behind TLS termination)
const DATA_DIR = process.env.GW_DATA || path.join(__dirname, "data");
const WEB_DIR = process.env.GW_WEB_DIR || path.resolve(__dirname, "..", "..", "web", "out");
const IDLE_STOP_MIN = Number(process.env.GW_IDLE_STOP_MIN || 0); // 0 = never put to sleep
const SECURE = process.env.GW_SECURE === "1";
const VAULT_KEY_FILE = vaultKeyFile(DATA_DIR);
const COOKIE = "cbase_gw";
// The product version (one for the whole tree, tools/version.mjs): read from the package.json shipped next to this file.
const VERSION = JSON.parse(fs.readFileSync(path.join(__dirname, "package.json"), "utf8")).version;
// What the server runs: the build stamp of the live release (build-info.js) — the gateway lives in <root>/gateway/, the release in
// <root>/current/.
const readBuildStamp = buildStampReader(process.env.GW_BUILD_FILE || path.resolve(__dirname, "..", "current", "build.json"));

users.initUsers(DATA_DIR);
// First-time setup needs a token only the operator can read (setup-token.js): null once the first user exists.
let setupToken = users.countUsers() === 0 ? ensureSetupToken(DATA_DIR) : null;
// Every creation of a user container reads that user's limits from gateway.db (without a row: the unit applies).
containers.setResourcesSource((userId) => users.getResources(userId));
// And no start goes on for a user who was locked or deleted while it was waiting.
containers.setActiveSource((userId) => users.isActive(userId));

// ── Helpers ──────────────────────────────────────────────────────────────────
const send = (res, code, obj) => {
  const body = JSON.stringify(obj);
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(body);
};

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (c) => { size += c.length; if (size > limit) { reject(new Error("body too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}); } catch { reject(Object.assign(new Error("invalid JSON"), { status: 400 })); } });
    req.on("error", reject);
  });
}

// Cookie parsing is in outerShell.js (a foreign cookie with `%` must not turn every request into a 500).
const parseCookies = (req) => cookiesFrom(req.headers.cookie);

// An error response that cannot itself throw: after the head was sent (proxy, web UI stream) `writeHead` throws — in an async
// handler's catch that would be the next unhandled rejection.
function errorResponse(res, code, obj) {
  if (res.headersSent || res.destroyed || res.writableEnded) { try { res.destroy(); } catch {} return; }
  try { send(res, code, obj); } catch { try { res.destroy(); } catch {} }
}

function setSessionCookie(res, token) {
  const attrs = [`${COOKIE}=${token}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${30 * 24 * 3600}`];
  if (SECURE) attrs.push("Secure");
  res.setHeader("set-cookie", attrs.join("; "));
}
const clearSessionCookie = (res) =>
  res.setHeader("set-cookie", `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${SECURE ? "; Secure" : ""}`);

const sessionTokenOf = (req) => parseCookies(req)[COOKIE];
const sessionOf = (req) => users.getSession(sessionTokenOf(req), clientOf(req));
// The cookie ends with the session, thirty days after its last use, not after the sign-in. With /gw/info (every start of a client) and
// /gw/host (asked while one is open) — called right before the answer goes out, so that a session which ended meanwhile, by a new
// password for instance, does not put its cookie back in place of the new one.
function renewCookie(req, res) {
  const token = sessionTokenOf(req);
  if (token && users.cookieDue(token)) setSessionCookie(res, token);
}
// What each session has open — signing out closes it (outerShell.js sessionConnections).
const connections = sessionConnections();

// The two questions before anything else, for requests and upgrades alike (outerShell.js): did it come over plain http although TLS
// stands in front (GW_SECURE), and does another page ask? The first refusal of the second kind is logged with the way out: behind a
// proxy that rewrites Host it hits the own UI.
const overHttp = (req) => SECURE && forwardedProto(req) === "http";
let originReported = false;
function fromElsewhere(req) {
  if (sameOriginRequest(req)) return false;
  if (!originReported) {
    originReported = true;
    const named = (k) => JSON.stringify(String(req.headers[k] ?? "").slice(0, 100));
    console.warn(`[gateway] Refused a request from another origin (Origin ${named("origin")}, Host ${named("host")}) — reported once. If this is your own address, set GW_PUBLIC_ORIGIN to it.`);
  }
  return true;
}

// Login brake: per REAL client address and per user name, only failures count — rules and limits in outerShell.js loginBrake. IPv6
// per /64, the proof in gateway.db (survives restarts), scrypt asynchronous and at most two checks at once.
const brake = loginBrake({ storage: users.loginProbation });
const checks = checkSlots(2);
setInterval(() => brake.sweep(), 5 * 60_000).unref();
const vaultKey = serverKey({ file: VAULT_KEY_FILE, dataDir: DATA_DIR, sealedKeyIds });
const passwordWraps = passwordWrapsOf({ key: vaultKey });
const account = signIn({ users, passwordWraps, brake, checks, send, readBody, clientAddress, sessionOf, sessionTokenOf, setSessionCookie, closeStreams });

// Activity per user (for the idle reaper).
const lastActivity = new Map();
const GATEWAY_START = Date.now();
const touch = (uid) => lastActivity.set(uid, Date.now());
// No container for a locked or deleted user — deleting locks FIRST (users.lockUser), then tears down. A request that already
// passed authentication and the schedule wakeup get no further here; a start already running is awaited by containers.destroy.
// The event-stream observer only for an active user.
async function ensureBackend(userId) {
  if (!users.isActive(userId)) throw new Error("User locked or deleted");
  const ready = await containers.ensureRunning(userId);
  if (users.isActive(userId)) watchBackend(userId, ready.port);
  return ready;
}

// The password vault: its routes (vault-routes.js) and what a sign-in in a container gets out of it (vault-grants.js).
const grants = vaultGrants({
  key: vaultKey, backend: ensureBackend, isActive: users.isActive,
  // The container whose event stream stands — an announcement of its own must not start one that was stopped. Its port is looked up
  // each time: a stream that hangs on another port is not (or no longer) the one of this user's container.
  running: async (userId) => {
    const port = pushObserver(userId)?.connected ? await containers.runningPort(userId) : null;
    const o = pushObserver(userId);
    return port && o?.connected && o.port === port ? port : null;
  },
  notice: (userId, use) => { pushOwnNotice(userId, (locale) => standingUsed(use, locale)).catch((e) => console.error(`[push] Vault notice for ${userId}:`, e?.message || e)); },
});
const vault = vaultRoutes({ users, key: vaultKey, wraps: passwordWraps, prove: account.prove, send, readBody, sessionOf, sessionTokenOf, closeStreams, grants });
// The connected machines (machine-routes.js). Their packages lie next to the gateway folder, which a deploy replaces as a whole.
const machines = machineRoutes({
  send, readBody, sessionOf, sessionTokenOf, clientAddress, isActive: users.isActive, nameOf: (userId) => users.getUser(userId)?.username ?? null,
  sessionMark: users.sessionMark, sessionStands: users.sessionStands,
  runningPort: containers.runningPort,
  wake: (userId) => { ensureBackend(userId).catch((e) => console.warn(`[gateway] A machine of ${userId} waits for its environment:`, e?.message || e)); },
  notice: (userId, machine) => { pushOwnNotice(userId, (locale) => machineConnected(machine, locale)).catch((e) => console.error(`[push] Machine notice for ${userId}:`, e?.message || e)); },
  packages: machinePackages(process.env.GW_MACHINE_PACKAGES || path.resolve(__dirname, "..", "machine-packages")), origin: (req) => ownOrigin(req, SECURE),
});
const deletedWorkspaces = workspaceGone({ links: users.publicLinkStore, dropPlaces, placesChanged: grants.ownedChanged, dropGrants: machines.dropGrants });
setBackendListener({
  event: (userId, event) => { deletedWorkspaces.event(userId, event); return grants.event(userId, event); }, disconnected: grants.disconnected,
  connected(userId) { machines.changed(userId); return grants.connected(userId); }, // it may have started anew and know nothing yet
});
setPortLookup(containers.runningPort);
// Listens to whatever runs of an active user and has nobody listening, or somebody on a port it no longer has. watchBackend leaves a
// stream that stands, and a waiting gap, as they are.
const subscribe = (userIds) => Promise.all([...userIds].map(async (userId) => {
  const port = await containers.runningPort(userId);
  if (port) watchBackend(userId, port); // only for an active user
}));
function sweepVault() {
  grants.sweep();
  try { machines.sweep(); } catch (e) { console.error("[gateway] Machines sweep:", e?.message || e); }
  try { sweepVaults(); users.sweepSessions(); } catch (e) { console.error("[gateway] Vault sweep:", e?.message || e); }
}
function reportKey() {
  try { for (const line of vaultKey.warnings()) console.warn(line); } catch (e) { console.error("[gateway] Vault key:", e?.message || e); }
}
sweepVault(); // at the start as well: a gateway that is restarted every day would otherwise hardly ever get to it
setInterval(() => { sweepVault(); reportKey(); }, 3600_000).unref();
// Whoever moved the key file hears of it while this process can still open everything: in the minute tick below at the latest (`state` says
// it once), and when the gateway is told to stop.
const guarded = (what) => { try { what(); } catch (e) { console.error("[gateway] Vault key:", e?.message || e); } };
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => { guarded(() => vaultKey.farewell()); process.kill(process.pid, signal); });

// The setup token, printed like at startup — at start and when the last user is gone (self-deletion of the sole user).
function announceSetupToken() {
  if (!setupToken) return;
  // A token the operator set in the environment is already known to them; it is not written to the log.
  console.log(setupToken.source === "GW_SETUP_TOKEN"
    ? "[gateway] First-time setup: no user yet — the setup form asks for the token from GW_SETUP_TOKEN"
    : `[gateway] First-time setup: no user yet — the setup form asks for this token: ${setupToken.token} (from ${setupToken.source})`);
}

// ── Deleting a user: ONE teardown path ─────────────────────────────
// For the admin's DELETE and for the self-deletion (POST /gw/account/delete). Lock FIRST (sessions drop, login and ensureBackend
// refuse), then tear down — otherwise destroy would run with valid sessions, and a request in that window would create a new B
// (orphaned, with the old home if purge=0) while the answer said `purged:true`. The row is deleted only when the container is REALLY
// gone (and with purge the volumes); otherwise it stays locked, and the same delete can be repeated. Everything up to the first await
// runs synchronously in the caller's turn — when the call returns its promise, sessions and streams are already gone.
// Returns `{ ok: true }` or `{ error: "container" | "volumes" }`.
async function eraseUser(userId, { purge }) {
  users.lockUser(userId);
  unwatchBackend(userId);
  closeStreams(userId); // open tunnels and event streams drop with the sessions
  const report = await containers.destroy(userId, { purge });
  unwatchBackend(userId); // a start that was already running before the lock may have registered it again
  if (!report.containerAway) return { error: "container" };
  if (purge && !report.volumesGone) return { error: "volumes" };
  users.deleteUser(userId);
  writeDesired();
  // The last user is gone: the gateway is back in its first-time state — the setup needs the token again (setup-token.js).
  if (users.countUsers() === 0 && !setupToken) { setupToken = ensureSetupToken(DATA_DIR); announceSetupToken(); }
  return { ok: true };
}

// The self-deletion runs in the background (the purge may outlast the tunnel's ~100 s limit); its row is marked
// (users.requestErase), so a failed or interrupted erasure is retried at every start and in the periodic tick below. One run per
// user at a time.
const erasing = new Set();
// A teardown that keeps failing is retried every tick; its warning is written once per row and hour, not once a minute.
const INCOMPLETE_WARNING_GAP_MS = 60 * 60_000;
const incompleteWarnedAt = new Map(); // userId → when the "incomplete" warning was last written
function eraseInBackground(userId) {
  if (erasing.has(userId)) return;
  erasing.add(userId);
  eraseUser(userId, { purge: true })
    .then((r) => {
      if (r.ok) {
        incompleteWarnedAt.delete(userId);
        console.log(`[gateway] Account ${userId} deleted by its owner (container and both volumes removed)`);
        return;
      }
      const now = Date.now();
      if (now - (incompleteWarnedAt.get(userId) ?? -Infinity) < INCOMPLETE_WARNING_GAP_MS) return;
      incompleteWarnedAt.set(userId, now);
      console.warn(`[gateway] Account deletion of ${userId} incomplete (${r.error === "container" ? "container" : "data volumes"} not removed) — stays locked, retried every tick (this warning at most once an hour)`);
    })
    .catch((e) => console.error(`[gateway] Account deletion of ${userId}:`, e?.message || e))
    .finally(() => erasing.delete(userId));
}
// `atStart`: the start names what it found (the line is the tests' proof that the START retried, not the tick).
function retryErasures({ atStart = false } = {}) {
  const ids = users.listEraseRequested();
  if (atStart && ids.length) console.log(`[gateway] Retrying ${ids.length} pending account deletion(s) at start`);
  for (const id of ids) eraseInBackground(id);
}

// ── Administration: resources per user container ──────────────────
// The computations are in resources.js (pure, guard resources.test.js), docker in containers.js; only the wiring is here.
const template = (spec = containers.hostSpecs()) => templateFromEnvironment(containers.UNIT_TEMPLATE, spec);

// `resources-desired.json` (for the operator's status check, the deploy tool's limits.mjs) after EVERY change and at every start. An error
// here stops no change: the row in gateway.db is the truth, the file only its imprint for the deploy.
function writeDesired() {
  try { writeDesiredFile(DATA_DIR, users.listResources(), containers.hostSpecs().threads); }
  catch (e) { console.error("[gateway] resources-desired.json:", e?.message || e); }
}

// The initial fill: every user without a row gets once what their container carries NOW (inspect), without a container the
// template — so rolling out changes no container. If docker does not answer, the user stays without a row (their creation then
// takes the unit as before) and is next on the next call. An admin who has saved in the meantime wins (users.supplementResources
// writes only where nothing is). Returns: the ids whose row was just created.
async function supplementMissingRows() {
  const spec = containers.hostSpecs();
  const fresh = [];
  for (const u of users.listUsers()) {
    if (users.getResources(u.id)) continue;
    let l;
    try { l = await containers.situation(u.id); } catch (e) { console.warn(`[gateway] Resources of ${u.id}: ${e?.message || e} — retrying later`); continue; }
    if (users.supplementResources(u.id, l.hostConfig ? valuesFromInspect(l.hostConfig, spec) : template(spec))) fresh.push(u.id);
  }
  if (fresh.length) writeDesired();
  return fresh;
}

// At start, align every container with a row to its stored value. The occasion is "no CPU upper limit": for `docker update` it is
// `--cpus <host threads>` (resources.js, head) — if the host gets more threads (planned upgrade 4 → 8), it has silently become a
// hard limit of 4, and a stopped container would carry it over every `docker start`. After a host restart the gateway restarts too,
// and here it is lifted. Only what `deviating` reports is aligned (the same computation as the administration's "deviates" marker),
// by the same route as a save (containers.applyResources: by id, swap 2 × RAM). Lowering RAM below a RUNNING container's
// consumption the start does not do either: the same rule as the PUT (against a measurement, otherwise not) — then a warning, and
// the row stays "deviating". Excluded are the rows the initial fill just took from exactly this container. Returns: how many were
// aligned.
// The alignment runs next to the first requests: an admin may save meanwhile (PUT …/resources saves AND applies itself). So the row
// from before the loop never counts, only the one freshly read after each wait — and if a save stored a new value during our own
// `docker update` (our update may arrive after the PUT's and overwrite it with the old one), the new one follows right behind.
// Otherwise the start would silently reset a just-saved value — the same bug as at the deploy swap.
const sameValues = (a, b) => a.ramGiB === b.ramGiB && a.cpuPrio === b.cpuPrio && (a.cpuMax ?? null) === (b.cpuMax ?? null);
async function sameLimitsFrom({ except = [] } = {}) {
  const { threads } = containers.hostSpecs();
  let measured; // ONE measurement for all, only when needed
  let aligned = 0;
  for (const { userId } of users.listResources()) {
    if (except.includes(userId)) continue;
    let l;
    try { l = await containers.situation(userId); } catch (e) { console.warn(`[gateway] Limits of ${userId}: ${e?.message || e} — not aligned`); continue; }
    let r = users.getResources(userId); // fresh after the wait (deleted ⇒ no row any more)
    if (!r || l.state === "missing" || !deviating(r, l.hostConfig, threads)) continue;
    if (l.state === "running" && lowersRam(r, l.hostConfig)) {
      if (measured === undefined) measured = await containers.consumptionPerContainer();
      r = users.getResources(userId); // and once more after the measurement
      if (!r || !deviating(r, l.hostConfig, threads)) continue;
      const reason = lowersRam(r, l.hostConfig) ? ramUnderConsumption(r, measured?.[l.id]?.ramBytes ?? null) : null;
      if (reason) { console.warn(`[gateway] Limits of ${userId} NOT aligned (the container deviates): ${reason}`); continue; }
    }
    try {
      await containers.applyResources(userId, r);
      const afterwards = users.getResources(userId);
      // A value a PUT stored it has also checked (lowering against a measurement) — it goes without a second measurement.
      if (afterwards && !sameValues(afterwards, r)) await containers.applyResources(userId, afterwards);
      aligned++;
    } catch (e) { console.warn(`[gateway] Limits of ${userId} not aligned: ${e?.message || e}`); }
  }
  return aligned;
}

// A user in the contract's shape (USER_FIELDS), measured for exactly this container.
async function userOf(userId, selfId) {
  const user = users.getUser(userId);
  if (!user) return null;
  const situation = await containers.situation(userId);
  const byKey = situation.state === "running" ? await containers.consumptionPerContainer() : null;
  return userView({ user, selfId, values: users.getResources(userId), situation, consumption: byKey?.[situation.id] ?? null, threads: containers.hostSpecs().threads });
}

// The response to a change that has already happened. If docker does not answer afterwards, that is a 502 saying so — not a 500
// with raw docker text that would look like a failed job (the contract has no "unknown" state). If the user no longer exists
// afterwards (deleted during the request), it is a 404 — otherwise 200 with body `null`, which no client can read as a user.
async function respondWithUser(res, code, userId, selfId) {
  let n;
  try { n = await userOf(userId, selfId); }
  catch (e) { return send(res, 502, { error: `Done, but the container cannot be measured right now: ${e?.message || e}` }); }
  if (!n) return send(res, 404, { error: "Unknown user (deleted in the meantime)" });
  return send(res, code, n);
}

// What was checked BEFORE an `await` no longer holds afterwards. The admin check sat only at the start of the branch — a request
// whose body was still in flight (or waiting on docker) continued with the earlier authorization: a just-locked or demoted admin
// could unlock themselves or create a new admin that way. And the target may have been deleted in that time. Hence after EVERY
// `await` before a change: re-read the session (getSession reads the user fresh — locked, deleted or with a new password it is
// gone, demoted it carries "user"), re-read the target — and NO `await` between this check and the change. false = answered.
function stillAllowed(req, res, target = null) {
  const s = sessionOf(req);
  if (!s) { send(res, 401, { error: "not signed in (the session ended during the request)", gateway: true }); return false; }
  if (s.user.role !== "admin") { send(res, 403, { error: "admins only" }); return false; }
  if (target !== null && !users.getUser(target)) { send(res, 404, { error: "Unknown user (deleted in the meantime)" }); return false; }
  return true;
}

// The list: ONE measurement for all users of the response (every row in the same window).
async function administrationView(selfId) {
  await supplementMissingRows();
  const spec = containers.hostSpecs();
  const list = users.listUsers();
  const values = new Map(users.listResources().map((r) => [r.userId, r]));
  const lagen = await Promise.all(list.map((u) => containers.situation(u.id)));
  const measurement = lagen.some((l) => l.state === "running") ? await containers.consumptionPerContainer() : null;
  return {
    server: serverView(spec, list.map((u) => values.get(u.id)).filter(Boolean)),
    user: list.map((user, i) => userView({
      user, selfId, values: values.get(user.id) ?? null, situation: lagen[i], consumption: measurement?.[lagen[i].id] ?? null, threads: spec.threads,
    })),
  };
}

// For /gw/env: the caller's own values, read-only. If docker does not answer, `actual` and `consumption` are null (unknown) — /gw/env
// stays as reachable as before, the old contract (state, port, startedAt, activeStreams) does not hang on the administration.
async function ownResources(userId) {
  if (!users.getResources(userId)) await supplementMissingRows().catch(() => {});
  const situation = await containers.situation(userId).catch(() => null);
  const byKey = situation?.state === "running" ? await containers.consumptionPerContainer() : null;
  return resourcesFields({ values: users.getResources(userId), situation, consumption: byKey?.[situation.id] ?? null, threads: containers.hostSpecs().threads });
}

// ── Static web UI (shared web/out) ──────────────────────────────────────────
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
  ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml",
  ".ico": "image/x-icon", ".txt": "text/plain; charset=utf-8", ".woff2": "font/woff2", ".map": "application/json",
  ".webmanifest": "application/manifest+json", ".gif": "image/gif", ".webp": "image/webp",
};

function serveStatic(res, urlPath) {
  // An unreadable path is a 400: `GET /%` would otherwise throw URIError (500).
  let raw;
  try { raw = decodeURIComponent(urlPath); } catch { res.writeHead(400); return res.end("bad path"); }
  const clean = path.normalize(raw).replace(/^([/\\])+/, "/");
  if (clean.includes("..")) { res.writeHead(400); return res.end("bad path"); }
  const candidates = clean === "/"
    ? ["/index.html"]
    : [clean, `${clean}.html`, path.join(clean, "index.html")];
  for (const rel of candidates) {
    const file = path.join(WEB_DIR, rel);
    if (!file.startsWith(WEB_DIR)) continue;
    try {
      const st = fs.statSync(file);
      if (!st.isFile()) continue;
      const immutable = clean.startsWith("/_next/");
      res.writeHead(200, {
        // The Universal Links association (written into web-out by the web deploy) has no extension; Apple reads it as JSON.
        "content-type": path.basename(file) === "apple-app-site-association" ? "application/json" : MIME[path.extname(file).toLowerCase()] || "application/octet-stream",
        "content-length": st.size,
        "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
      });
      // A read stream without an error listener (file removed between stat and open, e.g. when swapping web/out) would be an
      // unhandled 'error' and the end of the gateway.
      return fs.createReadStream(file).on("error", () => { try { res.destroy(); } catch {} }).pipe(res);
    } catch {}
  }
  try {
    const nf = fs.readFileSync(path.join(WEB_DIR, "404.html"));
    res.writeHead(404, { "content-type": "text/html; charset=utf-8" });
    res.end(nf);
  } catch {
    res.writeHead(404); res.end("not found");
  }
}

// ── Public file links (public-links.js) ─────────────────────────────────────
// The share page is one file of the web build (web/tools/viewer-app.mjs --share); read per request — it changes with a web deploy.
const links = publicLinks({
  store: users.publicLinkStore,
  isActive: (userId) => users.isActive(userId),
  backend: (userId) => ensureBackend(userId),
  fetchJson: fetchJsonFromBackend,
  fetchRaw: fetchFromBackend,
  sharePage: () => { try { return fs.readFileSync(path.join(WEB_DIR, "share.html")); } catch { return null; } },
  isAwake: async (userId) => (await containers.status(userId)).state === "running",
  fromElsewhere, readBody, secure: SECURE,
});
setInterval(() => { links.sweep(); try { users.publicLinkStore.prune(Date.now()); } catch {} }, 3600_000).unref();

// ── HTTP server ─────────────────────────────────────────────────────────────

// URL parsing used to sit in the async handler BEFORE the try, with nobody catching the rejection — `GET //` without login ended
// the gateway for everyone. Now: unreadable URL ⇒ 400, and the handler has a catcher at the seam.
const server = http.createServer((req, res) => {
  handle(req, res).catch((e) => {
    console.error("[gateway] Request", req.method, String(req.url).slice(0, 200), "—", e?.stack || e);
    errorResponse(res, 500, { error: String(e?.message || e) });
  });
});

async function handle(req, res) {
  const url = requestUrl(req.url);
  if (!url) return send(res, 400, { error: "invalid request URL" });
  const p = url.pathname;
  const m = req.method;

  try {
    if (overHttp(req)) {
      const location = m === "GET" || m === "HEAD" ? httpsAddress(req, url) : null;
      if (!location) return send(res, 403, { error: "https required", code: "HTTPS" });
      res.writeHead(308, { location, "cache-control": "no-store" });
      return res.end();
    }
    if (SECURE && forwardedProto(req) === "https") res.setHeader("strict-transport-security", HSTS);

    // ── Public file links: without a session (public-links.js) ──
    if (await links.handlePublic(req, res, p, m, clientAddress(req))) return;

    // Not GET /gw/admin: it only redirects into the UI, and a link to it may stand anywhere (bookmark page, mail in the browser).
    const onlyRedirects = p === "/gw/admin" && m === "GET";
    if (/^\/(gw|api)(\/|$)/.test(p) && !onlyRedirects && fromElsewhere(req)) return send(res, 403, { error: "request from another origin", code: "ORIGIN" });

    // ── Gateway API (/gw/*) ──
    if (p === "/gw/info" && m === "GET") {
      const sess = sessionOf(req);
      renewCookie(req, res);
      return send(res, 200, {
        gateway: true, ...infoVersionFields(readBuildStamp(), VERSION),
        setup: users.countUsers() === 0,
        setupToken: users.countUsers() === 0, // the setup form asks for the token (setup-token.js)
        authenticated: !!sess,
        // `provisional`: an admin chose this password — the clients ask for an own one.
        user: sess ? { username: sess.user.username, role: sess.user.role, provisional: !!users.passwordState(sess.user.id)?.provisional } : null,
      });
    }

    if (p === "/gw/setup" && m === "POST") {
      if (users.countUsers() > 0) return send(res, 403, { error: "already set up" });
      const b = await readBody(req);
      // A second setup may have finished while this body was read; never write a new token file after that.
      if (users.countUsers() > 0) return send(res, 403, { error: "already set up" });
      if (!setupToken) setupToken = ensureSetupToken(DATA_DIR);
      if (!setupTokenMatches(setupToken.token, b.setupToken)) {
        return send(res, 403, { error: "setup token missing or wrong — it is in the gateway log and in <data>/setup-token", code: "SETUP_TOKEN" });
      }
      const { username, setupToken: _checked, ...secret } = b;
      const pr = checkPassword(secret);
      if (pr.error) return send(res, 400, { error: pr.error });
      const credential = await users.newCredential(pr.values);
      if (users.countUsers() > 0) return send(res, 403, { error: "already set up" }); // a second setup was faster
      const u = users.createUser({ username, credential, role: "admin" });
      removeSetupToken(DATA_DIR);
      setupToken = null;
      users.setResources(u.id, template(), null); // every user has a row — the first one from the template
      writeDesired();
      setSessionCookie(res, users.createSession(u.id, { client: clientOf(req), readable: pr.values.proof === undefined }));
      return send(res, 201, { user: { username: u.username, role: u.role } });
    }

    // Signing in: /gw/login/start and /gw/login (sign-in.js).
    if (await account.handlePublic(req, res, p, m)) return;

    // What a connected machine asks, signed with its own key instead of a session (machine-routes.js).
    if (await machines.handleMachine(req, res, url)) return;

    if (p === "/gw/logout" && m === "POST") {
      const token = sessionTokenOf(req);
      users.deleteSession(token);
      connections.close(token); // this session's streams and tunnels, not the user's other devices
      clearSessionCookie(res);
      return send(res, 200, { ok: true });
    }


    // From here: authenticated gateway endpoints.
    if (p.startsWith("/gw/")) {
      const sess = sessionOf(req);
      if (!sess) {
        // Without a session to the SAME target as with one — otherwise "/" would lose the jump into the administration. The web
        // shows the login there first.
        if (p === "/gw/admin" && m === "GET") { res.writeHead(302, { location: ADMINISTRATION_JUMP }); return res.end(); }
        return send(res, 401, { error: "not signed in", gateway: true });
      }
      const uid = sess.user.id ?? null;

      if (p === "/gw/me" && m === "GET") return send(res, 200, { user: { username: sess.user.username, role: sess.user.role } });

      // Public file links of the signed-in user (public-links.js).
      if (await links.handleOwn(req, res, p, m, uid, readBody)) return;

      // Delete the OWN account (App Store guideline 5.1.1(v)): re-authenticated with the current password through the same brake
      // and check slots as the login; wrong ⇒ 403 and nothing is locked. The last active admin cannot leave other users without an
      // admin (409); the sole user may — the gateway is then back in setup state. The answer comes once the row is marked and locked;
      // the teardown (always with both volumes) runs in the background.
      if (p === ACCOUNT_DELETE_PATH && m === "POST") {
        const body = await readBody(req);
        const pr = checkAccountDelete(body);
        if (pr.error) return send(res, 400, { error: pr.error });
        const name = sess.user.username;
        const u = await account.prove(req, res, name, async () => {
          const found = await users.verifyLogin(name, pr.values);
          return found?.id === uid ? found : null;
        }, { status: 403, ...(pr.values.proof === undefined
          // Without a code the apps from before show this sentence instead of one of their own. The same for every reason: a wrong
          // password, or a right one the vault no longer takes.
          ? { error: LEGACY_REFUSAL.replace("Login failed", "Wrong password") } : { error: "Wrong password", code: "PASSWORD" }) });
        if (!u) return;
        // After the await: the session must still be this user's (locked, deleted or a new password meanwhile ⇒ 401). No await from
        // here until the row is marked — two admins deleting themselves at once cannot both get through the check below.
        if (sessionOf(req)?.user.id !== uid) return send(res, 401, { error: "not signed in (the session ended during the request)", gateway: true });
        if (users.countRemainingOthers(uid) > 0 && lastAdmin(users.listUsers(), uid)) {
          return send(res, 409, { error: "You are the last active admin — make someone else an admin first, then delete your account.", code: "LAST_ADMIN" });
        }
        users.requestErase(uid);
        eraseInBackground(uid); // locks, unwatches and closes the streams before it first waits
        clearSessionCookie(res);
        return send(res, 202, { ok: true });
      }

      // The password vault (vault-routes.js).
      if (await vault(req, res, url, sess)) return;

      // The user's connected machines (machine-routes.js).
      if (await machines.handleOwn(req, res, url, sess)) return;

      if (p === SIGN_IN_ROUTES.password.path && m === SIGN_IN_ROUTES.password.method) return await account.changePassword(req, res, sess);

      if (p === "/gw/push" && m === "GET") {
        const list = users.listPushDevices(uid);
        return send(res, 200, {
          ...pushConfiguration(),
          deviceCount: list.length,
          // The token itself NEVER comes back — it is the key to the device. Only what answers the question "does anything arrive
          // on my device?" is returned.
          devices: list.map((d) => ({
            installationId: d.installationId, environment: d.environment, locale: d.locale,
            createdAt: d.createdAt || 0, lastSeen: d.lastSeen || 0,
            lastStatus: d.lastStatus || 0, lastReason: d.lastReason || "", lastPushAt: d.lastPushAt || 0,
          })),
        });
      }
      // Test notification: checks the LINE (key, token, environment), not the settings — hence here in the gateway and regardless
      // of the backend's verdict.
      if (p === "/gw/push/test" && m === "POST") {
        const b = await readBody(req).catch(() => ({}));
        const r = await sendTestPush(uid, {
          title: String(b?.title || "cbase"),
          subtitle: String(b?.subtitle || "Test"),
          body: String(b?.body || ""),
        });
        return send(res, 200, r);
      }
      if (p === "/gw/push/devices/current" && (m === "PUT" || m === "DELETE")) {
        const b = await readBody(req);
        const installationId = String(b.installationId || "");
        if (!/^[a-f0-9-]{16,80}$/i.test(installationId)) return send(res, 400, { error: "invalid installation id" });
        if (m === "DELETE") {
          users.removePushDevice(uid, installationId);
          return send(res, 200, { ok: true });
        }
        const token = String(b.token || "").toLowerCase();
        const environment = String(b.environment || "");
        const locale = String(b.locale || "en").slice(0, 16);
        // Apple does not fix the token length by contract; check only the hex form and a generous upper bound instead of baking in
        // today's usual length.
        if (!/^[a-f0-9]{32,512}$/.test(token)) return send(res, 400, { error: "invalid APNs device token" });
        if (!['sandbox', 'production'].includes(environment)) return send(res, 400, { error: "invalid APNs environment" });
        return send(res, 200, { ok: true, device: users.upsertPushDevice(uid, { installationId, token, environment, locale, session: sessionTokenOf(req) }) });
      }

      // One-time ticket for the port tunnel: WebSocket clients (Node/undici) send no cookies — the client fetches a short-lived
      // ticket here, authenticated, and attaches it to the upgrade URL. Usable once, valid 30 s — and only as long as the session
      // that fetched it: the tunnel belongs to that session.
      if (p === "/gw/tunnel-ticket" && m === "POST") {
        return send(res, 200, { ticket: tickets.issue(sessionTokenOf(req)) });
      }

      if (p === "/gw/env" && m === "GET") {
        const st = await containers.status(sess.user.id);
        // Additionally ENV_ADDITION_FIELDS (resources, actual, consumption) — Settings → Environment shows them read-only.
        return send(res, 200, { ...st, activeStreams: activeStreams(sess.user.id), ...(await ownResources(sess.user.id)) });
      }
      if (p === "/gw/env/ensure" && m === "POST") {
        await ensureBackend(sess.user.id);
        touch(sess.user.id);
        return send(res, 200, { ready: true });
      }
      // Storage of the own environment: used (volume) + quota (optional) + free on the host.
      if (p === "/gw/env/storage" && m === "GET") {
        const st = await containers.storage(sess.user.id);
        const quotaGb = Number(process.env.GW_USER_QUOTA_GB || 0);
        return send(res, 200, {
          usedBytes: st.usedBytes,
          quotaBytes: quotaGb > 0 ? quotaGb * 1024 ** 3 : null,
          hostFreeBytes: await containers.hostFreeBytes(),
        });
      }
      // What the server still has in total (RAM, swap, load, disk) — for the resource pill. The user container knows only its own
      // quota, hence here at the host.
      if (p === "/gw/host" && m === "GET") {
        const host = await containers.hostResources();
        renewCookie(req, res);
        return send(res, 200, host);
      }

      // ── Admin (administration) ──
      // Every body carries EXACTLY its required fields (missing or foreign ⇒ 400, `null` is a statement); every response to a
      // change is the user in the list's shape. Between the "last admin" check and the write there is no await — two admins
      // demoting each other at the same time cannot both get through.
      if (p === "/gw/admin" || p.startsWith("/gw/admin/")) {
        if (sess.user.role !== "admin") return send(res, 403, { error: "admins only" });
        // The old page is replaced: whoever calls /gw/admin (bookmark, older app) lands in Settings → Administration.
        if (p === "/gw/admin" && m === "GET") { res.writeHead(302, { location: ADMINISTRATION_JUMP }); return res.end(); }
        if (p === "/gw/admin/administration" && m === "GET") {
          let view;
          try { view = await administrationView(sess.user.id); }
          catch (e) { return send(res, 502, { error: String(e?.message || e) }); }
          return send(res, 200, view);
        }
        // GET /gw/admin/users no longer exists: the list has ONE place (/gw/admin/administration); two places for the same list
        // drift apart.
        if (p === "/gw/admin/users" && m === "POST") {
          const body = await readBody(req);
          if (!stillAllowed(req, res)) return; // authorization AFTER the body, no await until the creation
          const pr = checkCreate(body);
          if (pr.error) return send(res, 400, { error: pr.error });
          let u;
          try {
            const { username, role, ...secret } = pr.values;
            const credential = await users.newCredential(secret);
            if (!stillAllowed(req, res)) return; // that waited
            u = users.createUser({ username, role, credential, provisional: true });
          }
          catch (e) { return send(res, 400, { error: String(e.message || e) }); }
          users.setResources(u.id, template(), null);
          writeDesired();
          return respondWithUser(res, 201, u.id, sess.user.id);
        }
        const userMatch = p.match(new RegExp(`^/gw/admin/users/([0-9a-f-]+)(?:/(password|resources|${CONTAINER_ACTIONS.join("|")}))?$`));
        if (userMatch) {
          const target = userMatch[1]; const sub = userMatch[2] || "";
          if (!users.getUser(target)) return send(res, 404, { error: "Unknown user" });
          if (sub === "" && m === "DELETE") {
            if (target === sess.user.id) return send(res, 400, { error: "own account cannot be deleted" });
            // A row its owner deleted is always purged — otherwise this delete would drop the mark and leave the volumes behind.
            const purge = url.searchParams.get("purge") === "1" || users.eraseRequested(target);
            const result = await eraseUser(target, { purge }); // the one teardown path (see eraseUser)
            if (result.error === "container") {
              return send(res, 500, { error: "The container could not be removed — the user stays locked; repeat the delete.", purged: false });
            }
            if (result.error === "volumes") {
              return send(res, 500, { error: "The data volumes could not be removed — the user stays locked; repeat the delete.", purged: false });
            }
            return send(res, 200, { ok: true, purged: purge });
          }
          if (sub === "" && m === "PATCH") {
            const body = await readBody(req);
            if (!stillAllowed(req, res, target)) return; // authorization and target AFTER the body, no await until the change
            const pr = checkPatch(body);
            if (pr.error) return send(res, 400, { error: pr.error });
            const w = pr.values;
            if ("role" in w) {
              if (w.role !== "admin" && lastAdmin(users.listUsers(), target)) {
                return send(res, 400, { error: "The last active admin cannot be demoted — make someone else an admin first." });
              }
              users.setRole(target, w.role);
            } else if (w.locked) {
              if (target === sess.user.id) return send(res, 400, { error: "own account cannot be locked" });
              if (lastAdmin(users.listUsers(), target)) return send(res, 400, { error: "The last active admin cannot be locked." });
              users.lockUser(target); // sessions drop at once; login and container start refuse
              unwatchBackend(target); // no notifications to a locked user's devices; the container itself keeps running
              closeStreams(target); // and whatever a session had already opened (tunnel, DevTools, SSE) drops now
              machines.changed(target); // its machines are stopped: the turns there end, in the container too
            } else {
              if (containers.teardownRunning(target)) return send(res, 409, { error: "This user's environment is currently being removed" });
              // The owner deleted this account: it only goes forward (the erasure is retried), never back to an active user.
              if (!users.unlockUser(target)) return send(res, 409, { error: "This user deleted their account — the deletion is pending and cannot be undone." });
            }
            return respondWithUser(res, 200, target, sess.user.id);
          }
          if (sub === "password" && m === "POST") {
            const body = await readBody(req);
            if (!stillAllowed(req, res, target)) return; // re-check
            const pr = checkPassword(body);
            if (pr.error) return send(res, 400, { error: pr.error });
            // Computing what is stored takes a moment, off the event loop — then once more: is the caller still an admin, the target there?
            let credential;
            try { credential = await users.newCredential(pr.values); }
            catch (e) { return send(res, 400, { error: String(e.message || e) }); }
            if (!stillAllowed(req, res, target)) return;
            users.resetPassword(target, credential, { provisional: target !== sess.user.id });
            closeStreams(target); // the reset ends the sessions — and with them whatever was open through them
            machines.changed(target); // stopped, and nothing allowed any more
            return send(res, 200, { ok: true });
          }
          if (sub === "resources" && m === "PUT") {
            const spec = containers.hostSpecs();
            const body = await readBody(req);
            if (!stillAllowed(req, res, target)) return; // re-check — and once more right before saving (below)
            const pr = checkResources(body, spec);
            if (pr.error) return send(res, 400, { error: pr.error });
            if (containers.teardownRunning(target)) return send(res, 409, { error: "This user's environment is currently being removed" });
            // Lowering RAM below consumption is a 409 with the number — only against a RUNNING container (a stopped one has no
            // working set) and only if the limit drops (raising kills nothing). If docker does not answer here, NOTHING is saved:
            // whether it lowers is then unknown, and unknown is not a yes.
            let prior;
            try { prior = await containers.situation(target); }
            catch (e) { return send(res, 502, { error: `Not saved — the container cannot be measured right now: ${e?.message || e}` }); }
            if (prior.state === "running" && lowersRam(pr.values, prior.hostConfig)) {
              const byKey = await containers.consumptionPerContainer();
              const consumptionBytes = byKey?.[prior.id]?.ramBytes ?? null;
              const reason = ramUnderConsumption(pr.values, consumptionBytes);
              if (reason) return send(res, 409, { error: reason, consumptionBytes });
            }
            // The measurement above waited (docker, cgroup) — authorization, target and teardown RIGHT before saving, with no await
            // in between. Without that a meanwhile demoted admin would keep writing, and a meanwhile deleted user would get an
            // orphaned row (users.setResources writes only for an existing user anyway).
            if (!stillAllowed(req, res, target)) return;
            if (containers.teardownRunning(target)) return send(res, 409, { error: "This user's environment is currently being removed" });
            // Save first, then apply: a start that applyResources awaits or that comes after already reads the new value. If applying
            // fails, the value stays saved — the row then shows "deviating", and the error message says so.
            if (!users.setResources(target, pr.values, sess.user.id)) return send(res, 404, { error: "Unknown user (deleted in the meantime)" });
            writeDesired();
            try { await containers.applyResources(target, pr.values); }
            catch (e) { return send(res, e?.status || 502, { error: `Saved, but not applied: ${e?.message || e}` }); }
            return respondWithUser(res, 200, target, sess.user.id);
          }
          if (CONTAINER_ACTIONS.includes(sub) && m === "POST") {
            if (sub === "stop") {
              unwatchBackend(target);
              await containers.stop(target);
              return respondWithUser(res, 200, target, sess.user.id);
            }
            // start · restart: a locked user gets no container (the same rule as ensureBackend, here in plain words).
            if (!users.isActive(target)) return send(res, 409, { error: "The user is locked — unlock first, then start." });
            if (containers.teardownRunning(target)) return send(res, 409, { error: "This user's environment is currently being removed" });
            try {
              if (sub === "restart") { unwatchBackend(target); await containers.restart(target); }
              await ensureBackend(target);
              touch(target);
            } catch (e) { return send(res, e?.status || 502, { error: String(e?.reason || e?.message || e) }); } // the admin gets docker's reason
            return respondWithUser(res, 200, target, sess.user.id);
          }
        }
        return send(res, 404, { error: "unknown admin endpoint" });
      }

      void uid;
      return send(res, 404, { error: "unknown gateway endpoint" });
    }

    // ── Backend API: authenticated → ensure container → pass through ──
    if (p.startsWith("/api/")) {
      // Liveness of the gateway itself — without login (and without waking a container).
      if (p === "/api/health" && m === "GET") return send(res, 200, { ok: true, gateway: true });
      if (isDevtoolsPath(p)) return send(res, 404, { error: "unknown gateway endpoint" });
      // What the gateway alone says to the container — a sign-in's value, which machines are connected — is not passed on (vault-grants.js).
      if (isGatewayOnly(req.url)) return send(res, 404, { error: "unknown endpoint", gateway: true });
      // /api/ingest/* is a path like any other: there is no delivery token any more, 401 without a session — and no B is woken.
      const sess = sessionOf(req);
      if (!sess) return send(res, 401, { error: "not signed in", gateway: true });
      const signedIn = () => sessionOf(req)?.user.id === sess.user.id;
      const ready = await ensureBackend(sess.user.id).catch((e) => { if (signedIn()) throw e; });
      // the session no longer holds after the wait (locked, deleted, new password) — then no stream that would stay open afterwards,
      // and that is the answer, even if the lock is also what ended the wait.
      if (!signedIn()) return send(res, 401, { error: "not signed in", gateway: true });
      connections.add(sessionTokenOf(req), res);
      deletedWorkspaces.request(sess.user.id, m, p);
      return proxyRequest(req, res, { port: ready.port, userId: sess.user.id, onActivity: () => touch(sess.user.id) });
    }

    // ── Static UI ──
    if (m !== "GET" && m !== "HEAD") return send(res, 405, { error: "method not allowed" });
    return serveStatic(res, p);
  } catch (e) {
    // An error with a status is written for the client (containers.js ensureRunning): 503 "busy" — B is running but not answering
    // right now, the client retries, nothing was replaced; 502 — the container could not be brought up, the reason is in the log.
    // 400 — a body that is no JSON (readBody). Any other throw stays 500.
    if (e?.status) return errorResponse(res, e.status, { error: String(e.message), ...(e.busy ? { busy: true } : {}), ...(e.status === 400 ? { code: "BODY" } : {}), gateway: true });
    return errorResponse(res, 500, { error: String(e?.message || e) });
  }
}

// No socket timeouts (SSE); generous header timeout.
server.requestTimeout = 0;
server.headersTimeout = 60_000;

// ── Port tunnel: pass the WebSocket upgrade on /api/tunnel through to the container ──
// The gateway speaks NO WebSocket protocol — it only checks the ticket (or cookie), writes the upgrade request to the container and,
// once that has answered 101, connects both TCP sockets (proxy.js bridgeUpgrade). Framing is settled between client (undici
// WebSocket) and backend (ws).
const tickets = tunnelTickets();
setInterval(() => tickets.sweep(), 30_000).unref();

// The error listener on the socket must attach FIRST, before any await (model: server/backend/electron/server/tunnel.js): a client
// reset during `await ensureBackend` (tab closed, dead spot, deliberate) would otherwise be an 'error' without a listener and end
// the gateway. After the wait an already destroyed socket is no longer connected.
server.on("upgrade", (req, socket, head) => {
  socket.on("error", () => { try { socket.destroy(); } catch {} });
  upgrade(req, socket, head).catch(() => { try { socket.destroy(); } catch {} });
});

async function upgrade(req, socket, head) {
  try {
    const url = requestUrl(req.url);
    if (!url) { socket.destroy(); return; }
    if (overHttp(req) || fromElsewhere(req)) { refuseUpgrade(socket, 403); return; }
    if (url.pathname === CHANNEL_PATH) {
      if (req.method !== "GET" || String(req.headers.upgrade).toLowerCase() !== "websocket") { refuseUpgrade(socket, 400); return; }
      await machines.channel(req, socket, url, head);
      return;
    }
    // Two WebSocket paths of a signed-in client: the port tunnel and the wire of the streamed browser (frames binary, input on the same socket). Both are
    // treated identically — the ends settle framing.
    if (url.pathname !== "/api/tunnel" && !/^\/api\/browsers\/[0-9a-f-]+\/stream$/.test(url.pathname)) { refuseUpgrade(socket, 404); return; }
    if (req.method !== "GET" || String(req.headers.upgrade).toLowerCase() !== "websocket") { refuseUpgrade(socket, 400); return; }
    // Auth: one-time ticket from the query or (browser clients) the session cookie.
    const session = tickets.take(url.searchParams.get("ticket")) ?? sessionTokenOf(req);
    const userId = users.getSession(session)?.user.id;
    if (!userId) { refuseUpgrade(socket, 401); return; }

    const signedIn = () => users.getSession(session)?.user.id === userId;
    const lookEnds = destroyWhenLeft(socket);
    const ready = await ensureBackend(userId).finally(lookEnds).catch((e) => { if (signedIn()) throw e; });
    if (socket.destroyed) return; // the client left during the wait
    // Signed out, locked, deleted or given a new password during the wait — then no tunnel. closeStreams saw only the sockets
    // already carried in that time; this one would otherwise have stayed open after the lock.
    if (!signedIn()) { refuseUpgrade(socket, 401); return; }
    touch(userId);
    connections.add(session, socket);
    const done = trackStream(userId, socket); // open tunnel = active (idle reaper); closable via closeStreams

    socket.on("close", () => { done(); touch(userId); });

    const up = net.connect({ host: "127.0.0.1", port: ready.port });
    up.setNoDelay(true);
    socket.setNoDelay?.(true);
    socket.setTimeout?.(0);
    socket.setKeepAlive?.(true, 30_000);
    bridgeUpgrade(up, socket, { head });
    up.write(upgradeRequest(req, url, ready.port));
  } catch {
    try { socket.destroy(); } catch {}
  }
}

// ── Schedule wakeup ───────────────────────────────────────────────────────────────────────────────
// A scheduled job in the backend (Coding → Scheduled) fires only if the container runs. The gateway therefore asks, every minute,
// each RUNNING container for its earliest occurrence under containers.SCHEDULED_OCCURRENCE_PATH and remembers it per user; a
// SLEEPING container it starts two minutes before the remembered occurrence. The idle reaper (below) leaves containers with an
// occurrence in the next ten minutes alone. (In operation the reaper is off — GW_IDLE_STOP_MIN not set — and a container runs
// through; the wakeup is the precaution for the day that no longer holds.) Which to start, and what a failed start means for the
// occurrence: schedule-wakeup.js.
const wakeUp = scheduleWakeup({ occurrences: users.listScheduleTermine, drop: (userId) => users.setScheduleOccurrence(userId, 0), mayStart: users.isActive, start: ensureBackend });
const REAPER_GRACE_PERIOD_MS = 10 * 60_000;
// The containers are asked CONCURRENTLY, each question with total deadline and cap (containers.nextScheduleOccurrence) — asked in
// sequence and with an idle deadline a trickling backend never triggers, a single tenant would hold the wakeup of all others. And
// a tick that is still running is not started a second time.
let wakeupRunning = false;
// Knob GW_TICK_MS (ms, integer > 0, at most the timer limit 2^31 − 1), read once here: the period of this tick, default 60 s. Only
// the tests set it — short to see the tick retry an erasure, very long to see the start do it alone.
const TICK_MS = (() => {
  const raw = process.env.GW_TICK_MS;
  const n = raw === undefined || raw === "" ? NaN : Number(raw);
  return Number.isInteger(n) && n > 0 && n <= 2 ** 31 - 1 ? n : 60_000;
})();
setInterval(async () => {
  guarded(() => vaultKey.state());
  retryErasures(); // self-deletions whose teardown failed (each runs on its own; one at a time per user)
  if (wakeupRunning) return;
  wakeupRunning = true;
  try {
    const running = new Set((await containers.listAll()).filter((c) => c.userId && c.state === "running").map((c) => c.userId));
    await subscribe(running); // after a deploy, a crash, a restart of the host or an unlock nobody has to open cbase first
    machines.remind(running);
    const termine = await Promise.all([...running].map(async (uid) => [uid, await containers.nextScheduleOccurrence(uid)]));
    for (const [uid, nextAt] of termine) if (nextAt !== null) users.setScheduleOccurrence(uid, nextAt);
    wakeUp(running);
  } catch (e) { console.error("[gateway] Schedule wakeup:", e?.message || e); }
  finally { wakeupRunning = false; }
}, TICK_MS).unref();

// ── Idle reaper: put containers without open streams and without activity to sleep ──
// Wrapped in try — a rejection (docker, DB) in the tick would end the gateway; and guarded against a second tick while the first
// still waits on `busy` (every question has a total deadline).
if (IDLE_STOP_MIN > 0) {
  let reaperRunning = false;
  setInterval(async () => {
    if (reaperRunning) return;
    reaperRunning = true;
    try {
      for (const c of await containers.listAll()) {
        if (c.state !== "running" || !c.userId) continue;
        // A scheduled occurrence soon: leave it — a stop now would mean stop and start within minutes.
        const occurrence = users.getScheduleOccurrence(c.userId);
        if (occurrence && occurrence - Date.now() < REAPER_GRACE_PERIOD_MS) continue;
        if (activeStreams(c.userId) > 0) continue;
        const { startedAt } = await containers.status(c.userId);
        const idleMs = Date.now() - containers.idleSince({ lastActivity: lastActivity.get(c.userId), gatewayStart: GATEWAY_START, startedAt });
        if (idleMs > IDLE_STOP_MIN * 60_000) {
          // Run-aware: NEVER put a container with an active chat/scan to sleep (otherwise the run dies). The backend reports its
          // busy status via /api/runs/active.
          if (await containers.busy(c.userId)) continue;
          console.log(`[gateway] Idle stop for ${c.userId} (inactive for ${Math.round(idleMs / 60000)} min)`);
          unwatchBackend(c.userId);
          await containers.idleStop(c.userId);
        }
      }
    } catch (e) { console.error("[gateway] Idle-Reaper:", e?.message || e); }
    finally { reaperRunning = false; }
  }, 60_000).unref();
}

server.listen(PORT, HOST, () => {
  console.log(`[gateway] cbase gateway v${VERSION} on http://${HOST}:${PORT}`);
  for (const line of startupWarnings(process.env)) console.warn(line);
  reportKey();
  console.log(`[gateway] Web UI: ${WEB_DIR}${fs.existsSync(path.join(WEB_DIR, "index.html")) ? "" : "  (WARNING: no index.html — build web/ first!)"}`);
  announceSetupToken();
  retryErasures({ atStart: true }); // self-deletions a restart interrupted or whose teardown failed
  console.log(`[gateway] Data: ${DATA_DIR} · Image: ${process.env.GW_IMAGE || "cbase-backend"} · Idle stop: ${IDLE_STOP_MIN > 0 ? IDLE_STOP_MIN + " min" : "off"}`);
  const push = pushConfiguration();
  console.log(`[gateway] APNs: sandbox ${push.sandbox ? "ready" : "off"} · production ${push.production ? "ready" : "off"} · topic ${push.topic}`);
  // Measure cbase's share of the server once up front (cbase-share.js): this kicks off `docker system df` (≈ 7 s) and lays the CPU
  // base measurement — the first pill after a gateway restart gets disk and cores instead of `null` until its next tick.
  containers.cbaseMeter.measure().catch(() => {});
  // The resources per user: initial fill (once, from what the containers carry NOW) and the imprint for the deploy — written at
  // EVERY start, even if there was nothing to add (the file is the operator's status check's comparison). Then every deviating container is
  // aligned to its stored value — the line below comes only afterwards (the tests' harness waits for it), and an error in the
  // alignment does not hold it up.
  supplementMissingRows().then(async (fresh) => {
    writeDesired();
    let aligned = 0;
    try { aligned = await sameLimitsFrom({ except: fresh }); }
    catch (e) { console.error("[gateway] Limits alignment:", e?.message || e); }
    console.log(`[gateway] Resources: ${fresh.length} users taken over from the existing state, ${aligned} containers aligned to the stored value, desired state in ${path.join(DATA_DIR, "resources-desired.json")}`);
  }).catch((e) => console.error("[gateway] Resources initial fill:", e?.message || e));
  containers.removeTrialLeftovers().then((names) => {
    if (names.length) console.log(`[gateway] Trial containers left behind removed: ${names.join(", ")}`);
  });
  // After a gateway restart user containers keep running thanks to unless-stopped. Re-subscribe to their event streams at once, not
  // at the next app call.
  containers.listAll().then((list) => subscribe(list.filter((c) => c.userId && c.state === "running").map((c) => c.userId)))
    .catch((e) => console.error("[gateway] Event streams:", e?.message || e));
});
