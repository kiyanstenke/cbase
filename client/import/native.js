// The cookies of an import in the browser of this app (../browser.js): the person's own, one profile per workspace and project. It gets the same ones as the agents' browsers
// on the server, as far as Electron can put them in: it knows no partitioned cookies, and Local Storage is not written here. What stays behind is counted, never dropped without a word.
//
// A website is replaced, as on the server: two sign-ins mixed are none. Taken out goes everything the profile has of it by then, whoever signed in.
//
// A website renews its session with an answer, and one that was asked for with the former cookies can come after they are gone: it would bring them back. So the answers to requests from before may set no
// cookie of that website any more (`cut`); whatever is asked for afterwards may, or nobody could sign in there again. Stopping the tabs would not do: a service worker and a request that outlives its page
// go on without them. Then the tabs show the website anew, without the sign-in.
import { scopeProfile } from "../browser-rules.js";
import { bareHost, websiteOf } from "./website.js";

const SAME_SITE = Object.freeze({ None: "no_restriction", Lax: "lax", Strict: "strict" });
/** A cookie as profile.js reads it → as `cookies.set` of Electron takes it; null for one it cannot keep. */
export function electronCookie(c) {
  if (c.partitionKey) return null;
  return {
    url: `https://${bareHost(c.domain)}/`, name: c.name, value: c.value, path: c.path, secure: c.secure, httpOnly: c.httpOnly, expirationDate: c.expires,
    sameSite: SAME_SITE[c.sameSite] ?? "unspecified",
    ...(c.domain.startsWith(".") ? { domain: c.domain } : {}), // without one it goes to this host alone
  };
}

const siteAt = (url) => { try { const { protocol, hostname } = new URL(url); return /^(http|ws)s?:$/.test(protocol) ? websiteOf(hostname) : null; } catch { return null; } };
/** So often a website is cleared that writes its cookies anew in between. */
const ROUNDS = 3;

const cuts = new WeakMap(); // session → website → the requests that were sent since its cookies went
/** From here on an answer sets cookies of `site` only where the request went out after this. The browser of the app looks at every request of its sessions (browser.js autoForward), so Electron
 *  tells of answers here whose requests are older than this listener. */
function cut(ses, site) {
  let sites = cuts.get(ses);
  if (!sites) {
    cuts.set(ses, sites = new Map());
    const over = ({ id }) => { for (const since of sites.values()) since.delete(id); };
    ses.webRequest.onSendHeaders(({ id, url }) => { sites.get(siteAt(url))?.add(id); });
    ses.webRequest.onHeadersReceived(({ id, url, responseHeaders = {} }, done) => {
      const since = sites.get(siteAt(url));
      done(since && !since.has(id) ? { responseHeaders: Object.fromEntries(Object.entries(responseHeaders).filter(([name]) => name.toLowerCase() !== "set-cookie")) } : {});
    });
    ses.webRequest.onCompleted(over);
    ses.webRequest.onErrorOccurred(over);
  }
  sites.set(site, new Set());
}

/** `session`, `webContents` of Electron. `scopes`: the browser's own keys, `ws:<id>` and `proj:<id>`. */
export function nativeCookies({ session, webContents }) {
  const of = (scope) => session.fromPartition(scopeProfile(scope));
  // Chromium does this for the whole registered name, whichever host stands here.
  // Cut before, so that nothing old comes in between, and after: what went out meanwhile may have had them still.
  const clear = async (ses, site) => { cut(ses, site); await ses.clearData({ dataTypes: ["cookies"], origins: [`https://${site}`] }); cut(ses, site); };
  /** What shows the website in this profile, a tab or a frame in one, loads anew. */
  const anew = (ses, site) => {
    const inside = (frame) => (siteAt(frame.url) === site ? [frame] : frame.frames.flatMap(inside));
    for (const w of webContents.getAllWebContents()) try { if (w.session === ses) for (const frame of inside(w.mainFrame)) if (frame === w.mainFrame) w.reload(); else frame.reload(); } catch { /* it is just closing */ }
  };
  return {
    /** → how many of them stay out, the most in any of these profiles. */
    async put(scopes, site, cookies) {
      const fit = cookies.map(electronCookie).filter(Boolean);
      let out = 0;
      for (const scope of scopes) {
        const ses = of(scope);
        await clear(ses, site);
        const refused = (await Promise.allSettled(fit.map((c) => ses.cookies.set(c)))).filter((r) => r.status === "rejected").length;
        await ses.cookies.flushStore();
        out = Math.max(out, refused);
      }
      return cookies.length - fit.length + out;
    },
    /** → whether nothing of the website is left in any of them. */
    async take(scopes, site) {
      let out = true;
      for (const scope of scopes) {
        const ses = of(scope);
        let left = true;
        for (let i = 0; left && i < ROUNDS; i++) { await clear(ses, site); left = (await ses.cookies.get({ domain: site })).length > 0; }
        await ses.cookies.flushStore();
        anew(ses, site);
        out &&= !left;
      }
      return out;
    },
  };
}
