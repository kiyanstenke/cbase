/**
 * What an agent wrote, as a person reads it on the card: one line, whole characters, nothing that turns the reading direction round. The
 * SAME rule as the gateway's (server/gateway/vault-grants.js `oneLine`, bound in login-requests.test.js) — otherwise card and approval show two texts.
 */
export const oneLine = (text, max) => [...String(text ?? "").toWellFormed().replace(/[\s\p{Cc}\u202a-\u202e\u2066-\u2069]+/gu, " ").trim()].slice(0, max).join("");
