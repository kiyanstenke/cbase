// What of an import may come in. The desktop app has chosen and left out already (client/import/); here nothing is taken on trust, for whoever has a session can send a part. Pure: a part
// in, what is taken of it out. Its values stand in no error and no log line.
//
// NEVER TAKEN, by itself or as the page around a frame:
//   the websites where a person has the account of a provider (providers/account-sites.json, one list for this server and the desktop app): that is their own subscription, and agents get at it
//     through the sign-in of cbase alone;
//   what goes to this cbase server, and its session cookie under any host: with it an agent would be the person there;
//   what was sent in the open, except on this machine: others on the way could have read or written it.
// These rules stand once more in client/import/website.js; test/logins-import-rules.test.js holds the two together.
import fs from "node:fs";
import { registeredName } from "../vault/site.js";
import { cookieIsUnder, cookieKey, hostOf } from "./stock.js";

/** For one website; `cookie`: name and value of one. `websites`: of one import, `perPlace`: of one place. */
export const IMPORT_MAX = Object.freeze({ bytes: 2 * 1024 * 1024, cookies: 300, cookie: 4_096, origins: 20, storage: 1024 * 1024, websites: 200, perPlace: 500 });
/** A cookie without an end gets a week: a browser here keeps none that has none. */
export const SESSION_DAYS = 7;
/** server/gateway/index.js `COOKIE`. */
export const GATEWAY_COOKIE = "cbase_gw";
const ACCOUNT_SITES = Object.values(JSON.parse(fs.readFileSync(new URL("../providers/account-sites.json", import.meta.url), "utf8"))).flat();

/** `code`: BODY (no such form), EXCLUDED (never taken), TOO_LARGE. */
export const fault = (code) => Object.assign(new Error(code), { code });

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[::1\]|.+\.localhost)$/;
const isLoopback = (host) => LOOPBACK.test(host);
const below = (host, name) => host === name || host.endsWith(`.${name}`);
const isAccount = (host) => ACCOUNT_SITES.some((name) => below(host, name));
/** This machine has many names, and a server that runs on it answers to every one of them. */
const isOwn = (host, own) => own.some((o) => host === o || (isLoopback(host) && isLoopback(o)));
/** Does a browser send a cookie of this `domain` to this server? One with a dot in front goes to everything below, too. */
const goesHome = (domain, own) => isOwn(hostOf(domain), own) || (domain.startsWith(".") && own.some((o) => below(o, hostOf(domain))));

/** What the gateway adds to a request (server/gateway/vault-contract.js PUBLIC_HOST_HEADER). */
export const HOST_HEADER = "x-cbase-public-host";
/** The hosts of this cbase server, `null` = not known, and then nothing may be imported. `header`: what the gateway names (server/gateway/README.md, "The gateway's own hosts"). Without a gateway it is the
 *  host the request was sent to. */
export function ownHosts({ header, host, gateway }) {
  const names = gateway ? String(header ?? "").split(",").map((h) => h.trim()).filter(Boolean) : [host];
  try { return names.length ? names.map((h) => new URL(`http://${h}`).hostname) : null; } catch { return null; }
}

/** Is it a website an import can be for: a registered name, or a host of this machine? Throws if it may never be. */
export function checkSite(site, own) {
  if (typeof site !== "string" || site.length > 253 || !(isLoopback(site) || registeredName(site) === site)) throw fault("BODY");
  try { if (new URL(`https://${site}/`).hostname !== site) throw fault("BODY"); } catch { throw fault("BODY"); }
  if (isAccount(site) || (isLoopback(site) && isOwn(site, own))) throw fault("EXCLUDED");
}

const isText = (v, most) => typeof v === "string" && v.length <= most && !/\p{Cc}/u.test(v);
const oneOf = (list) => (v) => v === undefined || list.includes(v);
const SAME_SITE = oneOf(["Strict", "Lax", "None"]), PRIORITY = oneOf(["Low", "Medium", "High"]), SCHEME = oneOf(["Unset", "NonSecure", "Secure"]);
const originOf = (v) => { try { const u = new URL(v); return /^https?:$/.test(u.protocol) && u.origin === v ? u : null; } catch { return null; } };

