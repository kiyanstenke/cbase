// Streamed browsers: server-side Chromium, controlled over CDP and shown as its whole display — every browser runs headful on a
// virtual display of its own (cbase-display-run), streamed as H.264 over a WebSocket with input back (browser-display.js). Two kinds:
//  • kind "user":  the browser tab (workspace/project). We start Chromium ourselves (headless only without a display, e.g. on a
//    developer's Mac), with a persistent profile per scope;
//    its sign-ins are kept beside it (logins/session.js). The browser runs in the same network as the hosted apps (in the container or locally), so it reaches
//    localhost services the client machine does not see.
//  • kind "agent": the own browser of a subagent, of a workflow agent, or of a main agent that does not work in its chat's browser
//    (devtools/user-browser.js). It starts with the agent's first browser tool call and ends with its last connection.
// Both belong to B: started by browser-launch.js, in the project container if the project is converted, and driven over a pipe that only
// B holds. The agents' Playwright MCP servers come in as WebSockets with a ticket (cdpAccept; browser-gate.js, browser-tickets.js) —
// watching and intervening goes on next to them.
import { CLIENT_MESSAGE_MAX, LOCKED } from "./browser-gate.js";
import { readAddress } from "./browser-gate-methods.js";
import { CLOSE_MS, LEAVE_MS } from "./browser-lock-leave.js";
import { profileLeadsElsewhere } from "./browser-lock-profile.js";
import { leaveWarnings } from "./browser-warnings.js";
import { launchBrowser, profilePrepare, resolveChromium } from "./browser-launch.js";
import { browserTicket, browserTicketAlive, onTicketExpired } from "./browser-tickets.js";
import { endGroup, killAllGroups } from "./runtime/process-group.js";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { profileLockAlive, profileParts } from "./browser-profiles.js";
import { T } from "./i18n.js";
import { CDP_UPGRADE, STREAM_UPGRADE, upgradeWay } from "./runtime/upgrade-way.js";
import { inputArrived, insertAtFocus } from "./browser-text.js";
import { DISPLAY_SCALE, clampSize, createCapture, createInput, createProbe, VIEWER_BEHIND_BYTES, wireFrame } from "./browser-display.js";
import { browserBackgroundMin } from "./browser-background-setting.js";
import { WebSocketServer } from "ws";
import { readFromRuntimeFolder, writeInRuntimeFolder } from "./runs/runtime-write.js";

export { resolveChromium };

// Where a browser runs: "" = B, otherwise the project container of this instance (the form of runs/instance.js instanceIdentifierOf).
const placeOf = (inst) => (inst ? inst.identifier || `${inst.projectId}/${inst.instance || "main"}` : "");
// The streamed browsers run HEADFUL on a virtual display of their own and are watched as one H.264 stream per browser
// (browser-display.js: why, the wire, the measurements). Without a display (a developer's Mac, `displayRunner()` null) a user browser
// starts headless as before and its viewers get no picture. The default window before the first viewer reports its size:
const WINDOW_START = Object.freeze({ w: 1280, h: 800 });
// Recordings (captures.js acquireFrameSink) still film a tab through the CDP screencast — one image per frame, acknowledged at once.
const RECORD_CAST = Object.freeze({ format: "jpeg", quality: 80, maxWidth: 1920, maxHeight: 1200, everyNthFrame: 1 });

// ── Session registry ─────────────────────────────────────────────────────────
const sessions = new Map(); // id -> Session
let changed = null; // callback for the global event stream (/api/events)
// What a person at a browser is offered to fill in or to save (vault/human.js): `changed(s)` after everything that decides whether somebody watches it, an agent is in it or it is locked,
// in the same step; `input(s, event)`; `joined(s, tell)`, what a viewer has missed; `ready(s)`, a promise: an agent may be let in.
let person = null;
export function setPersonSide(side) { person = side; }
const told = (s) => { try { person?.changed(s); } catch (e) { console.error("[browser] the side of the person failed:", e?.code || "failed"); } };
/** Is an agent in this browser, or does a turn hold it? */
export const agentInside = (s) => s.agentChats.size > 0 || s.cdp.clients.size > 0;
/** To everybody who watches browser `s`. */
export const tellViewers = (s, event, data) => broadcast(s, event, data);
/** B's own session on a tab. */
export const tabSession = (s, t) => connectTab(s, t);
/** Has tab `targetId` never had anything to do with another window (lockBrowser `alone`)? Asked without a lock. */
export const tabAlone = (s, targetId) => isAlone(s, s.cdp, targetId);
/** Before an agent is let into browser `id`: what a person was offered is gone, and no password cbase has put there stands in a page any more (vault/human.js). */
export const readyForAgent = async (id) => { const s = getBrowser(id); if (s) await person?.ready(s); };
export function onBrowsersChanged(cb) { changed = cb; }
// An agent browser carries its IDENTITY: `profile` (the profile folder, "chat-<chatId>" or "chat-<chatId>-agent-<agentId>") plus
// `chatId`/`agentId`. The `id` is that of a SESSION — one Chromium process — and the agent starts a new one per turn or workflow step
// (one @playwright/mcp per run; measured: after the next step the same browser had a new id, and the right chat bar, which hung on the
// id, silently fell back to its own browser). So whoever watches an agent chooses the profile, not the session. `activeAt` (ms, 0 =
// never) and `agentTab` say what the agent did last: opened a tab or changed an address (see rememberActivity).
const summarize = (s) => ({
  id: s.id, kind: s.kind, label: s.label, workspaceId: s.workspaceId || "", scopeKey: s.scopeKey || "",
  tabs: s.tabOrder.length,
  profile: s.profile || "", chatId: s.chatId || "", agentId: s.agentId || "", activeAt: s.activeAt || 0, agentTab: s.agentTab || "",
  // The chat whose main agent currently holds this OWN browser ("" = none) — with two, the one that held first.
  agentChat: s.agentChats?.size ? [...s.agentChats.keys()][0] : "",
});
export const listBrowsers = () => [...sessions.values()].filter((s) => !s.closed).map(summarize);
const notify = () => { try { changed?.(listBrowsers()); } catch {} };
// The list to all clients, bundled: a page that rewrites its address on a beat (pushState while scrolling) should not send an event
// per change to every open surface. GET /api/browsers computes unbundled.
function scheduleNotify(s) {
  if (s.notifyTimer) return;
  s.notifyTimer = setTimeout(() => { s.notifyTimer = null; if (!s.closed) notify(); }, 250);
  s.notifyTimer.unref?.();
}

// A tab = a page target (B attaches to every one for dialogs, connectTab). The viewers watch the BROWSER, not a tab: its display shows
// Chrome with its own tab row. `display`/`instance`: where the display runs (null without one); `capture`/`input`: the shared encoder
// and the xdotool channel while someone watches; `windowSize`: the window in CSS pixels the viewers asked for (the last one wins).
function makeSession({ id, kind, label, workspaceId, scopeKey, profileDir, proc, cdp, profile = "", chatId = "", agentId = "", display = null, instance = null, logins = null }) {
  return {
    id, kind, label, workspaceId, scopeKey, profileDir, proc, cdp, // cdp: the browser's gate (browser-gate.js)
    place: placeOf(instance),
    logins, // its cookies and Local Storage, from start to end (logins/session.js); null: it begins and ends as its profile is
    profile, chatId, agentId, // only kind "agent": the identity beyond the process (see summarize)
    activeAt: 0, agentTab: null, discovered: false, notifyTimer: null,
    tabs: new Map(), // targetId -> { targetId, title, url, sessionId|null, recorders:Set, casting:false }
    tabOrder: [], activeTargetId: null,
    viewers: new Set(), display, instance, capture: null, input: null, windowSize: null,
    idleTimer: null, closed: false, metaTimer: null, saveTimer: null, restoring: false, before: null, // see tabsSave
    unproven: false, // something was typed, and nobody knows whether all of it has arrived (allArrived)
    ours: new Set(), // pages of Chrome a lock has opened itself: no tabs (wireTargets)
    openers: new Map(), // targetId -> the target that opened it, also when one of them is gone (isAlone)
    tabCreation: null, // running createTarget of saveTab (never two replacement tabs)
    agentChats: new Map(), // only kind "user": chatId -> number of turns that hold it (holdForAgent)
    emptySince: Date.now(), // since when without viewers and hold (whoever yields first at the cap)
    end: null, // promise — the process is gone and its sign-ins are kept (endOf)
    holds: new Set(), // holdBrowser: whoever still needs the tabs
    returning: false, // only kind "agent": its client was cut by a lock and comes back with the next tool call
    parked: false, // only kind "agent": without a client, kept only by a hold (it counts in the cap then)
    lock: null, // lockBrowser: nobody but the holder reaches it
  };
}

// What an agent does right now the viewer sees only from outside — Playwright talks to the browser over ITS line, we hang next to it
// as a second client: a tab arises (browser_tabs new, a popup) or changes its address (navigation, also pushState). That is the
// "activity": the tab becomes the agent's (`agentTab`) and the active one — a screenshot or an action without a tab thus hits the
// tab the agent works in, and the list names it. (The active tab of an agent session used to stay the FIRST, and
// whoever watched saw the tab the agent had long left.) A title change alone does not count (pages with a ticking title).
//
// On the browser of a chat, while its main agent holds it (holdForAgent), human and agent work in the same browser. There the agent's
// tab is only MARKED (`agentTab`, `activeAt`), never made active: the human's view never jumps by itself.
// A change within HUMAN_MS after an input or action of the human (rememberHuman) is his, not the agent's — otherwise the mark would
// wander to the tab he is clicking in himself.
const HUMAN_MS = 3_000;
const rememberHuman = (s) => { if (s.kind === "user") s.humanAt = Date.now(); };
function rememberActivity(s, targetId) {
  if (!s.tabs.has(targetId) || s.lock) return; // during a lock it is not the agent
  if (s.kind === "agent") {
    if (!s.discovered) return;
    s.activeTargetId = targetId;
  } else if (s.kind !== "user" || !s.agentChats.size || Date.now() - (s.humanAt || 0) < HUMAN_MS) return;
  s.activeAt = Date.now();
  s.agentTab = targetId;
  scheduleMeta(s);
  scheduleNotify(s);
}

// Create a tab entry — ONE shape for both ways a tab becomes known: the targetCreated event (wireTargets) and the answer of
// Target.createTarget (newTab). Idempotent, because event and answer arrive in any order.
function registerTab(s, ti) {
  const known = s.tabs.get(ti.targetId);
  if (known) return known;
  const t = { targetId: ti.targetId, title: ti.title || "", url: ti.url || "", sessionId: null, recorders: new Set(), casting: false };
  s.tabs.set(ti.targetId, t);
  s.tabOrder.push(ti.targetId);
  if (!s.activeTargetId) s.activeTargetId = ti.targetId;
  scheduleMeta(s); notify();
  return t;
}

// Open a new tab and make it active (action newTab, replacement for the last tab).
async function newTab(s, url = "about:blank") {
  const r = await s.cdp.send("Target.createTarget", { url });
  const t = registerTab(s, { targetId: r.targetId, title: "", url });
  s.activeTargetId = r.targetId;
  scheduleMeta(s);
  return t;
}

