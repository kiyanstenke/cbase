// What a person types or pastes, brought into the form the vault stores, and the way out as a file. Pure.
import { LIMITS, STANDING_SITE, TOTP_ALGORITHMS } from "./sheet.js";
import { totpSecret, validTotp } from "./crypto.js";

const LOOPBACK = /^(localhost|127(\.\d+){3}|\[::1\]|.+\.localhost)$/;
export const isLoopback = (hostname) => LOOPBACK.test(hostname);
/** This machine and the addresses of a project (`<name>.cbase`): what an agent's browser reaches without leaving the container. */
const isInside = (hostname) => isLoopback(hostname) || hostname.endsWith(".cbase");
/** "shop.example.com", "https://shop.example.com/login?x" → "https://shop.example.com"; `null` for what is no website. */
export function siteOf(typed) {
  let text = String(typed ?? "").trim();
  if (!text || /\s/.test(text)) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    const host = text.toLowerCase().replace(/(:\d+)?([/?#].*)?$/, ""), here = isInside(host);
    if (!here && !host.includes(".")) return null; // a word is no address; whoever means a machine in the house writes https:// before it
    text = `${here ? "http" : "https"}://${text}`;
  }
  try {
    const u = new URL(text);
    return (u.protocol === "https:" || u.protocol === "http:") && u.hostname && u.origin.length <= LIMITS.site ? u.origin : null;
  } catch { return null; }
}
/** A stored origin as the server or the container names it: exactly the form a browser writes. */
export const isOrigin = (v) => { try { const u = new URL(v); return (u.protocol === "https:" || u.protocol === "http:") && u.origin === v; } catch { return false; } };
/** Over http anyone on the way reads along, unless the way does not leave this machine. */
export const isReadableOnTheWay = (origin) => { const u = new URL(origin); return u.protocol !== "https:" && !isLoopback(u.hostname); };
/** Whether agents can use a standing permission for this website: over https, or on this machine as the agent's browser sees it. For any other
 *  one they go on asking. */
const standingForm = new RegExp(STANDING_SITE);
export const mayStand = (origin) => standingForm.test(origin);
/** The same as a warning: what is typed there can be read on the way. */
export const isSiteReadable = (origin) => !mayStand(origin);

/** `scopes` after the switch of a place: every other place stays. The same list where nothing changes, `[]` where it was the last one. */
export function switched(scopes, { kind, id }, on) {
  const others = scopes.filter((s) => s.kind !== kind || s.id !== id);
  if (on) return others.length < scopes.length ? scopes : [...scopes, { kind, id }];
  return others.length < scopes.length ? others : scopes;
}

/** What is sealed for a form: what it asks for, without what is empty. Only a user name can be: a name the page has filled in itself stays then.
 *  A code goes without any white space. */
export const fillValue = (fields, login) => Object.fromEntries(fields.map((f) => [f, f === "code" ? login.code?.replace(/\s/g, "") : login[f]]).filter(([, v]) => v));

/** What a website shows for setting up one-time codes: its secret, or the `otpauth://totp/…` address of its picture. `null` = neither. */
export function parseTotp(pasted) {
  const text = String(pasted ?? "").trim();
  let totp = { secret: totpSecret(text), algorithm: "SHA1", digits: 6, period: 30 };
  if (/^otpauth:/i.test(text)) {
    let u;
    try { u = new URL(text); } catch { return null; }
    if (u.host.toLowerCase() !== "totp") return null; // "hotp" counts uses, which nothing here keeps
    const q = (name, preset) => u.searchParams.get(name) || preset;
    totp = { secret: totpSecret(q("secret", "")), algorithm: q("algorithm", "SHA1").toUpperCase().replace("-", ""), digits: Number(q("digits", "6")), period: Number(q("period", "30")) };
  }
  return validTotp(totp) && TOTP_ALGORITHMS.includes(totp.algorithm) ? totp : null;
}

const cell = (v) => (/[",\r\n]/.test(v) || /^\s|\s$/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);
const otpauth = ({ secret, algorithm, digits, period }, site, username) =>
  `otpauth://totp/${encodeURIComponent(username ? `${new URL(site).host}:${username}` : new URL(site).host)}?${new URLSearchParams({ secret, issuer: new URL(site).host, algorithm, digits, period })}`;
/** The file password managers read. An entry with several websites stands in one row per website: a row holds one address. */
export function csvOf(entries) {
  const rows = entries.flatMap(({ sites, username, password, note, totp }) => sites.map((site) => [site, username, password, note, totp ? otpauth(totp, site, username) : ""]));
  return `${[["url", "username", "password", "note", "otpauth"], ...rows].map((r) => r.map(cell).join(",")).join("\r\n")}\r\n`;
}
