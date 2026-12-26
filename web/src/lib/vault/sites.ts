// Websites of a login. Stored are exact origins the way a browser writes them (`https://host[:port]`, lower case, punycode); a person types
// "shop.example.com" and reads the same.
import { LIMITS, STANDING_SITE } from "./contract.js";

/** The origin of what a person typed or a file holds. Without a scheme it is https. `null` = no website (an app, a typo). */
export function siteFrom(typed: string): string | null {
  const text = typed.trim();
  if (!text || /\s/.test(text)) return null;
  let u: URL;
  try { u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`); } catch { return null; }
  if ((u.protocol !== "https:" && u.protocol !== "http:") || !u.hostname) return null;
  // A URL may hold them, a name of a website does not: two addresses in one field are not one website.
  if (/[^a-z0-9.:_[\]-]/.test(u.hostname)) return null;
  // A word alone is no website, a machine in the own network has a scheme or a port in front of it or behind it.
  if (!/[.:]/.test(u.host) && u.hostname !== "localhost" && !/:\/\//.test(text)) return null;
  return u.origin.length <= LIMITS.site ? u.origin : null;
}
/** Short, as in a list: without "https://"; http stays visible. */
export const siteText = (site: string): string => site.replace(/^https:\/\//, "");
/** The part of a host name that says who it belongs to stands apart, in stronger type: before, the end, after. The last two labels are
 *  enough for that; under a suffix like "co.uk" they look odd, and the whole name stands there anyway. */
export function siteParts(site: string): [string, string, string] {
  const [, head, host, tail] = /^((?:http:\/\/)?)(\[[^\]]*\]|[^:/]*)(.*)$/.exec(siteText(site)) ?? ["", "", siteText(site), ""];
  const labels = host.split(".");
  if (labels.length < 3 || /^[\d.]+$|^\[/.test(host)) return [head, host, tail];
  return [`${head}${labels.slice(0, -2).join(".")}.`, labels.slice(-2).join("."), tail];
}
/** Whether a standing permission can answer for this website (cases: `standing_sites` in vault-vectors.json). */
export const standingSite = (site: string): boolean => new RegExp(STANDING_SITE).test(site);
/** For sorting: "www." does not count. */
export const siteKey = (site: string): string => siteText(site).replace(/^http:\/\//, "").replace(/^www\./, "");