/** The cookie in the form the stock keeps, `null` = not taken. Every field is written here: what else came with it stays behind. */
function cookieFrom(c, site, own, now) {
  if (!c || typeof c !== "object") throw fault("BODY");
  const { name, value, domain, path, expires, httpOnly = false, secure = false, sameSite, priority, sourcePort, partitionKey } = c, host = typeof domain === "string" ? hostOf(domain) : "";
  if (![name, value].every((t) => typeof t === "string" && !/[^\P{Cc}\t]|;/u.test(t)) || !(name || value) || name.includes("=") || Buffer.byteLength(name) + Buffer.byteLength(value) > IMPORT_MAX.cookie) return null;
  if (!isText(path, 1024) || !path.startsWith("/") || typeof httpOnly !== "boolean" || typeof secure !== "boolean" || !SAME_SITE(sameSite) || !PRIORITY(priority) || !SCHEME(c.sourceScheme)) return null;
  // A browser refuses these itself, and one it refuses is no sign-in.
  if ((sameSite === "None" && !secure) || (/^__(host|secure)-/i.test(name) && !secure) || (/^__host-/i.test(name) && (domain.startsWith(".") || path !== "/"))) return null;
  if (!host || originOf(`https://${host}`) === null) return null;
  const top = partitionKey === undefined ? null : originOf(partitionKey?.topLevelSite);
  if (partitionKey !== undefined && (top === null || typeof partitionKey.hasCrossSiteAncestor !== "boolean" || !secure)) return null;
  if (sourcePort !== undefined && !(Number.isInteger(sourcePort) && sourcePort >= -1 && sourcePort <= 65_535)) return null;
  const ends = expires === undefined || expires <= 0 ? now / 1000 + SESSION_DAYS * 86_400 : expires;
  if (!Number.isFinite(ends) || ends <= now / 1000) return null;
  // Said outright, as the browser will tell it: or it would be another cookie than the one a sign-out there takes away.
  const sourceScheme = c.sourceScheme === undefined || c.sourceScheme === "Unset" ? (secure ? "Secure" : "NonSecure") : c.sourceScheme;
  const cookie = {
    name, value, domain: `${domain.startsWith(".") ? "." : ""}${host}`, path, expires: ends, httpOnly, secure, ...(sameSite ? { sameSite } : {}), priority: priority ?? "Medium", sourceScheme,
    sourcePort: sourcePort > 0 ? sourcePort : sourceScheme === "Secure" ? 443 : 80, ...(top ? { partitionKey: { topLevelSite: top.origin, hasCrossSiteAncestor: partitionKey.hasCrossSiteAncestor } } : {}),
  };
  if (!cookieIsUnder(cookie, site) || name === GATEWAY_COOKIE || isAccount(host) || (top && isAccount(top.hostname)) || goesHome(cookie.domain, own)) return null;
  return sourceScheme === "Secure" || isLoopback(host) ? cookie : null;
}

function originTaken(origin, site, own) {
  const u = originOf(origin);
  return u !== null && below(u.hostname, site) && !isAccount(u.hostname) && !isOwn(u.hostname, own) && (u.protocol === "https:" || isLoopback(u.hostname));
}

/**
 * One website of an import, as it was unsealed. → `{ source, cookies, storage, refused: { cookies, storage } }`, the last ones counted. Throws what `fault` says when it is no such thing, or more than may come.
 */
export function readPart(part, site, own, now = Date.now()) {
  checkSite(site, own);
  const { source, cookies, storage } = part ?? {};
  const isItem = (i) => Array.isArray(i) && i.length === 2 && i.every((t) => typeof t === "string");
  if (!Array.isArray(cookies) || !Array.isArray(storage) || !storage.every((s) => typeof s?.origin === "string" && Array.isArray(s.items) && s.items.every(isItem))) throw fault("BODY");
  if (!isText(source?.browser, 40) || !source.browser || !["profile", "profileLabel", "device"].every((k) => isText(source[k], 200))) throw fault("BODY");
  const words = storage.reduce((n, s) => n + s.items.reduce((m, [k, v]) => m + Buffer.byteLength(k) + Buffer.byteLength(v), 0), 0);
  if (cookies.length > IMPORT_MAX.cookies || storage.length > IMPORT_MAX.origins || words > IMPORT_MAX.storage || Buffer.byteLength(JSON.stringify({ cookies, storage })) > IMPORT_MAX.bytes) throw fault("TOO_LARGE");
  const taken = new Map(cookies.map((c) => cookieFrom(c, site, own, now)).filter(Boolean).map((c) => [cookieKey(c), c]));
  const kept = storage.filter((s) => originTaken(s.origin, site, own)).map(({ origin, items }) => ({ origin, items }));
  return {
    source: { browser: source.browser, profile: source.profile, profileLabel: source.profileLabel, device: source.device },
    cookies: [...taken.values()], storage: kept, refused: { cookies: cookies.length - taken.size, storage: storage.length - kept.length },
  };
}
