// The scenarios of ios-browser-logins.test.mjs: a phone that looks at a streamed browser, the container behind it, and what the person does there. The sabotages
// (ios-browser-logins-sabotages-1.test.mjs and -2) run the same ones.
import { browserContainer, loginContainer } from "../../../mobile/test-fixtures/chat-gateway/logins.mjs";
import { withVault, world } from "../lib/ios-phone.mjs";

export const SITE = "https://shop.example.com", OLD = "vault/placeholder", TYPED = "typed/placeholder";
/** A phone with an open vault (`ada` for SITE, everywhere) and a browser. `says(...)`: what the stream says; it reaches the phone with the next `hears()`. */
export async function looking(run, { edit = null } = {}) {
  await world(async (w) => {
    const said = [];
    w.gate = loginContainer({ chatId: "c1", workspaceId: "w1", projectId: "p1", announce: (e) => w.gw.echo.event(e) });
    w.web = browserContainer({ gate: w.gate, browserId: "b1", say: (event, data) => said.push({ event, data }) });
    w.gw.echo.answer = (req, res) => {
      if (!/^\/api\/(login-gate|browsers\/)/.test(req.url)) return false;
      void w.web.answer(req, res).then((done) => done || w.gate.answer(req, res));
      return true;
    };
    await withVault(w.phone);
    await w.phone.ok("write", { a: "ada", b: OLD, d: "gezd gnbv gy3t qojq" });
    await w.phone.ok("browser");
    w.hears = async () => (await w.phone.ok("streamed", { a: JSON.stringify(said.splice(0)) })).is;
    w.says = async (event, data) => { said.push({ event, data }); return w.hears(); };
    w.field = async (more) => { w.web.field(more); return w.hears(); };
    w.offers = async (password, more) => { w.web.offer(password, more); return w.hears(); };
    w.logins = async () => (await w.phone.ok("load")).state.names;
    await run(w);
  }, { edit });
}
/** The person signs in from the bar, and the website asks for the code. → what the pane says at each step */
export async function signIn(w) {
  const steps = [await w.field(), (await w.phone.ok("take")).is];
  await w.phone.ok("openLogin");
  await w.phone.ok("useLogin", { a: "ada" });
  await w.phone.ok("sheetGoes");
  steps.push(await w.hears());
  w.web.outcome("code_needed");
  steps.push(await w.hears());
  await w.phone.ok("cardNow");
  await w.phone.ok("openLogin");
  await w.phone.ok("useLogin", { a: "ada" });
  await w.phone.ok("sheetGoes");
  w.web.outcome("rejected");
  steps.push(await w.hears());
  return steps;
}
/** A password is suggested, set aside and put into the page. → the one in the page and the one in the list */
export async function suggested(w, more) {
  await w.field({ kind: "new", ...more });
  await w.phone.ok("take");
  const r = await w.phone("suggest");
  await w.phone.ok("sheetGoes");
  // Without a yes the browser is given back; after one the form is filled in, and the person sends it.
  if (!r.error) w.web.outcome("filled");
  await w.hears();
  return { error: r.error, page: w.gate.got.at(-1)?.value?.["new-password"], list: (await w.phone.ok("suggested")).is };
}
/** The website takes another password of ada, and the person says that it is hers. → what the login has now, what it had, and how often the password was handed out */
export async function replaced(w, password = TYPED) {
  await w.offers(password, { username: "ada" });
  const whose = (await w.phone.ok("keep")).is, saved = (await w.phone("keepAs", { a: "ada" }));
  return { whose, saved: saved.is ?? saved.error, now: JSON.parse((await w.phone.ok("reveal", { a: "ada" })).is).password, former: (await w.phone.ok("former", { a: "ada" })).is };
}
/** The same for one that is allowed nowhere, as the gateway leaves it when its workspace is deleted. → what became of it, the password it has and had, and where it is allowed */
export async function nowhere(w, password = TYPED) {
  w.proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: (v) => ({ ...v, entries: v.entries.map((e) => ({ ...e, scopes: [] })) }) } : null);
  await w.phone.ok("load");
  w.proxy.lies = null;
  const { saved, now, former } = await replaced(w, password);
  return [saved, now, former, (await w.phone.ok("scopes", { a: "ada" })).is];
}
/** The answer to the writing gets lost and the phone cannot look: the second try has the password still, and leaves no second login. → the names in the vault */
export async function lostAnswer(w) {
  await w.offers(TYPED, { username: "eve" });
  await w.phone.ok("keep");
  w.proxy.lies = (s) => (s.route.startsWith("PUT /gw/vault/entries/") ? { lost: true } : s.route === "GET /gw/vault" ? { status: 503, json: {} } : null);
  await w.phone("keepAs", { a: "eve", b: "w1" });
  w.proxy.lies = null;
  await w.phone("load");
  const again = await w.phone("keepAs", { a: "eve", b: "w1" });
  return [again.error ?? again.is, await w.logins()];
}
/** The person looks up the code in another app; the stream comes back over a new connection and says how the sign-in stands. → what the pane says at the code, and after coming back */
export async function awayAtTheCode(w, ...comesBack) {
  await w.field();
  await w.phone.ok("take");
  await w.phone.ok("openLogin");
  await w.phone.ok("useLogin", { a: "ada" });
  await w.phone.ok("sheetGoes");
  await w.hears();
  w.web.outcome("code_needed");
  const steps = [await w.hears()];
  for (const [event, data] of comesBack) steps.push(await w.says(event, { requestId: w.web.request, ...data }));
  return steps;
}
/** A website refuses the login twice, an agent comes twice, and twice the field is gone; the person closes every note. → what each one said, with what stood there after closing */
export async function notes(w) {
  const all = [], closes = async () => { all.push((await w.phone.ok("beside")).is.note); await w.phone.ok("closeNote"); };
  const ends = async () => { await w.field(); await w.phone.ok("take"); await w.phone.ok("sheetGoes"); await w.hears(); await w.field(); await w.phone.ok("take"); await w.says("login", { requestId: w.web.request, state: "over", status: "rejected" }); await w.phone.ok("sheetGoes"); };
  for (let i = 0; i < 2; i++) { await ends(); await closes(); }
  for (let i = 0; i < 2; i++) { await w.says("cleared", {}); await closes(); }
  await w.says("hello", { locked: false });
  await w.says("login", { requestId: w.web.request, state: "over", status: "rejected" });
  all.push((await w.phone.ok("beside")).is.note);
  for (let i = 0; i < 2; i++) { await w.field(); w.web.field(); await w.phone.ok("take"); await closes(); await w.hears(); }
  return all;
}
/** A new key, while one of the passwords set aside opens no more. → what the rotation says, and what is set aside after it */
export async function newKeyOverDamage(w, password) {
  await suggested(w);
  await replaced(w);
  const damaged = (v) => ({ ...v, aside: v.aside.map((a) => (a.kind === "former" ? a : { ...a, cipher: a.cipher.slice(0, -6) + (a.cipher.endsWith("AAAAAA") ? "BBBBBB" : "AAAAAA") })) });
  w.proxy.lies = (s) => (s.route === "GET /gw/vault" ? { whole: true, edit: damaged } : null);
  const { error } = await w.phone("rotate", { a: password });
  w.proxy.lies = null;
  await w.phone.ok("load");
  return [error ?? "done", (await w.phone.ok("suggested")).is, (await w.phone.ok("former", { a: "ada" })).is];
}
/** The person closes the sheet without a yes. → how often the browser was given back */
export async function closed(w, more) {
  await w.field(more);
  await w.phone.ok("take");
  await w.phone.ok("sheetGoes");
  return w.web.gaveUp;
}
/** With a new key every password set aside comes along. → the list before and after */
export async function newKey(w, password) {
  await suggested(w);
  await replaced(w);
  const all = async () => [(await w.phone.ok("suggested")).is, (await w.phone.ok("former", { a: "ada" })).is], before = await all();
  await w.phone.ok("rotate", { a: password });
  return [before, await all()];
}
