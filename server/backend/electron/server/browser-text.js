// Text into the page that has the focus — for what the X keyboard of a streamed browser cannot type (browser-display.js createInput):
// everything beyond printable ASCII, and pasted text. It arrives complete, line breaks included, and in no process argument.
//
// WHERE THE FOCUS IS. The viewer sees Chrome's whole window; the next key may belong to a page, to an iframe in it (perhaps in a process
// of its own) or to Chrome's own interface (address bar, find bar, a dialog), which CDP does not reach. No question answers that:
// `document.hasFocus()` and `visibilityState` are true in EVERY tab once somebody emulates the focus, and Playwright does so for each
// page it connects to, B for each tab it acts in (browsers.js attachTab); which tab the human chose in Chrome's own tab row, CDP does
// not say either. So the keyboard itself answers: every frame gets a listener in an isolated world, then PROBE_KEY is pressed on the
// display. The frame that hears it has the focus. That also keeps the ONE order of all input: the probe goes through the same channel,
// so once it arrives, everything typed before it has.
//
// Silence proves nothing by itself: a page may have been busy, or have navigated between listening and the key. It counts only when the
// key is known to be on the display and every listener has answered SINCE, still in place (`check`). Otherwise the question is asked
// again, for as long as a page may reasonably be busy.
//
// The probe: Pause does nothing in Chrome or on the display. Not a modifier: Chrome takes a double Ctrl for a command of its own, X five
// times Shift for sticky keys. The listener keeps it from the page, unless the page listens on its window too and did so first.
import { randomInt } from "node:crypto";

export const PROBE_KEY = "Pause";
const WORLD = "cbase-text";
// `turn` names the question a listener belongs to: the end of an old one, late, must not take the listener of the next away.
// `word`: not the first probe counts but these in a row, "P" for PROBE_KEY and "S" for the same with Shift (inputArrived).
const LISTEN = (turn, word) => `(() => {
  globalThis.cbaseEnd?.();
  globalThis.cbaseTurn = ${turn};
  const word = ${JSON.stringify(word)};
  let said = "";
  globalThis.cbaseHeard = new Promise((heard) => {
    const on = (e) => {
      if (!e.isTrusted || e.key !== ${JSON.stringify(PROBE_KEY)}) return;
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.type === "keydown" && !e.repeat) said = (said + (e.shiftKey ? "S" : "P")).slice(-word.length);
      if (!word || said === word) heard(true);
    };
    for (const type of ["keydown", "keyup"]) addEventListener(type, on, true);
    globalThis.cbaseEnd = () => { for (const type of ["keydown", "keyup"]) removeEventListener(type, on, true); globalThis.cbaseTurn = 0; heard(false); };
  });
  return true;
})()`;
// What can hold a text field: a page (DevTools and extensions too), an iframe in a process of its own, a <webview> or PDF viewer.
const WITH_FIELDS = new Set(["page", "iframe", "webview", "other"]);

