// A tab, a chip and a list of logins for the tests of client/autofill/autofill.js. The clock is the test's; what the page answers is `tab.seen` and `tab.filled`.
import { createAutofill } from "../autofill/autofill.js";

export const SHOP = "https://shop.example.com", TOKEN = "look-1";
export const everywhere = [{ kind: "all", id: "" }], inProject = [{ kind: "project", id: "p1" }], inWorkspace = [{ kind: "workspace", id: "w1" }];
export const entry = (username, more = {}) => ({ id: `id-${username}`, username, sites: [SHOP], hasPassword: true, hasTotp: false, scopes: everywhere, ...more });
export const forward = (port, more = {}) => ({ port, localPort: port, instance: "p1/main", ...more });
const seenAt = (origin, more = {}) => ({ token: TOKEN, origin, href: `${origin}/login`, kind: "login", field: "password", empty: true, name: "", rect: { x: 10, y: 20, w: 200, h: 30 }, sends: [{ method: "post", action: `${origin}/go` }, { method: "post", action: `${origin}/go` }], ...more });
/** Everything a promise already brings has happened. */
export const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => { setImmediate(r); }); };

export function bench({ entries = [entry("ada")], forwards = [], workspaces = [{ id: "w1", projects: [{ id: "p1" }, { id: "p2" }] }, { id: "w2", projects: [{ id: "p9" }] }], scope = "proj:p1", make = createAutofill, more = {} } = {}) {
  let timers = [], clock = 1_000_000;
  const b = { shown: null, opened: [], told: new Set(), known: { exists: true, never: [], keeps: true, entries }, workspaces, forwards, strangers: new Set(), asked: [], nevers: [], chipHasKeys: false, now: () => clock };
  const chip = { show: (what) => { b.shown = what; }, hide: () => { b.shown = null; }, focused: () => b.chipHasKeys, focus: () => { b.chipHasKeys = true; }, close() {} };
  b.logins = { known: async () => b.known, workspaces: async () => b.workspaces, open: (job) => b.opened.push(job), never: (origin) => b.nevers.push(origin), say: (text, params = {}) => text.replace(/\{(\w+)\}/g, (m, k) => params[k] ?? m) };
  b.autofill = make({
    chip, logins: b.logins, forwards: () => b.forwards, stranger: async (port) => b.strangers.has(port), told: b.told, now: b.now,
    later: (fn, ms) => { const t = { fn, at: clock + ms }; timers.push(t); return t; }, stop: (t) => { timers = timers.filter((x) => x !== t); }, ...more,
  });
  /** `at`: the address the tab shows; `origin`: what the browser says of the document; `seen`: what the page says. */
  b.tab = (at = `${SHOP}/login`) => {
    const { origin } = new URL(at);
    const tab = { at, says: origin, seen: seenAt(origin), filled: [], answer: "ok", focused: 0, still: true, sent: null, busy: false, area: { x: 0, y: 0, width: 800, height: 600 } };
    const given = { scope, url: () => tab.at, origin: () => tab.says, loading: () => tab.busy, area: () => tab.area, zoom: () => 1, focus: () => { tab.focused++; }, run: async (code) => {
      const [, job, data] = /\)\("(\w+)", (.*), \{ inPage, [\w, ]+ \}\); \} catch \{ return null; \} \}\)\(\)$/s.exec(code);
      b.asked.push(job);
      if (job === "fill") { tab.filled.push(JSON.parse(data)); return tab.answer; }
      return tab[job === "look" ? "seen" : job] ?? null;
    } };
    tab.does = b.autofill.watch(given);
    tab.state = given;
    tab.does.loaded();
    /** Another website is there. */
    tab.go = (to, status = 200) => { tab.at = to; tab.says = new URL(to).origin; tab.seen = seenAt(tab.says); tab.does.loaded(status); };
    tab.click = async () => { tab.does.input({ type: "mouseDown" }); await settle(); tab.does.input({ type: "mouseUp" }); await b.pass(200); };
    return tab;
  };
  b.pass = async (ms) => {
    const until = clock + ms;
    await settle();
    for (;;) {
      const next = timers.filter((t) => t.at <= until).sort((x, y) => x.at - y.at)[0];
      if (!next) break;
      timers = timers.filter((t) => t !== next);
      clock = Math.max(clock, next.at);
      next.fn();
      await settle();
    }
    clock = until;
  };
  b.waiting = () => timers.length;
  b.text = () => b.shown?.text ?? null;
  return b;
}
