// A sign-in an agent waits for, from end to end: the agent asks through the real tool, the REAL backend keeps the card and unseals the value, the REAL gateway stands in between, and the
// iOS app's code (Models/LoginStore.swift, LoginModels.swift), COMPILED for this Mac, reads the backend's own rows and answers. Played are the browser half, the CLI and docker.
//   (1) a login of the vault: the row of the history opens, the value arrives in the form, the card ends signed in
//   (2) a typed login, then the code the website asks for on the same card; then saving is offered
//   (3) "Done" after signing in by hand, and once more when it is over; a browser that is kept for the code is given up first; declined
//   (4) no value is in the backend's folder
// The rules of the phone on this way have their tests and sabotages in ios-login-gateway.test.mjs; what is bound here is that fixture's container half: it says what this backend says.
// Sabotages, each seen red: another key for the request in the backend's row ⇒ (1); the app's "Done" under another path ⇒ (3); the gateway's body named otherwise ⇒ (1).
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-login-backend.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as store from "../../server/backend/electron/server/store.js";
import { fakeClaude, json, withAgentsServer } from "../../server/backend/test/agent-harness.mjs";
import { form, SHOP, standIn, withLogin } from "../../server/backend/test/login-harness.mjs";
import { withVault, world } from "./lib/ios-phone.mjs";

const VAULT = "vault-placeholder-7Q", TYPED = "typed-placeholder-7Q";
const claude = fakeClaude({ main: `
  if (text.startsWith("sign in")) {
    say({ type: "assistant", message: { id: "m" + process.pid, content: [{ type: "tool_use", id: "toolu_" + process.pid, name: "mcp__cbase__cbase_login", input: { reason: "to read the invoice" } }] } });
    say({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_" + process.pid, content: textOf(await mcpCall("cbase_login", { reason: "to read the invoice" })) }] } });
  }
  finished();
  say({ type: "result", result: "over", session_id: "main-session" });` });

test("a sign-in answered by the phone, through the real gateway and the real backend", async () => {
  const before = [process.env.CBASE_LOGIN_GRACE_MS, process.env.CBASE_LOGIN_CALL_MS];
  Object.assign(process.env, { CBASE_LOGIN_GRACE_MS: "0", CBASE_LOGIN_CALL_MS: "3600000" });
  try {
    await withLogin(standIn({ seen: () => form({ browser: "main" }) }), (half) => withAgentsServer(async ({ base, chat, root, port, waitForTruthy }) => world(async ({ phone, proxy }) => {
      await withVault(phone);
      await phone.ok("write", { a: "ada", b: VAULT, sites: [SHOP] });
      const rows = async () => (await json(`${base}/api/chats/${chat.id}/log`)).filter((r) => r.role === "login").map((r) => JSON.parse(r.text));
      const quiet = () => waitForTruthy(async () => (await json(`${base}/api/runs/active`)).runs === 0, "no turn");
      /** The last card of the history as soon as it is in this state, on the phone. */
      const card = async (state, id = null) => {
        const c = await waitForTruthy(async () => { const last = (await rows()).at(-1); return last?.state === state && (!id || last.id === id) ? last : null; }, `a card ${state}`);
        const { state: shown } = await phone.ok("card", { a: JSON.stringify(c) });
        return { ...c, shown };
      };
      const ask = async () => {
        await quiet();
        const known = new Set((await rows()).map((c) => c.id));
        await json(`${base}/api/chats/${chat.id}/message`, { method: "POST", body: JSON.stringify({ text: "sign in" }) });
        await waitForTruthy(async () => (await rows()).some((c) => !known.has(c.id)), "a new card");
        return card("waiting");
      };

      const first = await ask();
      assert.deepEqual((await phone.ok("openLogin")).is, { fields: ["username", "password"], names: ["ada"], places: ["project", "workspace", "all"].filter((p) => p !== "project" || chat.projectId), code: false });
      assert.equal((await phone.ok("useLogin", { a: "ada" })).state.sent, "taken");
      assert.equal((await card("result", first.id)).status, "signed_in");
      assert.deepEqual(half.filled.at(-1).value, { username: "ada", password: VAULT });

      half.outcome = (r) => ({ status: r.purpose === "code" ? "signed_in" : "code_needed", domains: [] });
      half.seen = () => form({ browser: "main", ...(half.filled.at(-1).value.password === TYPED ? { fields: ["code"] } : {}) });
      const second = await ask();
      await phone.ok("openLogin");
      await phone.ok("typeLogin", { a: "typed", b: TYPED, on: true });
      assert.notEqual((await card("needs_code", second.id)).requestId, second.requestId);
      assert.deepEqual([(await phone.ok("openLogin")).is.fields, half.filled.at(-1).value], [["code"], { username: "typed", password: TYPED }]);
      await phone.ok("typeCode", { a: "123456" });
      await card("result", second.id);
      assert.match((await phone.ok("answered")).state.offer, /^shop\.example\.com typed .* true$/);

      half.seen = () => form({ browser: "main" });
      const third = await ask();
      assert.equal((await phone.ok("doneLogin")).is, "taken_over");
      assert.equal((await phone.ok("doneLogin")).is, "taken_over", "over already");
      assert.equal((await card("taken_over", third.id)).open, false);
      // The browser is kept for the code: "Done" is not taken, the way by hand starts anew.
      half.kept = () => half.filled.length > n;
      half.giveUp = async () => { n = half.filled.length; };
      let n = half.filled.length;
      half.outcome = () => ({ status: "code_needed", domains: [] });
      half.seen = () => form({ browser: "main", ...(half.kept() ? { fields: ["code"] } : {}) });
      const kept = await ask();
      await phone.ok("openLogin");
      await phone.ok("useLogin", { a: "ada" });
      await card("needs_code", kept.id);
      assert.notEqual((await phone.ok("doneLogin")).is, "taken_over");
      assert.equal((await phone.ok("anewLogin")).is, "waiting confirm,decline,done");
      await card("waiting", kept.id);
      assert.equal((await phone.ok("doneLogin")).is, "taken_over");
      half.seen = () => form({ browser: "main" });
      const fourth = await ask();
      assert.equal((await phone.ok("declineLogin")).is, true);
      await card("declined", fourth.id);
      await quiet();

      assert.deepEqual(store.openLogins(chat.id), []);
      for (const secret of [VAULT, TYPED]) {
        assert.ok(!proxy.text().includes(secret), "readable on the way");
        assert.throws(() => execFileSync("grep", ["-rlaF", secret, root]), "a value in the backend's folder");
      }
    }, { backend: port }), { claude }));
  } finally {
    for (const [i, name] of ["CBASE_LOGIN_GRACE_MS", "CBASE_LOGIN_CALL_MS"].entries()) { if (before[i] === undefined) delete process.env[name]; else process.env[name] = before[i]; }
  }
});