// Runs in the focused frame. → "done" (the page has the text), "insert" (Input.insertText does it) or "keys" (nothing here takes text: a
// canvas, a page that only listens to keys).
// A PASTE is a paste for the page, too: an editor, a terminal or a rich text field takes it from the event. A made-up event inserts
// nothing by itself, so what no handler took is inserted here, as ONE edit (undo, `input` event, maxlength as with a real one). Not
// with Input.insertText: it reports each line as typed text, and a terminal that has just taken the paste would send it a second time;
// a long text, line by line, also took a page many seconds. The page sees the `beforeinput` of a paste as well (a mask may refuse it).
const TAKE = `(text, paste) => {
  const doc = document;
  let el = doc.activeElement;
  while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
  // The caret may still stand in a field the focus has left (for a canvas, a button, a dialog around it); text would go there and take the
  // focus back. A closed shadow root shows itself as its host, in the focus and in the selection.
  const caret = () => {
    const { anchorNode: at, anchorOffset } = el.getRootNode().getSelection?.() ?? doc.getSelection();
    return at?.childNodes[anchorOffset] === el || ((el.isContentEditable || doc.designMode === "on") && el.contains(at));
  };
  // The command is right for every field, a closed shadow root included; a document that is no HTML has none.
  const writable = () => {
    if (el?.editContext) return true;
    try { return doc.queryCommandEnabled("insertText") && !!el && caret(); } catch { return !!el && (el.isContentEditable || /^(input|textarea)$/i.test(el.localName)) && !el.readOnly && !el.disabled; }
  };
  if (!paste) return writable() ? "insert" : "keys";
  const event = (Kind, type, more) => {
    const data = new DataTransfer();
    data.setData("text/plain", text);
    return !(el || doc.body || doc.documentElement).dispatchEvent(new Kind(type, { bubbles: true, cancelable: true, composed: true, ...more(data) }));
  };
  if (event(ClipboardEvent, "paste", (clipboardData) => ({ clipboardData }))) return "done";
  if (!writable()) return "keys";
  if (el?.editContext) return "insert";
  if (event(InputEvent, "beforeinput", (dataTransfer) => ({ inputType: "insertFromPaste", dataTransfer }))) return "done";
  // The last line break of a fragment counts for nothing: a plain field gets one more, rich text its last ones as typed.
  const rich = !!el?.isContentEditable || doc.designMode === "on";
  const [, body, breaks] = rich ? /^([^]*?)(\\n*)$/.exec(text) : [, text.endsWith("\\n") ? text + "\\n" : text, ""];
  let html = body.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  // Rich text collapses blanks; a plain field keeps them, and must not get other ones.
  if (rich && !/pre|break-spaces/.test(getComputedStyle(el).whiteSpace)) html = html.replace(/^ | (?= )/gm, "&nbsp;");
  try {
    if (html && !doc.execCommand("insertHTML", false, html.replace(/\\n/g, "<br>"))) return "insert";
    if (breaks) doc.execCommand("insertText", false, breaks);
    return "done";
  } catch { /* no HTML document */ }
  return "insert";
}`;

// Caps. The listeners and the probe (a key takes a few milliseconds to the page): how long the first try waits — when Chrome's own
// interface has the focus, probeMs is what it costs to know. busyMs: all tries together, for a page that is loading or computing.
// insertMs: a page that took the text and does not answer. endMs: the farewell of a listener.
export const DEADLINES = Object.freeze({ listenMs: 500, probeMs: 500, busyMs: 5_000, insertMs: 3_000, endMs: 1_000 });
const TRIES = 4; // a page whose frames come and go all the time never holds still for a proof
// → the promise's value, or `null` once the time is up. Never throws.
function within(promise, ms) {
  let clock = null;
  return Promise.race([promise.catch(() => null), new Promise((r) => { clock = setTimeout(r, ms, null); })]).finally(() => clearTimeout(clock));
}

// The targets of a browser that have not answered yet (cdp → ids): a hung or discarded tab is waited for once, not with every text.
const silent = new WeakMap();
let turns = 0;

const framesOf = (tree) => [tree.frame.id, ...(tree.childFrames || []).flatMap(framesOf)];
const targetsOf = async (cdp) => (await cdp.send("Target.getTargets")).targetInfos.filter((t) => WITH_FIELDS.has(t.type)).map((t) => t.targetId);

/**
 * Puts `text` where the focus is, if that is a page; `paste`: as a paste, otherwise as typed. `keyboard.press()` presses PROBE_KEY on the
 * display, behind all earlier input; `keyboard.settled()` resolves once every key pressed so far is on the display.
 * Every step that gives the page the text goes through `keyboard.hand(step)`, which answers null when the browser is no longer the
 * caller's; `keyboard.over()` says so before another try.
 * → "page" (it has the text, or a page took it and does not answer: never a second time), "keys" (the focused element takes no text,
 * only keys), "elsewhere" (every page listened, was there, and did not hear the key: the focus is in Chrome's own interface) or
 * "unknown" (a page could not be asked in time). Never throws. One call at a time per browser (createInput's queue).
 */
