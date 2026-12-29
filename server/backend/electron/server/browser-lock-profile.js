// What stands in a browser's profile that would lead a login elsewhere, asked by the lock (browsers.js lockBrowser) before it is handed out.
//
// A client has no session on Chrome's own pages (browser-gate.js "CHROME'S OWN PAGES"); this is the second belt, because what is set there
// survives every cut: a PROXY sees everything that is not encrypted, and with a certificate authority of its own, which Chromium's page for
// testing policies takes from anybody who can open it, also what is (measured: the page then counts as secure). A WARNING about a
// certificate that somebody clicked away lets whoever answers for that host write into the page (browser-warnings.js). Chromium answers all of it itself,
// on pages of its own, in about a tenth of a second; the files of the profile are written later.
//
// The default is `system`: no proxy of the profile's, the environment of the browser counts. The policies are looked for by name, whoever set
// them: the page for testing can give any origin.

import { WARNINGS, warnedHosts } from "./browser-warnings.js";

const PROXY = `new Promise((said) => chrome.settingsPrivate.getAllPrefs((all) => said(all
  .filter(({ key, value }) => (key === "proxy" && value?.mode !== "system") || (key === "proxy_override_rules" && value?.length)).map(({ key }) => key))))`;
const POLICIES = `import("chrome://resources/js/cr.js").then(({ addWebUiListener }) => new Promise((said) => {
  const found = [];
  const look = (o) => { for (const [name, value] of Object.entries(o || {})) if (value && typeof value === "object") { if (/^(Proxy|CA[A-Z]|CertificateTransparency)/.test(name) && "source" in value) found.push(name); look(value); } };
  addWebUiListener("policies-updated", (names, values) => { look(values); said(found); });
  chrome.send("listenPoliciesUpdates");
}))`;
const PREFERENCES = "chrome://prefs-internals/";
/** A page of Chrome that does not say anything in this time: then nobody knows, and the lock is refused as busy, not as unclean. A slow machine takes seconds;
 * a browser that has ended says so at once. */
export const ASK_MS = 30_000;

// Open `url` behind the tabs and ask there. Nothing may wait IN the page: on a machine under load the system lets the process of a page nobody sees
// sleep, and then neither a timer in it nor its loading goes on until a message arrives (measured on macOS: a timer of one second was three late and
// fired with the next command). So the question is put once and the answer looked for from here, again and again: each look wakes the page. A page that
// has just been replaced, or whose scripts are not there yet, is asked anew at once, and every page after AGAIN looks: a message to Chromium may be lost.
const LOOK_MS = 20, AGAIN = 50;
const look = (question, round) => `(() => {
  const here = (window.cbaseAsks ||= { round: 0 });
  if (here.round < ${round}) { const said = ${question}; here.round = ${round}; said.then((found) => { here.found = found; }, () => { here.round = 0; }); }
  return here.found;
})()`;
/** A page that has not answered by then is stuck, and a new one is asked beside it; the next has twice as long. One page in a thousand never answered, however long one
 * looked (a full run stood still at it), while the browser went on. */
export const STUCK_MS = 6_000;
const STUCK = Symbol("stuck");
const GONE = /session closed|session with given id/i; // the page has ended: it will not answer any more
async function ask(cdp, page, question, until, opened) {
  for (let patience = STUCK_MS; !until.over; patience *= 2) {
    const said = await askPage(cdp, page, question, until, opened, patience);
    if (said !== STUCK) return said;
  }
  return null;
}
async function askPage(cdp, page, question, until, opened, patience) {
  const { targetId } = await cdp.send("Target.createTarget", page);
  opened(targetId);
  const { sessionId } = until.over ? {} : await cdp.send("Target.attachToTarget", { targetId, flatten: true }).catch((e) => { if (cdp.ended()) throw e; return {}; }); // closed already
  let timer = null;
  const tired = new Promise((r) => { timer = setTimeout(r, patience, STUCK); });
  try {
    for (let n = 0; sessionId && !until.over; n++) {
      const asked = cdp.send("Runtime.evaluate", { expression: look(question, 1 + Math.floor(n / AGAIN)), returnByValue: true }, sessionId)
        .catch((e) => { if (cdp.ended()) throw e; return { gone: GONE.test(e.message) }; }); // otherwise the page is still loading
      asked.catch(() => {}); // the browser may end when nobody waits for this one any more
      const r = await Promise.race([asked, tired]); // the look itself may stay without an answer
      if (r === STUCK) return STUCK;
      if (Array.isArray(r?.result?.value)) return r.result.value;
      if (r.gone) break;
      await new Promise((go) => { setTimeout(go, LOOK_MS); });
    }
    return null;
  } finally { clearTimeout(timer); }
}

/**
 * `cdp`: B's own line, while the browser is locked. Not the holder's: when that one attaches, the page ends what it is still loading (browser-gate.js
 * `undisturbed`), and one of these pages then stayed empty for good (measured, one lock in twenty). `opened(targetId)` hears of each page this opens as soon as it is there, `close(targetId)` → promise closes it; both also after
 * the answer, for one Chromium opened too late. → `{ found, warned, silent }`: the names of what leads elsewhere, the hosts whose warning was clicked away,
 * and who did not answer, so that nobody knows; all empty for a clean profile. By then the pages are being closed.
 */
export async function profileLeadsElsewhere(cdp, { opened, close, askMs = ASK_MS }) {
  const until = { over: false }, open = [];
  const known = (targetId) => { opened(targetId); if (until.over) void close(targetId); else open.push(targetId); };
  let late = null;
  const deadline = new Promise((r) => { late = setTimeout(() => { until.over = true; r({ found: [], warned: [], silent: ["Chrome"] }); }, askMs); });
  try {
    const pages = [["chrome://settings/", PROXY], ["chrome://policy/", POLICIES], [PREFERENCES, WARNINGS]];
    const asked = Promise.all(pages.map(([url, question]) => ask(cdp, { url, background: true }, question, until, known)))
      .then((all) => ({ found: [...new Set([...(all[0] || []), ...(all[1] || [])])], warned: warnedHosts(all[2] || []), silent: pages.filter((_, i) => !all[i]).map(([url]) => url) }));
    asked.catch(() => {}); // after the deadline nobody waits for it
    return await Promise.race([asked, deadline]);
  } finally {
    until.over = true;
    clearTimeout(late);
    await Promise.all(open.map(close));
  }
}

const GLANCE_MS = 3_000;
/** The warned hosts alone, for a look before anybody is asked to approve: in a page nobody sees, over B's own line. [] when it does not answer; the lock asks again. */
export async function warnedNow(cdp) {
  const until = { over: false }, open = [];
  const close = (targetId) => cdp.send("Target.closeTarget", { targetId }).catch(() => {});
  const late = setTimeout(() => { until.over = true; }, GLANCE_MS);
  try {
    return warnedHosts(await ask(cdp, { url: PREFERENCES, hidden: true }, WARNINGS, until, (id) => open.push(id)) || []);
  } catch { return []; } finally { clearTimeout(late); await Promise.all(open.map(close)); }
}
