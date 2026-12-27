// The sign-ins agents wait for: from the tool call (`askLogin`) over the gateway's questions (`loginGate`) and the filled form to the
// answer the agent gets. The contract with the gateway: server/gateway/README.md, "A sign-in in the container". What a client sees:
// wire.js. The browser: seam.js. The rows: store/login-requests.js. Who wakes an agent: waking.js, through `setLoginWake`.
//
// ONE request is one question to a person: it waits as long as the agent waits, there is no deadline. One sign-in (one card) may take
// several (the code after the password, a page that asks again elsewhere). An agent has at most one open, a browser too.
//
// WHERE A VALUE IS, AND WHERE IT IS DROPPED. `deliver` unseals it, hands it to the browser half, and lets go of it: the bytes are
// overwritten in sealed.js, the parsed strings live in the one local variable of `carry` until `fill` returns (JavaScript cannot
// overwrite a string). The private keys live in `openings` until the first delivery, a decline, the end, or OPENING_MS. Nothing of
// either goes into a row, an event, a log line, an error or an answer; what goes wrong is logged in fixed words, never with the text of
// an error: the page the browser half looks at may still show what was typed.
//
// WHEN A PERSON SAID NO, and how often one is asked. A decline holds for the website (site.js websiteOf) and for the whole work it was asked
// for — the family of the chat, and every chat that works for the same origin (origin.js) — until a person has written there
// (store/person-rows.js), or has answered, mentioned or given it something on the board (store/board.js). It is checked wherever a page is measured, and it ends what else waits there for the same website. OPEN_MAX and
// CALL_AGAIN_MS bound the rest.
import crypto from "node:crypto";
import * as store from "../store.js";
import { T } from "../i18n.js";
import { broadcast, sse } from "../runtime/sse.js";
import { recordNotice, resolveNotices } from "../services.js";
import { fromBase64url, newReceiver, FORM } from "./sealed.js";
import { chatsOfTheWork, chatFamily, workOrigin } from "./origin.js";
import { loginBrowser, loginOffered } from "./seam.js";
import { websiteOf } from "./site.js";
import { oneLine } from "./words.js";
import { FIELDS, LOGIN_ROLE, LOGIN_SUBTYPE, OUTCOMES_OPEN, PAGE_STATUSES, STATUSES, cardOf, stateOf } from "./wire.js";

export const REASON_MAX = 500; // code points, the gateway's limit
const ACCOUNT_MAX = 120, NAME_MAX = 160;
/** So many sign-ins may wait at once for one piece of work. */
export const OPEN_MAX = 5;
/** Taken back and asked again: for the same website and the same work the person is called once in this time. */
export const CALL_AGAIN_MS = 10 * 60_000;
/** How long the key of an opening is kept: a grant lives 90 s (vault-contract.js LIMITS.grantMs), and the way has to fit in. */
export const OPENING_MS = 120_000;
export const OUTCOME_KEEP_MS = 24 * 3600_000; // at least vault-contract.js LIMITS.outcomeHours
const DOMAINS_MAX = 30;
export const OPENED_MAX = 10; // openings of one request at once
export const VALUE_MAX = 1024; // LIMITS.password; login-wire.test.js binds all three
export const GRANT_FORM = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const ENTRY_FORM = /^(-|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;
const DETAIL_FORM = /^[a-z0-9.:_\-[\]]{1,260}$/;
const DOMAIN_FORM = /^(?=.*[a-z])[a-z0-9-]+(\.[a-z0-9-]+)*$/;

export const knob = (name, preset) => { const v = Number(process.env[name]); return process.env[name] && Number.isFinite(v) && v >= 0 ? v : preset; };
/** So long the tool call waits for a delivery to BEGIN (a standing permission answers in seconds), then the agent is told to end its
 *  turn; and so long the person is not called to the phone. */
const graceMs = () => knob("CBASE_LOGIN_GRACE_MS", 8_000);
/** The longest a tool call waits at all. */
const callMs = () => knob("CBASE_LOGIN_CALL_MS", 25_000);
/** The longest a form may take. The lock of the browser ends earlier; this is for a browser half that never returns. */
export const fillMs = () => knob("CBASE_LOGIN_FILL_MS", 140_000);

// All of this belongs to one server run. A fill that returns after its end finds another `era` and writes nothing.
let era = 0;
const openings = new Map(); // nonce → { requestId, receiver, origin, topOrigin, fields, timer }
const fills = new Map(); // requestId → AbortController
const calls = new Map(); // sign-in → Set of the tool calls that wait for it (`changed()`)
const holds = new Map(); // sign-in → lets go of the browser
const noticeTimers = new Map(); // requestId → timer
let wake = async () => false;
let changed = () => {};
/** `fn(row, text)` tells an agent that is not in its call any more; → whether it reached somebody. */
export function setLoginWake(fn) { wake = fn; }
/** `fn(chatId)` after every change: whoever shows the state of a chat. */
export function observeLogins(fn) { changed = fn; }

const newId = () => crypto.randomBytes(16).toString("hex");
const hostOf = (origin) => new URL(origin).host;
const sameSites = (a, b) => websiteOf(a.origin) === websiteOf(b.origin) && websiteOf(a.topOrigin) === websiteOf(b.topOrigin);
const quiet = (what, fn) => { try { return fn(); } catch { console.error(`[vault] ${what} failed`); return undefined; } };

// ── The card ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const cardFrom = (row) => cardOf({
  kept: row.state === "waiting" && Boolean(quiet("asking about the browser", () => loginBrowser()?.kept?.(row.browser))),
  id: row.signIn, requestId: row.id, state: stateOf(row), status: row.status, purpose: row.purpose, fields: row.fields, origin: row.origin, topOrigin: row.topOrigin,
  reason: row.reason, account: row.account || null, detail: row.detail || null, chatId: row.chatId, agentId: row.agentId || null, agentName: row.agentName || null,
  createdAt: row.beganAt, updatedAt: row.updatedAt, endedAt: row.endedAt,
});
function publish(row) {
  const card = cardFrom(row);
  // Without the chat (it is being deleted) there is nobody to show it to.
  if (!store.getChat(row.chatId)) return;
  store.loginCardRow(row.id, store.addMessage(row.chatId, LOGIN_ROLE, JSON.stringify(card), row.updatedAt));
  sse(row.chatId, { type: "harness", subtype: LOGIN_SUBTYPE, card });
  quiet("telling who watches the chat", () => changed(row.chatId));
}
/** The open cards of a chat, the oldest first. */
export const openCards = (chatId) => store.openLogins(chatId).map(cardFrom);

