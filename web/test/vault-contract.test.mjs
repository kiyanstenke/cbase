// The sheet of the vault and its mirror in the web (web/src/lib/vault/contract.ts). Every export of server/gateway/vault-contract.js has
// exactly one place: mirrored with the same value, mirrored in part (the keys the web names have the sheet's value), or named here with
// the reason why the web does without it. So a new export, a changed limit or a renamed code is red until the web follows.
//   Also: every refusal of the sheet, and those the gateway sends in front of it (lib/gateway-codes.mjs), has a sentence in lib/vault/texts.ts, in both languages, as have the kinds of the log, the outcomes
//   and the reasons of the password rule; the web names the API level the gateway speaks.
//   And the other way round: texts.ts and login-card.ts name no code, outcome, kind, state or field that the server does not have (any more).
// Counter-tests: a changed value, a new export and a code without a sentence are noticed. Seen red by hand: SETUP_TOKEN, ORIGIN or HTTPS out of faultText.
//
// Run:  node --test web/test/vault-contract.test.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import * as C from "../../server/gateway/vault-contract.js";
import * as users from "../../server/gateway/users.js";
import fs from "node:fs";
import { ACCOUNT_DELETE_CODES } from "../../server/gateway/administration-contract.js";
import * as WIRE from "../../server/backend/electron/server/vault/wire.js";
import { API_LEVEL } from "../../server/backend/electron/server/api-level.js";
import { vaultLib } from "./fixtures/vault-lib.mjs";
import { FRONT_CODES } from "./lib/gateway-codes.mjs";

const { M, drop } = await vaultLib({ more: 'export { DE } from "@/lib/i18n-de"; export { CLIENT_NAME } from "@/lib/api/core";' });
after(drop);

const WHOLE = ["ID_FORM", "BYTE_FIELDS", "TOTP_SECRET_FORM", "KDF", "INFO", "FORMAT", "BOUND", "VAULT_HEADER", "WRAP_KINDS", "PASSWORD_WRAP_STATES", "SCOPE_KINDS", "KEY_STATES", "ENTRY_FIELDS",
  "ASIDE_KINDS", "ASIDE_FIELDS", "LIMITS_FIELDS", "STANDING_FIELDS", "TOTP_FIELDS", "TOTP_ALGORITHMS", "SCOPE_FIELDS", "WRAP_FIELDS", "PURPOSES", "FILL_FIELDS", "UPGRADE_FIELDS", "NEW_PROOF_FIELDS", "DELETE_PROOF_FIELDS", "OLD_SERVER_START", "CODES", "LOG_KINDS", "OUTCOMES", "NO_FORM_STATUSES", "STANDING_SITE", "GATEWAY_OUTCOMES", "PASSWORD_RULE"];
const PART = ["LIMITS"];
const NOT_HERE = {
  REQUEST_ID_FORM: "the backend makes these ids, the gateway checks them", DEVICE_ID_FORM: "the web is no device: it opens with a passkey",
  EVENTS: "between backend and gateway; the card hears of the same moments from the chat's stream (lib/login-card.ts)",
  LOGIN_GATE: "between gateway and backend", BACKEND_ROUTES: "between gateway and backend", OWNED_FIELDS: "between gateway and backend", PUBLIC_HOST_HEADER: "between gateway and backend", LOGINS_PATH: "between gateway and backend", OUTCOME_FIELDS: "between gateway and backend", OUTCOMES_OPEN: "between gateway and backend", OUTCOME_MORE: "between gateway and backend; the web reads `detail` from the card",
  ROUTES: "vault-flows.test.mjs holds every request and answer of the web against it", SIGN_IN_ROUTES: "vault-flows.test.mjs, as ROUTES",
  REFUSAL_MORE: "vault-flows.test.mjs holds every refusal against it; texts.ts reads what comes with NO_FORM",
  VIEWS: "vault-flows.test.mjs, as ROUTES", ENTRY_VIEW: "in VIEWS", TOMBSTONE_VIEW: "in VIEWS",
};
const raw = (x) => JSON.parse(JSON.stringify(x));
function deviations(sheet) {
  const out = [];
  for (const [name, value] of Object.entries(sheet)) {
    if (Object.hasOwn(NOT_HERE, name)) continue;
    if (WHOLE.includes(name)) { if (JSON.stringify(raw(M[name])) !== JSON.stringify(raw(value))) out.push(`${name}: another value`); continue; }
    if (PART.includes(name)) { for (const [k, v] of Object.entries(M[name])) if (v !== value[k]) out.push(`${name}.${k}: ${v}, the sheet says ${value[k]}`); continue; }
    out.push(`${name}: neither mirrored nor named here`);
  }
  for (const name of [...WHOLE, ...PART, ...Object.keys(NOT_HERE)]) if (!Object.hasOwn(sheet, name)) out.push(`${name}: not on the sheet any more`);
  return out;
}