// Create a replacement tab — only ONE createTarget at a time (s.tabCreation), on EVERY path: replacement tabs would otherwise pile up
// when targetDestroyed and a new viewer coincide or two closeTab calls arrive in parallel on the last tab (measured: two about:blank
// tabs from a double click on the ×).
function fallbackTab(s) {
  if (!s.tabCreation) s.tabCreation = newTab(s).finally(() => { s.tabCreation = null; });
  return s.tabCreation;
}

// A living user browser never has zero tabs. Without a tab the stream wrote "gone", the client called ensure(), ensure found the SAME
// session (it lives) and the next stream wrote "gone" again — the "reload tab" endless loop. Returns the active tab or creates an
// about:blank tab (fallbackTab). Not on shutdown: destroySession kills the process, the targets die one after the other, and each would
// otherwise request a replacement. Agent browsers belong to the run — there "without a tab" is a state.
function saveTab(s) {
  if (s.closed || s.kind !== "user") return Promise.resolve(null);
  const existing = s.tabs.get(s.activeTargetId) || [...s.tabs.values()][0];
  if (existing) return Promise.resolve(existing);
  return fallbackTab(s).catch(() => null);
}

// `agent`: the tab the agent last did something in (rememberActivity) — on an agent session and on the browser of a chat in which the
// main agent works, otherwise never.
function tabList(s) {
  return s.tabOrder
    .map((tid) => s.tabs.get(tid))
    .filter(Boolean)
    .map((t) => ({ id: t.targetId, title: t.title || "", url: t.url || "", active: t.targetId === s.activeTargetId, agent: Boolean(s.agentTab) && t.targetId === s.agentTab }));
}

// The tab list changed (debounced — targetInfoChanged fires often): save it. The viewers see Chrome's own tab row.
function scheduleMeta(s) {
  if (s.closed || s.metaTimer) return;
  s.metaTimer = setTimeout(() => {
    s.metaTimer = null;
    scheduleSaveTabs(s);
  }, 120);
  s.metaTimer.unref?.();
}

// Save the open tab URLs next to the profile → restore on the next start (only "user"). The profile of a relocated project
// (`<runtime>/browser-profiles/proj-<id>`) lies in the runtime folder the project container mounts rw — its Chromium runs there. A link
// in the place of cbase-tabs.json (`→ <data>/<db>`) would have B write the URL list (which the container determines by navigating) over
// a file of B. So there through the descriptor (runs/runtime-write.js), otherwise as before.
// A browser that closes reports the end of every tab: that is not the list to come back with (destroySession saves the good one). Nor is
// the one of a start that has not opened its saved tabs yet (`restoring`), nor the addresses during a lock. A browser that ends by itself (a person quits it from its own menu)
// does the same without a word before: `before` is the list as it was when the first tab went since the last save.
const tabsFile = (s) => (s.profileDir ? path.join(s.profileDir, "cbase-tabs.json") : null);
function tabsNow(s) {
  const urls = tabList(s).map((t) => t.url).filter((u) => u && !u.startsWith("about:") && !u.startsWith("data:"));
  return { urls, active: s.activeTargetId ? tabList(s).findIndex((t) => t.active) : 0 };
}
function tabsSave(s, list = tabsNow(s)) {
  if (s.restoring || s.lock) return; // the address of a page that is being signed in to: `unlockBrowser` saves again
  s.before = null;
  const content = JSON.stringify(list);
  try { if (!writeInRuntimeFolder(tabsFile(s), content)) fs.writeFileSync(tabsFile(s), content); } catch {}
}
// The READING of the same file at the start: in the runtime folder the container places links and FIFOs there. `readFileSync` followed a
// link (a file of B as the list of start URLs), and a FIFO stopped B's event loop. So there through the descriptor (runs/runtime-write.js
// readFromRuntimeFolder: no link, only a regular file, at most TABS_MAX); what cannot be read that way does not exist. Otherwise as before.
export const TABS_MAX = 1024 * 1024;
function tabsRead(profileDir) {
  const file = path.join(profileDir, "cbase-tabs.json");
  const text = readFromRuntimeFolder(file, "utf8", { maxBytes: TABS_MAX });
  return JSON.parse(text === null ? fs.readFileSync(file, "utf8") : text);
}
function scheduleSaveTabs(s) {
  if (s.kind !== "user" || !tabsFile(s) || s.saveTimer) return;
  s.saveTimer = setTimeout(() => {
    s.saveTimer = null;
    tabsSave(s);
  }, 2000);
  s.saveTimer.unref?.();
}

const isPageTarget = (ti) => ti.type === "page" && !/^(devtools|chrome-extension):/.test(ti.url || "");

/** How long an agent may answer an open dialog itself before B declines (JavaScript dialog event below). */
export const DIALOG_DEADLINE_MS = 10_000;
const dialogDeadlineMs = () => Number(process.env.CBASE_BROWSER_DIALOG_DEADLINE_MS) || DIALOG_DEADLINE_MS;

// Target events of the browser connection → keep the tab registry current.
function wireTargets(s) {
  s.onTarget = (msg) => {
    const { method, params } = msg;
    if (!msg.sessionId && /^Target\.target/.test(method)) {
      if (s.lock?.asking) { s.lock.asking.push(msg); return; } // which ones are the lock's own is known a moment later (askProfile)
      if (s.ours.has(params.targetInfo?.targetId || params.targetId)) return;
    }
    // A tab that comes, goes or loads a page may take the focus: `moved` (browser-display.js createInput).
    if (method === "Page.frameNavigated") s.input?.moved();
    if (params?.targetInfo?.openerId && !msg.sessionId) s.openers.set(params.targetInfo.targetId, params.targetInfo.openerId);
    if (method === "Target.targetCreated" && isPageTarget(params.targetInfo)) {
      s.input?.moved();
      const fresh = !s.tabs.has(params.targetInfo.targetId);
      registerTab(s, params.targetInfo);
      const reg = s.tabs.get(params.targetInfo.targetId);
      if (reg && !s.closed && !s.lock) void connectTab(s, reg).catch(() => {}); // see dialogs (DIALOG_DEADLINE_MS)
      if (fresh) rememberActivity(s, params.targetInfo.targetId); // only after discovery (s.discovered) — before that they are the ones already open
    } else if (method === "Target.targetInfoChanged" && isPageTarget(params.targetInfo)) {
      const t = s.tabs.get(params.targetInfo.targetId);
      if (t) {
        // Attaching a viewer also reports targetInfoChanged (`attached`) — activity is only a NEW address.
        const addressNew = (params.targetInfo.url || "") !== (t.url || "");
        t.title = params.targetInfo.title; t.url = params.targetInfo.url; scheduleMeta(s);
        if (addressNew) rememberActivity(s, t.targetId);
      }
    } else if (method === "Target.targetDestroyed") {
      const t = s.tabs.get(params.targetId);
      if (t) {
        s.input?.moved();
        for (const r of t.recorders) { try { r.onGone?.(); } catch {} }
        s.before ||= tabsNow(s);
        s.tabs.delete(params.targetId);
        s.tabOrder = s.tabOrder.filter((x) => x !== params.targetId);
        if (s.activeTargetId === params.targetId) s.activeTargetId = s.tabOrder[s.tabOrder.length - 1] || null;
        if (s.agentTab === params.targetId) s.agentTab = s.activeTargetId;
        scheduleMeta(s); notify();
        // If the last tab was closed from outside (window.close, DevTools), create a replacement — saveTab is silent on s.closed and for
        // agent browsers.
        if (!s.tabOrder.length) void saveTab(s);
      }
    } else if (method === "Page.screencastFrame") {
      // Only recordings cast (acquireFrameSink): remember the frame for them, acknowledge at once.
      s.cdp.send("Page.screencastFrameAck", { sessionId: params.sessionId }, msg.sessionId).catch(() => {});
      const t = [...s.tabs.values()].find((x) => x.sessionId === msg.sessionId);
      if (t) t.lastFrame = { data: params.data, w: params.metadata.deviceWidth, h: params.metadata.deviceHeight };
    } else if (method === "Page.javascriptDialogOpening") {
      // An open dialog freezes the page — and everyone waiting for it. A human watching the user's own browser on its display, without
      // an agent in it, sees the dialog in Chrome's window and answers it there — until the last viewer leaves or a turn takes the
      // browser (dialogDeadlines). Without a display the viewer cannot see it: B confirms at once, as before. Otherwise an agent
      // operates the tab (Playwright over cdpEndpoint, agent browser): it gets DIALOG_DEADLINE_MS to answer itself
      // (browser_handle_dialog), after which B declines. Without this deadline an agent hung 20 min: browser_press_key Escape
      // triggered a confirm, the key press waited for the page, and browser_handle_dialog stood in the MCP server's queue behind it.
      // Decline, not confirm: the way out must not delete or discard anything the agent did not explicitly want.
      const t = [...s.tabs.values()].find((x) => x.sessionId === msg.sessionId);
      const respond = (accept) => s.cdp.send("Page.handleJavaScriptDialog", { accept }, msg.sessionId).catch(() => {});
      if (s.kind === "user" && s.viewers.size && !s.display) respond(params.type !== "beforeunload");
      else if (t) {
        t.dialogRespond = respond;
        if (!(s.kind === "user" && s.viewers.size && !s.agentChats.size)) dialogDeadline(s, t);
      } else respond(false);
    } else if (method === "Page.javascriptDialogClosed") {
      const t = [...s.tabs.values()].find((x) => x.sessionId === msg.sessionId);
      if (t) { clearTimeout(t.dialogDeadline); t.dialogDeadline = null; t.dialogRespond = null; }
    }
  };
  s.cdp.onEvent((msg) => s.onTarget(msg));
  s.cdp.onClose(() => destroySession(s, "cdp-closed"));
}

// The decline deadline of an open dialog (see Page.javascriptDialogOpening).
function dialogDeadline(s, t) {
  if (!t.dialogRespond || t.dialogDeadline) return;
  t.dialogDeadline = setTimeout(() => { t.dialogDeadline = null; const r = t.dialogRespond; t.dialogRespond = null; if (!s.closed) r?.(false); }, dialogDeadlineMs());
  t.dialogDeadline.unref?.();
}
// A dialog a human was to answer: when nobody watches any more, or a turn takes the browser, its deadline starts.
function dialogDeadlines(s) { for (const t of s.tabs.values()) dialogDeadline(s, t); }

// B connects to EVERY tab (Page.enable) as soon as it appears — otherwise B sees no dialog in a tab only an agent operates
// (DIALOG_DEADLINE_MS). Only connect: focus and surface (attachTab) B sets only when a human watches or B records itself, otherwise B
// would overwrite the surface the agent set via browser_resize. One promise per tab so two simultaneous calls do not attach twice.
function connectTab(s, t) {
  if (t.sessionId) return Promise.resolve(t.sessionId);
  t.connect ||= (async () => {
    const { sessionId } = await s.cdp.send("Target.attachToTarget", { targetId: t.targetId, flatten: true });
    t.sessionId = sessionId;
    await s.cdp.send("Page.enable", {}, sessionId).catch(() => {});
    // Several tabs of an agent work side by side, as if each were in front (Playwright does the same in a browser it starts itself).
    if (s.kind === "agent") await s.cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId).catch(() => {});
    return sessionId;
  })().finally(() => { t.connect = null; });
  return t.connect;
}