// ── The notice ───────────────────────────────────────────────────────────────────────────────────────────────────────────────
// Only when a person is needed: not while a standing permission may still answer. Once — and once more for every value that did not work
// (`noticedAt` falls with a delivery): whoever approved thinks it is done. It names the website and the chat, nothing else (it stands on a
// lock screen). Whether a client has the chat open is not known here, nor to any other notice.
function noticeNow(id) {
  noticeOff(id);
  const row = store.loginRequest(id);
  if (!row || row.state !== "waiting" || row.noticedAt) return;
  // Not where a value was delivered already: whoever gave it is at it, and a one-time code does not keep for ten minutes.
  const last = !store.loginDelivered(row.signIn) && store.withdrawnCalls(chatFamily(row.chatId), row.workOrigin, Date.now() - CALL_AGAIN_MS).find((r) => websiteOf(r.origin) === websiteOf(row.origin));
  if (last) return noticeAt(id, last.noticedAt + CALL_AGAIN_MS - Date.now()); // later, not never: the card stands in the chat meanwhile
  store.changeLoginRequest(id, { noticedAt: Date.now() });
  const chat = store.getChat(row.chatId);
  quiet("calling the person", () => recordNotice({
    kind: "login", title: T`Sign-in: ${chat?.title || "cbase"}`, chatTitle: chat?.title || "", body: hostOf(row.origin),
    chatId: row.chatId, workspaceId: chat?.workspaceId || null, projectId: chat?.projectId || null, requestId: id,
  }));
}
function noticeOff(id) { clearTimeout(noticeTimers.get(id)); noticeTimers.delete(id); }
const noticeSoon = (id) => noticeAt(id, graceMs());
function noticeAt(id, ms) {
  noticeOff(id);
  const t = setTimeout(() => noticeNow(id), Math.max(0, ms));
  t.unref?.();
  noticeTimers.set(id, t);
}
/** A standing permission answered, nobody was asked: that stands in the list of notices, for whoever has no iPhone. Not pushed: the gateway
 *  tells the phones itself (vault-notice.js), also when this process keeps quiet. No user name, no value. */
function usedNotice(row) {
  const chat = store.getChat(row.chatId), title = chat?.title || "cbase";
  recordNotice({
    kind: "info", title: row.purpose === "code" ? T`One-time code used without asking: ${title}` : T`Login used without asking: ${title}`, chatTitle: chat?.title || "", body: hostOf(row.origin),
    chatId: row.chatId, workspaceId: chat?.workspaceId || null, projectId: chat?.projectId || null, neverPush: true,
  });
}
function noticeOver(id) { noticeOff(id); quiet("settling the notice", () => resolveNotices({ requestId: id, kinds: ["login"] })); }

// ── From state to state ──────────────────────────────────────────────────────────────────────────────────────────────────────
function announce(row) {
  broadcast({ type: "login-request", id: row.id });
  noticeSoon(row.id);
}
const callsChanged = (row) => { for (const c of [...(calls.get(row.signIn) || [])]) c.changed(); };
function dropOpenings(requestId) {
  for (const [nonce, o] of openings) if (o.requestId === requestId) dropOpening(nonce);
}
function dropOpening(nonce) {
  clearTimeout(openings.get(nonce)?.timer);
  openings.delete(nonce); // the last reference to the private key
}

/** Changes an open request and shows it; `null` when it was over already. */
function change(id, patch) {
  const row = store.changeLoginRequest(id, { ...patch, updatedAt: Date.now() });
  if (!row) return null;
  publish(row);
  callsChanged(row);
  return row;
}

/** The end of a sign-in: `signed_in`, `declined`, `taken_over`, or `withdrawn` (nobody waits, so nobody is told — unless `tellWhy`).
 *  `at`: the website it ended at, when that is not the one it was asked for. */
