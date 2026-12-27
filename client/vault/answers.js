// The answers of the gateway, checked where they come in: a text is a text, a number a number, a website an origin, and nothing is longer
// than the contract allows. Whoever took the server over writes these answers, and this window is the one place that must not draw what it
// likes. Each function gives the answer in the agreed form, with the agreed keys alone, or `null`: then the page says that it does not
// understand the server and shows nothing of it. Pure.
import { unb64, validPublicKey } from "./crypto.js";
import { isOrigin } from "./entry.js";
import { ASIDE_KINDS, FILL_FIELDS, GATEWAY_OUTCOMES, ID_FORM, KEY_STATES, LIMITS, NO_FORM_STATUSES, OUTCOMES, PASSWORD_WRAP_STATES, PURPOSES, SCOPE_KINDS, WRAP_KINDS } from "./sheet.js";

const idForm = new RegExp(ID_FORM);
export const plain = (v) => !!v && typeof v === "object" && !Array.isArray(v);
/** One line of text that can be shown. */
export const line = (v, max) => typeof v === "string" && v.length <= max && v.isWellFormed() && !/\p{Cc}/u.test(v);
/** What an agent wrote, for a sentence in quotation marks: one paragraph, nothing invisible, no mark that reads as the end of a quotation.
 *  The page does not rely on that list: the words stand in a block of their own. */
