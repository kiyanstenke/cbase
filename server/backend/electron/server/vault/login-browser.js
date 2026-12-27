// The browser half of a sign-in, for whoever waits for one: whose browser it is, what form stands in it, and the filling. This is the only file
// of the folder that knows chats and agents; page.js and fill.js know browsers and tabs.
//
//   measure(target)      looks NOW → { browser, url, origin, topOrigin, fields } or { code, detail? }: `browser_missing`, `after_a_step`, or a status of
//                        the gateway's list
//   fill(request, value) types it in, once → { status, domains, detail? }
//   kept(browser)        does it wait for a one-time code, locked?   giveUp(browser) ends that, → when it is unlocked
//   hold(target)         keeps the browser of an agent whose run has ended → a function that lets go
//   settled(target, origin, done)  the card is over; `done`: a person says they have signed in there
//
// `target`: { chatId, agentId ("" = the chat's main agent), profile (of its MCP server), instance, url, reopen }. `url` only chooses the tab; what counts
// is what is measured there. `request`: the target and { purpose, fields, origin, topOrigin, login, signal }. `value` is emptied when it is typed.
//
// A look is not locked: the agent is in its call and a person may be watching. It changes nothing, and nothing is typed because of it — the
// fill loads the page anew and measures again under the lock. That is why the look does the same, in a tab nobody sees (page.js `measureAnew`): a form
// that is only there after a click or a first step would be approved by a person and then not be found. What the fill will find is what is reported.
import { warnedNow } from "../browser-lock-profile.js";
import { agentsTab, ensureUserBrowser, findAgentBrowser, findChatBrowser, getBrowser, holdBrowser } from "../browsers.js";
import { chatBrowserTarget } from "../devtools/user-browser.js";
import { openAgentBrowser } from "../devtools/agent-browser.js";
import { instanceIdentifierOf, instanceOfChat } from "../runs/instance.js";
import { locationForChat, locationForProject, playwrightProfileRoot } from "../runs/runtime-location.js";
import * as store from "../store.js";
import { fillForm, measureHeld, pickTab, releaseHeld } from "./fill.js";
import { measureAnew, measureTab } from "./page.js";

const LOOK_MS = 8_000; // the gateway waits 15 s for the answer, and a browser may have to start first
const measuredIn = new Map(); // browser id → the tab of the last look

// The own browser of the agent, or the chat's for its main agent (the one it works in stands first, as for its screenshots, captures.js).
function browserOf({ chatId, agentId = "", profile = "" }) {
  return findAgentBrowser(`chat-${agentId ? profile || `${chatId}-agent-${agentId}` : chatId}`) || (agentId ? null : findChatBrowser(chatId));
}
// Gone since the agent asked: the same profile again, with its sign-ins, at the page it was on.
async function reopened({ chatId, agentId = "", profile = "", instance = "", projectId }) {
  const chat = store.getChat(chatId);
  if (!chat) return null;
  if (!agentId) {
    const row = chat.projectId ? instanceOfChat(chat, locationForChat(chat)) : null;
    if (instance && (instanceIdentifierOf(row) || "") !== instance) return null; // the chat has moved, its browser is another one
    return getBrowser((await ensureUserBrowser({ ...chatBrowserTarget(chat, { instance: row }), replace: false })).id);
  }
  const root = playwrightProfileRoot(instance ? locationForProject(instance.split("/")[0]) : locationForChat(chat));
  return getBrowser(await openAgentBrowser({ chatId, agentId, profileKey: profile || `${chatId}-agent-${agentId}`, workspaceId: chat.workspaceId, root, instance, projectId }));
}

const projectOf = (s) => s.logins?.projectId ?? null;
const pagesOf = (s) => [...s.tabs.values()].map((t) => ({ targetId: t.targetId, type: "page", url: t.url }));