export async function insertAtFocus(cdp, { text, paste = false }, keyboard, deadlines = {}) {
  const limits = { ...DEADLINES, ...deadlines };
  const until = Date.now() + limits.busyMs;
  const left = () => Math.max(0, until - Date.now());
  for (let i = 0; i < TRIES; i++) {
    const where = await ask(cdp, { text: text.replace(/\r\n?/g, "\n"), paste }, keyboard, limits, left);
    if (where !== "again" || keyboard.over?.()) return where === "again" ? "unknown" : where;
  }
  return "unknown";
}

export const WORD_LENGTH = 24;
/**
 * Has everything that was typed arrived? The end of xdotool proves nothing: what it pressed may still wait in the X server and in Chrome's own queue, on a
 * machine under load for seconds. A page that hears a probe does, all keys come in one order; a word of WORD_LENGTH, another with each call, because
 * old probes may still be on their way in front of what was typed after them (repeated ones contain some three dozen other words, so it is a long one). Silence never counts here: with the focus in Chrome's own
 * interface nobody hears it, so then the page in front gets the focus (`Page.bringToFront`) and the key is pressed again, for `ms`. → true, or false: nobody
 * knows. Its sessions may still be open then.
 */
export async function inputArrived(cdp, keyboard, { ms }) {
  const until = Date.now() + ms, left = () => Math.max(0, until - Date.now());
  const word = randomInt(2 ** WORD_LENGTH).toString(2).padStart(WORD_LENGTH, "0").replace(/./g, (bit) => "PS"[bit]);
  while (left() && !cdp.ended()) {
    if (await ask(cdp, { word }, keyboard, DEADLINES, left) === "page") return true;
    await within(toFront(cdp), left());
    await new Promise((r) => { setTimeout(r, Math.min(50, left())); });
  }
  return false;
}
// The page that is shown, or if that one does not answer any other that does. Nobody emulates the focus while this asks (the browser is locked).
async function toFront(cdp) {
  const pages = (await cdp.send("Target.getTargets")).targetInfos.filter((t) => t.type === "page");
  const seen = await Promise.all(pages.map(async ({ targetId }) => {
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    const r = await within(cdp.send("Runtime.evaluate", { expression: "document.visibilityState", returnByValue: true }, sessionId), DEADLINES.listenMs);
    return { sessionId, state: r?.result?.value };
  }).map((p) => p.catch(() => ({}))));
  const page = seen.find((x) => x.state === "visible") || seen.find((x) => x.state);
  if (page) await cdp.send("Page.bringToFront", {}, page.sessionId);
  for (const { sessionId } of seen) if (sessionId) cdp.send("Target.detachFromTarget", { sessionId }).catch(() => {});
}