function end(row, how, { tellWhy = null, at = null } = {}) {
  const now = Date.now();
  const over = store.changeLoginRequest(row.id, { state: "ended", ended: how, ...(at ? { origin: at.origin, topOrigin: at.topOrigin } : {}), ...(how === "signed_in" ? { status: "signed_in" } : tellWhy ? { status: tellWhy } : {}), wake: how === "withdrawn" && !tellWhy ? "" : "due", updatedAt: now, endedAt: now });
  if (!over) return null;
  dropOpenings(row.id);
  noticeOver(row.id);
  fills.get(row.id)?.abort();
  if (how !== "signed_in") quiet("telling the browser", () => loginBrowser()?.settled?.(targetOf(row), row.origin, how === "taken_over")?.catch(() => {}));
  letGo(row.signIn);
  quiet("showing the card", () => publish(over));
  callsChanged(over);
  if (store.loginRequest(over.id)?.wake === "due") void tell(over.id);
  return over;
}
/** A sign-in that began with a password of the vault has succeeded after all, by a code: the gateway hears it of that password, whose login is offered where the sign-in has led from then on. */
function succeeded(row, domains) {
  const id = store.loginSucceeded(row.signIn, domainsOf(domains), OUTCOMES_OPEN);
  if (id) broadcast({ type: "login-outcome", id });
}
/** The browser stays while a person is asked — also one that was opened again after a restart. */
function holdOn(row) {
  if (holds.has(row.signIn)) return;
  const free = quiet("holding the browser", () => loginBrowser()?.hold?.(targetOf(row)));
  if (typeof free === "function") holds.set(row.signIn, free);
}
function letGo(signIn) {
  const free = holds.get(signIn);
  holds.delete(signIn);
  if (free) quiet("letting go of the browser", free);
}

/** What a look at the page changes in an open request: where the form stands, and what the card said about the page or the browser before. A
 *  form that can be filled in ends that (PAGE_STATUSES), and when something else is asked for now, what the last try came to says nothing about it
 *  — `other_site` does: the new website is still the one to look at. null = nothing. */
function lookedAt(row, seen) {
  const { browser, url, origin, topOrigin, purpose, fields } = seen;
  const moved = ["browser", "url", "origin", "topOrigin", "purpose"].some((k) => row[k] !== seen[k]) || row.fields.join() !== fields.join();
  const past = PAGE_STATUSES.includes(row.status) || (row.status !== null && row.status !== "other_site" && row.purpose !== purpose);
  return moved || past ? { browser, url, origin, topOrigin, purpose, fields, ...(past ? { status: null, detail: "" } : {}) } : null;
}

/** The same sign-in goes on with a new request: a value is used once, and so is a request at the gateway. */
function follow(row, patch) {
  const now = Date.now();
  const next = store.followLoginRequest(row.id, { ...row, ...patch, id: newId(), state: "waiting", ended: null, wake: "", detail: "", noticedAt: 0, cardRow: 0, createdAt: now, updatedAt: now, endedAt: null }, now);
  if (!next) return null;
  dropOpenings(row.id);
  noticeOver(row.id);
  publish(next);
  announce(next);
  callsChanged(next);
  return next;
}

/** Tells an agent that is not in its call any more. What does not reach it now is told when it is back (`tellLogins`, the next start). */
const telling = new Set();
async function tell(id) {
  const row = store.loginRequest(id);
  if (!row || row.wake !== "due" || telling.has(id)) return;
  telling.add(id);
  try {
    await wake(row, wakeText(row));
    store.loginTold(id);
    quiet("telling who watches the chat", () => changed(row.chatId)); // a graph step waits until its agent knows
  } catch (e) { console.error("[vault] agent not woken:", row.chatId, row.agentId, e?.message || e); } finally { telling.delete(id); }
}
/** This agent is there again (picked up after a restart): what it is owed. */
export function tellLogins(chatId, agentId) {
  for (const row of store.loginsToTell()) if (row.chatId === chatId && row.agentId === agentId) void tell(row.id);
}

// ── The browser ──────────────────────────────────────────────────────────────────────────────────────────────────────────────
const targetOf = (row) => ({ chatId: row.chatId, agentId: row.agentId, dynRun: row.dynRun, profile: row.profile, instance: row.instance, url: row.url, ...(row.projectId === null ? {} : { projectId: row.projectId || null }) });
const originForm = (o) => { try { const u = new URL(o); return (u.protocol === "https:" || u.protocol === "http:") && u.origin === o; } catch { return false; } };
/** An address without what may stand in it: no user, no query, no fragment. */
export const plainUrl = (url) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? `${u.origin}${u.pathname}`.slice(0, 2000) : ""; } catch { return ""; } };

/** What belongs to a status: a number or the name of a host, and nothing else gets through. */
export const detailOf = (o) => (typeof o?.detail === "string" && DETAIL_FORM.test(o.detail) ? o.detail : "");

/**
 * What stands in the agent's browser now → `{ browser, url, origin, topOrigin, purpose, fields }` or `{ code, detail }`. `codeNext`: name and password
 * are filled in already, or were never asked for. On a page with all three fields they still stand there, and only the code is missing.
 */
