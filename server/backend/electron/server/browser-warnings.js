// The certificate warnings somebody has clicked away in a browser. Chromium keeps them in the profile, a week each, for a host and its port: from then on
// it takes what answers there without a word, whoever that is. A client can do that, too (typing `thisisunsafe` into the warning). So while a login
// is typed there must be none (browser-lock-profile.js asks, browsers.js lockBrowser refuses), and a browser that is started anew has forgotten them
// (browser-profiles.js): that is the way out for the person.
//
// Chromium offers no way to take one back from here (measured in 151): its page for deleting browser data ends the whole browser when it is asked over the
// debugging protocol, the lists of its settings do not know the kind, `Storage.clearDataForOrigin` and the empty cache leave it. Its own view of the
// preferences names them at once, the file of the profile only some seconds later.
//
// This machine itself does not count: nobody stands between it and itself, and a self-made certificate is the usual thing there.
const KIND = "ssl_cert_decisions";

/** Asked in `chrome://prefs-internals/` → `[[pattern, runs out at (microseconds since 1601)]]`. A page that says something else is no answer. */
export const WARNINGS = `(async () => {
  const { exceptions } = JSON.parse(document.body.textContent).profile.content_settings;
  if (!exceptions || typeof exceptions !== "object") throw new Error("no exceptions");
  const all = exceptions.${KIND} ?? {};
  return Object.entries("value" in all ? all.value : all).filter(([, s]) => Object.keys(s?.setting?.cert_exceptions_map ?? { unknown: 1 }).length).map(([pattern, s]) => [pattern, String(s?.setting?.decision_expiration_time ?? "")]);
})()`;

const LOOPBACK = /^(localhost|.+\.localhost|127(\.\d{1,3}){3}|\[::1\])(:\d+)?$/;
const overAt = (time) => (/^\d+$/.test(time) ? Number(time) / 1000 - 11_644_473_600_000 : Infinity);
// `https://bad.example.org:443,*` → `bad.example.org`; what cannot be read counts, under no name.
const hostOf = (pattern) => /^https?:\/\/([a-z0-9.\-_]+|\[[0-9a-f:.]+\])(:\d{1,5})?(,|$)/i.exec(pattern)?.slice(1, 3).join("").replace(/:443$/, "").toLowerCase().slice(0, 253) || "?";

/** The hosts of an answer to `WARNINGS` that stand in the way of a login. */
export const warnedHosts = (answer, now = Date.now()) => [...new Set(answer.filter(([, time]) => overAt(time) > now).map(([pattern]) => hostOf(pattern)).filter((h) => !LOOPBACK.test(h)))];

/**
 * No warning may be clicked away while the browser is locked. A client that had a session on the page of a warning can have left a timer in it that goes on
 * after the cut (measured: the exception was there four seconds into the lock). So every such page is left before the question is asked; what it had already done is
 * in the answer then, for Chromium notes it before it loads the page. `gate`: browser-gate.js, over B's own line. → did all of them go, in time?
 */
const LEAVE_MS = 10_000, AGAIN_MS = 50;
// What Chromium says while a tab is just changing from one page to the next (measured in 151): no answer about either, so it is asked again.
const CHANGING = /Not attached to an active page/;
export async function leaveWarnings(gate) {
  const own = gate.inside(), states = new Map();
  const hear = (m) => { if (m.method === "Security.visibleSecurityStateChanged") states.set(m.sessionId, m.params.visibleSecurityState); };
  gate.onEvent(hear);
  const { targetInfos } = await own.send("Target.getTargets");
  let over = false;
  const gone = async ({ targetId }) => {
    let sessionId = "";
    try {
      ({ sessionId } = await own.send("Target.attachToTarget", { targetId, flatten: true }));
      await own.send("Security.enable", {}, sessionId); // the browser answers this, not the page, and says first how it stands
      const state = states.get(sessionId);
      if (state && !state.certificateSecurityState?.certificateNetworkError) return true;
      // A page somebody has let through before looks the same to it; that one is no page of Chromium's.
      const { frameTree } = await own.send("Page.getFrameTree", {}, sessionId);
      return !frameTree.frame.unreachableUrl || !(await own.send("Page.navigate", { url: "about:blank" }, sessionId)).errorText;
    } catch (e) {
      if (gate.ended) throw e;
      if (CHANGING.test(e?.message) && !over) return null;
      return !(await own.send("Target.getTargets")).targetInfos.some((t) => t.targetId === targetId); // closed meanwhile
    } finally { if (sessionId) await own.send("Target.detachFromTarget", { sessionId }).catch(() => {}); }
  };
  const all = Promise.all(targetInfos.filter((t) => t.type === "page").map(async (target) => {
    let answer = await gone(target);
    while (answer === null) { await new Promise((r) => { setTimeout(r, AGAIN_MS); }); answer = await gone(target); }
    return answer;
  })).then((answers) => answers.every(Boolean));
  all.catch(() => {}); // after the deadline nobody waits for it
  let late = null;
  try { return await Promise.race([all, new Promise((r) => { late = setTimeout(r, LEAVE_MS, false); })]); } finally { over = true; clearTimeout(late); gate.own.handlers.delete(hear); }
}

/** The preferences of a profile without them; the same object back if there are none. */
export function withoutWarnings(prefs) {
  const all = prefs?.profile?.content_settings?.exceptions?.[KIND];
  if (!all || typeof all !== "object") return prefs;
  const kept = Object.entries(all).filter(([pattern]) => LOOPBACK.test(hostOf(pattern)));
  if (kept.length === Object.keys(all).length) return prefs;
  const { profile } = prefs, { content_settings: settings } = profile;
  return { ...prefs, profile: { ...profile, content_settings: { ...settings, exceptions: { ...settings.exceptions, [KIND]: Object.fromEntries(kept) } } } };
}