async function attachTab(s, t) {
  const sessionId = await connectTab(s, t);
  if (t.setUp) return sessionId;
  t.setUp = true;
  if (s.kind === "user") {
    // Pages should behave as focused (caret, :focus styles) even when the window is not. Not while in the background: the emulation
    // keeps a page visible even in a minimized window (windowState below switches it with the window).
    if (!s.hidden) await s.cdp.send("Emulation.setFocusEmulationEnabled", { enabled: true }, sessionId).catch(() => {});
  }
  return sessionId;
}

// The CDP screencast of a tab — only for recordings now (the viewers watch the display).
async function startCast(s, t) {
  if (t.casting || !t.recorders.size) return;
  await attachTab(s, t);
  t.casting = true;
  try { await s.cdp.send("Page.startScreencast", RECORD_CAST, t.sessionId); } catch { t.casting = false; }
}
function stopCastIfIdle(s, t) {
  if (!t.casting || t.recorders.size) return;
  t.casting = false;
  if (t.sessionId) s.cdp.send("Page.stopScreencast", {}, t.sessionId).catch(() => {});
}

// Unwatched: a user browser stays open — its pages keep their state (scroll position, forms, what their scripts hold). It used to close
// after 15 minutes without viewers, and the next look reloaded every page from the saved URLs. Only the chat-browser cap
// (spaceForChatBrowser) still makes the longest-unwatched one yield.
// What an unwatched browser costs: no capture (the encoder stops with the last viewer), but its pages keep painting (see below); RELIEVE_MS after the
// last viewer or hold B sends its pages a critical memory-pressure signal (caches and garbage go, the page state stays). Freezing the
// pages (Page.setWebLifecycleState) was measured and rejected: after "active" a page's timers stayed at about a tenth of their rate
// (11 instead of 100 per second, Chromium 1234 and Chrome stable, with focus emulation, bringToFront and a running screencast).
// A browser a turn holds (the agent works in it, perhaps without viewers) is not unwatched, nor one a recording films.
// Headless Chromium itself throttles nothing: every page counts as visible (measured: an unwatched about:blank ran 60 animation frames
// per second, an animating page about a fifth of a core). So after the set time (browser-background-setting.js, default never) B
// pushes the browser into the background — see background() below.
const occupied = (s) => Boolean(s.lock) || s.viewers.size > 0 || [...s.tabs.values()].some((t) => t.recorders.size) || s.agentChats.size > 0;
export const RELIEVE_MS = 5 * 60_000;
// CBASE_BROWSER_RELIEVE_S overrides (seconds; the tests set it short).
const relieveMs = () => (process.env.CBASE_BROWSER_RELIEVE_S ? Math.max(0, Number(process.env.CBASE_BROWSER_RELIEVE_S) || 0) * 1000 : RELIEVE_MS);
function armIdle(s) {
  if (s.kind !== "user") return;
  clearTimeout(s.idleTimer);
  if (occupied(s) || s.closed) return;
  s.emptySince = Date.now();
  s.idleTimer = setTimeout(() => { if (!occupied(s) && !s.closed) relieve(s); }, relieveMs());
  s.idleTimer.unref?.();
  armBackground(s);
}
function relieve(s) {
  s.relieved = (s.relieved || 0) + 1;
  for (const t of s.tabs.values()) if (t.sessionId) s.cdp.send("Memory.simulatePressureNotification", { level: "critical" }, t.sessionId).catch(() => {});
}

// In the background: B minimizes the browser's windows — to its pages that is a hidden tab: visibilityState "hidden", no animation
// frames, timers throttled to about one per second (measured, Chromium 1234 and Chrome stable: 100 timer ticks and 60 frames per
// second → 1 and 0). Unlike freezing, "normal" brings them back in full at once (100 ticks, frames as without hiding). The next
// viewer, turn or recording shows them again (bringBack) BEFORE it casts or screenshots — a hidden page paints nothing.
// The delay counts from emptySince, so changing the setting (browserBackgroundChanged) re-arms without restarting the clock.
// CBASE_BROWSER_BACKGROUND_S replaces the set minutes by seconds (the tests); whether it happens at all stays the setting's.
function backgroundMs() {
  const min = browserBackgroundMin();
  if (min === null) return null;
  if (process.env.CBASE_BROWSER_BACKGROUND_S) return Math.max(0, Number(process.env.CBASE_BROWSER_BACKGROUND_S) || 0) * 1000;
  return min * 60_000;
}
function armBackground(s) {
  clearTimeout(s.backgroundTimer);
  if (s.kind !== "user" || s.closed || s.hidden || occupied(s)) return;
  const ms = backgroundMs();
  if (ms === null) return;
  const left = Math.max(0, (s.emptySince || Date.now()) + ms - Date.now());
  s.backgroundTimer = setTimeout(() => { if (!occupied(s) && !s.closed) background(s); }, left);
  s.backgroundTimer.unref?.();
}
// Hide and show go one after the other (s.visibility): a viewer arriving during the hide gets its "normal" after the "minimized".
// The focus emulation (attachTab) goes with it: it keeps a page "visible" and painting at 60 frames per second even in a minimized
// window (measured, Chrome stable: minimized with it 60 frames and 60 timer ticks per second, without it 0 and 1). So off before the
// minimize, on again after the "normal".
function windowState(s, state) {
  const focus = (enabled) => Promise.all([...s.tabs.values()].filter((t) => t.setUp && t.sessionId)
    .map((t) => s.cdp.send("Emulation.setFocusEmulationEnabled", { enabled }, t.sessionId).catch(() => {})));
  s.visibility = (s.visibility || Promise.resolve()).then(async () => {
    if (s.closed) return;
    const ids = new Set();
    for (const t of [...s.tabs.values()]) {
      try { ids.add((await s.cdp.send("Browser.getWindowForTarget", { targetId: t.targetId })).windowId); } catch {}
    }
    if (state === "minimized") await focus(false);
    await Promise.all([...ids].map((windowId) => s.cdp.send("Browser.setWindowBounds", { windowId, bounds: { windowState: state } }).catch(() => {})));
    if (state === "normal") await focus(true);
  });
  return s.visibility;
}
function background(s) {
  if (s.hidden || s.closed) return;
  s.hidden = true;
  s.backgrounded = (s.backgrounded || 0) + 1;
  windowState(s, "minimized");
}
/** Out of the background (if it is in it) — resolves once the windows are normal again. Stops a pending hide in any case. */
function bringBack(s) {
  clearTimeout(s.backgroundTimer);
  if (!s.hidden) return s.visibility || Promise.resolve();
  s.hidden = false;
  return windowState(s, "normal");
}
/** The setting changed (settings/routes.js): never → every hidden browser comes back; otherwise every unwatched one re-arms with the
 *  new delay, counted from when it became unwatched. One already hidden stays hidden. */
export function browserBackgroundChanged() {
  for (const s of sessions.values()) {
    if (s.kind !== "user" || s.closed) continue;
    if (backgroundMs() === null) bringBack(s);
    else armBackground(s);
  }
}

// ── The viewers of a display (browser-display.js: the wire) ──────────────────────────────────────────────────────────────────────
// A viewer is one WebSocket (`conn`: send text, sendBinary, buffered bytes, close). While at least one watches, the browser's display
// is captured by ONE encoder; every frame goes to every viewer that is in step (`synced`). A viewer joins with the current group of
// pictures as a burst (from the last key frame on — the decoder is at the current picture at once); one that falls behind
// (VIEWER_BEHIND_BYTES in its socket) skips frames until the next key frame, never a queue of old pictures.
const emit = (conn, event, data) => { try { conn.send(JSON.stringify({ event, data })); } catch { /* viewer gone */ } };
const broadcast = (s, event, data) => { for (const v of s.viewers) emit(v.conn, event, data); };
const displayInfo = (s) => { const w = s.windowSize || WINDOW_START; return { w: w.w, h: w.h, scale: DISPLAY_SCALE }; };
const heldNow = (s) => s.agentChats.size > 0;

function sendTo(v, msg, key) {
  if (!v.synced) { if (!key) return; v.synced = true; }
  if (v.conn.buffered() > VIEWER_BEHIND_BYTES) { v.synced = false; v.behind = (v.behind || 0) + 1; return; }
  try { v.conn.sendBinary(msg); } catch { /* viewer gone */ }
}
// The current group of pictures as a burst — a joining viewer, or one whose decoder lost the chain (`keyframe`).
function resync(s, v) {
  const gop = s.capture?.gop() || [];
  v.synced = gop.length > 0;
  gop.forEach((au, i) => { try { v.conn.sendBinary(wireFrame(au, i === 0, Date.now())); } catch { /* viewer gone */ } });
}
const CAPTURE_ATTEMPTS = 6;
function startCapture(s) {
  if (s.capture || !s.display || s.closed || s.lock) return;
  s.capture = createCapture({
    display: s.display, instance: s.instance, size: s.windowSize || WINDOW_START,
    onFrame: (au, key) => { s.captureFailures = 0; const msg = wireFrame(au, key, Date.now()); for (const v of s.viewers) sendTo(v, msg, key); },
    // ffmpeg ended by itself (the display went away, or it failed): again while someone watches — after 1, 2, 4 … s, at most
    // CAPTURE_ATTEMPTS times in a row without a frame in between (each attempt in a project container is a `docker exec`).
    onEnd: (reason) => {
      s.capture = null;
      const n = (s.captureFailures = (s.captureFailures || 0) + 1);
      console.warn(`[browser] capture of ${s.id} ended (${n}/${CAPTURE_ATTEMPTS}): ${reason}`);
      if (n < CAPTURE_ATTEMPTS && s.viewers.size && !s.closed) setTimeout(() => { if (s.viewers.size && !s.closed) startCapture(s); }, 1000 * 2 ** (n - 1)).unref?.();
    },
  });
  // ONE for the browser's life: what a viewer who left has typed and what the next one types stay in one order.
  s.input ||= createInput({
    display: s.display, instance: s.instance, insert: (what, keyboard) => insertAtFocus(s.cdp, what, keyboard, s.textDeadlines), // the last one is a test seam
    onCut: (max) => broadcast(s, "textCut", { max }),
  });
}
function stopCapture(s) {
  s.capture?.close(); s.capture = null;
  s.input?.rest();
}
// The window follows the viewer's box (the last one to report wins); the capture region follows the window. Every tab of the browser
// lies in that one window.
// An AGENT's window keeps its size: a phone watching would otherwise shrink the page the agent is working on under its feet (its
// snapshot and its next click would no longer match). The viewer scales its picture down instead.
async function resizeWindow(s, size) {
  if (s.kind === "agent") return;
  if (s.windowSize && s.windowSize.w === size.w && s.windowSize.h === size.h) return;
  s.windowSize = size;
  if (!s.display) return;
  const t = s.tabs.get(s.activeTargetId) || [...s.tabs.values()][0];
  if (t) {
    try {
      const { windowId } = await s.cdp.send("Browser.getWindowForTarget", { targetId: t.targetId });
      await s.cdp.send("Browser.setWindowBounds", { windowId, bounds: { left: 0, top: 0, width: size.w, height: size.h } });
    } catch { /* tab just closed — the next size report sets it */ }
  }
  s.capture?.resize(size);
  for (const v of s.viewers) v.synced = false; // the next key frame comes in the new size
  broadcast(s, "display", displayInfo(s));
}
// The window an agent's Playwright opened (toolchain/playwright.js: 1440 x 900 unless the agent resized it) — what its capture shows.
async function agentWindow(s) {
  const t = s.tabs.get(s.activeTargetId) || [...s.tabs.values()][0];
  try {
    const { bounds } = await s.cdp.send("Browser.getWindowForTarget", { targetId: t.targetId });
    return clampSize(bounds.width, bounds.height);
  } catch { return null; }
}
function viewerInput(s, v, e) {
  if (!e || typeof e !== "object" || s.closed) return;
  if (s.lock && e.t !== "ping") { if (e.t === "size") s.lock.size = clampSize(e.w, e.h) || s.lock.size; return; } // the size applies afterwards
  if (e.t === "size") { const size = clampSize(e.w, e.h); if (size) void resizeWindow(s, size); return; }
  if (e.t === "keyframe") { resync(s, v); return; }
  if (e.t === "ping") { emit(v.conn, "pong", { c: e.c, s: Date.now() }); return; }
  if (e.t === "down" || e.t === "up" || e.t === "wheel" || e.t === "key" || e.t === "text") { rememberHuman(s); person?.input(s, e); }
  s.input?.send(e);
}