test("every export of the sheet is mirrored with its value, or named with the reason", () => {
  assert.deepEqual(deviations(C), []);
  assert.equal(M.SIGN_IN_PASSWORD_MIN, users.PASSWORD_MIN);
});
test("counter-test: a changed value, a changed limit and a new export are noticed", () => {
  assert.deepEqual(deviations({ ...C, INFO: { ...C.INFO, entries: "cbase/v2/entries" }, LIMITS: { ...C.LIMITS, sites: 11 }, NEW: 1 }), ["INFO: another value", "LIMITS.sites: 10, the sheet says 11", "NEW: neither mirrored nor named here"]);
});

test("every code, kind of the log, outcome and reason has its sentence, in German too", () => {
  const said = [];
  const t = (key) => { said.push(key); return `t:${key}`; };
  const missing = [
    ...[...Object.keys(C.CODES), ...FRONT_CODES].filter((code) => !M.faultText(Object.assign(new Error("SERVER SENTENCE"), { code }), t).startsWith("t:")).map((c) => `code ${c}`),
    ...C.LOG_KINDS.filter((k) => !M.logKindText(k, t).startsWith("t:")).map((k) => `kind ${k}`),
    ...[...C.OUTCOMES, ...C.GATEWAY_OUTCOMES].filter((o) => !M.outcomeText(o, t).startsWith("t:")).map((o) => `outcome ${o}`),
    ...C.PASSWORD_RULE.reasons.filter((r) => !M.passwordFaultText(r, t).startsWith("t:")).map((r) => `reason ${r}`),
  ];
  assert.deepEqual(missing, []);
  assert.deepEqual(said.filter((k) => !M.DE[k]), [], "without a German sentence");
  assert.equal(M.faultText(Object.assign(new Error("SERVER SENTENCE"), { code: "SOMETHING_NEW" }), t), "SERVER SENTENCE", "a code nobody knows: the server's sentence");
  // What nobody here knows gets a sentence of ours: the server's own words are never drawn.
  for (const text of [M.logKindText("something-new", t), M.outcomeText("something-new", t), M.faultText(Object.assign(new Error("SERVER SENTENCE"), { code: "NEW", httpStatus: 409 }), t)]) assert.match(text, /^t:/);
});