async function measure(target) {
  let s = browserOf(target);
  if (!s && target.reopen) s = await reopened(target).catch(() => null);
  if (!s) return { code: "browser_missing" };
  const waits = measureHeld(s.id);
  if (waits) return { browser: s.id, projectId: projectOf(s), ...waits };
  if (s.lock) return { code: "timeout" }; // another sign-in is being filled in here
  const until = Date.now() + LOOK_MS;
  let tab = pickTab(pagesOf(s), target.url, [measuredIn.get(s.id), agentsTab(s)?.targetId, s.activeTargetId]);
  if (target.reopen && target.url && !pagesOf(s).some((t) => sameAddress(t.url, target.url))) {
    const { targetId } = await s.cdp.send("Target.createTarget", { url: target.url });
    tab = { targetId };
  }
  if (!tab) return { code: "no_form" };
  let late = null;
  const deadline = new Promise((r) => { late = setTimeout(r, LOOK_MS, { code: "timeout" }); });
  // A page that was just opened builds itself: look again until there is a form, or the time is over.
  let stop = false;
  const look = (async () => {
    for (let seen = null; ; await new Promise((r) => { setTimeout(r, 150); })) {
      seen = await measureTab(s.cdp, tab.targetId).catch(() => ({ code: "no_form" }));
      // Whether a script takes the form over is known when the page is complete.
      if ((seen.code !== "no_form" && seen.code !== "unsupported") || stop || (tab.url && (seen.code === "no_form" || Date.now() > until - LOOK_MS / 2))) return seen;
    }
  })();
  const seen = await Promise.race([look, deadline]);
  stop = true;
  clearTimeout(late);
  if (seen.code) return { code: seen.code === "timeout" && !tab.url ? "no_form" : seen.code, ...(seen.covered ? { covered: true } : {}) };
  const login = tab.url && seen.fields.join() !== "code"; // the page with a code belongs to a sign-in under way: it is not asked for once more
  // What the lock would refuse later is known now, before anybody is asked.
  const [anew, warned] = await Promise.all([login ? measureAnew(s.cdp, seen.url, until).catch(() => null) : null, warnedNow(s.cdp)]);
  if (warned.length) return { code: "certificate_warning", detail: warned[0] };
  if (anew?.code) return anew;
  if (s.lock) return { code: "timeout" }; // meanwhile
  measuredIn.set(s.id, tab.targetId);
  return { browser: s.id, projectId: projectOf(s), ...seen, ...anew };
}
const sameAddress = (a, b) => { try { const x = new URL(a), y = new URL(b); return x.origin === y.origin && x.pathname === y.pathname; } catch { return false; } };

async function fill(request, value) {
  const s = browserOf(request);
  // Gone, or begun anew meanwhile with the sign-ins of another place: a login of this one is not for it.
  if (!s || (request.projectId !== undefined && (request.projectId || null) !== projectOf(s))) { for (const k of Object.keys(value)) value[k] = ""; return { status: "page_changed", domains: [] }; }
  const tab = measuredIn.get(s.id);
  measuredIn.delete(s.id);
  return fillInto(s, request, value, tab);
}
/** Type `value` into tab `tab` of browser `s`, and tell the keeper of its cookies → as `fillForm`. Also for a person at the browser (human.js). */
export async function fillInto(s, request, value, tab) {
  const host = new URL(request.origin).hostname;
  await s.logins?.typing(host, { login: request.login === true, code: request.purpose === "code" || request.fields.join() === "code" });
  const out = await fillForm(s.id, request, value, { tab });
  await s.logins?.typed(host, out.status, out.domains);
  return out;
}
async function settled(target, origin, done) { await browserOf(target)?.logins?.settled(new URL(origin).hostname, done); }

function hold(target) {
  const s = browserOf(target);
  const kept = s && holdBrowser(s.id);
  // From here on a person may do it by hand, and says no more than "Done".
  if (target.url) s?.logins?.asked?.(new URL(target.url).hostname);
  return () => { if (s) { measuredIn.delete(s.id); void releaseHeld(s.id); } kept?.release(); };
}

/** The sign-in that waits for its code in `browser` is given up, and a person begins one of their own on the fresh page: what they do there is not what the password before it came to. */
async function giveUp(browser) {
  const waits = measureHeld(browser);
  if (waits) getBrowser(browser)?.logins?.startAnew(new URL(waits.origin).hostname);
  await releaseHeld(browser);
}

export const loginBrowserHalf = Object.freeze({ measure, fill, hold, settled, kept: (browser) => measureHeld(browser) !== null, giveUp });