export const wordsOf = (v) => (v ?? "").replace(/[\p{Cc}\p{Z}\s]+/gu, " ").replace(/[\p{Default_Ignorable_Code_Point}\p{Cf}\p{Co}\p{Cn}\u2800]/gu, "")
  .replace(/["\u00ab\u00bb\u02ba\u02dd\u02ee\u02f5\u02f6\u05f4\u1cd3\u201c-\u201f\u2033\u2034\u2036\u2037\u2039\u203a\u2057\u275b-\u275e\u3003\u301d-\u301f\uff02\u{1f676}-\u{1f678}]|['\u02b9-\u02bd\u055a\u05f3\u2018-\u201b\u2032\u2035\ua78b\ua78c\uff07]{2,}/gu, "'").replace(/ {2,}/g, " ").trim();
export const isId = (v) => typeof v === "string" && idForm.test(v);
const count = (v) => Number.isSafeInteger(v) && v >= 0;
/** A moment the calendar of JavaScript knows: beyond it the formatter throws. */
const time = (v) => count(v) && v <= 8.64e15;
const flag = (v) => typeof v === "boolean";
/** Not there, null, or in the form. */
const maybe = (form) => (v) => v === undefined || v === null || form(v);
const origin = (v) => line(v, LIMITS.site) && isOrigin(v);
const name = (v) => line(v, LIMITS.id);
/** What a website refused: the password, or the code alone. */
const refused = maybe((v) => v === "login" || v === "code");
const cipher = (v) => typeof v === "string" && v.length <= LIMITS.cipher && /^v1\.[A-Za-z0-9_-]+$/.test(v);
const list = (v, max, form) => Array.isArray(v) && v.length <= max && v.every(form);
const scope = (s) => plain(s) && SCOPE_KINDS.includes(s.kind) && (s.kind === "all" ? s.id === "" : name(s.id) && s.id !== "");
const placesForm = (v) => list(v, LIMITS.scopes, scope);
/** As a person chooses them. */
export const scopesForm = (v) => placesForm(v) && v.length >= 1;

/** `forms`: key → check. What the answer has besides them is left out. */
const shaped = (forms) => (v) => {
  if (!plain(v)) return null;
  const out = {};
  for (const [k, form] of Object.entries(forms)) { if (!form(v[k])) return null; out[k] = v[k] ?? null; }
  return out;
};
/** Every item in the form, or none at all; `id`: the key no two of them may share. */
const each = (v, max, read, id = null) => {
  if (!Array.isArray(v) || v.length > max) return null;
  const out = v.map(read);
  return out.includes(null) || (id && new Set(out.map((x) => x[id])).size !== out.length) ? null : out;
};

const entryForm = shaped({
  id: isId, rev: count, accessRev: (v) => count(v) && v >= 1, keyGen: count, sites: (v) => list(v, LIMITS.sites, origin) && v.length >= 1, username: (v) => line(v, LIMITS.username), hasPassword: flag, hasTotp: flag, hasNote: flag, cipher,
  scopes: placesForm, // none: its workspace was deleted, and it is allowed nowhere until somebody chooses a place
  domains: maybe((v) => list(v, LIMITS.domains, (x) => line(x, 253))), standing: flag, standingTotp: flag, rejectedAt: maybe(time), rejectedPurpose: refused, updatedAt: time,
});
/** Flags that contradict each other are no answer: a permission for the code without a permission, or without a code. */
export const entryView = (v) => { const e = entryForm(v); return e && e.standingTotp && !(e.standing && e.hasTotp) ? null : e; };
const wrapView = shaped({ id: isId, kind: (v) => WRAP_KINDS.includes(v) && v !== "password", keyGen: count, cipher, label: (v) => line(v, LIMITS.label), createdAt: time, lastUsedAt: maybe(time), rpId: maybe(name) });
/** `state` "none": the others are null. */
const passwordView = shaped({ state: (v) => PASSWORD_WRAP_STATES.includes(v), id: maybe(isId), keyGen: maybe(count), salt: maybe((v) => line(v, 100)), iterations: maybe(count) });
/** A password set aside. A former one belongs to a login, a suggested one may. */
const asideForm = shaped({ id: isId, kind: (v) => ASIDE_KINDS.includes(v), entryId: maybe(isId), origin, username: (v) => line(v, LIMITS.username), keyGen: count, cipher: (v) => cipher(v) && v.length <= LIMITS.sealed, createdAt: time, until: time });
const asideView = (v) => { const a = asideForm(v); return a && a.kind === "former" && a.entryId === null ? null : a; };
const clientView = shaped({ client: maybe((v) => line(v, 200)) });

/** GET /gw/vault. A deleted entry is left out. */
export function vaultView(v) {
  const head = shaped({ exists: flag, userId: (x) => name(x) && x !== "", needsNewPassword: flag, standing: (x) => plain(x) && KEY_STATES.includes(x.key) })(v);
  const oldClients = head && each(v.oldClients, 1_000, clientView);
  if (!oldClients) return null;
  if (!head.exists) return { ...head, oldClients, entries: [], wraps: [] };
  const own = shaped({ epoch: isId, keyGen: count, revision: count })(v), password = passwordView(v.password), wraps = each(v.wraps, LIMITS.wraps, wrapView, "id");
  const entries = Array.isArray(v.entries) ? each(v.entries.filter((e) => !(plain(e) && e.deleted === true)), LIMITS.entries, entryView, "id") : null;
  // Both as a whole each time. null: this server is older and has no such list, and without `aside` it takes no `accessRev` either (`placesByState`).
  const never = v.never === undefined || v.never === null ? null : list(v.never, LIMITS.never, origin) && new Set(v.never).size === v.never.length ? v.never : false;
  const aside = v.aside === undefined || v.aside === null ? null : each(v.aside, LIMITS.aside, asideView, "id") ?? false;
  return own && password && wraps && entries && never !== false && aside !== false ? { ...head, ...own, oldClients, password, wraps, entries, never, aside, placesByState: aside !== null } : null;
}

const candidateView = shaped({ entryId: isId, username: (v) => line(v, LIMITS.username), rejectedAt: maybe(time), rejectedPurpose: refused });
/** The answer to an opening, `{ grant, request, candidates }`. The rule for `fields` is the contract's, as the gateway holds it against the
 *  container: a code stands alone and is never part of a "login", a new password stands alone and only a person asks for it — what the heading of the page says is what one approval gives away. */
export function openedView(v, requestId) {
  if (!plain(v)) return null;
  const grant = shaped({ id: isId, nonce: (x) => unb64(x, 32) !== null })(v.grant);
  const request = shaped({
    requestId: (x) => x === requestId, purpose: (x) => PURPOSES.includes(x), origin, topOrigin: origin, workspaceId: maybe(name), projectId: maybe(name), chatId: maybe(name), agentId: maybe(name),
    reason: (x) => line(x, 2 * LIMITS.reason), publicKey: validPublicKey, fields: (x) => list(x, FILL_FIELDS.length, (f) => FILL_FIELDS.includes(f)) && x.length >= 1 && new Set(x).size === x.length,
    limits: maybe((x) => plain(x) && count(x.min) && count(x.max) && x.min >= 1 && x.min <= x.max && x.max <= LIMITS.password),
  })(v.request);
  const candidates = each(v.candidates, LIMITS.entries, candidateView, "entryId");
  if (!grant || !request || !candidates) return null;
  const { fields, purpose } = request, code = fields.includes("code"), fresh = fields.includes("new-password");
  if ((code && (fields.length > 1 || purpose === "login")) || (purpose === "code" && !code)) return null;
  if ((fresh && (fields.length > 1 || purpose !== "human")) || (request.limits && !fresh)) return null;
  return { grant, request, candidates };
}

/** What a person typed in a streamed browser, taken once: `sealed` for whoever asked. */
export const offerView = shaped({
  sealed: (x) => line(x, 2 * LIMITS.sealed), origin, username: (x) => line(x, LIMITS.username), kind: (x) => ["login", "new"].includes(x), workspaceId: maybe(name), projectId: maybe(name),
});

const rowView = shaped({
  id: count, at: time, kind: name, site: maybe(origin), username: maybe((v) => line(v, LIMITS.username)), device: maybe((v) => line(v, LIMITS.label)), purpose: maybe((v) => PURPOSES.includes(v)), standing: maybe(flag), outcome: maybe(name),
});
export const logView = (v) => (plain(v) ? each(v.rows, 1_000, rowView, "id") : null);
/** What became of a value. A word this app does not know is one nobody knows. */
export const outcomeOf = (v) => (v === null || v === undefined ? null : [...OUTCOMES, ...GATEWAY_OUTCOMES].includes(v) ? v : "unknown");

/** What belongs to an outcome, or null: with `too_long` how many characters the field takes, with `certificate_warning` the host, as a browser
 *  writes it. Anything else in that place is not drawn: the sentence without it is true as well. */
export function detailOf(outcome, v) {
  if (typeof v !== "string") return null;
  if (outcome === "too_long") return /^[1-9]\d{0,5}$/.test(v) && v !== "1" ? v : null;
  return outcome === "certificate_warning" && v.length <= 260 && isOrigin(`https://${v}`) ? v : null;
}

/** What a refusal with NO_FORM says of the agent's browser. A word this app does not know is told as the plainest one: no form there. */
export const noFormOf = (v) => { const status = NO_FORM_STATUSES.find((s) => s === v?.status) ?? "no_form"; return { status, detail: detailOf(status, v?.detail) }; };

/** The workspaces with their projects, names and ids alone; `own`: a project that works in a container of its own. The names are the person's own and may be long. */
export function placesView(v) {
  const named = (x) => (plain(x) && name(x.id) && x.id && typeof x.name === "string" ? { id: x.id, name: x.name.toWellFormed().replace(/\p{Cc}/gu, " ").slice(0, 200) } : null);
  if (!Array.isArray(v)) return null;
  const out = v.flatMap((w) => { const own = named(w); return own ? [{ ...own, projects: (Array.isArray(w.projects) ? w.projects : []).flatMap((p) => { const x = named(p); return x ? [{ ...x, ...(p.instance?.converted === true ? { own: true } : {}) }] : []; }) }] : []; });
  const twice = (list) => new Set(list.map((x) => x.id)).size !== list.length;
  return twice(out) || twice(out.flatMap((w) => w.projects)) ? null : out;
}
/** The name of the account in /gw/info. */
export const userView = shaped({ username: (v) => line(v, 200) && v !== "", provisional: maybe(flag) });

const counts = (keys) => shaped(Object.fromEntries(keys.map((k) => [k, count])));
/** What the container says of one website of an import (server/backend/electron/server/logins/routes.js). `over` null: it does not know. */
export const takenView = (v, site) => {
  const head = shaped({ site: (x) => x === site, live: count, waits: count, over: maybe(count) })(v), cookies = counts(["set", "refused"])(v?.cookies), storage = counts(["kept", "refused"])(v?.storage);
  return head && cookies && storage ? { ...head, cookies, storage } : null;
};
export const importView = shaped({ importId: isId, publicKey: validPublicKey });
