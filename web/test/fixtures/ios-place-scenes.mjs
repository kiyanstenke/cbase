// The logins of a place on the phone, against the real gateway (web/test/lib/ios-phone.mjs): what happens to a login, and what has to have come of it. Used by
// ios-vault-place.test.mjs, where the numbers are said, and by ios-vault-place-sabotages.test.mjs.
import assert from "node:assert/strict";
import { secondDevice, withVault } from "../lib/ios-phone.mjs";

export const P1 = { b: "project", c: "p1" };
export const placesOf = async (other) => (await other.entry("ada")).scopes.map((s) => s.id).sort();
export const puts = (proxy) => proxy.seen.filter((s) => /\/scopes$/.test(s.url)).map((s) => JSON.parse(s.body));
/** A login of ada that is allowed in p0, known to the phone. */
export async function known(w) {
  await withVault(w.phone);
  await w.phone.ok("write", { a: "ada", b: "placeholder" });
  await w.phone.ok("allow", { a: "ada", b: "p0" });
  w.proxy.seen.length = 0;
  return secondDevice(w.device);
}
/** Another device allows p9 before the switch here: [the error, the places after it]. */
async function meanwhile(w) {
  const other = await known(w), { id, accessRev } = await other.entry("ada");
  assert.equal((await other.vault("PUT", `/gw/vault/entries/${id}/scopes`, { scopes: [{ kind: "project", id: "p0" }, { kind: "project", id: "p9" }], accessRev })).status, 200);
  const { error } = await w.phone("place", { a: "ada", ...P1, on: true });
  return [error ?? "fine", await placesOf(other)];
}
/** Another device takes p0 away between the reading and the change. */
async function between(w) {
  const other = await known(w), { id } = await other.entry("ada");
  let once = false;
  w.proxy.lies = (s) => (once || !/\/scopes$/.test(s.url) ? null : ((once = true), { before: other.vault("PUT", `/gw/vault/entries/${id}/scopes`, { scopes: [{ kind: "project", id: "p9" }] }) }));
  const { error, state } = await w.phone("place", { a: "ada", ...P1, on: true });
  return [error ?? "fine", await placesOf(other), state.names];
}
/** An older server: neither list in its answer. */
async function older(w) {
  await known(w);
  w.proxy.lies = (s) => (s.route === "GET /gw/vault" ? { edit: ({ never: _n, aside: _a, ...v }) => v } : null);
  await w.phone("load");
  await w.phone.ok("place", { a: "ada", ...P1, on: true });
  assert.deepEqual((await w.phone("nevers")).is, ["no list"]);
  return puts(w.proxy).map((b) => Object.keys(b).sort());
}
/** Its only place switched off. */
async function lastPlace(w) {
  const other = await known(w);
  await w.phone("background"); // closed: nobody shows a face for what cannot be done
  const { error, state } = await w.phone("place", { a: "ada", b: "project", c: "p0", on: false });
  return [error, puts(w.proxy).length, await placesOf(other), state.open, state.asked];
}
/** Its only place on the screen; another device has allowed it in p9 since. */
async function lastNoMore(w) {
  const other = await known(w), { id, accessRev } = await other.entry("ada");
  assert.equal((await other.vault("PUT", `/gw/vault/entries/${id}/scopes`, { scopes: [{ kind: "project", id: "p0" }, { kind: "project", id: "p9" }], accessRev })).status, 200);
  const { error } = await w.phone("place", { a: "ada", b: "project", c: "p0", on: false });
  return [error ?? "fine", await placesOf(other)];
}
/** Two places on the screen; another device has taken the other one away since. */
async function lastByNow(w) {
  const other = await known(w), { id } = await other.entry("ada"), set = (ids) => other.vault("PUT", `/gw/vault/entries/${id}/scopes`, { scopes: ids.map((p) => ({ kind: "project", id: p })) });
  await set(["p0", "p9"]); await w.phone.ok("load"); await set(["p0"]);
  return [(await w.phone("place", { a: "ada", b: "project", c: "p0", on: false })).error, puts(w.proxy).length];
}
/** The page "Allowed in" stands open on p0, and p1 is ticked; another device takes p0 away and allows p9, `when` the page is saved or before. */
const chosen = (when) => async (w) => {
  const other = await known(w), { id } = await other.entry("ada"), move = () => other.vault("PUT", `/gw/vault/entries/${id}/scopes`, { scopes: [{ kind: "project", id: "p9" }] });
  await w.phone.ok("choose", { a: "ada", b: "p1" });
  let once = false;
  if (when === "before") await move(); else w.proxy.lies = (s) => (once || !/\/scopes$/.test(s.url) ? null : ((once = true), { before: move() }));
  const first = await w.phone("saveChoice"), between = await placesOf(other), second = await w.phone("saveChoice");
  return [first.error ?? first.is, between, second.error ?? second.is, await placesOf(other)];
};
/** The list is read again while the page stands open: the page before follows it, the choice does not. */
async function followed(w) {
  const other = await known(w), { id } = await other.entry("ada");
  await w.phone.ok("choose", { a: "ada", b: "p1" });
  await other.vault("PUT", `/gw/vault/entries/${id}/scopes`, { scopes: [{ kind: "project", id: "p9" }] });
  await w.phone.ok("load");
  return [(await w.phone("saveChoice")).is, await placesOf(other)];
}
const SHOWN = { places: ["p1", "p9"], changed: true };
async function neverLost(w) {
  await withVault(w.phone);
  await w.phone("background");
  w.proxy.lies = (s) => (s.route === "PUT /gw/vault/never" ? { lost: true } : null);
  const { error, state } = await w.phone("never", { a: "https://shop.example.com", on: true });
  return [error ?? "fine", state.asked, (await w.phone("nevers")).is];
}

export const SITE = "https://shop.example.com";
export const SCENES = [
  ["(2) what another device allowed meanwhile stays", meanwhile, (r) => assert.deepEqual(r, ["fine", ["p0", "p1", "p9"]])],
  ["(2) between the reading and the change the gateway refuses", between, (r) => assert.deepEqual(r, ["REV", ["p9"], ["ada"]])],
  ["(2) an older server gets the places alone", older, (r) => assert.deepEqual(r, [["scopes"]])],
  ["(3) the last place is a question, and no request", lastPlace, (r) => assert.deepEqual(r, ["lastPlace", 0, ["p0"], false, []])],
  ["(4) never ask to save holds without the vault being opened, although the answer got lost", neverLost, (r) => assert.deepEqual(r, ["fine", [], [SITE]])],
  ["(3) the last place on an old screen: another device has allowed it elsewhere since", lastNoMore, (r) => assert.deepEqual(r, ["fine", ["p9"]])],
  ["(6) Allowed in: what another device changed meanwhile is shown with the person's change, and stays", chosen("before"), (r) => assert.deepEqual(r, [SHOWN, ["p9"], "done", ["p1", "p9"]])],
  ["(6) Allowed in: the same between the reading and the change", chosen("between"), (r) => assert.deepEqual(r, [SHOWN, ["p9"], "done", ["p1", "p9"]])],
  ["(6) Allowed in: the list read again under the open page", followed, (r) => assert.deepEqual(r, [SHOWN, ["p9"]])],
  ["(3) by now it is the last place, though not on the screen", lastByNow, (r) => assert.deepEqual(r, ["lastPlace", 0])],
];
