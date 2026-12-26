// Writes cases.json beside it (README.md). `content()` is what the guard compares the file with.
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { CLIENT_ROUTES, LOGIN_ROLE, LOGIN_SUBTYPE, STATUSES, cardOf, stateOf } from "../../../electron/server/vault/wire.js";

const AT = 1_800_000_000_000;
const hex = (n) => n.toString(16).padStart(32, "0");
const base = {
  id: hex(0xc1), requestId: hex(0xa1), purpose: "login", fields: ["username", "password"], origin: "https://shop.example.com", topOrigin: "https://shop.example.com",
  reason: "I need to read last month's invoices.", chatId: "chat-1", createdAt: AT, updatedAt: AT,
};
const code = { purpose: "code", fields: ["code"], requestId: hex(0xa2) };

const FILLING = { state: "filling" }, OPEN = { state: "waiting" }, over = (ended, more = {}) => ({ state: "ended", ended, ...more });
const ELSEWHERE = { origin: "https://sso.example.org", topOrigin: "https://sso.example.org" };

export function content() {
  // Steps are ROWS of a request; the state of the card comes from `stateOf`, so no pair stands here that the backend cannot write.
  const card = (row) => cardOf({ ...base, ...row, state: stateOf({ ...base, ...row }) });
  const cases = [
    ["waiting", OPEN],
    ["waiting, a form of its own in the page", { ...OPEN, origin: "https://login.example.net", account: "the one for invoices" }],
    ["waiting, a page that asks for the password alone", { ...OPEN, fields: ["password"] }],
    ["waiting, for a subagent", { ...OPEN, agentId: "agent-7", agentName: "Invoice reader" }],
    ["waiting, other_site", { ...OPEN, ...ELSEWHERE, status: "other_site" }],
    ["needs_code", { ...code, ...OPEN, status: "code_needed" }],
    ["needs_code, in a browser that is kept locked for it", { ...code, ...OPEN, status: "code_needed", kept: true }],
    ["signing_in", FILLING],
    ["signing_in, the code", { ...code, ...FILLING, status: "code_needed" }],
    ...STATUSES.filter((s) => !["other_site", "code_needed"].includes(s))
      .map((status) => [`result, ${status}`, { ...(status === "signed_in" ? over(status) : OPEN), status, detail: { too_long: "20", certificate_warning: "cdn.example.org" }[status] }]),
    ["result, rejected, the code", { ...code, ...OPEN, status: "rejected" }],
    ["declined", over("declined")],
    ["taken_over", over("taken_over", { status: "captcha" })],
    ["withdrawn", over("withdrawn")],
  ].map(([name, row]) => ({ name, card: card(row) }));

  const story = (name, steps) => {
    const cards = steps.map((row, i) => card({ ...row, updatedAt: AT + i * 1000 }));
    const last = new Map();
    for (const c of cards) last.set(c.id, c);
    return {
      name,
      rows: cards.map((c, i) => ({ id: 101 + i, role: LOGIN_ROLE, text: JSON.stringify(c), createdAt: c.updatedAt })),
      events: cards.map((c) => ({ type: "harness", subtype: LOGIN_SUBTYPE, card: c })),
      cards: [...last.values()],
    };
  };
  const other = { id: hex(0xc2), requestId: hex(0xb1), origin: "https://mail.example.org", topOrigin: "https://mail.example.org", agentId: "agent-7", agentName: "Invoice reader", reason: "I look for the receipt." };
  const stories = [
    story("signed in with a one-time code", [OPEN, FILLING, { ...code, ...OPEN, status: "code_needed" },
      { ...code, ...FILLING, status: "code_needed" }, { ...code, ...over("signed_in"), status: "signed_in" }]),
    story("wrong password, then declined", [OPEN, FILLING, { ...OPEN, status: "rejected" }, over("declined", { status: "rejected" })]),
    story("two at once, the second ends first", [OPEN, { ...other, ...OPEN }, { ...other, ...FILLING }, { ...other, ...over("signed_in"), status: "signed_in" },
      { ...OPEN, status: "captcha" }, over("taken_over", { status: "captcha" })]),
    story("on to another website, and there", [OPEN, FILLING, { ...OPEN, ...ELSEWHERE, requestId: hex(0xa3), status: "other_site" },
      { ...FILLING, ...ELSEWHERE, requestId: hex(0xa3), status: "other_site" }, { ...over("signed_in"), ...ELSEWHERE, requestId: hex(0xa3), status: "signed_in" }]),
  ];
  return {
    hint: "Made-up cards, written by write.mjs beside this file (README.md). Not edited by hand.",
    role: LOGIN_ROLE, event: { type: "harness", subtype: LOGIN_SUBTYPE }, routes: { ...CLIENT_ROUTES }, cases, stories,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) fs.writeFileSync(new URL("cases.json", import.meta.url), `${JSON.stringify(content(), null, 1)}\n`);