async function look(target, { codeNext = false } = {}) {
  const half = loginBrowser();
  if (!half) return { code: "unsupported" };
  let seen;
  try { seen = await half.measure(target); } catch { console.error("[vault] measuring the page failed:", target.chatId, target.agentId); return { code: "unsupported" }; }
  if (seen?.code) return { code: ["browser_missing", "after_a_step"].includes(seen.code) || STATUSES.includes(seen.code) ? seen.code : "unsupported", detail: detailOf(seen), covered: seen.code === "no_form" && seen.covered === true };
  if (!seen || !originForm(seen.origin) || !originForm(seen.topOrigin)) return { code: "unsupported" };
  const there = FIELDS.filter((f) => f !== "new-password" && seen.fields?.includes(f)); // a login is asked for here, never a password that is made up
  if (!there.length) return { code: "no_form" };
  // A code beside a password is a request of its own, after this one.
  const fields = there.length > 1 ? there.filter((f) => (f === "code") === (codeNext && there.includes("code"))) : there;
  return { ...(seen.projectId === undefined ? {} : { projectId: seen.projectId || "" }), browser: String(seen.browser || ""), url: plainUrl(seen.url), origin: seen.origin, topOrigin: seen.topOrigin, purpose: fields[0] === "code" ? "code" : "login", fields };
}

// ── The tool call ────────────────────────────────────────────────────────────────────────────────────────────────────────────
const NOTES = {
  signed_in: "Signed in. Look at the page again and go on with your task. If the sign-in was in a window that another page had opened, that page has not heard of it: load it again, or click there once more.",
  taken_over: "A person says they signed in by hand in this browser. Look at the page again before you go on.",
  declined: "The person said no. Do not ask again for this website until they write to you; go on without it, or say what is missing because of it.",
  withdrawn: "Nobody waits for this sign-in any more.",
  waiting: "A person has to answer, and nobody knows when. End your turn now, without a summary of what is still open: you are woken with the result. Do not ask again, do not look for another way in, and never ask for a password in the chat.",
  sent: "The form was filled in and sent, but whether it worked could not be told. Look at the page once: if you are signed in, go on with your task. If not, end your turn: a person has been asked to look, and you are woken with the result. Do not ask for this website again by yourself.",
  page_changed: "Your browser stands on another website than the one you asked for. If you still need a sign-in, open its page and ask again.",
  too_many: `${OPEN_MAX} sign-ins of this chat, its agents, its child chats and the chats that work on the same task already wait for a person, more are not asked for at once. Go on with something else, or end your turn and say so.`,
  browser_missing: "You have no browser open. Open the page with the sign-in form first, then ask again.",
  browser_busy: "Another agent already waits for a sign-in in this browser. Go on with something else, or end your turn and say so.",
  no_form: "There is no sign-in form on the page. Go to the page where the user name or the password is typed in, then ask again.",
  after_a_step: "The form is only there after a click or a first step, it is not there when the address of the page is loaded. Find the address at which the form for the user name or the password stands by itself, open it, then ask again. If there is none, say so; the person can sign in by hand in the browser.",
  ambiguous: "There is more than one sign-in form on the page. Go to a page that has only the one you need, then ask again.",
  foreign_frame: "The form stands in a frame that does not belong to the page, it is not filled in. Open the sign-in page itself, then ask again.",
  unsupported: "The form on this page cannot be filled in. Say so; the person can sign in by hand in the browser.",
  timeout: "The page did not answer in time, and nothing was typed. Look at it: a dialog may stand open, or it may still be loading. Then ask again, once. If it stays like that, say so.",
  certificate_warning: "Somebody clicked a certificate warning away in this browser, for {}. As long as the browser remembers that, no password is typed in it: whoever answers for that host could read along. It has forgotten it as soon as it was closed and opened again. If this is your own browser, close it, open the page again and ask again, and do not click such a warning away. Otherwise say so to the person.",
};
const COVERED = "There is a sign-in form on the page, but something lies over it, such as a cookie banner. Close that first, then ask again.";
/** What an agent hears while a person is asked again, because of how the last try ended. */
const TRIED = {
  unknown: NOTES.sent,
  second_step: "The password was sent, and the website speaks of a second step: an approval on the phone, a choice, a confirmation. A person has been asked to do it in this browser. End your turn, you are woken with the result. Do not ask for this website again by yourself.",
  name_missing: "Nothing was typed: the page asks for a user name, and the login a person or a permission gave has none. A person has been asked. End your turn, you are woken with the result.",
  too_long: "Nothing was typed: what was to go in is longer than its field on this page takes ({} characters). A person has been asked. End your turn, you are woken with the result.",
  certificate_warning: NOTES.certificate_warning,
};
const say = (note, detail) => note.replace("{}", detail || "a host");
const answerOf = (status, site = null, detail = "") => ({ status, ...(site ? { site } : {}), note: say(NOTES[status] || NOTES.unsupported, detail) });
const answerFor = (row) => ({ ...answerOf(row.ended === "withdrawn" && row.wake ? "page_changed" : row.ended || "waiting", hostOf(row.origin)),
  // It still waits for a person, but what it waits for may be there already.
  ...(!row.ended && row.state === "waiting" && TRIED[row.status] ? { note: say(TRIED[row.status], row.detail) } : {}) });
