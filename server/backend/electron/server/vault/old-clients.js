// The history for an app that was built before the sign-in card (wire.js LOGIN_SINCE): it does not know the role `login` and would
// show nothing, although an agent waits for a person. It gets a plain line instead, one per row, so its count of rows stays right. The
// app says its level with every request (`X-Cbase-Client: …; api=<level>`); the web view comes from this server and sends none.
import { T } from "../i18n.js";
import { LOGIN_ROLE, LOGIN_SINCE } from "./wire.js";

const tooOld = (req) => { const m = /\bapi=(\d+)/.exec(String(req.headers["x-cbase-client"] || "")); return Boolean(m) && Number(m[1]) < LOGIN_SINCE; };

function lineOf(text) {
  let card;
  try { card = JSON.parse(text); } catch { return ""; }
  const site = String(card?.site || "");
  if (!card?.open) return card?.status === "signed_in" ? T`Signed in: ${site}` : T`Sign-in over: ${site}`;
  if (card.state === "signing_in") return T`Signing in: ${site}`;
  return T`An agent waits for a sign-in: ${site}. This version of the app cannot show the card — update it, or answer in the browser.`;
}

/** The rows as this client can show them. */
export const rowsFor = (req, rows) => (tooOld(req) ? rows.map((r) => (r.role === LOGIN_ROLE ? { ...r, role: "hint", text: lineOf(r.text) } : r)) : rows);
