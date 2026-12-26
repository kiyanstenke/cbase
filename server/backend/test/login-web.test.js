// The sign-in card of the web client (web/src/components/LoginCard.tsx) with nothing between it and the backend but the real gateway: an
// agent of the agent harness asks through the real MCP tool, the mounted card reads the real rows and routes, a person presses. Played are
// the browser half, the CLI and docker (login-gateway.test.js does the same with a made-up device).
//   (1) typed into the empty form: the browser half gets exactly that, the agent is woken, no route of the backend ever carried it, and
//       "Save" puts it into the vault
//   (2) the next time the vault has it: pressed, confirmed with the passkey
//   (3) "Done" and "Decline": the card says so from the backend's own answer
//
// Sabotages, seen red: the card's `done` path without "/done" ⇒ (3); cardOf with a host for `origin` ⇒ (1), the reader draws no such card (waits until the brake); without `forgetTyped` a
// red (1) ends only ten minutes later.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { prepareSetup } from "../../gateway/gateway-harness.mjs";
import { vaultUi } from "../../../web/test/fixtures/vault-ui.mjs";
import * as store from "../electron/server/store.js";
import { fakeClaude, withAgentsServer } from "./agent-harness.mjs";
import { form, standIn, withLogin } from "./login-harness.mjs";

const PASSWORD = "anchor velvet cactus orbit tulip", TYPED = "placeholder-typed-2", SHOP = "https://shop.example.com";
const claude = fakeClaude({ main: `
  fs.appendFileSync(path.join(LOCATION, "inputs"), JSON.stringify(text) + "\\n");
  let word = "read";
  if (text.startsWith("sign in")) word = textOf(await mcpCall("cbase_login", { reason: "to read the invoice" }));
  finished();
  say({ type: "result", result: word, session_id: "main-session" });` });
// The history as the chat keeps it: rows of role `login`, the latest state of a card in its first place.
const PAGE = `import { useSyncExternalStore as useStore } from "react"; import { LoginCard, LoginCards } from "@/components/LoginCard"; import { laterCard, readLoginCard } from "@/lib/login-card"; import { flowOf } from "@/lib/vault/login-flow";
  const box = { cards: [], f: () => {} };
  export const row = (raw) => { const c = readLoginCard(typeof raw === "string" ? JSON.parse(raw) : raw); if (!c) return; const i = box.cards.findIndex((x) => x.id === c.id); box.cards = i < 0 ? [...box.cards, c] : box.cards.map((x) => (x.id === c.id ? laterCard(x, c) : x)); box.f(); };
  export const forgetTyped = () => { for (const c of box.cards) flowOf(c.id).discard(); };
  const host = { take: row, showBrowser: () => {} };
  export function Cards() { const cards = useStore((f) => { box.f = f; return () => {}; }, () => box.cards); return <LoginCards host={host} cards={cards} gone={() => false}>{cards.map((c) => <LoginCard key={c.id} card={c} />)}</LoginCards>; }`;