/** What an agent reads that is woken — the same object its call would have returned. */
export const wakeText = (row) => `The sign-in you asked for with cbase_login is over:\n${JSON.stringify(answerFor(row))}`;

/** Is a request of the same work as this one — asked for the same origin, or in the family of its chat? `work`: `{ chatId, workOrigin }`. */
function sameWork({ chatId, workOrigin: origin }) {
  const family = new Set(chatFamily(chatId));
  return (r) => r.workOrigin === origin || family.has(r.chatId);
}
/** Did a person say no to the website of this form or of its page for this work, and has nobody written since? */
function declinedBefore({ chatId, workOrigin: origin }, seen) {
  const here = [websiteOf(seen.origin), websiteOf(seen.topOrigin)];
  const refused = store.declinedLogins(chatFamily(chatId), origin).filter((r) => here.includes(websiteOf(r.origin)));
  if (!refused.length) return false;
  const chats = chatsOfTheWork(chatId, origin);
  return refused.some((r) => {
    const all = [...new Set([...chats, r.chatId])];
    return !store.personWrote(all, { after: r.cardRow, since: r.endedAt }) && !store.boardPersonSpoke(all, r.endedAt);
  });
}
/** The person refused the website the browser stands on now: that is what the card and the agent learn. */
const endRefused = (row, seen) => end(row, "declined", { at: seen });

/**
 * The call of `cbase_login`. `who`: `{ chatId, agentId, agentName, dynRun, profile, instance }`; `gone()`: does nobody hear the answer
 * any more — has the caller hung up, or is the turn it called in over or being stopped? → the answer for the agent, without anything of a value.
 *
 * It measures first, also when the agent waits already: the same website and purpose ⇒ the request that is there; another one ⇒ the old
 * request is withdrawn and a new one asked, with the words written for it. While a form is being filled in, the call waits for that.
 */
export async function askLogin(who, { reason, url = "", account = "" }, { gone = () => false } = {}) {
  const words = oneLine(reason, REASON_MAX);
  if (!words) throw Object.assign(new Error("reason is missing: one sentence for the person, what you need the sign-in for."), { status: 400 });
  const mine = () => store.openLogins(who.chatId, who.agentId)[0] || null;
  let row = mine();
  let asked = false;
  if (row?.state !== "filling") {
    const before = row, began = Date.now();
    const seen = await look({ ...who, url: String(url || ""), reopen: false }, { codeNext: row?.purpose === "code" });
    // The look took time, and nothing is written for somebody who was stopped, has ended or fell with its chat meanwhile: its end has
    // already withdrawn what there was. From here to the call everything is synchronous.
    if (gone() || !store.getChat(who.chatId)) return answerOf("withdrawn");
    row = mine(); // asked twice at once, or a value came meanwhile
    // It was signed in while the page was looked at: what was seen is the page from before, and that is the answer.
    const well = row ? null : store.loginEndedWell(who.chatId, who.agentId, before ? before.createdAt : began);
    if (well && (seen.code || sameSites(well, seen))) return answerFor(well);
    if (row?.state !== "filling" && seen.code) return { ...answerOf(seen.code, null, seen.detail), ...(seen.covered ? { note: COVERED } : {}) };
    if (row?.state === "waiting" && !(sameSites(row, seen) && row.purpose === seen.purpose)) { end(row, "withdrawn"); row = null; }
    // The page is one again that can be filled in: said on the card, and announced, so that a standing permission can answer. As a new
    // request where a value was given for this one: the gateway answers none twice without asking.
    const now = row?.state === "waiting" && PAGE_STATUSES.includes(row.status) ? lookedAt(row, seen) : null;
    if (now) {
      if (store.loginOutcomes(row.id).length) row = follow(row, now) ?? row;
      else { row = change(row.id, now) ?? row; announce(row); }
    }
    if (!row) {
      const site = hostOf(seen.origin);
      if (seen.browser && store.openLogins().some((r) => r.browser === seen.browser)) return answerOf("browser_busy", site);
      const work = { chatId: who.chatId, workOrigin: workOrigin(who.chatId) };
      if (declinedBefore(work, seen)) return answerOf("declined", site);
      if (store.openLogins().filter(sameWork(work)).length >= OPEN_MAX) return answerOf("too_many", site);
      const now = Date.now();
      const { agentId, agentName = "", dynRun = "", profile = "", instance = "" } = who;
      row = store.addLoginRequest({
        ...work, agentId, agentName: oneLine(agentName, NAME_MAX), dynRun, profile, instance, projectId: (instance ? instance.split("/")[0] : store.getChat(who.chatId).projectId) || "", ...seen, id: newId(), signIn: newId(), reason: words,
        account: oneLine(account, ACCOUNT_MAX), state: "waiting", beganAt: now, createdAt: now, updatedAt: now,
      });
      asked = true;
      holdOn(row);
      publish(row);
      announce(row);
    }
  }
  store.changeLoginRequest(row.id, { askedAt: Date.now() });
  return inCall(row.signIn, () => !asked || gone());
}

