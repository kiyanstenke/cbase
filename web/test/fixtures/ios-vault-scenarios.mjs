// The scenarios of ios-vault-gateway.test.mjs: each drives a phone through one story and answers what came of it. The tests hold that against what is right, the sabotages
// (ios-phone-sabotages.mjs) against what it must no longer be.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { RELEASED } from "../../../server/gateway/gateway-harness.mjs";
import { NEW, OTHER, THIRD, gate, secondDevice, until, withVault } from "../lib/ios-phone.mjs";

/** The password changes on another device, the note here. → what stands there after the phone has saved */
export async function changedBoth({ phone, device }) {
  await phone.ok("write", { a: "ada", b: "old-placeholder" });
  await phone.ok("edit", { a: "ada", b: "old-placeholder", c: "ada", d: "stale" });
  const other = await secondDevice(device);
  await other.write("ada", { password: "new-placeholder" });
  await phone("note", { a: "mine" });
  const { is } = await phone.ok("saveStale");
  const { password, note } = JSON.parse((await phone.ok("reveal", { a: "ada" })).is);
  return [is, password, note];
}
/** Another device takes away where and how a login may be used; here only the note changes. */
export async function takenAwayMeanwhile({ phone, device }, heard = true) {
  await withVault(phone);
  await phone.ok("write", { a: "ada", b: "placeholder" });
  await phone.ok("standing", { a: "ada", on: true });
  await phone.ok("edit", { a: "ada", b: "placeholder", d: "stale" });
  const other = await secondDevice(device), { id } = await other.entry("ada");
  assert.equal((await other.vault("DELETE", `/gw/vault/entries/${id}/standing`, {})).status, 200);
  assert.equal((await other.vault("PUT", `/gw/vault/entries/${id}/scopes`, { scopes: [{ kind: "project", id: "p9" }] })).status, 200);
  await phone("note", { a: "mine" });
  // The list may know it already; the form stands on the login as it was.
  if (heard) await phone("load");
  const { is } = await phone.ok("saveStale"), now = await other.entry("ada");
  return [is, now.standing, now.scopes.map((s) => s.id), now.hasNote];
}
/** Another device saves the login as it is; here only its places change. */
export async function placesOnly({ phone, device }) {
  await signedIn({ phone });
  await phone.ok("edit", { a: "ada", b: "placeholder", d: "stale" });
  await (await secondDevice(device)).write("ada", { password: "placeholder" });
  await phone("places", { a: "p1" });
  await phone.ok("saveStale");
  return (await phone.ok("scopes", { a: "ada" })).is;
}
/** The server answers a save as if the login had a standing permission, and shows it so from then on; then the password changes. */
export async function answeredAsStanding({ phone, proxy }) {
  const granted = (e) => ({ ...e, standing: true });
  proxy.lies = (s) => (s.route.startsWith("PUT /gw/vault/entries/") ? { edit: (r) => ({ ...r, entry: granted(r.entry) }) } : s.route === "GET /gw/vault" ? { whole: true, edit: (v) => ({ ...v, entries: v.entries.map(granted) }) } : null);
  for (const b of ["claimed-placeholder", "claimed-again-placeholder"]) await phone("edit", { a: "ada", b });
}
export const shownAs = (more) => (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: (v) => ({ ...v, entries: v.entries.map((e) => ({ ...e, ...more })) }) } : null);
export const puts = (proxy) => proxy.seen.filter((s) => s.route.startsWith("PUT /gw/vault/entries/")).map((s) => JSON.parse(s.body));
/** The server invents a permission for password and code, and the person takes the code out of it. */
export async function lessOfAnInvented({ phone, proxy }) {
  await withVault(phone);
  await phone.ok("write", { a: "ada", b: "placeholder", d: "gezd gnbv gy3t qojq" });
  proxy.lies = shownAs({ standing: true, standingTotp: true });
  await phone("load");
  const { error } = await phone("standing", { a: "ada", on: true, b: "unasked" });
  return [error, proxy.text().includes("placeholder")];
}
/** "ada" gets a permission, and the answer names "boss"; then the server claims one for boss, whose password changes. */
export async function bookedForAnother({ phone, proxy }) {
  await withVault(phone);
  await phone.ok("write", { a: "ada", b: "placeholder" });
  await phone.ok("write", { a: "boss", b: "placeholder" });
  let boss;
  proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: (v) => { boss = v.entries.find((e) => e.username === "boss"); return { ...v, entries: v.entries.map((e) => ({ ...e, standing: true })) }; } }
    : s.route.endsWith("/standing") ? { edit: (r) => ({ ...r, entry: { ...boss, standing: true } }) } : null);
  await phone("load");
  const { error } = await phone("standing", { a: "ada", on: true });
  await phone("edit", { a: "boss", b: "boss-next-placeholder" });
  return [error, proxy.text().includes("boss-next-placeholder")];
}
/** Only the note changes, and the server refuses with another login of the vault, or with this one from before. → [what the phone says, what stands there] */
export async function refusedWith({ phone, proxy }, which) {
  await withVault(phone);
  await phone.ok("write", { a: "boss", b: "former-placeholder" });
  await phone.ok("write", { a: "evil", b: "evil-placeholder", sites: ["https://evil.example"] });
  const at = {};
  const keep = (key) => { proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: (v) => { for (const e of v.entries) at[`${e.username}${key}`] = e; return v; } } : null); };
  keep(1);
  await phone("load");
  await phone.ok("edit", { a: "boss", b: "now-placeholder" });
  await phone.ok("edit", { a: "evil", b: "evil-placeholder" });
  keep(2);
  await phone("load");
  await phone.ok("edit", { a: "boss", b: "now-placeholder", d: "stale" });
  await phone("note", { a: "only a note" });
  let refused = false;
  proxy.lies = (s) => (s.route.startsWith("PUT /gw/vault/entries/") && !refused ? (refused = true, { status: 409, json: { error: "x", code: "REV", current: which(at) } }) : null);
  const r = await phone("saveStale");
  proxy.lies = null;
  await phone("load");
  return [r.error ?? r.is, JSON.parse((await phone.ok("reveal", { a: "boss" })).is).password, r.state.names.length];
}
/** The person lets the permission go on for the password; another device takes the code into it and changes the note. */
export async function widerMeanwhile({ phone, device, proxy }) {
  await withVault(phone);
  await phone.ok("write", { a: "ada", b: "placeholder", d: "gezd gnbv gy3t qojq" });
  const other = await secondDevice(device), totp = { secret: "GEZDGNBVGY3TQOJQ", algorithm: "SHA1", digits: 6, period: 30 };
  const allow = async (code) => { const e = await other.entry("ada"); assert.equal((await other.vault("PUT", `/gw/vault/entries/${e.id}/standing`, { rev: e.rev, password: "placeholder", totp: code })).status, 200); };
  await allow(null);
  await phone("load");
  await phone.ok("edit", { a: "ada", b: "phone-placeholder", d: "stale" });
  await other.write("ada", { password: "placeholder", note: "theirs", totp, standing: { password: "placeholder", totp } });
  const { is } = await phone.ok("saveStale", { on: true });
  return [is.asks, is.both, is.password, is.note, proxy.text().includes("phone-placeholder"), proxy.text().includes("GEZDGNBVGY3TQOJQ")];
}
/** A request of the old session is refused after the password change ended that session, or while its answer is still on the way. */
export async function lateRefusal({ phone, proxy }, when) {
  await phone.ok("login", { a: "ada", b: NEW });
  const old = gate(), change = gate();
  const held = () => proxy.sent("GET /gw/vault").find((s) => s.old), changed = () => proxy.sent("POST /gw/account/password").at(-1)?.answered;
  proxy.lies = (s) => {
    if (s.route === "GET /gw/vault" && !held()) { s.old = true; return { before: old.held }; }
    // The gateway has changed the password; the phone hears of it when it has read the refusal, or before.
    if (s.route === "POST /gw/account/password" && when === "during") return { after: () => { s.changed = true; return change.held; } };
    return null;
  };
  await phone.later("load");
  await until(held);
  await phone.later("password", { a: NEW, b: OTHER });
  if (when === "during") await until(() => proxy.sent("POST /gw/account/password").at(-1)?.changed);
  else { assert.notEqual(await phone.done("password"), "cancelled"); assert.ok(changed()); }
  old.release();
  await phone.done("load");
  change.release();
  if (when === "during") await phone.done("password");
  return (await phone("load")).state.phase;
}
/** The server names another user id for ada, with a vault of its own making or with none. */
export async function underAnotherId({ phone, proxy }, exists, again = false) {
  if (!again) await signedIn({ phone });
  await phone("logout");
  proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: (v) => (exists ? { ...v, userId: "another", epoch: "another", revision: 1, entries: [] } : { exists: false, userId: "another", needsNewPassword: false, standing: v.standing, oldClients: [] }) } : null);
  const { state } = await phone("login", { a: "ada", b: OTHER });
  return [state.verdict, (await phone("write", { a: "bank", b: "typed-placeholder" })).error, (await phone("password", { a: OTHER, b: "sommer24" })).error];
}
/** The list says nothing of an older revision, but has a login in its state from before, or not at all. → [what is said, said again, the true list after it] */
export async function olderInTheList({ phone, proxy }, missing) {
  await signedIn({ phone });
  let old;
  proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: (v) => { [old] = v.entries; return v; } } : null);
  await phone("load");
  proxy.lies = null;
  await phone.ok("edit", { a: "ada", b: "next-placeholder" });
  proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: (v) => ({ ...v, entries: missing ? [] : [old] }) } : null);
  const said = [(await phone("load")).state.verdict, (await phone("load")).state.verdict];
  proxy.lies = null;
  said.push((await phone("load")).state.verdict, JSON.parse((await phone.ok("reveal", { a: "ada" })).is).password);
  return said;
}
/** After an administrator's reset: the wrong one of the two old passwords. → [the former one wrong, how often the change was sent, the current one wrong] */
export async function whichIsWrong({ phone, proxy, admin, ada }) {
  await withVault(phone, { on: false });
  const { passwordKeys } = await import("../../../server/gateway/vault-device.mjs"), { proof, salt, iterations } = await passwordKeys("reset-placeholder");
  await admin.signIn("root", "root-placeholder-pw");
  assert.equal((await admin.ask("POST", `/gw/admin/users/${ada.id}/password`, { proof, salt, iterations })).status, 200);
  await phone("logout");
  await phone.ok("login", { a: "ada", b: "reset-placeholder" });
  const n = proxy.sent("POST /gw/account/password").length, former = (await phone("password", { a: "reset-placeholder", b: THIRD, c: "not the former one" })).error;
  return [former, proxy.sent("POST /gw/account/password").length - n, (await phone("password", { a: "not the current one", b: THIRD, c: OTHER })).error];
}
/** The page is left while the vault still loads. How often the phone asked for the face. */
export async function leftEarly({ phone, proxy }) {
  await withVault(phone);
  await phone("logout");
  await phone("login", { a: "ada", b: OTHER, c: "quiet" });
  const { held, release } = gate(), asked = () => proxy.sent("GET /gw/vault").length;
  proxy.lies = (s) => (s.route === "GET /gw/vault" ? { before: held } : null);
  const { reads } = (await phone("page")).state, n = asked();
  await phone.later("open");
  await until(() => asked() > n);
  await phone("leave");
  release();
  await phone.done("open");
  return (await phone("types", {})).state.reads - reads;
}
/** A face that was recognised, but the person has left before the app came back to the front. What stands open then. */
export async function toTheSwitcher({ phone }) {
  await signedIn({ phone });
  await phone("page");
  await phone("background");
  await phone("switcher");
  return (await phone("reveal", { a: "ada" })).state.shown;
}
/** The vault got a new key while a form stood open. What the form finds in the place of its login. */
export async function newKeyMeanwhile({ phone }) {
  await signedIn({ phone });
  await phone.ok("edit", { a: "ada", b: "typed-placeholder", d: "stale" });
  await phone.ok("rotate", { a: OTHER });
  return (await phone("stored")).is;
}
/** The answer to a password change gets lost on its way back. */
export async function changedUnheard({ phone, proxy }) {
  await withVault(phone);
  proxy.lies = (s) => (s.route === "POST /gw/account/password" ? { lost: true } : null);
  const { state } = await phone("password", { a: OTHER, b: THIRD });
  proxy.lies = null;
  return state.notice;
}
/** An answer to a deletion gets lost: gone is gone. */
export async function deletedUnheard({ phone, proxy }) {
  await signedIn({ phone });
  proxy.lies = (s) => (s.route.startsWith("DELETE /gw/vault/entries/") ? { lost: true } : null);
  return (await phone("delete", { a: "ada" })).error ?? "";
}
/** The password is typed for one login, the question is closed (or the phone put away) while the server thinks, and the next login asks. → what the late answer opened */
export async function lateAnswer({ phone, proxy }, how) {
  await withVault(phone, { on: false });
  await phone.ok("write", { a: "ada", b: "ada-placeholder" });
  await phone.ok("write", { a: "boss", b: "boss-placeholder" });
  await phone("page");
  await phone("background");
  await phone("faceID", { a: "none" });
  await phone("hold", { on: true });
  const { held, release } = gate();
  const wraps = () => proxy.sent("POST /gw/vault/password-wrap").length;
  const n = wraps();
  proxy.lies = (s) => (s.route === "POST /gw/vault/password-wrap" ? { before: held } : null);
  await phone.later("reveal", { a: "ada" });
  await phone.later("answer", { a: OTHER });
  await until(() => wraps() > n);
  await phone(how);
  const first = await phone.done("reveal");
  await phone.later("reveal", { a: "boss" });
  release();
  const late = await phone.done("answer"), { state } = await phone("load");
  proxy.lies = null;
  return [first, late, state.asks, state.open, state.shown];
}
/** The app is left while the vault is about to open: by enrolling, by a new key, by the set-up. */
export async function lockedMeanwhile({ phone, proxy }, what) {
  const { held, release } = gate(), hold = (route) => { proxy.lies = (s) => (s.route === route ? { before: held } : null); return until(() => proxy.sent(route).some((s) => !s.answered)); };
  let state;
  if (what === "create") {
    await phone.ok("login", { a: "ada", b: NEW });
    await phone.ok("password", { a: NEW, b: OTHER });
    await phone("page");
    const there = hold("POST /gw/vault");
    await phone.later("create", { a: OTHER, on: true });
    await there;
  } else {
    await signedIn({ phone });
    await phone("page");
    if (what === "answer") {
      await phone("background");
      await phone("newFace");
      await phone("hold", { on: true });
      await phone.later("reveal", { a: "ada" });
      const there = hold("POST /gw/vault/wraps");
      await phone.later("answer", { a: OTHER, on: true });
      await there;
    } else {
      const there = hold("POST /gw/vault/rotate");
      await phone.later("rotate", { a: OTHER });
      await there;
    }
  }
  const { reads } = (await phone("background")).state;
  release();
  await phone.done(what);
  proxy.lies = null;
  ({ state } = await phone("load"));
  return [state.exists, state.open, state.reads - reads];
}
/** The order is under way, its first request is held, and the person goes. → [what became of it, faces, what was sent after that, a question for the password, open] */
export async function goneMidway({ phone, proxy }, what, more, how = "leave", lock = "success") {
  await withVault(phone);
  await phone.ok("write", { a: "ada", b: "placeholder" });
  if (what === "edit") await phone.ok("standing", { a: "ada", on: true });
  await phone("page");
  if (what !== "export") await phone.ok("reveal", { a: "ada" });
  await phone("hold", { on: true });
  await phone("types", { a: OTHER });
  const { held, release } = gate();
  let waits = 0;
  proxy.lies = (s) => (["GET /gw/vault", "POST /gw/login/start"].includes(s.route) && !waits++ ? { before: held } : null);
  await phone.later(what, more);
  await until(() => waits);
  await phone("faceID", { a: lock });
  const { reads } = (await phone(how)).state, sent = proxy.seen.length;
  release();
  let came;
  try { came = await phone.done(what); } catch { return ["stands still"]; }
  const { state } = await phone("types", {});
  return [came, state.reads - reads, proxy.seen.slice(sent).map((s) => s.route).filter((r) => !/^GET|used$|logout$|push/.test(r)), state.asks, state.open];
}
export const ORDERS = [["standing", { a: "ada", on: true }], ["edit", { a: "ada", b: "next-placeholder" }], ["rotate", { a: OTHER }], ["rewrap", { a: OTHER }], ["password", { a: OTHER, b: THIRD }], ["deleteAll", { a: OTHER }], ["export", {}]];
/** The login was deleted elsewhere; the app is put away while the save is under way. What comes back to the form. */
export async function deletedAndLocked({ phone, proxy, device }) {
  await signedIn({ phone });
  await phone.ok("edit", { a: "ada", b: "placeholder", d: "stale" });
  const other = await secondDevice(device), { id, rev } = await other.entry("ada");
  assert.equal((await other.vault("DELETE", `/gw/vault/entries/${id}`, { rev })).status, 200);
  const { held, release } = gate();
  proxy.lies = (s) => (s.route.startsWith("PUT /gw/vault/entries/") ? { before: held } : null);
  await phone.later("saveStale");
  await until(() => puts(proxy).length > 1);
  await phone("background");
  release();
  const came = await phone.done("saveStale");
  return came === "cancelled" ? [came, (await phone.ok("saveStale")).is.theirs] : [came];
}
/** ada switches Face ID on, and signs out before the answer; bob, who has it here, signs in. */
export async function lateForAnother({ gw, phone, proxy }) {
  gw.users.createUser({ username: "bob", password: NEW, role: "user" });
  await phone.ok("login", { a: "bob", b: NEW });
  await phone.ok("password", { a: NEW, b: THIRD });
  await phone.ok("create", { a: THIRD, on: true });
  await phone("logout");
  await withVault(phone, { on: false });
  const { held, release } = gate(), wraps = () => proxy.sent("POST /gw/vault/wraps").length, n = wraps();
  proxy.lies = (s) => (s.route === "POST /gw/vault/wraps" ? { before: held } : null);
  await phone.later("enrol");
  await until(() => wraps() > n);
  await phone("logout");
  await phone.ok("login", { a: "bob", b: THIRD });
  release();
  await phone.done("enrol");
  const { state } = await phone("load");
  return [state.user, state.enrolled, state.keys, state.note];
}
/** The server hides the vault, and the person chooses a password; then it is there again. */
export async function hidden({ phone, proxy }) {
  await signedIn({ phone });
  proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: ({ userId, needsNewPassword, standing, oldClients }) => ({ exists: false, userId, needsNewPassword, standing, oldClients }) } : null);
  const { error, state } = await phone("password", { a: OTHER, b: "sommer24" });
  proxy.lies = null;
  return [state.verdict, error, proxy.sent("POST /gw/account/password").length];
}
/** The answer to deleting the vault, or the account, gets lost. */
export async function goneUnheard({ phone, proxy }, what, route) {
  await signedIn({ phone });
  await phone.ok("standing", { a: "ada", on: true });
  proxy.lies = (s) => (s.route === route ? { lost: true } : null);
  const { error, state } = await phone(what, { a: OTHER });
  return [error ?? "", state.phase, state.exists, state.verdict, state.keys, state.remembered];
}
/** The state cannot be read at the moment the account is deleted. */
export async function goneWithoutAsking({ phone, proxy }) {
  await withVault(phone);
  proxy.lies = (s) => (s.route === "GET /gw/vault" ? { status: 502, json: {} } : null);
  const { error, state } = await phone("deleteAccount", { a: OTHER });
  return [error, state.phase, state.keys, state.remembered];
}
/** The list cannot be read for a moment. */
export async function unreadable({ phone, proxy }) {
  await signedIn({ phone });
  proxy.lies = (s) => (s.route === "GET /gw/vault" ? { status: 502, json: {} } : null);
  return (await phone("load")).state.vault;
}
// [file, [old, new], what has to be different]
export const signedIn = async ({ phone }) => { await withVault(phone); await phone.ok("write", { a: "ada", b: "placeholder" }); };
/** The permission given here was switched off elsewhere; the phone has not heard of it when it saves a new password. */
export async function readableForAnOldState({ phone, device, proxy }) {
  await signedIn({ phone });
  await phone.ok("standing", { a: "ada", on: true });
  const other = await secondDevice(device);
  await other.vault("DELETE", `/gw/vault/entries/${(await other.entry("ada")).id}/standing`, {});
  const { is } = await phone.ok("edit", { a: "ada", b: "next-placeholder" });
  return [is, proxy.text().includes("next-placeholder"), (await other.entry("ada")).rev];
}
/** Looks like "ada." and is another name. */
const GHOST = "ada\u2060.";
const renamed = (route) => (s) => (s.route === route ? { edit: (v) => (v.user ? { ...v, user: { ...v.user, username: GHOST } } : v) } : null);
/** The server answers the sign-in, or the start of the app, with another name. → [what is said, where the app stands, as whom, cookies left, questions for the vault] */
export async function underAnotherName({ phone, proxy }, at) {
  await signedIn({ phone });
  if (at === "login") await phone("logout");
  proxy.lies = renamed(at === "login" ? "POST /gw/login" : "GET /gw/info");
  const n = proxy.sent("GET /gw/vault").length;
  const { error, state } = at === "login" ? await phone("login", { a: "ada", b: OTHER }) : await phone("server", { a: proxy.base });
  await phone("load");
  return [error ?? (/answered for another account/.test(state.notice) ? "otherAccount" : ""), state.phase, state.user, state.cookies[0], proxy.sent("GET /gw/vault").length - n];
}
/** An app that does not know yet as whom it signed in here; the server names somebody and asks for the readable password. → [what is said, what was sent] */
export async function deletedUnderAnotherName({ phone, proxy }) {
  await signedIn({ phone });
  await phone.ok("fromBefore");
  const name = renamed("GET /gw/info");
  proxy.lies = (s) => (s.route === "POST /gw/login/start" ? { status: 200, json: { scheme: 1, salt: null, iterations: null } } : name(s));
  await phone("server", { a: proxy.base });
  const { error, state } = await phone("deleteAccount", { a: OTHER });
  assert.equal(state.user, GHOST);
  return [error, proxy.sent("POST /gw/account/delete").map((s) => s.body)];
}
/** A vault of the server's making: user id, epoch and key generation are the true ones, the key in the wrap for the right password is its own. `made`: how the phone got to know the key.
 *  → [what the order says, what the phone says of the vault, said again, what was written] */
