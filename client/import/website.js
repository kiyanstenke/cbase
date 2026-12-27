// Whose a website is, and which ones are never offered, listed or read:
//   · the accounts of the providers cbase runs its agents with (server/backend/electron/server/providers/account-sites.json, one list for this app and the backend).
//     Such a sign-in is the person's own subscription; agents get at it through the provider's own sign-in in cbase, not through its cookies.
//   · what goes to the person's own cbase server: with it an agent would be the person there.
//   · what came over http, except on this machine: others on the way could have read or written it.
import fs from "node:fs";
import { isLoopback } from "../vault/entry.js";

/** The bundle carries both lists beside this file (client/package.json); in the working tree they stand at their one source. */
function listOf(name, source) {
  const beside = new URL(name, import.meta.url);
  return fs.readFileSync(fs.existsSync(beside) ? beside : new URL(`../../server/backend/electron/server/${source}/${name}`, import.meta.url), "utf8");
}

// ── Copied from server/backend/electron/server/vault/site.js; client/test/import-read.test.mjs holds the two together. Change it there, never here. ──
let rules = null;
const suffixRules = () => (rules ||= new Set(listOf("public-suffixes.txt", "vault").split("\n").filter(Boolean)));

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
// ── End of the copy ──

let accounts = null;
const accountSites = () => (accounts ||= new Set(Object.values(JSON.parse(listOf("account-sites.json", "providers"))).flat()));
const below = (host, name) => host === name || host.endsWith(`.${name}`);
/** A website where a provider keeps the account of a person. */
export const isAccountSite = (host) => [...accountSites()].some((name) => below(host, name));

/** The website a host belongs to: its registered name, on this machine the host itself, else null (an address in some network, an ending). */
export const websiteOf = (host) => (isLoopback(host) ? host : registeredName(host));
/** A cookie's host as the browser keeps it: with a dot in front it goes to everything below, too. */
export const bareHost = (hostKey) => hostKey.replace(/^\./, "").toLowerCase();
/** Whether this host is the person's own server. This machine has many names (localhost, 127.0.0.1, …), and a server that runs here answers to every one of them. */
const isOwn = (host, serverHost) => host === serverHost || (isLoopback(host) && isLoopback(serverHost));
/** Does a browser send a cookie of `hostKey` to `serverHost`, or could it? Ports do not count: a cookie knows none. */
export const goesTo = (hostKey, serverHost) => isOwn(bareHost(hostKey), serverHost) || (hostKey.startsWith(".") && below(serverHost, bareHost(hostKey)));
/** The session of a person at a cbase server (server/gateway/index.js, `COOKIE`): it stays here under whatever name of a host it was stored. */
export const GATEWAY_COOKIE = "cbase_gw";

/** Whether an origin may be read or offered: null, or why not ("account" · "server" · "http"). `server`: its address (URL). `anyPort`: false where the port tells two websites of this machine
 *  apart, as in a list of passwords. */
export function refusedOrigin(origin, server, anyPort = true) {
  const { protocol, hostname, port } = new URL(origin);
  if (isAccountSite(hostname)) return "account";
  if (isOwn(hostname, server.hostname) && (anyPort || !isLoopback(hostname) || port === server.port)) return "server";
  return protocol === "https:" || isLoopback(hostname) ? null : "http";
}

// ── What a person should look at twice ──
// Only a mark in a list of cookies: whoever hands one of these over hands over money, mail, or the way into other accounts. It decides nothing, so a name
// that is missing costs a mark and no more.
const MARKED = {
  bank: ["paypal.com", "wise.com", "revolut.com", "n26.com", "klarna.com", "comdirect.de", "ing.de", "dkb.de", "chase.com", "wellsfargo.com", "citi.com", "americanexpress.com", "hsbc.com", "barclays.co.uk", "coinbase.com",
    "binance.com", "kraken.com", "stripe.com", "traderepublic.com", "schwab.com", "fidelity.com"],
  mail: ["outlook.com", "yahoo.com", "proton.me", "gmx.net", "gmx.de", "gmx.com", "web.de", "t-online.de", "icloud.com", "posteo.de", "zoho.com"],
  "sign-in": ["google.com", "apple.com", "live.com", "microsoft.com", "microsoftonline.com", "facebook.com", "github.com", "gitlab.com", "linkedin.com", "okta.com", "auth0.com", "onelogin.com", "duosecurity.com", "1password.com",
    "bitwarden.com", "lastpass.com", "dashlane.com"],
};
const LIKE = { bank: /bank|sparkasse|raiffeisen|creditunion/, mail: /mail/ };
/** "bank" · "mail" · "sign-in" · null */
export function markOf(site) {
  const label = site.split(".")[0];
  for (const kind of Object.keys(MARKED)) if (MARKED[kind].includes(site) || LIKE[kind]?.test(label)) return kind;
  return null;
}