/**
 * A viewer joins browser `id` over `conn` with its box `{ w, h }` (CSS pixels). → `{ input(event), close() }`, or null (no such
 * browser: the viewer heard `gone`). The browser comes out of the background first — a hidden window paints nothing.
 */
export async function attachDisplay(id, conn, { w, h } = {}) {
  const s = getBrowser(id);
  if (!s) { emit(conn, "gone", {}); conn.close(); return null; }
  if (s.kind === "user" && !s.tabs.size) await saveTab(s); // a living user browser never shows an empty window
  const v = { conn, synced: false };
  s.viewers.add(v);
  clearTimeout(s.idleTimer);
  await bringBack(s);
  const size = clampSize(w, h);
  if (size && s.lock) s.lock.size = size;
  else if (size) await resizeWindow(s, size);
  // An agent's window as it is now (the agent may have resized it since the last viewer) — the capture follows it.
  if (s.kind === "agent" && s.display && !s.lock) {
    const now = await agentWindow(s);
    if (now && (!s.windowSize || now.w !== s.windowSize.w || now.h !== s.windowSize.h)) { s.windowSize = now; s.capture?.resize(now); }
  }
  emit(conn, "hello", { id: s.id, kind: s.kind, label: s.label, held: heldNow(s), locked: Boolean(s.lock), display: s.display ? displayInfo(s) : null });
  startCapture(s);
  resync(s, v);
  told(s);
  person?.joined(s, (event, data) => emit(conn, event, data));
  let left = false;
  return {
    input: (e) => viewerInput(s, v, e),
    close: () => {
      if (left) return;
      left = true;
      s.viewers.delete(v);
      if (!s.viewers.size) { stopCapture(s); dialogDeadlines(s); }
      told(s);
      armIdle(s);
    },
  };
}

function destroySession(s, reason) {
  if (s.closed) return;
  s.closed = true;
  if (s.kind === "user" && (s.metaTimer || s.saveTimer)) tabsSave(s, (reason === "cdp-closed" && s.before) || undefined);
  clearTimeout(s.metaTimer);
  clearTimeout(s.saveTimer);
  clearTimeout(s.idleTimer);
  clearTimeout(s.backgroundTimer);
  clearTimeout(s.notifyTimer);
  for (const v of s.viewers) { emit(v.conn, "gone", {}); v.conn.close(); }
  s.viewers.clear();
  stopCapture(s);
  s.input?.close();
  for (const t of s.tabs.values()) for (const r of t.recorders) { try { r.onGone?.(); } catch {} }
  if (s.proc && reason !== "cdp-closed") endGentle(s);
  else {
    try { s.cdp.close(); } catch {}
    if (s.proc) endGroup(s.proc); // the whole group, hard after the grace (runtime/process-group.js)
  }
  sessions.delete(s.id);
  clearTimeout(s.lock?.timer);
  for (const h of s.holds) { try { h.onLost?.(reason); } catch { /* the holder's business */ } }
  s.holds.clear();
  told(s);
  notify();
}

// Before it ends its cookies are read once more. It ends through `Browser.close`: Chromium writes its databases then, and the Local Storage goes back as files (endOf).
// If it does not answer within END_GENTLE_MS, as before: kill.
const END_GENTLE_MS = 5_000;
function endGentle(s) {
  const hart = () => { try { s.cdp.close(); } catch {} endGroup(s.proc); };
  const deadline = setTimeout(hart, END_GENTLE_MS);
  deadline.unref?.();
  // The helpers outlive the browser process by a moment — the group is ended too (it is empty soon after, or gets KILL).
  s.proc.once("exit", () => { clearTimeout(deadline); try { s.cdp.close(); } catch {} endGroup(s.proc, { graceMs: 1_000 }); });
  // No answer is the normal case (the line closes with the browser) — the deadline decides, not the rejection.
  Promise.resolve().then(() => s.logins?.end()).then(() => s.cdp.send("Browser.close")).catch(() => {});
}

// ── The lock ─────────────────────────────────────────────────────────────────
// For the seconds a password stands in a page: nobody but the caller reaches the browser. Everybody attached is cut and Chromium's
// answers are waited for (browser-gate.js "THE CUT"); then the picture is checked: no target may still be attached (a DevTools window on
// the page is), so windows of devtools:// and chrome:// are closed. Meanwhile
//   an agent's tool call   waits in its new connection (toolchain/playwright.js sets a cdpTimeout above the deadline) and is then told once
//                          that the connection is a new one; the next goes on, in the tab it worked in (browser-gate.js "ITS OWN TAB");
//   viewers                get no picture (event "locked"), their input is dropped, a new size applies afterwards;
//   screenshots, `act`, closing by a person   refuse with LOCKED; a recording goes on with its last picture.
// The browser may still end (the chat is deleted, the server stops, it crashes): then every command of the caller fails.
export const LOCK_DEADLINE_MS = 60_000;
// After the deadline the caller gets this long to clean up and unlock itself; then the browser is ended — it cannot be handed back with
// an unknown page in it.
export const LOCK_GRACE_MS = 10_000;
/** The most it takes to get the lock (a text that stops, the cut, the profile's settings, the windows); then the browser hangs and is ended. */
export const LOCK_TAKING_MS = 55_000;
/** How long it may take until what was typed before a lock has arrived. */
export const ARRIVE_MS = 10_000;
// The agent reads it in the error of the call that was cut ("Browser logs: …"); at most 120 characters. Not every call says it, and an agent
// that was between two calls hears nothing: so its next connection is refused once, with what has changed for it (cdpAccept).
const LOCK_REASON = "cbase is signing in here. Repeat the call, it waits until that is done.";
const RENEWED = "cbase has signed in to a website in this browser and has renewed your connection. Repeat the call: you go on in the tab you worked in last "
  + "(in a new empty one if it is gone, or if you have only looked at pages of somebody else). The numbers of the tabs have changed, so list them before you choose one; take a new snapshot; what you had set up "
  + "(window size, routes, scripts for every page, contexts of your own) is gone.";
// Said instead when the browser that was cut has ended (the deadline of the lock, a crash): the next one is another.
const RESTARTED = "The browser has ended while cbase was signing in to a website, and a new one has been started. Whether you are signed in now is not known. Repeat the "
  + "call: you begin in an empty tab, the page you had is not in it. List the tabs before you choose one, some of them may be somebody else's; open your page again "
  + "and take a new snapshot; what you had set up is gone.";
const lockError = (code, message, more = {}) => Object.assign(new Error(message), { status: 409, code, ...more });
const lockedNow = () => lockError(LOCKED, T("cbase is signing in to a website in this browser right now. Try again in a moment."));
export const browserLocked = (id) => Boolean(getBrowser(id)?.lock);

/**
 * Lock browser `id` → `{ browserId, cdp, targets, closed, alone(targetId), extend(ms), unlock() }`.
 *   cdp         `{ send(method, params, sessionId), onEvent(handler) }` — the only line to the browser; its sessions end with `unlock`
 *               and load every page from its server, past service workers and caches (browser-gate.js `undisturbed`)
 *   targets     `[{ targetId, type, url, title, browserContextId, openerId? }]`, none of them attached, all in the one browser context
 *   closed      the target ids of the devtools:// and chrome:// windows that were closed for it
 *   alone       → promise: has this tab never had anything to do with another window, neither opened by one nor opened one? Only then nobody has a
 *               handle on it: windows of one group reach each other, by name also through one that is gone, and a page of the same origin
 *               among them reads its fields. A tab of `Target.createTarget` starts alone
 *   extend(ms)  the deadline counts anew from now, for a caller that has to wait for a person (a one-time code). Not after it is over
 *   unlock()    → promise, idempotent; agents, viewers and recordings go on. The caller has left a harmless page behind; the history of the tabs it
 *               worked in is emptied here, and a tab that still shows the answer to a POST is replaced by an empty one (browser-lock-leave.js)
 * `onDeadline` is called `deadlineMs` after it was handed out; whoever has not unlocked LOCK_GRACE_MS later loses the browser.
 * Throws with `code`: "BROWSER_GONE", LOCKED (somebody else holds it), "BROWSER_BUSY" (a text did not stop being typed, or a page of Chrome's did not answer
 * in time: it may go well the next time), "BROWSER_WARNED" (`hosts`: their certificate warnings were clicked away, browser-warnings.js),
 * "BROWSER_NOT_CLEAN" (`targets`: who is still attached; empty: a proxy or a certificate authority is set in the profile).
 */