/**
 * Waits in the call, briefly: a standing permission answers in seconds, a person does not. `unsure()`: is it uncertain that whoever waits
 * for this sign-in hears the answer of this call? Then it is woken as well — told twice does no harm. Certain is only the call that asked,
 * while its turn lasts: a later one may come from anybody who holds the instance's token.
 */
function inCall(signIn, unsure) {
  return new Promise((resolve) => {
    let grace = null, seen = "";
    const call = { changed: () => look2() };
    const total = setTimeout(() => finish(null), callMs());
    const finish = (row) => {
      clearTimeout(total);
      clearTimeout(grace);
      const all = calls.get(signIn);
      all?.delete(call);
      if (!all?.size) calls.delete(signIn);
      const now = row || store.loginOf(signIn);
      if (!now) return resolve(answerOf("withdrawn"));
      if (now.ended && !unsure()) store.loginTold(now.id);
      resolve(answerFor(now));
    };
    const look2 = () => {
      const row = store.loginOf(signIn);
      if (!row || row.ended) return finish(row);
      const key = `${row.id} ${row.state} ${row.status}`;
      if (key === seen) return;
      seen = key;
      clearTimeout(grace);
      if (row.state === "filling") return;
      if (stateOf(row) === "result") return finish(row); // it did not work: now a person has to look
      grace = setTimeout(() => finish(null), graceMs());
    };
    if (!calls.has(signIn)) calls.set(signIn, new Set());
    calls.get(signIn).add(call);
    look2();
  });
}

// ── The gateway's side ───────────────────────────────────────────────────────────────────────────────────────────────────────
export const refuse = (status, code, more = {}) => ({ status, body: { error: code, code, ...more } });
const missing = (row) => (!row ? refuse(404, "UNKNOWN") : row.state === "ended" ? refuse(410, "OVER") : null);
export const domainsOf = (list) => [...new Set((Array.isArray(list) ? list : []).filter((d) => typeof d === "string" && d.length <= 253 && DOMAIN_FORM.test(d)))].slice(0, DOMAINS_MAX);
/** Exactly strings for fields that were asked for. A control character would press a key in the page. */
export const fits = (value, fields) => Boolean(value) && typeof value === "object" && !Array.isArray(value) 
  // A field is left out where the login has nothing for it, and that can only be the user name.
  && fields.every((f) => f === "username" || Object.hasOwn(value, f))
  && Object.entries(value).every(([k, v]) => fields.includes(k) && typeof v === "string" && v.length > 0 && v.length <= VALUE_MAX && !/[\u0000-\u001f\u007f]/.test(v));