test("the card of the web client in front of the real backend", async (t) => {
  const gw = await prepareSetup();
  process.env.CBASE_LOGIN_GRACE_MS = "0";
  process.env.CBASE_LOGIN_CALL_MS = "3600000";
  try {
    await withLogin(standIn({ seen: () => form({ browser: "main" }) }), (half) => withAgentsServer(async ({ chat, port, root, waitForTruthy }) => {
      fs.writeFileSync(path.join(gw.state, "port"), String(port));
      gw.users.createUser({ username: "ada", password: "correct-123" });
      await gw.start();
      const v = await vaultUi({ gw, more: PAGE }), { b } = v, { vault } = b.M;
      try {
        // Everything of the chat goes to the real backend, through the gateway, with this page's cookie.
        for (const m of ["GET", "POST"]) b.on(m, /^\/api\/chats\/.*/, async (hit, body) => { const r = await v.pass(m, hit[0], body); return { status: r.status, json: await r.json() }; });
        assert.equal((await v.pass("POST", "/gw/login", { username: "ada", password: "correct-123" })).status, 200);
        await vault.load();
        await vault.changePassword({ username: "ada", current: "correct-123", fresh: PASSWORD });
        await vault.setUp("ada", PASSWORD);
        await vault.addPasskey("Test", "ada");
        vault.lock();
        b.render(b.h(b.M.GatewayGate, null, b.h(b.M.Cards)));
        // The rows as the chat's stream would bring them.
        let last = 0;
        const rows = async () => { const l = await (await v.pass("GET", `/api/chats/${chat.id}/log/delta?since=${last}`)).json(); for (const r of l.rows) { last = Math.max(last, r.id); if (r.role === "login") b.M.row(r.text); } };
        const shown = (state, what) => waitForTruthy(async () => { await rows(); await b.settle(); return [...b.doc.querySelectorAll("[data-login-card]")].at(-1)?.getAttribute("data-login-state") === state; }, what);
        const quiet = () => waitForTruthy(() => store.getChat(chat.id) && !store.openLogins(chat.id).length, "nothing waits");
        const woken = (word) => waitForTruthy(() => { try { return fs.readFileSync(path.join(root, "inputs"), "utf8").includes(`\\"status\\":\\"${word}\\"`); } catch { return false; } }, `woken: ${word}`);
        const asks = async () => { assert.ok((await v.pass("POST", `/api/chats/${chat.id}/message`, { text: "sign in" })).status < 300); await shown("waiting", "the card"); };

        await t.test("(1) typed, signed in, saved", async () => {
          await asks();
          const { cards } = await (await v.pass("GET", `/api/chats/${chat.id}/logins`)).json();
          assert.deepEqual(cards.map((c) => [c.origin, c.state, c.reason]), [[SHOP, "waiting", "to read the invoice"]]);
          await v.press("[data-login-confirm]");
          await v.fill("username", "ada@example.com"); await v.fill("secret", TYPED);
          await v.press('[role="switch"][title="Save in the vault"]');
          await v.submit();
          await waitForTruthy(() => half.filled.length === 1, "filled in");
          assert.deepEqual(half.filled[0].value, { username: "ada@example.com", password: TYPED });
          await shown("result", "the result");
          await woken("signed_in");
          // The card can be there before the gateway knows how it went: the page then asks once more, seconds later.
          await waitForTruthy(async () => { await b.settle(); return b.doc.querySelector('[data-login-offer="sure"]'); }, "offered");
          await v.press("[data-login-save]");
          await b.until(() => b.doc.querySelector('[data-login-offer="saved"]'), "saved");
          assert.deepEqual(vault.snapshot().state.entries.map((e) => [e.username, e.sites, e.scopes[0].kind]), [["ada@example.com", [SHOP], "workspace"]]);
          await quiet();
        });
        await t.test("(2) from the vault", async () => {
          await asks();
          await v.press("[data-login-confirm]");
          await v.press("[data-login-use]");
          await waitForTruthy(() => half.filled.length === 2, "filled in");
          assert.deepEqual(half.filled[1].value, { username: "ada@example.com", password: TYPED });
          await shown("result", "the result");
          await quiet();
        });
        await t.test("(3) by hand, and declined", async () => {
          await asks();
          await v.press("[data-login-browser]");
          await v.press("[data-login-done]");
          await v.see("Signed in by hand in the browser");
          await quiet();
          await asks();
          await v.press("[data-login-decline]");
          await shown("declined", "declined");
          await v.see("Sign-in declined");
          await quiet();
        });
        const toBackend = v.log.filter((l) => /^\w+ \/api\//.test(l));
        for (const value of [TYPED, PASSWORD]) assert.deepEqual([v.sent(value), toBackend.filter((l) => l.includes(value))], [0, []]);
      } finally { b.M.forgetTyped(); await v.end(); } // a typed login nobody saved would keep this process for its ten minutes
    }, { claude }));
  } finally {
    delete process.env.CBASE_LOGIN_GRACE_MS;
    delete process.env.CBASE_LOGIN_CALL_MS;
    await gw.end();
  }
});