export async function lockBrowser(id, { deadlineMs = LOCK_DEADLINE_MS, graceMs = LOCK_GRACE_MS, onDeadline = null } = {}) {
  const s = getBrowser(id);
  if (!s) throw lockError("BROWSER_GONE", T("Browser not found"));
  if (s.lock) throw lockedNow();
  const lock = { size: null, timer: null, graceMs, workers: null };
  s.lock = lock; // from here on nobody new gets in
  told(s);
  clearTimeout(s.idleTimer);
  const endsAfter = (ms) => { lock.timer = setTimeout(() => { if (s.lock === lock) destroySession(s, "lock-deadline"); }, ms); };
  const extend = (ms) => {
    if (s.lock !== lock || lock.due || lock.over) return false;
    clearTimeout(lock.timer);
    lock.timer = setTimeout(() => {
      lock.due = true;
      try { onDeadline?.(); } catch { /* the caller's business */ }
      if (s.lock === lock && !lock.over) endsAfter(graceMs);
    }, ms);
    return true;
  };
  endsAfter(LOCK_TAKING_MS);
  broadcast(s, "locked", { locked: true });
  s.unproven ||= Boolean(s.input?.used?.());
  const inputOver = s.input?.abort(); // not even the rest of a text may land in the page of the lock
  s.input = null;
  stopCapture(s);
  try {
    if (await inputOver === false) throw lockError("BROWSER_BUSY", T("Something is still being typed into this browser."));
    await bringBack(s); // a hidden window paints nothing
    const cdp = await s.cdp.lock(LOCK_REASON);
    for (const t of s.tabs.values()) { // B's own sessions are gone with the others
      Object.assign(t, { sessionId: null, wasSetUp: t.setUp, setUp: false, casting: false, dialogRespond: null });
      clearTimeout(t.dialogDeadline); t.dialogDeadline = null;
    }
    if (!await allArrived(s)) throw lockError("BROWSER_BUSY", T("Something is still being typed into this browser."));
    if (!await leaveWarnings(s.cdp)) throw lockError("BROWSER_BUSY", T`This browser does not answer (${"chrome-error://"}).`);
    const { found, warned, silent } = await askProfile(s, lock);
    if (found.length) throw lockError("BROWSER_NOT_CLEAN", T`The settings of this browser lead its connections elsewhere (${found.join(", ")}).`, { targets: [] });
    if (warned.length) throw lockError("BROWSER_WARNED", T`A certificate warning was clicked away in this browser (${warned.join(", ")}).`, { hosts: warned });
    if (silent.length) throw lockError("BROWSER_BUSY", T`This browser does not answer (${silent.join(", ")}).`);
    const { targets, closed } = await onlyPages(cdp, s.ours);
    lock.workers = await holdWorkers(cdp, s.cdp.inside());
    clearTimeout(lock.timer);
    if (s.closed) throw lockError("BROWSER_GONE", T("Browser not found"));
    extend(deadlineMs);
    // A window that is closed while it still stands takes the others of its process along: their pages stop loading for good (measured). So it begins first.
    const send = async (method, params, sessionId) => {
      if (method === "Target.closeTarget") await lock.workers.begun(params.targetId);
      return cdp.send(method, params, sessionId);
    };
    return { browserId: s.id, cdp: { ...cdp, send }, targets, closed, alone: (targetId) => isAlone(s, cdp, targetId), extend, unlock: () => unlockBrowser(s, lock) };
  } catch (e) {
    await unlockBrowser(s, lock);
    throw s.closed ? lockError("BROWSER_GONE", T("Browser not found")) : e;
  }
}
// What a viewer has pressed goes through the X server and Chrome's own queue, and both may be behind: it would land in the page of the lock. `s.unproven`
// stays until a page has heard that nothing is left, also over a lock that was refused.
async function allArrived(s) {
  if (!s.unproven || !s.display) return true;
  const probe = createProbe({ display: s.display, instance: s.instance });
  try { s.unproven = !await inputArrived(s.cdp.inside(), probe, { ms: s.textDeadlines?.arriveMs ?? ARRIVE_MS }); } finally { probe.end(); await s.cdp.letGo(); }
  return !s.unproven;
}
// The pages of Chrome the lock opens to look into the profile are nobody's tabs: not in the list, no activity, not saved, and closed again before
// the lock is given back, over B's own line. Chromium reports a page before it says which one it has opened: so what comes meanwhile is looked at after.
const CLOSE_OURS_MS = 2_000;
async function askProfile(s, lock) {
  lock.asking = [];
  try {
    return await profileLeadsElsewhere(s.cdp.inside(), {
      opened: (id) => {
        s.ours.add(id);
        if (!s.tabs.delete(id)) return; // too late: it has been taken for a tab
        s.tabOrder = s.tabOrder.filter((x) => x !== id);
        if (s.activeTargetId === id) s.activeTargetId = s.tabOrder.at(-1) || null;
      },
      close: (id) => withDeadline(s.cdp.closeTarget(id).catch(() => {}), CLOSE_OURS_MS),
    });
  } finally {
    const late = lock.asking;
    lock.asking = null;
    if (!s.closed) for (const msg of late) s.onTarget(msg);
  }
}
// Service workers live on without a client, and one that a client has put there can take a page of its origin over and lead it to another address
// (`clients.claim`, `client.navigate`; measured). So each is stopped in the debugger, a new one before its first line. A shared worker is found by its address:
// a page of the holder's would talk to the one that is there, also one whose script a client has answered itself (measured). Those are ended; the page
// starts its own, from its server. While somebody waits for workers like this, `window.open` of ANY page stands still for good, also afterwards, until the new
// window is told to go on (measured): so each is, or a page that has nothing to do with the sign-in would hang. → `release()` lets the service workers go on,
// `begun(targetId)` → promise: this window has been told.
async function holdWorkers(cdp, own) {
  const shared = async () => (await cdp.send("Target.getTargets", { filter: [{ type: "shared_worker" }] })).targetInfos.filter((t) => t.type === "shared_worker").map((t) => t.targetId);
  const there = await shared();
  for (const targetId of there) await cdp.send("Target.closeTarget", { targetId }).catch(() => {});
  for (let i = 0; (await shared()).some((id) => there.includes(id)); i++) {
    if (i >= CLEAN_ROUNDS) throw lockError("BROWSER_NOT_CLEAN", T("Something in this browser is still attached to its pages."), { targets: [] });
    await new Promise((r) => setTimeout(r, 50));
  }
  const watch = (on, stop) => cdp.send("Target.setAutoAttach", { autoAttach: on, waitForDebuggerOnStart: stop, flatten: true, ...(on ? { filter: [{ type: "service_worker" }] } : {}) });
  const held = new Set(), stopping = [];
  const both = (sessionId, ...methods) => Promise.all(methods.map((m) => cdp.send(m, {}, sessionId).catch(() => {}))); // gone by itself: fine
  const opened = new Map(); // window → the promise of its going on
  const goOn = async (targetId) => { // over B's own line: for the holder the gate would stop what the window is loading
    const { sessionId } = await own.send("Target.attachToTarget", { targetId, flatten: true });
    await own.send("Runtime.runIfWaitingForDebugger", {}, sessionId);
    await own.send("Target.detachFromTarget", { sessionId });
  };
  cdp.onEvent(({ method, params: p }) => {
    if (method === "Target.targetCreated" && p.targetInfo.type === "page" && p.targetInfo.openerId) {
      const going = goOn(p.targetInfo.targetId).catch(() => {}).finally(() => opened.delete(p.targetInfo.targetId)); // closed again: fine
      opened.set(p.targetInfo.targetId, going);
    }
    if (method !== "Target.attachedToTarget" || p.targetInfo.type !== "service_worker") return;
    held.add(p.sessionId);
    if (!p.waitingForDebugger) stopping.push(both(p.sessionId, "Debugger.enable", "Debugger.pause"));
  });
  await watch(true, true);
  await Promise.all(stopping);
  const release = async () => {
    // All three are needed (measured with a worker that begins right before): from the first on none waits any more, so `held` has them all, and without it one
    // of sixty never began; without the second one of three; without the third every `window.open` goes on standing still, for this is the browser's own
    // line, which no `unlock` ends.
    await watch(true, false).catch(() => {});
    await Promise.all([...held].map((id) => both(id, "Debugger.disable", "Runtime.runIfWaitingForDebugger")));
    await watch(false, false).catch(() => {});
    await Promise.all(opened.values());
  };
  return { release, begun: async (targetId) => opened.get(targetId) };
}
const pageInfo = ({ targetId, type, url, title, browserContextId, openerId }) => ({ targetId, type, url, title, browserContextId, ...(openerId ? { openerId } : {}) });
// Chromium forgets an opener that is closed (measured), `s.openers` does not. The pipe keeps the order: every window that was announced before the
// answer is in it by then.
async function isAlone(s, cdp, targetId) {
  const { targetInfos } = await cdp.send("Target.getTargets");
  return ![...s.openers, ...targetInfos.filter((t) => t.openerId).map((t) => [t.targetId, t.openerId])].flat().includes(targetId);
}
// The interface windows of Chrome a page can open to look at another one: gone, and then nobody may be attached any more, neither to a page
// nor to anything else (`browser_ui`, the parts of Chrome's own window, can carry a way to every page; it only is no window to close).
// And no browser context but the one of the profile is left: another one can have a proxy.
const CHROME_WINDOW = /^(devtools|chrome):/;
const CLEAN_ROUNDS = 40, CLOSING_ROUNDS = 120; // of 50 ms: a closed window lets go a moment later, on a machine under load much later
async function onlyPages(cdp, ours) { // `ours`: pages of Chrome this side has opened itself and is closing
  const closed = [];
  for (let round = 0; ; round++) {
    const all = (await cdp.send("Target.getTargets", { filter: [{ type: "browser", exclude: true }, {}] })).targetInfos;
    const { browserContextIds: contexts } = await cdp.send("Target.getBrowserContexts");
    const targets = all.filter((t) => t.type !== "browser_ui" && t.type !== "tab"); // a tab stands for the page in it
    const windows = targets.filter((t) => CHROME_WINDOW.test(t.url || ""));
    const attached = all.filter((t) => t.attached);
    if (!windows.length && !attached.length && !contexts.length) return { closed, targets: targets.map(pageInfo) };
    const closing = windows.some((t) => ours.has(t.targetId) || closed.includes(t.targetId));
    if (round >= (closing ? CLOSING_ROUNDS : CLEAN_ROUNDS)) throw lockError("BROWSER_NOT_CLEAN", T("Something in this browser is still attached to its pages."), { targets: [...new Set([...windows, ...attached])].map((t) => ({ targetId: t.targetId, type: t.type, url: t.url })) });
    const fresh = windows.filter((t) => !closed.includes(t.targetId) && !ours.has(t.targetId));
    // The last window of a browser takes it along.
    if (fresh.length && windows.length === targets.length) await cdp.send("Target.createTarget", { url: "about:blank" });
    for (const t of fresh) { closed.push(t.targetId); await cdp.send("Target.closeTarget", { targetId: t.targetId }).catch(() => {}); }
    if (!fresh.length) await new Promise((r) => setTimeout(r, 50));
  }
}
async function unlockBrowser(s, lock) {
  if (s.lock !== lock || lock.over) return lock.over;
  // A browser that does not confirm this either is ended: nobody could reach it any more.
  const within = (ms) => { clearTimeout(lock.timer); lock.timer = setTimeout(() => destroySession(s, "lock-deadline"), ms); };
  within(LEAVE_MS + CLOSE_MS + lock.graceMs);
  lock.over = (async () => {
    await lock.workers?.release(); // over the holder's line: before it ends
    const moved = (from, to) => { for (const mark of ["agentTab", "activeTargetId"]) if (s[mark] === from) s[mark] = to; };
    if (!await s.cdp.clearTabs(s.openers, moved)) return destroySession(s, "lock-deadline"); // what was typed could be read from it
    within(lock.graceMs);
    await s.cdp.unlock();
    clearTimeout(lock.timer);
    s.lock = null;
    if (s.closed) return;
    s.before = null; // a list from the lock
    scheduleSaveTabs(s);
    for (const t of s.tabs.values()) void (t.wasSetUp ? attachTab(s, t) : connectTab(s, t)).catch(() => {}).then(() => startCast(s, t)).catch(() => {});
    if (!s.tabs.size) void saveTab(s);
    broadcast(s, "locked", { locked: false });
    if (lock.size) void resizeWindow(s, lock.size);
    if (s.viewers.size) startCapture(s);
    told(s);
    armIdle(s);
    settleAgent(s); // the run may have ended meanwhile
    if (!s.logins?.underWay) maybeFree(s); // a sign-in that has just been typed is told first, and that reads it out
  })();
  return lock.over;
}

// ── User browser (browser tab) ───────────────────────────────────────────────
const ensureLocks = new Map(); // scopeKey -> Promise (bundle parallel ensure calls)
const startingProcs = new Set(); // the processes of browsers that do not answer yet
let ending = false; // the server ends (closeAllBrowsers): no browser starts any more
const endingNow = () => new Error(T("cbase is ending right now. Try again in a moment."));

// The browsers whose process may still run, by profile: a new one on the same profile waits for the end of the old one.
const ends = new Map(); // profileDir -> promise (endOf), with the `scopeKey` of the browser

