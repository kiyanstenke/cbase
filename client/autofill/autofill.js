// Logins for the person in the native browser: the chip at a field of a sign-in form, and what goes into the page after its click. Knows no Electron: browser.js
// hands over each tab (`watch`), chip.js draws, the vault window asks (../vault/window.js `logins`), so client/test/autofill.test.mjs drives it with tabs of its own.
//
// What holds here:
//   · Nothing happens by itself. The page is only looked at after a person did something in it, and only a click on the chip, which is no part of the page, goes on.
//   · Whose page it is, is read by the main process at the document itself, never taken from anybody: at the look, and once more right before a value goes in. Another
//     document, another address or another form by then gets nothing (`put`).
//   · On this Mac the document has to have come through the tunnel that stands there now (`tab.served`): the page of another project stays when the port changes hands.
//   · The chip gets a kind and a user name; the vault window asks for finger or password each time; the value goes from the vault's code straight into the page and is kept
//     nowhere. It is never sent off here: that does the person.
//   · What a person typed and sent is offered for saving by offers.js, on the same chip.
//   · Unknown is no "none": as long as the names of the workspaces or the list of logins cannot be read, there is no chip.
import { question } from "./in-page.js";
import { saveOffers } from "./offers.js";
import { candidatesAt, staysHere, surroundings, trusted, tunnelAt } from "./rules.js";
import { suggests } from "../vault/suggest.js";

/** After something a person did, so long until the page is looked at: the cursor has moved by then. */
export const LOOK_MS = 120;
const LOOK_AFTER_KEYS = ["Tab", "Enter"];

/** `chip`: `{ show(what), hide(), focused(), focus(), close() }` (chip.js). `logins`: `{ known(), workspaces(), open(job), never(origin), say(english, params) }` of the vault window. `forwards()`: the
 *  tunnels of main.js; `stranger(port)`: whether another program listens there beside the tunnel. `told`: `{ has(scope), add(scope) }`, the places where the person knows that this
 *  sign-in is not the one of the agents. */
