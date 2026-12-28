// The vault on this Mac: what its window can ask for (`call`), and everything that holds a key. Runs in Electron's main process but
// knows no Electron: network, file dialog, helper, memory and clock come from window.js, so client/test/vault-desk.test.mjs drives it
// against the real gateway. The page gets metadata, and a value only when a person asked to see it; the server's page gets nothing.
//
// Where secrets end:
//   · the vault key is ONE buffer (`vaultKey`). `lock` overwrites it: at the end of an approval, after OPEN_MS by the clock, when the screen locks or
//     the Mac sleeps, and when the window closes. Whoever needs it calls `key()` right where it is used and never across an `await`:
//     after a lock that throws, instead of going on with an overwritten key.
//   · keys from a password and from the Secure Enclave are overwritten where they were used.
//   · everything a page asks for carries the account it was drawn for (`userId`): another one that signed in meanwhile, here or in the main
//     window, gets nothing of it (OTHER_USER).
//   · values typed for a website without an entry (`typed`) are dropped after they were saved or refused, after TYPED_MS, when somebody else signs in, on close.
//   · strings cannot be overwritten in JavaScript: a password a person typed is gone when the garbage collector takes it.
import crypto from "node:crypto";
import os from "node:os";
import { domainToUnicode } from "node:url";
import { KDF, LIMITS, REQUEST_ID_FORM, VAULT_HEADER } from "./sheet.js";
import { detailOf, entryView, isId, line, logView, noFormOf, openedView, outcomeOf, placesView, plain, scopesForm, userView, vaultView, wordsOf } from "./answers.js";
import {
  agreeOnce, deviceWayKey, kdfAllowed, knownKey, newVaultKey, openEntry, openWrap, passwordKeys, sealEntry, sealFill, sealWrap, totpCode, unb64, validPublicKey, vaultAuthOf,
} from "./crypto.js";
import { csvOf, fillValue, isOrigin, isReadableOnTheWay, isSiteReadable, mayStand, parseTotp, siteOf, switched } from "./entry.js";
import { DE } from "./i18n-de.js";
import { candidatesAt } from "../autofill/rules.js";
import { createAside } from "./aside.js";
import { createForms } from "./forms.js";
import { createImports } from "./imports.js";
import { setback, signInName, writePrivate } from "./memory.js";
import { hostParts, passwordFault, suggestion } from "./password.js";
import { createSignIns } from "./signins.js";
import { suggestPassword, suggests } from "./suggest.js";

export const OPEN_MS = 2 * 60_000;
export const TYPED_MS = 10 * 60_000;
const ASK_AGAIN_MS = 2_000;
/** A grant lives 90 s from the server's opening; the answer took a moment to get here. */
const GRANT_MS = 80_000;
/** The level of the HTTP API this app speaks (VERSIONING.md, "API level"), named in every request (window.js). */
export const API_LEVEL = 3;
/** Shortest password of an account without a vault, as everywhere in cbase. */
const PASSWORD_MIN = 8;

class Refusal extends Error { constructor(code, more = {}) { super(code); this.code = code; this.more = more; } }
const refuse = (code, more) => { throw new Refusal(code, more); };
const requestForm = new RegExp(REQUEST_ID_FORM);
const noteForm = (v) => typeof v === "string" && v.length <= LIMITS.note && v.isWellFormed() && !/[^\P{Cc}\t\r\n]/u.test(v);
const asName = (text) => [...String(text ?? "").replace(/\p{Cc}/gu, "").trim()].slice(0, 40).join("");
/** What the helper says when it did not work, as a code of this file. */
const TOUCH = { cancelled: "CANCELLED", locked: "TOUCH_LOCKED", failed: "CANCELLED", gone: "FINGERS" };

/** `server`: the address this window belongs to (URL). `request(method, path, body, headers)` answers `{ status, json }`, status 0 =
 *  unreachable. `emit(event, data)` tells the page. `later`/`stop` are timers, `saveFile()` asks where to (null = cancelled), `accountGone()` hears that the
 *  account was deleted here. `openFile`, `openSettings`, `reader`: imports.js. `kept`: signins.js. `job()`: forms.js.
 *  `computerName()`: what this Mac is called in its settings; without one the name of its network stands in the list of devices. */