// `instance`: the browser of a relocated project (`proj:<id>`) starts in the project container (runtime/inProject.js).
// An existing session only counts if it runs where the browser should run now. If `proj:<id>` ran in B before the relocation, this
// session is closed and the browser restarted in the instance (the relocation needs no browser teardown of its own).
// `replace: false`: such a session stays, and the call fails with BROWSER_ELSEWHERE — an agent that comes back in the middle of its turn
// must not end the browser a person has open at the chat's new place.
// `logins`: whose sign-ins it has (logins/session.js loginsOf).
export function ensureUserBrowser({ scopeKey, profileDir, label, workspaceId, instance = null, logins = null, replace = true }) {
  const existing = [...sessions.values()].find((s) => s.kind === "user" && s.scopeKey === scopeKey && !s.closed);
  if (existing) {
    // the same profile too — a chat that changed the project has its browser in another place, or the same one with the sign-ins of another project.
    if (existing.place === placeOf(instance) && existing.profileDir === profileDir && (existing.logins?.projectId ?? null) === (logins?.projectId ?? null)) return Promise.resolve(summarize(existing));
    if (!replace) return Promise.reject(Object.assign(new Error("the browser of this scope runs in another place"), { code: "BROWSER_ELSEWHERE" }));
    destroySession(existing, "closed");
  }
  if (ensureLocks.has(scopeKey)) return ensureLocks.get(scopeKey);
  try { if (isChatScope(scopeKey)) spaceForChatBrowser(scopeKey); } catch (e) { return Promise.reject(e); }
  // start only when the old process is gone and its sign-ins are kept
  const p = withDeadline(Promise.all([existing?.end, ends.get(profileDir)]), END_DEADLINE_MS)
    .then(() => launchUserBrowser({ scopeKey, profileDir, label, workspaceId, instance, logins }))
    .finally(() => ensureLocks.delete(scopeKey));
  ensureLocks.set(scopeKey, p);
  return p;
}

/** Does the own browser `scopeKey` run (or start)? Synchronous — for callers that only want to wait then (chats/delete.js). */
export const userBrowserOpen = (scopeKey) => ensureLocks.has(scopeKey)
  || [...sessions.values()].some((s) => s.kind === "user" && s.scopeKey === scopeKey && !s.closed);

// ── The own browser of a chat ──────────────────────────────────────────────────────────────────────────────────────────
// Scope `chat:<chatId>` (devtools/user-browser.js chatBrowserTarget). What sets it apart from the browsers of workspaces and projects
// lives here: the cap and closing with waiting (archiving/deleting/project change of the chat).
export const isChatScope = (scopeKey) => String(scopeKey || "").startsWith("chat:");
// At most this many chat browsers at once per backend (= per user container, 12 GiB). Measured: a headless Chrome with a real page
// (github.com) ≈ 1.0 GiB footprint over 11 processes — six of them are half the container, next to CLI runs, agent browsers and the
// projects' services. Estimated, not exhausted; CBASE_CHAT_BROWSER_MAX overrides.
export const chatBrowserCap = () => Math.max(1, Number(process.env.CBASE_CHAT_BROWSER_MAX) || 6);
export const CHAT_BROWSER_CAP_CODE = "CHAT_BROWSER_CAP";
// What counts in it: the browsers of the chats, and those of agents that only a hold still keeps (holdBrowser: their run has ended, and
// without the hold they would be gone). An agent's browser does not count while the agent uses it.
const inCap = (s) => !s.closed && (s.kind === "user" ? isChatScope(s.scopeKey) : s.parked);
// At the cap the one longest without viewers and without a turn yields (profile and tabs stay saved, as after the idle deadline).
// `more`: how many are about to be added. → how many too many are left because all are in use.
function yieldForCap(more, except = "") {
  const open = [...sessions.values()].filter((s) => inCap(s) && s.scopeKey !== except);
  const tooMany = open.length + more - chatBrowserCap();
  if (tooMany <= 0) return 0;
  const free = open.filter((s) => !occupied(s)).sort((a, b) => a.emptySince - b.emptySince);
  if (free.length < tooMany && more) return tooMany - free.length;
  for (const s of free.slice(0, tooMany)) destroySession(s, "cap");
  return 0;
}
// If all are in use, none starts — with a message that says it is a cap.
function spaceForChatBrowser(scopeKey) {
  const starting = [...ensureLocks.keys()].filter((k) => isChatScope(k) && k !== scopeKey).length;
  const max = chatBrowserCap();
  if (yieldForCap(starting + 1, scopeKey) > 0) {
    throw Object.assign(new Error(T`${max} chat browsers are already open, all in use (cap of ${max} per server, to protect memory). Close another chat's browser or wait until nobody is watching it.`),
    { code: CHAT_BROWSER_CAP_CODE });
  }
}
export const END_DEADLINE_MS = 20_000;
const withDeadline = (p, ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); Promise.resolve(p).finally(() => { clearTimeout(t); r(); }); });
// The end of the process: only when it is gone — in the project container the docker child ends before the Chromium in it (group
// kill, runtime/inProject.js), so additionally wait for the profile lock (at most 10 s) — `after` runs (logins/session.js `over`).
function endOf(proc, profileDir, after) {
  const gone = !proc.pid || proc.exitCode !== null || proc.signalCode ? Promise.resolve() : new Promise((r) => proc.once("exit", r));
  const end = gone.then(async () => {
    for (let i = 0; i < 40 && (await profileLockAlive(profileDir).catch(() => true)); i++) await new Promise((r) => setTimeout(r, 250));
    await after?.();
  }).catch(() => {});
  ends.set(profileDir, end);
  void end.then(() => { if (ends.get(profileDir) === end) ends.delete(profileDir); });
  return end;
}
/**
 * Close the own browser `scopeKey` and wait until its process is gone and its sign-ins are kept (at most END_DEADLINE_MS), also if somebody else has closed it —
 * afterwards a caller may delete the profile. One that is just starting is waited for first. → whether one was running.
 */
export async function closeUserBrowser(scopeKey) {
  const starting = ensureLocks.get(scopeKey);
  if (starting) await starting.catch(() => {});
  const s = [...sessions.values()].find((x) => x.kind === "user" && x.scopeKey === scopeKey && !x.closed);
  if (s) destroySession(s, "closed");
  // Also one that was closed a moment before: until its process is gone it writes into its profile, and gives its sign-ins back after that.
  await withDeadline(Promise.all([...ends.values()].filter((end) => end.scopeKey === scopeKey)), END_DEADLINE_MS);
  return Boolean(s);
}

// The main agent of a chat holds the own browser `scopeKey` for the duration of its turn — returns the session and the release
// (idempotent), or null if there is no living own browser. Caller: devtools/user-browser.js (right after ensureUserBrowser).
// `instance` — the turn runs there; a browser in another place (B instead of the instance or vice versa) counts as not there: what the
// agent serves on its localhost, that browser would not reach.
export function holdForAgent(scopeKey, chatId, { instance = null } = {}) {
  const s = [...sessions.values()].find((x) => x.kind === "user" && x.scopeKey === scopeKey && !x.closed);
  if (!s || s.place !== placeOf(instance)) return null;
  const id = String(chatId || "");
  s.agentChats.set(id, (s.agentChats.get(id) || 0) + 1);
  told(s);
  clearTimeout(s.idleTimer);
  bringBack(s); // the agent's first command comes after the CLI started — the "normal" is long through by then
  broadcast(s, "held", { held: true });
  dialogDeadlines(s);
  notify();
  let free = false;
  const approve = () => {
    if (free) return;
    free = true;
    const n = (s.agentChats.get(id) || 0) - 1;
    if (n > 0) s.agentChats.set(id, n); else s.agentChats.delete(id);
    if (s.closed) return;
    told(s);
    if (!s.agentChats.size && s.agentTab) { s.agentTab = null; scheduleMeta(s); } // no agent in it any more: no agent marker on the tab
    if (!s.agentChats.size) broadcast(s, "held", { held: false });
    maybeFree(s);
    armIdle(s);
    notify();
  };
  return { sessionId: s.id, approve };
}

// Start a browser and enter it in the registry — the ONE way for both kinds. It begins with an empty page: its sign-ins come first, then its tabs (`tabs`), and only then does anybody
// find it. A page that was loaded before would have seen somebody who is not signed in.
async function openSession({ window, tabs = null, ...who }) {
  // The end counts from the process on: one that never answers still sits on the profile until it is gone. Was it started once more, the first one had no sign-ins to give back.
  let end = null, started = false;
  let starting = null;
  const onProcess = (proc) => { startingProcs.delete(starting); starting = proc; startingProcs.add(proc); end = Object.assign(endOf(proc, who.profileDir, () => started && starting === proc && who.logins?.over()), { scopeKey: who.scopeKey }); };
  if (ending) throw endingNow();
  let s = null;
  try {
    const { proc, gate, display } = await launchBrowser({ profileDir: who.profileDir, instance: who.instance, window, agent: who.kind === "agent", onProcess, again: () => !ending });
    started = true;
    s = makeSession({ id: crypto.randomUUID(), ...who, proc, cdp: gate, display });
    s.end = end;
    s.restoring = Boolean(tabs); // ended before they are open, the saved list stays as it is
    if (s.logins) s.logins.free = () => nobodyIn(s);
    wireTargets(s);
    await gate.send("Target.setDiscoverTargets", { discover: true });
    await s.logins?.start(gate);
    await tabs?.(s);
    if (s.closed || ending) throw new Error("the browser ended while it was starting");
  } catch (e) {
    if (s) destroySession(s, "cdp-closed");
    throw ending ? endingNow() : e;
  } finally { startingProcs.delete(starting); }
  sessions.set(s.id, s);
  return s;
}
// Nobody works in it and no lock holds it: only then its sign-ins may change under it (logins/session.js). An agent's own browser belongs to the agent until only a hold keeps it.
const nobodyIn = (s) => !s.closed && !s.lock && !agentInside(s) && (s.kind === "user" || s.parked);
/** An agent has gone, its client or a lock, in whatever order. Was it the last one, the browser gets what a person has replaced meanwhile. */
const maybeFree = (s) => { if (s.logins?.due.size && nobodyIn(s)) void s.logins.read(); };
// The saved tabs, in their order; the first one takes the place of the empty page.
async function openSaved(s, urls) {
  const empty = [...s.tabs.keys()];
  const opened = await Promise.allSettled(urls.map((url) => s.cdp.send("Target.createTarget", { url })));
  const i = opened.findIndex((r) => r.status === "fulfilled");
  if (i >= 0) {
    const { targetId: first } = opened[i].value;
    registerTab(s, { targetId: first, url: urls[i] });
    s.activeTargetId = first;
    for (const targetId of empty) await s.cdp.send("Target.closeTarget", { targetId });
  }
  s.restoring = false;
  s.before = null;
  scheduleMeta(s);
}

async function launchUserBrowser({ scopeKey, profileDir, label, workspaceId, instance = null, logins = null }) {
  profilePrepare(profileDir);
  await logins?.prepare();
  let restore = { urls: [] };
  try { restore = tabsRead(profileDir); } catch {}
  const s = await openSession({
    kind: "user", label, workspaceId, scopeKey, profileDir, instance, logins, window: WINDOW_START, tabs: restore.urls?.length ? (session) => openSaved(session, restore.urls) : null,
  });
  armIdle(s);
  notify();
  return summarize(s);
}