export function createAutofill({ chip, logins, forwards, stranger, told, now = Date.now, later = setTimeout, stop = clearTimeout }) {
  const { say } = logins;
  let shown = null; // { tab, seen, kind, names, … }: the chip that stands at a field
  let timer = null, round = 0;

  const ask = (tab, job, data) => Promise.resolve(tab.run(question(job, data))).catch(() => null);
  /** The origin of the document in this tab when all three agree: the browser's word for the document, its address, and what the page's own window says. */
  const originOf = (tab, seen) => { let at = null; try { at = new URL(tab.url()).origin; } catch { /* no address */ } return at !== null && at === tab.origin() && at === seen.origin ? at : null; };
  /** `served`: the tunnel the document in question came through (rules.js tunnelAt). */
  async function allowed(tab, origin, served = tab.served) {
    const around = surroundings(tab.scope, await logins.workspaces());
    if (!around) return null;
    const { ok, port } = trusted(origin, tab.scope, around, forwards());
    return ok && (port === null || (served === tunnelAt(origin, forwards()) && !(await stranger(port)))) ? around : null;
  }

  /** What stands on the chip: the one at a field, else what is offered for saving. */
  function draw() {
    if (shown) { chip.show(shown.what); return; }
    const { offer } = offers, area = offer?.tab.area();
    if (!area) { chip.hide(); return; }
    const site = new URL(offer.origin).host;
    chip.show({
      text: offer.kind === "new" ? say("{site} took the new password. Save it?", { site }) : say("Save this login for {site}?", { site }), note: offer.username || null,
      actions: [{ id: "save", text: say("Save") }, { id: "later", text: say("Not now") }, { id: "never", text: say("Never for this website") }], field: null, zoom: 1, area,
    });
  }
  const offers = saveOffers({ ask, originOf, allowed, logins, changed: () => { if (!shown) draw(); }, now, later, stop });

  function hide() { round++; stop(timer); timer = null; if (shown) { shown = null; draw(); } }
  const soon = (tab) => { stop(timer); timer = later(() => look(tab), LOOK_MS); };

  async function look(tab) {
    const mine = ++round, { document: at } = tab, stale = () => mine !== round || tab.gone || tab.document !== at || !tab.area();
    timer = null;
    const none = () => { if (mine === round && shown) { shown = null; draw(); } };
    if (stale()) return;
    const seen = await ask(tab, "look");
    if (stale()) { none(); return; }
    const origin = seen && seen.empty === true ? originOf(tab, seen) : null;
    if (!origin || !staysHere(origin, seen.sends)) { none(); return; }
    const state = await logins.known(), around = state?.exists ? await allowed(tab, origin) : null;
    if (stale() || !around) { none(); return; }
    const what = seen.kind === "new" ? newPassword(state, seen) : login(state, seen, origin, around);
    if (!what) { none(); return; }
    shown = {
      tab, seen, origin, around, name: what.name,
      what: {
        text: what.text, note: told.has(tab.scope) ? null : say("Signing in here does not sign in your agents. They use their own browser."), actions: [],
        field: seen.rect, zoom: tab.zoom(), area: tab.area(),
      },
    };
    draw();
  }
  function login(state, seen, origin, around) {
    const all = candidatesAt(state.entries, { origin, ...around, code: seen.kind === "code" });
    const named = seen.field === "username" ? [] : all.filter((e) => e.username && e.username.toLowerCase() === seen.name.trim().toLowerCase());
    const names = (named.length ? named : all).map((e) => e.username);
    if (!names.length) return null;
    return { text: names.length > 1 ? say("Choose a login") : names[0] ? say("Fill in as {name}", { name: names[0] }) : say("Fill in"), name: names.length === 1 ? names[0] : null };
  }
  /** Only where it can be set aside before it goes in (`keeps`), and where the website lets it be long enough. */
  const newPassword = (state, seen) => (state.keeps && suggests(seen) ? { text: say("Suggest a password"), name: seen.name.trim() } : null);

  /** The value goes into the document that was looked at, or nowhere. `values`: what the login has of name, password and code, or `{ fresh }`, a new password. → `{ code: null }` when it is in, else
   *  why not, `typed`: something of it is, or nobody knows. */
  async function put({ tab, seen, origin }, document, values) {
    const moved = { code: "MOVED", typed: false };
    const there = () => !tab.gone && tab.document === document && originOf(tab, seen) === origin;
    if (!there() || !(await allowed(tab, origin)) || !there()) return moved;
    offers.filled(tab, origin, values); // before it is in: the person may send it at once
    const r = await ask(tab, "fill", { token: seen.token, origin, href: seen.href, sends: seen.sends, values });
    if (r === "ok") { tab.focus(); return { code: null }; }
    if (r === "moved") return moved;
    if (r?.refused === true) return { code: "REFUSED_THERE", typed: r.typed !== false };
    if (Number.isInteger(r?.tooLong)) return { code: "NO_FORM", status: "too_long", detail: String(r.tooLong), typed: false };
    return { ...moved, typed: true }; // "partly", or no answer
  }

  /** What the person did at the chip. */
  function act(what) {
    const s = shown;
    if (!s) { offers.act(what); return; }
    hide();
    told.add(s.tab.scope);
    s.tab.focus(); // the chip had the keys and is gone; behind the vault window the cursor stands in the page again
    if (what !== "go") return;
    const { document } = s.tab, { kind, min, max } = s.seen;
    logins.open({ page: "fill", kind, origin: s.origin, projectId: s.around.projectId, workspaceId: s.around.workspaceId, name: s.name, ...(kind === "new" ? { limits: { min, max } } : {}), put: (values) => put(s, document, values) });
  }

  return {
    act,
    hide,
    /** Somebody else may sit here: nothing that was typed is remembered. */
    drop() { offers.drop(); hide(); },
    /** The window is gone. */
    close() { offers.drop(); hide(); chip.close(); },
    /** `tab`: `{ scope, run(code), url(), origin(), loading(), area(), zoom(), focus() }`, `area()` null while the page cannot be seen. Here it gets `document`, a number that goes up with every
     *  document, `served`, the tunnel it came through, and `gone`. → what browser.js tells of it. */
    watch(tab) {
      Object.assign(tab, { document: 0, served: null, gone: false });
      const mine = () => shown?.tab === tab;
      return {
        /** Something a person did in the page, as Electron's "input-event" says it. */
        input({ type, key, x, y, button }) {
          // Read when the button goes DOWN: once it is up the page has had its click, may have emptied the field, or is gone.
          if (type === "mouseDown" && (button ?? "left") === "left" && Number.isFinite(x) && Number.isFinite(y)) offers.pressed(tab, { x: x / tab.zoom(), y: y / tab.zoom() });
          if (type === "mouseUp" || type === "touchEnd" || type === "gestureTap" || (type === "keyUp" && (LOOK_AFTER_KEYS.includes(key) || mine()))) soon(tab);
          else if (/^(mouseWheel|gestureScrollBegin|gesturePinchBegin)$/.test(type) && mine()) hide();
        },
        /** A key before the page gets it. true: it was for the chip. */
        key({ type, key, meta, control, alt, shift, isAutoRepeat, isComposing }) {
          if (type === "keyDown" && key === "Enter" && !isAutoRepeat && !isComposing) offers.pressed(tab, null);
          if (!mine() || type !== "keyDown" || meta || control || alt || shift) return false;
          if (key === "Escape") { act("dismiss"); return true; }
          if (key === "ArrowDown") { chip.focus(); return true; }
          return false;
        },
        /** Another document stands there; `status`: what the website answered with. */
        loaded(status = 200) { tab.document++; tab.served = tunnelAt(tab.url(), forwards()); offers.loaded(tab, status); if (mine()) hide(); },
        /** The page, or the window around it, has moved or is out of sight. */
        moved() { if (mine()) { hide(); if (tab.area()) soon(tab); } else if (!shown && offers.offer) draw(); },
        /** The keyboard has gone elsewhere: to the chip, or away from the page. */
        left() { if (mine()) later(() => { if (mine() && !chip.focused()) hide(); }, 0); },
        closed() { tab.gone = true; offers.closed(tab); if (mine()) hide(); },
      };
    },
  };
}
