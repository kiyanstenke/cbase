// Which website a page belongs to, and whether a login may be typed into it. Pure: addresses in, answers out. What the addresses ARE is
// measured by page.js.
//
//   An entry of the vault names exact origins (scheme, host, port). It fits an origin that is one of them, letter by letter, and
//   nothing else: not a subdomain, not the domain above it, not another port, not a host that looks alike. The gateway chooses the entry by
//   the same rule (server/gateway/vault-grants.js; test/vault-site.test.js holds the two together).
//   A password is typed only where nobody on the way can read it: over https, or on this machine and the project addresses.
//
// "One website" (`sameWebsite`) is something else and never chooses an entry. It says which frames and addresses belong together: the
// form in a frame of the page's own website, a form that is sent to its own website; a person's refusal goes by it too (`websiteOf`, requests.js). That needs the list of endings under which strangers
// register names (public-suffixes.txt, written by tools/public-suffixes.mjs): `a.github.io` and `b.github.io` are strangers.
import fs from "node:fs";

export const ORIGIN_MAX = 300; // server/gateway/vault-contract.js LIMITS.site
const MACHINE = /^(localhost|127(\.\d+){3}|\[::1\]|.+\.(localhost|cbase))$/;

let rules = null;
const suffixRules = () => (rules ||= new Set(fs.readFileSync(new URL("./public-suffixes.txt", import.meta.url), "utf8").split("\n").filter(Boolean)));

/** The origin of an address as a browser writes it (lower case, punycode, no default port, no user), null when it has none a login could stand for. */
export function originOf(address) {
  let u;
  try { u = new URL(String(address)); } catch { return null; }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || u.origin === "null") return null; // about:, data:, blob:, file:, a frame with no origin
  return u.origin.length <= ORIGIN_MAX ? u.origin : null;
}
/** Over http a password is readable for everybody on the way — except on this machine and to a project (`<project>.cbase`). */
export function safeOnTheWay(origin) {
  const u = new URL(origin);
  return u.protocol === "https:" || MACHINE.test(u.hostname);
}
/** May a login be typed into a page of this origin at all? A host with a dot at the end is a second spelling of another origin: no. */
export function fillable(origin) {
  return Boolean(origin) && originOf(origin) === origin && safeOnTheWay(origin) && !new URL(origin).hostname.endsWith(".");
}
/** Is `origin` one of the exact origins of an entry? */
export const fits = (origin, sites) => fillable(origin) && sites.includes(origin);

const isAddress = (host) => host.startsWith("[") || /^\d+(\.\d+){3}$/.test(host);

/** The ending of `host` under which strangers register names. A name the list does not know: its last label. */
export function publicSuffix(host) {
  const labels = host.split(".");
  const all = suffixRules();
  let found = labels.at(-1);
  for (let i = labels.length - 1; i >= 0; i--) {
    const name = labels.slice(i).join("."), above = labels.slice(i + 1).join(".");
    if (all.has(`!${name}`)) return above;
    if (all.has(name) || (above && all.has(`*.${above}`))) found = name;
  }
  return found;
}
/** The name somebody registered (`login.example.co.uk` → `example.co.uk`), null for an address, a bare name and an ending itself. */
export function registeredName(host) {
  if (!host || isAddress(host) || host.endsWith(".")) return null;
  const suffix = publicSuffix(host);
  return host === suffix ? null : `${host.slice(0, -suffix.length - 1).split(".").at(-1)}.${suffix}`;
}
/**
 * The website of an origin, as a key to compare: the registered name; without one (an address, an ending) the host with its port. On this
 * machine and at a project's address another port is another program, and there every spelling of this machine means the same one.
 */
export function websiteOf(origin) {
  const { hostname, host, port } = new URL(origin);
  if (MACHINE.test(hostname) && !hostname.endsWith(".cbase")) return `localhost:${port}`;
  const name = registeredName(hostname);
  return name === null ? host : MACHINE.test(hostname) ? `${name}:${port}` : name;
}
/** One website: the same scheme and the same `websiteOf`. */
export function sameWebsite(a, b) {
  if (!a || !b) return false;
  return a === b || (new URL(a).protocol === new URL(b).protocol && websiteOf(a) === websiteOf(b));
}

/**
 * May a form in a frame be filled in? `origin`: of its frame, `around`: of the frames around it, the page last (empty: it is the page).
 * → null, or the status that says why not: `unsupported` (readable on the way, or no website), `foreign_frame`.
 */
export function refusedPlace(origin, around = []) {
  if (around.some((o) => !sameWebsite(origin, o))) return "foreign_frame";
  return [origin, ...around].every(fillable) ? null : "unsupported";
}
/** May a form on `origin` send a password to `address`? Only to its own website, and not in the open. */
export function mayBeSentTo(origin, address) {
  const to = originOf(address);
  return to !== null && safeOnTheWay(to) && sameWebsite(origin, to);
}

/**
 * Did an answer over http really come from this machine (or the project), and not through somebody in between? `address`: what was asked for; `from`:
 * "<ip> <port>" of the connection. A proxy is another program: its port is another one, wherever it runs (measured: Chromium names the proxy's end).
 */
export function cameStraight(address, from) {
  const u = new URL(address), [ip, port] = String(from).split(" ");
  if (Number(port) !== Number(u.port || (u.protocol === "http:" ? 80 : 443))) return false;
  const here = /^127\./.test(ip) || ip === "::1" || ip === "[::1]";
  // A project's address leads to its container, in a network of this machine.
  return here || (/\.cbase$/.test(u.hostname) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip));
}

/** The names a sign-in has led through, for the entry: registered names, in their order, none twice. An address has none. */
export function domainsOf(origins) {
  const names = origins.map((o) => { const { hostname } = new URL(o); return registeredName(hostname) || hostname; });
  return [...new Set(names)].filter((n) => n.length <= 253 && /^(?=.*[a-z])[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(n));
}