// ── The browsers of the agents ───────────────────────────────────────────────
// A subagent or workflow agent (and a main agent outside its chat's browser) has a browser of its own, so two agents never drive the
// same tabs. It was the child of the agent's Playwright MCP server, with a port and gone with the run; now it is B's, and lives exactly
// as long as before: from the first tool call that needs it (its ticket's `open`, devtools/agent-browser.js) until its client leaves
// (browser_close, the end of the run). Two things keep it without a client: a lock that cut the client (it comes back with the next
// tool call; the end of the run ends it) and a hold (holdBrowser) — then it is `parked` and counts in the cap of the chat browsers.
let agentNames = () => null;
/** `(profile folder) => { label, workspaceId } | null` (server.js: devtools/browser-names.js). */
export function setAgentBrowserNames(fn) { agentNames = fn; }

const agentSession = (profileDir) => [...sessions.values()].find((s) => s.kind === "agent" && s.profileDir === profileDir && !s.closed) || null;
/**
 * The browser of an agent on `profileDir` → its session's id; started if it does not run. `prepare`: the profile before a start.
 * `downloads`: the folder its client expects downloads in. `logins`: whose sign-ins it has.
 */
export function ensureAgentBrowser({ profileDir, chatId, agentId = "", workspaceId = "", instance = null, window, prepare = null, downloads = "", logins = null }) {
  const existing = agentSession(profileDir);
  if (existing) { existing.downloads = downloads; return Promise.resolve(existing.id); }
  if (ensureLocks.has(profileDir)) return ensureLocks.get(profileDir);
  const profile = path.basename(profileDir);
  const p = withDeadline(ends.get(profileDir), END_DEADLINE_MS).then(async () => {
    await prepare?.();
    await logins?.prepare();
    const named = agentNames(profile) || {};
    const s = await openSession({
      kind: "agent", label: named.label || profile, workspaceId: named.workspaceId || workspaceId, scopeKey: `agent:${profile}`,
      profileDir, profile, chatId, agentId, instance, window, logins,
    });
    s.downloads = downloads;
    // The already open tabs are there (targetCreated before the answer). From now on every new tab and every new address is the
    // agent's; the start itself too — an agent starts its browser to use it.
    s.discovered = true;
    s.activeAt = Date.now();
    s.agentTab = s.activeTargetId;
    notify();
    return s.id;
  }).finally(() => ensureLocks.delete(profileDir));
  ensureLocks.set(profileDir, p);
  return p;
}

// Does an agent's browser still have a reason to run? Asked whenever one of them may have gone: a client, a hold, the ticket, the lock.
function settleAgent(s) {
  if (s.kind !== "agent" || s.closed || s.lock || s.cdp.ended || s.cdp.clients.size) return; // ended: its session goes right after its clients
  if (s.returning && browserTicketAlive(s.chatId, s.agentId)) return;
  if (!s.holds.size) { destroySession(s, "over"); return; }
  if (s.parked) return;
  s.parked = true;
  s.emptySince = Date.now();
  yieldForCap(0); // the one longest without a use, in the end this one itself
}

/**
 * Keep browser `id` beyond the run of its agent (its tabs are still needed: a person is to sign in there). → `{ release() }`
 * (idempotent; the last one ends an agent's browser nobody uses), or null without the browser. NOT a guarantee: at the cap, when a person
 * closes it, when the chat goes or it crashes, the browser ends all the same, and `onLost(reason)` says so. On a chat's browser a hold
 * changes nothing but that: it lives on by itself.
 */
export function holdBrowser(id, { onLost = null } = {}) {
  const s = getBrowser(id);
  if (!s) return null;
  const hold = { onLost };
  s.holds.add(hold);
  return { browserId: s.id, release: () => { if (s.holds.delete(hold)) settleAgent(s); } };
}

/** The end of the browser on `profileDir`: a promise while one runs, starts or still ends, otherwise null (its folder is free). */
export function agentBrowserEnd(profileDir) {
  const starting = ensureLocks.get(profileDir);
  // Whoever waited for the same start may have ended the browser already (cdpAccept: the run is over).
  if (starting) return starting.catch(() => {}).then(() => agentSession(profileDir)?.end || ends.get(profileDir));
  return ends.get(profileDir) || null;
}
// Profile folders of a chat: its own, those of its agents (browser-profiles.js profileParts).
const ofChat = (profileDir, chatId) => profileParts(path.basename(profileDir)).chatId === String(chatId);
/** Does a browser of the chat run, start or still end — its own or one of its agents? Until then its profiles must stay. */
export const chatBrowsersRunning = (chatId) => userBrowserOpen(`chat:${chatId}`)
  || [...ends.keys(), ...ensureLocks.keys()].some((dir) => ofChat(dir, chatId));
/** Close the agents' browsers of a chat; wait for every browser process of the chat (it is archived, deleted, moved). */
export async function closeAgentBrowsers(chatId) {
  await Promise.all([...ensureLocks].filter(([dir]) => ofChat(dir, chatId)).map(([, starting]) => starting.catch(() => {})));
  for (const s of [...sessions.values()]) if (s.kind === "agent" && s.chatId === String(chatId)) destroySession(s, "closed");
  await withDeadline(Promise.all([...ends].filter(([dir]) => ofChat(dir, chatId)).map(([, end]) => end)), END_DEADLINE_MS);
}

onTicketExpired((entry) => {
  for (const s of sessions.values()) {
    if (s.closed) continue;
    void s.cdp.dropWhere((tag) => tag === entry, 1000, "the run has ended");
    if (s.kind === "agent" && s.chatId === entry.chatId && s.agentId === entry.agentId) settleAgent(s);
  }
});

// ── API for the HTTP routes ──────────────────────────────────────────────────
export const getBrowser = (id) => { const s = sessions.get(id); return s && !s.closed ? s : null; };

// ── Capture primitives (screenshots/recordings of the agent browsers, see captures.js) ─────────────
// Find the agent browser of a Playwright profile (dirName "chat-<id>" or "chat-<id>-agent-<n>"). Exact segment comparison — a prefix
// match would confuse main and subagent browsers. If two sessions of the same name are in the registry (a chat that changed its
// project), the NEWER wins — the registry is in the order of the starts.
export function findAgentBrowser(profileDirName) {
  let hits = null;
  for (const s of sessions.values()) {
    if (s.closed || s.kind !== "agent") continue;
    if (s.profile === profileDirName) hits = s;
  }
  return hits;
}

// The browser of a CHAT (scope `chat:<id>`): the main agent works in it (devtools/user-browser.js) — there is then no agent browser
// `chat-<id>`, and screenshot/recording (captures.js) must find this one instead.
export function findChatBrowser(chatId) {
  const key = `chat:${chatId}`;
  return [...sessions.values()].find((s) => s.kind === "user" && s.scopeKey === key && !s.closed) || null;
}

// The tab an agent works in, or undefined. In the chat's browser the mark (rememberActivity) only knows what opened or went elsewhere, whoever did
// it; an agent that goes back to a tab of an earlier turn moves nothing. What its own line did there says more.
export const agentsTab = (s) => (s.kind === "user" && s.tabs.get(s.cdp?.lastTab?.())) || s.tabs.get(s.agentTab);
// Pick a tab: empty → the one the agent works in, else the active one (in the chat's browser that is the person's);
// number → 1-based index; otherwise a URL/title substring.
export function resolveTab(s, tabRef) {
  const ref = String(tabRef ?? "").trim();
  if (!ref) return agentsTab(s) || s.tabs.get(s.activeTargetId) || [...s.tabs.values()][0] || null;
  const list = tabList(s);
  if (/^\d+$/.test(ref)) { const hit = list[Number(ref) - 1]; return hit ? s.tabs.get(hit.id) : null; }
  const low = ref.toLowerCase();
  const hit = list.find((t) => t.url.toLowerCase().includes(low) || t.title.toLowerCase().includes(low));
  return hit ? s.tabs.get(hit.id) : null;
}
export { tabList };

// Direct screenshot of a tab — independent of the screencast and the display.
// A browser in the background comes out for the shot (a hidden page paints nothing) and goes back afterwards, if still unwatched.
export async function captureTabScreenshot(s, t) {
  if (s.lock) throw lockedNow();
  await attachTab(s, t);
  const wasHidden = s.hidden;
  let shot, lm;
  try {
    await bringBack(s);
    [shot, lm] = await Promise.all([
      s.cdp.send("Page.captureScreenshot", { format: "jpeg", quality: 80 }, t.sessionId),
      s.cdp.send("Page.getLayoutMetrics", {}, t.sessionId),
    ]);
  } finally {
    if (wasHidden) armBackground(s);
  }
  const vv = lm.cssVisualViewport || lm.visualViewport || {};
  return { data: shot.data, w: Math.round(vv.clientWidth || 0) || 1280, h: Math.round(vv.clientHeight || 0) || 800, url: t.url || "", title: t.title || "" };
}

// Frame source for recordings: keeps the CDP screencast running (viewers watch the display instead, not the screencast). getFrame returns the latest frame (base64
// JPEG, w/h in CSS pixels); onGone fires if the tab or browser dies during the recording. release() frees the screencast.
export async function acquireFrameSink(s, t, { onGone } = {}) {
  if (s.lock) throw lockedNow();
  const token = { onGone };
  if (!t.casting) t.lastFrame = null; // the last picture of an earlier recording; one that is running keeps it current
  t.recorders.add(token);
  clearTimeout(s.idleTimer);
  try {
    await bringBack(s);
    await startCast(s, t);
    // Static pages only deliver a frame on the next repaint — seed one directly.
    const first = await captureTabScreenshot(s, t);
    if (!t.lastFrame) t.lastFrame = { data: first.data, w: first.w, h: first.h };
  } catch (e) {
    t.recorders.delete(token);
    stopCastIfIdle(s, t);
    armIdle(s);
    throw e;
  }
  return {
    getFrame: () => t.lastFrame || null,
    release: () => { t.recorders.delete(token); stopCastIfIdle(s, t); armIdle(s); },
  };
}

// Only for server/backend/test/runtime-write.test.js: saving the tab list on a session without Chromium (the line the timer calls in
// scheduleSaveTabs). No caller in the product.
export const _tabsSave = tabsSave;
// For the latch (agent-user-browser.test.js): what the idle deadline would do on expiry — without waiting 15 min.
export const _idleExpired = (id) => { const s = sessions.get(id); if (s && !s.closed && s.kind === "user" && !occupied(s)) destroySession(s, "idle"); };
// Only for server/backend/test/runtime-read.test.js: read the tab list as the start of a user browser does.
export const _tabsRead = tabsRead;