export const loginGate = {
  /** Everything that waits for an answer now, the newest first. */
  waiting: () => ({ status: 200, body: { requestIds: store.openLogins().filter((r) => r.state === "waiting").reverse().map((r) => r.id) } }),

  async open(id, { nonce } = {}) {
    if (!fromBase64url(nonce, FORM.openingNonceBytes)) return refuse(400, "BODY");
    const before = store.loginRequest(id);
    if (missing(before)) return missing(before);
    if (before.state !== "waiting" || openings.has(nonce)) return refuse(409, "BUSY");
    const seen = await look({ ...targetOf(before), reopen: true }, { codeNext: before.purpose === "code" });
    const row = store.loginRequest(id); // the look took time
    if (missing(row)) return missing(row);
    if (row.state !== "waiting" || openings.has(nonce)) return refuse(409, "BUSY");
    if (seen.code) {
      const status = PAGE_STATUSES.includes(seen.code) ? seen.code : "no_form", detail = seen.detail || "";
      if (row.status !== status || (row.detail || "") !== detail) change(id, { status, detail });
      return refuse(409, "NO_FORM", { status, ...(detail ? { detail } : {}) });
    }
    // The agent has gone elsewhere since it asked. To a website the person refused: that is the answer. To another one: what it wrote for
    // the person was not about that website, it has to ask anew.
    if (declinedBefore(row, seen)) { endRefused(row, seen); return refuse(410, "OVER"); }
    if (!sameSites(row, seen)) { end(row, "withdrawn", { tellWhy: "page_changed" }); return refuse(410, "OVER"); }
    holdOn(row);
    const { origin, topOrigin, purpose, fields } = seen, now = lookedAt(row, seen);
    if (now) change(id, now);
    const mine = [...openings].filter(([, o]) => o.requestId === id);
    if (mine.length >= OPENED_MAX) dropOpening(mine[0][0]);
    const receiver = newReceiver();
    const timer = setTimeout(() => dropOpening(nonce), OPENING_MS);
    timer.unref?.();
    // Whose logins may be offered: whose sign-ins the browser has that is filled in, wherever its chat has been moved since.
    const projectId = seen.projectId ?? row.projectId ?? (row.instance ? row.instance.split("/")[0] : store.getChat(row.chatId)?.projectId || "");
    openings.set(nonce, { requestId: id, receiver, origin, topOrigin, purpose, fields, projectId, timer });
    const chat = store.getChat(row.chatId);
    return { status: 200, body: {
      requestId: id, purpose, origin, topOrigin, workspaceId: chat?.workspaceId || null, projectId: projectId || null,
      chatId: row.chatId, agentId: row.agentId || null, reason: row.reason, fields, limits: null, publicKey: receiver.publicKey,
    } };
  },

  deliver(id, { grantId, nonce, origin, entryId, sealed, standing } = {}) {
    const row = store.loginRequest(id);
    if (missing(row)) return missing(row);
    if (typeof grantId !== "string" || !GRANT_FORM.test(grantId) || !fromBase64url(nonce, FORM.openingNonceBytes) || typeof entryId !== "string" || !ENTRY_FORM.test(entryId)) return refuse(400, "BODY");
    if (row.state !== "waiting") return refuse(409, "BUSY");
    const opening = openings.get(nonce);
    if (!opening || opening.requestId !== id) return refuse(410, "NONCE");
    if (origin !== opening.origin) return refuse(409, "ORIGIN");
    const value = opening.receiver.open(sealed, { grantId, nonce, origin, entryId });
    dropOpening(nonce); // a key opens one value, whatever came of it
    if (typeof value?.code === "string") value.code = value.code.replace(/\s/g, ""); // "123 456" is how people read it, no website takes it
    if (!fits(value, opening.fields)) return refuse(400, "SEALED");
    if (!store.takeLoginDelivery(id, grantId, Date.now())) return refuse(409, "BUSY");
    dropOpenings(id);
    noticeOver(id); // answered; if it does not work, the person is called again (landed)
    const taken = store.loginRequest(id);
    if (standing === true) quiet("telling of a use without asking", () => usedNotice(taken));
    quiet("showing the card", () => publish(taken));
    callsChanged(taken);
    void carry(taken, grantId, opening, value, entryId !== "-");
    return { status: 200, body: { accepted: true } };
  },

  decline(id) {
    const row = store.loginRequest(id);
    if (missing(row)) return missing(row);
    if (row.state !== "waiting") return refuse(409, "BUSY");
    end(row, "declined");
    const { origin, chatId } = row;
    // No is no for everybody of the same work who waits for the same website; one whose form is being filled in was approved on its own.
    const site = websiteOf(row.origin);
    for (const r of store.openLogins().filter(sameWork(row))) if (r.state === "waiting" && websiteOf(r.origin) === site) end(r, "declined");
    return { status: 200, body: { origin, chatId } };
  },

  outcomes(id) {
    const list = store.loginOutcomes(id);
    if (!list.length && !store.loginRequest(id)) return refuse(404, "UNKNOWN");
    return { status: 200, body: { outcomes: list } };
  },
};

/** Has the form filled in and works out what follows from it. `login`: the value is one of the vault, not typed by hand. Never throws. */
async function carry(row, grantId, { origin, topOrigin, purpose, fields, projectId }, value, login) {
  const mine = era;
  const stop = new AbortController();
  fills.set(row.id, stop);
  let out = null, timer = null;
  try {
    const overdue = new Promise((resolve) => { timer = setTimeout(() => { stop.abort(); resolve({ status: "unknown" }); }, fillMs()); timer.unref?.(); });
    // In a turn of its own: the gateway has its answer before the form is touched. From the call on only the browser half holds the value.
    const filled = Promise.resolve().then(() => { const once = value; value = null; return loginBrowser().fill({ ...targetOf(row), id: row.id, grantId, purpose, fields, origin, topOrigin, projectId, login, signal: stop.signal }, once); });
    out = await Promise.race([filled, overdue]);
  } catch { console.error("[vault] filling in the form failed:", row.id); } // without the reason: it could quote the value
  clearTimeout(timer);
  if (era !== mine) return; // the next start reports it as unknown
  fills.delete(row.id);
  const status = STATUSES.includes(out?.status) ? out.status : "unknown";
  try { await landed(row.id, grantId, status, domainsOf(out?.domains), detailOf(out)); } catch { console.error("[vault] booking the outcome failed:", row.id); }
}

async function landed(id, grantId, status, domains, detail) {
  const mine = era;
  // "Another website" is only said where its form was found: without it the card would name the one that was just approved.
  let next = null;
  if (status === "other_site") {
    const from = store.loginRequest(id);
    if (from && !from.ended) next = await look({ ...targetOf(from), reopen: false });
    if (era !== mine) return; // the next start reports it as unknown
    if (!next || next.code) status = "unknown";
  }
  store.setLoginOutcome(grantId, status, domains, detail);
  broadcast({ type: "login-outcome", id }); // before anything new is announced: the gateway books it first
  const row = store.loginRequest(id);
  if (status === "signed_in" && row?.purpose === "code") succeeded(row, domains);
  if (!row || row.ended) return; // stopped meanwhile: the outcome counts, nobody waits
  if (status === "signed_in") return void end(row, "signed_in");
  if (declinedBefore(row, row)) return void end(row, "declined"); // said meanwhile, at another card
  const goOn = (seen) => void (declinedBefore(row, seen) ? endRefused(row, seen) : follow(row, { ...seen, status }));
  if (status === "other_site") return goOn(next);
  if (status === "code_needed" && row.purpose !== "code") {
    const seen = await look({ ...targetOf(row), reopen: false }, { codeNext: true });
    if (era !== mine || store.loginRequest(id)?.state !== "filling") return;
    if (!seen.code && seen.purpose === "code") return goOn(seen);
    // The code field is known from the outcome, even if the page was not measured in time.
    return void follow(row, { purpose: "code", fields: ["code"], status });
  }
  change(id, { state: "waiting", status, detail });
  noticeNow(id);
}