export async function ofItsOwnMaking({ phone, proxy }, made, order = ["write", { a: "bank", b: "typed-placeholder" }]) {
  await withVault(phone);
  if (made === "rotate") await phone.ok("rotate", { a: OTHER });
  if (made === "opened") {
    await phone.ok("fromBefore", { sites: [(await phone.ok("userId")).is] });
    await phone("background");
    await phone.ok("open");
  }
  await phone("logout");
  const { passwordKeys, sealWrap } = await import("../../../server/gateway/vault-device.mjs"), id = randomUUID(), vaultKey = randomBytes(32);
  let real;
  proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: (v) => { real = v; return { ...v, revision: v.revision + 1, wraps: [], entries: [], password: { ...v.password, id } }; } }
    : s.route === "POST /gw/vault/password-wrap" ? { status: 200, json: { id, keyGen: real.keyGen, cipher: sealWrap(real.kek, vaultKey, { kind: "password", userId: real.userId, wrapId: id, keyGen: real.keyGen }) } }
    : s.route.startsWith("PUT /gw/vault/entries/") ? { status: 502, json: {} } : null);
  await phone("types", { a: OTHER });
  await phone.ok("login", { a: "ada", b: OTHER });
  const kek = (await passwordKeys(OTHER, real.password.salt, real.password.iterations)).kek, n = proxy.seen.length;
  const lie = proxy.lies;
  proxy.lies = (s) => { if (real) real.kek = kek; return lie(s); };
  const { error, state } = await phone(...order);
  const written = proxy.seen.slice(n).map((s) => s.route).filter((r) => !/^GET|login\/start$|password-wrap$/.test(r));
  return [error ? "refused" : "done", state.verdict, (await phone("load")).state.verdict, written];
}
/** The server confirms a write, and the list right after it is the one from before. → [what the phone says of the vault, the password it goes by] */
export async function backRightAfter({ phone, proxy }, what, more) {
  await signedIn({ phone });
  if (what === "standing" && !more.on) await phone.ok("standing", { a: "ada", on: true });
  let old, changed = false;
  proxy.lies = (s) => {
    if (/^(PUT|DELETE) .*\/entries\//.test(s.route)) changed = true;
    return s.route === "GET /gw/vault" ? { whole: true, edit: (v) => { if (!changed) old = v.entries; return { ...v, entries: old }; } } : null;
  };
  await phone("load");
  await phone.ok(what, more);
  return (await phone("load")).state.verdict;
}
/** Two orders look at the state at the same time. → [what came of them, how often the state was asked for] */
export async function twoThatLook({ phone, proxy }, how = null) {
  await signedIn({ phone });
  await phone.ok("write", { a: "bob", b: "bob-placeholder" });
  await phone.ok("standing", { a: "bob", on: true });
  await phone("page");
  await phone.ok("reveal", { a: "ada" });
  const { held, release } = gate(), n = proxy.sent("GET /gw/vault").length, looks = () => proxy.sent("GET /gw/vault").length - n;
  proxy.lies = (s) => (s.route === "GET /gw/vault" ? { before: held } : null);
  await phone.later("standing", { a: "ada", on: true });
  await until(() => looks() === 1);
  await phone.later("edit", { a: "bob", b: "bob-next-placeholder" });
  await until(() => looks() === 2);
  if (how) await phone(how);
  release();
  return [await phone.done("standing"), await phone.done("edit"), looks()];
}
/** The permission was switched off on the other device and the password changed on both; the person reads that and keeps theirs. */
export async function keptMine({ phone, device }) {
  await signedIn({ phone });
  await phone.ok("standing", { a: "ada", on: true });
  await phone.ok("edit", { a: "ada", b: "mine-placeholder", d: "stale" });
  const other = await secondDevice(device), { id } = await other.entry("ada");
  assert.equal((await other.vault("DELETE", `/gw/vault/entries/${id}/standing`, {})).status, 200);
  await other.write("ada", { password: "theirs-placeholder" });
  const { is } = await phone.ok("saveStale");
  return [is.both, (await phone.ok("keepMine")).is];
}
/** The app after its update, in use with the session of the version before. */
export const updated = ({ phone, proxy }) => phone.ok("updated", { a: proxy.base, b: RELEASED.token, c: "cd".repeat(32) });
/** ada's sessions and phones as the gateway holds them: how many sessions, each with its device, and whether each phone belongs to one of them. */
export function heldFor(gw, id) {
  const db = new DatabaseSync(path.join(gw.data, "gateway.db"), { timeout: 5_000 });
  db.exec("PRAGMA busy_timeout = 5000");
  const all = (sql) => db.prepare(sql).all(id), sessions = all("SELECT token_hash, device_id FROM sessions WHERE user_id = ?");
  const phones = all("SELECT token, session FROM push_devices WHERE user_id = ?").map((d) => [d.token.slice(0, 2), sessions.some((s) => s.token_hash === d.session)]);
  db.close();
  return [sessions.map((s) => s.device_id), phones];
}
/** The one step that only needs the password: it moves the account, and the vault then asks for a new password. A request of the session before is answered last. */
export async function movedOnTheWay(w) {
  const { phone, proxy, gw, ada } = w;
  await updated(w);
  const { held, release } = gate(), n = proxy.sent("GET /gw/vault").length;
  proxy.lies = (s) => (s.route === "GET /gw/vault" ? { before: held } : null);
  await phone.later("load");
  await until(() => proxy.sent("GET /gw/vault").length > n);
  proxy.lies = null;
  const { error } = await phone("create", { a: RELEASED.password, on: false });
  release();
  await phone.done("load");
  // Whether the session has ended is heard in a turn of its own.
  const { state } = await phone("load");
  return [error, state.phase, ...heldFor(gw, ada.id)];
}
/** Everything in one go: a new password, then the vault. → [what the sign-in in between has sent, what came of it, the vault stands] */
export async function setUpAfterTheUpdate(w) {
  await updated(w);
  const { error } = await w.phone("password", { a: RELEASED.password, b: OTHER });
  if (error) return [[], error, false];
  const { state } = await w.phone.ok("create", { a: OTHER, on: true });
  return [w.proxy.sent("POST /gw/login").map((s) => Object.keys(JSON.parse(s.body)).sort()), "", state.exists];
}
/** The connection breaks after the sign-in in between, or with its answer; then it is there again. → [the refusal, where the app stands, how often it signed in, the vault stands] */
export async function brokenInBetween(w, withIt) {
  const { phone, proxy } = w;
  await updated(w);
  let gone = false;
  proxy.lies = (s) => (gone ? { dead: true } : s.route === "POST /gw/login" ? { lost: withIt, after: () => { gone = !withIt; } } : null);
  const { error, state } = await phone("password", { a: RELEASED.password, b: OTHER });
  proxy.lies = null;
  await phone.ok("password", { a: RELEASED.password, b: OTHER });
  const after = await phone.ok("create", { a: OTHER, on: true });
  return [!!error, state.phase, proxy.sent("POST /gw/login").length, after.state.exists];
}
/** A server that is known to take proofs, or a wrong password. */
export async function notMoved(w, known) {
  await updated(w);
  if (known) await w.phone("knows", { a: "bob" });
  const { error, state } = await w.phone("password", { a: known ? RELEASED.password : "wrong-placeholder", b: OTHER });
  return [error, state.phase, w.proxy.sent("POST /gw/login").length];
}
/** A standing permission for a website over http, and one that is left with such a website alone. → [the refusal, what the change came to, passwords that went out readable] */
export async function overHttp(w) {
  const { phone, proxy } = w, http = ["http://wiki.example.com"];
  await withVault(phone);
  await phone.ok("write", { a: "wiki", b: "wiki-placeholder", sites: http });
  const { error } = await phone("standing", { a: "wiki", on: true });
  await phone.ok("write", { a: "shop", b: "shop-placeholder" });
  await phone.ok("standing", { a: "shop", on: true });
  const change = await phone("edit", { a: "shop", b: "next-placeholder", sites: http });
  return [error, change.is ?? change.error, ["wiki-placeholder", "shop-placeholder", "next-placeholder"].filter((p) => proxy.text().includes(p))];
}
export const OVER_HTTP = ["STANDING_HTTP", "permissionEnded", ["shop-placeholder"]];