// URL bar input → navigable URL. Careful: "localhost:5173" looks like a scheme ("localhost:") — host:port must be recognised BEFORE
// the scheme check.
export function normalizeNavUrl(input) {
  let u = String(input || "").trim();
  if (!u) return u;
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(u)
    || /^(about|data|chrome|chrome-extension|devtools|file|view-source|blob|javascript|mailto):/i.test(u);
  if (hasScheme) return u;
  const local = /^(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/i.test(u);
  const hostPort = /^(\[[0-9a-f:]+\]|[a-z0-9.-]+):\d+([/?#]|$)/i.test(u);
  if (/\s/.test(u) || (!u.includes(".") && !hostPort && !local)) {
    return `https://www.google.com/search?q=${encodeURIComponent(u)}`;
  }
  return `${local ? "http" : "https"}://${u}`;
}

// Chrome's own pages a person opens in Chrome's window. A host with other letters is fine here: a person types it that way.
const typedAddress = (text) => readAddress(URL.canParse(text) ? new URL(text).href : text);
// Browser actions (navigation, tabs) — for the agents' tools and older clients; a viewer operates Chrome's own interface.
export async function act(id, b = {}) {
  const s = getBrowser(id);
  if (!s) return { ok: false, error: T("Browser not found") };
  if (s.lock) return { ok: false, error: lockedNow().message, code: LOCKED };
  const t = s.tabs.get(b.tab) || s.tabs.get(s.activeTargetId);
  const need = async () => { if (!t) throw new Error(T("No tab")); return attachTab(s, t); };
  rememberHuman(s); // address, tab choice, back …
  try {
    switch (b.type) {
      case "navigate": {
        const sid = await need();
        const u = normalizeNavUrl(b.url);
        if (!u) return { ok: true };
        const { url, refused } = typedAddress(u);
        if (refused) return { ok: false, error: T("Only websites and files can be opened here.") };
        await s.cdp.send("Page.navigate", { url }, sid);
        return { ok: true };
      }
      case "back": case "forward": {
        const sid = await need();
        const h = await s.cdp.send("Page.getNavigationHistory", {}, sid);
        const idx = h.currentIndex + (b.type === "back" ? -1 : 1);
        if (h.entries[idx]) await s.cdp.send("Page.navigateToHistoryEntry", { entryId: h.entries[idx].id }, sid);
        return { ok: true };
      }
      case "reload": { const sid = await need(); await s.cdp.send("Page.reload", {}, sid); return { ok: true }; }
      case "stop": { const sid = await need(); await s.cdp.send("Page.stopLoading", {}, sid); return { ok: true }; }
      case "newTab": {
        const { url, refused } = typedAddress(b.url || "about:blank");
        if (refused) return { ok: false, error: T("Only websites and files can be opened here.") };
        const fresh = await newTab(s, url);
        return { ok: true, tab: fresh.targetId };
      }
      case "closeTab": {
        if (!t) return { ok: false };
        // Last tab of a user browser: create the replacement and activate it FIRST, THEN close — the client re-subscribes after
        // "tabclosed" and so finds a tab instead of "gone".
        if (s.kind === "user" && !s.tabOrder.some((x) => x !== t.targetId)) await fallbackTab(s);
        await s.cdp.send("Target.closeTarget", { targetId: t.targetId });
        return { ok: true };
      }
      case "selectTab": {
        if (!s.tabs.has(b.tab)) return { ok: false };
        s.activeTargetId = b.tab;
        s.cdp.send("Target.activateTarget", { targetId: b.tab }).catch(() => {});
        scheduleMeta(s);
        return { ok: true };
      }
      default: return { ok: false, error: T("Unknown action") };
    }
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}

// The division of the upgrade ways stands ONCE in runtime/upgrade-way.js.
function upgradeDeny(socket, verdict) {
  const text = { 400: "Bad Request", 401: "Unauthorized", 409: "Conflict", 503: "Service Unavailable" }[verdict.status] || "Forbidden";
  const body = JSON.stringify({ error: verdict.reason || text });
  try { socket.write(`HTTP/1.1 ${verdict.status} ${text}\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`); } catch {}
  try { socket.destroy(); } catch {}
}

// ── The WebSocket of a viewer (browser-display.js: the wire) ──
// Frames binary, events and inputs as text, ONE socket. Inputs go to the display in arrival order (the xdotool channel keeps it).
// A message is one small JSON object; anything larger than MESSAGE_MAX is dropped — except a text: a paste arrives as ONE `text` (the
// page gets it as one), up to TEXT_MAX characters. The clients know that number (web lib/browser-display.ts, iOS
// BrowserDisplayView.swift) and tell the user instead of sending more. In JSON a character takes at most six bytes.
export const MESSAGE_MAX = 64 * 1024;
export const TEXT_MAX = 1_000_000;
const streamServer = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 6 * TEXT_MAX + 1024 });
export function readViewerMessage(raw) {
  const json = String(raw);
  try {
    const o = JSON.parse(json);
    if (!o || typeof o !== "object" || typeof o.t !== "string") return null;
    return json.length <= MESSAGE_MAX || (o.t === "text" && typeof o.text === "string" && o.text.length <= TEXT_MAX) ? o : null;
  } catch { return null; }
}
const connOfWs = (ws) => ({
  send: (text) => { if (ws.readyState === 1) ws.send(text); },
  sendBinary: (buf) => { if (ws.readyState === 1) ws.send(buf, { binary: true }); },
  buffered: () => ws.bufferedAmount || 0,
  close: () => { try { ws.close(1000); } catch { /* already closed */ } },
});
function streamAccept(req, socket, head) {
  const m = String(req.url || "").match(STREAM_UPGRADE);
  if (!m || !getBrowser(m[1])) { try { socket.write("HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"); socket.destroy(); } catch {} return; }
  const id = m[1];
  let query;
  try { query = new URL(req.url, "http://x").searchParams; } catch { query = new URLSearchParams(); }
  streamServer.handleUpgrade(req, socket, head, (ws) => {
    try { socket.setNoDelay?.(true); } catch { /* ignore */ }
    // Messages before the viewer is attached wait; a close before it ends the viewer once it is.
    const early = [];
    let viewer = null, closed = false;
    ws.on("message", (raw, binary) => {
      if (binary) return;
      const e = readViewerMessage(raw);
      if (!e) return;
      if (viewer) viewer.input(e); else if (early.length < 64) early.push(e);
    });
    ws.on("error", () => { /* close follows */ });
    ws.on("close", () => { closed = true; viewer?.close(); });
    void attachDisplay(id, connOfWs(ws), { w: query.get("w"), h: query.get("h") }).then((v) => {
      viewer = v;
      if (!v) return;
      if (closed) { v.close(); return; }
      for (const e of early.splice(0)) v.input(e);
    });
  });
}

// ── The WebSocket of an agent's Playwright MCP (browser-gate.js) ──
// The ticket names the run and its browser; it counts only from where the run is: with the verdict of the fence about this request
// (`instance`, the project container whose token it carries) it must be the same one, and without one it must be a ticket of B. The
// browser is there before the handshake: what keeps it from starting stands in the refusal, which Playwright shows to the agent.
const cdpServer = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: CLIENT_MESSAGE_MAX });
async function cdpAccept(req, socket, head, instance) {
  const ticket = String(req.url || "").match(CDP_UPGRADE)?.[1];
  const entry = browserTicket(ticket);
  if (!entry || entry.instance !== instance) return upgradeDeny(socket, { status: 403, reason: "This browser ticket is not valid here (unknown, of another container, or its run has ended)" });
  socket.on("error", () => { /* close follows */ });
  let s = null;
  try {
    s = getBrowser(await entry.open());
    if (!s) throw new Error(T("the browser closed right after starting"));
  } catch (e) { return upgradeDeny(socket, { status: 503, reason: `The browser could not be started: ${String(e?.message || e).slice(0, 400)}` }); }
  // Cut by a lock: the call waits until that is over, and its agent hears that much has changed for it. The next one gets in.
  const { cut } = entry; // the browser it was cut in
  if (cut) await s.cdp.unlocked();
  if (socket.destroyed || browserTicket(ticket) !== entry) { socket.destroy(); settleAgent(s); return; }
  if (cut) {
    entry.cut = null;
    entry.anew = s.id !== cut || s.closed;
    return upgradeDeny(socket, { status: 409, reason: entry.anew ? RESTARTED : RENEWED });
  }
  cdpServer.handleUpgrade(req, socket, head, (ws) => {
    socket.setNoDelay?.(true);
    s.returning = false;
    s.parked = false;
    s.cdp.accept(ws, {
      tag: entry,
      shared: s.kind === "user",
      anew: Boolean(entry.anew) && s.kind === "user", // the saved tabs that came back are the person's; its own browser begins with an empty one
      // The browser of an agent hands its downloads to the agent's client, as one the client started itself: the file in its folder, the
      // events on its session. In a chat's browser they stay the person's.
      prepare: s.kind === "agent" && s.downloads ? (send) => send("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: s.downloads, eventsEnabled: true }).catch(() => {}) : null,
      onLeft: (cut) => { if (cut) { s.returning = true; entry.cut = s.id; } told(s); settleAgent(s); maybeFree(s); },
    });
    told(s);
    entry.anew = false;
  });
}

// `opts.fence` (project container, projectbox/fence.js): from a project network only what the fence table allows (401 without token,
// 403 foreign). Without the operating marker the verdict is "as before".
export function attachBrowserUpgrades(server, { fence = null } = {}) {
  ending = false; // a server begins (the tests start several in one process)
  server.on("upgrade", (req, socket, head) => {
    if (socket.destroyed) return; // another upgrade way (tunnel.js) has already rejected it
    const way = upgradeWay(req.url);
    if (way === "tunnel" || way === "machine") return; // tunnel.js, machines/channel.js
    const verdict = fence ? fence(req) : null;
    if (verdict && !verdict.ok) { upgradeDeny(socket, verdict); return; }
    if (way === "stream") { streamAccept(req, socket, head); return; }
    if (way === "cdp") { void cdpAccept(req, socket, head, verdict?.instance || "").catch(() => { try { socket.destroy(); } catch {} }); return; }
    // Everything else is an unknown upgrade → end it. Before, a path starting with "/api/tunnel" (`/api/tunnelx`,
    // `/api/tunnel/../a`) let BOTH ways return, and the socket hung open.
    try { socket.destroy(); } catch {}
  });
}

export function closeBrowser(id) {
  const s = getBrowser(id);
  if (!s) return false;
  if (s.kind !== "user" || s.lock) return false; // agent browsers belong to the run — do not end them from outside
  destroySession(s, "closed");
  return true;
}
/** The most the end of the browsers takes of the end of the server (runs/server-end.js SERVER_END_CAP_MS): the project containers come after it. */
export const SERVER_CLOSE_MS = 12_000;
/**
 * The end of the server run (server.js: hook "serverEnd" and `server.close`): from now on none starts, one that is just starting is ended at
 * once, all others together, gently (Browser.close, their sign-ins kept), hard after the grace. → promise, fulfilled when all are gone or
 * after SERVER_CLOSE_MS; what is left then falls with the process (below). Never throws.
 */
export async function closeAllBrowsers() {
  ending = true;
  const own = [...sessions.values()].filter((s) => !s.closed);
  const procs = [...startingProcs, ...own.map((s) => s.proc).filter(Boolean)];
  for (const proc of startingProcs) void endGroup(proc, { graceMs: 0 });
  for (const s of own) destroySession(s, "server-end");
  await withDeadline((async () => {
    await Promise.all([...ensureLocks.values()].map((p) => p.catch(() => {})));
    await Promise.all(ends.values());
    await Promise.all(procs.map((proc) => endGroup(proc, { graceMs: 1_000 })));
  })(), SERVER_CLOSE_MS);
  return own.length;
}
// Safety net: do not orphan Chromium children when the process ends hard — every own group gets KILL (runtime/process-group.js holds
// the same net for the groups; here the docker children of instance browsers).
process.on("exit", () => {
  killAllGroups();
  for (const s of sessions.values()) { if (s.proc && !s.proc.cbaseGroup) { try { s.proc.kill(); } catch {} } }
});