// Read from the source: a sentence for something the server no longer says would be there without anybody missing it.
const source = (file) => fs.readFileSync(new URL(`../src/lib/${file}`, import.meta.url), "utf8");
const quoted = (text) => [...text.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
/** The `case` labels of one function of texts.ts. */
const casesOf = (name, text = source("vault/texts.ts")) => { const at = text.indexOf(`function ${name}(`); assert.ok(at > 0, name); return [...text.slice(at, text.indexOf("\n}\n", at)).matchAll(/case "([^"]+)":/g)].map((m) => m[1]); };
const union = (file, start) => { const text = source(file), at = text.indexOf(start); assert.ok(at > 0, start); return quoted(text.slice(at, text.indexOf(";\n", at))); };
const difference = (mine, theirs) => ({ missing: theirs.filter((x) => !mine.includes(x)), gone: mine.filter((x) => !theirs.includes(x)) });
const SAME = { missing: [], gone: [] };

/** What the container refuses the list of imported websites with, and the web has a sentence for. */
const IMPORT_CODES = ["SCOPE", "STOCK"];
test("every result, state, action and field of a sign-in card is known, and none that is gone", () => {
  const routes = fs.readFileSync(new URL("../../server/backend/electron/server/logins/routes.js", import.meta.url), "utf8");
  for (const code of IMPORT_CODES) assert.match(routes, new RegExp(`\\b${code}: \\[\\d{3}, `), `the container no longer says ${code}`);
  assert.deepEqual(difference([...M.OUTCOMES], [...WIRE.STATUSES]), SAME, "the card and the log have the same results");
  assert.deepEqual(difference(casesOf("loginResultText"), WIRE.STATUSES.filter((s) => s !== "signed_in")), SAME, "the sentences of the card; signed in, it is over");
  assert.deepEqual(difference(casesOf("outcomeText"), [...C.OUTCOMES, ...C.GATEWAY_OUTCOMES]), SAME, "the log");
  assert.deepEqual(difference(casesOf("logKindText"), [...C.LOG_KINDS]), SAME, "the kinds of the log");
  assert.deepEqual(difference(casesOf("passwordFaultText"), [...C.PASSWORD_RULE.reasons]), SAME, "the password rule");
  assert.deepEqual(difference(casesOf("faultText"), [...new Set([...Object.keys(C.CODES), ...FRONT_CODES, ...union("vault/fault.ts", "export type OwnCode ="), ...IMPORT_CODES, ...ACCOUNT_DELETE_CODES.filter((c) => c !== "LAST_ADMIN")])]), SAME, "refusals; the last admin is accounts.ts'");
  assert.deepEqual(difference(union("login-card.ts", "export type LoginState ="), [...WIRE.CARD_STATES]), SAME, "states");
  assert.deepEqual(difference(union("login-card.ts", "export type LoginAction ="), [...WIRE.ACTIONS]), SAME, "actions");
  assert.deepEqual(difference(union("login-card.ts", "export type LoginField ="), [...WIRE.FIELDS]), SAME, "fields to fill in");
});
test("every result of the card has its own sentence, with its detail and without, in German too", () => {
  const said = new Map(), t = (key) => { said.set(key, (said.get(key) ?? 0) + 1); return key; }, other = M.loginResultText("something-new", "login", t);
  const own = WIRE.STATUSES.filter((s) => s !== "signed_in").map((s) => M.loginResultText(s, "login", t));
  assert.ok(!own.includes(other) && new Set(own).size === own.length, "one falls back to the sentence for something new");
  for (const [s, detail, mark] of [["too_long", "20", "{n}"], ["certificate_warning", "bad.example.org", "{host}"]]) assert.ok(M.loginResultText(s, "login", t, detail).includes(mark) && !M.loginResultText(s, "login", t).includes(mark), s);
  assert.deepEqual([...said.keys()].filter((k) => !M.DE[k]), [], "without a German sentence");
});
test("a refused opening says what the card says, and a refused code is no refused password", () => {
  const t = (key) => key, refused = (status, detail) => M.faultText(Object.assign(new Error("SERVER SENTENCE"), { code: "NO_FORM", httpStatus: 409, status, detail }), t);
  for (const s of C.NO_FORM_STATUSES) assert.equal(refused(s), M.loginResultText(s, "login", t), s);
  assert.equal(refused("certificate_warning", "bad.example.org"), M.loginResultText("certificate_warning", "login", t, "bad.example.org"));
  assert.deepEqual([M.outcomeText("rejected", t, "code"), M.outcomeText("rejected", t, "login")], ["The website refused the code", "The website refused the password"]);
});
test("counter-test: a result without a sentence, and a sentence without its result, are noticed", () => {
  const text = source("vault/texts.ts").replace('case "timeout": return t("The page did not answer in time. Try', 'case "timed_out": return t("The page did not answer in time. Try');
  assert.deepEqual(difference(casesOf("loginResultText", text), WIRE.STATUSES.filter((s) => s !== "signed_in")), { missing: ["timeout"], gone: ["timed_out"] });
});

test("the web names itself with the level the gateway speaks", () => {
  assert.match(M.CLIENT_NAME, new RegExp(`^web/\\S+; api=${API_LEVEL.level}$`));
});