// One question: listen, press, hear — or find out what the silence means.
// Without a text it only says where the focus is.
async function ask(cdp, { text, paste, word = "" }, { press, settled, hand = (step) => step() }, { listenMs, probeMs, insertMs, endMs }, left) {
  const turn = ++turns;
  let over = false, tell = null;
  const heard = new Promise((r) => { tell = r; });
  const ears = new Map(); // target id → { sessionId, frames: frame id → context id, answers, ready, listening }
  if (!silent.has(cdp)) silent.set(cdp, new Set());
  const open = silent.get(cdp);
  const evaluate = (ear, contextId, expression, more = {}) => cdp.send("Runtime.evaluate", { contextId, expression, returnByValue: true, ...more }, ear.sessionId);
  const listen = async (ear, targetId) => {
    ({ sessionId: ear.sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true }));
    try {
      const { frameTree } = await cdp.send("Page.getFrameTree", {}, ear.sessionId);
      // A frame that is just going away (an ad, a navigation) must not take the others along; `check` sees whether it is gone.
      await Promise.all(framesOf(frameTree).map((frameId) => (async () => {
        const { executionContextId: contextId } = await cdp.send("Page.createIsolatedWorld", { frameId, worldName: WORLD }, ear.sessionId);
        await evaluate(ear, contextId, LISTEN(turn, word));
        ear.frames.set(frameId, contextId);
        // Not awaited: it answers when the key arrives or the listener ends.
        ear.answers.push(evaluate(ear, contextId, "cbaseHeard", { awaitPromise: true })
          .then((r) => { if (r.result?.value === true) tell({ ear, contextId }); }, () => {}));
      })().catch(() => {})));
    } finally { ear.ready = true; if (over) void end(ear); } // listened too late: nobody waits for it any more
  };
  // The listeners end, their answers come, then the session goes: a session that ends with an open question leaves it unanswered. Only a
  // `ready` one — the target would leave `silent` although it still hangs. One that hangs ends itself (above).
  const end = async (ear) => {
    if (!ear.sessionId) return;
    const farewells = [...ear.frames.values()].map((contextId) => evaluate(ear, contextId, `globalThis.cbaseTurn === ${turn} && cbaseEnd()`).catch(() => {}));
    await within(Promise.all([...farewells, ...ear.answers]), endMs);
    cdp.send("Target.detachFromTarget", { sessionId: ear.sessionId }).catch(() => {});
  };
  // Was there an ear everywhere when the key was pressed, and is it still? → true, or false (ask again).
  const check = async (inTime) => {
    await settled();
    await Promise.all([...ears.values()].map((ear) => ear.listening));
    const there = await targetsOf(cdp);
    const alive = await Promise.all(there.map(async (targetId) => {
      const ear = ears.get(targetId);
      if (!ear?.sessionId) return false;
      const { frameTree } = await cdp.send("Page.getFrameTree", {}, ear.sessionId);
      const answers = await Promise.all(framesOf(frameTree).map((frameId) => (ear.frames.has(frameId)
        ? evaluate(ear, ear.frames.get(frameId), `globalThis.cbaseTurn === ${turn}`).then((r) => r.result?.value === true)
        : false)));
      return answers.every(Boolean);
    }).map((p) => p.catch(() => false)));
    return inTime && alive.every(Boolean);
  };
  // → "page", "keys", "unknown" (refused), or "again": the page went away before it was asked.
  const put = async ({ ear, contextId }) => {
    const took = await hand(() => within(evaluate(ear, contextId, `(${TAKE})(${JSON.stringify(text)}, ${paste})`)
      .then((r) => r.result?.value ?? "insert", (e) => (/^(Cannot find context|Session with given id)/.test(e?.message) ? "again" : "done")), insertMs));
    if (took === "keys" || took === "again") return took;
    if (took !== "insert") return "page";
    return (await hand(() => within(cdp.send("Input.insertText", { text }, ear.sessionId).then(() => "page", () => "unknown"), insertMs))) ?? "page";
  };
  try {
    const targets = await within(targetsOf(cdp), left());
    if (!targets) return "unknown";
    const hung = targets.some((targetId) => open.has(targetId));
    for (const targetId of targets) {
      if (open.has(targetId)) continue;
      const ear = { sessionId: "", frames: new Map(), answers: [], ready: false, listening: null };
      ears.set(targetId, ear);
      open.add(targetId);
      ear.listening = listen(ear, targetId).catch(() => {}).finally(() => open.delete(targetId));
    }
    await within(Promise.all([...ears.values()].map((ear) => ear.listening)), Math.min(listenMs, left()));
    const inTime = !hung && [...ears.values()].every((ear) => ear.ready);
    press(word);
    // A page that was busy hears the key late: it is listened to until the silence is explained.
    const place = await within(heard, probeMs) ?? await within(Promise.race([heard, check(inTime).then((deaf) => ({ deaf }))]), left());
    if (!place) return "unknown";
    if (place.ear) return text === undefined ? "page" : await put(place);
    if (place.deaf) return "elsewhere";
    return hung ? "unknown" : "again"; // a tab known to hang is not waited for a second time
  } finally {
    over = true;
    for (const ear of ears.values()) if (ear.ready) void end(ear);
  }
}