export function createVault({ server, request, memory, helper, clipboard, emit, saveFile, openFile = async () => null, openSettings = () => {}, reader = null, kept = null, job = () => null, computerName = async () => null, accountGone = () => {}, lang = () => "en", now = Date.now, later = setTimeout, stop = clearTimeout }) {
  const host = server.hostname;
  let closed = false, mac = null;
  const macName = () => (mac ??= Promise.resolve().then(computerName).catch(() => null).then((name) => asName(name) || asName(os.hostname().replace(/\.local$/, "")) || "Mac"));
  let user = null; // of /gw/info
  let view = null; // the last answer of GET /gw/vault, kept up to date by our own writes
  let trouble = null; // memory.js setback, and `older` here
  let trusted = null; // the last state nothing was odd about, our own writes included: a later one has to follow on it
  let foreign = null; // id of a wrap that opened to another key than the one this Mac knows: the vault it belongs to is another one
  let vaultKey = null, vaultKeyGen = null, openSince = 0, lockTimer = null;
  // Screen locks and cancelled prompts so far, and how many there were when the running action was asked for.
  let locks = 0, cancels = 0, begun = { locks: 0, cancels: 0, owner: null }; // `owner`: whose screen asks; null = whoever is signed in
  const earlier = new Map(); // "id rev accessRev" → an entry as it stood before another device changed it: what the merge in `write` compares with
  let unsure = null; // `{ id, cipher }` of a write whose answer was lost
  let waiting = null; // the sign-in an agent asks for
  // Values for a website without an entry, until they are saved or dropped. By request: one sign-in says nothing about the values of another.
  const typed = new Map();
  let seen = null; // the user id of the last account, also after its session ended

  const say = (text, params = {}) => (lang() === "de" ? DE[text] ?? text : text).replace(/\{(\w+)\}/g, (m, k) => params[k] ?? m);

  // ── The key ──
  const key = () => { if (vaultKey && now() - openSince >= OPEN_MS) lock("time"); return vaultKey ?? refuse("LOCKED"); };
  /** Deadlines go by the clock: while the Mac sleeps no timer runs. */
  function wake() {
    if (vaultKey && now() - openSince >= OPEN_MS) lock("time");
    for (const x of [...typed.values()]) if (now() - x.at >= TYPED_MS) overdue(x.requestId);
    imports.wake();
    signins.wake();
  }
  /** Somebody or something shut the vault from outside: an answer to a question that still stands opens nothing any more. */
  const shut = (why) => { locks++; lock(why); };
  function lock(why) {
    if (why === "screen") { locks++; helper.stop(); } // the prompt goes too
    if (!vaultKey) return;
    vaultKey.fill(0);
    vaultKey = null;
    stop(lockTimer);
    emit("locked", { why });
  }
  /** The answer belongs to the question it was given to: cancelled or locked meanwhile, it opens nothing. */
  const stillAsked = () => begun.locks === locks && begun.cancels === cancels;
  function keep(k, keyGen = view.keyGen) {
    if (closed) { k.fill(0); refuse("CANCELLED"); }
    if (!stillAsked()) { k.fill(0); return; }
    if (vaultKey) { vaultKey.fill(0); stop(lockTimer); }
    vaultKey = k;
    vaultKeyGen = keyGen;
    openSince = now();
    lockTimer = later(() => lock("time"), OPEN_MS);
    lockTimer?.unref?.();
  }

  // ── The server ──
  async function ask(method, path, body, { open = false, wrong = null } = {}) {
    if (closed) refuse("CANCELLED");
    const r = await request(method, path, body, open ? { [VAULT_HEADER]: vaultAuthOf(key()) } : {});
    if (closed) refuse("CANCELLED");
    if (r.status >= 200 && r.status < 300 && plain(r.json)) return r.json;
    // Unknown is no refusal: a page of something in between, or an answer nobody can read, says nothing about whether it was carried out.
    const code = typeof r.json?.code === "string" ? r.json.code : r.status === 429 ? "BRAKE" : null; // before 0.16 without a code
    if (r.status === 0 || (!code && r.status >= 500) || (r.status < 300 && method !== "GET")) refuse("OFFLINE");
    if (r.status === 401) refuse(wrong ?? "SIGNED_OUT");
    if (code === "VAULT_LOCKED") { lock("server"); refuse("KEY_GEN"); } // we did send the header: the vault has another key by now
    refuse(code ?? (r.status === 404 ? "OLD_SERVER" : "SERVER"), code === "NO_FORM" ? noFormOf(r.json) : {});
  }
  const noted = (change) => {
    const known = memory.account(host, view.userId) ?? {};
    if (Object.entries(change).some(([k, v]) => known?.[k] !== v)) memory.note(host, view.userId, change);
  };
  const reached = (revision) => { if (Number.isInteger(revision) && revision > view.revision) { view.revision = revision; noted({ revision }); } };

  /** The server names the oldest level it still serves. Below it nothing is asked for and nothing typed: the answers would be read wrongly. */
  const served = (info) => { const oldest = info?.api?.oldest; if (Number.isSafeInteger(oldest) && oldest > API_LEVEL) { lock("server"); refuse("OLD_APP"); } };
  async function load() {
    const info = await ask("GET", "/gw/info");
    if (!info.gateway) refuse("OLD_SERVER");
    served(info);
    if (!info.authenticated) { lock("user"); user = view = null; refuse("SIGNED_OUT", { setup: !!info.setup }); }
    const account = userView(info.user) ?? refuse("SERVER"), last = memory.last(host);
    // Nothing is looked up under a name nobody signed in with here: whoever took this Mac for a new device by it would get what a new one gives.
    if (last !== null && signInName(account.username) !== last) {
      lock("user");
      user = view = null;
      refuse(begun.owner === null ? "OTHER_NAME" : "OTHER_USER", { name: last });
    }
    const state = vaultView(await ask("GET", "/gw/vault")) ?? refuse("SERVER");
    if (seen !== null && seen !== state.userId) lock("user");
    // Two answers, and the first one knows no id: where either is new, the name is asked for once more, so that it belongs to this vault.
    if (seen !== state.userId || user?.username !== account.username) await still(account.username);
    if (seen !== state.userId) earlier.clear();
    // Another device made a new key: with the old one nothing here can be read.
    if (vaultKey && state.exists && state.keyGen !== vaultKeyGen) lock("server");
    if (seen === state.userId) for (const e of view?.entries ?? []) if (!state.entries.some((x) => x.id === e.id && x.rev === e.rev && x.accessRev === e.accessRev)) remember(e);
    seen = state.userId;
    user = account;
    view = state;
    if (begun.owner === null) {
      // The window turns to whoever is signed in now: nothing of another account goes on.
      for (const x of [...typed.values()]) if (x.userId !== view.userId) dropTyped(x.requestId);
      if (waiting && waiting.userId !== view.userId) waiting = null;
    }
    // The id is the server's word. Another one for a name that had a vault here is another vault, or none any more.
    const owner = memory.owner(host, user.username), strange = owner !== null && owner !== view.userId && !!memory.account(host, owner)?.epoch;
    trouble = strange ? (view.exists ? "epoch" : "gone") : setback(memory.account(host, view.userId), view) ?? (older() ? "older" : null) ?? (foreign !== null && [view.password, ...view.wraps].some((w) => w?.id === foreign) ? "epoch" : null);
    if (!trouble) {
      trusted = view;
      if (last === null) memory.signedIn(host, user.username); // signed in before this Mac kept the name
      if (owner !== view.userId) memory.belongs(host, user.username, view.userId);
    }
    if (trouble) lock("trouble");
    else if (view.exists) {
      noted({ epoch: view.epoch, keyGen: view.keyGen, revision: view.revision });
      ended();
    }
    ours();
    return view;
  }
  /** The state as a whole says it is new, and one login in it went back, or is gone although nothing was written since. */
  const older = () => trusted !== null && trusted !== view && trusted.exists && trusted.userId === view.userId && trusted.epoch === view.epoch && trusted.entries.some((e) => {
    const x = view.entries.find((y) => y.id === e.id);
    return x ? x.rev < e.rev || x.accessRev < e.accessRev : view.revision <= trusted.revision;
  });
  /** The screen that asks was drawn for the account that is signed in. */
  const ours = () => { if (begun.owner !== null && view.userId !== begun.owner) refuse("OTHER_USER"); };
  /** For answers that carry no account themselves: whether `name` is still signed in after one arrived. */
  async function still(name) {
    const info = await ask("GET", "/gw/info");
    if (!info.authenticated) refuse("SIGNED_OUT");
    if (userView(info.user)?.username !== name) refuse("OTHER_USER");
  }
  /** Runs an answer to an agent. Under another account its request is "not there": then the state is loaded, which says so. */
  const mineOr = async (run) => { try { return await run(); } catch (e) { if (["NOT_FOUND", "REQUEST_GONE"].includes(e.code)) await load(); throw e; } };
  /** Runs a change. Where the server says that something else stands there by now, the state is loaded, and the refusal carries it. */
  async function changing(run) {
    try { return await run(); } catch (e) {
      if (!["REV", "NOT_FOUND", "NO_VAULT", "VAULT_EXISTS", "VAULT_REWRAP"].includes(e.code)) throw e;
      await load();
      refuse(e.code, { ...e.more, state: await shown() });
    }
  }
  /** A change went out, no answer came, and the state cannot be read either: only then nobody knows. */
  const nobodyKnows = (e) => { throw e.code === "OFFLINE" ? new Refusal("UNKNOWN") : e; };
  /** A change whose answer was lost: carried out when the state says so (`holds`). `null` then, else the failure. */
  const landed = (run, holds) => changing(run).catch(async (e) => {
    if (e.code !== "OFFLINE") throw e;
    await load().catch(nobodyKnows);
    if (!holds()) throw e;
    return null;
  });
  /** Somebody is signed in, and nothing about the server's state waits for a word of the person. */
  function sound() {
    if (!view) refuse("SIGNED_OUT");
    if (trouble) refuse("TROUBLE", { trouble });
  }
  /** Before anything opens or changes the vault: the same, and it is there. */
  function settled() {
    sound();
    if (!view.exists) refuse("NO_VAULT");
  }
  /** Before a key that was opened is used: under the same epoch and key generation it has to be the key this Mac knows. Another one is a vault the
   *  server made up around the numbers of the former one, and is told like any vault that was set up anew. */
  function recognised(k, wrapId) {
    const { known = null } = memory.account(host, view.userId) ?? {}, print = knownKey(k);
    if (known?.keyGen !== view.keyGen) { memory.note(host, view.userId, { known: { keyGen: view.keyGen, print } }); return; }
    if (known.print === print) return;
    k.fill(0);
    foreign = wrapId;
    trouble = "epoch";
    lock("trouble");
    refuse("TROUBLE", { trouble });
  }
  const way = () => (view ? memory.account(host, view.userId)?.way ?? null : null);
  // The standing permissions a person switched on here. The server's word is not enough to send it readable values with the next edit.
  const permitted = () => memory.account(host, view.userId)?.standing ?? {};
  function permit(id, withCode) {
    const { [id]: _former, ...others } = permitted();
    memory.note(host, view.userId, { standing: withCode === null ? others : { ...others, [id]: withCode } });
  }

  /** What this Mac remembers of a permission ends as soon as the server shows it off, and so does the part for the code. Claimed again later,
   *  it is one that nobody gave here. */
  function ended() {
    const kept = permitted(), still = Object.fromEntries(Object.entries(kept).flatMap(([id, withCode]) => {
      const e = view.entries.find((x) => x.id === id);
      return e?.standing ? [[id, withCode && !!e.standingTotp]] : [];
    }));
    if (JSON.stringify(still) !== JSON.stringify(kept)) memory.note(host, view.userId, { standing: still });
  }

  // ── The password ──
  /** How this account signs in. A server that wants the readable password although this Mac knows better gets nothing. */
  async function signInData(username) {
    const r = await request("POST", "/gw/login/start", { username });
    if (r.status === 0) refuse("OFFLINE");
    if (r.status >= 500 && typeof r.json?.code !== "string") refuse("OFFLINE");
    const old = r.status === 404 || (r.status === 401 && r.json?.gateway === true);
    if (!old && (r.status !== 200 || !plain(r.json))) refuse(r.json?.code ?? "SERVER");
    if (old || r.json.scheme === KDF.legacy) {
      if (memory.knows(host, username)) refuse("DOWNGRADE");
      return { readable: true, old };
    }
    if (r.json.scheme !== KDF.scheme || !kdfAllowed(r.json)) refuse("KDF");
    return { readable: false, salt: r.json.salt, iterations: r.json.iterations };
  }
  /** The sign-in itself, with what signInData said. The session goes to the cookies of the app, so the main window has it, too. */
  async function enter(username, password, how, wrong = "WRONG") {
    let body = { username, password };
    if (!how.old) {
      const { kek, ...credential } = await passwordKeys(password, how.readable ? undefined : how);
      kek.fill(0);
      body = { username, deviceId: memory.deviceId(), ...(how.readable ? { password, upgrade: credential } : { proof: credential.proof }) };
    }
    const r = await ask("POST", "/gw/login", body, { wrong });
    if (typeof r.user?.username !== "string" || signInName(r.user.username) !== signInName(username)) {
      // The session stands already, and the main window would take its account over as soon as this one is closed.
      await request("POST", "/gw/logout", {});
      refuse("OTHER_NAME", { name: signInName(username) });
    }
    memory.signedIn(host, username);
    if (!how.readable || r.upgraded === true) memory.learn(host, username);
    return r;
  }
  /** The keys of the present password. A session from before 0.16 is still good while its account signs in with the readable password: it signs
   *  in once more with the password just typed, which moves it to the proof. Never where proofs are known to be taken: by this Mac, for any
   *  account of the server, or by the vault, which only an account with a proof can have. */
  async function currentKeys(password) {
    let how = await signInData(user.username);
    if (how.readable) {
      if (how.old || view.exists || memory.takesProofs(host)) refuse("SIGN_IN_AGAIN");
      await enter(user.username, password, how, "PROOF");
      how = await signInData(user.username);
      if (how.readable) refuse("SIGN_IN_AGAIN");
    }
    return passwordKeys(password, how);
  }
  const names = () => [user?.username ?? "", ...hostParts(server.hostname)];
  function acceptable(password, strict) {
    if (!line(password, LIMITS.password)) refuse("RULE", { fault: "form" });
    const fault = strict ? passwordFault(password, names()) : [...password].length < PASSWORD_MIN ? "minimum" : null;
    if (fault) refuse("RULE", { fault });
  }
  /** The vault key is wrapped for no password that is easy to guess, whatever the server let the person choose while it hid the vault. */
  const strong = (password) => { if (typeof password !== "string" || passwordFault(password, names())) refuse("TOO_WEAK"); };
  async function openByPassword(password) {
    const { password: p } = view;
    if (!["current", "former"].includes(p.state)) refuse("NO_PASSWORD_WAY");
    if (!kdfAllowed(p)) refuse("KDF");
    const keys = await passwordKeys(password, p);
    const wrap = await ask("POST", "/gw/vault/password-wrap", { proof: keys.proof });
    const k = wrap.keyGen === view.keyGen ? openWrap(keys.kek, wrap.cipher, { kind: "password", userId: view.userId, wrapId: wrap.id, keyGen: wrap.keyGen }) : null;
    keys.kek.fill(0);
    if (!k) refuse("UNREADABLE");
    recognised(k, p.id);
    keep(k);
  }
  /** The vault key wrapped for a password, in the form a body carries. No `await` in here: the key is in use. */
  function wrapFor(kek, k = key(), keyGen = view.keyGen) {
    const id = crypto.randomUUID();
    return { id, cipher: sealWrap(kek, k, { kind: "password", userId: view.userId, wrapId: id, keyGen }) };
  }
  /** `carry`: the vault opens with the new password too, for which it has to be open. */
  async function newPassword(current, password, carry = view.exists) {
    if (password.normalize("NFKC") === current.normalize("NFKC")) refuse("SAME");
    const former = await currentKeys(current), next = await passwordKeys(password);
    const change = { currentProof: former.proof, proof: next.proof, salt: next.salt, iterations: next.iterations, deviceId: memory.deviceId() };
    former.kek.fill(0);
    try {
      if (carry) change.vaultWrap = wrapFor(next.kek);
      await ask("POST", "/gw/account/password", change, { open: carry });
    } catch (e) {
      // No answer: the salt of the sign-in says which password holds. It is asked for without a session, which may have ended with the change.
      const how = e.code === "OFFLINE" ? await signInData(user.username).catch(() => null) : false;
      if (how && how.salt === next.salt) return next;
      next.kek.fill(0);
      if (how === null) refuse("UNSURE");
      throw e;
    }
    return next;
  }

  /** After a deletion without an answer: whether the account is gone. Where it is still there, this signs in again. */
  async function gone(username, password) {
    const info = await ask("GET", "/gw/info");
    if (info.authenticated !== false || info.setup === true) return info.setup === true; // set up anew: that was the last account
    return enter(username, password, await signInData(username)).then(() => false, (e) => { if (e.code !== "WRONG") throw e; return true; });
  }

  // ── Touch ID ──
  async function agreed({ blob, publicKey }, reason) {
    if (!stillAsked()) refuse("CANCELLED"); // called off before the prompt came up
    const r = await helper.agree({ blob, publicKey, reason });
    const secret = unb64(r.secret, 32);
    return secret ?? refuse(TOUCH[r.error] ?? "TOUCH_OFF");
  }
  async function openByTouch(reason) {
    const mine = way();
    if (!mine) refuse("TOUCH_OFF");
    const wrap = view.wraps.find((w) => w.id === mine.wrapId && w.kind === "device" && w.keyGen === view.keyGen);
    // Taken out on another device, or the vault got a new key: this way in is over, the password makes a new one.
    const over = (code) => { memory.note(host, view.userId, { way: null }); refuse(code); };
    if (!wrap) over("REMOVED");
    let secret;
    try { secret = await agreed(mine, reason); } catch (e) { if (e.code === "FINGERS") over("FINGERS"); throw e; }
    const wayKey = deviceWayKey(secret);
    const k = openWrap(wayKey, wrap.cipher, { kind: "device", userId: view.userId, wrapId: wrap.id, keyGen: wrap.keyGen });
    for (const x of [secret, wayKey]) x.fill(0);
    if (!k) over("REMOVED");
    recognised(k, wrap.id);
    keep(k);
    await ask("POST", `/gw/vault/wraps/${wrap.id}/used`, {}, { open: true });
  }
  /** Opens the vault anew: with the password if one was typed, else with Touch ID. */
  async function open(password, reason) {
    await load();
    settled();
    if (typeof password === "string" && password) await openByPassword(password); else await openByTouch(reason);
    if (!stillAsked()) refuse(begun.locks === locks ? "CANCELLED" : "LOCKED");
  }

  // ── Entries ──
  const entryOf = (id) => (view ?? refuse("SIGNED_OUT")).entries.find((e) => e.id === id) ?? refuse("NOT_FOUND");
  const boundOf = (e) => ({ userId: view.userId, entryId: e.id, keyGen: e.keyGen, rev: e.rev, sites: e.sites, username: e.username });
  const secretOf = (e) => openEntry(key(), e.cipher, boundOf(e)) ?? refuse("UNREADABLE", { id: e.id });
  const remember = (e) => earlier.set(`${e.id} ${e.rev} ${e.accessRev}`, e);
  /** Books an answer under the entry that was asked for: `id`, the revision this change leads to, and what else has to stand there now. Another
   *  one is no answer: nothing of it is taken over, and the state says what became of the change. */
  function took(answer, revision, { id, rev, holds }) {
    const entry = entryView(answer), former = view.entries.find((e) => e.id === id);
    if (!entry || entry.id !== id || entry.rev !== rev || entry.keyGen !== view.keyGen || entry.accessRev < (former?.accessRev ?? 1) || !holds(entry)) refuse("OFFLINE");
    if (former) remember(former);
    view.entries = [...view.entries.filter((e) => e.id !== entry.id), entry];
    ended();
    reached(revision);
  }
  function sitesFrom(list) {
    if (!Array.isArray(list)) refuse("BODY");
    const sites = [...new Set(list.map((s) => String(s).trim()).filter(Boolean).map((s) => siteOf(s) ?? refuse("SITE", { site: s })))].sort();
    if (!sites.length) refuse("SITE", { site: "" });
    if (sites.length > LIMITS.sites) refuse("TOO_MANY", { limit: LIMITS.sites });
    return sites;
  }
  /** Whether a write whose answer was lost has arrived: the entry stands there with the very ciphertext that was sent. */
  const arrived = () => view.entries.find((e) => e.id === unsure?.id && e.cipher === unsure.cipher) ?? null;
  const placesOf = (scopes) => scopes.map(({ kind, id }) => ({ kind, id })).sort((a, b) => (`${a.kind} ${a.id}` < `${b.kind} ${b.id}` ? -1 : 1));
  /** What a person can change in a login, as it stands. `s`: its opened secret, `null` where nobody can read it any more. */
  const fieldsOf = (e, s) => ({ scopes: placesOf(e.scopes), sites: e.sites, username: e.username, password: s?.password, note: s?.note, totp: s ? s.totp ?? "" : undefined });
  const alike = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  /** Writes an entry. What a person did not touch arrives as null and is taken from the entry as it is now. `rev`: the one the form stands on.
   *  Where another device wrote since, the two are put together field by field; what both changed is asked about (REV with `clash`), and the
   *  answer comes as `over`, the fields in which the person's own value counts, for exactly the version `seen`. Places and permission change without
   *  a new `rev`: `accessRev` counts them, and it is the one the form stands on too. A write that names an older one is refused, so that nothing
   *  taken away elsewhere comes back. `id` of a new one (`rev` 0) is made when its form opens and stays the same over every attempt. `standing`: the person's answer to STANDING, "keep", "keep-code" (with the
   *  one-time code) or "drop". */
  async function write(asked, attempts = 3) {
    const { id, rev: base = 0, accessRev = null, sites: named = null, username = null, password = null, note = null, totp = null, scopes: allowed = null, standing = null, over = [], seen: read = null } = asked;
    settled();
    key();
    if (!isId(id) || (base > 0 && !(accessRev >= 1))) refuse("BODY");
    if ((username !== null && !line(username, LIMITS.username)) || (allowed !== null && !scopesForm(allowed))) refuse("BODY");
    const given = { scopes: allowed && placesOf(allowed), sites: named && sitesFrom(named), username, password, note, totp: totp === null ? null : totp.trim() ? parseTotp(totp) ?? refuse("TOTP") : "" };
    let rev = base, access = accessRev;
    // With a standing permission this write carries the password in readable form: the server would refuse an outdated one only after it has
    // read it. So the state is asked for first; the permission may be off by now.
    if (unsure?.id === id || view.entries.some((e) => e.id === id && e.standing)) {
      await load();
      if (!view.exists) refuse("NO_VAULT", { state: await shown() });
      settled();
    }
    if (unsure?.id === id) {
      const ours = arrived(); // our own write: what is typed now goes on from there
      if (ours) ({ rev, accessRev: access } = ours);
      unsure = null;
    }
    const from = { rev, accessRev: access };
    let endedElsewhere = false; // the form showed a standing permission that is off by now: the person hears of it
    const old = view.entries.find((e) => e.id === id) ?? null, former = old ? secretOf(old) : { password: "", note: "", totp: null };
    if (!old && (rev !== 0 || !given.sites || username === null || !allowed)) refuse(rev ? "REV" : "BODY", { other: null, state: await shown() });
    if (old && (rev !== old.rev || access !== old.accessRev)) {
      const exact = earlier.get(`${id} ${rev} ${access}`), at = exact ?? (rev === old.rev ? old : [...earlier.values()].find((e) => e.id === id && e.rev === rev));
      const before = at ? { ...fieldsOf(at, openEntry(key(), at.cipher, boundOf(at))), ...(exact ? {} : { scopes: undefined }) } : {}, there = fieldsOf(old, former);
      const clash = Object.keys(given).filter((f) => {
        if (given[f] === null || alike(given[f], there[f])) return false;
        if (before[f] !== undefined && alike(given[f], before[f])) { given[f] = null; return false; } // put back: no change
        if (before[f] !== undefined && alike(before[f], there[f])) return false;
        return !(read?.rev === old.rev && read.accessRev === old.accessRev && Array.isArray(over) && over.includes(f));
      });
      endedElsewhere = !!at?.standing && !old.standing;
      const state = clash.length ? await shown() : null;
      key(); // locked meanwhile: the note of the other version stays in
      if (clash.length) refuse("REV", { clash, permissionEnded: endedElsewhere, other: { id, rev: old.rev, accessRev: old.accessRev, sites: old.sites, username: old.username, note: clash.includes("note") ? former.note : "" }, state });
      rev = old.rev;
    }
    const sites = given.sites ?? old.sites, name = given.username ?? old.username, scopes = given.scopes ?? old.scopes;
    const secret = { password: given.password ?? former.password, note: given.note ?? former.note, totp: given.totp === null ? former.totp : given.totp || null };
    if (!line(secret.password, LIMITS.password)) refuse("PASSWORD_FORM");
    if (!noteForm(secret.note)) refuse("NOTE_FORM", { limit: LIMITS.note });
    if (!secret.password && !secret.totp) refuse("NO_SECRET");
    const body = {
      rev, ...(old ? { accessRev: old.accessRev } : {}), keyGen: view.keyGen, sites, username: name, hasPassword: !!secret.password, hasTotp: !!secret.totp, hasNote: !!secret.note, scopes,
      cipher: sealEntry(key(), secret, { userId: view.userId, entryId: id, keyGen: view.keyGen, rev: rev + 1, sites, username: name }),
    };
    // A standing permission ends with this write unless the server gets the new values, in readable form. It gets them for what a person
    // switched on at this Mac, else after a question: a server that merely claims a permission would collect them with the next edit.
    // Without a website it can be used for it ends, and the password stays unreadable for the server.
    let dropped = false; // or why it ended here: "person", "http"
    if (old?.standing && secret.password && !sites.some(mayStand)) { dropped = "http"; permit(id, null); } else if (old?.standing && secret.password) {
      const here = permitted()[id];
      const known = here !== undefined && (here || !old.standingTotp), agreed = standing === "keep-code" || (standing === "keep" && !old.standingTotp);
      if (standing !== "drop" && !known && !agreed) refuse("STANDING", { withCode: old.standingTotp });
      if (standing === "drop") { dropped = "person"; permit(id, null); } else {
        if (!known) permit(id, old.standingTotp);
        body.standing = { password: secret.password, totp: old.standingTotp ? secret.totp : null };
      }
    }
    let r;
    try {
      r = await ask("PUT", `/gw/vault/entries/${id}`, body, { open: true });
      took(r.entry, r.revision, { id, rev: rev + 1, holds: (e) => e.cipher === body.cipher });
    } catch (e) {
      if (e.code === "OFFLINE") {
        unsure = { id, cipher: body.cipher };
        const there = await load().then(arrived, nobodyKnows);
        if (!there) throw e;
        unsure = null;
        return { id, permissionLost: dropped || (endedElsewhere ? "elsewhere" : !!body.standing && !there.standing && "server") };
      }
      if (e.code === "NO_VAULT") { await load(); refuse("NO_VAULT", { state: await shown() }); }
      if (e.code !== "REV") throw e;
      // Written elsewhere in between. What stands there now comes from the state, not from the refusal, and is compared once more.
      if (attempts === 1) refuse("SERVER");
      await load();
      if (!view.exists) refuse("NO_VAULT", { state: await shown() });
      return write({ ...asked, ...from, standing: dropped === "person" ? "drop" : standing }, attempts - 1);
    }
    return { id, permissionLost: dropped || (endedElsewhere ? "elsewhere" : r.standing === "VAULT_KEY" && "server") };
  }

  // ── What the page sees ──
  /** When the website last refused it, and what: "login" the password, "code" the one-time code. */
  const refusedOf = ({ rejectedAt, rejectedPurpose }) => ({ rejectedAt: rejectedAt ?? null, refused: rejectedAt ? rejectedPurpose ?? "login" : null });
  const shownEntry = (e) => ({
    id: e.id, rev: e.rev, accessRev: e.accessRev, sites: e.sites, username: e.username, hasPassword: e.hasPassword, hasTotp: e.hasTotp, hasNote: e.hasNote,
    asking: e.sites.filter((s) => !mayStand(s)), // the websites that go on asking, whatever is permitted
    scopes: e.scopes, domains: e.domains ?? [], standing: !!e.standing, standingTotp: !!e.standingTotp, ...refusedOf(e), updatedAt: e.updatedAt,
    codeAgreed: e.hasTotp && permitted()[e.id] === true, // this Mac's memory, not the word of the server
  });
  async function shown() {
    const touch = await helper.state();
    return {
      user: { id: view.userId, username: user.username, provisional: !!user.provisional }, exists: view.exists, trouble, open: !!vaultKey,
      needsNewPassword: !!view.needsNewPassword, oldClients: (view.oldClients ?? []).map((c) => c.client),
      // "on": this Mac opens the vault with Touch ID; "ready": it could; else why not.
      touch: touch === "ready" && view.wraps?.some((w) => w.id === way()?.wrapId && w.keyGen === view.keyGen) ? "on" : touch,
      ...(view.exists ? {
        password: view.password.state, keepsPermissions: ["none", "ready"].includes(view.standing?.key), unprotected: isReadableOnTheWay(server.origin),
        entries: view.entries.map(shownEntry), never: view.never, aside: aside.shown(),
        ways: view.wraps.map((w) => ({ id: w.id, kind: w.kind, label: w.label, address: w.rpId ?? null, createdAt: w.createdAt, lastUsedAt: w.lastUsedAt, here: w.id === way()?.wrapId })),
      } : {}),
    };
  }
  const shownHost = (origin) => {
    const u = new URL(origin), name = domainToUnicode(u.hostname);
    return { origin, host: u.host, readable: name && name !== u.hostname ? name : null, unprotected: isSiteReadable(origin) };
  };
  const shownRequest = () => ({
    id: waiting.id, grantId: waiting.shown, purpose: waiting.purpose, site: shownHost(waiting.origin), top: waiting.topOrigin === waiting.origin ? null : shownHost(waiting.topOrigin), reason: wordsOf(waiting.reason), fields: waiting.fields, short: !!waiting.limits && !suggests(waiting.limits),
    workspaceId: waiting.workspaceId, projectId: waiting.projectId,
    candidates: waiting.candidates.map((c) => ({ id: c.entryId, username: c.username, ...refusedOf(c) })),
  });

  // ── A sign-in an agent waits for ──
  async function openRequest(id) {
    const { grant, request, candidates } = openedView(await mineOr(() => ask("POST", `/gw/vault/requests/${id}/open`, {})), id) ?? refuse("SERVER");
    waiting = { ...request, id, userId: view.userId, grant, candidates, shown: grant.id, until: now() + GRANT_MS };
  }
  /** Only what stands on the screen can be answered: the page names the request and the grant it shows. Anything else came in between. */
  function isShown({ requestId, grantId }) {
    if (!waiting || waiting.userId !== view.userId) refuse("REQUEST_GONE");
    if (waiting.id !== requestId || waiting.shown !== grantId) refuse("CHANGED", { request: shownRequest() });
  }
  /** Whether what the person read is still what would be answered. A new opening after the time ran out may name another website. */
  async function stillTheSame(entryId, asked) {
    isShown(asked);
    if (now() < waiting.until) return;
    const former = waiting, name = (q) => q.candidates.find((c) => c.entryId === entryId)?.username;
    await openRequest(former.id);
    const same = ["origin", "topOrigin", "purpose", "workspaceId", "projectId", "chatId", "agentId"].every((k) => waiting[k] === former[k]) && waiting.fields.join() === former.fields.join()
      && (entryId === null || (name(waiting) !== undefined && name(waiting) === name(former)));
    if (!same) refuse("CHANGED", { request: shownRequest() });
    waiting.shown = former.shown; // the same words on the screen
  }
  /** `refused`: runs, with the vault still open, when the value surely did not arrive. */
  async function send(entryId, value, refused = null) {
    const q = waiting;
    const only = fillValue(q.fields, value);
    if (q.fields.some((f) => f !== "username" && !only[f])) refuse("BODY");
    const sealed = sealFill(only, q.publicKey, { grantId: q.grant.id, nonce: q.grant.nonce, origin: q.origin, entryId: entryId ?? "-" });
    let answer;
    try { answer = await mineOr(() => ask("POST", `/gw/vault/grants/${q.grant.id}/approve`, { entryId, sealed }, { open: entryId !== null })); } catch (e) {
      // No answer: the value may be on its way. Whoever offered it again could type it into the form twice.
      if (e.code !== "OFFLINE") await refused?.();
      if (e.code === "NOT_FOUND") { q.until = 0; refuse("GRANT_GONE"); } // a grant ends with its session: signed in anew, the request is opened anew
      if (e.code !== "OFFLINE") { if (e.code === "GRANT_GONE" || e.code === "ENTRY" || e.code === "BACKEND") q.until = 0; throw e; }
      answer = { confirmed: false };
    } finally { lock("used"); }
    waiting = null;
    if (!q.fields.includes("code")) succeeds(q);
    follow(q.grant.id, q);
    return { sent: true, confirmed: answer.confirmed !== false };
  }
  function follow(grantId, q) {
    const again = async () => {
      if (closed) return;
      let outcome = null, detail = null;
      try {
        const r = await ask("GET", `/gw/vault/grants/${grantId}`);
        outcome = outcomeOf(r.outcome);
        detail = detailOf(outcome, r.detail);
      } catch (e) {
        if (closed) return;
        if (!["OFFLINE", "SERVER"].includes(e.code)) outcome = "unknown";
      }
      if (outcome === null || outcome === "sent") { later(again, ASK_AGAIN_MS)?.unref?.(); return; }
      emit("outcome", { requestId: q.id, outcome, detail, purpose: q.purpose, offer: offerAfter(outcome, q) });
    };
    again();
  }
  const sameForm = (q, x) => ["userId", "chatId", "agentId", "origin", "topOrigin"].every((k) => q[k] === x[k]);
  /** A new sign-in of the same agent at the same form: the code it may ask for is about IT, no longer about what was typed before. What the
   *  person was already offered to save stays on offer. */
  function succeeds(q) {
    for (const x of [...typed.values()].filter((y) => y.requestId !== q.id && sameForm(q, y))) if (x.codeNeeded && !x.offered) dropTyped(x.requestId); else x.over = true;
  }
  // Whether typed values may be kept: after THIS sign-in worked. The code it asks for is a request of its own, recognised by agent and
  // website once the first one said that a code is needed. Any other outcome is about something else and changes nothing here.
  function offerAfter(outcome, q) {
    const first = typed.get(q.id);
    const mine = first ?? [...typed.values()].reverse().find((x) => x.codeNeeded && !x.over && q.purpose === "code" && sameForm(q, x));
    if (!mine) return null;
    if (["signed_in", "unknown", "second_step"].includes(outcome)) { // after a second step nobody knows either: the website went on with the password, no more
      mine.offered = true;
      return { requestId: mine.requestId, sure: outcome === "signed_in", username: mine.username, site: shownHost(mine.origin), ...beside(mine) };
    }
    if (first && outcome === "code_needed" && first.over) dropTyped(first.requestId); // its code is asked for by the later sign-in
    else if (first && outcome === "code_needed") first.codeNeeded = true;
    else if (first) forgetTyped(first.requestId); // a refused code can be followed by a right one: the values wait for it until TYPED_MS
    return null;
  }
  /** The login these values belong to: the same website and user name, and allowed where the request came from. One that is kept for another
   *  project is another login, even at the same address (`http://localhost:3000`). */
  const existing = (mine) => {
    if (!view?.exists) return undefined;
    const named = view.entries.filter((e) => e.sites.includes(mine.origin) && e.username === mine.username);
    return view.entries.find((e) => e.id === mine.id) ?? (mine.kind === "aside" ? (named.length === 1 ? named[0] : undefined) // out of the list of the suggested ones: it knows no place
      : named.find((e) => e.scopes.some((s) => s.kind === "all" || (s.kind === "workspace" ? s.id === mine.workspaceId : s.id === mine.projectId))));
  };
  /** What the person reads before a typed login is saved: the login whose password it replaces, or one of the same name that is kept for other
   *  places and stays. By id, so that the yes counts for the one that was shown. */
  const beside = (mine) => {
    const old = existing(mine), other = old || !view?.exists ? null : view.entries.find((e) => e.sites.includes(mine.origin) && e.username === mine.username);
    return { replaces: old && old.id !== mine.id ? old.id : null, elsewhere: other?.id ?? null };
  };
  /** What is offered for saving though no agent asked for it: sent by the person in the native browser of this app (`kind` "login" or "new"), or suggested once and never confirmed ("aside"). */
  const offerOf = ({ requestId, origin, username, password, kind, workspaceId, projectId }) => {
    forgetTyped(requestId);
    const timer = later(() => overdue(requestId), TYPED_MS);
    timer?.unref?.();
    // A form for another password often names nobody, nor does a website that remembers who was there. Then the person says whose it is, also with one login there: it may be that of a second account.
    const theirs = username ? [] : kind === "aside" ? view.entries.filter((e) => e.hasPassword && e.sites.includes(origin)) : candidatesAt(view.entries, { origin, projectId, workspaceId });
    typed.set(requestId, { id: crypto.randomUUID(), requestId, userId: view.userId, origin, topOrigin: origin, username, password, kind, chatId: null, agentId: null, workspaceId, projectId, at: now(), codeNeeded: false, timer });
    return offered(typed.get(requestId), [...new Set(theirs.map((e) => e.username))]);
  };
  const offered = (mine, names = []) => ({ requestId: mine.requestId, kind: mine.kind, sure: mine.kind !== "aside", username: mine.username, site: shownHost(mine.origin), names, ...beside(mine) });
  function forgetTyped(requestId) { stop(typed.get(requestId)?.timer); typed.delete(requestId); }

  /** Dropped by the course of things, not by the person: the page hears of it. */
  function dropTyped(requestId) { forgetTyped(requestId); emit("dropped", { requestId }); }
  function overdue(requestId) { const x = typed.get(requestId); if (x?.saving) x.late = true; else dropTyped(requestId); }

  async function place() {
    // Unknown is not empty: without an answer the page says so instead of showing an account without workspaces.
    const { username } = user ?? refuse("SIGNED_OUT"), r = await request("GET", "/api/workspaces");
    await still(username);
    return r.status === 200 ? placesView(r.json) : null;
  }
  const toClipboard = async (text) => { if (!(await clipboard.copy(text))) refuse("COPY"); return {}; };

  /** Whether the page that gave the running order is still there. */
  const stands = () => !closed && begun.cancels === cancels;
  const imports = createImports({ refuse, Refusal, ask, key, load, settled, view: () => view, secretOf, write, took, emit, openFile, openSettings, reader, now, later, stop, keepMs: TYPED_MS, stands });
  const signins = createSignIns({ refuse, Refusal, ask, load, sound, view: () => view, places: place, emit, reader, kept, device: macName, now, later, stop, keepMs: TYPED_MS, stands });

  const aside = createAside({ refuse, ask, key, load, settled, view: () => view, shown, toClipboard, changing, offerOf });
  const forms = createForms({ refuse, ask, load, settled, view: () => view, lock, open, entryOf, secretOf, shownHost, refusedOf, say, now, job, aside, offerOf });

  // ── What the page may ask for ──
  const ACTIONS = {
    ...imports.actions,
    ...signins.actions,
    ...forms.actions,
    ...aside.actions,
    async state() { await load(); return shown(); },
    async places({ userId }) { if (view?.userId !== userId) refuse("OTHER_USER"); return { places: await place() }; },
    lock() { shut("person"); return {}; },
    cancelTouch() { cancels++; helper.stop(); return {}; },
    suggest: () => ({ password: suggestion(names()) }),
    check: ({ password }) => ({ fault: line(password, LIMITS.password) ? passwordFault(password, names()) : "form" }),

    async signIn({ username, password, readable = false }) {
      if (!line(username, 200) || !username.trim() || typeof password !== "string" || !password) refuse("BODY");
      served((await request("GET", "/gw/info")).json); // the page to sign in comes without a state
      const how = await signInData(username);
      if (how.readable && !readable) return { needsReadable: how.old ? "old" : "once" };
      return { provisional: !!(await enter(username, password, how)).user.provisional };
    },
    forgetServer() { lock("trouble"); try { memory.forget(host); } catch { memory.forgetAll(); } trouble = trusted = foreign = null; return {}; },
    /** The person read what is odd about the server's state and goes on. Not for an older key: there only forgetting the server helps. */
    async accept({ trouble: read }) {
      if (!trouble || trouble !== read || trouble === "key") refuse("TROUBLE", { trouble });
      memory.note(host, view.userId, view.exists && trouble === "older" ? { revision: view.revision } : null);
      memory.belongs(host, user.username, view.userId);
      trusted = view;
      foreign = null;
      return ACTIONS.state();
    },

    async setUp({ current, password = null }) {
      await load();
      if (trouble) refuse("TROUBLE", { trouble });
      if (view.exists) refuse("VAULT_EXISTS", { state: await shown() });
      if (typeof current !== "string" || !current) refuse("WRONG");
      if (password === null && (view.needsNewPassword || passwordFault(current, names()))) refuse("NEEDS_NEW");
      if (password !== null) acceptable(password, true);
      const keys = password === null ? await currentKeys(current) : await newPassword(current, password);
      const k = newVaultKey(), wrap = wrapFor(keys.kek, k, 1);
      try {
        const r = await ask("POST", "/gw/vault", { proof: keys.proof, vaultAuth: vaultAuthOf(k), wrap }, {});
        memory.note(host, view.userId, { epoch: r.epoch, keyGen: 1, revision: r.revision, way: null, known: { keyGen: 1, print: knownKey(k) } });
        keep(Buffer.from(k), 1);
      } catch (e) {
        // No answer: the vault may stand there all the same. It is ours when it has the wrap that was sent.
        const there = e.code === "OFFLINE" && await load().then(() => view.exists && view.password.id === wrap.id, (x) => (password === null ? nobodyKnows(x) : false));
        if (there) { memory.note(host, view.userId, { way: null, known: { keyGen: 1, print: knownKey(k) } }); keep(Buffer.from(k)); return shown(); }
        if (e instanceof Refusal && password !== null) refuse(e.code === "PROOF" ? "SERVER" : e.code, { changed: true }); // the new password holds already
        throw e;
      } finally { k.fill(0); keys.kek.fill(0); }
      return ACTIONS.state();
    },
    async unlock({ password = null, purpose = "open" }) {
      await open(password, purpose === "save" ? say("save this login in your vault") : say("open your vault"));
      return shown();
    },
    /** Touch ID for this Mac. Asked for once right away, so that a prompt that does not work here shows now and not when it is needed. */
    async enrol() {
      settled();
      const label = await macName();
      key();
      const made = await helper.create();
      if (made.error || !validPublicKey(made.publicKey)) refuse("TOUCH_OFF");
      const mine = agreeOnce(made.publicKey), kept = { blob: made.blob, publicKey: mine.publicKey };
      const secret = await agreed(kept, say("open your vault with Touch ID from now on"));
      const same = crypto.timingSafeEqual(secret, mine.secret), wayKey = deviceWayKey(secret);
      for (const x of [secret, mine.secret]) x.fill(0);
      if (!same) refuse("TOUCH_OFF");
      const id = crypto.randomUUID();
      const cipher = sealWrap(wayKey, key(), { kind: "device", userId: view.userId, wrapId: id, keyGen: view.keyGen });
      wayKey.fill(0);
      await landed(() => ask("POST", "/gw/vault/wraps", { id, kind: "device", keyGen: view.keyGen, cipher, label, deviceId: memory.deviceId(), platform: "macos" }, { open: true }), () => view.wraps?.some((w) => w.id === id));
      memory.note(host, view.userId, { way: { wrapId: id, ...kept } });
      return ACTIONS.state();
    },
    /** `without`: the person cannot open the vault, which opens with another password or with none right now. It stays as it is. */
    async changePassword({ current, password, without = false }) {
      await load();
      if (trouble) refuse("TROUBLE", { trouble });
      if (typeof current !== "string" || !current) refuse("WRONG");
      acceptable(password, view.exists);
      // After an admin's reset the vault still opens with the former password or a device, never with `current`.
      if (view.exists && !vaultKey) { if (view.password.state === "current") await openByPassword(current); else if (without !== true) refuse("LOCKED"); }
      const carry = view.exists && !(without === true && !vaultKey);
      (await changing(() => newPassword(current, password, carry))).kek.fill(0);
      // The session can have ended with an answer that was lost. The password is changed all the same: that is what the person hears.
      return ACTIONS.state().catch((e) => { throw e.code === "SIGNED_OUT" ? new Refusal("SIGN_IN_NEW") : e; });
    },
    /** The account with everything on the server. Not a word of it before the server took it: then this Mac forgets it too, first of all its way into
     *  the vault, which is worth nothing any more, and the main window starts over. */
    async deleteAccount({ password }) {
      await load();
      if (typeof password !== "string" || !password) refuse("WRONG");
      const { username } = user, { userId } = view, keys = await currentKeys(password);
      keys.kek.fill(0);
      try { await ask("POST", "/gw/account/delete", { proof: keys.proof }); } catch (e) {
        if (e.code === "PASSWORD") refuse("PROOF");
        // No answer: it is gone when the session is over and the same password signs nobody in. Else the attempt can be made again.
        if (e.code !== "OFFLINE" || !(await gone(username, password).catch(nobodyKnows))) throw e;
      }
      lock("person");
      for (const requestId of [...typed.keys()]) dropTyped(requestId);
      earlier.clear();
      user = view = trusted = waiting = trouble = null;
      try { memory.drop(host, username, userId); } catch { console.error("cbase vault: the notes about a deleted account stay"); } // no reason to say that it is still there
      accountGone();
      return {};
    },
    /** The way in by password is gone (the server lost its key file): made anew with the password of the account. */
    async renewPasswordWay({ password }) {
      settled();
      key();
      strong(password);
      const keys = await currentKeys(password);
      const wrap = wrapFor(keys.kek);
      try { await landed(() => ask("PUT", "/gw/vault/password-wrap", { proof: keys.proof, wrap }, { open: true }), () => view.password?.id === wrap.id); } finally { keys.kek.fill(0); }
      return ACTIONS.state();
    },
    async rotate({ password }) {
      settled();
      key();
      strong(password);
      const keys = await currentKeys(password);
      const once = async () => {
        await load(); // what another device changed goes along
        settled();
        const others = await aside.resealed(); // before the key: it may load anew
        const former = key(), next = newVaultKey(), keyGen = view.keyGen + 1, wrap = wrapFor(keys.kek, next, keyGen);
        try {
          // Without an `await` from here: all of it from one state and one key.
          const entries = view.entries.map((e) => ({ id: e.id, rev: e.rev, cipher: sealEntry(next, secretOf(e), { ...boundOf(e), keyGen }) }));
          const beside = others(next, keyGen);
          const r = await ask("POST", "/gw/vault/rotate", { proof: keys.proof, keyGen, vaultAuth: vaultAuthOf(next), wrap, entries, ...(beside ? { aside: beside } : {}) }, { open: true });
          memory.note(host, view.userId, { keyGen, revision: r.revision, way: null, known: { keyGen, print: knownKey(next) } });
          if (vaultKey === former) keep(Buffer.from(next), keyGen); // locked meanwhile stays locked
        } catch (e) {
          if (e.code !== "OFFLINE") throw e;
          // No answer: the new key holds when the state carries the wrap that was sent, else the old one still does.
          const open = vaultKey === former, holds = await load().then(() => view.keyGen === keyGen && view.password.id === wrap.id, (x) => { lock("trouble"); return nobodyKnows(x); });
          if (!holds) throw e;
          memory.note(host, view.userId, { way: null, known: { keyGen, print: knownKey(next) } });
          if (open) keep(Buffer.from(next));
        } finally { next.fill(0); }
      };
      try { await changing(() => once().catch((e) => { if (e.code !== "REV") throw e; return once(); })); } finally { keys.kek.fill(0); }
      return ACTIONS.state();
    },

    /** `gone`: of a login that was deleted elsewhere while its form was open. This window still has it as it was. */
    reveal({ id, what, gone = false }) {
      const secret = secretOf(gone ? [...earlier.values()].findLast((e) => e.id === id) ?? refuse("NOT_FOUND") : entryOf(id));
      return what === "password" ? { password: secret.password } : { note: secret.note };
    },
    code({ id }) {
      const { totp } = secretOf(entryOf(id));
      if (!totp) refuse("NOT_FOUND");
      return { code: totpCode(totp, now()), left: totp.period - Math.floor(now() / 1000) % totp.period };
    },
    async copy({ id, what }) {
      const e = entryOf(id);
      return toClipboard(what === "username" ? e.username : what === "password" ? secretOf(e).password : totpCode(secretOf(e).totp ?? refuse("NOT_FOUND"), now()));
    },
    async save(entry) { const r = await write(entry); return { ...r, state: await shown() }; },
    async remove({ id, rev }) {
      settled();
      try {
        const r = await changing(() => ask("DELETE", `/gw/vault/entries/${entryOf(id).id}`, { rev }, { open: true }));
        view.entries = view.entries.filter((e) => e.id !== id);
        reached(r.revision);
        if (Object.hasOwn(permitted(), id)) permit(id, null);
      } catch (e) {
        // Gone is gone, whoever deleted it: another device, or this one with an answer that was lost.
        if (e.code === "OFFLINE") await load().catch(nobodyKnows); else if (!["REV", "NOT_FOUND"].includes(e.code)) throw e;
        if (!view?.exists || view.entries.some((x) => x.id === id)) throw e;
      }
      return shown();
    },
    /** `accessRev`: the state the screen showed. Places another device has taken away meanwhile do not come back with it. */
    async scopes({ id, scopes, accessRev = null }) {
      settled();
      if (!scopesForm(scopes)) refuse("BODY");
      const e = entryOf(id), { rev } = e, holds = (x) => alike(placesOf(x.scopes), placesOf(scopes)), since = view.placesByState ? { accessRev: accessRev ?? e.accessRev } : {}; // an older server refuses the key
      await landed(async () => {
        const r = await ask("PUT", `/gw/vault/entries/${id}/scopes`, { scopes, ...since }, { open: true });
        took(r.entry, r.revision, { id, rev, holds });
      }, () => holds(entryOf(id)));
      return shown();
    },
    /** The switch of one place. The login is read anew first: every other place stays as it is by now, not as it stood on the screen. */
    async allow({ id, place: at, on }) {
      settled();
      if (!plain(at) || !["workspace", "project"].includes(at.kind) || typeof on !== "boolean") refuse("BODY");
      key();
      await load();
      settled();
      const e = entryOf(id), scopes = switched(e.scopes, at, on);
      if (scopes === e.scopes) return shown();
      if (!scopes.length) refuse("LAST_PLACE", { state: await shown() });
      if (scopes.length > LIMITS.scopes) refuse("MANY_PLACES", { limit: LIMITS.scopes });
      return ACTIONS.scopes({ id, scopes });
    },
    /** Whether logins typed at a website are offered for saving. Needs no key. */
    async never({ origin, on }) {
      settled();
      if (view.never === null || !line(origin, LIMITS.site) || !isOrigin(origin) || typeof on !== "boolean") refuse("BODY");
      const holds = () => view.never?.includes(origin) === on;
      await landed(async () => { await ask("PUT", "/gw/vault/never", { origin, on }); await load(); }, holds);
      return shown();
    },
    /** `answer`: the person's word on a permission the server claims and nobody gave at this Mac, as in `write`. Changing it, the code taken out
     *  of it included, sends the password in readable form: not on the word of the server alone, and only for the login as the screen showed it
     *  (`rev`, `accessRev`). The state is asked for first: refusing it, the server would have read the password already. */
    async standing({ id, rev = null, accessRev = null, on: wanted, withCode = false, answer = null }) {
      settled();
      const on = wanted === true && answer !== "drop", path = `/gw/vault/entries/${entryOf(id).id}/standing`;
      if (on) {
        key();
        await load();
        settled();
        const now = view.entries.find((x) => x.id === id);
        if (!now || now.rev !== rev || now.accessRev !== accessRev) refuse(now ? "REV" : "NOT_FOUND", { state: await shown() });
      }
      const e = entryOf(id);
      if (on && !e.sites.some(mayStand)) refuse("STANDING_HTTP");
      if (on && e.standing && permitted()[id] === undefined && answer !== (withCode ? "keep-code" : "keep")) refuse("STANDING", { withCode: !!withCode });
      const holds = (x) => x.standing === on && x.standingTotp === (on && !!withCode);
      let body = {};
      if (on) {
        const secret = secretOf(e);
        // The screen names what the server gets by what it was told of the entry: that has to be what is in it.
        if (!!secret.totp !== e.hasTotp || (withCode && !secret.totp)) refuse("UNREADABLE");
        body = { rev: e.rev, password: secret.password, totp: withCode ? secret.totp : null };
      }
      await landed(async () => {
        const r = await ask(on ? "PUT" : "DELETE", path, body, { open: true });
        took(r.entry, r.revision, { id, rev: e.rev, holds });
      }, () => holds(entryOf(id)));
      permit(id, on ? !!withCode : null);
      return shown();
    },
    async log({ before = null }) {
      const rows = logView(await ask("GET", `/gw/vault/log?limit=50${Number.isInteger(before) ? `&before=${before}` : ""}`)) ?? refuse("SERVER");
      await still(user.username);
      return { rows };
    },
    async removeWay({ id }) {
      settled();
      const w = view.wraps.find((x) => x.id === id) ?? refuse("NOT_FOUND");
      await landed(() => ask("DELETE", `/gw/vault/wraps/${w.id}`, {}, { open: true }), () => !view.wraps.some((x) => x.id === id)).catch((e) => { if (e.code !== "NOT_FOUND" || view.wraps.some((x) => x.id === id)) throw e; });
      if (way()?.wrapId === w.id) memory.note(host, view.userId, { way: null });
      return ACTIONS.state();
    },
    /** A readable file: asked for anew even when the vault is open. */
    async exportAll({ password = null }) {
      settled();
      lock("person");
      const file = await saveFile();
      if (!file) return { cancelled: true };
      await open(password, say("write all your logins into a file"));
      const unreadable = [];
      const rows = view.entries.flatMap((e) => { try { return [{ ...e, ...secretOf(e) }]; } catch (x) { if (x.code !== "UNREADABLE") throw x; unreadable.push(e.sites[0]); return []; } });
      try { writePrivate(file, csvOf(rows)); } catch { refuse("FILE"); }
      await ask("POST", "/gw/vault/exported", { count: rows.length }, { open: true }).catch((e) => { if (!(e instanceof Refusal)) throw e; }); // a note for the log; the file is written
      lock("used");
      return { unreadable };
    },
    async deleteAll({ username, password = null }) {
      if (!view) refuse("SIGNED_OUT");
      if (typeof username !== "string" || signInName(username) !== signInName(user.username)) refuse("NAME");
      const gone = (body, how) => changing(() => ask("DELETE", "/gw/vault", body, how)).catch(async (e) => {
        if (e.code === "NO_VAULT") return; // gone is gone: by an attempt whose answer was lost, or by another device
        if (e.code !== "OFFLINE") throw e;
        await load().catch(nobodyKnows); // no answer: it is gone when the server says so
        if (view.exists) throw e;
      });
      if (!view.exists) { /* gone already: only this Mac still knows of it */ } else if (vaultKey) await gone({}, { open: true });
      else {
        if (typeof password !== "string" || !password) refuse("LOCKED");
        const keys = await currentKeys(password);
        keys.kek.fill(0);
        await gone({ proof: keys.proof });
      }
      lock("person");
      memory.note(host, view.userId, null);
      return ACTIONS.state();
    },

    async request({ id }) {
      if (!requestForm.test(id)) refuse("BODY");
      waiting = null;
      await openRequest(id);
      return { request: shownRequest() };
    },
    /** One value for the website the person read. Always asks for the finger or the password anew. */
    async approve({ requestId, grantId, entryId, username, password = null }) {
      await stillTheSame(entryId, { requestId, grantId });
      lock("person");
      const named = waiting.candidates.find((c) => c.entryId === entryId) ?? refuse("ENTRY"), { host: whole } = new URL(waiting.origin);
      const site = whole.length > 60 ? `…${whole.slice(-60)}` : whole; // the prompt of the system cuts at the end, where it matters who it is
      if (named.username !== username) refuse("ENTRY"); // the name on the row the person chose
      await open(password, named.username && named.username.length <= 60 ? say("sign in to {site} as {name}", { site, name: named.username }) : say("sign in to {site}", { site }));
      try {
        const e = entryOf(entryId), secret = secretOf(e);
        // The websites are bound into the ciphertext: what is compared here is what was stored, not what the server says today.
        if (!e.sites.includes(waiting.origin)) { lock("trouble"); refuse("OTHER_SITE"); }
        // So is the user name: it has to be the one that stood on the screen.
        if (e.username !== username) { lock("trouble"); refuse("ENTRY"); }
        return send(entryId, { username: e.username, password: secret.password, code: secret.totp ? totpCode(secret.totp, now()) : undefined });
      } finally { lock("used"); } // one question is one confirmation, also where it came to nothing
    },
    /** A new password for the form a person stands in at a streamed browser. It is set aside in the vault first, and nothing is left of one that surely did not arrive. They send the form themselves. */
    async approveFresh({ requestId, grantId, password = null }) {
      await stillTheSame(null, { requestId, grantId });
      lock("person");
      if (waiting.fields.join() !== "new-password") refuse("BODY");
      const { host: whole } = new URL(waiting.origin), fresh = suggestPassword(waiting.limits ?? {}) ?? refuse("SHORT_PASSWORDS");
      await open(password, say("keep a new password for {site}", { site: whole.length > 60 ? `…${whole.slice(-60)}` : whole }));
      try {
        if (!aside.supported()) refuse("OLD_SERVER");
        const kept = await aside.put({ kind: "new", origin: waiting.origin, username: "", password: fresh });
        return await send(null, { "new-password": fresh }, () => aside.drop(kept.id));
      } finally { lock("used"); }
    },
    /** Typed by the person, for a website without an entry. Goes out without opening the vault. */
    async approveTyped({ requestId, grantId, username = "", password = "", code = "", keep: wanted = false }) {
      await stillTheSame(null, { requestId, grantId });
      const value = { username: username.trim(), password, code: code.replace(/\s/g, "") };
      if (waiting.fields.includes("username") && !value.username) refuse("NO_NAME"); // here it can still be asked for; a stored login goes as it is
      if (!waiting.fields.every((f) => line(value[f], f === "username" ? LIMITS.username : LIMITS.password) && value[f])) refuse("EMPTY");
      const { origin, topOrigin, chatId, agentId, workspaceId, projectId, fields } = waiting;
      forgetTyped(requestId);
      if (wanted && fields.includes("password")) {
        // The website of the form alone (`origin`): the page around it is not where this password belongs.
        const timer = later(() => overdue(requestId), TYPED_MS);
        timer?.unref?.();
        typed.set(requestId, { id: crypto.randomUUID(), requestId, userId: view.userId, origin, topOrigin, username: value.username, password, chatId, agentId, workspaceId, projectId, at: now(), codeNeeded: false, timer });
      }
      try { return await send(null, value); } catch (e) { forgetTyped(requestId); throw e; } // the page still has them in its form
    },
    /** Whose password it is, of the names `offerOf` gave. */
    offerName({ requestId, username }) {
      const mine = typed.get(requestId) ?? refuse("TYPED_GONE");
      if (mine.userId !== view.userId) refuse("OTHER_USER");
      if (!line(username, LIMITS.username)) refuse("BODY");
      mine.username = username;
      return { offer: offered(mine) };
    },
    /** `replaces`, `elsewhere`: what the person read, see `beside`. Where it is something else by now, they are asked first. The password that goes is set aside before, for a while. `nothing`: it was
     *  this one already. */
    async keepTyped({ requestId, scopes, standing = null, replaces = null, elsewhere = null }) {
      const mine = typed.get(requestId) ?? refuse("TYPED_GONE");
      if (mine.userId !== view.userId) refuse("OTHER_USER");
      settled();
      key();
      await load();
      settled();
      const old = existing(mine), now = beside(mine);
      if (now.replaces !== replaces || now.elsewhere !== elsewhere) refuse("REPLACES", now);
      const had = old ? secretOf(old).password : "", state = async () => { await load().catch(() => { /* the one from before the write */ }); return view ? shown() : null; };
      const settle = async () => { // written is written, also when the vault was shut right after
        forgetTyped(requestId);
        try { await aside.drop(...aside.used(mine.origin, mine.password)); } catch (e) { if (!(e instanceof Refusal)) throw e; }
      };
      if (had === mine.password) { await settle(); return { id: old.id, nothing: true, permissionLost: false, state: await state() }; }
      mine.saving = true; // the time that runs out now must not say "dropped" about a login that is on its way
      try {
        if (had && aside.supported()) mine.former = await aside.put({ kind: "former", entryId: old.id, origin: mine.origin, username: old.username, password: had }, mine.former);
        const r = await write({ id: old?.id ?? mine.id, rev: old?.rev ?? 0, accessRev: old?.accessRev ?? null, standing, sites: old ? null : [mine.origin], username: mine.username, password: mine.password, scopes: old ? null : scopes })
          .catch(async (e) => { // nothing was replaced, unless nobody knows
            if (mine.former && !["OFFLINE", "UNKNOWN"].includes(e.code)) { await aside.drop(mine.former.id); mine.former = null; }
            throw e;
          });
        await settle();
        return { ...r, state: await state() };
      } finally {
        mine.saving = false;
        if (mine.late && typed.get(requestId) === mine) dropTyped(requestId);
      }
    },
    dropTyped({ requestId }) { forgetTyped(requestId); return {}; },
    async decline({ requestId, grantId }) {
      isShown({ requestId, grantId });
      try { await mineOr(() => ask("POST", `/gw/vault/requests/${waiting.id}/decline`, {})); } catch (e) { if (!["REQUEST_GONE", "NOT_FOUND"].includes(e.code)) throw e; }
      waiting = null; // only now: without an answer the agent still waits
      return {};
    },
  };
  // These do not wait behind a running call: a Touch ID prompt stands until somebody answers it.
  // Nor do the names of the workspaces: they come from the user's container, which may be asleep.
  const ANYONE = ["state", "signIn", "forgetServer"]; // need no account; "state" may name one
  const AT_ONCE = ["lock", "cancelTouch", "suggest", "check", "places"];
  let queue = Promise.resolve();
  async function run(action, args) {
    let open = false;
    try {
      wake();
      open = !!vaultKey;
      if (!ANYONE.includes(action) && !AT_ONCE.includes(action)) {
        if (begun.owner === null) refuse("OTHER_USER");
        if (view?.userId !== begun.owner) await load(); // no state yet, a session that ended, or the account came back
      }
      return { ok: true, ...(await ACTIONS[action](args)) };
    } catch (e) {
      if (e instanceof Refusal) {
        // `meanwhile`: it was open when the order came. Then the order is over: opening once more by itself, it would go on without the person.
        return { ok: false, code: e.code, ...(e.code === "LOCKED" && open ? { meanwhile: true } : {}), ...e.more };
      }
      if (e?.code === "MEMORY") return { ok: false, code: "MEMORY" };
      console.error(`cbase vault: ${action} failed (${e?.name ?? "error"})`); // the message could quote a value
      return { ok: false, code: "FAILED" };
    }
  }
  return {
    call(action, args) {
      if (!Object.hasOwn(ACTIONS, action) || !(args === undefined || plain(args))) return Promise.resolve({ ok: false, code: "BODY" });
      const given = args ?? {};
      if (AT_ONCE.includes(action)) return run(action, given);
      const before = { locks, cancels, owner: typeof given.userId === "string" ? given.userId : null }, p = queue.then(() => { begun = before; return run(action, given); });
      queue = p;
      return p;
    },
    lock,
    wake,
    /** The page starts anew: what it knew of is gone with it, a question that stands as well. */
    restart() { shut("closed"); cancels++; helper.stop(); for (const id of [...typed.keys()]) forgetTyped(id); imports.drop(); signins.drop(); waiting = null; },
    /** The window is gone: no key, no typed value, no prompt. */
    close() { signins.drop(); closed = true; helper.stop(); lock("closed"); for (const id of [...typed.keys()]) forgetTyped(id); imports.drop(); waiting = null; }, // the first tells the container, and after `closed` nothing goes out
  };
}
