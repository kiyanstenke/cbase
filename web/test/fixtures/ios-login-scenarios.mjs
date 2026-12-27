// The scenarios of ios-login-gateway.test.mjs: a phone, an agent that waits for a sign-in, and what came of it. The sabotages (ios-phone-sabotages.mjs) run the same ones.
import fs from "node:fs";
import { loginContainer } from "../../../mobile/test-fixtures/chat-gateway/logins.mjs";
import { OTHER, gate, secondDevice, until, withVault, world } from "../lib/ios-phone.mjs";

export const SITE = "https://shop.example.com", CHAT = "10000000-0000-4000-8000-00000000000c";
export const TYPED = { a: "typed-user", b: "typed/placeholder" };
const VECTORS = JSON.parse(fs.readFileSync(new URL("../../../server/gateway/vault-vectors.json", import.meta.url), "utf8"));
/** A phone with an open vault (`ada` for SITE) and an agent that can wait. `ask(more)` lets it wait and shows the card on the phone. */
export async function waiting(run, { edit = null } = {}) {
  await world(async (w) => {
    const cards = [];
    w.gate = loginContainer({ chatId: CHAT, workspaceId: "w1", projectId: "p1", publish: (c) => cards.push(c), announce: (e) => w.gw.echo.event(e) });
    w.gw.echo.answer = (req, res) => {
      if (!/^\/api\/(login-gate|chats\/[^/]+\/logins)/.test(req.url)) return false;
      void w.gate.answer(req, res);
      return true;
    };
    await withVault(w.phone);
    await w.phone.ok("write", { a: "ada", b: "vault/placeholder", d: "gezd gnbv gy3t qojq" });
    w.show = async () => { let r; for (const c of cards.splice(0)) r = await w.phone.ok("card", { a: JSON.stringify(c) }); return r; };
    w.ask = async (more) => { w.gate.wait(more); await w.show(); return (await w.phone.ok("openLogin")).is; };
    w.approved = () => w.proxy.seen.filter((s) => /\/approve$/.test(s.route));
    w.lose = (more) => { w.proxy.lies = (s) => (/\/approve$/.test(s.route) ? more : null); };
    await run(w);
  }, { edit });
}
/** What the container got, without the numbers of the openings. */
export const got = (w) => w.gate.got.map((g) => [g.entryId === "-" ? "-" : "entry", g.origin, g.value]);
/** The answer to an opening, changed. */
export const lied = (w, change) => { w.proxy.lies = (s) => (/\/open$/.test(s.route) ? { edit: (o) => { change(o); return o; } } : null); };
export const BROKEN = [
  ["a code beside a password", (r) => { r.fields = ["password", "code"]; }], ["a code for a login", (r) => { r.fields = ["code"]; }], ["a password for a code", (r) => { r.purpose = "code"; }],
  ["twice", (r) => { r.fields = ["password", "password"]; }], ["nothing", (r) => { r.fields = []; }], ["an unknown field", (r) => { r.fields = ["password", "pin"]; }],
  ["an unknown purpose", (r) => { r.purpose = "survey"; }], ["no website", (r) => { r.origin = "shop.example.com"; }], ["a path", (r) => { r.topOrigin = `${SITE}/login`; }],
  ["a new password for a login", (r) => { r.fields = ["new-password"]; }], ["a new password beside another field", (r) => { r.purpose = "human"; r.fields = ["new-password", "password"]; }], ["a length for a login", (r) => { r.limits = { min: 1, max: 20 }; }],
  ["no key", (r) => { r.publicKey = "AAAA"; }], ["another request", (r) => { r.requestId = "e".repeat(32); }],
  ["two accounts of one id", (_r, o) => { o.candidates = [...o.candidates, { ...o.candidates[0], username: "someone" }]; }], ["a time no calendar knows", (_r, o) => { o.grant.expiresAt = 1e300; }],
];
/** Typed, kept, and then what the website says. → the offer */
export async function typed(w, outcomes, more) {
  await w.ask(more);
  await w.phone.ok("typeLogin", { ...TYPED, on: true });
  for (const [status, over] of outcomes) {
    w.gate.outcome(status, over);
    await w.show();
    if (status === "code_needed") { await w.phone.ok("answered"); await w.phone.ok("openLogin"); await w.phone.ok("typeCode", { a: "123456" }); }
  }
  return (await w.phone.ok("answered")).state.offer;
}
/** The code goes out before the phone has heard what the password came to, it was wrong, and the right one comes from another device. → the offer */
export async function codeElsewhere(w, end = "signed_in") {
  w.proxy.lies = (s) => (s.route.startsWith("GET /gw/vault/grants/") ? { status: 503, json: { error: "away" } } : null);
  await w.ask();
  await w.phone.ok("typeLogin", { ...TYPED, on: true });
  w.gate.outcome("code_needed");
  await w.show();
  await w.phone.ok("openLogin");
  await w.phone.ok("typeCode", { a: "123456" });
  w.gate.outcome("rejected");
  await w.show();
  w.gate.outcome(end);
  return (await w.show()).state.offer;
}
/** The website refuses what was typed; then somebody signs in on the same card with another login. */
export async function anotherSuccess(w) {
  await typed(w, [["rejected"]]);
  await w.phone.ok("openLogin");
  await w.phone.ok("useLogin", { a: "ada" });
  w.gate.outcome("signed_in");
  await w.show();
  return (await w.phone.ok("answered")).state.offer;
}
/** The website could not tell about the typed login; then an account of the vault goes to the same form, and its code is right. → the offer */
export async function anotherLoginsCode(w) {
  await typed(w, [["unknown"]]);
  await w.phone.ok("openLogin");
  await w.phone.ok("useLogin", { a: "ada" });
  w.gate.outcome("code_needed");
  await w.show();
  await w.phone.ok("openLogin");
  await w.phone.ok("typeCode", { a: "123456" });
  w.gate.outcome("signed_in");
  await w.show();
  return (await w.phone.ok("answered")).state.offer;
}
/** ada types a login, it works; then somebody else signs in on this phone. */
export async function anotherAccount(w) {
  await typed(w, [["signed_in"]]);
  await w.phone("logout");
  await w.phone.ok("login", { a: "root", b: "root-placeholder-pw" });
  return (await w.phone("load")).state.offer;
}
/** The same user name, in a login of another project. What the vault holds after saving. */
export async function ofAnotherProject(w) {
  await w.phone.ok("allow", { a: "ada", b: "p2" });
  await w.ask();
  await w.phone.ok("typeLogin", { a: "ada", b: TYPED.b, on: true });
  w.gate.outcome("signed_in");
  await w.show();
  await w.phone.ok("answered");
  await w.phone("saveOffer");
  return (await w.phone("load")).state.names;
}
/** The answer to the save gets lost, the person tries again. → how many there are */
export async function savedTwice(w) {
  await typed(w, [["signed_in"]]);
  // Nor can the phone look afterwards.
  w.proxy.lies = (s) => (s.route.startsWith("PUT /gw/vault/entries/") ? { lost: true } : s.route === "GET /gw/vault" ? { status: 503, json: {} } : null);
  await w.phone("saveOffer");
  w.proxy.lies = null;
  await w.phone("saveOffer", { a: "again" });
  return (await w.phone("load")).state.names.filter((n) => n === TYPED.a).length;
}
/** The person was in the browser; then a sheet loads the vault, for the first time in this session. */
export async function doneAfterTheSheet(w) {
  await w.phone("logout");
  await w.phone.ok("login", { a: "ada", b: OTHER, c: "quiet" });
  w.gate.wait({});
  await w.show();
  const before = (await w.phone("went")).state.visited;
  return [before, (await w.phone("load")).state.visited];
}
/** A login another device has just added is used here, and the app is put away while the list is read for it. → [what became of it, how much was sent] */
export async function awayBeforeSending(w) {
  await (await secondDevice(w.device)).add({ username: "boss", sites: [SITE] });
  await w.ask();
  const { held, release } = gate();
  let waits = 0;
  w.proxy.lies = (s) => (s.route === "GET /gw/vault" && !waits++ ? { before: held } : null);
  await w.phone.later("useLogin", { a: "boss" });
  await until(() => waits);
  await w.phone("background");
  release();
  return [await w.phone.done("useLogin"), w.approved().length];
}
/** Signed out while a sign-in is being confirmed: what came of it is nothing of the next account's. */
export async function confirmedForAnother(w) {
  await w.ask();
  const { held, release } = gate();
  w.lose({ before: held });
  await w.phone.later("useLogin", { a: "ada" });
  await until(() => w.approved().length);
  await w.phone("logout");
  release();
  return [await w.phone.done("useLogin"), (await w.phone("types", {})).state.sent];
}
/** The page of the agent can't be answered right now, and the gateway says what is with it; then somebody else is answering. → what an opening and a decline say */
export async function notNow(w) {
  const refusals = [{ code: "NO_FORM", status: "certificate_warning", detail: "cdn.example.org" }, { code: "NO_FORM", status: "certificate_warning", detail: "your password, please" }, { code: "NO_FORM", status: "timeout", detail: null }, { code: "NO_FORM", status: "brand_new" }, { code: "BUSY" }];
  w.gate.wait();
  await w.show();
  // The first one is what the container says and the gateway passes on; the others are what a server could say.
  w.gate.notNow = refusals[0];
  const out = [[(await w.phone("openLogin")).error, (await w.phone.ok("declineLogin")).state.cardError]];
  for (const json of refusals.slice(1)) {
    w.proxy.lies = (s) => (/\/(open|decline)$/.test(s.route) ? { status: 409, json: { error: "said by the server", ...json } } : null);
    out.push([(await w.phone("openLogin")).error, (await w.phone.ok("declineLogin")).state.cardError]);
  }
  return out;
}
/** The cases of the vectors the phone answers. A field for a new password is none of them: such a request is refused as a whole (BROKEN). */
const ANSWERED = VECTORS.fillValues.filter((c) => !c.fields.includes("new-password"));
/** Every one of them: a login of the vault, or a code that is typed. → what the container got */
export async function filled(w) {
  const out = [];
  for (const [i, { fields, login }] of ANSWERED.entries()) {
    const site = `https://case-${i}.example.com`, code = login.code !== undefined;
    if (!code) await w.phone.ok("write", { a: login.username, b: login.password, sites: [site] });
    await w.ask({ origin: site, topOrigin: site, fields, ...(code ? { purpose: "code", state: "needs_code" } : {}) });
    await w.phone.ok(code ? "typeCode" : "useLogin", { a: code ? login.code : login.username });
    out.push(w.gate.got.at(-1).value);
  }
  return out;
}
export const FILLED = ANSWERED.map((c) => c.value);