// ── A person at the card, and everything that ends the waiting ───────────────────────────────────────────────────────────────
const refusedAt = (row, chatId) => {
  if (!row || row.chatId !== chatId) return { status: 404, body: { error: T("This sign-in no longer exists") } };
  if (row.state !== "waiting") return { status: 409, body: { error: row.ended ? T("This sign-in is already over") : T("The form is being filled in right now"), card: cardFrom(row) } };
  return null;
};
/** "Done": the person signed in by hand. → `{ status, body }` */
export function loginDone(chatId, cardId) {
  const row = store.loginOf(cardId), refused = refusedAt(row, chatId);
  if (refused) return refused;
  const card = cardFrom(row);
  // Nobody can have done anything in a locked browser, and the end would throw away what waits there.
  if (!card.actions.includes("done")) return { status: 409, body: { error: T("The browser is locked until the one-time code is there"), card } };
  return { status: 200, body: { card: cardFrom(end(row, "taken_over")) } };
}
/** The person wants to sign in by hand although the browser is kept for a code: that is given up, and the card says what stands there now. */
export async function loginAnew(chatId, cardId) {
  const before = store.loginOf(cardId), refused = refusedAt(before, chatId);
  if (refused) return refused;
  try { await loginBrowser()?.giveUp?.(before.browser); } catch { console.error("[vault] giving up the page failed:", before.id); }
  const seen = await look({ ...targetOf(before), reopen: false });
  const row = store.loginOf(cardId), late = refusedAt(row, chatId); // both took time
  if (late) return late;
  const there = seen.code || !sameSites(row, seen)
    ? { purpose: "login", fields: ["username", "password"], status: seen.code && PAGE_STATUSES.includes(seen.code) ? seen.code : null, detail: seen.detail || "" }
    : lookedAt(row, seen) ?? {};
  return { status: 200, body: { card: cardFrom(change(row.id, there)) } };
}

/** Nobody waits any more: an agent that ended or was stopped (`agentId`), the main agent (""), or everybody in the chat (null). */
export function withdrawLogins(chatId, agentId = null) {
  let n = 0;
  for (const row of store.openLogins(chatId, agentId)) if (end(row, "withdrawn")) n++;
  // An answer that was still on its way to an agent that is gone.
  if (agentId) for (const row of store.loginsToTell()) if (row.chatId === chatId && row.agentId === agentId) store.loginTold(row.id);
  return n;
}
/** The chat falls: its rows go with it, here only what lives in the process. */
export function loginsChatClosed({ chatId }) { withdrawLogins(chatId); }

// ── Start and end of the server run ──────────────────────────────────────────────────────────────────────────────────────────
/** Everything in memory falls. What was being filled in stands in the table as under way. */
export function endLogins() {
  era++;
  for (const nonce of [...openings.keys()]) dropOpening(nonce);
  for (const t of noticeTimers.values()) clearTimeout(t);
  noticeTimers.clear();
  for (const f of fills.values()) f.abort();
  fills.clear();
  calls.clear();
  holds.clear();
}

/**
 * BEFORE the server listens: a form that was being filled in when the last one ended — nobody knows, so `unknown`, never again by itself.
 * Afterwards a delivery under way is one of this server, and the gateway may bring one as soon as it listens.
 */
export function settleLogins() {
  store.dropLoginOutcomes(Date.now() - OUTCOME_KEEP_MS);
  for (const d of store.loginDeliveriesUnderWay()) {
    store.setLoginOutcome(d.grantId, "unknown", []);
    unreported.push(d.requestId);
    if (store.loginRequest(d.requestId)?.state === "filling") change(d.requestId, { state: "waiting", status: "unknown" });
  }
}
const unreported = []; // settled before anybody could hear it

/**
 * After a start, when agents and workflows are back. What waited goes on waiting (the gateway asks for the list when it connects).
 * `alive(row)`: does the agent still exist? The main agent of a chat always does.
 */
export function resumeLogins(alive) {
  for (const id of unreported.splice(0)) broadcast({ type: "login-outcome", id });
  for (const row of store.openLogins()) {
    if (row.agentId && !alive(row)) { end(row, "withdrawn"); continue; }
    if (stateOf(row) === "result") noticeNow(row.id); else noticeSoon(row.id);
  }
  for (const row of store.loginsToTell()) {
    if (!row.agentId || alive(row)) void tell(row.id);
    else if (store.loginTold(row.id)) changed(row.chatId);
  }
}

export { loginOffered };
/** Test seams: how many private keys are held, and the notices that are waiting for their moment. */
export const openingCount = () => openings.size;
export const noticesNow = () => { for (const id of [...noticeTimers.keys()]) noticeNow(id); };
