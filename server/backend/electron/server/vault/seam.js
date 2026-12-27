// Where the browser half docks on. Nothing in this folder touches a browser: it asks the one object registered here.
//
//   measure(target)      looks at the browser of an agent NOW
//     → { browser, projectId, url, origin, topOrigin, fields }   `projectId`: the project whose sign-ins this browser has, null = the workspace's; the form that is there: `origin` of the frame it stands in, `topOrigin` of the
//                                                      page, `fields` of username · password · code, `browser` an id of the browser
//     → { code, detail? }                              why there is none to fill: `browser_missing`, `after_a_step` or a status of the sheet (wire.js). `covered` with `no_form`:
//                                                      there is a form, but something lies over it
//   fill(request, value) types the value in and waits for what the page makes of it
//     → { status, domains, detail? }                   `status` of wire.js STATUSES, `domains` the websites it went through, `detail` as on the card
//   kept(browser)        (optional) is this browser locked right now because it waits for a one-time code? Synchronous
//   giveUp(browser)      (optional) no longer: what was begun there is gone, the page stands there anew; → when the browser can be used again
//   hold(target)         (optional) keeps the browser of an agent whose run has ended; → a function that lets go
//   settled(target, origin, done)  (optional) the sign-in at `origin` is over without a filling that succeeded. `done`: a person says they are signed in there. Called before the browser is let go
//
// `target`  { chatId, agentId, dynRun, profile, instance, url, reopen }: whose browser (`agentId` "" = the chat's main agent, `profile`
//           the profile of its MCP server, `instance` "<project>/<instance>" or ""). `url` is the agent's hint while it calls the tool
//           and the page of the measured form later on; only with `reopen` may a browser that is gone be opened again, there.
// `request` the target plus { id, grantId, purpose, fields, origin, topOrigin, projectId, login, signal }. `projectId`: whose logins were offered; a browser that has the sign-ins of another one is not filled in. `login`: the value comes from the vault (false: a person typed it). `fill` checks `origin` and `topOrigin` against
//           the page ONCE MORE before it types (`page_changed`, `foreign_frame`). `signal` ends when nobody waits any more.
// `value`   { username?, password? } or { code? }: exactly keys of `fields`. It belongs into the page and nowhere else: not into a log
//           line, an error text, the answer or an event. `fill` keeps no reference to it.
// A throw of `fill` counts as `unknown`: the form may have been filled, so it is never repeated. A throw of `measure` counts as `unsupported`,
// one of `hold` as not held. No error of the three may quote the page, a field or an address: what was typed can still stand there. (This
// side logs fixed words and never the error itself.)
let browserHalf = null;
export function setLoginBrowser(half) {
  if (half && (typeof half.measure !== "function" || typeof half.fill !== "function")) throw new Error("setLoginBrowser: measure and fill are needed");
  browserHalf = half || null;
}
export const loginBrowser = () => browserHalf;

/**
 * THE switch: may an agent be offered `cbase_login` at all? Only where somebody can fill a form and where somebody can answer: the
 * vault is the gateway's, and only the entry of the container (headless.js, `CBASE_CONTAINER`) runs behind one. The desktop app's own
 * server has none, there a request would wait forever.
 */
export const loginOffered = () => Boolean(browserHalf) && process.env.CBASE_CONTAINER === "1";
