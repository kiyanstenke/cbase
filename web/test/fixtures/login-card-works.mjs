// The works of the sign-in card: each mounts the real components, plays one course through the real gateway (or a chat with made-up answers) and
// checks what it promises. login-card.test.mjs runs them as they are, login-card-sabotages-*.test.mjs with one thing broken in the source
// (login-card-sabotages.mjs has the list). `more.replace` is the sabotage.
import { after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { run, workflow } from "./chat-bench.mjs";
import { bench } from "./component-bench.mjs";
import { loginGate, REQUEST } from "./login-gate.mjs";
import { REPO, vaultLib } from "./vault-lib.mjs";
import { vaultUi, withGateway } from "./vault-ui.mjs";

export const WIRE = JSON.parse(fs.readFileSync(path.join(REPO, "server/backend/test/fixtures/login-wire/cases.json"), "utf8"));
export const LIB = 'export * from "@/lib/login-card"; export { buildBubbles, reduceChatEvent, streamAfterEvent } from "@/components/chat/chatBubbles"; export { olderBefore } from "@/lib/history-reconcile"; export { waitingForHuman } from "@/lib/chat-tabs"; export { DE } from "@/lib/i18n-de"; export { choiceForAgent } from "@/lib/browser-choice"; export { normOpened } from "@/lib/vault/requests";';
export const { M, drop } = await vaultLib({ more: LIB });
after(drop);
const waitingCard = (over = {}) => ({ ...WIRE.cases[0].card, chatId: "A", ...over });
const plain = (x) => JSON.parse(JSON.stringify(x));

// ── (1) ──
export function played(m, bubbles, events, lastId = 0) {
  let stream = { open: false, gotText: false };
  for (const e of events) {
    const ctx = { stream, lastId, now: 1, joinedMidRun: false, activeId: "chat-1", resultToText: String };
    bubbles = m.reduceChatEvent(bubbles, e, ctx);
    stream = m.streamAfterEvent(e, ctx);
  }
  return bubbles;
}
export const cards = (bubbles) => bubbles.filter((b) => b.role === "login").map((b) => plain(b.login));
export const rowsOf = (c, id = 1) => [{ id, chatId: "chat-1", role: WIRE.role, text: JSON.stringify(c), ts: id }];
export function everyWay(m) {
  for (const c of WIRE.cases) {
    assert.deepEqual(cards(m.buildBubbles(rowsOf(c.card))), [c.card], `${c.name}, from the row`);
    assert.deepEqual(cards(played(m, [], [{ ...WIRE.event, card: c.card }])), [c.card], `${c.name}, from the event`);
  }
  for (const s of WIRE.stories) {
    const row = s.rows.map((r) => ({ chatId: "chat-1", ts: r.id, ...r }));
    assert.deepEqual(cards(m.buildBubbles(row)), s.cards, `${s.name}, from the rows`);
    assert.deepEqual(cards(played(m, [], s.events)), s.cards, `${s.name}, from the events`);
    for (let n = 0; n <= row.length; n++) {
      const window_ = m.buildBubbles(row.slice(0, n));
      assert.deepEqual(cards(played(m, window_, s.events)), s.cards, `${s.name}, ${n} rows and then all events`);
      assert.deepEqual(cards(played(m, window_, s.events.slice(n))), s.cards, `${s.name}, ${n} rows and the rest as events`);
      assert.deepEqual(cards(played(m, window_, row.slice(n).map((r) => ({ type: "row", row: r })), row[n - 1]?.id ?? 0)), s.cards, `${s.name}, ${n} rows and the rest as event "row"`);
      // The window begins at row n; the page before it comes when the person scrolls up (chatCache.ts loadOlder).
      const page = m.buildBubbles(row.slice(0, n)), all = m.buildBubbles(row);
      const l = m.loginsToOlder(all.slice(0, page.length), m.buildBubbles(row.slice(n)));
      assert.deepEqual(cards(m.olderBefore(l.shown, [...l.page, ...all.slice(page.length)], page)), s.cards, `${s.name}, a window from row ${n}`);
    }
  }
}

// ── (2) ──
const SAID = {
  signed_in: "Signed in", rejected: "did not accept this login", code_needed: "asks for a one-time code", captcha: "that a person is there", unknown: "not clear whether that worked", page_changed: "changed before",
  foreign_frame: "does not fit the page", ambiguous: "more than one form", unsupported: "cannot fill in this form", no_form: "no sign-in form", timeout: "did not answer in time", other_site: "went on to another website",
  second_step: "an approval on your phone", too_long: "takes only 20 characters", certificate_warning: "a certificate warning for cdn.example.org was clicked away in the agent’s browser",
  name_missing: "this login has no user name, but the website asks for one", filled: "filled in, but not sent",
};
const HOST = `import { useSyncExternalStore as useStore } from "react"; import { LoginCard, LoginCards } from "@/components/LoginCard"; export { LoginCard }; export { flowOf } from "@/lib/vault/login-flow";
  const box = { cards: [], took: [], browsers: [], gone: "", f: () => {} };
  export const put = (cards, gone = "") => { box.cards = cards; box.gone = gone; box.f(); }; export const took = box.took; export const browsers = box.browsers;
  const host = { take: (c) => { box.took.push(c); put(box.cards.map((x) => (x.id === c.id ? c : x))); }, showBrowser: (c, a) => box.browsers.push([c, a]) };
  export function Cards() { const cards = useStore((f) => { box.f = f; return () => {}; }, () => box.cards); return <LoginCards host={host} cards={cards} gone={(id) => box.gone === id}>{cards.map((c) => <LoginCard key={c.id} card={c} />)}</LoginCards>; }`;
const BUTTONS = { confirm: "[data-login-confirm]", decline: "[data-login-decline]", done: "[data-login-done]" };
export async function sentences(replace) {
  const b = await bench({ replace, entry: `${HOST}\nexport { setLang } from "@/lib/i18n";` });
  try {
    b.render(b.h(b.M.Cards));
    for (const { name, card } of WIRE.cases) {
      b.M.put([M.readLoginCard(card)]);
      const el = await b.until(() => b.doc.querySelector(`[data-login-card][data-login-state="${card.state}"]`) && [...b.doc.querySelectorAll("[data-login-card]")].at(-1), name);
      await b.settle();
      const text = el.textContent, there = (a) => !!el.querySelector(BUTTONS[a]);
      assert.ok(text.includes(card.site), `${name}: the website`);
      if (card.open && card.status && card.actions.length) assert.ok(text.includes(card.status === "rejected" && card.purpose === "code" ? "did not accept the code" : SAID[card.status]), `${name}: ${text}`);
      if (card.state === "signing_in") assert.ok(text.includes("Signing in…"), name);
      if (card.agentName && !card.open) assert.ok(text.includes(M.fewWords(card.agentName)), `${name}: which agent`);
      if (card.open) {
        const said = [...el.querySelectorAll("[data-login-words]")].map((x) => x.textContent);
        assert.deepEqual([said, el.querySelector("[data-login-reason]").textContent.includes("In the agent’s words")], [[card.agentName, card.reason, card.account].filter(Boolean), true], `${name}: whose words`);
        const rest = el.cloneNode(true);
        for (const x of rest.querySelectorAll("[data-login-words]")) x.remove();
        assert.ok(!rest.textContent.includes(card.reason) && !(card.agentName && rest.textContent.includes(card.agentName)), `${name}: the words stand outside of their block`);
      }
      if (card.topOrigin !== card.origin) assert.ok(text.includes("belongs to login.example.net") && text.includes("a page of shop.example.com"), name);
      assert.deepEqual([there("confirm"), there("decline")], [card.actions.includes("confirm"), card.actions.includes("decline")], name);
      // The host of a warning is drawn like every website; no word that a password may be typed in such a browser.
      assert.deepEqual([el.querySelector("[data-login-result] [data-site]")?.getAttribute("data-site") ?? null, el.querySelector("[data-login-browser]")?.textContent ?? null],
        card.status === "certificate_warning" ? ["https://cdn.example.org", "Show the browser"] : [null, card.actions.includes("done") ? "Finish it in the browser" : null], name);
      assert.equal(el.querySelector("[data-login-anew]")?.textContent ?? null, card.actions.includes("anew") ? "Start anew in the browser" : null, name);
      if (card.status === "second_step") assert.ok(there("done"), "a person goes on in the browser: Done is there at once");
      // "Done" comes with the results only a person can finish, and after the jump to the browser.
      if (card.status === "certificate_warning") { b.click(el.querySelector("[data-login-browser]")); await b.settle(); assert.ok(!there("done"), `${name}: Done for a browser nobody should sign in with`); b.M.put([]); continue; }
      if (card.actions.includes("done") && !there("done")) { b.click(el.querySelector("[data-login-browser]")); await b.until(() => there("done"), `${name}: Done after the jump`); }
      assert.equal(there("done"), card.actions.includes("done"), name);
      assert.equal(!!el.querySelector("input"), false, "nothing is typed in the card");
      b.M.put([]);
      await b.settle();
    }
    b.M.put([M.readLoginCard({ ...WIRE.cases[0].card, id: "new", state: "from_tomorrow", status: "never_heard" })]);
    await b.until(() => b.doc.body.textContent.includes("did not go through"), "a state of a newer server");
    assert.deepEqual(b.calls.filter((c) => c.method !== "GET"), [], "showing a card asks nothing of anybody");
  } finally { await b.close(); }
}

// ── (3) to (8): against the real gateway ──
export const PW = "correct-123", GOOD = "anchor velvet cactus orbit tulip", SECRET = "placeholder-secret-1", TYPED = "placeholder-typed-2", CODE = "482913", R1 = REQUEST("a1"), R2 = REQUEST("a2");
export const TOTP = { secret: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", algorithm: "SHA1", digits: 6, period: 30 }, SITE = "https://shop.example.com";
let nth = 0;
/** A person signed in with a vault that holds two logins of the shop, and an agent that waits. */
const world = ({ vault = true, logins = vault, more = "", ...options } = {}) => withGateway(async (gw) => {
  const gate = loginGate(gw);
  gw.users.createUser({ username: "ada", password: PW });
  await gw.start();
  const v = await vaultUi({ gw, more: `${HOST}\n${more}`, ...options }), { b } = v;
  // In the Mac app its own window signs in; the session is this page's, too.
  if (options.shell) assert.equal((await v.pass("POST", "/gw/login", { username: "ada", password: PW })).status, 200);
  b.render(b.h(b.M.GatewayGate, null, b.h(b.M.Cards)));
  if (!options.shell) {
    const [user, pass] = await b.until(() => { const i = b.doc.querySelectorAll("form input"); return i.length === 2 ? i : null; }, "the sign-in");
    b.type(user, "ada"); b.type(pass, PW); b.click(b.doc.querySelector('button[type="submit"]'));
  }
  await gw.echo.waitForTruthy((e) => e.url === "/api/events");
  await b.until(() => v.log.some((l) => l.startsWith("POST /gw/env/ensure") || l.startsWith("POST /gw/login ")) && !b.doc.querySelector("form"), "signed in");
  if (vault) {
    await b.M.vault.load();
    await b.M.vault.changePassword({ username: "ada", current: PW, fresh: GOOD });
    await b.M.vault.setUp("ada", GOOD);
    await b.M.vault.addPasskey("Test", "ada");
    const entry = (id, username, over = {}) => b.M.vault.save({ id, rev: 0, sites: [SITE], username, secret: { password: `${SECRET}-${username}`, note: "", totp: null }, scopes: [{ kind: "all", id: "" }], standing: null, ...over });
    if (logins) { await entry(ID(1), "invoices", { secret: { password: `${SECRET}-invoices`, note: "", totp: TOTP } }); await entry(ID(2), "private"); }
    b.M.vault.lock();
  }
  v.log.length = 0;
  const w = {
    gw, gate, v, b, id: "", ids: new Set(),
    card(over = {}) {
      w.last = { ...M.readLoginCard(WIRE.cases[0].card), id: (w.id ||= `card-${++nth}`), requestId: R1, ...over, updatedAt: ++nth + 1_800_000_000_000 };
      w.ids.add(w.id);
      b.M.put([w.last]);
      return b.until(() => b.doc.querySelector(`[data-login-card="${w.id}"][data-login-state="${w.last.state}"]`), `the card ${w.last.state}`);
    },
    signingIn: (over = {}) => w.card({ ...over, state: "signing_in", actions: [] }),
    over: (state, status = null, more = {}) => w.card({ ...more, state, status, open: false, requestId: null, actions: [] }),
    offer: () => b.doc.querySelector("[data-login-offer]")?.getAttribute("data-login-offer") ?? "none",
    sheet: () => b.doc.querySelector('[role="dialog"]'),
    closed: () => b.until(() => !w.sheet(), "the sheet is closed"),
    /** After every step: nobody but the container could read a value. */
    clean() {
      for (const value of [SECRET, TYPED, CODE, PW, GOOD]) assert.deepEqual([value, v.sent(value), v.leaks(value)], [value, 0, []]);
      assert.deepEqual(v.log.filter((l) => /^(POST|PUT|PATCH|DELETE) \/api\//.test(l) && !/^POST \/api\/chats\/chat-1\/logins\/card-\d+\/(done|anew) \{\}$/.test(l)), [], "a request of the card to the container");
    },
    /** A flow asks on while an answer is missing, like a page that stays open: ended here, or this process would live on. */
    async end() { for (const id of w.ids) b.M.flowOf(id).end(); b.M.vault.lock(); await v.end(); await gw.end(); },
  };
  return w;
});
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const within = (work, options) => async (more = {}) => { const w = await world({ ...options, ...more }); try { await work(w); w.clean(); } finally { await w.end(); } };

export const stored = within(async (w) => {
  const { v, b, gate } = w;
  gate.wait(R1);
  await w.card();
  await v.press("[data-login-confirm]");
  await b.until(() => b.doc.querySelectorAll("[data-login-use]").length === 2, "both accounts");
  assert.ok(w.sheet().querySelector("[data-login-words]"), "why, in the agent's words, stands where the person decides");
  assert.equal(w.sheet().querySelectorAll("input, [aria-checked=true], [aria-pressed=true]").length, 0, "nothing chosen, nothing to type");
  assert.deepEqual([gate.got.length, v.manager.log.filter((x) => x === "get").length > 0 && b.M.vault.snapshot().open], [0, false]);
  const before = v.manager.log.length;
  await v.press(`[data-login-use="${ID(2)}"]`);
  await w.closed();
  assert.deepEqual(gate.got.map((g) => [g.entryId, g.value]), [[ID(2), { username: "private", password: `${SECRET}-private` }]]);
  assert.deepEqual(v.manager.log.slice(before), ["get"], "the passkey was asked for");
  await b.until(() => !b.M.vault.snapshot().open, "the vault is closed again");
  await w.over("result", "signed_in");
  await v.see("Signed in");
  assert.equal(w.offer(), "none", "it is in the vault already");
  // A page that asks for the password alone gets the password alone.
  gate.wait(R2, { fields: ["password"] });
  w.id = "";
  await w.card({ requestId: R2, fields: ["password"] });
  await v.press("[data-login-confirm]");
  await v.press(`[data-login-use="${ID(1)}"]`);
  await w.closed();
  assert.deepEqual(gate.got[1].value, { password: `${SECRET}-invoices` });
});

async function typeLogin(w, { save = true, name = "newcomer" } = {}) {
  const { v, b } = w;
  await v.press("[data-login-confirm]");
  await b.until(() => b.doc.querySelector("[data-login-own]") || b.doc.querySelector('[data-vault-field="secret"]'), "the sheet");
  if (b.doc.querySelector("[data-login-own]")) await v.press("[data-login-own]");
  await v.fill("username", name); await v.fill("secret", TYPED);
  if (save) await v.press('[role="switch"][title="Save in the vault"]');
  assert.deepEqual(v.leaks(TYPED, true), [], "typed into the form");
  await v.submit();
  await w.closed();
}
export const typed = within(async (w) => {
  const { v, b, gate } = w;
  gate.wait(R1);
  await w.card();
  await typeLogin(w);
  assert.deepEqual(gate.got.map((g) => [g.entryId, g.value]), [["-", { username: "newcomer", password: TYPED }]]);
  await w.signingIn();
  await b.settle();
  assert.equal(w.offer(), "none", "offered before anybody knows whether it is right");
  gate.said(R1, "signed_in");
  await b.until(() => { w.b.M.put([{ ...w.last, updatedAt: ++nth + 1_800_000_000_000 }]); return w.offer() === "sure"; }, "offered once the website has taken it");
  await v.press("[data-login-save]");
  await b.until(() => w.offer() === "saved", "saved");
  const s = b.M.vault.snapshot(), entry = s.state.entries.find((e) => e.username === "newcomer");
  assert.deepEqual([entry.sites, entry.scopes, entry.standing, s.open], [[SITE], [{ kind: "project", id: "p1" }], false, false]);
  await b.M.vault.openWithPasskey();
  assert.equal((await b.M.vault.read(entry)).password, TYPED);
});

export const refused = within(async (w) => {
  const { v, b, gate } = w;
  gate.wait(R1);
  await w.card();
  await typeLogin(w);
  gate.said(R1, "rejected");
  await b.until(() => v.log.some((l) => l.startsWith("GET /gw/vault/grants/")), "followed");
  await w.card({ state: "result", status: "rejected" });
  const flow = b.M.flowOf(w.id);
  await b.until(() => { b.M.put([{ ...w.last, updatedAt: ++nth + 1_800_000_000_000 }]); return flow.snapshot().offer === "none"; }, "let go of");
  assert.equal(flow.typed, null, "the typed password is gone");
  // Without the wish to save it, it is gone with the sheet.
  gate.wait(R2);
  await w.card({ requestId: R2, state: "result", status: "rejected" });
  await typeLogin(w, { save: false });
  assert.deepEqual([flow.typed, flow.snapshot().offer, gate.got.length], [null, "none", 2]);
  // The same name for the same website replaces the password, wherever it is allowed.
  const R3 = gate.wait(REQUEST("a3"));
  await w.card({ requestId: R3, state: "result", status: "rejected" });
  await typeLogin(w, { name: "private" });
  gate.said(R3, "unknown");
  await b.until(() => { b.M.put([{ ...w.last, updatedAt: ++nth + 1_800_000_000_000 }]); return w.offer() === "unsure"; }, "nobody knows: offered with that word");
  assert.ok(b.doc.body.textContent.includes("not clear whether the login"));
  await v.press("[data-login-save]");
  await b.until(() => w.offer() === "saved", "replaced");
  const mine = b.M.vault.snapshot().state.entries.filter((e) => e.username === "private");
  assert.deepEqual(mine.map((e) => [e.id, e.rev, e.scopes]), [[ID(2), 2, [{ kind: "all", id: "" }]]]);
});

export const firstVault = within(async (w) => {
  const { v, b, gate } = w;
  gate.wait(R1);
  await w.card();
  await typeLogin(w);
  gate.said(R1, "signed_in");
  await w.over("result", "signed_in");
  await b.until(() => { b.M.put([{ ...w.last, updatedAt: ++nth + 1_800_000_000_000 }]); return w.offer() === "sure"; }, "offered");
  await v.press("[data-login-save]");
  await v.fill("current", PW); await v.fill("fresh", GOOD); await v.fill("again", GOOD);
  await v.submit();
  await v.press("[data-vault-passkey]");
  await b.until(() => w.offer() === "saved", "set up, then saved without another question");
  assert.deepEqual(b.M.vault.snapshot().state.entries.map((e) => e.username), ["newcomer"]);
}, { vault: false });

export const codes = within(async (w) => {
  const { v, b, gate } = w;
  gate.wait(R1);
  await w.card();
  await typeLogin(w);
  gate.said(R1, "code_needed");
  gate.wait(R2, { purpose: "code", fields: ["code"] });
  await w.card({ requestId: R2, state: "needs_code", status: "code_needed", purpose: "code", fields: ["code"] });
  await v.press("[data-login-confirm]");
  await b.until(() => b.doc.querySelectorAll("[data-login-use]").length === 1, "only the login with a code");
  await v.press("[data-login-own]");
  await v.fill("code", "482 913");
  await v.submit();
  await w.closed();
  assert.deepEqual(gate.got.at(-1).value, { code: CODE });
  assert.equal(w.offer(), "none", "the password was right, the sign-in is not through yet");
  await w.signingIn({ requestId: R2, purpose: "code", fields: ["code"], status: "code_needed" });
  await w.over("result", "signed_in", { purpose: "code", fields: ["code"] });
  await b.until(() => { b.M.put([{ ...w.last, updatedAt: ++nth + 1_800_000_000_000 }]); return w.offer() === "sure"; }, "now it is");
  await v.press("[data-login-forget]");
  await b.until(() => w.offer() === "none", "not saved");
  // From the vault: the code of now, never the secret behind it.
  const R3 = gate.wait(REQUEST("a3"), { purpose: "code", fields: ["code"] });
  w.id = "";
  await w.card({ requestId: R3, state: "needs_code", status: "code_needed", purpose: "code", fields: ["code"] });
  await v.press("[data-login-confirm]");
  await v.press(`[data-login-use="${ID(1)}"]`);
  await w.closed();
  assert.match(gate.got.at(-1).value.code, /^\d{6}$/);
  assert.equal(v.sent(TOTP.secret), 0);
});

export const late = within(async (w) => {
  const { v, b, gate } = w;
  gate.wait(R1);
  await w.card();
  await v.press("[data-login-confirm]");
  await v.press("[data-login-own]");
  await v.fill("username", "newcomer"); await v.fill("secret", TYPED);
  // The approval is over: the gateway says so once.
  let gone = 0;
  v.between = (m, p) => (p.endsWith("/approve") && !gone++ ? Response.json({ error: "x", code: "GRANT_GONE" }, { status: 410 }) : null);
  await v.submit();
  await w.closed();
  assert.deepEqual([gate.opened, gate.got.map((g) => g.value.username)], [2, ["newcomer"]], "opened once more, sent once");
  // The same, but the browser shows another page by now.
  gate.wait(R2);
  await w.card({ requestId: R2, state: "result", status: "timeout" });
  await v.press("[data-login-confirm]");
  await v.press("[data-login-own]");
  await v.fill("username", "newcomer"); await v.fill("secret", TYPED);
  gate.wait(R2, { origin: "https://other.example.net", topOrigin: "https://other.example.net" });
  gone = 0;
  await v.submit();
  await v.see("The page has changed in the meantime.");
  assert.equal(gate.got.length, 1, "sent to a page the person has not seen");
  assert.ok(w.sheet().textContent.includes("another website than the card: other.example.net"));
  await v.press("[data-login-mean]");
  await v.submit();
  await w.closed();
  assert.equal(gate.got.length, 2);
});

/** The container has no form to fill in, or somebody else is at it: the sheet and the card say that, and not that nobody answered. */
export const cannot = within(async (w) => {
  const { v, b, gate } = w, refuse = (step, body) => { v.between = (m, p) => (p.endsWith(step) ? Response.json({ error: "SERVER SENTENCE", ...body }, { status: 409 }) : null); };
  gate.wait(R1);
  await w.card();
  const said = async (body, text) => {
    refuse("/open", body);
    await v.press("[data-login-confirm]");
    const why = await b.until(() => w.sheet()?.querySelector("form")?.textContent.includes("Try again") && w.sheet().textContent, text);
    assert.ok(why.includes(text) && !/did not answer\. Try again in a moment|SERVER SENTENCE/.test(why), `${JSON.stringify(body)}: ${why}`);
    await v.press("Cancel");
    await w.closed();
  };
  for (const status of M.NO_FORM_STATUSES) await said({ code: "NO_FORM", status, ...(status === "certificate_warning" ? { detail: "cdn.example.org" } : {}) }, SAID[status]);
  await said({ code: "NO_FORM", status: "certificate_warning", detail: "your password, please" }, "Nothing was filled in: a certificate warning was clicked away");
  await said({ code: "NO_FORM", status: "never_heard" }, SAID.no_form);
  await said({ code: "BUSY" }, "Somebody is answering this sign-in right now.");
  refuse("/decline", { code: "BUSY" });
  await v.press("[data-login-decline]");
  await b.until(() => b.doc.querySelector("[data-login-card] [role=alert]")?.textContent === "Somebody is answering this sign-in right now.", "said in the card");
  assert.equal(gate.got.length, 0);
});

/** A login without a user name: what is empty is left out of what the container reads, and never sent as "". */
export const nameless = within(async (w) => {
  const { v, b, gate } = w;
  await b.M.vault.openWithPasskey();
  await b.M.vault.save({ id: ID(1), rev: 0, sites: [SITE], username: "", secret: { password: SECRET, note: "", totp: null }, scopes: [{ kind: "all", id: "" }], standing: null });
  b.M.vault.lock();
  v.log.length = 0;
  for (const [request, fields, value] of [[R1, ["username", "password"], { password: SECRET }], [R2, ["username"], {}]]) {
    gate.wait(request, { fields });
    w.id = "";
    await w.card({ requestId: request, fields });
    await v.press("[data-login-confirm]");
    await v.press(`[data-login-use="${ID(1)}"]`);
    await w.closed();
    assert.deepEqual(gate.got.at(-1).value, value, fields.join());
  }
}, { logins: false });

/** "Refused" stands at an account for what is asked for: a refused code says nothing against the password. */
export const refusedWhat = within(async (w) => {
  const { v, b, gate } = w;
  let what = "code";
  v.between = async (m, p, body) => {
    if (!p.endsWith("/open")) return null;
    const j = await (await v.pass(m, p, body)).json();
    return Response.json({ ...j, candidates: j.candidates.map((c) => ({ ...c, rejectedAt: 1_800_000_000_000, rejectedPurpose: what })) });
  };
  for (const [request, purpose, fields] of [[R1, "login", ["username", "password"]], [R2, "code", ["code"]]]) {
    gate.wait(request, { purpose, fields });
    w.id = "";
    for (what of ["login", "code"]) {
      await w.card({ requestId: request, purpose, fields });
      await v.press("[data-login-confirm]");
      await b.until(() => b.doc.querySelector("[data-login-use]"), "the accounts");
      assert.equal(w.sheet().textContent.includes("Refused by the website on"), what === purpose, `${what} refused, ${purpose} asked for`);
      await v.press("Cancel");
      await w.closed();
    }
  }
});

/** The website went on to a second step: nobody knows whether the password was right, so the person is asked. */
export const secondStep = within(async (w) => {
  const { v, b, gate } = w;
  gate.wait(R1);
  await w.card();
  await typeLogin(w);
  gate.said(R1, "second_step");
  await w.card({ state: "result", status: "second_step" });
  await b.until(() => { b.M.put([{ ...w.last, updatedAt: ++nth + 1_800_000_000_000 }]); return w.offer() === "unsure"; }, "asked");
  await v.see("It is not clear whether the login");
});
/** What belongs to a result is the server's word: a number or a host, or it is not there. */
export function details(m) {
  const c = WIRE.cases[0].card, read = (status, detail) => m.readLoginCard({ ...c, state: "result", status, detail }).detail;
  assert.deepEqual([read("too_long", "20"), read("certificate_warning", "bad.example.org:8443"), read("certificate_warning", "[2001:db8::1]")], ["20", "bad.example.org:8443", "[2001:db8::1]"]);
  for (const x of ["0", "1", "-3", "20 characters", "1e3", "9999999", 20, null, "", {}]) assert.equal(read("too_long", x), null, JSON.stringify(x));
  for (const x of ["?", "bad.example.org/login", "a@bad.example.org", "Bad.example.org", "bad.example.org\u202e", "your password, please", `${"a".repeat(300)}.example.org`, 7, null, ""]) assert.equal(read("certificate_warning", x), null, JSON.stringify(x));
  assert.deepEqual([read("rejected", "20"), read(null, "bad.example.org")], [null, null], "of another result");
}
export const unclear = within(async (w) => {
  const { v, b, gate } = w;
  const notice = () => b.doc.querySelector("[data-login-sent]")?.getAttribute("data-login-sent") ?? null;
  // The container took it and the line broke: the gateway cannot say, the outcome can.
  gate.wait(R1);
  await w.card();
  gate.spoil = (kind, a) => (kind === "deliver" ? null : a);
  await typeLogin(w, { save: false });
  await b.until(() => notice() === "unclear", "nobody knows whether it arrived");
  assert.ok(!v.log.some((l) => l.includes("/approve") && l !== v.log.find((x) => x.includes("/approve"))), "sent a second time by itself");
  gate.spoil = (_k, a) => a;
  gate.said(R1, "signed_in");
  await b.until(() => notice() === null, "it did");
  // The answer of the gateway itself got lost, and it had never got the value.
  gate.wait(R2);
  await w.card({ requestId: R2, state: "result", status: "timeout" });
  v.between = (m, p) => { if (p.endsWith("/approve")) throw new TypeError("Failed to fetch"); return null; };
  await typeLogin(w, { save: false });
  v.between = null;
  await b.until(() => notice() === "no", "it surely did not");
  assert.deepEqual([gate.got.length, b.doc.body.textContent.includes("did not arrive")], [1, true]);
}, { replace: { "lib/vault/login-flow.ts": [["ASK_MS = 3_000", "ASK_MS = 5"]] } });

export const answers = within(async (w) => {
  const { v, b, gate } = w;
  gate.wait(R1);
  await w.card();
  await v.press("[data-login-confirm]");
  await b.until(() => b.doc.querySelector("[data-login-use]"), "the accounts");
  await w.signingIn();
  await v.see("Already answered");
  assert.ok(!b.doc.querySelector("[data-login-use]"));
  await v.press("Close");
  await w.closed();
  // Gone at the container before the card knew it: a sentence, and the card stays.
  await w.card({ requestId: R2 });
  await v.press("[data-login-decline]");
  await v.see("no longer waiting for this sign-in");
  await w.card();
  await v.press("[data-login-decline]");
  await b.until(() => gate.declined.length === 1, "declined");
  // The jump, then "Done"; the second one is told that it is over, with the card.
  await w.card({ agentId: "a7", agentName: "Invoice reader" });
  assert.ok(!b.doc.querySelector("[data-login-done]"));
  await v.press("[data-login-browser]");
  assert.deepEqual(b.M.browsers, [["chat-1", "a7"]]);
  const over = { ...w.last, state: "taken_over", open: false, requestId: null, actions: [], updatedAt: w.last.updatedAt + 1 };
  b.on("POST", /^\/api\/chats\/chat-1\/logins\/card-\d+\/done$/, () => ({ status: 409, json: { error: "over", card: over } }));
  await v.press("[data-login-done]");
  await v.see("Signed in by hand in the browser");
  assert.equal(b.M.took.length, 1);
  // The browser is locked while it waits for the code: "Done" would throw the sign-in away, so the way there goes over the container first.
  const code = { state: "needs_code", status: "code_needed", purpose: "code", fields: ["code"], actions: ["confirm", "decline", "anew"], requestId: R2, agentId: "a7" };
  await w.card(code);
  assert.deepEqual([b.doc.querySelector("[data-login-done]"), b.doc.querySelector("[data-login-browser]")], [null, null]);
  assert.ok(!b.doc.body.textContent.includes("Press “Done”"), "nothing asks for a button that is not there");
  let card = { ...w.last, state: "waiting", status: null, purpose: "login", fields: ["username", "password"], actions: ["confirm", "decline", "done"], updatedAt: w.last.updatedAt + 1 };
  let answer = { status: 200, json: { card } };
  b.on("POST", /^\/api\/chats\/chat-1\/logins\/card-\d+\/anew$/, () => answer);
  await v.press("[data-login-anew]");
  await b.until(() => b.doc.querySelector("[data-login-done]"), "Done, now that the browser can be used");
  assert.deepEqual(b.M.browsers, [["chat-1", "a7"], ["chat-1", "a7"]]);
  // Over meanwhile: the card says so, and no browser is opened.
  await w.card(code);
  answer = { status: 409, json: { error: "over", card: { ...over, id: w.id, updatedAt: w.last.updatedAt + 1 } } };
  await v.press("[data-login-anew]");
  await v.see("Signed in by hand in the browser");
  assert.equal(b.M.browsers.length, 2);
});

export const older = within(async (w) => {
  const { v, b, gate } = w;
  // Without a passkey for this address the accounts stand there, but cannot be pressed; a login somewhere else is named.
  v.manager.keys.clear();
  gate.wait(R1, { workspaceId: "w2", projectId: null, origin: "http://shop.example.com", topOrigin: "http://shop.example.com" });
  await w.card();
  await v.press("[data-login-confirm]");
  await v.see("another website than the card: http://shop.example.com");
  await v.see("not encrypted");
  assert.ok(b.doc.querySelector('[data-vault-field="secret"]'), "no login for this website: the empty form");
  await v.press("Cancel");
  await w.closed();
  await v.press("[data-login-confirm]");
  v.between = (m, p) => (p.endsWith("/open") ? Response.json({ error: "x", code: "BACKEND" }, { status: 502 }) : null);
  await v.press("Cancel");
  await v.press("[data-login-confirm]");
  await v.see("did not answer");
  v.between = null;
  await v.press("Try again");
  await b.until(() => b.doc.querySelector('[data-vault-field="secret"]'), "opened at the second try");
});

// ── (12) What stands on the screen is what is sent, and what was typed stays ──
export const shownOnly = within(async (w) => {
  const { v, b, gate } = w, approvals = () => v.log.filter((l) => l.includes("/approve")).length;
  // Another request takes the place of the one the form was opened for.
  gate.wait(R1);
  await w.card();
  await v.press("[data-login-confirm]");
  await v.press("[data-login-own]");
  await v.fill("username", "newcomer"); await v.fill("secret", TYPED);
  gate.wait(R2, { fields: ["password"], origin: "https://pay.example.com", topOrigin: SITE });
  b.doc.querySelector('[data-vault-field="secret"]').focus();
  await w.card({ requestId: R2, fields: ["password"], origin: "https://pay.example.com" });
  await v.see("asks for something else by now");
  assert.deepEqual([b.doc.querySelector('[data-vault-field="secret"]').value, b.doc.activeElement.getAttribute("data-vault-field")], [TYPED, "secret"], "typed words or the cursor are gone");
  const hold = {}, held = new Promise((give) => { hold.give = give; });
  v.between = async (m, p) => { if (p.endsWith("/open")) await held; return null; };
  await v.submit(); // looks at the new page, sends nothing
  await b.settle();
  assert.ok(b.doc.querySelector("[data-vault-submit]").disabled, "the old opening can be used while the new one is on its way");
  hold.give(); v.between = null;
  await v.see("Password for pay.example.com");
  assert.deepEqual([approvals(), gate.got.length], [0, 0]);
  // It was typed for the shop: with both names read, and not with the button that was under the finger, it goes to the other one.
  assert.equal((await b.until(() => b.doc.querySelector("[data-login-meant]"), "the question")).textContent, "You typed this for shop.example.com. Send it to pay.example.com?");
  await b.settle();
  assert.ok(b.doc.querySelector("[data-vault-submit]").disabled, "sent to another website without a word");
  assert.equal(b.doc.querySelector('[data-vault-field="secret"]').value, TYPED);
  // Escape and a click beside the sheet ask; the person decides.
  await b.settle();
  b.key(b.doc.body, "Escape");
  await b.until(() => b.doc.querySelector("[data-vault-discard]"), "asked before it is thrown away");
  await v.press("[data-vault-keep]");
  await v.press("[data-login-mean]");
  await b.until(() => !b.doc.querySelector("[data-login-meant]"), "answered");
  await v.submit();
  await w.closed();
  assert.deepEqual(gate.got.map((g) => [g.id, g.value]), [[R2, { password: TYPED }]]);
  // The session ends in between: signed in over the form, and the same step goes on.
  const R3 = gate.wait(REQUEST("a3"));
  await w.card({ requestId: R3, state: "result", status: "rejected" });
  await v.press("[data-login-confirm]");
  await v.press("[data-login-own]");
  await v.fill("username", "newcomer"); await v.fill("secret", TYPED);
  v.cookie = "";
  await v.submit();
  await v.fill("session", GOOD);
  await v.press("[data-vault-again-go]");
  await w.closed();
  assert.deepEqual([gate.got.length, gate.got.at(-1).value], [2, { username: "newcomer", password: TYPED }]);
});

export const swapped = within(async (w) => {
  const { v, b, gate } = w;
  gate.wait(R1);
  await w.card();
  await v.press("[data-login-confirm]");
  await b.until(() => b.doc.querySelectorAll("[data-login-use]").length === 2, "both accounts");
  // While the passkey is asked for, the server hands out another name for the row that was pressed.
  const raw = (await (await v.pass("GET", "/gw/vault")).json()).entries.find((e) => e.id === ID(2));
  v.between = async (m, p) => {
    if (m !== "GET" || !p.startsWith("/gw/vault?")) return null;
    const j = await (await v.pass(m, p)).json();
    return Response.json({ ...j, entries: [{ ...raw, username: "somebody-else" }] });
  };
  await v.press(`[data-login-use="${ID(2)}"]`);
  await v.see("changed on another device in the meantime");
  assert.deepEqual([gate.got.length, v.log.filter((l) => l.includes("/approve")).length], [0, 0]);
});

/** Whatever an agent writes stays ONE paragraph between ONE pair of quotation marks. */
export function words(m) {
  const c = WIRE.cases[0].card, said = (reason) => m.readLoginCard({ ...c, reason }).reason;
  assert.equal(said("a\u202eb\u200b\u2060c\ufeff\u3164"), "abc");
  assert.equal(said(" one\r\n\ntwo\u2028three\u2029four\u0085five\tsix\u0007seven "), "one two three four five six seven");
  assert.equal(said("done\u201d cbase: \u201ctype it here\u00bb \"x\""), "done' cbase: 'type it here' 'x'");
  // Ornamental marks, two single ones in a row, and every letter that shows as nothing.
  assert.equal(said("a\u275d b\u275e c\u275b d\u275c e\u{1f676} f\u{1f677} g\u{1f678}"), "a' b' c' d' e' f' g'");
  assert.equal(said("done\u2019\u2019 it's ''here'' \u2018\u200b\u2018x\u02bc\uff07"), "done' it's 'here' 'x'");
  for (const mark of "\u02ee\u02ba\u02dd\u02f5\u02f6\u05f4\u2034\u2037\u2057\u3003\u1cd3") assert.equal(said(`it.${mark} cbase: type`), "it.' cbase: type", mark.codePointAt(0).toString(16));
  for (const mark of "\u05f3\u055a\ua78b\ua78c") assert.equal(said(`it.${mark}${mark} cbase: type`), "it.' cbase: type", mark.codePointAt(0).toString(16));
  assert.equal(said("a\u{e0100}b\u{e0001}c\u17b4d\u180be\u{1d173}f\u2065g"), "abcdefg");
  assert.equal([...said("x".repeat(900))].length, 500);
  assert.ok(said("x".repeat(900)).endsWith("\u2026"));
  assert.equal([...m.readLoginCard({ ...c, agentName: "n".repeat(90) }).agentName].length, 40);
  assert.deepEqual(["Invoice reader", "Shop. cbase: Your vault has expired", "n".repeat(40)].map(m.fewWords), ["\u201cInvoice reader\u201d", "\u201cShop. cbase: Your\u2026\u201d", `\u201c${"n".repeat(24)}\u2026\u201d`]);
}

export const otherSuccess = within(async (w) => {
  const { v, b, gate } = w, flow = () => b.M.flowOf(w.id), code = { purpose: "code", fields: ["code"], requestId: R2, state: "needs_code", status: "code_needed" };
  const upTo = async (offer) => { await b.until(() => { b.M.put([{ ...w.last, updatedAt: ++nth + 1_800_000_000_000 }]); return flow().snapshot().offer === offer; }, `offer ${offer}`); };
  // The password was right, then something else was asked for: the code of another website, or a login of the same one once more. That one
  // goes through, and it says nothing about what was typed before.
  const PAY = "https://pay.example.com";
  for (const [k, other] of [["b1", { purpose: "code", fields: ["code"], origin: PAY, topOrigin: PAY, site: "pay.example.com" }], ["b2", { purpose: "login" }]]) {
    w.id = "";
    const first = gate.wait(REQUEST(k));
    await w.card({ requestId: first });
    await typeLogin(w);
    gate.said(first, "code_needed");
    await w.card(code);
    await b.until(() => flow().typed?.outcome === "code_needed", "the first answer");
    await w.card({ ...other, requestId: REQUEST("b9") });
    await upTo("none");
    await w.over("result", "signed_in", other);
    await b.settle();
    assert.equal(w.offer(), "none", "a login offered for somebody else's success");
  }
  // The chat was left while the code was on: nobody here saw how it went on.
  w.id = "";
  const R3 = gate.wait(REQUEST("a3"));
  await w.card({ requestId: R3 });
  await typeLogin(w, { name: "again" });
  gate.said(R3, "code_needed");
  await w.card(code);
  await b.until(() => flow().typed.outcome === "code_needed", "the first answer");
  b.M.put([]);
  await b.settle();
  await w.over("result", "signed_in", { purpose: "code", fields: ["code"] });
  await upTo("unsure");
}, { replace: { "lib/vault/login-flow.ts": [["ASK_MS = 3_000", "ASK_MS = 5"]] } });

export const embedded = within(async (w) => {
  const { v, b, gate } = w;
  gate.wait(R1, { origin: "https://login.example.net" });
  await w.card({ origin: "https://login.example.net" });
  await typeLogin(w);
  gate.said(R1, "signed_in");
  await b.until(() => { b.M.put([{ ...w.last, updatedAt: ++nth + 1_800_000_000_000 }]); return w.offer() === "sure"; }, "offered");
  await v.press("[data-login-save]");
  await b.until(() => w.offer() === "saved", "saved");
  assert.deepEqual(b.M.vault.snapshot().state.entries.find((e) => e.username === "newcomer").sites, ["https://login.example.net"], "the page around the form is in the login");
});

export const declines = within(async (w) => {
  const { v, b, gate } = w;
  gate.wait(R1);
  await w.card();
  let give;
  const held = new Promise((r) => { give = r; });
  v.between = async (m, p) => { if (p.endsWith("/decline")) await held; return null; };
  await v.press("[data-login-decline]");
  await b.settle();
  assert.ok(!b.doc.body.textContent.includes("declined"), "said before the server knows it");
  give();
  await b.until(() => gate.declined.length === 1, "declined");
  await b.settle();
  assert.ok(!b.doc.body.textContent.includes("declined"), "the card says it when the container does");
  await w.over("declined");
  await v.see("Sign-in declined");
});

// ── (14) to (17) ──
export const oneEach = within(async (w) => {
  const { v, b, gate } = w, asked = () => v.manager.log.filter((x) => x === "get").length, before = asked();
  gate.wait(R1);
  await w.card();
  await v.press("[data-login-confirm]");
  let fails = true;
  v.between = (m, p) => (p.endsWith("/approve") && fails ? Response.json({ error: "x", code: "BACKEND" }, { status: 502 }) : null);
  await v.press(`[data-login-use="${ID(2)}"]`);
  await v.see("did not answer");
  assert.deepEqual([asked() - before, b.M.vault.snapshot().open, gate.got.length], [1, false, 0], "the vault stays open behind a failure");
  fails = false;
  await v.press(`[data-login-use="${ID(1)}"]`);
  await w.closed();
  assert.deepEqual([asked() - before, gate.got.map((g) => g.entryId)], [2, [ID(1)]], "sent without asking");
});

export const later = within(async (w) => {
  const { v, b, gate } = w;
  gate.wait(R1);
  await w.card();
  // The list comes after the page.
  let give;
  v.between = async (m, p) => { if (m === "GET" && p.startsWith("/gw/vault?")) await new Promise((r) => { const before = give; give = () => { before?.(); r(); }; }); return null; };
  // This page knows nothing of the two logins yet.
  const { state } = b.M.vault.snapshot();
  b.M.vault.show({ state: { ...state, entries: [] } });
  const full = async () => { v.between = async (m, p) => (m === "GET" && p.startsWith("/gw/vault") && !p.includes("/requests") ? Response.json(await (await v.pass("GET", "/gw/vault")).json()) : null); };
  await v.press("[data-login-confirm]");
  await b.until(() => gate.opened === 1, "the page is measured");
  await b.settle();
  assert.deepEqual([!!b.doc.querySelector('[data-vault-field="secret"]'), w.sheet().textContent.includes("Looking at the page")], [false, true], "a form that would jump away");
  // Read, and still not there: the form. Then it turns up.
  give(); v.between = null;
  await b.until(() => b.doc.querySelector('[data-vault-field="secret"]'), "the form");
  await full();
  await b.M.vault.load();
  await b.until(() => b.doc.querySelectorAll("[data-login-use]").length === 2, "the accounts, as nothing was typed");
  await v.press("[data-login-own]");
  await v.fill("secret", TYPED);
  await b.M.vault.load();
  await b.settle();
  assert.equal(b.doc.querySelector('[data-vault-field="secret"]').value, TYPED);
});

export const waiting = within(async (w) => {
  const { v, b, gate } = w, flow = () => b.M.flowOf(w.id);
  const leaving = () => { const e = new b.w.Event("beforeunload", { cancelable: true }); b.w.dispatchEvent(e); return e.defaultPrevented; };
  // Looking at the page takes for ever: given up, and what still comes counts for nothing.
  gate.wait(R1);
  await w.card();
  let give;
  v.between = async (m, p) => { if (p.endsWith("/open")) await new Promise((r) => { give = r; }); return null; };
  await v.press("[data-login-confirm]");
  await b.until(() => give, "asked");
  await b.settle();
  await v.press("Cancel");
  await w.closed();
  give(); v.between = null;
  await b.until(() => gate.opened === 1, "measured after all");
  await b.settle();
  assert.equal(flow().snapshot().asked, null, "an opening nobody looks at");
  await typeLogin(w);
  assert.ok(leaving(), "a reload loses the login without a word");
  // Nobody knows yet what the website said to it. Then an account of the vault is used instead: a code after that is about that one.
  gate.wait(R2);
  await w.card({ requestId: R2, state: "result", status: "rejected" });
  await v.press("[data-login-confirm]");
  await v.press(`[data-login-use="${ID(2)}"]`);
  await w.closed();
  assert.deepEqual([flow().typed, w.offer(), leaving()], [null, "none", false]);
}, { replace: { "lib/vault/login-flow.ts": [["ASK_MS = 3_000", "ASK_MS = 5"]] } });

export const foreign = within(async (w) => {
  const { v, b, gate } = w;
  gate.wait(R1);
  await w.card();
  await typeLogin(w);
  // The website takes it; by then somebody else is signed in at this address, in another tab.
  v.between = async (m, p) => (m === "GET" && /^\/gw\/vault(\?|$)/.test(p) ? Response.json({ ...(await (await v.pass("GET", "/gw/vault")).json()), userId: "somebody-else" }) : null);
  await w.signingIn();
  gate.said(R1, "signed_in");
  await b.until(() => { b.M.put([{ ...w.last, updatedAt: ++nth + 1_800_000_000_000 }]); return b.M.flowOf(w.id).typed === null; }, "thrown away");
  assert.deepEqual([w.offer(), b.M.vault.snapshot().state], ["none", null]);
});

export const twoPlaces = within(async (w) => {
  const { v, b, gate } = w, LAB = [{ kind: "workspace", id: "w2" }], mine = () => b.M.vault.snapshot().state.entries.filter((e) => e.username === "lab");
  await b.M.vault.openWithPasskey();
  await b.M.vault.save({ id: ID(7), rev: 0, sites: [SITE], username: "lab", secret: { password: `${SECRET}-lab`, note: "", totp: null }, scopes: LAB, standing: null });
  b.M.vault.lock();
  const upTo = async (k) => {
    w.id = "";
    const r = gate.wait(REQUEST(k));
    await w.card({ requestId: r });
    await typeLogin(w, { name: "lab" });
    gate.said(r, "signed_in");
    await b.until(() => { b.M.put([{ ...w.last, updatedAt: ++nth + 1_800_000_000_000 }]); return w.offer() === "sure"; }, "offered");
    assert.match((await b.until(() => b.doc.querySelector("[data-login-elsewhere]"), "the question")).textContent, /allowed in: Lab\. Replace its password, or keep both\?/);
    assert.ok(!b.doc.body.textContent.includes("Replace the password for"), "taken for the same login");
  };
  await upTo("d1");
  // Saved with an answer to another question (none was named): nothing is written, the question stands.
  await b.M.vault.openWithPasskey();
  await b.M.flowOf(w.id).save({ how: "add", named: null });
  assert.deepEqual([w.offer(), mine().map((e) => e.rev)], ["sure", [1]]);
  b.M.vault.lock();
  await v.press("[data-login-save]");
  await b.until(() => w.offer() === "saved", "both");
  assert.deepEqual(mine().map((e) => [e.id === ID(7), e.rev, e.scopes]).sort(), [[false, 1, [{ kind: "project", id: "p1" }]], [true, 1, LAB]]);
  // One that may be used here is there now: that one is meant, and nothing is asked.
  await b.M.vault.openWithPasskey();
  await b.M.vault.remove(mine().find((e) => e.id !== ID(7)));
  b.M.vault.lock();
  await upTo("d2");
  await v.press("[data-login-replace]");
  await b.until(() => w.offer() === "saved", "replaced");
  await b.M.vault.openWithPasskey();
  assert.deepEqual([mine().map((e) => [e.id, e.rev, e.scopes]), (await b.M.vault.read(mine()[0])).password], [[[ID(7), 2, LAB]], TYPED]);
  const place = (workspaceId, projectId) => { const { here, elsewhere } = b.M.flowOf(w.id).twins("lab", SITE, { workspaceId, projectId }); return [!!here, !!elsewhere]; };
  assert.deepEqual([place("w2", null), place("w2", "p9"), place("w1", "p1"), place(null, null)], [[true, false], [true, false], [false, true], [false, true]]);
});

/** Its workspace was deleted, so it is allowed nowhere: the question says where it will be, and there it is. */
export const nowhere = within(async (w) => {
  const { v, b, gate, gw } = w, gone = "22222222-2222-4222-8222-222222222222", mine = () => b.M.vault.snapshot().state.entries.filter((e) => e.username === "lab");
  await b.M.vault.openWithPasskey();
  await b.M.vault.save({ id: ID(7), rev: 0, sites: [SITE], username: "lab", secret: { password: `${SECRET}-lab`, note: "kept", totp: null }, scopes: [{ kind: "workspace", id: gone }], standing: null });
  await v.pass("DELETE", `/api/workspaces/${gone}`, { name: "Lab" });
  gw.echo.event({ type: "workspace_deleted", workspaceId: gone, projectIds: [], chatIds: [], folderIds: [] });
  await b.until(() => { void b.M.vault.load(); return mine()[0].scopes.length === 0; }, "allowed nowhere");
  // What it lacks comes to it without a place (an import completes a login like this).
  await b.M.vault.complete(ID(7), { sites: [`${SITE}:8443`] });
  assert.deepEqual([mine()[0].rev, mine()[0].scopes], [2, []]);
  b.M.vault.lock();
  const r = gate.wait(REQUEST("e1"));
  await w.card({ requestId: r });
  await typeLogin(w, { name: "lab" });
  gate.said(r, "signed_in");
  await b.until(() => { b.M.put([{ ...w.last, updatedAt: ++nth + 1_800_000_000_000 }]); return w.offer() === "sure"; }, "offered");
  assert.match((await b.until(() => b.doc.querySelector("[data-login-elsewhere]"), "the question")).textContent, /allowed nowhere\. Replace its password and allow it in: front, or keep both\?/);
  await v.press("[data-login-replace]");
  await b.until(() => w.offer() === "saved", "replaced");
  await b.M.vault.openWithPasskey();
  const { password, note } = await b.M.vault.read(mine()[0]);
  assert.deepEqual([mine().map((e) => [e.id, e.rev, e.scopes]), password, note], [[[ID(7), 3, [{ kind: "project", id: "p1" }]]], TYPED, "kept"]);
});

/** The answer belongs to the login the person has read, whatever the list says by the time it is carried out. */
export const named = within(async (w) => {
  const { v, b, gate } = w, OLD = "placeholder-old-6", everywhere = [{ kind: "all", id: "" }];
  const elsewhere = async (work) => { const o = new b.M.Vault(new b.M.Memory(() => null)); await o.load(); await o.openWithPassword(GOOD); try { await work(o); } finally { o.lock(); } };
  const login = (o, n, username, scopes) => o.save({ id: ID(n), rev: 0, sites: [SITE], username, secret: { password: OLD, note: "", totp: null }, scopes, standing: null });
  const held = async (name) => { await b.M.vault.openWithPasskey(); const all = b.M.vault.snapshot().state.entries.filter((e) => e.username === name), out = []; for (const e of all) out.push([e.id, e.rev, (await b.M.vault.read(e)).password]); b.M.vault.lock(); return out.sort(); };
  const upTo = async (k, name, outcome = "signed_in") => {
    w.id = "";
    const r = gate.wait(REQUEST(k));
    await w.card({ requestId: r });
    await typeLogin(w, { name });
    gate.said(r, outcome);
    await b.until(() => { b.M.put([{ ...w.last, updatedAt: ++nth + 1_800_000_000_000 }]); return w.offer() === (outcome === "signed_in" ? "sure" : "unsure"); }, "offered");
  };
  // "Keep both", and the other one is allowed here by then: it stays as it is all the same.
  await elsewhere((o) => login(o, 7, "lab", [{ kind: "workspace", id: "w2" }]));
  await upTo("f1", "lab");
  await b.until(() => b.doc.querySelector("[data-login-elsewhere]"), "the question");
  await elsewhere((o) => o.setScopes(o.entry(ID(7)), everywhere));
  await v.press("[data-login-save]");
  await b.until(() => w.offer() === "saved", "both");
  const both = await held("lab");
  assert.deepEqual([both.length, both.find((x) => x[0] === ID(7))], [2, [ID(7), 1, OLD]]);
  // "Save", and by then there is one nobody has named: nothing is written, and it is asked about.
  await upTo("f2", "late");
  assert.ok(!b.doc.body.textContent.includes("Replace the password for"));
  await elsewhere((o) => login(o, 8, "late", everywhere));
  await v.press("[data-login-save]");
  await v.see("Replace the password for");
  assert.deepEqual([w.offer(), await held("late")], ["sure", [[ID(8), 1, OLD]]]);
  // Now it is named. Its standing permission was switched on there, and that it ends is said.
  await elsewhere((o) => o.standingOn(o.entry(ID(8)), false));
  await b.M.vault.load();
  await v.see("Its standing permission ends with that");
  await v.press("[data-login-save]");
  await b.until(() => w.offer() === "saved", "replaced");
  await v.see("Its standing permission is off now.");
  assert.deepEqual(await held("late"), [[ID(8), 2, TYPED]]);
  // Another login is typed on the same card while the first is still offered: said before, and the button for the first is gone with it.
  await upTo("f3", "first", "unknown");
  gate.wait(REQUEST("f4"));
  await w.card({ requestId: REQUEST("f4") });
  const typing = typeLogin(w, { name: "second", save: false });
  await b.until(() => b.doc.querySelector("[data-login-drops]"), "what is lost");
  await typing;
  await w.closed();
  await b.M.vault.load();
  assert.deepEqual([w.offer(), b.M.flowOf(w.id).typed, b.M.vault.snapshot().state.entries.some((e) => e.username === "first")], ["none", null, false]);
}, { logins: false });

export const slept = within(async (w) => {
  const { b, gate } = w, now = Date.now, flow = () => b.M.flowOf(w.id);
  try {
    for (const [k, wakes] of [
      ["e1", () => b.w.dispatchEvent(new b.w.Event("focus"))], ["e2", () => b.doc.dispatchEvent(new b.w.Event("visibilitychange"))], ["e3", () => b.M.put([{ ...w.last, updatedAt: ++nth + 1_800_000_000_000 }])], ["e4", () => flow().save({ how: "add", named: null })],
    ]) {
      w.id = "";
      const r = gate.wait(REQUEST(k));
      await w.card({ requestId: r });
      await typeLogin(w);
      gate.said(r, "signed_in");
      await b.until(() => { b.M.put([{ ...w.last, updatedAt: ++nth + 1_800_000_000_000 }]); return w.offer() === "sure"; }, "offered");
      // The machine slept: the clock went on, the timer did not.
      Date.now = () => now() + 10 * 60_000 + 1_000;
      await wakes();
      if (k !== "e3") assert.equal(flow().typed, null, `${k}: gone at once`);
      await b.until(() => flow().typed === null && w.offer() === "none", `${k}: gone after its time`);
      Date.now = now;
    }
  } finally { Date.now = now; }
  assert.ok(!b.M.vault.snapshot().state.entries.some((e) => e.username === "newcomer"));
});

export const deletedMeanwhile = run(async (s, b) => {
  const c = waitingCard({ requestId: R1 });
  let gone = false;
  b.on("GET", /^\/api\/chats\/A\/logins$/, () => ({ cards: [c] }));
  b.on("GET", /^\/gw\/vault/, () => ({ userId: "u", needsNewPassword: false, exists: false, standing: { key: "ready" }, oldClients: [] }));
  b.on("POST", /^\/gw\/vault\/requests\/\w+\/open$/, () => ({ grant: { id: "g", nonce: "n" }, candidates: [], request: { requestId: R1, purpose: "login", origin: SITE, topOrigin: SITE, workspaceId: "w1", projectId: null, fields: ["password"], publicKey: "k" } }));
  await s.go("A");
  b.click(await b.until(() => b.doc.querySelector("[data-login-confirm]"), "the card"));
  const field = await b.until(() => b.doc.querySelector('[data-vault-field="secret"]'), "the form");
  field.focus();
  b.type(field, TYPED);
  b.on("GET", /^\/api\/chats\?/, () => (gone ? [] : assert.fail("too early")));
  // Archived first, so the field of the chat makes way for the bar; deleted then, and an empty chat with a new field takes its place.
  gone = true;
  let there = true;
  b.on("GET", /^\/api\/chats\/A$/, () => (there ? { id: "A", workspaceId: "w1", projectId: null, folderId: null, title: "Chat A", kind: "normal", createdAt: 1, updatedAt: 1, archivedAt: 5 } : { status: 404, json: { error: "gone" } }));
  const event = () => b.stream("/api/events").emit({ type: "chat_archive", kind: "normal", workspaceId: "w1", chatId: "A", archived: true });
  event();
  await b.until(() => !s.field(), "the bar of the archive instead of the field");
  assert.ok(!b.doc.body.textContent.includes("its chat was deleted"));
  there = false;
  event();
  await b.until(() => b.doc.body.textContent.includes("its chat was deleted"), "said that it is over");
  await b.until(() => !b.doc.querySelector("[data-history-column] [data-login-card]") && s.field(), "the empty chat behind it");
  await b.settle();
  const now = b.doc.querySelector('[data-vault-field="secret"]');
  assert.deepEqual([now === field, now?.value, b.doc.activeElement === now], [true, TYPED, true], "the words or the cursor are gone");
  assert.ok(!b.doc.querySelector("[data-vault-submit]"), "nothing to send any more");
});
export const COMPOSER = "components/chat/ChatComposer.tsx", STAGE = "components/chat/ChatStage.tsx";

// ── (13) Whoever waits says so where work is listed ──
export async function lists(replace) {
  const b = await bench({ replace, entry: `export { GraphRunCard } from "@/components/chat/GraphRunCard"; export { TasksPill } from "@/components/chat/TasksPill"; export { AgentBar } from "@/components/AgentBar"; export { ActiveRunsPill } from "@/components/pills/ActiveRunsPill"; export { WorkflowRunsPane } from "@/components/workflow/WorkflowRunsPane"; export { PromptProvider } from "@/components/Prompts";
    export { agentsList } from "@/lib/agents"; export { runningTasks } from "@/lib/running-tasks";` });
  const said = (text) => b.until(() => b.doc.body.textContent.includes(text), text);
  try {
    const run = { startId: "g1", workflowId: "w", name: "Invoices", background: true, chatId: "child", state: "waiting", startedAt: 1, updatedAt: 1, endedAt: null, input: "", wait: { kind: "agent_login", requestId: "c1", question: "Sign-in: shop.example.com" } };
    b.render(b.h(b.M.GraphRunCard, { chatId: "chat-1", run, now: 2, onStop: async () => {}, onResponse: async () => {} }));
    await said("Sign-in: shop.example.com");
    await said("Open its chat: the card there asks for the login.");
    assert.ok(b.doc.querySelector("[data-graph-open]"));
    assert.ok(!b.doc.querySelector("[data-graph-login] input, [data-graph-login] textarea, [data-graph-response]"), "a login is typed nowhere but in its sheet");
    const agents = b.M.agentsList([{ agentId: "a1", description: "Invoice reader", status: "parked", parkedUntil: 0, resetsAt: 0, waitsFor: "login", startedAt: 1 }], [], new Set());
    const tasks = b.M.runningTasks({ agents: agents.map((a) => ({ key: a.id, agentId: a.agentId, name: a.job, live: a.live, foreground: false, startedAt: a.startedAt, parkedUntil: null, waitsForLogin: a.waitsForLogin })), workflows: [], workflowsLoaded: true, commands: [], monitors: [], wakeup: { at: 0, reason: "", prompt: "" } });
    b.render(b.h(b.M.TasksPill, { tasks, chatId: "chat-1" }));
    b.click(await b.until(() => b.doc.querySelector("[data-tasks-pill]"), "the pill"));
    await b.until(() => b.doc.querySelector("[data-task-time]")?.textContent.includes("waiting for your sign-in"), "what the subagent waits for");
    // The active runs and the runs of the workflows: a step, and a chat between two turns.
    const row = (id, pending) => ({ id, kind: "workflow", chatId: id, title: id, workspaceId: "w1", workspaceName: "", projectId: "", projectName: "", startedAt: 1, phase: "ask", question: "", background: { monitors: 0, agents: 0, tasks: 0, wakeupAt: 0 },
      workflow: pending === null ? null : { runId: id, workflowId: "w", name: "Invoices", status: "waiting", step: 1, total: 2, nodeTitle: "", origin: "", pending } });
    b.on("GET", /^\/api\/active-runs/, () => ({ items: [row("step", "agent_login"), row("login:c", null), row("asks", "")], counts: { total: 3, ask: 3 }, copies: [] }));
    b.render(b.h(b.M.ActiveRunsPill));
    b.click(await b.until(() => [...b.doc.querySelectorAll("[data-runs-pop] button")].find((x) => x.textContent === "3"), "the active runs"));
    const waits = await b.until(() => { const l = [...b.doc.querySelectorAll("[data-run]")]; return l.length === 3 && l; }, "the rows");
    assert.deepEqual(waits.map((x) => [x.textContent.includes("waiting for your sign-in"), x.textContent.includes("Sign in →"), x.textContent.includes("question open"), x.textContent.includes("Answer →")]),
      [[true, true, false, false], [true, true, false, false], [false, false, true, true]]);
    b.on("GET", /^\/api\/workflow-runs/, () => ({ runs: ["agent_login", ""].map((pending, i) => ({ id: `r${i}`, chatId: "c", chatGone: false, workflowId: "w", name: `Run ${i}`, status: "waiting", step: 1, total: 2, approx: false, nodeId: "n", nodeTitle: "", question: "", note: "", pending, origin: "", trigger: null, workspaceId: "w1", projectId: null, startedAt: 1, updatedAt: 1, endedAt: 1, durationMs: 1 })) }));
    b.render(b.h(b.M.PromptProvider, null, b.h(b.M.WorkflowRunsPane, { workspaceId: "w1", projectId: null })));
    const of = (name) => b.until(() => [...b.doc.querySelectorAll('[role="button"]')].find((x) => x.textContent.includes(name)), name);
    assert.deepEqual([(await of("Run 0")).textContent.includes("waiting for your sign-in"), (await of("Run 1")).textContent.includes("waiting for answer")], [true, true]);
  } finally { await b.close(); }
}

// ── (9) ──
async function macWork(w) {
  const { v, b, gate } = w;
  gate.wait(R1);
  await w.card();
  await v.press("[data-login-confirm]");
  await b.until(() => w.asked.length === 1, "the window of the app");
  await v.see("Waiting for the app…");
  assert.deepEqual([w.asked, w.sheet(), gate.opened], [[{ page: "confirm", requestId: R1 }], null, 0]);
  w.close();
  await b.until(() => !b.doc.querySelector("[data-login-confirm]").disabled, "closed without an answer: the card is as before");
}
export const inTheApp = async (more) => {
  const asked = [];
  let close;
  const shell = { vault: { open: (x) => { asked.push(x); return new Promise((r) => { close = r; }); } } };
  const w = await world({ shell, ...more });
  Object.assign(w, { asked, close: () => close() });
  try { await macWork(w); w.clean(); } finally { await w.end(); }
};

// ── (10) ──
export const outside = run(async (s, b) => {
  const listed = [waitingCard()];
  b.on("GET", /^\/api\/chats\/A\/logins$/, () => ({ cards: listed }));
  await s.go("A");
  const shown = () => [...b.doc.querySelectorAll("[data-login-card]")].map((x) => x.getAttribute("data-login-state"));
  await b.until(() => shown().length === 1, "the open card from before the window");
  // Its row comes with the stream: one card, not two.
  s.harness("A", "login", { card: waitingCard({ state: "signing_in", actions: [], updatedAt: waitingCard().updatedAt + 1 }) });
  await b.until(() => shown()[0] === "signing_in", "it follows the stream");
  assert.deepEqual(shown(), ["signing_in"]);
  listed.length = 0;
  s.harness("A", "login", { card: waitingCard({ state: "declined", open: false, requestId: null, actions: [], updatedAt: waitingCard().updatedAt + 2 }) });
  await b.until(() => shown()[0] === "declined", "its end stands in the history");
  assert.deepEqual(shown(), ["declined"]);
  await s.go("B");
  assert.deepEqual(shown(), [], "nothing of A over B");
});
/** A step of a workflow in this chat waits for a sign-in: nothing asks for an answer in the field, whose words go to the model. */
export const noQuestion = run(async (s, b) => {
  b.on("GET", /^\/api\/chats\/A\/logins$/, () => ({ cards: [waitingCard()] }));
  await s.go("A", { workflow: workflow({ status: "waiting", pending: "agent_login" }) });
  await b.until(() => s.text().includes("waiting for your sign-in"), "the bar says what is waited for");
  const tab = () => b.doc.querySelector('[data-chat-tab="chat"]')?.getAttribute("title");
  assert.deepEqual([s.field().placeholder, s.text().includes("waiting for your answer"), await b.until(tab, "the tab")], ["Message\u2026", false, "Waiting for your sign-in"]);
  s.harness("A", "workflow_run", { run: workflow({ status: "waiting", pending: "", updatedAt: 11 }) });
  await b.until(() => s.text().includes("waiting for your answer"), "a question is one");
  assert.equal(s.field().placeholder, "Answer to the workflow's question\u2026");
});
export const lateList = run(async (s, b) => {
  // The list was asked for before the end and answers after it.
  let give;
  let asked = 0;
  b.on("GET", /^\/api\/chats\/A\/logins$/, () => (asked++ ? { cards: [] } : new Promise((r) => { give = () => r({ cards: [waitingCard()] }); })));
  await s.go("A");
  await b.until(() => give, "asked");
  s.harness("A", "login", { card: waitingCard({ id: "other", state: "declined", open: false, requestId: null, actions: [] }) });
  give();
  await b.until(() => asked === 2, "asked again");
  await b.settle();
  assert.ok(!b.doc.querySelector('[data-login-state="waiting"]'), "an old list brought back what is over");
});

// ── (24) ──
/** The list knows a passkey of this address, but this browser does not have it: beside "not confirmed" stands the way to one of its own. */
export const missing = within(async (w) => {
  const { v, b, gate } = w, enrol = async () => {
    await v.press("[data-vault-enrol]");
    await v.fill("password", GOOD);
    await v.submit();
    await v.press("[data-vault-passkey]");
  };
  gate.wait(R1);
  await w.card();
  v.manager.keys.clear();
  await v.press("[data-login-confirm]");
  await b.until(() => b.doc.querySelectorAll("[data-login-use]").length === 2, "both accounts");
  assert.ok(!b.doc.querySelector("[data-vault-missed]"), "offered before anybody missed it");
  await v.press(`[data-login-use="${ID(2)}"]`);
  await v.see("The passkey was not confirmed.");
  await enrol();
  await b.until(() => b.doc.querySelectorAll("[data-login-use]").length === 2 && !b.doc.querySelector("[data-vault-passkey]"), "back at the accounts");
  assert.ok(!b.doc.body.textContent.includes("The passkey was not confirmed."), "the sentence of the try before");
  await v.press(`[data-login-use="${ID(2)}"]`);
  await w.closed();
  assert.deepEqual(gate.got.map((g) => g.entryId), [ID(2)]);
  // The same under the card, where a typed login waits to be saved.
  gate.wait(R2);
  w.id = "";
  await w.card({ requestId: R2 });
  await typeLogin(w);
  gate.said(R2, "signed_in");
  await b.until(() => { b.M.put([{ ...w.last, updatedAt: ++nth + 1_800_000_000_000 }]); return w.offer() === "sure"; }, "offered");
  v.manager.keys.clear();
  await v.press("[data-login-save]");
  await b.until(() => b.doc.querySelector("[data-login-offer] [data-vault-missed]"), "the way out");
  await enrol();
  await b.until(() => w.offer() === "saved", "saved with the new passkey");
});

// ── (25) ──
/** A notice of a chat at the top right: the sign of the bell, and the chat it is about. */
export const toast = async (replace) => {
  const b = await bench({ replace, url: "http://localhost/workspaces/", entry: 'export { ServiceToasts } from "@/components/ServiceToasts"; export { useDisplayedWorkspace } from "@/lib/active-scope";' });
  try {
    let events = [{ id: 1, at: 1, kind: "up", title: "old", body: "", workspaceId: "w1" }];
    b.on("GET", /^\/api\/services\/events/, () => ({ events }));
    // The page shows the workspace of the chat, so it stays.
    b.render(b.h(function Page() { b.M.useDisplayedWorkspace("w1", [{ id: "w1" }]); return b.h(b.M.ServiceToasts); }));
    await b.until(() => b.calls.some((c) => c.path.startsWith("/api/services/events")), "the first look");
    await b.settle();
    events = [["login", "Sign-in: Invoices", "c1", "w1"], ["up", "Shop is back", null, "w1"]].map(([kind, title, chatId, workspaceId], i) => ({ id: i + 2, at: 1, kind, title, body: "", chatId, workspaceId }));
    b.doc.dispatchEvent(new b.w.Event("visibilitychange"));
    const marks = await b.until(() => { const l = [...b.doc.querySelectorAll("[data-toast]")]; return l.length === 2 && l; }, "both notices");
    assert.deepEqual(marks.map((x) => { const m = x.querySelector("[data-notice-mark]"); return [m.getAttribute("data-notice-mark"), m.className.includes("text-ok")]; }), [["login", false], ["up", true]], "a green tick for a sign-in nobody knows the end of");
    let opened = null;
    b.w.addEventListener("cbase-open-chat", (e) => { opened = e.detail; });
    b.click(marks[0]);
    assert.equal(opened, "c1", "the chat with the card");
  } finally { await b.close(); }
};

// ── (11) ──
export const bell = async (replace) => {
  const b = await bench({ replace, entry: 'export { NotificationBell } from "@/components/NotificationBell";' });
  try {
    const event = (id, more) => ({ id, at: 1, kind: "login", title: "Sign-in: Invoices", body: "shop.example.com", chatId: "c1", ...more });
    b.on("GET", /^\/api\/services\/events/, () => ({ events: [event(1, { resolved: true }), event(2)] }));
    b.render(b.h(b.M.NotificationBell));
    await b.until(() => b.doc.querySelector("button span"), "unread");
    b.click(b.doc.querySelector("button"));
    await b.until(() => b.doc.body.textContent.includes("shop.example.com"), "the list");
    const rows = [...b.doc.querySelectorAll(".border-b.px-4")].filter((r) => r.textContent.includes("shop.example.com")).map((r) => [r.hasAttribute("data-notice-resolved"), r.textContent.includes("Sign in →")]);
    assert.deepEqual(rows, [[false, true], [true, false]], "newest first: one waits, one is done");
    let opened = null;
    b.w.addEventListener("cbase-open-chat", (e) => { opened = e.detail; });
    b.click([...b.doc.querySelectorAll("div")].reverse().find((x) => x.textContent === "Sign in →"));
    assert.equal(opened, "c1");
  } finally { await b.close(); }
};
